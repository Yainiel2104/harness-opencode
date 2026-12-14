# Modo retrofit — proyecto existente

Contenido:
1. Auditoría sin tocar código
2. Secretos en el historial de git
3. Plantilla de `docs/security-audit.md`
4. Modo observación
5. Migraciones sin corte
6. Orden de despliegue

En un proyecto con usuarios reales, cada control nuevo puede rechazar tráfico legítimo o cerrar
sesiones. Por eso, primero se mide lo que hay y después se cambia, con un camino de vuelta en cada
paso.

## 1. Auditoría sin tocar código

Recorre las 10 fases de la tabla del SKILL.md. En cada control, anota cuatro cosas:

- **Estado**: ✅ bien, ⚠️ parcial o mal configurado, ❌ ausente, N/A.
- **Evidencia**: `archivo:línea` o el comando cuya salida lo prueba. Si no hay evidencia, el estado es ❌.
- **Severidad**: Crítica (se puede explotar hoy y el daño es real: secreto filtrado en uso, IDOR,
  SQLi, auth saltable), Alta, Media o Baja.
- **Riesgo de romper**: Bajo, Medio o Alto. Indica si el arreglo puede rechazar tráfico legítimo o
  cerrar sesiones.

Búsquedas mínimas (adapta las rutas):

```bash
rg -n "origin:\s*['\"]?\*|origin:\s*true" --glob '!node_modules'
rg -n "localStorage|sessionStorage|AsyncStorage" --glob '!node_modules'
rg -n "jsonwebtoken|jwt\.(sign|verify)|expiresIn" --glob '!node_modules'
rg -n "bcrypt|argon2|createHash\(['\"](md5|sha1)" --glob '!node_modules'
rg -n 'queryRawUnsafe|executeRawUnsafe|\.query\(\s*`|\+\s*req\.(body|query|params)' --glob '!node_modules'
rg -n "dangerouslySetInnerHTML|innerHTML|eval\(|new Function" --glob '!node_modules'
rg -n "EXPO_PUBLIC_|VITE_|NEXT_PUBLIC_" --glob '!node_modules'
npm audit --audit-level=high
# Datos de producción versionados (dumps, logs, exports): gitleaks no los ve porque no son secretos
git ls-files | rg -i '\.(sql|sql\.gz|dump|bak|csv|xlsx?|log)$|dump|backup|produccion|prod[-_]'
git ls-files -ci --exclude-standard   # archivos versionados que el .gitignore ya excluye
```

Lee también los controles que ya existen (helmet, CORS, rate limit, auth) para anotar cómo están
configurados, no solo si están.

**La auditoría es pasiva.** Cualquier prueba contra sistemas reales pide el OK del usuario antes de
correrla, con el comando exacto: un escaneo o conexión a puertos de producción, una petición a la
API real o una consulta de lectura a la BD de prod. Mientras tanto, el hallazgo queda como "por
confirmar", con la evidencia del código (`docker-compose.yml` publica `3306` en `0.0.0.0`).

Si aparece un hallazgo **Crítico activo** (por ejemplo, un secreto filtrado que sigue en uso), avísalo
al usuario en cuanto lo veas, sin esperar a terminar el reporte.

## 2. Secretos en el historial de git

Un `.env` borrado sigue en el historial y en cada clon. Escanea **todo** el historial ahora; el job de
CI solo protege de aquí en adelante.

```bash
gitleaks git --log-opts="--all" --redact -f json -r "$SCRATCH/gitleaks.json" .
```

- `$SCRATCH` está fuera del repo: el reporte nunca se commitea. Comprueba la sintaxis con
  `gitleaks git --help`. Si gitleaks no está instalado, usa la imagen `zricethezav/gitleaks`.
- Por cada secreto encontrado, pregunta al usuario si sigue en uso. Si sigue en uso, es Crítico:
  - **Rotarlo es el arreglo.** Va al plan como paso manual con instrucciones exactas.
  - **Reescribir el historial** (`git filter-repo`) no lo arregla, porque ya hay copias. Es
    irreversible y obliga a reclonar. Solo se hace si el usuario lo pide.
- Rotar `JWT_SECRET` invalida todas las sesiones. Es una decisión del usuario, con el impacto
  explicado: "los N usuarios activos tendrán que volver a entrar una vez".

## 3. Plantilla de `docs/security-audit.md`

```markdown
# Auditoría de seguridad — <proyecto>

