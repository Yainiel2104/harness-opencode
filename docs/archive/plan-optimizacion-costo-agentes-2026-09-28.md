# Plan: optimización de costo y velocidad del harness de Claude Code

**Goal**: bajar el consumo de tokens y la latencia del flujo multi-agente, atacando en orden de impacto MEDIDO — no de intuición.
**Fecha**: 2026-09-28 · **Binario**: Claude Code 2.1.283 · **Cuenta**: Max 20x (`organizationRateLimitTier: default_claude_max_20x`, `hasExtraUsageEnabled: true`).

---

## Decisiones cerradas

Numeradas. Las fases las citan por número. El ejecutor NO vio la conversación donde se tomaron.

1. **El orquestador (sesión principal) se queda en Opus.** Decisión explícita del usuario: *"mi orquestador sí que tenga el opus porque consume una barbaridad, pero el resultado es bastante genial"*. Ninguna fase baja el modelo de la sesión principal.

2. **Los subagentes van a Sonnet por defecto, Haiku solo para trabajo mecánico acotado.** NO se baja todo a Haiku. Evidencia: medición pública sobre 20 dominios da Opus 70% de acierto, híbrido Haiku+Sonnet 70% con 2,5× menos tokens, **Haiku solo 30% — resultados inservibles**. El corte no es "fácil vs difícil": es *¿el agente tiene que elegir qué explorar?* Haiku ejecuta un plan cerrado; es malo armándolo.

3. **NO se usa `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`.** Existe en el binario y funciona, pero pisaría el frontmatter ya afinado (`sdd-design: opus`, `sdd-propose: opus`). Se usa `CLAUDE_CODE_SUBAGENT_MODEL` como *default*, que en v2.1.251+ es precedencia 3 de 4 y respeta el frontmatter.

4. **Toda la configuración se escribe con `Edit` quirúrgico sobre `settings.json`, nunca con `Write` completo.** El clasificador de auto mode bloquea el `Write` completo sobre ese archivo (medido el 2026-08-25).

5. **Después de cada cambio en `settings.json` se corre `claude doctor`.** El binario valida el schema contra la versión instalada, y la doc web puede describir otra versión. Precedente real: `attribution.commit` acepta STRING, no boolean; `false` fue rechazado por el binario.

6. **Ninguna fase se da por cerrada sin output pegado.** Regla de la casa: no hay "listo" sin evidencia — comando corrido, salida pegada. "Debería andar" no es evidencia.

7. **Orden por impacto medido, no por facilidad.** La medición de la última semana (abajo) manda sobre cualquier hipótesis previa.

---

## Línea base MEDIDA (esto es lo que hay que mover)

Auditoría sobre los transcripts de `~/.config/opencode/projects/**/*.jsonl`, campo `message.usage`, separando el hilo principal de `subagents/`. Valuado con precios vigentes: Opus 5 $5/$25 · Sonnet 5 $2/$10 · Haiku 4.5 $1/$5 · cache write 1,25× input · cache read 0,1× input.

### Semana 2026-09-21 → 09-28 (la que "se fue rapidísimo")

| Concepto | Costo equiv. API | % del total |
|---|---|---|
| **`cache_read` del hilo principal** | **$8.202** | **64,9%** |
| `output` del hilo principal | $1.247 | 9,9% |
| resto del hilo principal (cache write) | $1.324 | 10,5% |
| **subagentes (todo)** | **$1.862** | **14,7%** |
| **TOTAL** | **$12.635** | |

### Mes de septiembre completo (625 transcripts)

| Lane | Costo equiv. API | % |
|---|---|---|
| hilo principal | $57.792 | 87,7% |
| subagentes | $8.069 | 12,3% |
| **TOTAL** | **$65.861** | |

- Concentración: **2 sesiones = 46% del gasto**; las top 12 = **81%** sobre 625 archivos.
- Peor sesión (`e9bba9c6`, Red Kainet): 57.508 mensajes, contexto promedio 390K con picos de 670K, **$16.957 ella sola**.
- Dentro de esa sesión, los `tool_result` residentes en contexto: **Read 66,8 MB (81,8%)**, Bash 6,7 MB (8,3%), **Agent (informes de subagentes) 3,1 MB (3,8%)**.
- Despachos de subagente en septiembre: 2.009. **32,2% sin `model` explícito** (heredan Opus). Haiku usado en **15 de 2.009**.
- Promedios: hilo principal 4.261 msgs/transcript @ 279K de contexto · subagentes 138 msgs/corrida @ 165K.

### El hallazgo que reordena el plan

**`output` del hilo principal fue solo 9,9% la semana pasada.** Dos mediciones públicas independientes en instalaciones SIN `effort=max` reportan 9% y 15% de output. O sea: **la firma esperada de `effort=max` NO aparece con fuerza en los números.**

Consecuencia honesta: bajar el effort sigue valiendo la pena por **latencia** (queja explícita del usuario: *"se demoran un montón"*) y es casi gratis de aplicar, **pero la evidencia dice que no es el driver de costo**. El driver es el `cache_read`: **64,9% de la semana**.

Por eso la Fase 4 (contexto) es la grande, aunque sea la última en ejecutarse: las 1-3 son baratas, seguras y dejan instalada la medición que hace falta para probar que la 4 sirvió.

---

## Restricciones globales (aplican a TODAS las fases)

- **Backup antes de tocar**: cada fase que modifica un archivo existente copia primero a `~/.config/opencode/backups/plan-costo-20260928/<archivo>.bak`. Crear el directorio si no existe.
- **`Edit` quirúrgico, nunca `Write` completo, sobre `~/.config/opencode/settings.json`** (decisión 4).
- **`claude doctor` limpio** al cerrar cada fase que toque `settings.json` (decisión 5).
- **Los cambios de variable de entorno de usuario en Windows NO afectan sesiones ya abiertas.** Se leen al arrancar el proceso. Toda verificación de env var se hace en un shell NUEVO.
- **Rollback de una línea documentado en cada fase.** Si algo se rompe, se revierte sin pensar.
- **`rg`/`fd`/`bat`/`sd`/`eza` pueden no estar disponibles en el shell Bash de esta máquina** (`rg` falló ahí el 2026-09-28, aunque está instalado vía scoop). Si uno falla, usar `grep`/`find`/`cat` de inmediato. No reintentar.
- **No hay `jq` en esta máquina.** Todo parseo de JSON se hace con Node (`node -e`), que sí está.

