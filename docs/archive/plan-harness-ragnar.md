# Plan — Harness C: Opus planifica, Ragnar implementa, Opus decide

**Objetivo:** construir la herramienta `ragnar` (worktrees, despacho de fases a Hermes, teardown, barrido,
chequeo de planes), el aviso "sin proceso" del panel, y los documentos del harness que la usan.
Diseño aprobado: `C:\Users\TradeStars\.claude\docs\superpowers\specs\2026-10-23-harness-ragnar-design.md`.

---

## Decisiones cerradas

Decididas por el usuario (2026-10-23):

1. **Ragnar** es Hermes Agent con el modelo `deepseek-v4-flash` (proveedor `custom`, `https://api.nan.builders/v1`).
   Es el implementador por defecto de todos los planes. Sonnet entra solo como escalada, con permiso explícito
   del usuario.
2. **Opus es el único juez de "terminado".** Corre la verificación de la fase, lee el diff y mira las capturas.
   El `ESTADO: HECHO` de Ragnar es un reporte, no un veredicto.
3. **Tres intentos fallidos** de la misma fase → Opus registra la falla exacta en Engram, se la reporta al
   usuario con evidencia y pregunta "¿se la paso a sonnet?". Nada escala sin un sí.
4. **Cierre manual desde el panel** (`end_reason = 'closed_from_panel'`) no es fallo y no consume intento.
   Opus deja de despachar esa fase y pregunta por qué la cerró.
5. **Máximo 5 Ragnar a la vez.** Medido: el proveedor limita a 7 llamadas en vuelo por API key
   (`HTTP 429 ... Limit type: max_parallel_requests. Current limit: 7`). Un 429 no cuenta como intento: se
   espera la hora de reinicio que informa el proveedor y se reintenta.
6. **Worktrees en HEAD detached** dentro de `<repo>/.worktrees/`. Nunca se crean ramas.
7. **Commits:** Opus commitea sin pedir permiso SOLO dentro de worktrees, sin push. En `main`, siempre con el OK
   del usuario.
8. **`.env`:** Opus copia el `.env` del repo al worktree para que Ragnar pueda levantar y validar el código real.
   Ragnar puede correr procesos que lo cargan, pero nunca lo abre, imprime, copia ni edita. Una variable nueva
   la agrega Opus. Antes de que Ragnar arranque se comprueba con `git check-ignore` que el `.env` copiado no se
   pueda commitear.
9. **Teardown obligatorio** al terminar cada despacho:
   - el proceso Hermes está muerto;
   - su sesión está cerrada en `state.db` (`end_reason = 'killed'`, salvo que ya diga `closed_from_panel`);
   - todo servidor, watcher, navegador o contenedor del worktree está abajo.
   Se comprueba con listas vacías de procesos, sesiones y contenedores, y hay un barrido al inicio y al final
   de cada plan. Motivo: la máquina ya se saturó por terminales olvidadas, y un Hermes matado con
   `taskkill /F` nunca escribe `ended_at`, así que el panel lo muestra abierto para siempre.
10. **Un worktree se borra solo si todo está en `main`:**
    - `git merge-base --is-ancestor <HEAD del worktree> main` tiene que pasar;
    - `git status --porcelain` del worktree tiene que estar vacío;
    - nunca se usa `git worktree remove --force`;
    - el teardown baja procesos, nunca borra código.
11. **Planes en grupos:**
    - las fases de un grupo corren en paralelo, cada una en su worktree, y los grupos corren uno tras otro;
    - dos fases del mismo grupo nunca tocan el mismo archivo;
    - lo compartido va en una **fase de conexión**, la última del grupo.
12. **Registro uniforme en Engram por cada intento**, haya pasado o fallado. El formato está en la Fase 10.
13. **El análisis semanal** de esos registros lo hace Opus a mano.
14. **El panel muestra "sin proceso"** cuando una sesión abierta ya no tiene proceso vivo.

Decisiones técnicas de este plan (tomadas por Opus; el ejecutor no las reabre):

15. **Puertos:** bloque `493xx` reservado a worktrees de Ragnar.
    - El slot `s` (0-9) da `493s0` para backend, `493s1` para frontend y `493s2`-`493s9` para auxiliares.
    - Slot `0` = `49300`/`49301`/`49302-49309`; slot `3` = `49330`/`49331`/`49332-49339`.
    - Hay 10 slots en total.
16. **Contenedores:** `docker compose -p <proyecto> down`, **sin** `--volumes`, para no borrar datos.
    - Funciona sin archivo compose: con `-p` y sin `-f`, Compose reconstruye el proyecto desde las etiquetas de
      los contenedores. Verificado en el código fuente de docker/compose (`projectOrName`, `down.go`).
    - El proyecto compose de un worktree se llama `ragnar-<slug>`.
17. **Integración por plan:**
    - Cada plan tiene un worktree de integración `<slug>-int`, creado desde `main`, donde Opus commitea primero
      el archivo del plan.
    - Cada fase nace de la cabeza actual de `-int`.
    - Una fase aprobada se commitea en su worktree y se integra con `git -C <int> merge --no-edit <sha>`. Es
      **merge, nunca cherry-pick**, para que el commit de la fase quede como ancestro de `main` y el gate de la
      decisión 10 pase.
18. **`ragnar dispatch` hace el teardown solo**, apenas sale Hermes. Si Opus levanta algo para su propia
    verificación, corre `ragnar teardown` de nuevo.
