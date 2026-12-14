# Baseline de servidor WordPress — Apache + mod_php

Origen: diagnóstico de adrianscalpert.com (13.219.15.189), 2026-09-07.
Causa raíz encontrada: `MaxRequestWorkers 10`. Resultado tras el fix, medido:
concurrencia 12 pasó de `max 5.60s` a `max 1.27s`.

Aplicar este baseline al crear cualquier servidor WordPress nuevo, y auditarlo
en los existentes.

---

## 1. EL DIFF EXACTO que se aplicó

### `/etc/apache2/mods-available/mpm_prefork.conf`

```apache
<IfModule mpm_prefork_module>
    StartServers            10      # era 2    (default Debian: 5)
    MinSpareServers         10      # era 2    (default Debian: 5)
    MaxSpareServers         30      # era 5    (default Debian: 10)
    MaxRequestWorkers      100      # era 10   (default Debian: 150)
    MaxConnectionsPerChild 1000     # era 5000 (default Debian: 0)
</IfModule>
```

NO definir `ServerLimit` mientras `MaxRequestWorkers` sea menor a 256 (el default
de prefork). Definirlo obliga a `systemctl restart` con corte de conexiones;
sin definirlo el cambio entra con `systemctl reload` graceful.

### `/etc/apache2/apache2.conf`

```apache
Timeout           60      # era 300 — un worker trabado quedaba retenido 5 minutos
KeepAliveTimeout   2      # era 5   — con prefork cada worker queda ocioso ese tiempo
```

### `/etc/php/<version>/apache2/php.ini`

```ini
memory_limit       = 256M   # era -1  (sin límite: un script colgado se come la RAM)
max_execution_time = 180    # era 0   (sin límite: un script colgado retiene el worker para siempre)
```

Atención: `/etc/php/<v>/cli/php.ini` es OTRO archivo y no sirve tráfico web.
Verificar siempre el de `apache2/`, no lo que devuelve `php -r` desde la shell.

### Aplicar

```bash
sudo apache2ctl configtest && sudo systemctl reload apache2
```

---

## 2. CÓMO DIMENSIONAR para otro servidor

No copiar el 100 a ciegas. Medir el costo real por worker:

```bash
sudo bash -c 'tot=0; totpd=0; n=0
for p in $(pgrep -x apache2); do
  r=$(grep -m1 "^Pss:" /proc/$p/smaps_rollup | awk "{print \$2}")
  pd=$(grep -m1 "^Private_Dirty:" /proc/$p/smaps_rollup | awk "{print \$2}")
  [ -n "$r" ] && { tot=$((tot+r)); totpd=$((totpd+pd)); n=$((n+1)); }
done
echo "workers=$n  PSS_total=$((tot/1024))MB  privado_por_worker=$((totpd/n/1024))MB"'
```

NUNCA usar RSS para esto: con `mod_php` cuenta la memoria compartida una vez por
proceso e infla el número 3-8x. En el caso medido RSS decía 49MB por worker y el
costo marginal real era 6MB (y bajo carga real resultó 3.3MB).

**Modelo:**

```
RAM_apache = Shared_total + (N × Private_por_worker)

donde  Private_total = n × Private_Dirty_promedio
       Shared_total  = Sum(PSS) − Private_total
```

**Presupuesto:** `RAM_total − MariaDB − Redis − 200MB de sistema`, y dejar
un 30-40% de margen porque el PSS se mide en reposo y un render de Elementor
infla el worker.

Ejemplo medido (1941MB RAM, MariaDB 213MB, Redis 25MB, Shared 94MB, privado 6MB):

| N workers | RAM Apache | Veredicto |
|-----------|-----------|-----------|
| 48        | 382 MB    | cómodo |
| 100       | 694 MB    | agresivo, sobrevive — elegido |
| 150       | 994 MB    | al filo |
| 256       | 1630 MB   | OOM, mata MariaDB |

Comprobar `max_connections` de MySQL: debe ser mayor que `MaxRequestWorkers`.
En el caso medido era 151 > 100, sin cambios.

---

## 3. CHECKLIST para un WordPress nuevo

```bash
# a) Qué MPM corre y si hay PHP-FPM
sudo apache2ctl -M | grep -iE "mpm|php"
systemctl is-active php*-fpm

# b) Los límites actuales
grep -rhE "MaxRequestWorkers|ServerLimit|ThreadsPerChild|StartServers" \
     /etc/apache2/mods-available/ /opt/bitnami/apache2/conf/ 2>/dev/null

# c) ¿Apache ya tocó el techo alguna vez? (AH00161 es la confesión)
sudo grep -c "reached MaxRequestWorkers" /var/log/apache2/error.log*

# d) DocumentRoot real — wp-config.php suele estar un nivel ARRIBA
sudo grep -rh DocumentRoot /etc/apache2/sites-enabled/
# no concluir que falta object-cache.php sin confirmar esta ruta primero

# e) Cache de página instalado y ACTIVO
ls -la <docroot>/wp-content/advanced-cache.php <docroot>/wp-content/object-cache.php
grep -n "WP_CACHE" <ruta>/wp-config.php
# advanced-cache.php NO se carga sin define('WP_CACHE', true) en wp-config

# f) ¿Existe el demonio cron? (no darlo por sentado)
systemctl is-active cron || echo "usar systemd timer en vez de /etc/cron.d"
```