---

## Orden de fases

| Fase | Qué ataca | Impacto esperado | Riesgo | ¿Envía sola? |
|---|---|---|---|---|
| **F0** | Instrumentación permanente | 0% directo — habilita medir todo lo demás | nulo | ✅ sí |
| **F1** | `effort: max → high` | latencia (4-6× según fuente única); costo modesto | bajo | ✅ sí |
| **F2** | Default de modelo de subagentes | el 14,7% | bajo | ✅ sí |
| **F3** | Higiene de workers mecánicos | cold-start de subagentes | bajo | ✅ sí |
| **F4** | Disciplina de contexto del orquestador | **el 64,9%** | medio | ✅ sí |

Las cinco son independientes entre sí salvo la dependencia de medición: **F1, F2, F3 y F4 se miden con el script que instala F0.** F0 va primero por eso, no por precedencia técnica.

---

# FASE 0 — Instrumentación permanente y línea base

### 1. Archivos

- `~/.config/opencode/scripts/token-audit.js` — **crear**
- `~/.config/opencode/commands/costo.md` — **crear**

### 2. Depende de

Nada. Es la primera fase.

Verificar que el entorno está como se espera antes de empezar:

```bash
node --version && ls ~/.config/opencode/scripts/ && ls ~/.config/opencode/projects/ | head -3
```

Debe listar `session-audit.py`, `test-hooks.js`, `test-rules.js` en `scripts/`, y directorios de proyecto en `projects/`.

### 3. Contexto que necesitás

Los transcripts de Claude Code viven en `~/.config/opencode/projects/<ruta-del-proyecto-manglada>/<session-id>.jsonl`. Los subagentes tienen su propio archivo bajo `<session-id>/subagents/agent-*.jsonl`. **Esa separación de directorio es la única forma confiable de distinguir el hilo principal de los subagentes.**

Cada línea es un objeto JSON. Los mensajes del asistente que consumieron tokens tienen esta forma:

```json
{
  "type": "assistant",
  "message": {
    "model": "claude-opus-5",
    "usage": {
      "input_tokens": 4,
      "output_tokens": 1182,
      "cache_creation_input_tokens": 12043,
      "cache_read_input_tokens": 398221
    }
  }
}
```

Precios vigentes al 2026-09-28, en $/MTok (fuente: skill `claude-api`, tabla "Current Models"; multiplicadores de cache confirmados en `shared/prompt-caching.md`: cache write ~1,25× input, cache read ~0,1× input):

```
claude-opus-5             in 5   out 25
claude-opus-4-8           in 5   out 25
claude-sonnet-5           in 2   out 10
claude-haiku-4-5-20251001 in 1   out 5
claude-fable-5            in 10  out 50
```

Hay **491 transcripts comprimidos con gzip** (`.jsonl.gz`) además de los 668 planos. El script solo lee los planos: es una muestra de lo reciente, que es lo que importa para medir un cambio.

Algunos archivos pesan >140 MB. **Leerlos con `readline` sobre un stream, nunca con `readFileSync`.**

El script ya fue escrito y probado en el scratchpad de la sesión del 2026-09-28. Esta fase lo hace permanente en `~/.config/opencode/scripts/`. Cuerpo de referencia probado (adaptar, no reinventar):

```js
const files = walk(ROOT).filter(f => fs.statSync(f).mtime >= SINCE);
for (const f of files) {
  const lane = f.includes(`${path.sep}subagents${path.sep}`) ? 'sub' : 'main';
  const rl = readline.createInterface({ input: fs.createReadStream(f), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line || line[0] !== '{') continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    const m = o.message;
    if (!m || !m.usage || !m.model) continue;
    // acumular por lane y por modelo
  }
}
```

Convención de los comandos de esta máquina: viven en `~/.config/opencode/commands/<nombre>.md`, son markdown plano con las instrucciones, y se invocan como `/<nombre>`. Ver `~/.config/opencode/commands/auditoria-dia.md` como molde de formato.

### 4. Qué hacer

1. Crear `~/.config/opencode/scripts/token-audit.js` que recorra `~/.config/opencode/projects`, filtre por `mtime >= <fecha>` (argumento posicional, default: hace 7 días) y acumule `input_tokens`, `output_tokens`, `cache_creation_input_tokens` y `cache_read_input_tokens` por modelo y por lane (`main` / `subagent`).
2. Calcular costo equivalente API con la tabla de precios de arriba, aplicando 1,25× a los cache writes y 0,1× a los cache reads.
3. Imprimir, en este orden: (a) tabla por lane y modelo; (b) reparto principal vs subagentes en % ; (c) desglose del hilo principal en `output` / `cache_read` / `cache_write` con su % del total; (d) top 10 transcripts por costo con su contexto promedio por mensaje.
4. Aceptar un flag `--json` que emita el mismo resultado como JSON de una línea, para poder diffear dos corridas.
5. Escribir la corrida de hoy a `~/.config/opencode/instructions/costo-baseline-20260928.json` usando `--json`. Ese archivo es la línea base contra la que se miden F1 a F4.
6. Crear `~/.config/opencode/commands/costo.md` con: qué mide el script, cómo se corre (`node ~/.config/opencode/scripts/token-audit.js 2026-09-21`), cómo leer las tres cifras que importan (% subagentes, % cache_read del principal, % output del principal), y la línea base de hoy embebida en el texto.

### 5. Verificación

```bash
node ~/.config/opencode/scripts/token-audit.js 2026-09-21
```