19. **Sesión fantasma:**
    - `source = 'oneshot'` sin proceso vivo y con más de 2 minutos desde su inicio;
    - o `source = 'subagent'` cuyo padre ya terminó. Un padre que cerró con `end_reason = 'compression'` sigue
      vivo en su continuación: cuenta como terminado solo si la última sesión de la cadena terminó, y si no se
      puede identificar la continuación, no cuenta como terminado;
    - solo son candidatas las sesiones con `cwd` dentro de un worktree del registro de Ragnar (el usuario también
      tiene worktrees propios en `.worktrees\`);
    - las `source = 'cli'` (sesiones interactivas del usuario) nunca se tocan.
    (Ajuste del 2026-10-23, judgment-day del Bloque 1, rulings 11 y 12 del ledger.)
20. **Código y estado:** la herramienta vive en el repo de Hermes (`C:\Users\TradeStars\AppData\Local\hermes`,
    remoto `Yainiel2104/harnes-hermes`) en `ragnar/`. Es Node ESM, sin dependencias externas, y usa
    `node:sqlite`. Su estado en disco va en `ragnar/state/`, que es ignorado.

21. **Tipo `docs`:** se agrega a los tipos de fase del diseño (backend, frontend, ui, migracion, test, debug,
    conexion) para las fases que solo cambian documentos, como la 9 y la 10.
22. **Quién ejecuta ESTE plan:** el harness todavía no existe, así que cada fase la ejecuta un subagente con el
    `Modelo` indicado, más el revisor Opus de siempre. El campo `Ejecutor` se llena igual para que el plan pase
    su propio `plan-check`. Desde el bloque 3 la CLI ya existe y la Fase 9 puede despacharse con
    `ragnar dispatch` como primera prueba real, si el usuario lo aprueba en el gate del bloque 2.

## Cobertura del pedido

| Pedido del usuario | Fase(s) |
|---|---|
| Ragnar implementa cada fase y Opus decide si pasó | 7, 8, 10 |
| Fallo de Ragnar: evidencia y pregunta antes de pasar a sonnet | 10 |
| Cierre desde el panel no es fallo: parar y preguntar | 2, 7, 10 |
| Fases en paralelo, máximo 5 Ragnar a la vez | 3, 7 |
| Worktree con `.env` para validar el código real | 4 |
| Validación visual de Ragnar con capturas | 7, 9 |
| Cerrar Hermes, procesos y contenedores al terminar cada fase | 6, 7 |
| Barrido al inicio y al final de cada plan | 6, 8, 10 |
| El panel distingue sesiones sin proceso | 5 |
| Borrar un worktree solo si todo está en `main` | 4, 8 |
| Commits libres en worktrees, en `main` solo con OK | 10 |
| Registro uniforme en Engram y análisis semanal | 10 |

## Restricciones globales

- **TDD estricto:** el test se escribe primero, se corre y se ve fallar, y recién ahí va el código. Nunca se
  debilita un test.
- **Idioma:** código, identificadores y comentarios en inglés, como el resto del repo de Hermes. Los textos que
  ve el usuario (mensajes de la CLI, textos del panel, documentos para Ragnar) en español latino con tú.
- **Comentarios:** densidad baja; explican el porqué, no el qué (ver `panel/server/close.js` como referencia
  de estilo).
- **Archivos prohibidos:** nadie lee ni imprime `.env`, `auth.json`, `config.yaml` ni `.credentials.json`.
- **`state.db` real** (`C:\Users\TradeStars\AppData\Local\hermes\state.db`) solo se escribe a través de las
  funciones de `ragnar/lib/sessions.js`. Los tests usan una base temporal.
- **Procesos:** nunca matar procesos que no se hayan identificado como propios del worktree. El PID 32676 (otra
  sesión) nunca se toca.
- **Git:** sin commits ni ramas de parte del ejecutor; los commits los hace Opus. En `~/.claude` hay cambios
  ajenos sin commitear (`CLAUDE.md`, `output-styles/`, `plugins/`, `settings.json`, `skills/`): no se tocan ni
  se stagean.
- **Bandera:** no aplica a la herramienta. `ragnar` es una CLI nueva que nadie llama hasta que la Fase 10 apunta
  los documentos a ella; esa es la "bandera" del harness, y por eso la Fase 10 va al final, después de la
  prueba de punta a punta.

## Antes de empezar (Opus, con OK del usuario)

1. En el repo de Hermes están sin commitear dos arreglos del panel ya validados: el hover del carril y el estado
   "Interrumpida" del benchmark. La Fase 5 toca esos mismos archivos, así que se commitean primero en `main`
   **con el OK del usuario**:
   - Comprobar: `git -C "C:/Users/TradeStars/AppData/Local/hermes" status --short` lista solo
     `panel/index.html`, `panel/server/interpret.js`, `panel/server/interpret.test.js`,
     `panel/server/snapshot.js`, `panel/server/snapshot.test.js`, `panel/src/main.js` y `panel/src/style.css`.
2. Crear el worktree de integración:
   `git -C "C:/Users/TradeStars/AppData/Local/hermes" worktree add --detach .worktrees/harness-c-int main`.
   `.worktrees/` ya está ignorado por la allowlist de `.gitignore`.
3. Cada fase de los bloques 1 y 2 corre en su propio worktree, creado desde la cabeza de `harness-c-int`:
   `git -C "C:/Users/TradeStars/AppData/Local/hermes" worktree add --detach .worktrees/harness-c-f<N> <sha de harness-c-int>`.
   Las rutas de la sección de cada fase son relativas a la raíz de ese worktree.

## Verificación por niveles

El ejecutor sigue estos comandos y no los de ninguna skill. No hay typecheck: el código es JS.

- **Por fase:** solo los tests de la fase, desde la raíz del worktree:
  `node --no-warnings --test ragnar/lib/<archivo>.test.js` (o el comando exacto que dé la fase).
- **Por bloque:** `npm --prefix ragnar test` y `npm --prefix panel test`, una vez cada uno, en el gate.
- **Final:** las dos suites, `npm --prefix panel run build`, la prueba de punta a punta
  `node --no-warnings --test ragnar/test/e2e.test.js` y la prueba real descrita en "Verificación final".

Estos archivos obligan a correr la suite completa aunque cambien dentro de una fase, porque la detección de tests
relacionados no los ve:
- `ragnar/package.json`
- `panel/package.json`
- `.gitignore`
- `panel/server/close.js` (lo importa `ragnar/`)
- `panel/server/system.js` (lo importa `ragnar/`)

## Bloques y grupos

| Bloque | Grupos | Fases | Cierra |
|---|---|---|---|
| 🔒 **1** | G1 (paralelo): F1, F5 · G2 (paralelo): F2, F3, F4 | 1-5 | Primitivas: sistema operativo, sesiones, chequeo de planes, worktrees, panel "sin proceso". 🔒 porque copia secretos (`.env`) y decide qué worktree se puede borrar. |
| 🔒 **2** | G3 (paralelo): F6, F7 · G4 (conexión): F8 | 6-8 | Teardown, barrido, despacho y la CLI con su prueba de punta a punta. 🔒 porque mata procesos y escribe `state.db`. |
| **3** | G5 (paralelo): F9, F10 | 9-10 | Reglas de Ragnar (SOUL.md) y documentos del harness de Claude. |

Gate de cada bloque:
1. Las dos suites completas.
2. Una ola de arreglos para los hallazgos Minor del bloque.
3. Una re-revisión acotada.
4. `judgment-day` una sola vez, solo en los bloques 🔒.

## Revisión

- Un revisor Opus por fase.
- Los hallazgos Critical, Important y de incumplimiento de spec se corrigen dentro de la fase.
- Los Minor van al ledger (`.harness/ledger/plan-harness-ragnar/progress.md`) y se corrigen en la ola del
  bloque. Una fase nunca se repite por un Minor.

## Orden

F1 ∥ F5 → F2 ∥ F3 ∥ F4 → F6 ∥ F7 → F8 → F9 ∥ F10.

- **Se pueden entregar solas:** F5 (aviso "sin proceso" del panel) y F3 (chequeo de planes).
- **La más riesgosa:** F6, el teardown. Decide qué procesos matar; un criterio laxo mata procesos del usuario
  y uno estricto deja fantasmas.

---

## Grupo G1 — Base (paralelo)

### Fase 1 — Esqueleto de `ragnar/` y capa del sistema operativo

- **Grupo:** G1
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `.gitignore` — modificar
  - `ragnar/package.json` — crear
  - `ragnar/lib/paths.js` — crear
  - `ragnar/lib/paths.test.js` — crear
  - `ragnar/lib/os.js` — crear
  - `ragnar/lib/os.test.js` — crear

**Depende de:** nada. Comprobación de que la fase no está hecha: `test ! -d ragnar` (imprime nada y sale 0).

**Contexto que necesitas**

`.gitignore` actual del repo (allowlist: todo está ignorado salvo lo nombrado):
```
/*

!/.gitignore
!/README.md
!/SOUL.md
!/config.redacted.yaml
!/memories/
!/skills/
!/cron/
!/hooks/
!/harness-backup/
!/shell-init.sh
!/panel/

/panel/node_modules/
/panel/dist/

*.lock
*.bak-*
```

`panel/package.json` es el modelo a clonar para `ragnar/package.json`:
```json
{ "name": "ragnar-panel", "private": true, "version": "0.1.0", "type": "module",
  "scripts": { "test": "node --no-warnings --test" } }
```

Patrón a clonar para la capa del sistema operativo: `panel/server/system.js`. Lista procesos con PowerShell CIM
y mata árboles con `taskkill`:
```js
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
const LIST_PROCESSES = `
Get-CimInstance Win32_Process -Filter "Name='hermes.exe' OR Name='python.exe' OR Name='pythonw.exe'" |
  ForEach-Object { [pscustomobject]@{
    pid = $_.ProcessId; ppid = $_.ParentProcessId; commandLine = $_.CommandLine
    startedAt = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } } |
  ConvertTo-Json -Compress`;
// ...
const { stdout } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", LIST_PROCESSES], { windowsHide: true });
if (!stdout.trim()) return [];
const parsed = JSON.parse(stdout);
return Array.isArray(parsed) ? parsed : [parsed];
// ...
await run("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
```
Diferencia clave: `ragnar` necesita **todos** los procesos, no solo Hermes, porque un servidor de desarrollo
puede ser `node.exe`, `cmd.exe` o `chrome.exe`. Algunos procesos del sistema no tienen `CreationDate`: en ese
caso `startedAt` es `0`.

Entorno de la máquina: Docker 29.9.1 y Compose v5.6.0 están instalados. `Get-NetTCPConnection` existe.

**Interfaces** (lo que esta fase expone; las fases 2, 4, 5, 6 y 7 lo importan tal cual):
```js
// ragnar/lib/paths.js
export function normPath(p): string                // "/" → "\", sin "\" final, en minúsculas
export function isInside(child, parent): boolean   // child === parent o child está debajo de parent (normalizados)
export function commandLineMentions(commandLine, dir): boolean
  // true si commandLine contiene dir, sin importar mayúsculas ni el tipo de barra
  // ("C:/a/b" y "C:\\a\\b" cuentan igual). commandLine null → false.

// ragnar/lib/os.js
// Proc = { pid: number, ppid: number, name: string, commandLine: string|null, startedAt: number /* epoch ms, 0 si se desconoce */ }
export function parseProcessJson(stdout: string): Proc[]           // "" → [], objeto único → [obj], arreglo → arreglo
export function parseListenerJson(stdout: string): { port: number, pid: number }[]  // mismas reglas
export function parseComposeLines(stdout: string): { project: string, workingDir: string }[]
  // una línea por contenedor con el formato "proyecto|working_dir"; ignora líneas vacías y las de proyecto vacío
export function createOs(): {
  listAllProcesses(): Promise<Proc[]>,
  listListeners(ports: number[]): Promise<{ port, pid }[]>,   // [] si ports está vacío
  killTree(pid: number): Promise<void>,      // taskkill /T /F; si el proceso ya no existe, no lanza
  dockerAvailable(): Promise<boolean>,       // `docker info` sale 0
  composeContainers(): Promise<{ project, workingDir }[]>,   // `docker ps -a --format '{{.Label "com.docker.compose.project"}}|{{.Label "com.docker.compose.project.working_dir"}}'`
  composeDown(project: string): Promise<void>,              // `docker compose -p <project> down` — NUNCA --volumes
}
```

PowerShell para listar todos los procesos:
```
Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{
  pid = $_.ProcessId; ppid = $_.ParentProcessId; name = $_.Name; commandLine = $_.CommandLine
  startedAt = if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { 0 } } } |
  ConvertTo-Json -Compress
```
PowerShell para los puertos en escucha (`<lista>` = puertos separados por coma):
```
Get-NetTCPConnection -State Listen -LocalPort <lista> -ErrorAction SilentlyContinue |
  ForEach-Object { [pscustomobject]@{ port = $_.LocalPort; pid = $_.OwningProcess } } | ConvertTo-Json -Compress
```

**Qué hacer**
1. Agregar al `.gitignore`, debajo de `!/panel/`, la línea `!/ragnar/`. Debajo de `/panel/dist/`, agregar
   `/ragnar/node_modules/` y `/ragnar/state/`.
2. Crear `ragnar/package.json`: `{"name":"ragnar","private":true,"version":"0.1.0","type":"module","scripts":{"test":"node --no-warnings --test"}}`.
3. Escribir `ragnar/lib/paths.test.js` con estos casos y verlo fallar:
   - las dos barras;
   - mayúsculas;
   - barra final;
   - `isInside` del mismo dir, de un subdir y de un hermano con prefijo común (`C:\a\b` no está dentro de `C:\a\bc`);
   - `commandLineMentions` con ruta entre comillas, con barras normales y con `null`.
4. Implementar `ragnar/lib/paths.js`.
5. Escribir `ragnar/lib/os.test.js` y verlo fallar. Cubre los tres parsers con salida vacía, un objeto, un
   arreglo y líneas de compose vacías.
6. Implementar `ragnar/lib/os.js`.

**Verificación**
- `node --no-warnings --test ragnar/lib/paths.test.js ragnar/lib/os.test.js` — falla hoy (no existen) y pasa al
  final.
- Prueba contra el sistema real:
  `node --input-type=module -e "import('./ragnar/lib/os.js').then(async m=>{const o=m.createOs();const ps=await o.listAllProcesses();console.log(ps.length>50, ps.some(p=>p.pid===process.pid), await o.dockerAvailable()!==undefined)})"`
  Tiene que imprimir `true true true`.

**Criterio de aceptación**
- [ ] `isInside("C:\\a\\bc", "C:\\a\\b")` es `false`.
- [ ] `commandLineMentions(null, "C:\\x")` es `false`, sin lanzar.
- [ ] `listListeners([])` devuelve `[]` sin lanzar PowerShell.
- [ ] `killTree` de un PID inexistente no lanza.
- [ ] `composeDown` nunca pasa `--volumes`; un test lo verifica sobre los argumentos que arma.
- [ ] `git -C <worktree> check-ignore -q ragnar/state/x` sale 0, y `git -C <worktree> check-ignore -q ragnar/lib/os.js` sale 1.

**NO tocar:** `panel/`, `SOUL.md`, `config.yaml`, `state.db`.

**Modelo:** `sonnet` — son 6 archivos, y la capa de PowerShell requiere criterio.

---

### Fase 5 — Panel: aviso "sin proceso" en los carriles

- **Grupo:** G1
- **Tipo:** ui
- **Ejecutor:** ragnar
- **Archivos:**
  - `panel/server/server.js` — modificar
  - `panel/server/snapshot.js` — modificar
  - `panel/server/snapshot.test.js` — modificar
  - `panel/src/main.js` — modificar
  - `panel/src/style.css` — modificar

**Depende de:** el paso 1 de "Antes de empezar". Comprobación:
`git -C "C:/Users/TradeStars/AppData/Local/hermes" status --short panel` no imprime nada.

**Contexto que necesitas**

El panel (`http://127.0.0.1:49200`) muestra en "En curso" las sesiones abiertas de `state.db`. Hoy, una sesión
cuyo proceso murió sin cerrarse se ve como "Sin actividad hace mm:ss" durante 30 minutos
(`ABANDONED_AFTER_MS` en `panel/server/snapshot.js:13`). Se quiere que se vea como **"Sin proceso"**, para que un
fantasma se distinga de un Hermes que está pensando.

