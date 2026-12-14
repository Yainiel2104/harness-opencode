# Plan — Sesiones sin choque y worktrees que se borran solos

**Objetivo:** que Hermes trabaje en el mismo worktree de desarrollo donde Opus revisa (sin worktrees por fase), que
ninguna sesión de Claude toque el trabajo de otra, que el relevo se retome por tema, y que los worktrees terminados
se borren solos en todo el harness.

## Decisiones cerradas

1. **Un worktree de desarrollo por plan, nunca uno por fase** (decisión del usuario, 2026-10-27, textual: "no mas
   worktree separados para el hermes ... se trabaja donde mismo esta opus revisando ... opus lo revisa y solo
   commitea si esta ok"). Ragnar despacha cada fase dentro de ese worktree; Opus juzga y commitea ahí. No hay merge
   por fase. Si Opus ya trabaja en un worktree, ese es el de desarrollo: se registra en Ragnar con
   `ragnar worktree-adopt`, sin crear otro y sin reinstalar dependencias. Si no hay ninguno, se crea uno solo por
   plan con `ragnar worktree-create`, que instala las dependencias una sola vez.
2. **Dueño = el panel de Claude.** El panel es el proceso `claude.exe` ancestro de quien ejecuta el comando,
   identificado por `{ pid, startedAt }` (ms epoch, el `startedAt` que ya da `os.listAllProcesses()` de Ragnar).
   Verificado el 2026-10-27: `/clear` conserva ese proceso (pid 14572 vivo desde las 08:51 a través de un `/clear`),
   así que el dueño sobrevive al `/clear` del mismo panel. Un proceso cuenta como panel si su nombre en minúsculas es
   `claude.exe`, o si es `node.exe` y su `commandLine` cumple `/claude-code[\\/]+cli\.[cm]?js\b/i`.
   Enmienda del 2026-10-27, con OK del usuario: la regex original, `/@anthropic-ai[\\/]+claude-code|claude-code[\\/]+cli/i`,
   también tomaba por panel cualquier `node.exe` que corriera un archivo del paquete, o una ruta como
   `...\claude-code\cli-tools\...`.
3. **Veredicto de dueño** de un worktree, con su `owner` guardado, el panel propio `self` y la lista de procesos:
   - `huerfano`: `owner` falta o no es `{ pid: entero, ... }`, o ningún proceso vivo es ese panel;
   - `propio`: el panel `owner` está vivo y es `self`;
   - `ajeno`: el panel `owner` está vivo y no es `self` (incluye `self === null`).
   Un panel está vivo si hay un proceso con ese `pid`, que cuenta como panel (decisión 2), y cuyo `startedAt` difiere
   del guardado en 2 ms o menos. Si alguno de los dos `startedAt` es 0 o falta, basta el `pid`.
4. **Lo ajeno no se toca.** `ragnar sweep` no le hace teardown a un worktree `ajeno` (lo lista en `ajenos`).
   `dispatch`, `teardown`, `worktree-remove` y `worktree-release` sobre un worktree `ajeno` salen con exit 4 sin hacer
   nada, con el JSON `{ "rechazado": "ajeno", "worktree", "owner", "self" }`. Sobre uno `huerfano`, el comando lo
   adopta (escribe `owner = self` en su `.ragnar/meta.json`) y sigue. `RAGNAR_DUENO=off` apaga todo esto, como
   bandera de rollback.
5. **El teardown no mata procesos de un panel.** Un proceso que aparece solo porque su línea de comandos menciona el
   worktree (`ruta`) se salva si su cadena de ancestros, validada por `startedAt`, llega a un panel (decisión 2) sin
   pasar antes por un `hermes.exe`. Esos procesos tampoco cuentan como residuales. Son de Opus o del usuario
   (tests, servidores de desarrollo), que ahora comparten el worktree con Ragnar. Lo que cuelga de un `hermes.exe`,
   y lo huérfano sin panel arriba, se sigue matando como hoy.
   Enmienda del 2026-10-27, con OK del usuario: un `hermes.exe` en **cualquier** punto de la cadena manda, también si
   está por encima del panel. Un `claude.exe` lanzado por Hermes (`claude -p`) no protege su subárbol.
6. **Antes del primer intento de una fase, el worktree está limpio.** `dispatch --intento 1` rechaza (exit 2) un
   worktree con `git status --porcelain` no vacío, así el diff que juzga Opus es exactamente lo de Ragnar. Desde el
   intento 2, el diff sin commitear del intento anterior se permite: es lo que Ragnar corrige.
7. **Relevo por tema** (decisión del usuario, 2026-10-27, textual: "digo sigue y el nombre del proyecto o parte de lo
   que haciamos ... que liste los relevos que no se han consumido y me los muestre cuando no encuentre el indicado en
   vez de decidir el"):
   - el hook ya no reclama ningún relevo en `SessionStart`: solo sigue contando compactaciones;
   - cada relevo es un archivo nuevo con nombre por tema y fecha. Nunca se reemplaza otro;
   - en el **primer** mensaje de una sesión, si empieza con `sigue`, el hook busca entre los relevos sin consumir. Si
     coincide exactamente uno, lo reclama y lo inyecta. Si no coincide ninguno, si coinciden varios o si no hay pista,
     inyecta la lista de los pendientes y le ordena al modelo mostrársela al usuario y preguntar, sin elegir ni leer
     ninguno;
   - nunca se lee un `.consumido.md`.
8. **Limpieza de worktrees en todo el harness**, con `~/.config/opencode/scripts/worktrees.js`:
   - se borra solo lo que está mergeado en la rama principal, sin cambios, sin dueño vivo, sin procesos que lo usen e
     inactivo hace 24 h o más;
   - lo sin mergear nunca se borra solo: se reporta;
   - un worktree de Ragnar (tiene `.ragnar/meta.json`) se borra con `ragnar worktree-remove`; los demás, con
     `git worktree remove` sin `--force`;
   - corre en segundo plano desde un hook `SessionStart`, como mucho cada 6 h;
   - modo `informe` por defecto. Pasa a `auto` (borra de verdad) cuando el usuario aprueba el primer informe y Opus
     escribe `auto` en `~/.config/opencode/worktrees-limpieza`.
9. **El plan no se escribe en el checkout principal de un repo.** Se escribe en el scratchpad de la sesión, y
   `/ragnar-fase` lo commitea en el worktree de desarrollo. Antes de escribir o ejecutar un plan cuyo worktree ya
   existe, se consulta su dueño; `ajeno` = otra sesión lo está ejecutando, y se para.
10. **Mutantes sobre una copia.** Opus corre sus mutantes en una copia del paquete en el scratchpad, nunca sobre el
    worktree: si el proceso muere a mitad, la fuente del worktree queda intacta.
11. **Este plan se ejecuta en modo `clasico`** (decisión del usuario, 2026-10-27: "lo vamos hacer con sonnet normal sin
    usar el hermes ... mejor vamos a lo seguro para arreglar el harnes"). Implementa un subagente con el **Modelo** de
    cada fase; revisa opus. El campo **Ejecutor** queda en `ragnar` solo para que el plan siga sirviendo en modo
    `hermes`. Los worktrees de este plan se crean con `git worktree add --detach`, **sin** Ragnar: así no entran a su
    registro y el `sweep` de otra sesión no los puede tocar mientras se arregla justamente eso.
12. **Antes que nada se cierra `aprendizaje-hermes`** (decisión del usuario, 2026-10-27). Es el Bloque 0 de **Orden**,
    lo hace Opus y no tiene fases nuevas: su trabajo ya está implementado.
13. `hermes-agent-mcp` (PyPI 0.1.1) **no entra** al harness. La revisión estática del laboratorio (2026-10-27) dio
    riesgo medio: no tiene fuente verificable, devuelve `config.yaml` sin redactar, la escritura viene activada por
    defecto, no trabaja en worktrees y no fija el modelo. Ninguna fase lo usa.
14. **El plan dice qué worktree se usa** (decisión del usuario, 2026-10-27). Cada plan lleva una sección
    `## Worktrees` con una línea por repo: `nuevo` (se crea una vez, con su base) o `existe` (uno limpio en el que ya
    se trabaja). El usuario la aprueba junto con el plan y Opus la sigue tal cual, sin decidir nada en la ejecución.
    `plan-check` la valida (Fase 11). El dueño (decisiones 2-4) sigue siendo necesario: el plan dice **qué** worktree
    se usa, y el dueño impide que **otra sesión** lo toque.

## Worktrees

- `C:/Users/TradeStars/AppData/Local/hermes` → `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/sesiones` (nuevo, base `main`)
- `C:/Users/TradeStars/Documents/Proyectos/claude-skills` → `C:/Users/TradeStars/Documents/Proyectos/claude-skills/.worktrees/sesiones` (nuevo, base `master`)
- `C:/Users/TradeStars/.claude` → `C:/Users/TradeStars/.claude/.worktrees/sesiones` (nuevo, base `main`)

## Restricciones globales

- **Tres repos, uno por bloque**, cada uno con su propio worktree de desarrollo `sesiones`, creado una vez:
  - **Bloque A** (F1-F4): `harnes-hermes`, `C:/Users/TradeStars/AppData/Local/hermes`, carpeta `ragnar/`. Node ESM.
    Plan en `ragnar/docs/plan-sesiones-sin-choque.md`.
  - **Bloque B** (F5): `claude-skills`, `C:/Users/TradeStars/Documents/Proyectos/claude-skills`, rama `master`. La
    skill `~/.config/opencode/skills/relevo` es un junction a su carpeta `relevo/`. Node CommonJS. Plan en
    `docs/plan-sesiones-sin-choque.md`.
  - **Bloque C** (F6-F10): `claude-config`, `C:/Users/TradeStars/.claude`, rama `main`. Node CommonJS. Plan en
    `docs/plan-sesiones-sin-choque.md`.
  Las rutas de **Archivos** de cada fase son relativas a la raíz de SU repo.
- TDD estricto: el test nuevo se escribe primero y se ve fallar antes del código. Tests con `node:test` y
  `node:assert/strict`.
- Ningún test toca estado real: ni `~/.config/opencode/relevo`, ni `~/.config/opencode/state`, ni `ragnar/state`, ni `state.db`, ni
  `~/.engram`, ni un worktree real. Todo va en `os.tmpdir()` y por variables de entorno.
- No hay commits ni ramas: Opus commitea. No crear archivos fuera de **Archivos**.
- Comentarios en inglés, solo para el *por qué*. Mensajes al usuario (errores, razones, texto inyectado) en español
  latino con tú.
- Nunca dos suites en paralelo. Nunca `git worktree remove --force`, nunca `git worktree prune`.
- Banderas de rollback: `RAGNAR_DUENO=off` (Bloque A); `~/.config/opencode/worktrees-limpieza` distinto de `auto` = solo
  informe (Bloque C). El relevo por tema no lleva bandera: se revierte con `git revert`.

## Verificación por niveles

Quien ejecuta sigue estos comandos, no los que sugiera una skill. Se corren desde la raíz del worktree de su repo.

- **Por fase:** solo el archivo de tests de la fase, el que nombra su **Verificación**. Nunca la suite completa.
- **Por bloque:**
  - A: `npm --prefix ragnar test` (incluye `ragnar/test/e2e.test.js`, que necesita 1 cupo de Ragnar libre);
  - B: `node --test relevo/hooks/relevo-hook.test.js`;
  - C: `node --test hooks/panel.test.js scripts/worktrees.test.js hooks/worktrees-hook.test.js hooks/harness-mode.test.js`.
- **Final:** los tres comandos de bloque, uno después del otro, sobre los worktrees de desarrollo.
- Fuerzan la suite de su bloque aunque sea dentro de una fase: `ragnar/package.json`, `ragnar/lib/testproc.js`,
  `ragnar/lib/os.js`, `ragnar/fixtures/`.

## Bloques

- **A — Ragnar respeta dueños y trabaja en el worktree de desarrollo:** F11 y F1-F4. Gate: `npm --prefix ragnar test` y
  una ola con los Minor diferidos del bloque.
- **B — Relevo por tema:** F5. Gate: su comando de bloque.
- **C — Limpieza de worktrees y flujo nuevo en el harness:** F6-F10. Gate: su comando de bloque y una ola de Minor.

Ningún bloque es 🔒: no tocan auth, dinero, PII ni permisos.

## Revisión

Un revisor (opus) por fase. Critical, Important y fallas contra la spec se arreglan dentro de la fase; los Minor van al
ledger y se arreglan en la ola del bloque. Una fase nunca itera por un Minor. Toda ronda de arreglo sigue
`~/.config/opencode/instructions/contrato-arreglo.md` (Parte A para el brief, con su `## Must keep working`; Parte B para quien arregla);
desde la ronda 2, la re-revisión ve solo el diff del arreglo. El revisor propone el arreglo con cada hallazgo y aprueba el
brief de arreglo antes de que nadie lo implemente.

## Orden

**Bloque 0 — cerrar `aprendizaje-hermes` (Opus, en el repo hermes).** Estado verificado el 2026-10-27:

- F1 (`ragnar registros`) y el catálogo `CAUSAS.md` ya están commiteados: `6c050c1` y `87811b5`, en
  `.worktrees/aprendizaje-int` y en `.worktrees/aprendizaje-f2`, que tienen el mismo HEAD.
- F2 (`removeWorktree` archiva `.ragnar/runs/`) terminó `HECHO` y está sin juzgar: hay 116 líneas sin commitear en
  `aprendizaje-f2` (`README.md`, `lib/worktree.js`, `lib/worktree.test.js`).
- Lo que dejó la otra sesión ya no existe: ni `aprendizaje-b-*` ni el plan duplicado sin trackear del checkout
  principal.

Pasos, con el OK del usuario en los marcados ✋:

1. Juzgar F2 en `aprendizaje-f2`:
   - `node --no-warnings --test ragnar/lib/worktree.test.js`;
   - mutantes sobre una copia en el scratchpad (decisión 10);
   - un revisor opus.
   Si hace falta arreglar algo, sonnet lo arregla siguiendo `contrato-arreglo.md`. Cuando pase, commitear solo sus 3
   archivos.
2. Gate del bloque en `aprendizaje-f2`:
   - `npm --prefix ragnar ci` una sola vez;
   - `npm --prefix ragnar test`;
   - la ola de Minor del ledger de F1 y F2.
3. En `ragnar/CAUSAS.md`, sumar la fila `C14 | Otra sesión interfirió (sweep ajeno mató procesos, relevo equivocado)
   | harness`. Crear `ragnar/MEJORAS.md` con el Corte 0: fecha, `ultimoId` de `ragnar registros` y `Revisiones`
   vacío. Commit `docs(ragnar): ...`.
4. ✋ Fast-forward de `main` de hermes al HEAD de `aprendizaje-f2`, y ✋ push.
5. Borrar `aprendizaje-f1`, `aprendizaje-f2` y `aprendizaje-int` con `$R worktree-remove`. Es el primer uso real de
   F2: comprobar que sus `runs/` quedaron en `ragnar/state/archive/`.
6. ✋ En `~/.claude`, commitear `commands/ragnar-fase.md` y `commands/ragnar-semanal.md`, archivo por archivo. Así F10
   arranca de un diff limpio.
7. En `claude-skills` y en `~/.claude`, agregar `.worktrees/` a `.git/info/exclude` (local, sin commit) si
   `git check-ignore -q .worktrees/x` falla.

**Ejecución:** A, después B, después C, en modo `clasico` (decisión 11). Se usan los worktrees de `## Worktrees`,
los tres `nuevo`, cada uno creado una sola vez al empezar su bloque:

- hermes: `git -C <repo> worktree add --detach .worktrees/sesiones main` y `npm --prefix ragnar ci` una vez;
- claude-skills: `git -C <repo> worktree add --detach .worktrees/sesiones master`;
- `~/.claude`: `git -C <repo> worktree add --detach .worktrees/sesiones main`.

F11 y F1 no dependen entre sí; F11 va primero porque es la más chica.

Por fase:

- el subagente implementa en ese worktree y deja el diff sin commitear;
- mientras trabaja, Opus no edita ese worktree;
- Opus verifica: la **Verificación** de la fase, más los mutantes en una copia;
- un revisor opus juzga el diff;
- si pasa, Opus commitea solo los archivos de la fase. No hay merges;
- un intento descartado se guarda con `git stash push --include-untracked -m "fase-<N>-descartado"`.

Cierre de cada bloque: su gate, un ✋ fast-forward de su rama principal, un ✋ push y
`git worktree remove .worktrees/sesiones`, sin `--force`.

**Cierre (Opus, con OK del usuario):**

- registrar en `~/.config/opencode/settings.json` el `relevo-hook.js` también en `UserPromptSubmit`, con el mismo comando y
  timeout 10;
- registrar `hooks/worktrees-hook.js` en `SessionStart`, timeout 10;
- crear `~/.config/opencode/worktrees-repos.json` con los 8 repos (hermes, claude-config, claude-skills, KAINET,
  Red-Copy-Trade, Sell-Brain, Tribu Social, Kai Asistente);
- correr `node ~/.config/opencode/scripts/worktrees.js limpiar` (informe), mostrarle al usuario la tabla y, con su OK, pasar a
  `auto`.

Se entregan solos: F1 (biblioteca pura), F5 (relevo, otro repo) y F6 (biblioteca pura).

## Cobertura del pedido

| Pedido del usuario | Fase(s) |
|---|---|
| Hermes trabaja en el worktree donde está Opus, sin worktrees por fase | 2, 4, 10 |
| Sin demora de crear e instalar un worktree por fase | 2, 4, 10 |
| Que una sesión no le mate ni le tome el trabajo a otra | 1, 3, 4, 10 |
| Relevo: `sigue <tema>` toma el correcto; si no lo encuentra, lista los pendientes y pregunta | 5 |
| Los worktrees terminados se borran solos, en todo el harness y no solo en Hermes | 6, 7, 8, 9, 10 |
| Que no se dupliquen planes ni queden archivos en el checkout principal | 10 |
| El plan dice qué worktree usar o si se crea uno, para no decidirlo en la ejecución | 11, 2, 4, 10 |

## Grupos

G1: F11, F1
G2: F2
G3: F3
G4: F4
G5: F5
G6: F6
G7: F7
G8: F8, F9
G9: F10

### Fase 1 — Identidad del panel y veredicto de dueño en Ragnar

- **Grupo:** G1
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/panel.js` — crear
  - `ragnar/lib/panel.test.js` — crear

**Depende de:** nada. Comprobar: `test ! -e ragnar/lib/panel.js && echo libre`.

**Contexto que necesitas:**

- Repo `harnes-hermes`, Node ESM, sin dependencias nuevas. Otros módulos de `ragnar/lib/` importan así:
  `import { SAME_PROCESS_TOLERANCE_MS } from "./os.js";` (vale `2`, exportado en `ragnar/lib/os.js:5`).
- Un proceso, tal como lo devuelve `os.listAllProcesses()`:
  `{ pid: number, ppid: number, name: string, commandLine: string|null, startedAt: number }`. `startedAt` está en ms
  epoch y es `0` cuando Windows no da la fecha de creación.
- Windows deja un `ppid` viejo cuando el padre muere y reutiliza pids. Un "padre" que arrancó **después** que su hijo
  (`padre.startedAt > hijo.startedAt + SAME_PROCESS_TOLERANCE_MS`, con los dos mayores que 0) es un pid reutilizado:
  ahí se corta la cadena.
- Así arranca hoy una sesión de Opus (medido): `bash.exe` ← `bash.exe` ← `bash.exe` ← `claude.exe` ← `Code.exe`.
  El `claude.exe` es el panel.

**Interfaces** (todo exportado desde `ragnar/lib/panel.js`):

```js
export function isPanelProcess(proc)            // boolean
export function ancestorsOf(pid, processes)    // Array<proc>: el propio pid primero, después padre, abuelo...
export function panelOf(processes, selfPid)    // { pid, startedAt } | null
export function panelAlive(owner, processes)   // boolean
export function ownerVerdict({ owner, self, processes }) // "propio" | "huerfano" | "ajeno"
export function underPanel(pid, processes)     // boolean
```

**Qué hacer:**

1. `isPanelProcess(proc)`: `true` si `String(proc.name).toLowerCase() === "claude.exe"`, o si el nombre es `node.exe`
   y `proc.commandLine` cumple `/claude-code[\\/]+cli\.[cm]?js\b/i` (decisión 2). Si no, `false`.
2. `ancestorsOf(pid, processes)`: arma un `Map` por pid y camina desde `pid` por `ppid`. Corta si el pid no está en
   la lista, si ya se visitó (ciclo), después de 64 saltos, o si el padre es un pid reutilizado (regla de
   **Contexto**). Devuelve los procesos en orden, empezando por el propio `pid` si existe.
3. `panelOf(processes, selfPid)`: el primer elemento de `ancestorsOf(selfPid, processes)` para el que
   `isPanelProcess` da `true`, como `{ pid, startedAt }`. Si no hay ninguno, `null`.
4. `panelAlive(owner, processes)`: `false` si `owner` no es un objeto con `pid` entero. `true` si algún proceso
   cumple `p.pid === owner.pid`, `isPanelProcess(p)` y, cuando `owner.startedAt` y `p.startedAt` son los dos mayores
   que 0, `Math.abs(p.startedAt - owner.startedAt) <= SAME_PROCESS_TOLERANCE_MS`.
5. `ownerVerdict({ owner, self, processes })`:
   - `"huerfano"` si `!panelAlive(owner, processes)`;
   - `"propio"` si `self` no es `null` y `self.pid === owner.pid` y además, cuando los dos `startedAt` son mayores
     que 0, difieren en ≤ `SAME_PROCESS_TOLERANCE_MS`;
   - `"ajeno"` en cualquier otro caso.
6. `underPanel(pid, processes)`: recorre `ancestorsOf(pid, processes)` entera. Si algún proceso de la cadena se llama
   `hermes.exe` (en minúsculas), devuelve `false`, aunque haya un panel antes (decisión 5, enmendada). Si no, devuelve
   `true` cuando algún proceso cumple `isPanelProcess`, y `false` si ninguno.
7. Tests en `ragnar/lib/panel.test.js`, con listas de procesos escritas a mano. Helper sugerido:
   `const p = (pid, ppid, name, startedAt, commandLine = "") => ({ pid, ppid, name, startedAt, commandLine });`.

**Verificación:** `node --no-warnings --test ragnar/lib/panel.test.js`. Hoy falla porque el archivo no existe; al
terminar, `fail 0`.

**Criterio de aceptación:**

- [ ] Con la cadena real `bash(40)←bash(30)←claude.exe(20)←Code.exe(10)`, `panelOf(procs, 40)` da
      `{ pid: 20, startedAt: <el de 20> }`.
- [ ] Sin ningún panel en la cadena, `panelOf` da `null`.
- [ ] Un `node.exe` con `commandLine` `node C:\x\@anthropic-ai\claude-code\cli.js` cuenta como panel; un `node.exe`
      cualquiera no.
- [ ] Pid reutilizado: si el "padre" arrancó 10 s después que el hijo, la cadena se corta ahí y `panelOf` no lo
      devuelve.
- [ ] Una cadena con ciclo (`a.ppid = b`, `b.ppid = a`) termina.
- [ ] `ownerVerdict`: los tres resultados, más `owner` `null`, `owner` `{}` y `self` `null` con el dueño vivo
      (→ `ajeno`).
- [ ] Mismo pid con `startedAt` distinto en 5000 ms → `panelAlive` da `false` (el pid lo reutilizó otro proceso).
- [ ] `startedAt` 0 en el guardado o en el vivo → decide solo el pid.
- [ ] `underPanel`: un `node.exe` hijo de `hermes.exe`, nieto de `claude.exe`, da `false`; un `node.exe` hijo de
      `bash.exe`, nieto de `claude.exe`, da `true`; un huérfano sin cadena da `false`.
- [ ] Cada test cae con un mutante obvio de su regla (por ejemplo, quitar la comprobación de `startedAt`).
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 3 (restos de la edición) y 4 (tests que no
      muerden).

**NO tocar:** todo lo que no esté en **Archivos**; en especial `ragnar/lib/os.js`, `ragnar/lib/proctree.js` y
`ragnar/lib/teardown.js`.

**Modelo:** `sonnet`. Regla: el código no está pegado entero y la validación de pids reutilizados pide criterio.

### Fase 2 — Dueño en meta.json, adoptar y soltar un worktree existente

- **Grupo:** G2
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/worktree.js` — modificar
  - `ragnar/lib/worktree.test.js` — modificar

**Depende de:** Fase 1. Comprobar: `node --no-warnings --test ragnar/lib/panel.test.js` con `fail 0`.

**Contexto que necesitas:**

- `ragnar/lib/panel.js` exporta `panelOf(processes, selfPid)` → `{ pid, startedAt } | null`.
- `createWorktree` está en `ragnar/lib/worktree.js:540`. Lee los puertos antes del lock porque el lock es síncrono:
  dentro de `withLockSync` no puede correr nada con `await`. Hoy escribe el meta así (`worktree.js` ≈ línea 603):

  ```js
  fs.writeFileSync(
    path.join(worktree, ".ragnar", "meta.json"),
    JSON.stringify({ path: worktree, repo, slug, slot, ports, compose, base, createdAt }, null, 2),
  );
  ```

- Partes reutilizables del mismo archivo:
  - `slugProblem(slug)`;
  - `createRegistry(stateDir)`, con `find`, `add`, `remove` y `list`;
  - `createStore(stateDir)`;
  - `withLockSync(stateDir, fn)`;
  - `reconcileStore(store, repos, git)` y `reconcileWarnings(...)`;
  - `pickSlot({ taken, listening })`;
  - `slotPorts(slot)` y `slotPortList(slot)`;
  - `SLOTS = 10`;
  - `composeName(slug)`;
  - `excludeRagnarDir(repo, git)`;
  - `readMeta(worktree)`;
  - `runGit(cwd, args)`, que devuelve `{ code, stdout, stderr }`;
  - `normPath`;
  - `sameFolder(a, b)`.

  Del bloque de reserva de slot de `createWorktree` (≈ líneas 560-585), clona estas piezas en `adoptWorktree`: el
  reconcile, el chequeo de choque de compose, `pickSlot` y `store.add`.
- En `worktree.test.js`, el `os` falso de la línea 13 es `const fakeOs = (inUse = []) => ({ ... })` y **no** tiene
  `listAllProcesses`: `createWorktree` tiene que seguir funcionando con un `os` así (dueño `null`).
- El teardown de Ragnar exige que la ruta contenga el segmento `\.worktrees\` y que exista `.ragnar/meta.json`.

**Interfaces:**

```js
// createWorktree: nuevo parámetro opcional selfPid = process.pid. meta.json gana "owner": { pid, startedAt } | null.
export async function adoptWorktree({ worktree, slug, stateDir, os, selfPid = process.pid, git = runGit })
  // → { path, repo, slug, slot, ports, compose, owner, adopted: true }  |  throws Error(mensaje en español)
export async function releaseWorktree({ worktree, stateDir, teardown })
  // → { released: true } | { released: false, reason, residual? }
export function writeOwner(worktree, owner) // reescribe .ragnar/meta.json con owner, de forma atómica
```

**Qué hacer:**

1. `createWorktree`: antes de tomar el lock, calcula
   `const processes = typeof os.listAllProcesses === "function" ? await os.listAllProcesses() : [];` y
   `const owner = panelOf(processes, selfPid);`. Agrega `owner` al JSON de `meta.json`.
2. `writeOwner(worktree, owner)`: lee `meta.json` (si no existe, lanza `Error`). Escribe el JSON con `owner`
   reemplazado en `meta.json.tmp-<pid>` y lo renombra sobre `meta.json`.
3. `adoptWorktree`, en este orden (lanza un `Error` en español al primer fallo):
   - `git rev-parse --show-toplevel` dentro de `worktree` tiene que ser la misma carpeta (`sameFolder`);
   - `--absolute-git-dir` distinto de `--git-common-dir` resuelto. Si son iguales es el checkout principal:
     `"no se adopta el checkout principal: <ruta>"`;
   - la ruta normalizada contiene `/.worktrees/`. Si no: `"solo se adoptan worktrees bajo .worktrees: <ruta>"`;
   - si el registro ya lo tiene y existe `meta.json`, devuelve su entrada con `adopted: false` sin tocar nada;
   - repo = carpeta padre del `--git-common-dir` resuelto. Slug: si viene el parámetro `slug`, se usa tal cual (el
     plan lo fija en su sección `## Worktrees`). Si no viene: si la carpeta padre del worktree se llama `.worktrees`,
     es el nombre de la carpeta del worktree; si no, es `<carpeta padre>-<carpeta>`, en minúsculas y con todo lo que
     no sea `[a-z0-9.-]` cambiado a `-`. En todos los casos tiene que pasar `slugProblem`, o lanza su mensaje;
   - dueño con `panelOf` (paso 1). Lee los puertos fuera del lock, como `createWorktree`. Dentro del lock: reconcile,
     choque de compose, `pickSlot` y `store.add({ path, repo, slug, slot, compose, base: "adoptado", createdAt })`;
   - escribe `.ragnar/meta.json` con la misma forma que `createWorktree` más `owner`, y llama a
     `excludeRagnarDir(repo, git)`;
   - no copia `.env` ni instala nada.
4. `releaseWorktree`: corre `teardown({ worktree })`. Si `clean !== true`, devuelve
   `{ released: false, reason: "el teardown no quedó limpio", residual }`. Si quedó limpio, hace `registry.remove`,
   borra `.ragnar/meta.json` (deja el resto de `.ragnar/`) y devuelve `{ released: true }`. La carpeta del worktree
   queda intacta.
5. Tests en `worktree.test.js` con repos git temporales. Clona la creación de repo de los tests de `createWorktree`
   del mismo archivo (≈ línea 97).

**Verificación:** `node --no-warnings --test --test-name-pattern="owner|adopt|release" ragnar/lib/worktree.test.js`.
Hoy da `tests 0` o falla; al terminar, al menos 8 tests y `fail 0`. Además, sin el filtro, todo el archivo con
`fail 0`.

**Criterio de aceptación:**

- [ ] `createWorktree` con un `os` que trae `listAllProcesses` y un panel en la cadena escribe `owner` con ese pid; con
      el `fakeOs` actual (sin `listAllProcesses`) escribe `owner: null` y los tests viejos siguen verdes.
- [ ] `adoptWorktree` sobre un `git worktree add --detach <repo>/.worktrees/x` registra slot, escribe `meta.json` con
      `owner` y no crea `node_modules`.
- [ ] Sobre `<repo>/.worktrees/grupo/KAINET` el slug es `grupo-kainet`; con `slug: "mi-plan"`, es `mi-plan`; con
      `slug: "Mal Slug"`, lanza el mensaje de `slugProblem` sin registrar nada.
- [ ] Rechaza el checkout principal, una carpeta fuera de `.worktrees` y una carpeta que no es worktree, cada uno con
      su mensaje.
- [ ] Adoptar dos veces el mismo worktree devuelve `adopted: false` y no toma un segundo slot.
- [ ] Con los 10 slots ocupados, falla con `"no hay slots de puertos libres"` y no deja entrada ni `meta.json`.
- [ ] `releaseWorktree` con teardown sucio no toca nada; limpio, saca la entrada y el `meta.json`, y deja la carpeta y
      `.ragnar/runs/`.
- [ ] `writeOwner` no deja `meta.json.tmp-*`.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 1 (estado que se desfasa: registro vs.
      `meta.json`), 4 y 5.

**NO tocar:** `removeWorktree`, `dropMissingWorktree`, `reconcileStore` (solo se llaman), `ragnar/bin/`,
`ragnar/lib/teardown.js`, `ragnar/lib/dispatch.js`.

**Modelo:** `sonnet`. Regla: 2 archivos pero con lock, registro y git que tienen que concordar; pide criterio.

### Fase 3 — El teardown salva los procesos de un panel y el sweep respeta lo ajeno

- **Grupo:** G3
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/teardown.js` — modificar
  - `ragnar/lib/teardown.test.js` — modificar
  - `ragnar/test/e2e.test.js` — modificar (solo fixtures: el squatter de sweep se lanza huérfano)

**Depende de:** Fase 1. Comprobar: `node --no-warnings --test ragnar/lib/panel.test.js` con `fail 0`.

**Contexto que necesitas:**

- `ragnar/lib/panel.js` exporta `underPanel(pid, processes)`, `panelOf(processes, selfPid)` y
  `ownerVerdict({ owner, self, processes })`, que devuelve `"propio" | "huerfano" | "ajeno"`.
- `teardown({ worktree, os, dbFile, stateDir, hermesHome, nowMs, selfPid = process.pid, settleMs, readDir })` está en
  `teardown.js:103`. Elige los candidatos con
  `const add = (pid, reason) => { if (selfChainSet.has(pid) || userPids.has(pid) || ...) return; ... }`
  (≈ línea 133). Los procesos que mencionan el worktree entran con
  `for (const p of processes) if (commandLineMentions(p.commandLine, worktree, mentionOptions)) add(p.pid, "ruta");`.
- Los residuales se calculan ≈ líneas 250-256:

  ```js
  const selfChainAfter = selfChain(processesAfter, selfPid);
  const protectedAfter = new Set([...selfChainAfter, ...byName(processesAfter)]);
  const listenerPids = new Set(listenersAfter.map(l => l.pid));
  const residualProcesses = processesAfter
    .filter(p => !protectedAfter.has(p.pid) && (commandLineMentions(p.commandLine, worktree, mentionOptions) || listenerPids.has(p.pid)))
  ```

- `sweep({ stateDir, dbFile, hermesHome, os, activeWorktrees = [], nowMs })` está en `teardown.js:309`. Recorre
  `createRegistry(stateDir).list()`. Salta y anota en `spared` los worktrees activos, salta los que no tienen
  `meta.json` y le hace teardown al resto. `readMeta` viene de `./worktree.js`.
- En los tests, `fakeOs({ processes })` (`teardown.test.js:53`) y
  `proc(pid, ppid, name, commandLine)` ya existen. El test de sweep de la línea 331 sirve de modelo de fixture:
  registro en `worktrees.json`, `meta.json` y `state.db` con las tablas `sessions` y `messages`. Si `proc` no acepta
  `startedAt`, el nuevo test arma los objetos a mano con `startedAt`.

**Interfaces:**

```js
// teardown: resultado gana `spared: [{ pid, name, reason: "panel" }]` (solo si no está vacío).
// sweep: nuevos parámetros selfPid = process.pid, ownerGuard = true; resultado gana `ajenos: [rutas]` (solo si no está vacío);
//        cada ruta de `ajenos` también está en `spared`.
```

**Qué hacer:**

1. En `teardown`, en `add`, cuando `reason === "ruta"` y `underPanel(pid, processes)` da `true`, el proceso no es
   candidato: guárdalo en una lista `sparedByPanel` (`{ pid, name, reason: "panel" }`, sin duplicados) y retorna.
2. En el cálculo de residuales, suma a `protectedAfter` todo pid de `processesAfter` con
   `underPanel(pid, processesAfter)` en `true`. Eso vale también para los listeners en puertos del slot.
3. Devuelve `spared` en el resultado de `teardown` cuando la lista no está vacía. `clean` no cambia por ella.
4. En `sweep`, lista los procesos una vez al principio (`const processesAtStart = await os.listAllProcesses()`) y
   calcula `self = panelOf(processesAtStart, selfPid)`. Para cada entrada con `meta.json`, antes del teardown: si
   `ownerGuard` y `ownerVerdict({ owner: meta.owner, self, processes: processesAtStart })` da `"ajeno"`, ponla en
   `spared` y en `ajenos`, y sigue con la próxima. Un `ajeno` no ensucia `clean`.
5. Tests nuevos: los cuatro casos del criterio, más uno que pruebe que con `ownerGuard: false` el ajeno sí recibe
   teardown.

**Verificación:** `node --no-warnings --test --test-name-pattern="panel|ajeno" ragnar/lib/teardown.test.js`. Hoy da
`tests 0`; al terminar, al menos 5 tests y `fail 0`. Además el archivo completo con `fail 0`.

**Criterio de aceptación:**

- [ ] Un `node.exe` que menciona el worktree, hijo de `bash.exe` y nieto de `claude.exe` vivo, no muere, no sale en
      `residual` y sale en `spared` con `reason: "panel"`. `clean` da `true`.
- [ ] Un `node.exe` que menciona el worktree, hijo de `hermes.exe` (a su vez hijo de un `node.exe` de dispatch,
      nieto de `claude.exe`), sí muere.
- [ ] Un huérfano que menciona el worktree, sin panel arriba, sí muere (comportamiento de hoy).
- [ ] `sweep` con dos entradas, una con `owner` de un panel vivo que no es el propio y otra con `owner: null`: la
      primera sale en `ajenos` y en `spared` sin teardown (sus procesos siguen vivos); la segunda recibe teardown.
- [ ] `sweep` con `owner` de un panel muerto le hace teardown (huérfano).
- [ ] Todos los tests que ya existían en `teardown.test.js` y en el e2e siguen verdes con sus aserciones intactas. Solo se permite cambiar el fixture que lanza un proceso desde el runner: bajo un panel, la decisión 5 lo salva, así que se lanza huérfano (enmienda tras la revisión de F3).
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 1 (residual vs. candidatos) y 4.

**NO tocar:** la lógica de sesiones interactivas (`userSessionPids`, `openSessionsUnder`, leases), `ghostSessions`,
`ragnar/lib/worktree.js`, `ragnar/lib/panel.js`, `ragnar/bin/`.

**Modelo:** `sonnet`. Regla: cambia qué procesos se matan; pide criterio sobre el árbol y los residuales.

### Fase 4 — CLI: dueño, adoptar, soltar, guardias y worktree limpio antes del intento 1

- **Grupo:** G4
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/bin/ragnar.mjs` — modificar
  - `ragnar/lib/dueno-cli.test.js` — crear
  - `ragnar/README.md` — modificar

**Depende de:** Fases 2 y 3. Comprobar:
`node --no-warnings --test ragnar/lib/worktree.test.js ragnar/lib/teardown.test.js` con `fail 0`.

**Contexto que necesitas:**

- Exportan de `ragnar/lib/worktree.js`: `adoptWorktree`, `releaseWorktree`, `writeOwner` y `readMeta`.
- Exportan de `ragnar/lib/panel.js`: `panelOf` y `ownerVerdict`.
- `sweep` acepta `selfPid` y `ownerGuard`.
- `bin/ragnar.mjs`:
  - `const EXIT_OK = 0; const EXIT_FAILED = 1; const EXIT_USAGE = 2;` (líneas 13-15). `lib/dispatch.js` ya usa
    `EXIT_FULL = 3` y `EXIT_ABORTED = 130`; el nuevo es `const EXIT_AJENO = 4;`.
  - Cada subcomando se declara en `COMMANDS` (≈ línea 28) como `{ values: [...], booleans: [...], positional: N }`
    y tiene un handler `async "<nombre>"({ options })` que devuelve `{ result, exit }`.
  - `main` imprime `result` con `printJson` y usa `exit`. Un `UsageError` sale con exit 2 y cualquier otro error con
    exit 1.
  - `settings()` lee `RAGNAR_HERMES_HOME`, `HERMES_STATE_DB` y `RAGNAR_STATE_DIR`.
  - `requireRagnarWorktree(worktree)` lanza `UsageError` si no hay `meta.json`.
  - Los handlers de `dispatch`, `teardown`, `sweep` y `worktree-remove` están entre las líneas 138 y 210.
- Patrón de test de CLI, de `ragnar/lib/registros.test.js:11` y `:87`:

  ```js
  const BIN = fileURLToPath(new URL("../bin/ragnar.mjs", import.meta.url));
  function runCli(args, env = {}) {
    return spawnSync(process.execPath, ["--no-warnings", BIN, ...args], { encoding: "utf8", windowsHide: true, env: { ...process.env, ...env } });
  }
  ```

**Interfaces:**

```
ragnar dueno --worktree <ruta>             → { worktree, owner, self, veredicto }                  exit 0
ragnar worktree-adopt --worktree <ruta> [--name <slug>]
                                            → resultado de adoptWorktree                            exit 0
ragnar worktree-release --worktree <ruta>   → resultado de releaseWorktree                          exit 0 si released, si no 1
dispatch | teardown | worktree-remove | worktree-release sobre un worktree ajeno
                                            → { rechazado: "ajeno", worktree, owner, self }         exit 4
sweep                                       → como hoy, más `ajenos`
Variables: RAGNAR_DUENO=off (sin guardias ni ownerGuard), RAGNAR_PROCESOS_JSON=<archivo .json con la lista de
procesos> y RAGNAR_SELF_PID=<pid> (solo para tests: reemplazan os.listAllProcesses() y process.pid).
```

**Qué hacer:**

1. Helpers en `bin/ragnar.mjs`:
   - `cliOs()` devuelve `createOs()`, pero con `listAllProcesses` leyendo el JSON de `RAGNAR_PROCESOS_JSON` cuando
     está definida;
   - `cliSelfPid()` devuelve `Number(process.env.RAGNAR_SELF_PID)` si está definida, y si no `process.pid`;
   - `ownerGuardOn()` es `process.env.RAGNAR_DUENO !== "off"`.
2. Helper `async function checkOwner(worktree, os)`:
   - sin guardia, devuelve `null`;
   - lista los procesos, calcula `self = panelOf(processes, cliSelfPid())` y el veredicto con `readMeta(worktree)?.owner`;
   - `"ajeno"` → devuelve `{ result: { rechazado: "ajeno", worktree, owner, self }, exit: EXIT_AJENO }`;
   - `"huerfano"` con `self` no nulo → `writeOwner(worktree, self)` y devuelve `null`;
   - `"propio"` → `null`.
3. Llama a `checkOwner` al principio de `dispatch`, `teardown`, `worktree-remove` y `worktree-release`, después de
   `requireRagnarWorktree` y antes de cualquier otra acción. Si devuelve algo, el handler lo retorna tal cual.
4. En `dispatch`, con `intento === 1`: si `git -C <worktree> status --porcelain` no está vacío, lanza
   `UsageError("el worktree tiene cambios sin commitear: commitea o descarta antes del intento 1 de una fase.")`.
   `.ragnar/` ya está excluido por `info/exclude`, así que no aparece.
5. Subcomandos nuevos en `COMMANDS` y en `USAGE`:
   - `dueno: { values: ["worktree"], booleans: [], positional: 0 }`;
   - `"worktree-release"` con la misma forma, y `"worktree-adopt": { values: ["worktree", "name"], booleans: [], positional: 0 }`.
   `worktree-adopt` llama a `adoptWorktree({ worktree, slug: options.name, stateDir, os: cliOs(), selfPid: cliSelfPid() })`.
   `worktree-release` llama a `releaseWorktree` con el mismo `teardown` que arma hoy `worktree-remove`.
6. `sweep` le pasa `selfPid: cliSelfPid()` y `ownerGuard: ownerGuardOn()`, y usa `cliOs()`. Las llamadas a
   `createOs()` de `dispatch`, `teardown` y `worktree-remove` pasan a `cliOs()`.
7. `README.md`: una sección por subcomando nuevo, la regla de exit 4, el rechazo del intento 1 con cambios y las tres
   variables. Usa el mismo formato que las secciones `### registros` y `### sweep`.
8. Tests en `ragnar/lib/dueno-cli.test.js`:
   - repo git temporal con `git worktree add --detach <repo>/.worktrees/w`;
   - `RAGNAR_STATE_DIR`, `RAGNAR_HERMES_HOME` y `HERMES_STATE_DB` en `os.tmpdir()`;
   - una lista de procesos en un JSON temporal con dos `claude.exe` vivos (pids 100 y 200) y un `bash.exe` (pid 300,
     ppid 100). `RAGNAR_SELF_PID=300`, así el panel propio es el 100.

**Verificación:** `node --no-warnings --test ragnar/lib/dueno-cli.test.js`. Hoy falla porque el archivo no existe; al
terminar, `fail 0`.

**Criterio de aceptación:**

- [ ] `worktree-adopt` sobre el worktree temporal → exit 0. `dueno` → `veredicto: "propio"` con `owner.pid` 100.
- [ ] Con `meta.json` reescrito a `owner.pid` 200 (vivo y ajeno): `teardown`, `worktree-remove` y
      `worktree-release` → exit 4 con `rechazado: "ajeno"`. El registro y `meta.json` quedan iguales.
- [ ] El mismo caso con `RAGNAR_DUENO=off` → `teardown` no da exit 4.
- [ ] Con `owner.pid` 999 (muerto): `dueno` da `huerfano`. Un `teardown` posterior adopta: `meta.json` queda con
      `owner.pid` 100.
- [ ] `dispatch --intento 1` con un archivo sin commitear en el worktree → exit 2 con el mensaje del paso 4, sin
      lanzar Hermes (`HERMES_BIN` apunta a un archivo que no existe y el error no lo menciona).
- [ ] `dispatch` sobre un worktree ajeno → exit 4 antes del chequeo de cambios.
- [ ] `ragnar` sin argumentos lista los tres subcomandos nuevos en el uso.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 1, 4 y 5.

**NO tocar:** `ragnar/lib/*.js` (solo se importan), `registros`, `plan-check`, `worktree-create` (salvo que su
`createOs()` pase a `cliOs()`).

**Modelo:** `sonnet`. Regla: 3 archivos que tienen que concordar con dos fases anteriores.

### Fase 5 — Relevo por tema: `sigue <tema>` y lista cuando no hay uno solo

- **Grupo:** G5
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `relevo/hooks/relevo-hook.js` — modificar
  - `relevo/hooks/relevo-hook.test.js` — modificar
  - `relevo/SKILL.md` — modificar
  - `relevo/README.md` — modificar

**Depende de:** nada (repo `claude-skills`). Comprobar: `git -C <worktree> log --oneline -1` muestra
`9398085 feat(relevo)` o un commit posterior.

**Contexto que necesitas:**

- Repo `claude-skills`, CommonJS. `relevo-hook.js` hoy (98 líneas):
  - `DIR = process.env.RELEVO_DIR || ~/.config/opencode/relevo`;
  - `FRESH_MS = 12 h`;
  - `handoffPath(cwd)` = `<carpeta>-<sha1(cwd)[:8]>.md`;
  - `resumeHandoff(cwd)` renombra a `.consumido.md` y emite `RELEVO PENDIENTE...`;
  - `countCompaction(sessionId)` usa `DIR/contador/<sid>.json` y `pruneCounters`;
  - `emit(text)` escribe
    `{ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: text } }`;
  - `main()` acepta la CLI `ruta [cwd]`, o lee stdin JSON y despacha por `input.source`
    (`clear`/`startup` → resume; `compact` → contador);
  - todo va envuelto en `try { main(); } catch {}`.
- El hook se registra para `SessionStart` y, al cerrar el plan, también para `UserPromptSubmit`. La entrada de
  `UserPromptSubmit` trae `{ hook_event_name: "UserPromptSubmit", session_id, prompt, cwd }` y la salida usa
  `hookEventName: "UserPromptSubmit"`.
- Los tests (`relevo-hook.test.js`) usan `runHook(dir, input, extraEnv)` con `RELEVO_DIR` temporal y
  `handoffPath(dir, cwd)` vía la CLI `ruta`.
- Archivos reales que hoy existen en `~/.config/opencode/relevo` y tienen que funcionar como pendientes legados:
  `red-copy-trade-d941aaa5.md`, `atenea-2c191b6d.md` y `plan-vinculo-clave-verificada-iter3-266d6988.md`. También
  hay `*.consumido.md` y `*.consumido-0901.md`: nunca son candidatos.
- Un relevo tiene el título `# Relevo — <fecha>` y una sección `## Tarea` con el objetivo.

**Interfaces:**

```
node relevo-hook.js ruta --tema "<proyecto> <tema>"  → imprime <DIR>/<slug>-<AAAAMMDD-HHMM>.md (nuevo, no existe)  exit 0
node relevo-hook.js ruta [<lo que sea sin --tema>]   → stderr "usa: ruta --tema \"<proyecto> <tema>\""              exit 2
node relevo-hook.js reclamar <archivo>               → imprime la ruta .consumido.md                                 exit 0
                                                     → stderr "ese relevo ya lo tomó otra sesión o no existe"        exit 1
stdin SessionStart source=compact  → contador, como hoy
stdin SessionStart otro source     → nada
stdin UserPromptSubmit primer prompt de la sesión que empieza con "sigue" → additionalContext (ver Qué hacer)
```

**Qué hacer:**

1. `normalize(s)`: `s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()`.
2. `ruta --tema <texto>`:
   - slug = `normalize(texto)` con espacios cambiados a `-`, recortado a 60 caracteres y sin `-` al final;
   - nombre = `<slug>-<AAAAMMDD-HHMM>.md`, con la hora local;
   - si ya existe, `<slug>-<AAAAMMDD-HHMM>-2.md`, `-3`, etc.;
   - crea `DIR` y no crea el archivo. Sin `--tema` o con un tema vacío → exit 2.
3. Saca `resumeHandoff` y `handoffPath`. En `SessionStart` solo queda `compact` → `countCompaction`.
4. Candidatos: los archivos de `DIR` que terminan en `.md` y no contienen `.consumido` (solo los del primer nivel;
   `contador/` y `primer-prompt/` no son candidatos). Texto de búsqueda de cada uno =
   `normalize(nombre sin .md)` + `" "` + `normalize(sección ## Tarea completa, hasta el siguiente "## ")`.
5. `UserPromptSubmit`:
   - solo actúa si el prompt cumple `/^\s*sigue\b/i` y es el primer prompt de esa `session_id`. Para saberlo usa la
     marca `DIR/primer-prompt/<sid saneado>.json`: si existe, no hace nada; si no, la crea. Las marcas de más de 7
     días se podan igual que los contadores. Sin `session_id`, actúa siempre;
   - enmienda del 2026-10-27 (revisión de F5, I1, con OK del usuario): un `SessionStart` con `source` `resume` o `fork`
     y con `session_id` crea esa marca. Así, en una sesión reanudada, "sigue con …" significa "continúa" y no reclama
     ningún relevo;
   - pista = el resto del prompt después de `sigue`. Palabras = `normalize(pista).split(" ")`, sin vacías y sin estas:
     `con lo de la el los las del en y a que por para un una al mi tu`;
   - si hay palabras y exactamente un candidato contiene todas como subcadena de su texto de búsqueda, lo renombra a
     `<base>.consumido.md`. Si el rename falla con `ENOENT`, sigue como "sin coincidencia". Si sale bien, emite:

     ```
     RELEVO: el usuario pidió retomar "<pista>". Antes de responder, lee completo <ruta .consumido.md>.
     Retoma desde su sección "Siguiente paso", respetando las reglas vigentes que lista.
     Dile al usuario en una línea qué relevo tomaste y dónde retomas. No repitas trabajo marcado como hecho.
     ```

   - en otro caso emite una línea de motivo y la lista de pendientes:
     - motivo: `sin pista`, `ninguno coincide con "<pista>"` o `coinciden N con "<pista>"`;
     - pendientes ordenados por mtime descendente, como mucho 15, cada uno como
       `- <nombre> · <AAAA-MM-DD HH:MM> · <primera línea no vacía de ## Tarea, 120 caracteres como mucho>`, y al final
       `y N más` si hay más;
     - después:
       `Muéstrale esta lista al usuario y pregúntale cuál retomar. No elijas tú ni leas ningún relevo hasta que responda.`
       `Cuando elija, ejecuta: node "<ruta de este hook>" reclamar "<archivo>" y lee el archivo que imprime. Nunca leas un .consumido.md.`;
     - con cero pendientes, en vez de la lista:
       `No hay relevos pendientes. Díselo al usuario y pregúntale qué quiere retomar. No leas archivos .consumido.md.`
6. `reclamar <archivo>`: acepta solo un archivo dentro de `DIR`, que termine en `.md` y no contenga `.consumido`.
   Lo renombra a `.consumido.md` e imprime la ruta nueva. Si no existe → exit 1.
7. `SKILL.md`:
   - en §2, el comando pasa a ser `ruta --tema "<proyecto> <tema corto>"`;
   - "Si ya existe un relevo pendiente en esa ruta, reemplázalo" se cambia por "Cada relevo es un archivo nuevo:
     nunca reemplaces ni borres otro";
   - en §4, el mensaje de cierre dice `/clear` y después `sigue <proyecto o tema>`;
   - "Cómo retoma la sesión nueva" se reescribe con las reglas de los pasos 3-6, más esta regla: "Si el usuario dice
     `sigue` y no llegó un aviso `RELEVO`, no busques relevos por tu cuenta: pregúntale qué retomar."
8. `README.md`: el paso 2 dice `sigue <tema>` y la instalación registra el hook en `SessionStart` y en
   `UserPromptSubmit`.
9. Tests: reemplaza los de "resume" (`after /clear ... injects`, `a second /clear ...`, `a fresh session ... picks up`,
   `a stale handoff ...`, `another project's handoff ...`) por los del criterio. Los de compactación quedan.

**Verificación:** `node --test relevo/hooks/relevo-hook.test.js`. Hoy fallan los tests nuevos, porque `ruta --tema` y
`UserPromptSubmit` no existen; al terminar, `fail 0`.

**Criterio de aceptación:**

- [ ] `ruta --tema "Sell Brain pagos"` → `sell-brain-pagos-<AAAAMMDD-HHMM>.md`. Dos llamadas en el mismo minuto dan
      nombres distintos.
- [ ] `ruta "C:\x"` sin `--tema` → exit 2.
- [ ] `SessionStart` con `source: "clear"` y un pendiente fresco: no emite nada y no renombra nada.
- [ ] `sigue sell brain`, como primer prompt y con pendientes `sell-brain-pagos-...md` y
      `aprendizaje-hermes-...md`: reclama solo el de Sell-Brain y el contexto nombra su `.consumido.md`.
- [ ] `sigue` solo: lista los dos, no renombra nada y el texto dice "No elijas tú".
- [ ] `sigue hermes` con dos pendientes que mencionan Hermes en `## Tarea`: lista con `coinciden 2`, sin renombrar.
- [ ] `sigue kainet` sin coincidencias: `ninguno coincide` más la lista.
- [ ] El mismo `session_id` manda `sigue sell brain` como segundo prompt: no pasa nada.
- [ ] Un `x.consumido.md` y un `x.consumido-0901.md` nunca salen en la lista ni se reclaman.
- [ ] Un legado `red-copy-trade-d941aaa5.md` sale en la lista y se reclama con `sigue red copy`.
- [ ] `reclamar` de un archivo ya reclamado → exit 1. `reclamar ../otro.md` → exit 1, sin tocar nada fuera de `DIR`.
- [ ] El tercer `compact` sigue pidiendo `/relevo` (tests existentes).
- [ ] Basura en stdin → exit 0 sin salida.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 3, 4 y 5.

**NO tocar:** `pausa-segura/`, `laboratorio/`, `security-hardening/` y cualquier archivo real de `~/.config/opencode/relevo`.

**Modelo:** `sonnet`. Regla: 4 archivos que tienen que concordar (hook, tests, skill, README).

### Fase 6 — Identidad del panel en el harness (CommonJS)

- **Grupo:** G6
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `hooks/panel.js` — crear
  - `hooks/panel.test.js` — crear

**Depende de:** nada (repo `claude-config`). Comprobar: `test ! -e hooks/panel.js && echo libre`.

**Contexto que necesitas:**

- Repo `claude-config` (`C:/Users/TradeStars/.claude`), hooks en CommonJS (`require`), tests con
  `node:test` + `node:assert/strict`, como `hooks/harness-mode.test.js`.
- Mismas reglas que la versión de Ragnar:
  - proceso panel = `claude.exe`, o `node.exe` cuyo `commandLine` cumple
    `/claude-code[\\/]+cli\.[cm]?js\b/i` (decisión 2, enmendada);
  - cadena de ancestros por `ppid`, cortando en un pid ausente, en un ciclo, a los 64 saltos o en un pid reutilizado.
    Pid reutilizado = el padre arrancó más de 2 ms después que el hijo, con los dos `startedAt` mayores que 0;
  - panel vivo = mismo pid, que cuenta como panel, y `startedAt` a ≤ 2 ms (si alguno es 0, basta el pid);
  - veredicto: `huerfano` (dueño ausente, inválido o muerto), `propio` (vivo y es `self`) o `ajeno` (vivo y no es
    `self`, incluido `self` nulo).
- Script de PowerShell para listar procesos (es el mismo que usa Ragnar en `ragnar/lib/os.js`):

  ```powershell
  Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{
    pid = $_.ProcessId; ppid = $_.ParentProcessId; name = $_.Name; commandLine = $_.CommandLine
    startedAt = if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { 0 } } } |
    ConvertTo-Json -Compress
  ```

**Interfaces:**

```js
module.exports = { listProcesses, selfPid, isPanelProcess, ancestorsOf, panelOf, panelAlive, ownerVerdict };
listProcesses()   // Array<{pid,ppid,name,commandLine,startedAt}> | null (null = no se pudo listar)
selfPid()         // Number(process.env.CLAUDE_PANEL_SELF_PID) si está definida, si no process.pid
```

**Qué hacer:**

1. `listProcesses()`:
   - si `CLAUDE_PROCESOS_JSON` está definida, devuelve el `JSON.parse` de ese archivo;
   - si no, `spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", SCRIPT], { encoding: "utf8", timeout: 20000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 })`
     y parsea la salida. Un objeto suelto se envuelve en un array;
   - ante cualquier error, `null`.
2. `isPanelProcess`, `ancestorsOf`, `panelOf`, `panelAlive` y `ownerVerdict` con las reglas de **Contexto** y las
   mismas firmas que la versión ESM: `panelOf(processes, selfPid)`, `panelAlive(owner, processes)` y
   `ownerVerdict({ owner, self, processes })`.
3. Tests con listas escritas a mano, más uno con `CLAUDE_PROCESOS_JSON` apuntando a un JSON temporal.

**Verificación:** `node --test hooks/panel.test.js`. Hoy falla porque no existe; al terminar, `fail 0`.

**Criterio de aceptación:**

- [ ] Los mismos casos que la Fase 1 del plan para `panelOf`, `panelAlive` y `ownerVerdict`: cadena real, sin panel,
      `node.exe` de Claude Code, pid reutilizado, ciclo, `startedAt` 0.
- [ ] `listProcesses()` con `CLAUDE_PROCESOS_JSON` devuelve la lista del archivo sin llamar a PowerShell.
- [ ] `selfPid()` respeta `CLAUDE_PANEL_SELF_PID`.
- [ ] Ningún test llama a PowerShell de verdad.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 3 y 4.

**NO tocar:** los demás archivos de `hooks/`, `settings.json`.

**Modelo:** `sonnet`. Regla: el código no está pegado entero; la regla de pids reutilizados pide criterio.

### Fase 7 — `worktrees.js`: dueño, reclamar e informe de limpieza

- **Grupo:** G7
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `scripts/worktrees.js` — crear
  - `scripts/worktrees.test.js` — crear

**Depende de:** Fase 6. Comprobar: `node --test hooks/panel.test.js` con `fail 0`.

**Contexto que necesitas:**

- `hooks/panel.js` exporta `listProcesses()` (que lee `CLAUDE_PROCESOS_JSON` en los tests), `selfPid()`, `panelOf`,
  `ownerVerdict` y `ancestorsOf`. Desde `scripts/` se importa con
  `require(path.join(__dirname, "..", "hooks", "panel.js"))`.
- Dónde se guarda el dueño de un worktree:
  - worktree de Ragnar: tiene `<wt>/.ragnar/meta.json` con `owner: { pid, startedAt } | null`. Lo escribe Ragnar y
    este script no lo modifica;
  - cualquier otro: `<git-dir>/claude-owner.json` con `{ pid, startedAt, reclamadoEn }`, donde git-dir es
    `git -C <wt> rev-parse --absolute-git-dir` (cae en `<repo>/.git/worktrees/<nombre>/`, fuera del árbol de trabajo,
    y git lo borra con el worktree).
- `git -C <repo> worktree list --porcelain` da bloques separados por una línea vacía, con
  `worktree <ruta>`, `HEAD <sha>`, `detached` o `branch <ref>`, y opcionalmente `locked [razón]` y
  `prunable [razón]`. El primer bloque es el checkout principal: nunca se toca.
- Repos de ejemplo con worktrees en carpetas de grupo: `Red Kainet/.worktrees/vcv-f1/KAINET` (carpeta de grupo
  `vcv-f1`).

**Interfaces:**

```
node scripts/worktrees.js dueno --worktree <ruta>      → { worktree, owner, self, veredicto, fuente: "ragnar"|"claude"|null }  exit 0
node scripts/worktrees.js reclamar --worktree <ruta>   → { worktree, owner }                                                     exit 0
     ajeno → { rechazado: "ajeno", worktree, owner, self } exit 4 · worktree de Ragnar → exit 2 "usa ragnar dueno / worktree-adopt"
     sin panel propio → exit 1 "no se encontró el panel de Claude"
node scripts/worktrees.js limpiar [--repo <ruta>]... [--horas-inactivo 24] [--informe <archivo>]   (esta fase: solo informe)
     → informe JSON en stdout y en el archivo de informe                                                                 exit 0
     sin repos → exit 2 · lock tomado → { omitido: "otra limpieza en curso" } exit 0
Variables: WORKTREES_STATE_DIR (por defecto ~/.config/opencode/state), WORKTREES_REPOS_FILE (por defecto ~/.config/opencode/worktrees-repos.json,
un array JSON de rutas), WORKTREES_AHORA_MS (reloj para tests), CLAUDE_PROCESOS_JSON y CLAUDE_PANEL_SELF_PID (de panel.js).
Informe: { fecha, aplicado: false, borrables: [{ ruta, repo, ragnar, inactivoHoras }],
           conservados: [{ ruta, repo, razon, inactivoHoras }], errores: [{ ruta, error }] }
```

**Qué hacer:**

1. Parseo de argumentos a mano (`--flag valor`, `--repo` repetible). Subcomando desconocido → exit 2 con el uso.
2. `dueno` y `reclamar`, con las reglas de **Contexto**. `reclamar` escribe `claude-owner.json` de forma atómica
   (archivo temporal + rename).
3. `limpiar`:
   - toma el lock `<state>/worktrees-limpieza.lock` con `fs.mkdirSync`, sin `recursive`. Si existe y tiene más de 2 h,
     lo borra y lo vuelve a tomar; si no, sale con `omitido`. Lo suelta en un `finally`;
   - repos: los `--repo`, o si no hay, los de `WORKTREES_REPOS_FILE`;
   - lista los procesos una sola vez y calcula `self`;
   - por repo, recorre `worktree list --porcelain` desde el segundo bloque.
4. Clasificación, en este orden (gana la primera; todas menos la última son `conservados` con esa `razon`):
   1. `carpeta-borrada` — el bloque trae `prunable` o la carpeta no existe;
   2. `bloqueado` — trae `locked`;
   3. `dueno-vivo` — el veredicto de su dueño (Ragnar primero, después `claude-owner.json`) es `propio` o `ajeno`;
   4. `proceso-vivo` — algún proceso que no esté en la cadena de ancestros de `selfPid()` tiene un `commandLine` que
      contiene la ruta del worktree. Se compara en minúsculas, con `\` y `/` unificados;
   5. `cambios` — `git -C <wt> status --porcelain` no está vacío;
   6. `sin-rama-principal` — no existe `refs/heads/main` ni `refs/heads/master` en el repo;
   7. `sin-mergear` — `git -C <repo> merge-base --is-ancestor <HEAD> <rama principal>` no da 0;
   8. `reciente` — `inactivoHoras` menor que `--horas-inactivo` (por defecto 24);
   9. si no aplica ninguna, va a `borrables`, con `ragnar: true` si existe `.ragnar/meta.json`.
5. `inactivoHoras` = (ahora − el mtime más alto entre `<git-dir>/index`, `<git-dir>/HEAD` y `<git-dir>/logs/HEAD`) en
   horas, con 1 decimal. Si no existe ninguno de los tres, usa el mtime de la carpeta del worktree.
6. Escribe el informe en `--informe` (por defecto `<state>/worktrees-limpieza.json`) de forma atómica, y lo imprime.
   Un error por worktree va a `errores` y no corta el resto.
7. Tests con repos git temporales:
   - `git init`, un commit y `git worktree add --detach <repo>/.worktrees/<n>`;
   - el reloj con `WORKTREES_AHORA_MS`;
   - la inactividad con `fs.utimesSync` sobre los archivos del git-dir.

**Verificación:** `node --test scripts/worktrees.test.js`. Hoy falla porque no existe; al terminar, `fail 0`.

**Criterio de aceptación:**

- [ ] Un worktree mergeado, limpio, sin dueño e inactivo hace 30 h sale en `borrables`. El mismo con 2 h de
      inactividad sale `reciente`.
- [ ] Un commit nuevo en el worktree → `sin-mergear`. Un archivo sin trackear → `cambios`.
- [ ] Un `claude-owner.json` de un panel vivo ajeno → `dueno-vivo`. De un panel muerto → no frena.
- [ ] Un proceso cuyo `commandLine` menciona la ruta con barras invertidas → `proceso-vivo`.
- [ ] `locked` → `bloqueado`. Una carpeta borrada a mano → `carpeta-borrada`, y el script no corre `git worktree prune`.
- [ ] El checkout principal nunca aparece en el informe.
- [ ] `limpiar` no borra nada en esta fase: las carpetas siguen ahí después de correrlo.
- [ ] Con el lock tomado hace 10 min → `omitido`. Con el lock de hace 3 h → corre.
- [ ] `reclamar` sobre un worktree ajeno → exit 4, sin escribir. Sobre un worktree de Ragnar → exit 2.
- [ ] Un repo inexistente en la lista va a `errores` y el resto se procesa.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 1, 4 y 5.

**NO tocar:** `hooks/panel.js` (solo se importa), `settings.json`, cualquier repo real.

**Modelo:** `sonnet`. Regla: git, procesos y archivos que tienen que concordar; pide criterio.

### Fase 8 — `worktrees.js limpiar --aplicar` y borrado inmediato de un worktree

- **Grupo:** G8
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `scripts/worktrees.js` — modificar
  - `scripts/worktrees.test.js` — modificar

**Depende de:** Fase 7. Comprobar: `node --test scripts/worktrees.test.js` con `fail 0`.

**Contexto que necesitas:**

- `scripts/worktrees.js limpiar` ya clasifica cada worktree. Las razones, en orden, son `carpeta-borrada`,
  `bloqueado`, `dueno-vivo`, `proceso-vivo`, `cambios`, `sin-rama-principal`, `sin-mergear`, `reciente` y
  `borrables`. Escribe el informe
  `{ fecha, aplicado, borrables, conservados, errores }` bajo un lock.
- Ragnar borra sus worktrees con
  `node C:/Users/TradeStars/AppData/Local/hermes/ragnar/bin/ragnar.mjs worktree-remove --worktree <ruta> --main <rama>`.
  Imprime un JSON con `removed: true|false` y `reason`. Exit 0 si borró, 1 si no y 4 si el worktree es ajeno.
- `git worktree remove <ruta>` sin `--force` rechaza un worktree con cambios. Los archivos ignorados
  (`node_modules`) se borran con él.
- `fs.statfsSync(ruta)` mide todo el volumen: otro proceso que escribe en el disco se come lo liberado. Por eso
  `liberadoBytes` suma el tamaño de cada carpeta, medido antes de borrarla (judgment-day del plan
  worktrees-un-solo-tipo, A3).

**Interfaces:**

```
limpiar --aplicar                     → borra cada `borrable`; informe con aplicado: true, `borrados` en vez de `borrables`,
                                        y liberadoBytes (suma de los tamaños de las carpetas borradas, medidos con lstat antes de borrar)
limpiar --worktree <ruta> [--into <ruta de worktree | nombre de rama>] [--aplicar]
                                      → solo ese worktree: el destino del ancestro es --into (si es carpeta, su HEAD), o la
                                        rama principal; NO aplica `reciente`, y `dueno-vivo` solo frena si es `ajeno`
Variable: RAGNAR_BIN (por defecto la ruta de ragnar.mjs de Contexto), para que los tests usen un ragnar falso.
```

**Qué hacer:**

1. Con `--aplicar`, para cada `borrable`:
   - si es de Ragnar, `spawnSync(process.execPath, [RAGNAR_BIN, "worktree-remove", "--worktree", ruta, "--main", rama])`;
   - si no, `git -C <repo> worktree remove <ruta>`;
   - un fallo (exit ≠ 0, o `removed !== true` en el JSON de Ragnar) va a `errores` con el `reason` o el stderr, y el
     worktree no cuenta como borrado.
2. Después de cada borrado, si la carpeta padre no se llama `.worktrees` pero la abuela sí (es una carpeta de grupo)
   y quedó vacía, `fs.rmdirSync(padre)` sin `recursive`. Ignora `ENOTEMPTY`.
3. `liberadoBytes` = la suma de los tamaños de las carpetas borradas: cada una se recorre con `lstat`, sin entrar a
   symlinks ni junctions, justo antes de borrarla, y cuenta solo si el borrado salió bien. Si no hubo borrados, `0`.
   Ese mismo recorrido junta los enlaces que git no trackea (no los de modo `120000`), y se quitan (el enlace, nunca
   su destino) ANTES de borrar: `git worktree remove` en Windows entra a una junction ignorada y vacía su destino. Si
   un enlace no se puede quitar o una carpeta no se puede recorrer, el worktree no se borra y va a `errores`. Si el
   borrado falla después, los enlaces se rehacen y el worktree queda como estaba (judgment-day del plan
   worktrees-un-solo-tipo, A4).
4. `--worktree <ruta>`:
   - se clasifica con las mismas razones, sin `reciente`;
   - `dueno-vivo` solo con veredicto `ajeno`;
   - `--into` puede ser una carpeta (se toma `git -C <carpeta> rev-parse HEAD`) o una rama. Sin `--into`, la rama
     principal;
   - un worktree de Ragnar con `--into` de carpeta se borra con `git worktree remove` solo después de
     `RAGNAR_BIN worktree-release --worktree <ruta>`, porque `ragnar worktree-remove` solo acepta ramas;
   - informe con una sola entrada; exit 0 si borró o si era informe, 1 si se conservó o falló con `--aplicar`.
5. Tests:
   - un `RAGNAR_BIN` falso (un `.js` temporal que anota sus argumentos en un archivo y responde
     `{"removed":true}` o `{"released":true}`);
   - un repo con una carpeta de grupo `.worktrees/g/repo2`;
   - un borrado real con `--aplicar`.

**Verificación:** `node --test --test-name-pattern="aplicar|--worktree|grupo" scripts/worktrees.test.js`. Hoy da
`tests 0`; al terminar, al menos 6 tests y `fail 0`. Además el archivo completo con `fail 0`.

**Criterio de aceptación:**

- [ ] `--aplicar` borra el `borrable` y deja intactos los `conservados` (los de cambios, sin mergear, recientes y con
      dueño vivo siguen existiendo).
- [ ] Un worktree de Ragnar se borra llamando a `RAGNAR_BIN worktree-remove`, nunca con `git worktree remove` directo.
- [ ] La carpeta de grupo vacía se borra; con otro worktree adentro, queda.
- [ ] `--worktree X --into <carpeta int>` borra X recién mergeado en `int` aunque tenga 1 minuto de inactividad, y lo
      rechaza (`sin-mergear`) si no está mergeado.
- [ ] `--worktree X` con dueño `propio` lo borra; con dueño `ajeno`, no.
- [ ] Sin `--aplicar` no borra nada en ningún modo.
- [ ] Nunca se ejecuta `--force` ni `prune` (un test revisa los argumentos anotados por el ragnar falso y el código no
      contiene `--force`).
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 1, 4 y 5.

**NO tocar:** `hooks/`, `settings.json`, cualquier repo real.

**Modelo:** `sonnet`. Regla: borra datos de verdad; pide criterio en cada guardia.

### Fase 9 — Hook `SessionStart` que lanza la limpieza y avisa lo pendiente

- **Grupo:** G8
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `hooks/worktrees-hook.js` — crear
  - `hooks/worktrees-hook.test.js` — crear

**Depende de:** Fase 7 (forma del informe). Comprobar: `node --test scripts/worktrees.test.js` con `fail 0`.

**Contexto que necesitas:**

- Informe que deja `scripts/worktrees.js limpiar` en `<state>/worktrees-limpieza.json`:
  `{ fecha (ISO), aplicado, borrables | borrados, conservados: [{ ruta, repo, razon, inactivoHoras }], errores, liberadoBytes? }`.
- Un hook de `SessionStart` recibe en stdin `{ session_id, source: "startup"|"clear"|"compact"|"resume", cwd }` y
  responde `{ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } }`. Nunca puede romper la
  sesión: todo `main()` va en `try { ... } catch {}` y sale con 0.
- Patrón de tests con un home desechable, de `hooks/harness-mode.test.js`:
  `env: { ...process.env, USERPROFILE: home, HOME: home }` y `os.homedir()` en el código.

**Interfaces:**

```
Lee  ~/.config/opencode/worktrees-limpieza (modo: "auto" → --aplicar; cualquier otra cosa o ausente → informe)
Lee  ~/.config/opencode/state/worktrees-limpieza.json (informe) y ~/.config/opencode/state/worktrees-anunciado (fecha del último informe anunciado)
Lanza, desacoplado: node <WORKTREES_BIN | ~/.config/opencode/scripts/worktrees.js> limpiar [--aplicar]
```

**Qué hacer:**

1. Solo actúa con `source` `startup` o `clear`.
2. Si el informe no existe o su mtime tiene más de 6 h, lanza
   `spawn(process.execPath, [bin, "limpiar", ...(auto ? ["--aplicar"] : [])], { detached: true, stdio: "ignore", windowsHide: true }).unref()`.
   No espera.
3. Si el informe existe y su `fecha` no es la guardada en `worktrees-anunciado`, arma las líneas que apliquen:
   - `aplicado` y `borrados.length > 0`:
     `Limpieza de worktrees: se borraron N y se liberaron X GB.` (X con 1 decimal);
   - sin `aplicado` y `borrables.length > 0`:
     `Hay N worktrees terminados que se pueden borrar. La limpieza está en modo informe: muéstrale al usuario <ruta del informe> y, con su OK, escribe auto en ~/.config/opencode/worktrees-limpieza.`;
   - `conservados` con `razon: "sin-mergear"` y `inactivoHoras >= 168`:
     `Hay N worktrees sin mergear inactivos hace más de 7 días (<hasta 5 rutas>). Pregúntale al usuario qué hacer con ellos; nunca los borres sin su OK.`;
   - `errores.length > 0`: `La última limpieza tuvo N errores: ver <ruta del informe>.`
4. Si hay líneas, las emite juntas y escribe la `fecha` en `worktrees-anunciado`. Si no hay, no emite nada.
5. Tests con un home temporal y `WORKTREES_BIN` apuntando a un `.js` falso que crea un archivo marcador.

**Verificación:** `node --test hooks/worktrees-hook.test.js`. Hoy falla porque no existe; al terminar, `fail 0`.

**Criterio de aceptación:**

- [ ] Sin informe, `startup` lanza el limpiador: el marcador aparece en menos de 5 s, sin `--aplicar`.
- [ ] Con `auto` en el archivo de modo, lo lanza con `--aplicar`.
- [ ] Con un informe de hace 1 h, no lo lanza.
- [ ] `compact` y `resume` no hacen nada.
- [ ] El mismo informe se anuncia una sola vez: el segundo `startup` no emite.
- [ ] Un informe con 2 sin mergear de 200 h y 1 de 10 h → la línea dice 2.
- [ ] Un informe ilegible o basura en stdin → exit 0 sin salida.
- [ ] El hook termina en menos de 1 s aunque el limpiador falso duerma 10 s (no lo espera).
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 3 y 4.

**NO tocar:** `scripts/worktrees.js`, `settings.json` (lo registra Opus al cerrar), los otros hooks.

**Modelo:** `sonnet`. Regla: proceso desacoplado y reglas de anuncio que tienen que concordar con el informe.

### Fase 10 — Flujo nuevo en los comandos del harness

- **Grupo:** G9
- **Tipo:** docs
- **Ejecutor:** ragnar
- **Archivos:**
  - `commands/ragnar-fase.md` — modificar
  - `commands/plan-fases.md` — modificar
  - `docs/planning-and-execution.md` — modificar

**Depende de:** Fases 4, 8, 9 y 11 commiteadas en sus repos. Comprobar:
`node C:/Users/TradeStars/AppData/Local/hermes/.worktrees/sesiones/ragnar/bin/ragnar.mjs 2>&1 | grep -c "worktree-adopt\|worktree-release\|dueno"`
da 3 o más, y existe `scripts/worktrees.js`.

**Contexto que necesitas:**

- En los tres archivos, `$R` es `node C:/Users/TradeStars/AppData/Local/hermes/ragnar/bin/ragnar.mjs`. El limpiador
  es `node C:/Users/TradeStars/.claude/scripts/worktrees.js`.
- Herramientas nuevas que estos textos tienen que usar:
  - `$R dueno --worktree <w>` → `veredicto` (`propio`, `huerfano` o `ajeno`);
  - `$R worktree-adopt --worktree <w>` registra un worktree existente, sin reinstalar;
  - `$R worktree-release --worktree <w>` lo suelta sin borrarlo;
  - `dispatch`, `teardown`, `worktree-remove` y `worktree-release` salen con exit 4 sobre un worktree ajeno y adoptan
    uno huérfano;
  - `dispatch --intento 1` exige el worktree sin cambios;
  - `sweep` devuelve `ajenos`, que no lo ensucian;
  - `worktrees.js reclamar --worktree <w>` y `worktrees.js dueno --worktree <w>` sirven para worktrees que no son de
    Ragnar;
  - `worktrees.js limpiar --worktree <w> [--into <w2|rama>] --aplicar` borra uno ya;
  - el hook `SessionStart` limpia el resto cada 6 h.
- Secciones actuales de `commands/ragnar-fase.md` que cambian:
  - §1 Preconditions ("all three");
  - §2 Integration worktree: `git worktree add --detach .worktrees/<slug>-int main` y un `worktree-create` por fase
    con `--name <slug>-f<N> --base <sha of -int>`;
  - §3 Dispatch: "each in its own worktree";
  - §4: los mutantes no se mencionan;
  - §5 Passed: commit en el worktree de la fase y `git -C <int> merge --no-edit <sha>`;
  - §11 Close: paso 5 `worktree-remove` de cada worktree de fase y de `-int`;
  - §12 Task briefs: `worktree-create` por tarea y merge al worktree del plan.
- `commands/plan-fases.md`:
  - Step 2: `File: docs/plan-<slug>.md`;
  - Step 3, filtro 5, y Step 4 usan `docs/plan-<slug>.md`.
- `docs/planning-and-execution.md`:
  - paso 3: "Writes `docs/plan-<slug>.md`";
  - modo `hermes`: "each phase in its own worktree".

**Qué hacer:**

1. `ragnar-fase.md`:
   - **§1 Preconditions (four):** las tres de hoy, más esta: si el worktree de desarrollo ya existe, `$R dueno` no da
     `ajeno`. `ajeno` = otra sesión ejecuta este plan: parar y decírselo al usuario. Un `sweep` con `ajenos` no vacío
     sigue contando como limpio.
   - **§2 Development worktree:** reemplaza "Integration worktree". Un solo worktree por plan:
     - the worktree comes from the plan, never from Opus's judgment: `plan-check` returns `worktrees`, one entry per
       repo, `{ repo, worktree, mode, base }`, read from the plan's `## Worktrees` section;
     - `mode: "existe"`: the folder must exist, `git status --porcelain` must be empty and `$R dueno` must not be
       `ajeno`; then `$R worktree-adopt --worktree <worktree> --name <basename>`. If any check fails, stop and tell
       the user; never pick another worktree;
     - `mode: "nuevo"`: the folder must not exist; `$R worktree-create --repo <repo> --name <basename> --base <base>`,
       once per plan (it installs dependencies once);
     - el plan se copia del scratchpad a una ruta del worktree que `git check-ignore` no ignore, y se commitea
       `docs(plan): <slug>`;
     - no hay worktrees por fase ni `-int`.
   - **§3:** todas las fases se despachan con `--worktree <desarrollo>`, una después de otra. Mientras Ragnar trabaja,
     Opus no edita ese worktree ni deja procesos suyos ahí.
   - **§4:** paso nuevo: "Mutation checks run on a disposable copy: copy the package (with `node_modules`) to
     `<scratchpad>/mut-f<N>/` and mutate there, never in the worktree."
   - **§5 Passed:** commit en el worktree de desarrollo, solo con los archivos de la fase. Sin merge.
   - **§6/§7:** un intento descartado (tercer fallo sin sí del usuario, o `cerrada-por-usuario`) se guarda con
     `git -C <w> stash push --include-untracked -m "ragnar-fase-<N>-descartado"` antes de la fase siguiente, porque
     `dispatch --intento 1` exige el worktree limpio.
   - **§4, re-despacho del mismo intento (revisión de F4, I-2):** cuando `dispatch` devuelve `limite-proveedor` o
     `abortado` en el intento 1 y el worktree quedó sucio, Hermes pudo haber escrito archivos. Antes de re-despachar
     con el mismo `--intento`, guardarlos con `git -C <w> stash push --include-untracked -m "ragnar-fase-<N>-reintento"`.
     Nunca commitear ese código parcial para pasar el chequeo de limpieza.
   - **§11 Close:**
     - review final sobre `git diff main...HEAD` del worktree de desarrollo;
     - fast-forward de `main` al HEAD del worktree, con el OK del usuario;
     - push según las reglas del repo;
     - `$R worktree-remove --worktree <desarrollo>` (si el worktree era adoptado y no es de Ragnar,
       `worktrees.js limpiar --worktree <w> --aplicar`). Si se rechaza, reportar el `reason`.
   - **§12:** el brief de la tarea se despacha en el worktree del plan, después de `$R worktree-adopt`, sin crear un
     worktree por tarea ni hacer merge.
   - **Soltar el slot (pedido del usuario, 2026-10-28):** el slot de puertos va atado al worktree registrado, no al
     despacho, y un worktree que espera el OK de `main` lo retiene por horas o días (el 2026-10-28 los 10 slots
     estaban tomados con 2 Ragnar trabajando). Regla nueva, en §5 y en §12: en cuanto ese worktree no tiene más
     despachos pendientes (pasó la última fase, o pasó la tarea del brief), `$R worktree-release --worktree <w>`. La
     carpeta se queda; si después hace falta otro despacho ahí (una ronda de arreglo, la ola de Minors),
     `$R worktree-adopt --worktree <w>` antes de despachar. Como `worktree-release` borra `.ragnar/meta.json`, en §11
     el worktree soltado se borra con `worktrees.js limpiar --worktree <w> --aplicar`, no con `$R worktree-remove`.
     `released: false` (teardown sucio) se reporta como cualquier residual: no se mata nada a mano.
   - **Rules:** "Exit 4 means another session owns that worktree: never retry, never `RAGNAR_DUENO=off` on your own
     — tell the user."
2. `plan-fases.md`:
   - Step 2, cabecera del plan: una sección obligatoria `## Worktrees`, con una línea por repo que toca el plan, en
     el formato exacto que valida `plan-check`:
     ``- `<repo absoluto>` → `<repo absoluto>/.worktrees/<nombre>` (nuevo, base `main`)`` o
     ``- `<repo absoluto>` → `<ruta absoluta de un worktree que ya existe>` (existe)``.
     Usa `existe` cuando la sesión ya trabaja en un worktree limpio de ese repo; si no, usa `nuevo`. El usuario
     aprueba esa decisión junto con el plan;
   - Step 2: el plan se escribe en el scratchpad de la sesión, `<scratchpad>/plan-<slug>.md`, nunca en el checkout
     principal de un repo. `/ragnar-fase` lo copia al worktree de desarrollo y lo commitea. Antes de escribir: si
     `<repo>/.worktrees/<slug>` existe y su dueño (`$R dueno`, o `worktrees.js dueno` si no es de Ragnar) da `ajeno`,
     parar y decírselo al usuario;
   - Step 3, filtro 5, y Step 4: la ruta nueva.
3. `planning-and-execution.md`:
   - paso 3: la ruta nueva;
   - modo `hermes`: "all phases in the plan's single development worktree";
   - modo `clasico`: el worktree de desarrollo también sale de la sección `## Worktrees` del plan (`nuevo` →
     `git worktree add --detach <ruta> <base>` e instalar una vez; `existe` → comprobar que esté limpio y que su dueño no
     sea `ajeno`), `worktrees.js reclamar --worktree <w>` al empezar y
     `worktrees.js limpiar --worktree <w> --aplicar` al cerrarlo (después del merge a main);
   - una línea sobre el hook de limpieza y el modo `informe`/`auto`.
4. Todo el texto nuevo va en inglés, como el resto de los tres archivos.

**Verificación:**

```bash
rg -q "worktree-adopt" commands/ragnar-fase.md && rg -q "mut-f<N>" commands/ragnar-fase.md \
  && ! rg -q -- "--name <slug>-f<N>" commands/ragnar-fase.md && ! rg -q "merge --no-edit" commands/ragnar-fase.md \
  && rg -q "scratchpad" commands/plan-fases.md && rg -q "worktrees.js reclamar" docs/planning-and-execution.md \
  && rg -q "## Worktrees" commands/plan-fases.md && rg -q "existe" commands/ragnar-fase.md \
  && rg -q "worktree-release --worktree" commands/ragnar-fase.md \
  && echo OK
```

Hoy no imprime `OK`; al terminar, sí.

**Criterio de aceptación:**

- [ ] Ninguno de los tres archivos manda a crear un worktree por fase o por tarea, ni a mergear una fase.
- [ ] El worktree de desarrollo sale siempre de `## Worktrees` del plan; ningún texto le deja a Opus elegir otro, y
      un `existe` sucio o `ajeno` para la ejecución.
- [ ] `ragnar-fase.md` dice qué hacer con exit 4, con `ajenos` en el sweep y con un intento descartado.
- [ ] El cierre borra el worktree de desarrollo y dice qué hacer si se rechaza.
- [ ] `ragnar-fase.md` suelta el slot (`worktree-release`) en cuanto el worktree no tiene despachos pendientes, y
      dice cómo volver a despachar ahí (`worktree-adopt`) y cómo se borra después.
- [ ] `plan-fases.md` ya no escribe en `docs/` del checkout principal y consulta el dueño antes de escribir.
- [ ] El modo `clasico` también reclama y borra su worktree.
- [ ] Ninguna sección cambiada contradice a otra del mismo archivo; las referencias a "§2 Integration worktree" y a
      `-int` se actualizaron en todo el archivo.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 1 (texto que se desfasa entre secciones) y 3.

**NO tocar:** `commands/ragnar-semanal.md`, la §9 de `ragnar-fase.md` (registro en Engram), `settings.json` y los
hooks.

**Modelo:** `sonnet`. Regla: tres documentos que tienen que concordar entre sí y con la CLI.

### Fase 11 — `plan-check` valida la sección `## Worktrees`

- **Grupo:** G1
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/plancheck.js` — modificar
  - `ragnar/lib/plancheck.test.js` — modificar
  - `ragnar/test/e2e.test.js` — modificar
  - `ragnar/README.md` — modificar

**Depende de:** nada. Comprobar: `rg -c "Worktrees" ragnar/lib/plancheck.js` no imprime nada (sale con 1).

**Contexto que necesitas:**

- Cada plan lleva ahora una sección `## Worktrees` que dice en qué worktree se trabaja en cada repo. Opus la sigue tal
  cual al ejecutar el plan, así que tiene que estar bien escrita antes de aprobarlo. Ejemplo válido:

  ```
  ## Worktrees

  - `C:/Users/TradeStars/AppData/Local/hermes` → `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/sesiones` (nuevo, base `main`)
  - `C:/Users/TradeStars/.claude` → `C:/Users/TradeStars/.claude/.worktrees/plan-x` (existe)
  ```

- `ragnar/lib/plancheck.js` (223 líneas, ESM, sin dependencias) exporta `checkPlan(markdown)` y devuelve
  `{ errors, groups }`. Partes que se reutilizan:
  - `stripFences(lines)` (línea 11) vacía las líneas dentro de bloques de código, así un ejemplo dentro de ``` no cuenta;
  - `parseCoverage(lines)` (líneas 120-138) es el modelo a clonar: busca el encabezado exacto con
    `lines.findIndex((l) => l.trim() === COVERAGE_HEADING)`, recorre hasta el siguiente `#` y devuelve `null` si
    falta la sección;
  - `normalizePath(p)` (línea 63) pasa `\` a `/`, quita `./` del principio y la `/` final, y pasa a minúsculas;
  - al final de `checkPlan` (≈ línea 210) se valida la cobertura y se hace `return { errors, groups };`.
- `ragnar/lib/plancheck.test.js` (53 tests) arma los planes con `plan(phases, coverageRows)` (≈ línea 18):

  ```js
  function plan(phases, coverageRows = ["| Pedido A | 1 |"]) {
    const cov = coverageRows === null ? "" : ["## Cobertura del pedido", "", "| Pedido del usuario | Fase(s) |", "|---|---|", ...coverageRows, ""].join("\n");
    return ["# Plan", "", "## Grupo G1 — Uno", "", ...phases, cov].join("\n");
  }
  ```

  Casi todos afirman `assert.deepEqual(checkPlan(md).errors, [])`. El test de la línea 100 afirma
  `assert.deepEqual(checkPlan(""), { errors: ["Falta la sección Cobertura del pedido"], groups: [] });`.
- `ragnar/test/e2e.test.js:23` define el plan `PLAN_OK` como template literal (con backticks escapados `` \` ``) y lo
  usa con `ragnar plan-check`, esperando `errors: []` (línea 376). `PLAN_CLASH` (línea 44) se deriva de `PLAN_OK` con
  `.replace(...)`.
- `ragnar/README.md` ≈ línea 190 tiene la sección `### \`plan-check\`` con el JSON de ejemplo
  `{ "errors": [], "groups": [{ "id": "G1", "phases": [1, 2, 3] }] }`.

**Interfaces:**

```js
checkPlan(markdown) → { errors: string[], groups: [{ id, phases }], worktrees: [{ repo, worktree, mode: "nuevo" | "existe", base: string | null }] }
```

**Qué hacer:**

1. `const WORKTREES_HEADING = "## Worktrees";` y la función `parseWorktrees(lines)`, clonada de `parseCoverage`:
   - devuelve `null` si no está el encabezado;
   - recorre hasta el siguiente encabezado `#`, salta las líneas vacías y toma como entrada toda línea que empieza
     con `-` o `*`;
   - devuelve `{ entries, invalid }`, donde `invalid` son las líneas de viñeta que no cumplen el formato.
2. Formato de una entrada:
   `/^\s*[-*]\s+`([^`]+)`\s*(?:→|->)\s*`([^`]+)`\s*\((?:nuevo,\s*base\s+`([^`]+)`|(existe))\)\s*$/`.
   El grupo 1 es el repo, el 2 el worktree y el 3 la base (con `nuevo`); el 4 marca `existe`.
3. En `checkPlan`, después de la cobertura, valida en este orden y con estos textos exactos:
   - `Falta la sección Worktrees` si `parseWorktrees` da `null`;
   - `Worktrees: línea inválida: <línea sin espacios a los costados>` por cada inválida;
   - `Worktrees: la sección no tiene entradas` si no hay ni entradas ni inválidas;
   - por entrada, `Worktrees: la ruta no es absoluta: <ruta>` si el repo o el worktree no cumplen
     `/^(?:[A-Za-z]:[\/]|\/)/`;
   - `Worktrees: <worktree> no está dentro de <repo>/.worktrees/` si
     `!normalizePath(worktree).startsWith(normalizePath(repo) + "/.worktrees/")`;
   - `Worktrees: el repo <repo> aparece dos veces` si dos entradas tienen el mismo `normalizePath(repo)`;
   - `Worktrees: el worktree <worktree> aparece dos veces` si se repite el `normalizePath(worktree)`.
4. Devuelve `worktrees` con las entradas válidas, en el orden del plan y con las rutas tal como están escritas.
   `base` es `null` con `existe`. Con la sección ausente, `worktrees: []`.
5. Tests:
   - `plan()` gana un tercer parámetro `worktreeLines` con default
     ``["- `C:/r` → `C:/r/.worktrees/w` (nuevo, base `main`)"]``. Con `null` omite la sección; si no, agrega
     `## Worktrees`, una línea vacía y esas líneas antes de la cobertura;
   - el test de la línea 100 pasa a esperar
     `{ errors: ["Falta la sección Cobertura del pedido", "Falta la sección Worktrees"], groups: [], worktrees: [] }`;
   - ningún otro test existente cambia su aserción;
   - tests nuevos: los del criterio.
6. `e2e.test.js`: agrega a `PLAN_OK`, antes de `## Cobertura del pedido`, la sección
   `## Worktrees` con la línea ``- \`C:/r\` → \`C:/r/.worktrees/w\` (nuevo, base \`main\`)``, más una línea vacía.
   No toques nada más del archivo.
7. `README.md`: en `### \`plan-check\``, suma "y la sección Worktrees" a la frase de qué valida, una línea con el
   formato de una entrada y `worktrees` en el JSON de ejemplo.

**Verificación:** `node --no-warnings --test ragnar/lib/plancheck.test.js`. Hoy fallan los tests nuevos; al terminar,
`fail 0`. Como cambia `PLAN_OK`, además corre una vez
`node --no-warnings --test --test-name-pattern="dry run" ragnar/test/e2e.test.js` con `fail 0`.

**Criterio de aceptación:**

- [ ] Un plan con una entrada `nuevo` y otra `existe` en repos distintos → `errors: []` y `worktrees` con las dos,
      `base: "main"` en la primera y `base: null` en la segunda.
- [ ] Sin sección → `Falta la sección Worktrees`. Con la sección vacía → `la sección no tiene entradas`.
- [ ] `->` en vez de `→` también vale. Barras `\` en las rutas también valen.
- [ ] Una línea sin `(nuevo, base ...)` ni `(existe)`, o con una sola ruta → `línea inválida`.
- [ ] Ruta relativa (`.worktrees/x`) → `no es absoluta`.
- [ ] Worktree fuera de `<repo>/.worktrees/` (por ejemplo, el propio repo o un repo hermano) → `no está dentro de`.
      `C:/R/.worktrees/x` sobre el repo `c:/r` vale, porque la comparación ignora mayúsculas.
- [ ] El mismo repo dos veces → `aparece dos veces`.
- [ ] Una sección `## Worktrees` dentro de un bloque de código no cuenta.
- [ ] Los 53 tests que ya existían siguen verdes, y solo cambió la aserción del de la línea 100.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 4 (tests que no muerden) y 5 (reescrituras fuera
      de alcance en `e2e.test.js`).

**NO tocar:** `ragnar/bin/ragnar.mjs` (el subcomando ya imprime todo el resultado), el resto de `e2e.test.js` y de
`plancheck.js` (la validación de fases, grupos y cobertura no cambia).

**Modelo:** `sonnet`. Regla: 4 archivos que tienen que concordar, y un fixture compartido con el e2e.