Si en (b) aparece un número de dos cifras, el servidor está estrangulado.
Referencia de un servidor sano medido (bitnami, MENOS RAM): 2048 / 600 / 400.

---

## 4. DIAGNÓSTICO: distinguir cola saturada de falta de recursos

Un techo de concurrencia es INVISIBLE para `top`, `free`, `uptime`, load average,
Lighthouse, PageSpeed o un `curl` suelto. El request nº1 siempre es rápido.

### Señal directa en el servidor

```bash
ss -ltn 'sport = :443'
# Recv-Q > 0 en el socket LISTEN = conexiones aceptadas por el kernel
# que el proceso todavía no levantó. Con el server ocioso llegó a 79.
```

### Señal desde afuera: rampa de concurrencia

```bash
URL="https://ejemplo.com/"
probe(){ curl -sS -o /dev/null -w "%{time_starttransfer}\n" --max-time 45 "$URL?cb=$1-$RANDOM" || echo TIMEOUT; }
export -f probe; export URL
for N in 1 4 8 12 24; do
  seq 1 $N | xargs -P $N -I{} bash -c 'probe {}' | sort -n | awk -v n=$N '
    {v[++c]=$1; s+=$1} END {printf "conc %-3s mediana=%.2f max=%.2f media=%.2f\n", n, v[int((c+1)/2)], v[c], s/c}'
  sleep 4
done
```

**Cómo leer el resultado:**

| Firma | Significa |
|---|---|
| mediana plana + máximo que explota | cola saturada → es CONFIG |
| todos se degradan parejo | recursos agotados → es HARDWARE |
| `time_connect` rápido + `time_appconnect` colgado | el kernel aceptó, el proceso no hizo accept() |

Caso medido, antes y después del fix:

```
conc 12   ANTES: mediana 0.89  max 5.60   <- brecha 4.71s = cola
conc 12   AHORA: mediana 0.99  max 1.27   <- brecha 0.28s = sano
conc 24   AHORA: mediana 2.24  max 2.46   <- degradación pareja, sin cliff
```

---

## 5. VIGÍA permanente

Si el servidor no tiene `cron` (frecuente en imágenes minimalistas), usar
systemd timer.

`/usr/local/bin/apache-watchdog.sh`:

```bash
#!/bin/bash
LOG=/var/log/apache-watchdog.log
W=$(pgrep -x apache2 | wc -l)
Q=$(ss -ltn "sport = :443" | tail -1 | awk '{print $2}')
MAX=$(grep -oP 'MaxRequestWorkers\s+\K[0-9]+' /etc/apache2/mods-available/mpm_prefork.conf | head -1)
read -r MEM SWP < <(free -m | awk '/^Mem:/{m=$7} /^Swap:/{s=$3} END{print m, s}')
AH=$(grep -c "reached MaxRequestWorkers" /var/log/apache2/error.log)
A=""
[ "${Q:-0}" -gt 5 ] && A="$A COLA_$Q"
[ "${W:-0}" -ge $((${MAX:-100} * 90 / 100)) ] && A="$A WORKERS_AL_90%"
[ "${SWP:-0}" -gt 100 ] && A="$A SWAP_${SWP}MB"
[ "${MEM:-9999}" -lt 150 ] && A="$A RAM_BAJA_${MEM}MB"
printf "%s workers=%s/%s cola=%s ram_libre=%sMB swap=%sMB ah00161=%s%s\n" \
  "$(date +%F\ %H:%M)" "$W" "${MAX:-?}" "${Q:-0}" "${MEM:-?}" "${SWP:-?}" "${AH:-0}" "${A:+  <<< $A}" >> $LOG
[ "$(wc -l < $LOG)" -gt 20000 ] && { tail -20000 $LOG > $LOG.tmp && mv $LOG.tmp $LOG; }
```

`/etc/systemd/system/apache-watchdog.service`:

```ini
[Unit]
Description=Vigia de saturacion de Apache
[Service]
Type=oneshot
ExecStart=/usr/local/bin/apache-watchdog.sh
```

`/etc/systemd/system/apache-watchdog.timer`:

```ini
[Unit]
Description=Corre el vigia de Apache cada minuto
[Timer]
OnBootSec=2min
OnUnitActiveSec=1min
AccuracySec=10s
[Install]
WantedBy=timers.target
```

```bash
sudo chmod +x /usr/local/bin/apache-watchdog.sh
sudo systemctl daemon-reload && sudo systemctl enable --now apache-watchdog.timer
```

Desinstalar:

```bash
sudo systemctl disable --now apache-watchdog.timer
sudo rm /etc/systemd/system/apache-watchdog.{timer,service} /usr/local/bin/apache-watchdog.sh
sudo systemctl daemon-reload
```

---

## 6. REGLA DE ORO

Antes de diagnosticar a ciegas: **diffear contra un servidor sano que ya se tenga.**
En este caso el usuario tenía un WordPress con menos RAM que andaba mejor. Comparar
las dos configs habría dado la respuesta en 5 minutos en vez de 5 sesiones.

Y todo cambio de config de servidor lleva un comentario con FECHA y MOTIVO en el
propio archivo. El `MaxRequestWorkers 10` se aplicó el 2026-08-18 14:52 sin dejar
rastro; `dpkg --verify apache2` fue lo único que lo delató.