`panel/server/snapshot.js` — así se arma cada trabajo (`readJobs`, líneas 67-87):
```js
function readJobs(db, now) {
  const sessions = db.prepare(`
    SELECT s.id, s.model, s.cwd, s.started_at, s.tool_call_count, s.input_tokens, s.output_tokens,
      (SELECT MAX(m.timestamp) FROM messages m WHERE m.session_id = s.id) AS last_at
    FROM sessions s WHERE s.ended_at IS NULL AND s.archived = 0 ORDER BY s.started_at
  `).all();
  return sessions
    .filter(s => now - ms(s.last_at ?? s.started_at) < ABANDONED_AFTER_MS)
    .map(s => { /* ... */ return {
        id: s.id, model: s.model, task: ..., startedAt: ms(s.started_at), lastAt, stalled: now - lastAt > STALLED_AFTER_MS,
        tools: ..., tokens: ..., calls: finishedCalls(db, s),
      }; });
}
// ...
export async function readSnapshot({ db, benchDir, now = Date.now() }) {
  return { now, jobs: readJobs(db, now), ...readHistory(db, now), bench: await readBench(benchDir, now) };
}
```

`panel/server/server.js` — el snapshot se cachea 1 s (`SNAPSHOT_TTL_MS = 1000`, línea 13). El servidor recibe
`system` (`createPanelServer({ dbFile, benchDir, distDir, system = createSystem(path.dirname(dbFile)) })`,
línea 32). `system.listProcesses()` (PowerShell, tarda alrededor de 1 s) devuelve los procesos
`hermes.exe`/`python.exe`, y `system.readLeases()` devuelve las sesiones interactivas.

`panel/server/close.js` ya exporta el criterio para saber qué proceso está detrás de una sesión:
```js
export function findSessionRoots({ session, leases, processes }) // session = { id, cwd, model }; devuelve PIDs raíz ([] si no hay proceso)
```

Columnas reales de `sessions` que importan:
- `source` (`'oneshot'`, `'cli'` o `'subagent'`);
- `parent_session_id`;
- `ended_at` (epoch en segundos, REAL).

`panel/src/main.js:228-234`:
```js
function updateLaneText(lane) {
  const { job, li, refs } = lane;
  li.classList.toggle("is-stalled", job.stalled);
  const lastCall = job.calls.at(-1);
  refs.last.textContent = job.stalled ? `Sin actividad hace ${fmtClock(Date.now() - job.lastAt)}` :
    lastCall ? describe(lastCall) : "Arrancando";
}
```
`panel/src/main.js:360-365` (`renderSummary`) arma "N trabajos en curso, M sin actividad."

`panel/src/style.css` tiene la variante `.is-stalled` en las líneas 212, 225, 363, 364 y 368, que usa
`var(--warn)`/`var(--warn-soft)`. Los tokens de fallo (`--fail` y similares) los usa `.lane-close-btn:hover`.
Busca sus nombres exactos en `:root` antes de usarlos.

**Interfaces**
- `readSnapshot({ db, benchDir, now, liveness })`, con `liveness = { at: number /* ms */, processes, leases } | null`.
- Cada job gana `noProcess: boolean`.
- Regla de `noProcess`:
  - `false` si `liveness` es `null`;
  - `false` si `liveness.at < ms(started_at) + 10_000` (la lista de procesos es anterior a la sesión);
  - `source === 'oneshot'` → `findSessionRoots({ session, leases, processes }).length === 0`;
  - `source === 'subagent'` → el padre tiene `ended_at` no nulo;
  - `source === 'cli'` o cualquier otro valor → `false`.
- El servidor refresca `liveness` cada 10 s en segundo plano, con `setInterval` y `unref()`, y una primera vez
  al arrancar. Un error deja el valor anterior. El intervalo se limpia en el evento `close` del servidor. El
  snapshot nunca espera a PowerShell.

**Qué hacer**
1. En `panel/server/snapshot.test.js`:
   - agregar las columnas `source TEXT` y `parent_session_id TEXT` al `CREATE TABLE sessions` del test;
   - escribir los casos que siguen y verlos fallar:
     - oneshot sin proceso y con liveness posterior → `noProcess: true`;
     - oneshot con un proceso cuyo `--in` y `-m` coinciden → `false`;
     - sin liveness → `false`;
     - liveness anterior a la sesión → `false`;
     - `cli` → `false`;
     - subagente con padre terminado → `true`.
2. Implementar en `snapshot.js`:
   - agregar `s.source`, `s.parent_session_id` y `(SELECT p.ended_at FROM sessions p WHERE p.id = s.parent_session_id) AS parent_ended_at` a la consulta;
   - calcular `noProcess` con `findSessionRoots`.
3. En `server.js`, el refresco de `liveness` y su paso a `readSnapshot`.
4. En `main.js`:
   - si `job.noProcess`, el carril lleva la clase `is-dead` en vez de `is-stalled`, y el texto es
     `Sin proceso: terminó sin cerrarse`;
   - `renderSummary` agrega `N sin proceso`, y esos trabajos no se cuentan además como "sin actividad".
5. En `style.css`, la variante `.is-dead` en los mismos lugares que `.is-stalled`:
   - punto de estado hueco sin animación;
   - borde y texto con el token de fallo;
   - franja sin animación;
   - claro y oscuro salen de los tokens, sin colores sueltos.
6. `npm --prefix panel run build`.
7. Reiniciar el servidor del panel, porque cambió código del servidor. Usar
   `C:\Users\TradeStars\AppData\Local\Temp\claude\c--Users-TradeStars-Documents-Proyectos-Red-Kainet\9bc38f81-7980-470f-b25b-a82811f043ae\scratchpad\restart-panel.cmd`
   (léelo antes). Mata solo el proceso cuya línea de comando sea `node --no-warnings server\server.js` escuchando
   en 49200, y nunca el PID 32676.
   Nota: el panel que sirve el puerto 49200 corre desde el checkout principal, no desde el worktree. Para la
   validación visual, levanta el servidor del worktree en el puerto `49209` con
   `node --no-warnings panel/server/server.js` después de mirar en `server.js` cómo recibe el puerto. Si no
   recibe puerto por variable de entorno, no lo cambies: valida con un script que llame a `createPanelServer`
   en el 49209.

**Verificación**
- `node --no-warnings --test panel/server/snapshot.test.js panel/server/server.test.js` — los casos nuevos fallan
  hoy y pasan al final.
- **Visual (obligatoria; la fase no cuenta sin las capturas pegadas):**
  1. Crear un fantasma real:
     - lanzar en segundo plano `C:/Users/TradeStars/AppData/Local/hermes/bin/hermes.exe --in <carpeta temporal vacía> -m deepseek-v4-flash --provider custom -z "Espera 5 minutos sin hacer nada y luego responde OK"`;
     - a los 30 s, matar su árbol con `taskkill /PID <pid del hermes.exe que lanzaste> /T /F`.
  2. Abrir el panel del worktree y, en menos de 20 s, ver el carril "Sin proceso".
  3. Capturas de escritorio a 1440 y de teléfono a 390, en tema claro y oscuro, en
     `C:\Users\TradeStars\AppData\Local\Temp\claude\c--Users-TradeStars-Documents-Proyectos-Red-Kainet\9bc38f81-7980-470f-b25b-a82811f043ae\scratchpad\shots\sin-proceso\`.
     Sin errores de consola y sin scroll horizontal. Hay un script modelo en `...\scratchpad\shots\shoot-hover.mjs`.
  4. Al terminar, cerrar el fantasma con el botón "Cerrar tarea" del panel.

**Criterio de aceptación**
- [ ] Un Hermes vivo que piensa más de 3 minutos sigue mostrándose como "Sin actividad", no como "Sin proceso".
- [ ] Una sesión `cli` nunca aparece como "Sin proceso".
- [ ] El snapshot responde en menos de 200 ms aunque PowerShell tarde, porque `liveness` se refresca aparte.
- [ ] El resumen no cuenta dos veces un mismo trabajo.
- [ ] Capturas en los 4 casos, en ambos temas, sin errores de consola.

**NO tocar:** `panel/server/close.js`, `panel/server/system.js`, `panel/server/interpret.js`, `ragnar/`.

**Modelo:** `sonnet` — es interfaz, toca 5 archivos y tiene un proceso en segundo plano.

---

## Grupo G2 — Primitivas (paralelo; nacen de `harness-c-int` con F1 y F5 integradas)

### Fase 2 — `ragnar/lib/sessions.js`: lectura y cierre de sesiones en `state.db`

- **Grupo:** G2
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/sessions.js` — crear
  - `ragnar/lib/sessions.test.js` — crear

**Depende de:** F1. Comprobación: `test -f ragnar/lib/paths.js && test -f ragnar/package.json && echo OK`.

**Contexto que necesitas**

`state.db` es SQLite en modo WAL, y sus timestamps son epoch en **segundos** (REAL).

Columnas de `sessions` que importan:
- `id`
- `source` (`'oneshot'`, `'cli'` o `'subagent'`)
- `model`
- `cwd`
- `started_at`
- `ended_at`
- `end_reason` (`'agent_close'`, `'cli_close'`, `'killed'` o `'closed_from_panel'`)
- `parent_session_id`
- `last_activity_at`
- `archived`

Tabla `messages`: `session_id` y `timestamp`.

Patrón a clonar para escribir sin pisar a Hermes. `panel/server/close.js` escribe con una conexión aparte que
tiene `busy_timeout`, y solo cierra filas todavía abiertas:
```js
db.prepare("UPDATE sessions SET ended_at = ?, end_reason = ? WHERE id = ? AND ended_at IS NULL").run(now / 1000, CLOSED_FROM_PANEL, sessionId);
```
El panel abre su escritor con `new DatabaseSync(dbFile)` y `PRAGMA busy_timeout = 5000`; las lecturas usan
`new DatabaseSync(dbFile, { readOnly: true })`.