**Falla hoy**: `Cannot find module 'C:\Users\TradeStars\.claude\scripts\token-audit.js'`.

**Pasa cuando la fase está hecha**: imprime las tablas y el total. Con la ventana `2026-09-21` los números deben reproducir, con ±2% de tolerancia:

```
principal : $10.773 (85,3%)
subagentes: $1.862  (14,7%)
TOTAL     : $12.635
  output del principal : $1.247 (9,9%)
  cacheR del principal : $8.202 (64,9%)
```

Si no reproduce esas cifras, el script está mal — no la línea base.

Y el archivo de baseline debe existir:

```bash
node -e "const j=require(process.env.USERPROFILE+'/.claude/docs/costo-baseline-20260928.json'); console.log(Object.keys(j).join(','))"
```

### 6. Criterio de aceptación

- [ ] `node ~/.config/opencode/scripts/token-audit.js 2026-09-21` corre sin excepción y su salida está PEGADA en el reporte de la fase.
- [ ] Las cinco cifras de la verificación reproducen dentro de ±2%.
- [ ] `--json` emite JSON parseable (verificado con `node -e "JSON.parse(...)"`).
- [ ] `~/.config/opencode/instructions/costo-baseline-20260928.json` existe y tiene claves.
- [ ] `/costo` aparece listado al abrir una sesión nueva de Claude Code.
- [ ] **Caso que siempre se olvida**: el script no explota con un transcript de 0 bytes, ni con una línea JSON truncada a la mitad (pasa cuando una sesión se corta abrupta), ni con un `message.model` desconocido que no está en la tabla de precios. Los tres casos deben saltearse en silencio, no abortar la corrida. Probar creando un `.jsonl` de prueba con esas tres patologías y confirmando que el script termina con exit 0.
- [ ] El script NO escribe nada dentro de `~/.config/opencode/projects/`. Es read-only sobre los transcripts.

### 7. NO tocar

- `~/.config/opencode/settings.json` — esta fase no configura nada.
- `~/.config/opencode/projects/**` — read-only. Nada de borrar, comprimir ni mover transcripts.
- `~/.config/opencode/scripts/session-audit.py`, `test-hooks.js`, `test-rules.js` — son de otro sistema (auditoría de patrón de trabajo y suites de hooks). No se tocan ni se fusionan con este script.
- `~/.config/opencode/plugins/harness/**` — ninguna fase de instrumentación toca hooks.

---

# FASE 1 — Bajar el effort de `max` a `high`

### 1. Archivos

- Variable de entorno de usuario de Windows `CLAUDE_CODE_EFFORT_LEVEL` — **modificar**
- `~/.config/opencode/settings.json` — **modificar** (corregir la clave de `modelSettings`)

### 2. Depende de

**F0**, solo para poder medir el efecto.

```bash
ls ~/.config/opencode/scripts/token-audit.js && node -e "require(process.env.USERPROFILE+'/.claude/docs/costo-baseline-20260928.json'); console.log('baseline OK')"
```

Si eso falla, F0 no está aplicada. Se puede ejecutar F1 igual, pero entonces no hay contra qué comparar.

### 3. Contexto que necesitás

**Estado actual medido el 2026-09-28:**

```
CLAUDE_CODE_EFFORT_LEVEL  User=[max]   Machine=[]
~/.config/opencode/settings.json → "effortLevel": "high"
```

La env var **gana**. Confirmado en el binario 2.1.283, que contiene el string de telemetría literal:

```
apply_flag_settings: CLAUDE_CODE_EFFORT_LEVEL overrides effort for this session
```

O sea: el `"effortLevel": "high"` del settings.json **está muerto hoy**. La sesión corre en `max`.