Fecha: <fecha> · Rama: <rama> · Commit: <sha>

## Resumen
<3 líneas: lo más grave, cuántos hallazgos por severidad, si hay usuarios en producción>

## Hallazgos
| # | Fase | Control | Estado | Severidad | Riesgo de romper | Evidencia | Arreglo propuesto |
|---|------|---------|--------|-----------|------------------|-----------|-------------------|
| 1 | 1 Base | Secretos en historial | ❌ | Crítica | Alto (cierra sesiones) | gitleaks: .env @ a1b2c3 | Rotar JWT_SECRET y DB_PASSWORD |

## Ya está bien (no se toca)
- <control> — <evidencia>

## Decisiones previas que se respetan
- <decisión> — <fuente: engram #id, ADR, docs/...>

## Plan por fases
| Fase | Hallazgos | Controles en observación | Migración necesaria |
|------|-----------|--------------------------|---------------------|

## Preguntas abiertas
- <solo lo que la auditoría no pudo deducir>
```

Ordena los hallazgos por severidad. Si un control ya está bien, dilo: el usuario no tiene por qué
pagar por rehacer algo que funciona.

El reporte es un mapa de cómo atacar el sistema:
- Nunca lleva valores de secretos, solo el tipo, el prefijo y la ubicación (`AKIA…` en `archivo:línea`).
- **No se commitea mientras haya Críticos o Altos abiertos.** Queda sin seguimiento en el worktree o
  en `.gitignore`. Se commitea cuando esos hallazgos están cerrados, o en una versión sin los pasos
  de explotación.
- Si un hallazgo ya tiene arreglo en una rama en curso, la columna "Arreglo propuesto" lo dice:
  "Ya arreglado en `<rama>` (`<commit>`): traer ese cambio" o "Parcial en `<rama>`: falta X".

## 4. Modo observación

**Qué va en observación** (puede rechazar tráfico legítimo):

| Control | Qué registra en observación |
|---------|-----------------------------|
| Rate limit (global, login, registro) | `ratelimit.would_block` con la clave y la ruta |
| CORS con lista blanca | `cors.would_reject` con el `Origin`; sirve para armar la lista real |
| CSRF | `csrf.would_reject` con la ruta y el motivo |
| Validación estricta (`strictObject`) | `validation.unknown_keys` con la ruta y los nombres de los campos (no los valores) |
| CSP del frontend | `Content-Security-Policy-Report-Only` y su endpoint de reportes |
| Turnstile y App Integrity | `bot.would_block` con el veredicto |
| Reglas de bots y agentes | `bot.would_block` con la señal |

**Qué se arregla directo** (es una vulnerabilidad explotable o no puede afectar al tráfico
legítimo): fuga de stack en los errores, `x-powered-by`, SQLi, IDOR (filtrar por dueño),
mass assignment de campos de privilegio (`role`, `isAdmin`), secretos en el bundle del cliente,
hashing débil de contraseñas, cabeceras que no bloquean nada (`nosniff`, `Referrer-Policy`) y
HSTS sin `preload`.

Cada control en observación tiene su flag, validado con `z.stringbool()` (nunca `z.coerce.boolean()`):

```ts
// config.ts — en retrofit el default es false: se observa hasta que el usuario decide
SECURITY_ENFORCE_RATE_LIMIT: z.stringbool().default(false),
SECURITY_ENFORCE_CORS: z.stringbool().default(false),
SECURITY_ENFORCE_CSRF: z.stringbool().default(false),
SECURITY_ENFORCE_STRICT_BODY: z.stringbool().default(false),
```

El control calcula su decisión siempre. El flag decide solo si se aplica:

```ts
// rate-limit.ts
export const limit = (l: RateLimiterAbstract, key: (req: Request) => string): RequestHandler =>
  async (req, res, next) => {
    try {
      await l.consume(key(req));
      return next();
    } catch (e) {
      if (!(e instanceof RateLimiterRes)) return next(e);
      if (!securityConfig.SECURITY_ENFORCE_RATE_LIMIT) {
        logger.warn('ratelimit.would_block', { path: req.path, ip: req.ip });
        return next();                                  // observación: deja pasar
      }
      res.set('Retry-After', String(Math.ceil(e.msBeforeNext / 1000)));
      logger.warn('ratelimit.blocked', { path: req.path, ip: req.ip });
      res.status(429).json({ error: 'too_many_requests' });
    }
  };