Se importa de `panel/server/close.js` (ruta relativa desde `ragnar/lib/`: `../../panel/server/close.js`):
```js
export const CLOSED_FROM_PANEL = "closed_from_panel";
export function findSessionRoots({ session, leases, processes }) // session = { id, cwd, model } → PIDs raíz
```
Y de `ragnar/lib/paths.js` (F1): `normPath`, `isInside`.

**Interfaces** (las fases 6 y 7 lo importan tal cual):
```js
export const KILLED = "killed";
export function openDb(dbFile, { write = false } = {})  // write → PRAGMA busy_timeout = 5000; si no, readOnly
export function findDispatchSession(db, { cwd, model, since /* epoch ms */ })
  // la sesión más nueva con ese model, started_at >= since/1000 y normPath(cwd) igual; o null
  // → { id, source, model, cwd, started_at, ended_at, end_reason }
export function lastActivityMs(db, sessionId): number | null
  // máximo entre MAX(messages.timestamp) y sessions.last_activity_at, en ms; null si no hay ninguno
export function openSessionsUnder(db, dir): Session[]   // ended_at IS NULL e isInside(cwd, dir)
export function markKilled(db, ids: string[], nowMs: number): number
  // UPDATE ... SET ended_at = nowMs/1000, end_reason = 'killed' WHERE id = ? AND ended_at IS NULL; devuelve filas cambiadas
export function ghostSessions(db, { processes, leases, nowMs, graceMs = 120_000 }): Session[]   // regla de la decisión 19
export function wasClosedFromPanel(db, sessionId): boolean
```

**Qué hacer**
1. Escribir `ragnar/lib/sessions.test.js`, con una base temporal y las dos tablas, y verlo fallar. Casos:
   - `findDispatchSession` ignora sesiones anteriores a `since`, de otro modelo o de otra carpeta, y compara
     la carpeta sin importar barras ni mayúsculas;
   - `markKilled` no pisa una sesión ya cerrada con `closed_from_panel`;
   - `ghostSessions`:
     - oneshot sin proceso y antigua → fantasma;
     - oneshot sin proceso pero con menos de 2 minutos → no;
     - oneshot con proceso → no;
     - subagente con padre cerrado → fantasma;
     - `cli` sin proceso → nunca;
   - `openSessionsUnder` incluye subcarpetas y excluye hermanas con prefijo común.
2. Implementar `ragnar/lib/sessions.js`.

**Verificación:** `node --no-warnings --test ragnar/lib/sessions.test.js` — falla hoy y pasa al final.

**Criterio de aceptación**
- [ ] Ninguna función escribe si se abrió con `write: false`.
- [ ] `markKilled([])` devuelve 0 sin lanzar.
- [ ] Una sesión `cli` nunca sale como fantasma.
- [ ] Los tiempos se convierten bien entre ms y s; hay un test con valores reales del orden de `1792788041.08`.

**NO tocar:** `panel/`, el `state.db` real.

**Modelo:** `sonnet` — toca rutas de datos y requiere criterio sobre la escritura concurrente.

---

### Fase 3 — `ragnar/lib/plancheck.js`: chequeo determinista de planes

- **Grupo:** G2
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/plancheck.js` — crear
  - `ragnar/lib/plancheck.test.js` — crear

**Depende de:** F1. Comprobación: `test -f ragnar/package.json && echo OK`.

**Contexto que necesitas**

Los planes del harness tienen un formato fijo, que la Fase 10 documenta, para que una máquina pueda comprobar
la regla "dos fases del mismo grupo nunca tocan el mismo archivo". El formato:

````markdown
## Grupo G1 — Título libre

### Fase 1 — Título libre

- **Grupo:** G1
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ruta/archivo.js` — crear
  - `ruta/otro.js` — modificar

...resto de la fase...

## Cobertura del pedido

| Pedido del usuario | Fase(s) |
|---|---|
| Crear jerarquías por área | 1, 3 |
````

Reglas de lectura:
- **Fase:** una línea que empieza con `### Fase <n>`.
- **Campos:** una línea que contiene `**Grupo:**`, `**Tipo:**`, `**Ejecutor:**` o `**Archivos:**`, con o sin
  `- ` delante. El valor es el texto que sigue, sin espacios en los extremos.
- **Lista de archivos:** las líneas siguientes que coinciden con `^\s*[-*]\s+\`([^\`]+)\``, hasta la primera línea que
  sea otro campo `**X:**`, un encabezado `#`, o una línea en blanco seguida de texto que no es lista.
- **Tipos válidos:** `backend`, `frontend`, `ui`, `migracion`, `test`, `debug`, `docs`, `conexion`.
- **Ejecutores válidos:** `ragnar`, `opus`.
- **Cobertura:** la sección es la tabla bajo `## Cobertura del pedido`. De cada fila (salvo encabezado y
  separador) se lee la segunda columna y se extraen todos los enteros.

**Interfaces** (la Fase 8 lo importa tal cual):
```js
export function checkPlan(markdown: string): { errors: string[], groups: { id: string, phases: number[] }[] }
```

Errores, en español y con estos prefijos exactos (los tests y la CLI dependen de ellos):
- `Fase <n>: falta el campo <Campo>` — falta Grupo, Tipo, Ejecutor o Archivos, o Archivos no tiene ninguna ruta.
- `Fase <n>: tipo inválido "<valor>"` y `Fase <n>: ejecutor inválido "<valor>"`.
- `Fase <n>: número repetido`.
- `Grupo <G>: las fases <a> y <b> tocan el mismo archivo <ruta>` — rutas comparadas con `/` y en minúsculas.
- `Grupo <G>: más de una fase de conexión`.
- `Grupo <G>: la fase de conexión <n> no es la última del grupo`.
- `Fase <n>: Ragnar no puede tocar <ruta>` — si el ejecutor es `ragnar` y el nombre del archivo empieza con `.env`.
- `Falta la sección Cobertura del pedido`.
- `Cobertura: la fila "<pedido>" no tiene fases`.
- `Cobertura: la fila "<pedido>" cita la fase <n>, que no existe`.

**Qué hacer**
1. Escribir `ragnar/lib/plancheck.test.js` y verlo fallar:
   - un plan válido con dos grupos, una fase de conexión y cobertura completa → `errors: []`, y `groups`
     `[{id:"G1",phases:[1,2,3]},{id:"G2",phases:[4]}]`;
   - un caso por cada error de la lista.
2. Implementar `ragnar/lib/plancheck.js` como función pura, sin leer archivos.

**Verificación:** `node --no-warnings --test ragnar/lib/plancheck.test.js` — falla hoy y pasa al final.

**Criterio de aceptación**
- [ ] El mismo archivo en dos grupos distintos **no** es error.
- [ ] `ruta\\a.js` y `ruta/A.js` en el mismo grupo **sí** son error.
- [ ] `.env.example` en una fase de Ragnar es error; `env.js` no lo es.
- [ ] Un plan vacío devuelve el error de cobertura, sin lanzar.

**NO tocar:** nada fuera de los dos archivos.

**Modelo:** `sonnet` — son 2 archivos, pero el parser requiere criterio sobre casos borde.

---

### Fase 4 — `ragnar/lib/worktree.js`: crear y borrar worktrees con sus gates

- **Grupo:** G2
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/worktree.js` — crear
  - `ragnar/lib/worktree.test.js` — crear

**Depende de:** F1. Comprobación: `test -f ragnar/lib/os.js && test -f ragnar/lib/paths.js && echo OK`.

**Contexto que necesitas**

Decisiones que aplican, en su versión completa:
- **Worktrees:** HEAD detached en `<repo>/.worktrees/<slug>`, nunca ramas.
- **`.env`:** se copia al worktree y se verifica con `git check-ignore`. Nunca se imprime su contenido, solo su
  ruta relativa.
- **Borrado:** solo si `git merge-base --is-ancestor <HEAD> <main>` y `git status --porcelain` vacío; nunca
  `--force`. `git worktree remove` sin `--force` ya rechaza worktrees con cambios o archivos sin seguimiento, y
  los ignorados (`.env`, `node_modules`, `.ragnar/`) no lo bloquean.
- **Puertos:** bloque `493xx`; el slot `s` da `49300+10s` (backend), `+1` (frontend), `+2..+9` (auxiliares).
  10 slots.
- **Compose:** proyecto `ragnar-<slug>` en minúsculas, con todo carácter fuera de `[a-z0-9_-]` cambiado por `-`.
- **Carpeta `.ragnar/`:** cada worktree guarda ahí su estado (`meta.json`, `procs.json`, `runs/`, `shots/`). Se
  excluye de git agregando `.ragnar/` a `<git common dir>/info/exclude`, que vale para todos los worktrees y no
  se commitea. El common dir se obtiene con `git -C <repo> rev-parse --git-common-dir`; la ruta puede ser
  relativa al repo.

De F1 se importan `createOs` (`listListeners`) desde `./os.js`, y `normPath` e `isInside` desde `./paths.js`.

Cómo encontrar los `.env` del repo sin recorrer `node_modules`:
`git -C <repo> ls-files --others --ignored --exclude-standard --directory`. Con `--directory`, una carpeta
ignorada sale como una sola entrada. Se filtran las entradas que son archivos cuyo nombre cumple
`^\.env(\.[A-Za-z0-9_-]+)?$`, y se descartan los terminados en `.example`, `.sample` o `.template`, y los que
tengan `node_modules` en la ruta.

Instalación de dependencias:
1. Se buscan los `package.json` versionados (`git -C <repo> ls-files "*package.json"`, sin `node_modules`) cuya
   carpeta, en el checkout principal, tiene `node_modules/`.
2. En la carpeta equivalente del worktree se corre `npm ci --no-audit --no-fund`.
3. Si falla, `npm install --no-audit --no-fund`, y después `git checkout -- package-lock.json` si el lock está
   versionado y cambió.
4. Con `install: false` se omite todo esto.

**Interfaces** (las fases 6, 7 y 8 lo importan tal cual):
```js
export const PORT_BASE = 49300, SLOTS = 10;
export function slotPorts(slot): { backend: number, frontend: number, aux: number[] }
export function composeName(slug): string
export function pickSlot({ taken: number[], listening: number[] }): number | null  // el slot libre más bajo cuyo bloque no tiene puertos en escucha
export function isEnvFile(relPath): boolean
export function runGit(cwd, args): { code: number, stdout: string, stderr: string }  // spawnSync("git", ...)
export function createRegistry(stateDir): {
  list(): Entry[], find(path): Entry | null, add(entry: Entry): void, remove(path): void }
  // archivo <stateDir>/worktrees.json; escritura atómica (tmp + rename)
  // Entry = { path, repo, slug, slot, compose, base, createdAt }