**Qué dice la doc oficial de los niveles** (https://code.claude.com/docs/en/model-config):

| Nivel | Cuándo |
|---|---|
| `low` | tareas cortas, acotadas, sensibles a latencia |
| `medium` | reduce tokens para trabajo sensible al costo |
| `high` | **default de Opus 5**; balancea tokens e inteligencia |
| `xhigh` | razonamiento más profundo, más gasto |
| `max` | *"may show diminishing returns and is **prone to overthinking**. Test before adopting broadly"* |

El usuario está **dos escalones por encima del default de Opus 5**.

**Los thinking tokens se facturan como output** — $25/MTok en Opus, que es **50× la tarifa de cache read**.

⚠️ **Advertencia honesta que el ejecutor DEBE tener presente**: la medición de la semana pasada da **output del hilo principal = 9,9%** del costo. Dos instalaciones públicas SIN `max` reportan 9% y 15%. **La firma esperada de `max` no aparece con fuerza.** Esta fase se justifica principalmente por **latencia**, no por costo. Si tras el cambio el costo no se mueve, eso NO es un fallo de la fase — es la confirmación de lo que ya sospechamos, y hay que dejarlo escrito.

**Bug conocido de `modelSettings`**: la entrada actual apunta a `claude-opus-5-5`, un modelo con solo 358 mensajes en todo septiembre. El modelo real en uso es `claude-opus-5` (141.089 mensajes). **La entrada de `modelSettings` no está aplicando a nada.**

Estado actual exacto del settings.json (fragmento):

```json
{
  "effortLevel": "high",
  "modelSettings": {
    "claude-opus-5-5": {
      "effortLevel": "high"
    }
  },
  ...
}
```

En Windows, una env var de usuario se cambia con:

```powershell
[Environment]::SetEnvironmentVariable('CLAUDE_CODE_EFFORT_LEVEL','high','User')
```

**No afecta procesos ya abiertos.** Hay que abrir un shell nuevo para verificar.

### 4. Qué hacer

1. Anotar el valor actual: `[Environment]::GetEnvironmentVariable('CLAUDE_CODE_EFFORT_LEVEL','User')` → debe decir `max`. Pegar esa salida.
2. Copiar `~/.config/opencode/settings.json` a `~/.config/opencode/backups/plan-costo-20260928/settings.json.bak` (crear el directorio si no existe).
3. Setear la env var de usuario a `high`.
4. Con `Edit` quirúrgico sobre `settings.json`, cambiar la clave `"claude-opus-5-5"` de `modelSettings` por `"claude-opus-5"`, dejando su valor `{"effortLevel": "high"}` intacto. **No** reescribir el archivo entero.
5. Correr `claude doctor` y pegar la salida.
6. Abrir un shell NUEVO y verificar que la env var lee `high`.

### 5. Verificación

```bash
powershell.exe -NoProfile -Command "[Environment]::GetEnvironmentVariable('CLAUDE_CODE_EFFORT_LEVEL','User')"
```

**Hoy imprime**: `max`
**Después de la fase imprime**: `high`

Y el settings:

```bash
node -e "const s=require(process.env.USERPROFILE+'/.claude/settings.json'); console.log(JSON.stringify(s.modelSettings))"
```

**Hoy imprime**: `{"claude-opus-5-5":{"effortLevel":"high"}}`
**Después**: `{"claude-opus-5":{"effortLevel":"high"}}`

Y el schema debe seguir válido:

```bash
claude doctor
```

No debe aparecer ninguna línea `Invalid settings`.

### 6. Criterio de aceptación

- [ ] La env var de usuario lee `high` **en un shell nuevo** (no en el que corrió el `Set`). Salida pegada.
- [ ] `modelSettings` apunta a `claude-opus-5`. Salida pegada.
- [ ] `claude doctor` sin líneas `Invalid settings`. Salida pegada.
- [ ] Existe el backup en `~/.config/opencode/backups/plan-costo-20260928/settings.json.bak` y es un JSON parseable.
- [ ] Queda escrito en el reporte de la fase, textual, que **el efecto esperado es sobre latencia y que el output era solo 9,9% del costo**, para que nadie lea una baja de costo donde no la hubo.
- [ ] **Caso que siempre se olvida**: verificar que el cambio NO rompió `ultracode`. Con `CLAUDE_CODE_EFFORT_LEVEL` distinto de `xhigh`, la orquestación de workflows dinámicos queda inactiva. Si el usuario usa `/code-review ultra`, hay que avisarle explícitamente en el reporte de la fase.
- [ ] **Segundo caso olvidado**: cambiar el effort a mitad de una sesión viva **invalida toda la caché de esa sesión** (Opus 5 no está en la lista de excepciones de cache-intact). El cambio debe aplicarse con las sesiones cerradas, o asumir el costo de un re-warm de 400K+. Dejarlo escrito.

### 7. NO tocar

- **El modelo de la sesión principal.** Sigue en Opus (decisión 1). Esta fase no toca `"model"` en settings.json ni corre `/model`.
- `effortLevel` top-level del settings.json — se deja en `high`. Solo se corrige la clave de `modelSettings`.
- Las variables `ANTHROPIC_*` — no se tocan en esta fase.
- Cualquier otra env var de usuario de Windows.

---

# FASE 2 — Default de modelo para subagentes

### 1. Archivos

- `~/.config/opencode/settings.json` — **modificar** (agregar bloque `env`)

### 2. Depende de

**F0** para medir. Independiente de F1.

```bash
ls ~/.config/opencode/scripts/token-audit.js && echo "F0 aplicada"
```

### 3. Contexto que necesitás

**El problema medido**: en septiembre hubo **2.009 despachos de subagente**. De esos, **647 (32,2%) salieron sin `model` explícito** y por lo tanto heredaron Opus del padre. Haiku se usó en **15 de 2.009 (0,7%)**.

**Por qué no se arregla pidiéndole al modelo que elija mejor**: la descripción del tool `Agent` — la que el orquestador lee en cada sesión — dice textualmente:

> *"Set this only when EXPLICITLY asked by the user for a specific model, never because the task seems small, simple, or cheap"*

El harness **le prohíbe** al orquestador bajar el modelo por iniciativa propia. Por eso esto se arregla con **configuración**, no con instrucciones. Principio ya establecido en esta máquina el 2026-08-25: *el texto INFORMA, solo los hooks OBLIGAN.*

**Precedencia vigente en v2.1.251+** (cambió; cualquier post anterior describe un comportamiento muerto):

```
1. parámetro `model` en la llamada al tool Agent
2. `model:` del frontmatter del agente
3. CLAUDE_CODE_SUBAGENT_MODEL          ← el default que falta
4. modelo de la sesión principal (fallback)
```

Confirmado de tres formas: doc oficial (https://code.claude.com/docs/en/sub-agents), y ambas claves presentes en el binario 2.1.283 (`CLAUDE_CODE_SUBAGENT_MODEL`, `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`).

**`settings.json` NO tiene bloque `env` hoy.** Hay que crearlo. Estado actual de las claves de primer nivel:

```
cleanupPeriodDays | attribution | permissions | hooks | statusLine | enabledPlugins |
extraKnownMarketplaces | outputStyle | effortLevel | modelSettings | autoUpdatesChannel |
tui | autoMemoryEnabled | skipDangerousModePermissionPrompt | theme |
remoteControlAtStartup | agentPushNotifEnabled | autoMode
```

**IDs de modelo vigentes al 2026-09-28** — usar los aliases, no IDs literales:

```
opus   → claude-opus-5
sonnet → claude-sonnet-5
haiku  → claude-haiku-4-5
```

⚠️ **NO usar** `claude-3-5-sonnet-20241022` ni `claude-3-5-haiku-20241022`. Esos IDs **existen en el binario y no darían error**, pero son modelos de 2024: bajarían al usuario dos generaciones en silencio.

**Trampa del sufijo `[1m]`**: la sesión principal corre en `claude-opus-5[1m]` (contexto de 1M). Según la doc, si el modelo del subagente pertenece a la misma familia que el de la sesión principal, el subagente corre en el **modelo exacto del padre, sufijo `[1m]` incluido**. Poner `sonnet` como default evita esa herencia por completo.

**Frontmatter actual de los 13 agentes globales** (`~/.config/opencode/agents/`) — ya está afinado, **no se toca en esta fase**:

```
jd-fix-agent   sonnet     sdd-archive   haiku      sdd-propose   opus
jd-judge-a     sonnet     sdd-design    opus       sdd-spec      sonnet
jd-judge-b     sonnet     sdd-explore   sonnet     sdd-tasks     sonnet
sdd-apply      sonnet     sdd-init      sonnet     sdd-verify    sonnet
                          sdd-onboard   haiku
```

El default solo actúa sobre los despachos que NO declaran modelo — que es exactamente el 32,2% del problema.

### 4. Qué hacer

1. Copiar `~/.config/opencode/settings.json` a `~/.config/opencode/backups/plan-costo-20260928/settings-f2.json.bak`.
2. Con `Edit` quirúrgico, agregar un bloque `env` de primer nivel con exactamente estas dos claves:
   ```json
   "env": {
     "CLAUDE_CODE_SUBAGENT_MODEL": "sonnet",
     "CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS": "8"
   }
   ```
   `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` baja el default de 20 a 8: es un techo contra el fan-out descontrolado, que la comunidad reporta como el multiplicador más violento (casos públicos de 102 y 415 agentes lanzados de una).
3. **NO** agregar `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` (decisión 3).
4. Correr `claude doctor` y pegar la salida.
5. Abrir una sesión nueva y despachar un subagente de prueba con el prompt exacto: `Respondé UNA sola línea: ¿qué modelo sos? No hagas nada más.` **sin** pasar el parámetro `model`.
6. Leer el transcript del subagente en `~/.config/opencode/projects/<proyecto>/<session>/subagents/agent-*.jsonl` y confirmar con Node que `message.model` dice `claude-sonnet-5`.

### 5. Verificación

```bash
node -e "const s=require(process.env.USERPROFILE+'/.claude/settings.json'); console.log(JSON.stringify(s.env))"
```

**Hoy imprime**: `undefined`
**Después**: `{"CLAUDE_CODE_SUBAGENT_MODEL":"sonnet","CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS":"8"}`

La verificación que de verdad cuenta — qué modelo corrió **de hecho**:

```bash
node -e "
const fs=require('fs'),path=require('path');
const dir=process.argv[1];
const f=fs.readdirSync(dir).filter(x=>x.endsWith('.jsonl')).sort((a,b)=>fs.statSync(path.join(dir,b)).mtime-fs.statSync(path.join(dir,a)).mtime)[0];
const models=new Set();
for(const l of fs.readFileSync(path.join(dir,f),'utf8').split('\n')){
  if(!l||l[0]!=='{')continue; let o;try{o=JSON.parse(l)}catch{continue}
  if(o.message&&o.message.model)models.add(o.message.model);
}
console.log(f,'→',[...models].join(', '));
" "<ruta al directorio subagents/ de la sesión de prueba>"
```

**Debe imprimir** `claude-sonnet-5`. Si imprime `claude-opus-5` o `claude-opus-5[1m]`, la fase **no** está hecha.

### 6. Criterio de aceptación

- [ ] `settings.json` tiene el bloque `env` con las dos claves. Salida pegada.
- [ ] `claude doctor` sin `Invalid settings`. Salida pegada.
- [ ] El subagente de prueba corrió **de hecho** en `claude-sonnet-5`, verificado leyendo su transcript. Salida pegada. **Esto no se da por bueno leyendo la config**: hay un bug abierto (issue #83920, v2.1.220) donde el parámetro `model` se ignora en silencio y el subagente hereda el modelo de la sesión. Verificar, no confiar.
- [ ] Ningún archivo de `~/.config/opencode/agents/*.md` fue modificado: `git status` no aplica acá, así que comparar con `ls -la ~/.config/opencode/agents/` y confirmar que los mtimes siguen en `jun. 4`.
- [ ] **Caso que siempre se olvida**: verificar que un agente con `model: opus` en frontmatter (por ejemplo `sdd-design`) **sigue corriendo en Opus** después del cambio. El default no debe pisar el frontmatter. Despachar `sdd-design` con una tarea trivial y confirmar el modelo en su transcript.
- [ ] **Segundo caso olvidado**: confirmar que el default tampoco pisa a los agentes built-in que ya traen su modelo (`Explore` viene en haiku). Si `Explore` pasa a correr en Sonnet, algo se configuró de más.

### 7. NO tocar

- **`~/.config/opencode/agents/*.md`** — ningún frontmatter se modifica en esta fase. La matriz por agente es trabajo de F3.
- `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` — prohibido por decisión 3.
- El modelo de la sesión principal (decisión 1).
- Los agentes de proyecto en `Red Kainet/.claude/agents/` — esta fase es solo global.
- `permissions`, `hooks`, `enabledPlugins` del settings.json.

---

# FASE 3 — Higiene de los workers mecánicos

### 1. Archivos

- `~/.config/opencode/agents/sdd-apply.md` — **modificar**
- `~/.config/opencode/agents/sdd-verify.md` — **modificar**
- `~/.config/opencode/agents/sdd-archive.md` — **modificar**

### 2. Depende de

**F2** aplicada, para no mezclar el efecto del default con el de la higiene.

```bash
node -e "const s=require(process.env.USERPROFILE+'/.claude/settings.json'); if(!s.env||s.env.CLAUDE_CODE_SUBAGENT_MODEL!=='sonnet')throw new Error('F2 NO aplicada'); console.log('F2 OK')"
```

### 3. Contexto que necesitás

**El problema medido**: cada spawn de subagente arrastra **~37k tokens de contexto estático** contra ~950 tokens de tarea real — el ~97% es piso fijo (medición pública sobre 95 sesiones / ~1.800 subagentes / 6,8B tokens, issue #74318). Un subagente arranca con caché **fría** y cae en el bucket de 5 minutos de TTL incluso con suscripción.

En esta instalación los subagentes promedian **138 mensajes por corrida a 165K de contexto**. Eso no es un worker mecánico: es una exploración larga.

**Claves de frontmatter verificadas presentes en el binario 2.1.283** (grep directo sobre `claude.exe`):

```
omitClaudeMd            ← el worker no carga CLAUDE.md user/project/local
disallowedTools         ← denylist; se aplica ANTES que la allowlist `tools`
maxTurns                ← techo de vueltas
effort                  ← override del effort de sesión, por agente
```

El binario etiqueta `Agent config (from agent frontmatter)` como fuente reconocida de effort, así que `effort:` por agente es real.

**Frontmatter actual de `sdd-apply.md`** (primeras 8 líneas, textual):

```yaml
---
name: sdd-apply
description: >
  Implement code changes from task definitions. Use when tasks are ready and implementation
  should begin. Reads spec, design, and tasks artifacts, then writes code following existing
  patterns. Marks tasks complete as it goes.
model: sonnet
tools: Read, Edit, Write, Glob, Grep, Bash, mcp__plugin_engram_engram__mem_search, mcp__plugin_engram_engram__mem_get_observation, mcp__plugin_engram_engram__mem_save, mcp__plugin_engram_engram__mem_update
```

Ya tiene `model` y `tools`. Le faltan `effort`, `maxTurns` y `omitClaudeMd`.

**Por qué estos tres agentes y no los trece**: `sdd-apply`, `sdd-verify` y `sdd-archive` son los que ejecutan un plan ya cerrado — transcripción, verificación y archivado. No arman el plan. Son exactamente el perfil donde bajar effort es seguro. `sdd-design` y `sdd-propose` quedan en Opus porque **arman** el plan (decisión 2).

⚠️ **Sobre `omitClaudeMd`**: los agentes built-in `Explore` y `Plan` ya lo usan. Pero acá hay un riesgo real: el CLAUDE.md global de esta máquina (3.546 bytes) contiene reglas que SÍ importan para un implementador — conventional commits, prohibición de `Co-Authored-By`, Strict TDD. **Aplicar `omitClaudeMd: true` solo a `sdd-archive`**, que mueve archivos y no escribe código. En `sdd-apply` y `sdd-verify` NO se aplica.

**Caveat medido sobre el TTL de caché de subagentes**: subir `subagentPromptCacheTtl` a `1h` a ciegas **empeora un 8,6%**, porque el write de 1h cuesta 2,0× contra 1,25× y el 98% del reuso ocurre dentro de ~34 segundos. **Esta fase NO toca el TTL.** Se deja anotado para una fase futura, solo si la medición muestra gaps largos reales.

### 4. Qué hacer

1. Copiar los tres `.md` a `~/.config/opencode/backups/plan-costo-20260928/agents/`.
2. En `sdd-apply.md`, agregar al frontmatter, después de la línea `model: sonnet`:
   ```yaml
   effort: medium
   maxTurns: 40
   ```
3. En `sdd-verify.md`, agregar:
   ```yaml
   effort: medium
   maxTurns: 30
   ```
4. En `sdd-archive.md`, agregar (este ya está en `model: haiku`):
   ```yaml
   effort: low
   maxTurns: 20
   omitClaudeMd: true
   ```
5. Verificar que el YAML sigue siendo válido en los tres archivos.
6. Despachar `sdd-archive` con una tarea trivial y confirmar en su transcript que corrió en Haiku y que terminó en menos de 20 vueltas.

### 5. Verificación

```bash
node -e "
const fs=require('fs');
const dir=process.env.USERPROFILE+'/.claude/agents/';
for(const f of ['sdd-apply.md','sdd-verify.md','sdd-archive.md']){
  const head=fs.readFileSync(dir+f,'utf8').split('---')[1]||'';
  const has=k=>new RegExp('^'+k+':','m').test(head);
  console.log(f.padEnd(18),'effort:',has('effort'),' maxTurns:',has('maxTurns'),' omitClaudeMd:',has('omitClaudeMd'));
}"
```

**Hoy imprime** `false false false` en las tres filas.
**Después**:

```
sdd-apply.md       effort: true  maxTurns: true  omitClaudeMd: false
sdd-verify.md      effort: true  maxTurns: true  omitClaudeMd: false
sdd-archive.md     effort: true  maxTurns: true  omitClaudeMd: true
```

Y el YAML tiene que parsear — si el frontmatter se rompe, Claude Code ignora el agente entero en silencio:

```bash
claude doctor
```

### 6. Criterio de aceptación

- [ ] El script de verificación imprime la matriz esperada. Salida pegada.
- [ ] `claude doctor` limpio. Salida pegada.
- [ ] Los tres agentes siguen apareciendo en el listado de agentes de una sesión nueva. **Si un frontmatter queda mal formado, el agente desaparece sin avisar** — verificar que los tres siguen listados.
- [ ] `sdd-archive` corrió de hecho en `claude-haiku-4-5`, verificado en su transcript. Salida pegada.
- [ ] **Caso que siempre se olvida**: `sdd-archive` con `omitClaudeMd: true` **ya no ve la regla de conventional commits ni la prohibición de `Co-Authored-By`**. Si ese agente hace algún commit, hay que meter esas dos reglas en el cuerpo de su propio `.md`. Verificar leyendo el agente si commitea; si lo hace, agregarlas.
- [ ] **Segundo caso olvidado**: `maxTurns` es un corte duro. Un `sdd-apply` que llegue a 40 vueltas se corta a la mitad del trabajo. Confirmar contra los transcripts históricos de septiembre cuántas vueltas usaba de verdad antes de fijar el número — si el p90 real supera 40, subirlo.

### 7. NO tocar

- **`sdd-design.md` y `sdd-propose.md`** — se quedan en `opus` sin `effort`. Arman el plan (decisión 2).
- `jd-judge-a.md`, `jd-judge-b.md`, `jd-fix-agent.md` — el ciclo de judgment-day es revisión adversarial; bajarle el effort degrada justo lo que se le pide. Fuera de alcance.
- `~/.config/opencode/settings.json` — esta fase es solo frontmatter.
- `subagentPromptCacheTtl` — prohibido en esta fase por el caveat de arriba.
- `tools:` de los tres agentes — las allowlists ya existen y están bien. No tocar.

---

# FASE 4 — Disciplina de contexto del orquestador (la grande)

### 1. Archivos

- `~/.config/opencode/plugins/harness/context-guard.js` — **crear**
- `~/.config/opencode/settings.json` — **modificar** (cablear el hook)
- `~/.config/opencode/rules/orchestrator-context.md` — **crear**

### 2. Depende de

**F0**, imprescindible: sin la línea base no hay forma de probar que esta fase sirvió.

```bash
ls ~/.config/opencode/scripts/token-audit.js && node -e "require(process.env.USERPROFILE+'/.claude/docs/costo-baseline-20260928.json'); console.log('baseline OK')"
```

### 3. Contexto que necesitás

**Esta fase ataca el 64,9% del costo de la última semana.** Las tres anteriores juntas atacan menos del 20%.

**El mecanismo, medido**: el hilo principal promedia 4.261 mensajes por transcript a 279K de contexto. Cada turno **re-lee todo el historial** a tarifa de cache read. La aritmética:

```
a 500K de contexto: 500.000 × $0,50/MTok = $0,25 por turno, solo por releer
                    100 turnos = $25 antes de generar una línea
a  45K de contexto: $0,0225 por turno → 100 turnos = $2,25
```

**~11× de diferencia, generada solo por el tamaño del contexto.**

**Qué llena ese contexto** — desglose de los `tool_result` residentes en la sesión más cara (`e9bba9c6`, $16.957, 57.508 mensajes):

| tool | MB residentes | % |
|---|---|---|
| **Read** | **66,8** | **81,8%** |
| Bash | 6,7 | 8,3% |
| **Agent** (informes de subagentes) | **3,1** | **3,8%** |
| Grep | 2,1 | 2,6% |

**Los informes de subagentes son el 3,8%. Los archivos que lee el orquestador son el 82%.**

Conclusión contraintuitiva y central de esta fase: **no hay que usar menos subagentes, hay que usar más — para leer.** Un subagente tiene contexto desechable: lee 40 archivos, devuelve 1.500 tokens de resumen, y muere. El orquestador que lee esos 40 archivos los arrastra por el resto de la sesión, re-leídos a precio Opus en cada turno.

Lo dice el propio skill `subagent-driven-development`, textual:

> *"Everything you paste into a dispatch prompt — and everything a subagent prints back — stays resident in your context for the rest of the session and is re-read on every later turn. Hand artifacts over as files."*

Y Anthropic sobre el patrón: cada subagente *"might explore extensively, using tens of thousands of tokens or more, but returns only a condensed, distilled summary (often 1,000-2,000 tokens)."*

**Dato oficial**: `/clear` cuesta **cero**. `/compact` lee la conversación que resume, así que compactar 500K **es** un request de 500K. De la doc de costos: *"When you want a fresh start instead of continuity, `/clear` costs nothing."*

**El sistema de hooks que ya existe en esta máquina** (no reinventarlo, extenderlo):

```
~/.config/opencode/plugins/harness/track.js       PostToolUse  → escribe estado en hooks/state/<session_id>.*
~/.config/opencode/plugins/harness/stop-gate.js   Stop         → bloquea si hay .ui sin .browser
~/.config/opencode/plugins/harness/routing-map.js SessionStart → inyecta gates + tabla de ruteo
~/.config/opencode/plugins/harness/auto-recall.js UserPromptSubmit → inyecta memorias
```

Convención establecida: los hooks están en **Node** (no hay `jq` en esta máquina), escriben estado en `~/.config/opencode/plugins/harness/state/<session_id>.<sufijo>`, y se autolimpian a los 7 días. Los que bloquean escriben un archivo marcador para disparar **una sola vez por sesión** (anti-loop).

**Cómo un hook lee el tamaño del contexto**: el payload JSON que Claude Code pasa a un hook por stdin incluye `session_id` y `transcript_path`. El hook puede leer la última línea con `usage` de ese transcript y sumar `input_tokens + cache_creation_input_tokens + cache_read_input_tokens`. Ese es el contexto real del último turno.

**El sistema `~/.config/opencode/rules/`** ya existe y se usa: archivos con frontmatter `paths:` que se cargan **solo** cuando Claude lee un archivo que matchea el glob. Cuestan cero contexto si no matchea. Ejemplos vivos: `ui-verification.md`, `tests.md`, `risk-bearing-code.md`.

⚠️ **Diseño deliberadamente conservador**: este hook **avisa, no bloquea**. Un gate duro sobre el tamaño del contexto cortaría trabajo legítimo a mitad de camino. La versión que bloquea, si se quiere, es una fase posterior y con datos de esta.

### 4. Qué hacer

1. Crear `~/.config/opencode/plugins/harness/context-guard.js`, hook de tipo `PostToolUse` con matcher `Read`:
   - Lee el payload de stdin, saca `transcript_path`.
   - Calcula el contexto del último turno (`input + cache_creation + cache_read` del último mensaje con `usage`).
   - Lleva la cuenta acumulada de bytes de `tool_result` de `Read` en `hooks/state/<session_id>.reads`.
   - Si el contexto supera **250.000 tokens** Y todavía no avisó en esta sesión (marcador `hooks/state/<session_id>.ctxwarn`), emite un aviso por `additionalContext` con: el contexto actual, cuántos MB de Reads lleva acumulados, y la instrucción concreta de delegar las próximas lecturas a un subagente que devuelva un resumen.
   - Segundo umbral en **450.000** tokens con su propio marcador, con el mensaje de cortar la sesión: guardar el estado en un archivo del repo y `/clear`.
   - Falla suave: cualquier excepción → `process.exit(0)` sin emitir nada. Un hook roto no puede trabar una sesión.
2. Cablear en `settings.json` dentro de `hooks.PostToolUse`, **preservando la entrada existente** que tiene el matcher `Write|Edit|Bash|mcp__.*playwright.*|mcp__.*chrome-devtools.*`. Agregar una entrada nueva con matcher `Read`, no modificar la que está.
3. Crear `~/.config/opencode/rules/orchestrator-context.md` con frontmatter `paths:` que matchee archivos grandes de código (`**/*.{js,ts,jsx,tsx,py,go,java,sql}`), cuyo contenido sea la regla de delegación: *antes de leer más de 3 archivos para responder una pregunta, despachar un subagente que lea y devuelva un resumen.* Redactarla en inglés, como las otras tres reglas del directorio.
4. Correr `claude doctor`.
5. Escribir una prueba en `~/.config/opencode/scripts/test-context-guard.js` que alimente al hook con un payload sintético de 300K y verifique que emite el aviso, y con uno de 100K verificando que no emite nada.
6. Correr la prueba y **mutation-testear**: romper el umbral a propósito y confirmar que el test falla.

### 5. Verificación

```bash
node ~/.config/opencode/scripts/test-context-guard.js
```

**Hoy falla**: el archivo no existe.
**Después**: imprime los casos en verde y sale con exit 0. Casos mínimos:

```
[PASS] contexto 100K  → no emite aviso
[PASS] contexto 300K  → emite aviso de delegación
[PASS] contexto 300K, segunda vez → NO repite (marcador)
[PASS] contexto 500K  → emite aviso de cortar sesión
[PASS] transcript inexistente → exit 0 sin emitir (falla suave)
[PASS] JSON de stdin corrupto → exit 0 sin emitir (falla suave)
```

Mutation test, obligatorio:

```bash
# cambiar el umbral de 250000 a 999999999 en context-guard.js
node ~/.config/opencode/scripts/test-context-guard.js   # DEBE fallar con exit != 0
# revertir
```

Y que las reglas sigan sanas:

```bash
node ~/.config/opencode/scripts/test-rules.js
```

Debe seguir en 20/20.

### 6. Criterio de aceptación

- [ ] `node ~/.config/opencode/scripts/test-context-guard.js` en verde. Salida pegada.
- [ ] El mutation test **falla** al romper el umbral. Salida pegada. Un test que no falla cuando rompés el código no es un test.
- [ ] `node ~/.config/opencode/scripts/test-rules.js` sigue en 20/20. Salida pegada.
- [ ] `node ~/.config/opencode/scripts/test-hooks.js` sigue en 18/18 — el hook nuevo no rompió los existentes. Salida pegada.
- [ ] `claude doctor` limpio. Salida pegada.
- [ ] La entrada preexistente de `hooks.PostToolUse` (matcher `Write|Edit|Bash|mcp__.*`) **sigue intacta**, verificado imprimiendo el bloque `hooks` completo.
- [ ] En una sesión real, el aviso aparece **una sola vez** al cruzar 250K. Pegar la captura del aviso.
- [ ] **Caso que siempre se olvida**: el hook corre en `PostToolUse` de `Read`, que es la tool más frecuente de la sesión (4.419 llamadas en la sesión grande). **Si el hook tarda 200ms, son 15 minutos de latencia acumulada.** Medir el tiempo de una invocación y dejarlo escrito: debe estar por debajo de 30ms. Si lee el transcript entero cada vez, va a ser lentísimo — leer solo el final del archivo.
- [ ] **Segundo caso olvidado**: los subagentes también disparan `PostToolUse`. Confirmar que el hook NO avisa dentro de un subagente (su contexto de 165K es normal y el aviso no aplica). Detectarlo por la presencia de `/subagents/` en `transcript_path`.
- [ ] **Tercer caso olvidado**: `~/.config/opencode/plugins/harness/state/` se autolimpia a los 7 días. Confirmar que los marcadores nuevos (`.ctxwarn`, `.reads`) entran en esa limpieza y no se acumulan para siempre.

### 7. NO tocar

- **`~/.config/opencode/plugins/harness/stop-gate.js`, `track.js`, `routing-map.js`, `auto-recall.js`** — ninguno se modifica. El hook nuevo es un archivo aparte.
- La entrada existente de `hooks.PostToolUse` en `settings.json` — se **agrega** una entrada, no se edita la que está.
- `~/.config/opencode/rules/{ui-verification,tests,risk-bearing-code}.md` — se agrega una regla, no se toca ninguna.
- `~/.config/opencode/AGENTS.md` — la regla nueva va en `rules/`, que carga bajo demanda. No agregar nada al CLAUDE.md global: compite con la tarea real en todas las sesiones de todos los proyectos.
- Los transcripts en `~/.config/opencode/projects/**` — read-only.

---

## Cómo se mide si todo esto sirvió

Una semana después de aplicar las cuatro fases:

```bash
node ~/.config/opencode/scripts/token-audit.js <fecha-de-hoy-menos-7-dias>
```

Comparar contra `~/.config/opencode/instructions/costo-baseline-20260928.json`. Las tres cifras que importan:

| Métrica | Base 2026-09-21→28 | Objetivo |
|---|---|---|
| `cache_read` del principal, % del total | **64,9%** | **< 45%** |
| subagentes, % del total | 14,7% | 10-20% (puede SUBIR: es lo buscado) |
| `output` del principal, % del total | 9,9% | ≤ 9,9% |

⚠️ **Que el % de subagentes suba es señal de éxito, no de fracaso.** Si el orquestador delega las lecturas, el trabajo se mueve a un lane más barato. Lo que tiene que bajar es el **total absoluto en dólares**, no el porcentaje de subagentes.

---

## STOP

Este archivo es un plan. **No se implementa nada hasta que el usuario lo revise y lo apruebe.**