```

Cada control en observación lleva **dos tests**: con el flag en `false` la petición pasa y se
registra `*.would_block`; con el flag en `true` se bloquea. Así el día que se active ya está probado.

**Criterio de salida**: pasa a `true` cuando lleve el tiempo acordado (default: 7 días con tráfico
real) sin eventos `would_*` de usuarios legítimos. Revisar esos eventos y activar el flag es un paso
del usuario; queda en `SECURITY.md`, sección "Controles en observación".

## 5. Migraciones sin corte

| Situación | Camino sin corte | Qué rompe si se hace de golpe |
|-----------|------------------|-------------------------------|
| JWT en `localStorage` → cookie HttpOnly | La API acepta las dos credenciales durante una ventana: cookie primero, Bearer después. El front nuevo deja de leer y escribir el token, lo borra de `localStorage` al cargar y usa `credentials: 'include'`. Se quita el Bearer para la web cuando expire el token más largo emitido. | Todos los usuarios pierden la sesión al desplegar el front nuevo |
| JWT largo sin refresh → access + refresh | El JWT viejo sigue valiendo hasta su `exp`. En su primer uso se emite el par nuevo (canje). Si el secreto está filtrado, no hay canje: se rota y todos vuelven a entrar (decisión del usuario). | Sesiones cerradas sin aviso |
| bcrypt → Argon2id | Detecta el algoritmo por el prefijo del hash (`$2a$`/`$2b$` → bcrypt, `$argon2id$` → Argon2). Verifica con el que corresponda y, tras un login correcto, rehashea con Argon2id. Nunca un rehash masivo (no hay contraseñas en claro). bcrypt con cost ≥ 10 no está roto: la rama de verificación bcrypt se queda mientras queden hashes viejos. Si el usuario quiere cerrarla, los que no entraron en N meses pasan a "reset obligatorio" en su próximo login. | Nadie puede entrar |
| IDs autoincrementales en URLs | Primero la autorización por dueño (404 si no es suyo): eso cierra el IDOR. Cambiar la PK no es necesario. Si se quieren IDs no adivinables, se agrega una columna `publicId` y se aceptan ambos durante una ventana. | Enlaces guardados, integraciones y caché rotos |
| CORS `*` → lista blanca | La lista inicial sale de la pregunta 2 y de los dominios de despliegue del front. En observación, el callback de `origin` mantiene el comportamiento actual (acepta todo) y registra `cors.would_reject` con cada origen que no está en la lista. Tras unos días se completa la lista y se pasa a enforce. | La web o un integrador dejan de funcionar |
| Body libre → `strictObject` | Observación con `validation.unknown_keys`; luego se quitan esos campos del cliente o se agregan al esquema, y después enforce. | Formularios que mandaban campos de más dan 400 |
| Rate limit nuevo | Observación para calibrar con tráfico real (NAT, oficinas, CGNAT móvil). | Usuarios detrás del mismo NAT bloqueados |

Si el caso no está en la tabla, aplica la misma regla: las dos versiones conviven, se mide, y la
vieja se apaga cuando los datos dicen que nadie la usa.

No actualices mayores del framework (Express 4 → 5, Expo SDK) dentro de esta pasada. Va como
"Pendiente de código" en `SECURITY.md`.

## 6. Orden de despliegue

0. Rotación de secretos filtrados, si el usuario la aprobó. Primero los que no afectan a los
   usuarios (contraseña de la DB, claves de APIs); `JWT_SECRET` en la ventana que el usuario elija,
   porque cierra todas las sesiones. Antes de rotarlo, el front debe manejar el 401 con una
   redirección limpia al login.
1. Backend compatible con ambos clientes (acepta lo viejo y lo nuevo) y controles en observación.
2. Frontend o app nuevos.
3. Ventana de observación.
4. Enforce, control por control, cambiando un flag cada vez.
5. Retiro de las credenciales viejas cuando expiren.

Cada paso tiene vuelta atrás: revertir el commit del paso o volver el flag a `false`. Escribe ese
orden en el plan y en `SECURITY.md`.