export function readMeta(worktree): Meta | null   // <worktree>/.ragnar/meta.json
  // Meta = { path, repo, slug, slot, ports: { backend, frontend, aux }, compose, base, createdAt }
export async function createWorktree({ repo, slug, base = "main", stateDir, os, install = true }): Promise<{
  path, slot, ports, compose, envFiles: string[] /* rutas relativas */, installed: string[] /* carpetas */ }>
export async function removeWorktree({ worktree, mainRef = "main", stateDir, teardown }): Promise<
  { removed: true } | { removed: false, reason: string }>
  // teardown({ worktree }) se inyecta (lo implementa la Fase 6) y se llama primero.
  // Motivos exactos: "no está en main", "tiene cambios sin commitear", "no está registrado", y la salida de git si remove falla.
```

**Qué hacer**
1. Escribir `ragnar/lib/worktree.test.js` y verlo fallar. Usa repos git reales en una carpeta temporal, siempre
   con `install: false`:
   - `slotPorts(3)` da `{ backend: 49330, frontend: 49331, aux: [49332 ... 49339] }`;
   - `pickSlot` salta los ocupados y los que tienen puertos en escucha, y devuelve `null` si no queda ninguno;
   - `createWorktree`:
     - crea un HEAD detached (`git -C wt symbolic-ref -q HEAD` sale 1);
     - copia `.env` y `backend/.env.local`, pero no `.env.example` (versionado);
     - deja `.ragnar/` en `info/exclude`, `meta.json` y el registro;
     - rechaza un slug que ya existe;
   - `removeWorktree`:
     - con un archivo nuevo sin commitear → `tiene cambios sin commitear`;
     - con un commit propio no integrado → `no está en main`;
     - después de `git -C repo merge --ff-only <sha>` → `removed: true`, la carpeta ya no existe y el registro
       quedó vacío;
     - en todos los casos `teardown` fue llamado antes de los gates.
2. Implementar `ragnar/lib/worktree.js`.

**Verificación:** `node --no-warnings --test ragnar/lib/worktree.test.js` — falla hoy y pasa al final.

**Criterio de aceptación**
- [ ] Ningún `console.log` ni retorno incluye el contenido de un `.env`, solo rutas.
- [ ] Si `check-ignore` de un `.env` copiado sale distinto de 0, esa copia se borra y `createWorktree` lanza
      `Error("el .env copiado no está ignorado: <ruta>")`.
- [ ] `removeWorktree` nunca pasa `--force`; un test lo verifica sobre los argumentos.
- [ ] Dos `createWorktree` seguidos reciben slots distintos.

**NO tocar:** `panel/`, `ragnar/lib/os.js`, `ragnar/lib/paths.js`.

**Modelo:** `sonnet` — usa git real y toca el manejo de secretos.

---

## Grupo G3 — Teardown y despacho (paralelo; nacen de `harness-c-int` con G2 integrado)

### Fase 6 — `ragnar/lib/teardown.js`: bajar todo y demostrarlo, y el barrido

- **Grupo:** G3
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/teardown.js` — crear
  - `ragnar/lib/teardown.test.js` — crear

**Depende de:** F1, F2 y F4. Comprobación:
`test -f ragnar/lib/sessions.js && test -f ragnar/lib/worktree.js && echo OK`.

**Contexto que necesitas**

Regla del usuario (decisión 9): cuando termina un despacho no puede quedar **nada** corriendo del worktree, y
hay que demostrarlo con listas vacías. Antecedente real: 11 Hermes matados con `taskkill /F` dejaron sesiones
abiertas que el panel mostraba sin fin, y ya se saturó la máquina por terminales olvidadas.

Lo que se importa:
- de `./os.js`: `createOs()` → `listAllProcesses`, `listListeners`, `killTree`, `dockerAvailable`,
  `composeContainers` y `composeDown`;
- de `./paths.js`: `commandLineMentions`, `isInside` y `normPath`;
- de `./sessions.js`: `openDb`, `openSessionsUnder`, `markKilled` y `ghostSessions`;
- de `./worktree.js`: `readMeta` y `createRegistry`;
- de `../../panel/server/close.js`: `findSessionRoots`;
- de `../../panel/server/system.js`: `createSystem(hermesHome).readLeases()`.

`<worktree>/.ragnar/procs.json` lo escribe la Fase 7: `[{ pid, startedAt }]`, con los descendientes del proceso
Hermes vistos mientras corría. Si no existe, se toma como `[]`.

**Interfaces** (las fases 7 y 8 lo importan tal cual):
```js
export const PROTECTED_NAMES = ["code.exe", "claude.exe", "explorer.exe", "windowsterminal.exe", "openconsole.exe", "conhost.exe"];
export async function teardown({ worktree, os, dbFile, nowMs = Date.now(), selfPid = process.pid }): Promise<Evidence>
// Evidence = {
//   worktree,
//   killed: { pid, name, reason: "registrado" | "ruta" | "puerto" | "sesion" }[],
//   sessionsClosed: string[],
//   compose: { available: boolean, projectsDown: string[] },
//   residual: { processes: { pid, name, commandLine }[], sessions: string[], containers: string[] },
//   clean: boolean }
export async function sweep({ stateDir, dbFile, hermesHome, os, activeWorktrees = [] }): Promise<
  { worktrees: Evidence[], ghosts: string[], clean: boolean }>
```

Algoritmo de `teardown`, en orden:
1. **Rechazo.** Si la ruta no contiene el segmento `\.worktrees\` (normalizado) o no tiene
   `.ragnar/meta.json`, lanzar `Error("teardown solo acepta worktrees de ragnar: <ruta>")`. Es la defensa
   contra matar procesos de una carpeta cualquiera.
2. **Datos de partida.** Leer `meta` (puertos = `backend`, `frontend` y `aux`; `compose`) y `procs.json`.
   Después, `procs = listAllProcesses()` y `listeners = listListeners(puertos)`.
3. **Protegidos.** Calcular los PIDs protegidos:
   - `selfPid` y toda su cadena de ancestros (recorriendo `ppid` en `procs`);
   - todo proceso cuyo nombre en minúsculas esté en `PROTECTED_NAMES`;
   - los PIDs 0 y 4.
4. **Candidatos**, sin los protegidos:
   - (a) `registrado`: los de `procs.json` que siguen vivos con `|startedAt - registrado| < 5000`, para no
     matar un PID reutilizado;
   - (b) `ruta`: `commandLineMentions(p.commandLine, worktree)`;
   - (c) `puerto`: los dueños de `listeners` cuyo `startedAt >= meta.createdAt`. Un proceso que ya escuchaba
     antes de que existiera el worktree es ajeno (el bloque 49300+ cae en el rango dinámico de Windows y otro
     programa puede tomar un puerto del slot): no se mata y queda en el residual. Si `meta` no trae
     `createdAt`, este candidato no se aplica;
   - (d) `sesion`: `findSessionRoots` de cada sesión de `openSessionsUnder(db, worktree)`.
5. **Matar.** Quedarse con las raíces (descartar los candidatos cuyo `ppid` también es candidato) y hacer
   `killTree` de cada una.
6. **Sesiones.** `markKilled` de `openSessionsUnder(db, worktree)`, con `openDb(dbFile, { write: true })`.
7. **Contenedores.** Si `dockerAvailable()`, juntar los proyectos de `composeContainers()` cuyo `project` sea
   `meta.compose` o cuyo `workingDir` esté dentro del worktree, y hacer `composeDown` de cada uno.
8. **Re-verificación.** Esperar 1 s y volver a listar:
   - residual de procesos = los que mencionan el worktree o escuchan en sus puertos, sin protegidos;
   - residual de sesiones = `openSessionsUnder`;
   - residual de contenedores = proyectos de compose del paso 7 que sigan apareciendo;
   - `clean` = las tres listas vacías.

`sweep`:
- hace `teardown` de cada worktree del registro que no esté en `activeWorktrees`;
- después marca como `killed` las `ghostSessions(db, { processes, leases, nowMs, roots })`, con `roots` = las rutas
  de TODAS las entradas del registro. La función solo toma como candidatas las sesiones con `cwd` dentro de una de
  esas rutas (con `roots` vacío no cierra nada) y resuelve la cadena de compactación con el helper compartido de
  `panel/server/`. `sweep` no repite esa regla;
- `clean` = todos los teardown limpios.

**Qué hacer**
1. Escribir `ragnar/lib/teardown.test.js` y verlo fallar. Los tests unitarios usan un `os` falso inyectado y
   una base temporal:
   - las cuatro razones de candidato;
   - un dueño de puerto con `startedAt` anterior a `meta.createdAt` no se mata y sale en el residual;
   - el rechazo de una ruta fuera de `.worktrees`;
   - protegidos y ancestros nunca se matan;
   - solo se matan raíces;
   - un PID reutilizado (mismo pid, `startedAt` distinto) no se mata;
   - `closed_from_panel` no se pisa;
   - sin Docker → `compose.available: false` sin lanzar;
   - `sweep` respeta `activeWorktrees`.
2. Agregar un test de integración real (solo Windows; se salta en otro sistema):
   - crear una carpeta temporal `<tmp>\.worktrees\t1` con `.ragnar/meta.json` (slot 9: puertos 49390-49399,
     `createdAt: Date.now()` escrito ANTES de lanzar el proceso);
   - lanzar `node -e "require('net').createServer().listen(49390); setInterval(()=>{},1000)"` con
     `detached: true` y sin la ruta del worktree en su línea de comando;
   - llamar a `teardown` con el `createOs()` real;
   - el proceso tiene que morir por la razón `puerto` y `clean` tiene que salir `true`.
3. Implementar `ragnar/lib/teardown.js`.

**Verificación:** `node --no-warnings --test ragnar/lib/teardown.test.js` — falla hoy y pasa al final.

**Criterio de aceptación**
- [ ] `teardown("C:\\Users\\X\\proyecto")` lanza sin listar ni matar nada.
- [ ] El proceso que ejecuta `teardown` y sus ancestros jamás están en `killed`.
- [ ] `Code.exe` con la ruta del worktree en su línea de comando no se mata.
- [ ] Un proceso que escuchaba en un puerto del slot antes de `meta.createdAt` no se mata.
- [ ] Un residual hace `clean: false`, y el residual se reporta con PID, nombre y línea de comando.
- [ ] `composeDown` nunca recibe `--volumes`.

**NO tocar:** `panel/`, `ragnar/lib/os.js`, `ragnar/lib/sessions.js` y `ragnar/lib/worktree.js`. Si su interfaz
no alcanza, la fase se detiene y lo reporta.

**Modelo:** `sonnet` — mata procesos reales y es la fase más riesgosa del plan.

---

### Fase 7 — `ragnar/lib/dispatch.js`: despachar una fase a Hermes

- **Grupo:** G3
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/dispatch.js` — crear
  - `ragnar/lib/dispatch.test.js` — crear

**Depende de:** F1, F2 y F4. Comprobación:
`test -f ragnar/lib/sessions.js && test -f ragnar/lib/worktree.js && echo OK`. `teardown` se recibe inyectado,
así que esta fase no espera a la 6.

**Contexto que necesitas**

Así lanza hoy Hermes el runner del benchmark
(`C:\Users\TradeStars\Documents\Proyectos\hermes-bench\runner.mjs:21-22,116-117`):
```js
const HERMES = process.env.HERMES_BIN || "C:/Users/TradeStars/AppData/Local/hermes/bin/hermes.exe";
const [HERMES_CMD, ...HERMES_PRE] = HERMES.endsWith(".mjs") ? [process.execPath, HERMES] : [HERMES];
// ...
run(HERMES_CMD, [...HERMES_PRE, "--in", work, "-m", model, "--provider", "custom", "--usage-file", usageFile,
  "-z", prompt], { cwd: work, timeoutMs });
```
`HERMES_BIN` terminado en `.mjs` permite tests con un Hermes falso.

El archivo de `--usage-file` es un JSON con:
- `input_tokens`, `output_tokens`, `api_calls`;
- `session_id`;
- `completed`, `failed`, `turn_exit_reason`.

Si Hermes muere, el archivo puede no existir.

Respuesta real del proveedor al pasarse del límite, que llega por stdout:
```
Provider said: HTTP 429: Rate limit exceeded for api_key: ***. Limit type: max_parallel_requests. Current limit: 7, Remaining: 0. Limit resets at: 2026-10-23 20:43:51 UTC
```
Medido: con 12 procesos a la vez, la mayoría no falla rápido; se quedan reintentando sin escribir nada hasta
el timeout. Por eso hace falta el corte por inactividad.

El reporte de Ragnar termina con una línea exacta, sola: `ESTADO: HECHO`, `ESTADO: BLOQUEADO` o
`ESTADO: FALLIDO`.

El panel reconoce la fase y el plan con estas expresiones (`panel/server/interpret.js:21-24`): `/Fase (\d+)/`,
`/intento (\d+)/` y `/Fase \d+ de (\S+?\.md)\b/`. El prompt **tiene** que contener `Fase <n> de <plan.md>` (ruta
relativa sin espacios) e `intento <k>`.

Lo que se importa:
- de `./sessions.js`: `openDb`, `findDispatchSession`, `lastActivityMs` y `wasClosedFromPanel`;
- de `./worktree.js`: `readMeta`.

**Interfaces** (la Fase 8 lo importa tal cual):
```js
export const MAX_PARALLEL = 5;
export function buildPrompt({ fase, intento, planRel, worktree, ports, compose, feedback /* string|null */ }): string
export function parseEstado(stdout): "HECHO" | "BLOQUEADO" | "FALLIDO" | null
  // la ÚLTIMA coincidencia de /ESTADO\W*(HECHO|BLOQUEADO|FALLIDO)/g — mismo criterio que panel/server/interpret.js:52,
  // porque Hermes puede imprimir texto después del reporte
export function parseRateLimit(stdout): null | { resetAt: number /* ms */ }
export async function acquireSlot({ stateDir, max = MAX_PARALLEL, pollMs = 10_000, sleep, onWait }): Promise<() => void /* release */>
  // registros en <stateDir>/dispatches/<pid>-<ms>.json; la consulta y el alta van bajo el lock
  // <stateDir>/dispatch.lock (mkdir atómico; un lock de más de 30 s se considera abandonado y se borra);
  // un registro cuyo pid ya no vive (process.kill(pid, 0) lanza) no cuenta y se borra
export async function dispatch({ worktree, fase, intento = 1, planRel, feedbackFile = null, model = "deepseek-v4-flash",
  hermesBin, dbFile, stateDir, os, teardown, timeoutMs = 3_600_000, idleMs = 900_000, pollMs = 15_000,
  maxRateRetries = 3, sleep, now = () => Date.now() }): Promise<Outcome>
// Outcome = { fase, intento, worktree, sessionId: string|null, exitCode: number|null, seconds,
//   estado: "HECHO"|"BLOQUEADO"|"FALLIDO"|null,
//   outcome: "reportado"|"cerrada-por-usuario"|"limite-proveedor"|"colgado"|"timeout"|"error",
//   rateLimitRetries: number, usage: { input, output, apiCalls } | null,
//   reportFile: string, teardown: Evidence }
```

Texto exacto de `buildPrompt` (rellenar las llaves). El bloque `[...]` va solo si `feedback` no es nulo:
```
Ejecuta la Fase {fase} de {planRel}, intento {intento}. Lee primero las reglas generales del plan y la sección de esa fase. Tu carpeta de trabajo es {worktree}. Haz solo esa fase.

Entorno de esta carpeta:
- Puertos asignados: backend {ports.backend}, frontend {ports.frontend}, auxiliares {ports.aux[0]}-{ports.aux[7]}. Si levantas un servidor, usa solo estos puertos.
- Si usas docker compose, usa siempre -p {compose}.
- Guarda las capturas de pantalla en {worktree}\.ragnar\shots\fase-{fase}\ con el nombre <breakpoint>-<tema>-<paso>.png.
- El .env ya está en la carpeta: puedes correr procesos que lo cargan, pero nunca lo abras, imprimas, copies ni edites.
- Antes de reportar, detén todo servidor, watcher, navegador o contenedor que hayas levantado.
[
Opus revisó el intento anterior y no lo aprobó por esto:
```
{últimos 3000 caracteres de feedback}
```
Corrige exactamente eso y vuelve a correr la verificación de la fase.]
```

Flujo de `dispatch`:
1. Llamar a `acquireSlot`. Mientras espera, imprimir `en cola: hay 5 Ragnar corriendo`.
2. Lanzar Hermes:
   - `cwd = worktree`, con la variable de entorno `COMPOSE_PROJECT_NAME = meta.compose`;
   - stdout y stderr van a `<worktree>/.ragnar/runs/fase-<n>-intento-<k>.log`;
   - el archivo de uso va en `.../fase-<n>-intento-<k>.usage.json`.
3. Cada `pollMs`, mientras Hermes vive:
   - (a) listar procesos y agregar a `<worktree>/.ragnar/procs.json` (unión, sin duplicados) todo descendiente
     del PID lanzado, con su `startedAt`;
   - (b) buscar la sesión con `findDispatchSession({ cwd: worktree, model, since: lanzamiento })`;
   - (c) si `now - (lastActivityMs ?? lanzamiento) > idleMs` → `os.killTree`, y el resultado es `colgado`;
   - (d) si `now - lanzamiento > timeoutMs` → `killTree`, y el resultado es `timeout`.
4. Cuando Hermes sale:
   - si la sesión fue cerrada desde el panel → `cerrada-por-usuario`;
   - si no, si `parseRateLimit(log)` y quedan reintentos → esperar hasta `resetAt + 5 s` (tope 5 min),
     `rateLimitRetries++` y volver al paso 2 **sin cambiar `intento`**; sin reintentos → `limite-proveedor`;
   - si no, si `parseEstado(log)` no es nulo → `reportado`; si no → `error`.
5. **Siempre**, aunque haya excepción: `teardown({ worktree })` → `Outcome.teardown`, liberar el slot y
   escribir el Outcome en `<worktree>/.ragnar/runs/fase-<n>-intento-<k>.json`.

**Qué hacer**
1. Escribir `ragnar/lib/dispatch.test.js` y verlo fallar. Usa Hermes falsos `.mjs` (patrón:
   `C:\Users\TradeStars\Documents\Proyectos\hermes-bench\runner-close.test.mjs`, que escribe un `.mjs` en una
   carpeta temporal e inserta la sesión en una base temporal). `teardown` y `os` van inyectados como falsos que
   registran sus llamadas, y `pollMs` es corto. Casos:
   - **reportado:** el falso imprime un reporte con `ESTADO: HECHO` → `reportado`/`HECHO`, y `teardown` se
     llamó una vez;
   - **429 una vez:** imprime el 429 real la primera vez y `ESTADO: HECHO` la segunda →
     `rateLimitRetries: 1`, `intento` sigue en 1, y `sleep` se llamó con la espera hasta `resetAt + 5 s`;
   - **cerrada por usuario:** inserta su sesión con `end_reason = 'closed_from_panel'` → `cerrada-por-usuario`;
   - **colgado:** se queda vivo sin actividad, con `idleMs` corto → `colgado`, y `killTree` recibió su PID;
   - **acquireSlot:** con `max: 2` y dos registros vivos, el tercero espera hasta que uno se libera; un
     registro de PID muerto no cuenta;
   - **buildPrompt:**
     - incluye `Fase 3 de docs/plan.md, intento 2`, los 10 puertos y `-p ragnar-x`;
     - recorta el feedback a los últimos 3000 caracteres;
     - sin feedback, no incluye el bloque de corrección.
2. Implementar `ragnar/lib/dispatch.js`.

**Verificación:** `node --no-warnings --test ragnar/lib/dispatch.test.js` — falla hoy y pasa al final.

**Criterio de aceptación**
- [ ] `teardown` se llama exactamente una vez por `dispatch`, incluso si Hermes lanza o se corta por timeout.
- [ ] El slot se libera siempre: tras una excepción, `acquireSlot` siguiente no espera.
- [ ] Un 429 nunca incrementa `intento`, y el resultado final de 4 429 seguidos es `limite-proveedor`.
- [ ] `cerrada-por-usuario` tiene prioridad sobre cualquier otro resultado.
- [ ] El log de Hermes queda completo en disco aunque Hermes muera.

**NO tocar:** `panel/` y los demás archivos de `ragnar/lib/`.

**Modelo:** `sonnet` — concurrencia, procesos y varios estados.

---

## Grupo G4 — Conexión

### Fase 8 — CLI `ragnar` y prueba de punta a punta en seco

- **Grupo:** G4
- **Tipo:** conexion
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/bin/ragnar.mjs` — crear
  - `ragnar/test/e2e.test.js` — crear
  - `ragnar/README.md` — crear

**Depende de:** F1-F7 integradas. Comprobación:
`ls ragnar/lib/{os,paths,sessions,plancheck,worktree,teardown,dispatch}.js` lista los 7 sin error.

**Contexto que necesitas**

Interfaces que esta fase conecta. Ya existen y no se cambian:
- `./lib/os.js`: `createOs()`.
- `./lib/plancheck.js`: `checkPlan(markdown) → { errors, groups }`.
- `./lib/worktree.js`:
  - `createWorktree({ repo, slug, base, stateDir, os, install })`;
  - `removeWorktree({ worktree, mainRef, stateDir, teardown })`;
  - `createRegistry(stateDir)`;
  - `readMeta(worktree)`.
- `./lib/teardown.js`:
  - `teardown({ worktree, os, dbFile })`;
  - `sweep({ stateDir, dbFile, hermesHome, os, activeWorktrees })`.
- `./lib/dispatch.js`:
  - `dispatch({ worktree, fase, intento, planRel, feedbackFile, model, hermesBin, dbFile, stateDir, os, teardown, timeoutMs, idleMs, pollMs })`;
  - los registros de despachos activos en `<stateDir>/dispatches/*.json` contienen `{ pid, worktree }`. Léelo en
    `dispatch.js` para confirmar el nombre del campo antes de usarlo en `sweep`.

Valores por defecto (cada uno con su variable de entorno, para los tests):

| Valor | Variable | Por defecto |
|---|---|---|
| hermesHome | `RAGNAR_HERMES_HOME` | `C:/Users/TradeStars/AppData/Local/hermes` |
| dbFile | `HERMES_STATE_DB` | `<hermesHome>/state.db` |
| stateDir | `RAGNAR_STATE_DIR` | `<hermesHome>/ragnar/state` |
| hermesBin | `HERMES_BIN` | `<hermesHome>/bin/hermes.exe` |
| pollMs | `RAGNAR_POLL_MS` | `15000` |

Subcomandos. Cada uno imprime **un** JSON en stdout:

```
ragnar worktree-create --repo <ruta> --name <slug> [--base <ref|sha>] [--no-install]
ragnar dispatch --worktree <ruta> --plan <ruta relativa .md> --fase <n> [--intento <k>] [--feedback <archivo>] [--model <m>] [--timeout-min 60] [--idle-min 15]
ragnar teardown --worktree <ruta>
ragnar sweep
ragnar worktree-remove --worktree <ruta> [--main main]
ragnar plan-check <archivo.md>
```

Códigos de salida:
- **0:** éxito, o `clean: true`, o plan sin errores.
- **1:**
  - gate fallido (`removed: false`);
  - `clean: false`;
  - plan con errores;
  - `dispatch` con resultado distinto de `reportado`, o con `teardown.clean` falso.
- **2:** uso incorrecto. El mensaje se imprime en español por stderr.

**Qué hacer**
1. Escribir `ragnar/test/e2e.test.js` y verlo fallar. Corre la CLI real con `spawnSync(process.execPath, ["ragnar/bin/ragnar.mjs", ...])`
   y las variables de entorno apuntando a una carpeta temporal. Pasos:
   1. **Repo.** Crear un repo git temporal con:
      - rama `main`;
      - `.gitignore` con `.env`;
      - un `.env` (`SECRET=x`);
      - `docs/plan.md` versionado, en el formato de la Fase 3, con una fase 1 válida.
   2. **Base.** `state.db` temporal con las tablas `sessions` y `messages` (columnas de la Fase 2).
   3. **Hermes falso** (`fake-hermes.mjs`). Lee `--in`, `-m` y el prompt, y:
      - inserta una sesión `oneshot` con ese `cwd`/`model`, abierta;
      - extrae el puerto backend del prompt (`/backend (\d+)/`) y lanza un nieto `node` **detached** que
        escucha en ese puerto, sin la ruta del worktree en su línea de comando;
      - escribe `src/a.js` en el worktree, espera 1 s, imprime `Listo.\nESTADO: HECHO` y sale **sin** cerrar la
        sesión.
   4. `ragnar plan-check <repo>/docs/plan.md` → sale 0. Con un plan cuyas dos fases del mismo grupo tocan el
      mismo archivo → sale 1, y el JSON lista el error.
   5. `ragnar worktree-create --repo <repo> --name e2e --no-install` → sale 0; el `.env` está copiado y
      `envFiles` es `[".env"]`.
   6. `ragnar dispatch --worktree <wt> --plan docs/plan.md --fase 1` (con `RAGNAR_POLL_MS=200`) → sale 0, y:
      - `outcome: "reportado"`, `estado: "HECHO"`;
      - `teardown.clean: true`;
      - el nieto ya no escucha en el puerto;
      - la sesión quedó con `end_reason = 'killed'`.
   7. `ragnar worktree-remove --worktree <wt>` → sale 1 con `tiene cambios sin commitear`.
   8. Commitear `src/a.js` en el worktree → `worktree-remove` sale 1 con `no está en main`.
   9. `git -C <repo> merge --ff-only <sha>` → `worktree-remove` sale 0, y la carpeta ya no existe.
   10. `ragnar sweep` → sale 0 con `clean: true`.
2. Implementar `ragnar/bin/ragnar.mjs`, con un parser de argumentos propio y sin dependencias.
3. Escribir `ragnar/README.md` en español:
   - qué hace cada subcomando, con un ejemplo y su JSON de salida;
   - las variables de entorno;
   - la regla de que la usa Opus y no Ragnar.

**Verificación:** `node --no-warnings --test ragnar/test/e2e.test.js` — falla hoy y pasa al final. Después, la
suite completa: `npm --prefix ragnar test`.

**Criterio de aceptación**
- [ ] La salida de ningún subcomando contiene `SECRET=x`; el test lo comprueba sobre stdout y stderr de todos
      los pasos.
- [ ] `dispatch` sobre una carpeta sin `.ragnar/meta.json` sale 2 con un mensaje claro y no lanza Hermes.
- [ ] `sweep` no toca un worktree con un despacho activo.
- [ ] Al terminar el test no queda ningún proceso `node` con el puerto del nieto en escucha.

**NO tocar:** los archivos de `ragnar/lib/`. Si una interfaz no encaja, la fase se detiene y lo reporta con
`archivo:línea`.

**Modelo:** `sonnet` — conecta 6 módulos y la prueba de punta a punta usa procesos reales.

---

## Grupo G5 — Documentos (paralelo; después de integrar el bloque 2)

### Fase 9 — SOUL.md: entorno, teardown y validación visual de Ragnar

- **Grupo:** G5
- **Tipo:** docs
- **Ejecutor:** ragnar
- **Archivos:**
  - `SOUL.md` — modificar

**Depende de:** el bloque 2 integrado. Comprobación: `test -f ragnar/bin/ragnar.mjs && echo OK`.

**Contexto que necesitas**

`SOUL.md` (raíz del repo de Hermes) son las reglas de Ragnar. Hoy tiene las secciones `# Rol`, `## Reglas`,
`## Estilo` y `## Reporte al cerrar cada fase`. La regla actual sobre secretos dice:
`- Nunca tocas .env, migraciones ya aplicadas ni scripts de deploy sin permiso explícito. Nunca lees ni imprimes secretos.`

Herramientas de navegador de Hermes, verificadas: `browser_navigate`, `browser_click`, `browser_type`,
`browser_press`, `browser_console`, `browser_snapshot`, `browser_vision`, `browser_cdp`, `browser_scroll`,
`browser_back`, `browser_get_images` y `browser_exec`.

**Qué hacer**
1. Insertar, entre `## Reglas` y `## Estilo`, exactamente este texto:

```markdown
## Entorno de cada fase

- Trabajas en una carpeta que Opus preparó: ya tiene las dependencias instaladas y el .env.
  Puedes correr procesos que cargan el .env (tests, servidores), pero nunca lo abres,
  imprimes, copias ni editas. Si la fase necesita una variable nueva, te detienes y lo
  reportas: ese cambio lo hace Opus.
- Usas solo los puertos que te indica la instrucción. Si usas docker compose, siempre con
  el -p que te indican.
- Antes de reportar, detienes todo servidor, watcher, navegador o contenedor que hayas
  levantado. Opus comprueba que no quede nada corriendo y cuenta como fallo lo que
  encuentre vivo.

## Validación visual

- Si la fase tiene interfaz, la validas antes de reportar con tus herramientas de
  navegador: browser_navigate, browser_click, browser_type, browser_snapshot,
  browser_console y browser_vision. Recorres el flujo que pide la fase, en los
  breakpoints y temas que pide.
- Guardas cada captura como archivo en la carpeta que indica la instrucción, con el
  nombre <breakpoint>-<tema>-<paso>.png. Para guardarla usas {{HERRAMIENTA_CAPTURA}}.
- Un error en la consola del navegador es un fallo de la fase aunque la pantalla se vea
  bien.
- Tu ESTADO: HECHO es tu reporte, no el veredicto: Opus decide si la fase terminó.
```

2. Reemplazar `{{HERRAMIENTA_CAPTURA}}` por la forma real que funciona. Para descubrirla, correr una prueba
   real:
   ```
   C:/Users/TradeStars/AppData/Local/hermes/bin/hermes.exe --in <carpeta temporal vacía> -m deepseek-v4-flash --provider custom -z "Abre http://127.0.0.1:49200 con tus herramientas de navegador y guarda una captura de la página como archivo PNG en <carpeta temporal>\shots\escritorio-oscuro-inicio.png. Dime qué herramienta y qué parámetros usaste para guardarla. Termina con ESTADO: HECHO."
   ```
   - Comprobar que el PNG existe y abrirlo para ver que es el panel.
   - Escribir en SOUL.md la herramienta y los parámetros exactos que reportó Hermes (por ejemplo `browser_cdp`
     con `Page.captureScreenshot` y guardado del base64).
   - Si no logra guardar el archivo después de 2 intentos, detenerse y reportar BLOQUEADO con su salida.
3. Después de la prueba, cerrar todo lo que haya quedado vivo:
   `node ragnar/bin/ragnar.mjs sweep` debe salir con `ghosts` vacío o cerrar los fantasmas de esa prueba.

**Verificación**
```
rg -c "## Entorno de cada fase|## Validación visual" SOUL.md   # 2
rg -c "HERRAMIENTA_CAPTURA" SOUL.md                             # 0 (sin coincidencias, sale 1)
```
Además: la ruta del PNG de la prueba y su captura, pegadas en el reporte.

**Criterio de aceptación**
- [ ] Las dos secciones nuevas están entre `## Reglas` y `## Estilo`, y el resto de SOUL.md está intacto
      (`git diff` solo muestra líneas agregadas).
- [ ] La herramienta de captura escrita es la que de verdad guardó el PNG en la prueba.
- [ ] Tras la prueba no queda ningún Hermes ni Chrome de la prueba corriendo.

**NO tocar:** `config.yaml`, `auth.json`, `state.db`, `skills/`, `panel/`, `ragnar/`.

**Modelo:** `sonnet` — la prueba con Hermes real requiere criterio, aunque el archivo es uno solo.

---

### Fase 10 — Documentos del harness de Claude y registro de puertos

- **Grupo:** G5
- **Tipo:** docs
- **Ejecutor:** opus
- **Archivos:**
  - `C:\Users\TradeStars\.claude\commands\plan-fases.md` — modificar
  - `C:\Users\TradeStars\.claude\commands\ragnar-fase.md` — crear
  - `C:\Users\TradeStars\.claude\commands\ragnar-semanal.md` — crear
  - `C:\Users\TradeStars\.claude\docs\planning-and-execution.md` — modificar
  - `C:\Users\TradeStars\Documents\Proyectos\PUERTOS.md` — modificar

**Depende de:** el bloque 2 integrado. Comprobación:
`node "C:/Users/TradeStars/AppData/Local/hermes/.worktrees/harness-c-int/ragnar/bin/ragnar.mjs" plan-check "C:/Users/TradeStars/.claude/docs/plan-harness-ragnar.md"`
sale 0 o 1 (la CLI existe). Esta fase **no** se edita en un worktree: `~/.claude` es la configuración viva y se
edita en su lugar. Opus commitea solo estos archivos, con el OK del usuario.

> **Ejecutor `opus`:** esta fase cambia cómo Opus trabaja en todas las sesiones futuras, y una parte del texto
> son instrucciones para Opus mismo. La escribe Opus.

**Contexto que necesitas**
- El diseño: `C:\Users\TradeStars\.claude\docs\superpowers\specs\2026-10-23-harness-ragnar-design.md`.
- Las decisiones cerradas 1-20 de este plan.
- La CLI: `ragnar/README.md` (Fase 8).

Idioma: `plan-fases.md` y `planning-and-execution.md` están en inglés y siguen en inglés. `ragnar-fase.md` y
`ragnar-semanal.md` también van en inglés (son para Opus), salvo los textos que van al usuario o a Ragnar, que
van en español.

**Qué hacer**
1. **`commands/plan-fases.md`:**
   - Agregar al encabezado del plan las secciones obligatorias `Grupos`, con el orden de grupos y qué corre en
     paralelo, y `Cobertura del pedido`, la tabla "pedido del usuario → fases" del paso 3 del diseño.
   - Agregar a cada fase el bloque legible por máquina, al inicio, con el formato exacto de la Fase 3 de este
     plan: `**Grupo:**`, `**Tipo:**`, `**Ejecutor:**` y `**Archivos:**`. Agregar además dos campos:
     - `Patrón a clonar`: ruta y qué cambiar;
     - `Validación visual`: solo en fases `ui`; URL, breakpoints, temas, flujo a recorrer y la carpeta
       `.ragnar/shots/fase-N/`.
   - Field 8 `Modelo` sigue, como modelo de escalada.
   - Reglas nuevas:
     - las fases de Ragnar se escriben en español;
     - ninguna fase de Ragnar toca `.env`;
     - dos fases del mismo grupo no comparten archivos, y lo compartido va en la fase `conexion`, última del
       grupo.
   - Step 3 (autorrevisión) gana el filtro 5:
     `node C:/Users/TradeStars/AppData/Local/hermes/ragnar/bin/ragnar.mjs plan-check <archivo>` tiene que salir 0.
   - Agregar un plan de ejemplo mínimo entre los marcadores `<!-- ragnar-plan-example:start -->` y
     `<!-- ragnar-plan-example:end -->`.
2. **`commands/ragnar-fase.md`** (nuevo): el procedimiento de Opus para ejecutar un plan con Ragnar.
   1. **Precondiciones:**
      - `plan-check` en 0;
      - el plan aprobado por el usuario;
      - `ragnar sweep` limpio.
   2. **Integración:**
      - crear `<slug>-int` desde `main`;
      - commitear el plan ahí;
      - cada fase con `worktree-create --base <sha de -int>`.
   3. **Despacho:**
      - un `ragnar dispatch` por fase del grupo, cada uno con `run_in_background`;
      - el tope de 5 lo aplica la CLI.
   4. **Veredicto de Opus.** Con lo que hay en el Outcome JSON:
      - correr la verificación de la fase en el worktree;
      - revisar `git diff` contra la lista de Archivos y "NO tocar";
      - mirar las capturas de `.ragnar/shots/fase-N/`;
      - exigir `teardown.clean`;
      - si Opus levantó algo, `ragnar teardown`.
   5. **Pasó:** commit en el worktree, y después `git -C <int> merge --no-edit <sha>`. Merge, nunca cherry-pick.
   6. **Falló:** escribir el archivo de feedback con la causa exacta (comando, cola de la salida o línea del
      diff) y volver a despachar con `--intento k+1 --feedback`.
      - `colgado`, `timeout` y `error` cuentan como intento.
      - `limite-proveedor` y `cerrada-por-usuario` no cuentan.
   7. **Tres intentos fallidos:**
      - primero el registro en Engram;
      - después, el mensaje al usuario con las 3 causas y la pregunta, en español: `¿Se la paso a sonnet?`;
      - si dice que sí, un subagente sonnet en el mismo worktree con el texto de la fase y las 3 causas.
   8. **`cerrada-por-usuario`:** parar esa fase, registrar y preguntar, en español: `¿Por qué cerraste la fase N?`.
   9. **Registro en Engram**, por intento. Formato exacto:
      - `mem_save` con `project` = el del repo, `type: learning` y `topic_key: ragnar/fase/<plan-slug>/<n>`;
      - título `Ragnar fase <n> <tipo>: <pasó|falló|escalada|cerrada por usuario>`;
      - contenido:
        ```
        plan: <ruta>   fase: <n>   tipo: <tipo>   grupo: <G>
        modelo: deepseek-v4-flash   intentos: <k>   resultado: pasó | falló | escalada | cerrada-por-usuario
        causa: <una línea por intento fallido; "—" si pasó al primero>
        evidencia: <comando + últimas líneas, o línea del diff>
        tokens: <input/output del Outcome>   duración: <minutos>
        teardown: <clean true/false + residuales si los hubo>
        ```
   10. **Fase de conexión:** se despacha sola, después de integrar el grupo.
   11. **Cierre:**
       - revisión final contra el spec y la tabla de cobertura;
       - `ragnar sweep`;
       - OK del usuario;
       - `git -C <repo> merge --ff-only <sha de -int>` en `main`;
       - push según las reglas del repo;
       - `ragnar worktree-remove` de cada worktree. Si el gate falla, se informa y el worktree queda.
3. **`commands/ragnar-semanal.md`** (nuevo): el análisis semanal manual.
   1. `mem_search` con `query: "ragnar fase"` y `all_projects: true`, en varias búsquedas cortas (por tipo y
      por resultado).
   2. Tabla de tasa de aprobación por `tipo` y por intento.
   3. Las 5 causas más repetidas, con ejemplos.
   4. Una propuesta concreta por causa: una regla en SOUL.md, una skill de Hermes o un cambio en
      `plan-fases.md`.
   5. Cada cambio lo aprueba el usuario y se versiona en el repo de Hermes o en `~/.claude`.
4. **`docs/planning-and-execution.md`:**
   - el paso 6 "Execute" pasa a `/ragnar-fase` con Ragnar por defecto;
   - el revisor por fase se reemplaza por el veredicto de Opus en las fases de Ragnar;
   - sonnet entra solo por escalada;
   - se mantienen los gates de bloque, `judgment-day` en 🔒 y la revisión final;
   - la tabla "Tool routing" gana la fila `Multi-step implementation | /plan-fases, then /ragnar-fase`.
5. **`PUERTOS.md`:**
   - agregar a la tabla de asignación la fila `| \`493xx\` | **Ragnar · worktrees del harness** (\`hermes/ragnar\`) | slot s: \`493s0\` | \`493s1\` | \`493s2\`-\`493s9\` auxiliares · 10 slots |`;
   - debajo de la tabla, una línea que explique el slot.

**Verificación**
```
node C:/Users/TradeStars/AppData/Local/hermes/ragnar/bin/ragnar.mjs plan-check <archivo temporal con el ejemplo extraído de plan-fases.md entre los marcadores>   # sale 0
rg -c "ragnar-fase" C:/Users/TradeStars/.claude/docs/planning-and-execution.md   # >= 2
rg -c "ragnar/fase/" C:/Users/TradeStars/.claude/commands/ragnar-fase.md          # >= 1
rg -c "493xx" C:/Users/TradeStars/Documents/Proyectos/PUERTOS.md                 # 1
```

**Criterio de aceptación**
- [ ] El ejemplo de `plan-fases.md` pasa `plan-check`.
- [ ] `ragnar-fase.md` cubre los 11 puntos, incluidos el gate de borrado y la pregunta antes de sonnet.
- [ ] Ningún archivo ajeno de `~/.claude` (`CLAUDE.md`, `settings.json`, `plugins/`, `output-styles/`,
      `skills/`) aparece modificado por esta fase.

**NO tocar:** `~/.config/opencode/AGENTS.md`, `settings.json`, `hooks/`, `plugins/`, `output-styles/`, `skills/`.

**Modelo:** `sonnet` como escalada. El ejecutor es Opus por la razón del recuadro.

---

## Verificación final (Opus)

1. `npm --prefix ragnar test` y `npm --prefix panel test` en `harness-c-int`: todo verde.
2. `npm --prefix panel run build`.
3. **Prueba real.** Un plan de una sola fase sobre un repo temporal de juguete: crear `hello.js` que exporta
   `hello()` y su test. Pasos:
   - `worktree-create`;
   - `dispatch` con el Hermes real;
   - veredicto de Opus;
   - commit en el worktree y merge a `-int`;
   - en el repo de juguete, ff de su `main`;
   - `worktree-remove`.
   Evidencia a pegar:
   - el Outcome JSON con `teardown.clean: true`;
   - `ragnar sweep` limpio;
   - captura del panel sin carriles colgados;
   - el registro de Engram de esa fase.
4. Revisión final de todo el trabajo, más `/security-review` (se mata procesos y se copian secretos).
5. Con el OK del usuario: ff de `main` del repo de Hermes a `harness-c-int`, push, y
   `ragnar worktree-remove` de cada worktree `harness-c-*` (gate de la decisión 10).
6. Commit de la Fase 10 en `~/.claude`, con el OK del usuario y solo con sus 4 archivos.
