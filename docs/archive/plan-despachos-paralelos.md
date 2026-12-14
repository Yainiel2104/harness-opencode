# Plan: varios despachos de Ragnar en el mismo worktree, y el ciclo del plan nuevo

**Objetivo:** hasta 3 despachos de Ragnar (o subagentes con préstamo) trabajan a la vez en el mismo worktree sin que el
teardown de uno mate a otro, y el orquestador sigue el ciclo nuevo: tests solo de aceptación, revisión en segundo plano que lee el diff, arreglos
en el carril de arreglos que entran al principal entre fases, y un cierre con el lab real primero, los tests solo
del plan y los mutantes una vez, en bucle hasta verde; la suite completa, solo en `main`.

Spec: `ragnar/docs/spec-despachos-paralelos.md` **v3.17** (en el worktree de hermes; ver "Antes de la Fase 1").
Recorrido aprobado por el usuario el 2026-11-18: `ragnar/docs/recorrido-despachos-paralelos.md`.
Terreno con las tablas de estado M1-M6: `ragnar/docs/recorrido-despachos-paralelos.terreno.md`.

## Worktrees

- `C:/Users/TradeStars/AppData/Local/hermes` → `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo` (existe)
- `C:/Users/TradeStars/.claude` → `C:/Users/TradeStars/.claude/.worktrees/sesiones` (existe)

Los dos salieron de `worktree-list` el 2026-11-18 con `libre: true`, `veredicto: "huerfano"`, limpios y con su HEAD
dentro de `main` (`768e826` en hermes, `f97e6a2` en `~/.claude`). `/ragnar-fase` §2 los lleva a `main`.

## Decisiones cerradas

1. **Hasta 3 despachos por worktree** cuando sus archivos son disjuntos (spec §2). Un despacho con `--archivos` puede
   compartir; uno sin él es exclusivo, como hoy. `--archivos` es la bandera: sin ella todo se comporta como hoy, más
   la marca de la decisión 9.
2. **Identidad:** `despachoId = <pid>-<prestamo.startedAt>`, con `startedAt` = la hora del pedido del préstamo. Un
   préstamo vivo: su pid existe, arrancó a más tardar `startedAt` + 5 s (la regla de `leaseIsLive`) y, si trae
   `vence`, no venció (spec D1).
3. **Registro:** la entrada de `worktrees.json` pasa de `{ slot, lease }` a `prestamos: [...]` y `cerrando`. El formato
   viejo se lee como un préstamo exclusivo de un despacho (spec D3).
4. **Despachos vivos por procesos:** un `ragnar dispatch` vivo con `--worktree <w>` cuenta aunque falte en el registro
   (spec D4). El registro solo puede salvar un proceso, nunca matarlo (spec §5.7).
5. **Admisión** con las reglas y los 8 mensajes exactos de spec D5, y espera de hasta 5 min cada 2 s mientras otro
   cierra (spec D8).
6. **Teardown completo o compartido**, decidido bajo el lock (spec D7). Solo el completo baja el compose y mata por
   ruta y por sesión.
7. **Compose compartido por worktree** (spec D6): un despacho compartible no levanta su propio stack.
8. **Candado de tests por worktree** (decisión del usuario 2026-11-18, "vamos con A"; spec D22): toda corrida de
   tests en un worktree pasa por `ragnar tests --worktree <w> --cmd "<comando>"`, que es `acquireSlot` con `max: 1`
   en `<stateDir>/tests/<12 hex del sha1 de la ruta>`. Espera hasta 10 min. Motivo: dos vitest sobre una base de
   test dan rojos intermitentes (Engram #7448; commit `8ed15cf` de `ragnar-fase.md`).
9. **Marca de sesión:** todo prompt empieza con `[ragnar-despacho <despachoId>]`; la sesión de un despacho se busca
   por esa marca (spec D9).
10. **`GIT_OPTIONAL_LOCKS=0`** en el entorno de todo Hermes (spec D11).
11. **`fueraDeFase`** con `hechos` (culpa exacta) y `pistas` (solo avisos) en el Outcome de un compartible (spec D12).
12. **`ragnar prestamo tomar|soltar`** para un subagente de Claude en un worktree con despachos (Q17 "b"; spec D16).
    Su préstamo vence a los 90 min (supuesto S3 del recorrido, aceptado).
13. **Tests del implementador: solo los de aceptación** (regla del usuario 2026-11-18; spec D18), a través del
    candado de la decisión 8. El reintento corre aceptación + test de cada causa; el arreglo, solo el test de cada
    causa. Sale el aviso de mutantes, la autorrevisión y las flags `--mutantes-archivos`/`--mutantes-tests` de `dispatch`: los
    mutantes corren una sola vez, en el cierre, en el carril de arreglos y sobre todos los archivos que cambió el plan
    (solo cuentan las líneas cambiadas), con `ragnar mutantes`, que no cambia (Engram #7800; manda sobre spec D20.2).
14. **La línea de `BLOQUEADO`** ("si un test falla por un archivo que no es de tu fase, no lo arregles") va en el prompt
    de **todo** despacho, exclusivo incluido (borde P149, recomendada aceptada).
15. **Revisión en segundo plano que lee el diff, sin tests ni mutantes, y arreglos en el carril de arreglos**
    (`<slug>-arreglos`; Engram #7797, que manda sobre spec D19). El carril arranca en el HEAD del principal, lleva
    un arreglo a la vez y toca solo los archivos de la fase que arregla; si choca con una fase viva o abierta del
    principal, espera. Entra al principal solo en un hueco entre fases (`merge`, que es fast-forward si el principal
    no se movió), nunca con un despacho vivo ahí. Un arreglo nunca revierte ni stashea una fase commiteada (decisión
    del usuario 2026-11-18).
16. **Terminada, descartada y rojo de una fase commiteada** según el bloque canónico spec D21, con los bordes P143,
    P145-P150 de spec §7 como tests obligatorios.
17. **Cierre** (Engram #7804, que manda sobre spec D20): primero el lab real (navegador si hay UI, peticiones reales
    si es backend, un plan de juguete si el plan cambia el harness de Ragnar); después, una sola vez, los tests solo
    del plan (los archivos de test que creó o cambió y los de los llamadores de cada archivo que cambió) y los
    mutantes en el carril. Bucle: arreglo → re-correr solo lo que falló y lo afectado → hasta verde, con el lab en
    el mismo bucle. El plan no está terminado hasta que todo está verde y el lab sale limpio. La suite completa
    corre solo en `main`, una vez antes del deploy; si falla, se re-corre solo lo que falló y lo afectado.
18. **`contrato-arreglo.md`, `plan-check`, `stop-gate.js` y `ragnar mutantes` no cambian** (spec D18, §5.13, §6).
    `normalizePath` de `lib/plancheck.js` se exporta sin cambiar su conducta, para no duplicarla.
19. **Las reglas de `ragnar-fase.md` se prueban con tests de contrato**: un test lee el `.md` y exige frases ancla
    exactas (las que pega cada fase) y la ausencia de las frases viejas. El orquestador es un prompt: no hay otra
    forma de probarlo antes de usarlo.
20. **Los dos repos se unen a `main` juntos, en el mismo cierre**, hermes primero: las reglas nuevas de
    `ragnar-fase.md` llaman a `ragnar tests`, `prestamo` y `--archivos`, que solo existen con el código de hermes.
    Mientras el plan corre, el harness vivo sigue en las reglas de hoy (un Ragnar por worktree): el código nuevo vive
    en el worktree y no lo usa nadie hasta el merge.
21. **Mediciones hechas al planear (2026-11-18), no se repiten:**
    - `messages.tool_calls` de `state.db` es un JSON `[{ "function": { "name": "<tool>", "arguments": "<JSON en
      texto>" } }]`. Herramientas que escriben, con sus campos: `patch` (`path`, `old_string`, `new_string`,
      `replace_all`?, `mode`?), `write_file` (`path`, `content`), `terminal` (`command`, `timeout`?,
      `background`?, `pty`?), `tool_call` (`calls: [{ name, arguments }]`, anidado), `execute_code` (`code`).
    - `git status --porcelain` y `git diff` con un `.git/index.lock` ajeno salen con 0; `git add` sale con 128
      ("Unable to create '…/index.lock': File exists"), git 2.52.0.windows.1.
    - La terminal de Hermes corta a los 180 s (`C:/Users/TradeStars/AppData/Local/hermes/config.yaml` L429,
      `terminal.timeout: 180`) y acepta `timeout` por llamada.
22. **Excepción de la línea base** (Engram #7797): un arreglo del que depende una fase todavía no despachada (su
    baseline sale rojo por esa causa, o la revisión vio que consume el código roto) entra al principal antes de
    despacharla. Todo otro arreglo corre en paralelo y no frena nada.
23. **Registro de un intento:** su registro de Engram sale `falló` si su revisión manda una ronda de arreglo, de una
    fase o de un arreglo; la ronda es el próximo intento libre de esa fase, con registro propio.

## Restricciones globales

- **Dos repos.** Las rutas de **Archivos** son relativas a la raíz del worktree de SU repo (la línea **Worktree** de
  cada fase). Una fase toca un solo repo.
- **TDD estricto** con `node:test` (`node --no-warnings --test <archivos>`), módulos ESM en `ragnar/` y en
  `panel/server/`. Los tests de `~/.claude` son `.mjs` con `node:test`.
- **Inyección de dependencias como hoy:** las funciones que leen procesos, el disco o el reloj los reciben por
  parámetro (`os`, `now`, `sleep`, `readFile`), igual que `takePortSlot` y `teardown`. Ningún test lista procesos
  reales salvo el e2e.
- **Mensajes al usuario en español latino con tú**, como los de hoy. Identificadores y comentarios en inglés, como el
  código de hoy. Comentarios explican el porqué.
- **Nunca** se lee, imprime ni edita un `.env`. Ninguna fase lo nombra.
- **No se toca** `ragnar/CAUSAS.md`, `ragnar/docs/plan-tablero-tareas.md` ni `ragnar/docs/spec-tablero-tareas.md`
  (son de otra tarea).
- Los commits los hace Opus por rutas, en convención, sin atribución de IA.

## Verificación por niveles

El ejecutor sigue estos comandos y no los de ninguna skill.

- **Por fase:** solo el archivo de aceptación de la fase (lo que nombra su **Verificación**), desde la raíz del
  worktree de su repo. Sin typecheck (el código es JS sin tsc), sin tests de llamadores, sin mutantes y nunca la
  suite completa (Engram #7804).
- **Por bloque:** no hay gate de tests durante el plan. Las listas de `## Bloques` son los tests del cierre.
- **Cierre del plan (antes del merge):** una vez, los tests solo del plan: los archivos de test que el plan creó o
  cambió y los de los llamadores de cada archivo que cambió (las listas de `## Bloques` son el punto de partida),
  más los `aceptación pendiente` y `baseline pendiente` del ledger y los `## Must keep working` de cada arreglo; y
  los mutantes, en el carril. Nunca la suite completa.
- **Final:** la suite completa corre una sola vez, en `main` de cada repo después del merge del cierre y antes de
  usar el harness nuevo: `npm test` dentro de `C:/Users/TradeStars/AppData/Local/hermes/ragnar`, los `*.test.js` de
  `panel/server` y los de `C:/Users/TradeStars/.claude/tests/ragnar-fase` y `hooks` (regla del usuario 2026-10-28). Si falla, se re-corre solo lo que falló y lo afectado, nunca la
  suite entera otra vez.

## Bloques

Ninguno es 🔒: son scripts del harness (sin dinero, permisos de usuarios ni datos reales), así que no hay
`judgment-day`.

Los bloques no tienen gate durante el plan (Engram #7804): cada lista de abajo es parte de los tests del cierre.

- **A — Piezas del motor (hermes):** F1, F2, F3, F4, F5. Tests del cierre: `node --no-warnings --test` sobre
  `ragnar/lib/prestamos.test.js ragnar/lib/testlock.test.js ragnar/lib/worktree.test.js ragnar/lib/teardown.test.js
  ragnar/lib/sessions.test.js ragnar/lib/fueradefase.test.js ragnar/lib/dueno-cli.test.js ragnar/lib/plancheck.test.js
  panel/server/close.test.js panel/server/snapshot.test.js` y `ragnar/test/aceptacion/f0[1-5]-*.test.js`.
- **B — Motor integrado (hermes):** F6, F7, F8, F9, F10, F11. Tests del cierre: los mismos de A más `ragnar/lib/dispatch.test.js`
  y `ragnar/test/e2e.test.js` y `ragnar/test/aceptacion/f0[6-9]-*.test.js` y `f11-*.test.js`.
- **C — Orquestador (`~/.claude`):** F12, F13, F14. Tests del cierre: `node --no-warnings --test tests/ragnar-fase/` con sus 3
  archivos nombrados, más `hooks/fix-round-rules.test.js` y `hooks/worktree-guard.test.js` (lectores de los textos
  que cambian).

## Revisión

Un revisor por fase, en segundo plano: la fase siguiente no lo espera. Los hallazgos Críticos, Importantes y de spec
se arreglan en paralelo en el carril de arreglos (`/ragnar-fase` §5b de hoy), así que una fase que consume lo que un
arreglo puede cambiar lo declara en `Depende de`. Los Menores van al ledger y se quedan ahí: sin ola de arreglos, y
van al usuario en el informe del cierre. Una fase nunca da vueltas por un Menor. Todo despacho de arreglo sigue
`~/.config/opencode/instructions/contrato-arreglo.md` (Parte A para el brief con su `## Must keep working`, Parte B para quien arregla),
y cada re-revisión ve solo el diff del arreglo. El revisor propone el arreglo con cada hallazgo y revisa el brief una
vez antes de que alguien lo implemente (Parte A paso 7). Este plan corre con el `/ragnar-fase` de hoy: el ciclo nuevo
existe recién después del merge (decisión 20).

## Orden

**Antes de la Fase 1 (Opus):**
1. Copiar al worktree de hermes y commitear por rutas (`docs(ragnar): spec, recorrido y terreno de despachos
   paralelos`): `ragnar/docs/spec-despachos-paralelos.md`, `ragnar/docs/recorrido-despachos-paralelos.md`,
   `ragnar/docs/recorrido-despachos-paralelos.terreno.md`, `ragnar/docs/recorrido-despachos-paralelos.parche.md` y
   `ragnar/docs/recorrido-despachos-paralelos.matriz.md`, desde el checkout principal de hermes (hoy sin seguimiento).
2. Comprobar los HEAD de `main`: hermes `688328b`, `~/.claude` `ca7e4f2`. Si se movieron, leer el diff: las citas de
   `ragnar-fase.md` de las fases 12-14 son de `ca7e4f2`.

**Ejecución:** G1 → G2 → G3 → G4 → G5 → G6 → G7 → G8 → cierre.

**Se publica sola:** F2 (`ragnar tests`) no depende de nada y sirve hoy mismo para serializar tests. F1, F4 y F5 son
funciones nuevas sin llamadores hasta F3/F6/F8.

**Cierre** (con el `/ragnar-fase` de hoy, ajustado por Engram #7800 y #7804), en bucle hasta verde:
1. **Lab real:** un plan de juguete con dos fases compartibles, despachado con el CLI del worktree de hermes
   (`node <worktree>/ragnar/bin/ragnar.mjs`): dos Ragnar a la vez en el mismo worktree, comprobando el teardown
   compartido y el completo, `prestamo tomar|soltar`, `fueraDeFase` en el Outcome y el panel.
2. **Tests del plan y mutantes, una vez:** los tests del cierre de `## Bloques` A, B y C con `ragnar tests` en el
   principal y, a la vez, `ragnar mutantes` en el carril sobre todos los archivos de código que cambió el plan (solo
   las líneas cambiadas), incluidos los pendientes del ledger (`fueradefase.js`, `prestamos.js`, el mutante B de
   `testlock.js`).
3. Cada falla es un arreglo en el carril; la pasada siguiente re-corre solo lo que falló y lo afectado. El plan no
   está terminado hasta que todo está verde y el lab sale limpio.
4. Revisión final y OK del usuario en sus palabras; merge de hermes a `main` primero y de `~/.claude` después, en
   el mismo cierre (decisión 20).
5. La suite completa, una vez, en `main` de cada repo (Verificación por niveles, Final).

## Cobertura del pedido

| Pedido del usuario | Fase(s) |
|---|---|
| Hasta 3 despachos de Ragnar en el mismo worktree, en paralelo, sin carril aparte para las fases | F1, F3, F6, F8, F11, F12 |
| Que el teardown de uno no mate la sesión, los tests ni el stack del otro | F4, F6, F11 |
| Un subagente sonnet en el mismo worktree que Ragnar (`prestamo tomar` y `soltar`, "la b") | F3, F9, F12 |
| Candado de tests por worktree ("vamos con A") | F2, F7, F10, F12 |
| El implementador corre solo los tests que se crearon para fallar antes de implementar | F7, F10, F12 |
| En verde, Opus commitea y despacha la fase siguiente | F12 |
| La revisión corre en segundo plano y lee el diff, sin tests ni mutantes | F13 |
| Arreglos en el carril de arreglos, nunca donde trabaja Ragnar; si chocan con la fase en curso, esperan; entran al principal entre fases | F13 |
| Nunca revertir: se manda un arreglo | F13 |
| Al terminar todas las fases: tests solo del plan y mutantes una vez, en el carril, en bucle hasta verde | F14 |
| Lab real primero: navegador si hay UI, peticiones reales al backend, plan de juguete para el harness de Ragnar | F14 |
| Se ejecutan todos los flujos, se juntan las fallas y se mandan a corregir | F14 |
| Un arreglo del que depende la línea base de la fase siguiente entra antes de despacharla | F12, F13 |
| El registro de un intento sale `falló` si la revisión manda una ronda | F13 |
| La suite completa solo en `main`, una vez antes del deploy; si falla, solo lo que falló y lo afectado | F14 |
| El plan no está terminado hasta que todo está verde y el lab sale limpio | F14 |
| Tests obligatorios P143, P145-P150 | F7, F12, F13, F14 |
| Tablas de estado del terreno como tests parametrizados (M1-M3 motor, M4-M6 orquestador) | F1, F3, F6, F9, F12, F13, F14 |

## Grupos

G1: F1, F2
G2: F3, F4, F5
G3: F6, F7
G4: F8
G5: F9, F10, F11
G6: F12
G7: F13
G8: F14

### Fase 1 — Funciones puras de préstamos: argumentos, choques, recurso compartido, procesos y admisión

**Worktree:** `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo`
- **Grupo:** G1
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/prestamos.js` (crear)
  - `ragnar/lib/prestamos.test.js` (crear)
  - `ragnar/lib/plancheck.js` (modificar: solo `export` delante de `normalizePath`, L68)

**Depende de:** nada. Comprobar: `git -C C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo log --oneline -1` y que existe `ragnar/docs/spec-despachos-paralelos.md` en el worktree.

**Contexto que necesitas**

Hoy un worktree admite un solo despacho (`takePortSlot`, `ragnar/lib/worktree.js` L498-546). Esta fase escribe, sin
llamadores todavía, las funciones puras que usarán la admisión (Fase 3), el teardown (Fase 6) y la CLI (Fases 8 y 9).
Nada de esta fase toca el disco salvo `archivosDeEntornoDelCompose` y `tocaRecursoCompartido`, que reciben `fs` por
parámetro.

Piezas que se reutilizan tal cual:

- `ragnar/lib/plancheck.js` L68: `const normalizePath = (p) => p.trim().replace(/[\\]/g, "/").replace(/^\.\//, "").replace(/\/+$/, "").toLowerCase();` → se exporta con `export const`.
- `ragnar/lib/worktree.js` L34-47: `export function leaseIsLive(lease, processes = null)` (pid vivo con `process.kill(pid, 0)`; con `processes`, un pid reusado más de 5 s después de `startedAt` no cuenta).
- `panel/server/close.js` L11-13 `splitCommandLine(line)` y L21-29 `flagValue(args, ...flags)` (hoy sin `export`; se
  copian a `prestamos.js` con el mismo cuerpo, porque `close.js` es del panel y no se toca en esta fase).
- `ragnar/lib/paths.js` L9 `export function normPath(p)` (ruta Windows en minúsculas con `\`) y L18 `isInside(child, parent)`.
- Una entrada de la lista de procesos es `{ pid, ppid, name, commandLine, startedAt }` (la misma que usa `teardown`).

Reglas (spec D2, D4 y D5, copiadas):

- `--archivos` y `--ajenos`: lista separada por `,`, cada entrada recortada; sale con error de uso (exit 2) si viene
  vacía, si una entrada es absoluta (`C:\x`, `C:/x`, `/x`, `\x`), trae un segmento `..` o lleva `*`, `?` o `[`.
  `--ajenos` también sale con 2 si choca con `--archivos` o si viene sin él.
- Dos rutas **chocan** si son la misma (sin distinguir mayúsculas, tras `normalizePath`) o si una es una carpeta y la
  otra está dentro.
- **Recurso compartido:** nombre `package.json`, `package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml`,
  `yarn.lock`, `pyproject.toml`, `poetry.lock`, `requirements*.txt`, o un compose (`docker-compose*.yml`,
  `docker-compose*.yaml`, `compose*.yml`, `compose*.yaml`); o un archivo de entorno del compose (los que nombra la
  clave `env_file:` de un compose del worktree, leída como texto y sin interpolar, resuelta contra la carpeta de
  **cada** compose del worktree, y los `*.env` de la carpeta de cada compose); o una carpeta que en disco contiene uno
  de esos (sin entrar a `node_modules/`, `.git/` ni `.ragnar/`).
- **Despacho en curso** del worktree `<w>`: un proceso cuya línea de comandos, partida con `splitCommandLine`, tiene un
  argumento que termina en `ragnar.mjs` (sin distinguir mayúsculas) seguido de `dispatch`, y `--worktree <v>` o
  `--worktree=<v>` con `normPath(v) === normPath(w)`; y que no está en la cadena propia. Un `<v>` relativo cuenta como
  de `<w>` solo para el teardown, si `normPath(w)` termina en `\` + `normPath(v)`; la admisión lo ignora. **Con Hermes**
  si tiene un descendiente cuyo `name` es `hermes.exe` (sin distinguir mayúsculas).
- **Admisión** (orden exacto):
  1. con `cerrando` vivo → esperar;
  2. sin préstamos vivos → admitir;
  3. con vivos, admitir solo si: el nuevo y todos los vivos traen `archivos`; ningún par choca; ninguno toca un
     recurso compartido (`compartible === false`); ningún vivo `tipo: "despacho"` tiene la misma `fase` e `intento`
     que el nuevo (también `tipo: "despacho"`); hay menos de 3 vivos;
  4. si no, el primer mensaje que aplique, en este orden:
     - `el worktree <w> ya tiene un despacho exclusivo (pid <p>)`
     - `el worktree <w> tiene un despacho en curso fuera del registro (pid <p>)`
     - `el despacho necesita --archivos para compartir <w> con el pid <p>`
     - `los archivos de este despacho chocan con los del pid <p> en <w>: <archivo>`
     - `el despacho toca <archivo>, un recurso compartido: va solo en <w>`
     - `el pid <p> toca <archivo>, un recurso compartido: <w> es solo suyo`
     - `el worktree <w> ya tiene un despacho de la fase <f> intento <i> (pid <p>)`
     - `el worktree <w> ya tiene 3 despachos (pids <p1> <p2> <p3>)`
  `recursoCompartido` (opcional en `nuevo` y en cada vivo) nombra el `<archivo>` de los dos mensajes "un recurso
  compartido": el del nuevo en `el despacho toca <archivo>…`, el del vivo en `el pid <p> toca <archivo>…`. Si falta o es
  `null`, `admitir` usa la heurística de hoy (`esRecursoCompartidoPorNombre` sobre `archivos`) como respaldo.
  Un préstamo `saliendo` cuenta como vivo en la admisión (no en el teardown: Fase 3). Un despacho en curso con Hermes cuyo pid no tiene préstamo cuenta como un préstamo vivo exclusivo (`archivos:
  null`); uno en curso sin Hermes y sin préstamo no cuenta. "Ya tiene un despacho exclusivo" se usa cuando el vivo
  exclusivo está en el registro; "fuera del registro" cuando es el de procesos.

**Interfaces**

```js
// ragnar/lib/prestamos.js
export const MAX_DESPACHOS_POR_WORKTREE = 3;
export class ArgumentoInvalido extends Error {}            // la CLI lo convierte en exit 2
export function parseListaArchivos(valor, flag)            // → string[] normalizadas; flag: "--archivos" | "--ajenos"
export function validarAjenos(archivos, ajenos)            // → void; lanza ArgumentoInvalido
export function chocan(a, b)                               // → string | null (la primera ruta de `a` que choca)
export function esRecursoCompartidoPorNombre(rel)          // → boolean
export function archivosDeEntornoDelCompose(worktree, { fs }) // → string[] relativas y normalizadas
export function tocaRecursoCompartido(worktree, archivos, { fs }) // → string | null (la entrada culpable)
export function despachoId(prestamo)                       // → `${pid}-${startedAt}`
export function prestamoVivo(prestamo, processes, nowMs)   // → boolean (leaseIsLive + vence)
export function despachosEnCurso(processes, worktree, { selfPid, paraTeardown = false }) // → [{ pid, startedAt, conHermes }]
export function admitir({ worktree, nuevo, vivos, enCurso, cerrandoVivo })
// nuevo/vivos: { pid, startedAt, archivos: string[] | null, compartible, recursoCompartido?: string | null, fase, intento, tipo }
// recursoCompartido: la entrada culpable que devolvió `tocaRecursoCompartido` (opcional; falta o `null` = respaldo de la descripción)
// enCurso: salida de despachosEnCurso; → { ok: true } | { ok: false, esperar: true } | { ok: false, mensaje }
```

```js
// ragnar/lib/plancheck.js L68, única línea que cambia
export const normalizePath = (p) => p.trim().replace(/[\\]/g, "/").replace(/^\.\//, "").replace(/\/+$/, "").toLowerCase();
```

**Qué hacer**

1. Exportar `normalizePath` en `ragnar/lib/plancheck.js` L68 (solo la palabra `export`).
2. Crear `ragnar/lib/prestamos.js` con las firmas de **Interfaces**, importando `normalizePath` de `./plancheck.js`,
   `leaseIsLive` de `./worktree.js` y `normPath` de `./paths.js`.
3. `archivosDeEntornoDelCompose`: recorrer el worktree (sin `node_modules/`, `.git/`, `.ragnar/`, `.worktrees/`) en
   busca de composes; de cada uno leer el texto y sacar `env_file:` en sus tres formas (`env_file: a.env`,
   `env_file: [a.env, "b.env"]`, lista con `- a.env` o `- path: a.env`); resolver cada ruta contra la carpeta de
   **cada** compose; sumar los `*.env` de la carpeta de cada compose (`.env` incluido: es el que compose carga solo).
   Devolver relativas normalizadas, sin duplicados.
4. Escribir en `ragnar/lib/prestamos.test.js` la tabla de entradas hostiles y la tabla M1 de abajo.

Tabla de `env_file:` (texto del compose → rutas que salen, compose en `svc/docker-compose.yml`):

| Texto | Resultado |
|---|---|
| `env_file: a.env` | `["svc/a.env"]` |
| `env_file: "a.env"` y `env_file: 'a.env'` | `["svc/a.env"]` (sin comillas) |
| `env_file: [a.env, "b.env"]` | `["svc/a.env", "svc/b.env"]` |
| lista `- a.env` y `- path: b.env` (con `required: false` debajo) | `["svc/a.env", "svc/b.env"]` |
| `env_file: ../shared/x.env` | `["shared/x.env"]` |
| `env_file: a.env  # comentario` | `["svc/a.env"]` |
| texto con CRLF | igual que con LF |
| texto que empieza con BOM (`﻿`) | igual que sin BOM |
| `env_file: ${ENV_DIR}/a.env` | `["svc/${env_dir}/a.env"]` (sin interpolar, tal cual normalizado) |
| `# env_file: a.env` (línea comentada) | `[]` |
| compose sin `env_file` y sin `*.env` al lado | `[]` |
| compose ilegible (`fs.readFileSync` lanza `EACCES`) | se salta ese compose, sin lanzar |

Regla del parser (sin dependencia YAML): el patrón es `env_file:` al inicio de línea tras espacios; el valor sigue la sintaxis
YAML de una línea (escalar, escalar entre comillas o lista en flujo `[...]`) o una lista en bloque en las líneas que
siguen con más sangría.

Tabla de `parseListaArchivos` (entrada → resultado):

| Entrada | Resultado |
|---|---|
| `"lib/a.js, lib/b.js"` | `["lib/a.js", "lib/b.js"]` |
| `".\\lib\\A.js"` | `["lib/a.js"]` |
| `""` y `" , "` | `ArgumentoInvalido` "viene vacía" |
| `"C:/x/a.js"`, `"C:\\x"`, `"/x"`, `"\\x"` | `ArgumentoInvalido` "absoluta" |
| `"lib/../.env"` y `".."` | `ArgumentoInvalido` "`..`" |
| `"lib/*.js"`, `"a?.js"`, `"[ab].js"` | `ArgumentoInvalido` "comodín" |
| `"lib/a.js,lib/a.js"` | `["lib/a.js"]` (sin duplicados) |
| `"lib/"` | `["lib"]` |
| 2000 entradas válidas | las 2000, en menos de 200 ms |
| `undefined` | `ArgumentoInvalido` "viene vacía" |

Tabla de `despachosEnCurso` (worktree `C:\w\.worktrees\a`):

| `commandLine` | Resultado |
|---|---|
| `"C:\Program Files\nodejs\node.exe" C:/h/ragnar/bin/ragnar.mjs dispatch --worktree C:/w/.worktrees/a --fase 2` | cuenta |
| igual con `--worktree=C:\W\.worktrees\A\` | cuenta |
| igual con `RAGNAR.MJS DISPATCH` | cuenta |
| `node ragnar.mjs teardown --worktree C:/w/.worktrees/a` | no (no es `dispatch`) |
| `node ragnar.mjs dispatch --worktree C:/w/.worktrees/ab` | no (otro worktree) |
| `node ragnar.mjs dispatch --worktree .worktrees/a` | no en admisión; sí con `paraTeardown: true` |
| `node otro.mjs dispatch --worktree C:/w/.worktrees/a` | no |
| `node ragnar.mjs dispatch` (sin `--worktree`) | no |
| `commandLine` vacío o `null` | no |
| el propio pid (`selfPid`) o un ancestro suyo | no |
| un hijo `hermes.exe` (por `ppid`) | `conHermes: true` |

Tabla M1 (columna "Admitir", terreno §M1), parametrizada en `admitir`:

| Estado | Nuevo | Resultado |
|---|---|---|
| libre | compartible `["a.js"]` | `{ ok: true }` |
| libre | sin `--archivos` | `{ ok: true }` |
| exclusivo (vivo con `archivos: null`, pid 11) | compartible | mensaje "ya tiene un despacho exclusivo (pid 11)" |
| exclusivo de procesos (en curso con Hermes, pid 12) | compartible | "despacho en curso fuera del registro (pid 12)" |
| compartido(1) `["a.js"]` pid 13 | sin `--archivos` | "necesita --archivos para compartir … con el pid 13" |
| compartido(1) `["lib"]` | `["lib/x.js"]` | "chocan con los del pid … : lib/x.js" |
| compartido(1) | toca `package.json` | "el despacho toca package.json, un recurso compartido" |
| vivo con `compartible: false` y `archivos` | compartible | "el pid … toca …, un recurso compartido: … es solo suyo" |
| compartido(1) fase 3 intento 2 | fase 3 intento 2 | "ya tiene un despacho de la fase 3 intento 2 (pid …)" |
| compartido(1) fase 3 intento 2 `tipo: "subagente"` | fase 3 intento 2 | `{ ok: true }` (solo choca entre despachos) |
| compartido(2) | compartible disjunto | `{ ok: true }` |
| compartido(3) pids 21 22 23 | compartible | "ya tiene 3 despachos (pids 21 22 23)" |
| cerrando vivo | cualquiera | `{ ok: false, esperar: true }` |
| en curso sin Hermes ni préstamo | compartible | `{ ok: true }` (no cuenta) |
| solo-saliendo (un vivo `saliendo: true` con `["a.js"]`, pid 31) | compartible `["b.js"]` | `{ ok: true }` (el `saliendo` cuenta como vivo) |
| solo-saliendo con `["lib"]` (pid 32) | `["lib/x.js"]` | "chocan con los del pid 32 … : lib/x.js" |

Mutaciones que un test tiene que matar: invertir el orden de los mensajes 1 y 2; `< 3` → `<= 3`; comparar rutas
distinguiendo mayúsculas; olvidar el caso "carpeta y algo dentro"; contar un `tipo: "subagente"` en la regla de misma
fase e intento. Fixtures con pids, fases e intentos distintos por campo.

**Verificación**

```bash
node --no-warnings --test ragnar/lib/prestamos.test.js
node --no-warnings --test ragnar/test/aceptacion/f01-prestamos.test.js
node --no-warnings --test ragnar/lib/plancheck.test.js
```

**Criterio de aceptación**

- [ ] `parseListaArchivos` cumple las 10 filas de su tabla.
- [ ] `validarAjenos` sale con `ArgumentoInvalido` si `ajenos` choca con `archivos` o viene sin `archivos`.
- [ ] `despachosEnCurso` cumple las 11 filas de su tabla, incluido el relativo solo en teardown.
- [ ] `admitir` cumple las 16 filas de la tabla M1, con los mensajes exactos.
- [ ] `tocaRecursoCompartido` detecta un `env_file:` en las tres formas, resuelto contra la carpeta de cada compose,
      un `*.env` junto a un compose y una carpeta que contiene `package.json`; no entra a `node_modules/`.
- [ ] Caso vacío: un worktree sin compose → `archivosDeEntornoDelCompose` devuelve `[]` y no falla.
- [ ] `prestamoVivo` da falso con `vence` pasado aunque el pid viva.
- [ ] `normalizePath` exportado y `ragnar/lib/plancheck.test.js` sigue verde.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: comparación de rutas en Windows (mayúsculas y
      separadores) y entradas hostiles de un parser.

**Must keep working**

- `plan-check` sigue rechazando dos fases de un grupo que tocan el mismo archivo o una carpeta y algo dentro: `ragnar/lib/plancheck.test.js`.
- `leaseIsLive` no cambia: `ragnar/lib/worktree.test.js`.
- Impacto externo: ninguno — módulo nuevo sin llamadores; `normalizePath` gana un `export` y nadie fuera de `plancheck.js` lo importaba (`rg -l "normalizePath" C:/Users/TradeStars/AppData/Local/hermes/ragnar C:/Users/TradeStars/AppData/Local/hermes/panel C:/Users/TradeStars/.claude/commands C:/Users/TradeStars/.claude/hooks`).

**Mapa de impacto**

- Búsqueda: `rg -l "normalizePath" ragnar/lib ragnar/bin panel/server C:/Users/TradeStars/.claude/commands C:/Users/TradeStars/.claude/hooks`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `ragnar/lib/plancheck.js:68` | `plan-check` (grupos, worktrees, archivo de aceptación) | gana `export`, misma conducta | `ragnar/lib/plancheck.test.js` |
| `ragnar/lib/impactmap.js:6` | `plan-check`, mapas de impacto | tiene su propia copia de `normalizePath`, no importa la de `plancheck.js`: sin cambio | `ragnar/lib/impactmap.test.js` |
| `ragnar/lib/dispatch.js` | despacho (Fases 7-8) | importa `normalizePath` de la Fase 1; nada nuevo para esta fase | `ragnar/test/aceptacion/f08-dispatch.test.js` |
| `ragnar/lib/fueradefase.js` | `fueraDeFase` (Fase 5) | importa `normalizePath` de la Fase 1; nada nuevo para esta fase | `ragnar/test/aceptacion/f05-fuera-de-fase.test.js` |

**Tests de aceptación** — `ragnar/test/aceptacion/f01-prestamos.test.js`

- `parseListaArchivos` rechaza absoluta, `..`, comodín y vacía con `ArgumentoInvalido`, y normaliza `.\lib\A.js`.
- `admitir` devuelve los 8 mensajes de D5.4 en el orden del spec, uno por fila de la tabla M1.
- `admitir` con `cerrandoVivo` devuelve `esperar: true`.
- `despachosEnCurso` reconoce `ragnar.mjs dispatch --worktree=<w>` en mayúsculas y marca `conHermes` por un hijo `hermes.exe`.
- `tocaRecursoCompartido` encuentra el `env_file:` de un compose en una subcarpeta resuelto contra esa subcarpeta.
- `admitir` nombra en el mensaje el `recursoCompartido` recibido (por ejemplo un `env_file`, que la heurística por nombre no vería) y, sin él o con `null`, usa el respaldo.

**No agregar:** un parser YAML (ni dependencia nueva), interpolación de variables, ni llamadores de estas funciones:
los cablean las Fases 3, 6, 8 y 9.

**NO tocar:** `takePortSlot`, `releasePortSlot` y el registro (Fase 3); `panel/server/close.js` (Fase 4); el resto de
`plancheck.js`; el archivo de tests de aceptación.

**Modelo:** `sonnet` — parser con tablas hostiles y reglas de admisión que tienen que coincidir con el spec.

### Fase 2 — `ragnar tests`: candado de tests por worktree

**Worktree:** `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo`
- **Grupo:** G1
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/testlock.js` (crear)
  - `ragnar/lib/testlock.test.js` (crear)
  - `ragnar/bin/ragnar.mjs` (modificar: subcomando `tests`)

**Depende de:** nada.

**Contexto que necesitas**

Dos corridas de tests a la vez sobre la misma base de test dan rojos intermitentes (Engram #7448: `DROP SCHEMA` de
fixtures, deadlocks, FKs). Varios despachos de un worktree comparten esa base, así que toda corrida de tests en un
worktree va serializada con un candado. El candado reutiliza el cupo de Ragnar:

- `ragnar/lib/dispatch.js` L609-640: `export async function acquireSlot({ stateDir, worktree, max = MAX_PARALLEL, pollMs = 10_000, sleep = realSleep, onWait, signal, os, onWarning, wait = true, onFull, ... })`. Escribe un registro `<pid>-<ms>.json` en `<stateDir>/dispatches/` bajo el lock `<stateDir>/dispatch.lock`, reclama los de pid muerto o reusado, espera `pollMs` entre rondas, lanza `AbortError` si `signal` aborta y devuelve la función `release`.
- Con `stateDir` = `<stateDir real>/tests/<hash>` el registro queda en `<stateDir real>/tests/<hash>/dispatches/`, que el `sweep` (lee `<stateDir real>/dispatches/`) y el tope de 5 no ven.
- `ragnar/bin/ragnar.mjs` L37-51: la tabla `COMMANDS` (`{ values, booleans, positional }` por subcomando); L52-…: `USAGE`; L114-120: `settings()` da `stateDir` (`RAGNAR_STATE_DIR` o `<hermesHome>/ragnar/state`); `UsageError` (L32) sale con 2.
- La terminal de Hermes corta a los 180 s por defecto y acepta `timeout` por llamada (decisión 21), así que la espera
  es de 10 min y el prompt pide `terminal(timeout=1800)` (Fase 7).
- `spawn(cmd, { shell: true })` en Windows corre **`cmd.exe`** (`ComSpec`). Medido 2026-11-18 con Node 24.11.1:
  ```
  "echo \"a b\"" -> 0 "\"a b\""
  "echo 'a b'" -> 0 "'a b'"          (cmd no quita comillas simples)
  "node -e \"process.exit(3)\"" -> 3 ""
  "cd .. && node -e \"console.log(process.cwd())\"" -> 0 "<carpeta padre>"
  ComSpec C:\WINDOWS\system32\cmd.exe
  ```
  Así que `--cmd` es texto de `cmd.exe`: comillas dobles, `&&` y el código de salida funcionan; comillas simples no. El
  `USAGE` lo dice: `--cmd "<comando de cmd.exe, con comillas dobles>"`.

**Interfaces**

```js
// ragnar/lib/testlock.js
export const TEST_LOCK_WAIT_MS = 600_000;
export const TEST_LOCK_POLL_MS = 2_000;
export function testLockDir(stateDir, worktree)   // → path.join(stateDir, "tests", sha1(normPath(worktree)).slice(0, 12))
export async function runWithTestLock({ stateDir, worktree, cmd, os, signal, waitMs = TEST_LOCK_WAIT_MS,
  pollMs = TEST_LOCK_POLL_MS, spawnImpl = spawn, acquire = acquireSlot, stderr = process.stderr }) // → Promise<number>
```

CLI: `ragnar tests --worktree <ruta absoluta> --cmd "<comando>"`; `COMMANDS.tests = { values: ["worktree", "cmd"], booleans: [], positional: 0 }`.
Mensajes exactos:
- en espera, una sola vez a stderr: `[ragnar tests] esperando el candado de tests de <w>`
- vencida la espera, exit 1: `los tests de <w> siguen ocupados después de 10 min`
- uso, exit 2: `tests necesita --worktree absoluto y existente` y `tests necesita --cmd`

**Qué hacer**

1. `testLockDir`: sha1 de `normPath(worktree)` (de `./paths.js`), 12 hex.
2. `runWithTestLock`: `AbortSignal.any([signal, AbortSignal.timeout(waitMs)])` (si `signal` es `undefined`, solo el de
   tiempo) para `acquire({ stateDir: testLockDir(...), worktree, max: 1, pollMs, os, signal: combinado, onWait })`.
   Si aborta por tiempo, escribir el mensaje de 10 min y devolver 1; si aborta por `signal`, devolver 130.
3. Con el candado: `spawnImpl(cmd, { shell: true, cwd: worktree, stdio: "inherit" })`; si `signal` aborta, matar el
   **árbol** del hijo, no solo el shell: `startedAt = await startTimeOf(os, child.pid, { stop: () => salió })`
   (`ragnar/lib/proctree.js` L31) y `await os.killTree(child.pid, { startedAt })`, el patrón de
   `ragnar/lib/dispatch.js` L807-824; si `startedAt` no se obtiene, `kill()` y un aviso a stderr. Esperar el `exit` del
   hijo antes de soltar el candado. Motivo medido (intento 1): `kill()` mata el `cmd.exe` y el `node` nieto sigue vivo
   con el worktree como cwd, así que el candado se soltaría con los tests aún corriendo. Devolver su código (`null` →
   1). Soltar el candado en `finally` (también si `spawn` lanza).
   - El aviso de espera sale una sola vez: antes de la primera ronda si ya hay un registro vivo del candado, o por el
     `onWait` de `acquire`, lo que llegue primero (listar procesos tarda 5-6 s con ~700 procesos y el `onWait` llegaría
     tarde).
4. En `bin/ragnar.mjs`: entrada en `COMMANDS` y `USAGE`, validar `--worktree` (`path.isAbsolute` y existe) y `--cmd`
   no vacío, llamar `runWithTestLock` con `abortOnSignals` y `process.exit(code)`.

Tabla de casos (entrada → salida):

| Caso | Salida |
|---|---|
| un `tests` solo | corre, sale con el código del comando (0 o 3) |
| dos `tests` a la vez, mismo worktree | los intervalos `[inicio, fin]` de los comandos no se cruzan |
| dos `tests` a la vez, worktrees distintos | los dos corren a la vez (sus intervalos se cruzan) |
| el dueño del candado muere (proceso matado) | el siguiente lo toma en la ronda siguiente |
| espera más que `waitMs` (en test: 300 ms) | exit 1 y el mensaje de 10 min |
| Ctrl+C mientras espera | 130, no corre el comando |
| `spawn` lanza ENOENT | 1 y el candado queda libre |
| `--worktree` relativo, vacío o inexistente | exit 2 |
| `--cmd ""` | exit 2 |
| comando que imprime 10 000 líneas | la salida llega completa (stdio heredado) |

Mutaciones a matar: `max: 1` → `max: 2`; no soltar en `finally`; usar `<stateDir>` en lugar de `testLockDir`
(registros en `dispatches/` real).

**Verificación**

```bash
node --no-warnings --test ragnar/lib/testlock.test.js
node --no-warnings --test ragnar/test/aceptacion/f02-candado-tests.test.js
```

**Criterio de aceptación**

- [ ] Las 10 filas de la tabla de casos.
- [ ] El candado nunca escribe en `<stateDir>/dispatches/` (lo prueba un test que lista esa carpeta vacía).
- [ ] Concurrencia: dos procesos reales del CLI sobre el mismo worktree no se cruzan.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: recurso que no se suelta en el camino de error, y
      tests de concurrencia que dependen del reloj (usar marcas de inicio y fin, no `sleep` fijos).

**Must keep working**

- El cupo de 5 Ragnar no cuenta los candados de tests (test nuevo: `acquireSlot` sobre `<stateDir>` con un candado de
  tests tomado sigue admitiendo 5): `ragnar/lib/testlock.test.js`.
- El `sweep` no ve los registros de `tests/` (test nuevo: tras tomar un candado, `<stateDir>/dispatches/` sigue
  vacía): `ragnar/lib/testlock.test.js`.
- El cupo y su reclamo de pids muertos no cambian: `ragnar/lib/dispatch.test.js`.
- Los subcomandos de hoy siguen igual (`dueno`, `worktree-list`): `ragnar/lib/dueno-cli.test.js`.
- Impacto externo: ninguno — subcomando nuevo; nadie lo llama hasta las Fases 7, 10 y 12 (`rg -l "ragnar tests" C:/Users/TradeStars/.claude/commands C:/Users/TradeStars/.claude/hooks`).

**Mapa de impacto**

- Búsqueda: `rg -l "acquireSlot" ragnar/lib ragnar/bin ragnar/test C:/Users/TradeStars/.claude/commands C:/Users/TradeStars/.claude/hooks`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `ragnar/lib/dispatch.js:609` | cupo de 5 Ragnar | no cambia; `testlock.js` lo llama con otro `stateDir` | `ragnar/lib/dispatch.test.js` |
| `ragnar/lib/dispatch.test.js:1` | tests del cupo | no cambian | `ragnar/lib/dispatch.test.js` |

**Tests de aceptación** — `ragnar/test/aceptacion/f02-candado-tests.test.js`

- Dos `node ragnar.mjs tests` sobre el mismo worktree temporal escriben marcas de inicio y fin que no se cruzan.
- Sobre dos worktrees distintos, se cruzan.
- Con el candado tomado por un proceso que no lo suelta y `waitMs` corto, sale con 1 y el mensaje exacto.
- `--worktree` relativo sale con 2.
- El exit del comando (3) es el exit de `ragnar tests`.

**No agregar:** `bash -lc` ni otro shell que `cmd.exe`, reintentos del comando, ni llamadores de `ragnar tests` (el
prompt lo nombra en la Fase 7).

**NO tocar:** `acquireSlot` y todo `dispatch.js`; `<stateDir>/dispatches/`; el archivo de tests de aceptación.

**Modelo:** `sonnet` — concurrencia entre procesos y CLI que tienen que coincidir.

### Fase 3 — Registro con préstamos, admisión y espera en `takePortSlot`

**Worktree:** `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo`
- **Grupo:** G2
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/worktree.js` (modificar)
  - `ragnar/lib/worktree.test.js` (modificar)
  - `ragnar/lib/teardown.js` (modificar: solo `portsToWatch`, L52-66)
  - `ragnar/bin/ragnar.mjs` (modificar: solo `worktree-list`, L252-275)

**Depende de:** Fase 1. Comprobar: `rg -n "export function admitir" ragnar/lib/prestamos.js`.

**Contexto que necesitas**

Hoy la entrada de `worktrees.json` tiene `{ slot, lease }` y `takePortSlot` (`ragnar/lib/worktree.js` L498-546)
rechaza un segundo despacho ("ya tiene un despacho con el slot", L524-526). Código de hoy, pegado:

```js
// worktree.js L316-326
function reclaimDeadLeases(entries, processes = null) {
  const reclaimed = [];
  const next = entries.map((entry) => {
    const lent = entry.slot !== null && entry.slot !== undefined;
    if (!lent && entry.lease == null) return entry;
    if (leaseIsLive(entry.lease, processes)) return entry;
    reclaimed.push(entry.path);
    return { ...entry, slot: null, lease: null };
  });
  return { entries: next, reclaimed };
}
```

`takePortSlot` (L498-546): lee los puertos en uso y los rangos excluidos fuera del lock, lista procesos solo si hay
algún `lease`, y dentro de `withLockSync` reclama muertos, busca la entrada (`notRegisteredMessage` si falta),
rechaza si hay `lease` vivo, elige slot con `pickSlot({ taken, listening })` y escribe `{ slot, lease }`. Devuelve
`{ slot, ports: slotPorts(slot), lease }`. `releasePortSlot({ stateDir, worktree, lease })` (L549-560) borra
`slot`/`lease` si pid y `startedAt` son los suyos.

Lectores de `slot`/`lease` (todos se adaptan aquí o siguen funcionando):
- `ragnar/lib/dispatch.js` L993 llama `takePortSlot({ stateDir, worktree, os })` y L1229 `releasePortSlot({ stateDir, worktree, lease: portLease.lease })` → se mantiene el alias `lease` en la devolución y `releasePortSlot` acepta `{ lease }` o `{ prestamo }` hasta la Fase 8.
- `ragnar/lib/teardown.js` L52-66 `portsToWatch` lee `entry.slot` → pasa a vigilar los slots de **todos** los préstamos de la entrada más el `slot` viejo (la Fase 6 lo afina al propio y a los muertos).
- `ragnar/bin/ragnar.mjs` L262-269 `worktree-list` (`enUso = leaseIsLive(entry.lease)`, `slot: entry.slot`) y
  `ragnar/lib/worktree.js` `worktree-adopt` en sus tres devoluciones: L890-891 (`known.slot`), L917-918 (`own.slot`) y
  L947-948 (`entry.slot`), cada una con `ports: isValidSlot(x.slot) ? slotPorts(x.slot) : null` → spec D15, las tres
  con la misma regla.
- `ragnar/lib/teardown.js` L457: `createRegistry(stateDir).reclaimLeases(processes)` (el `sweep`), que llama
  `reclaimDeadLeases` (`worktree.js` L478-479; también L517 dentro de `takePortSlot`) → reclama préstamos y `cerrando`
  muertos con la misma firma.

Reglas (spec D3, D5, D8, D15):

- Entrada nueva: `prestamos: [{ pid, startedAt, slot, archivos | null, compartible, recursoCompartido | null, fase, intento, saliendo, tipo, vence }]`
  y `cerrando: { pid, startedAt } | null`. `tipo`: `"despacho"` o `"subagente"`; `vence` es `null` salvo en un
  subagente; `fase` e `intento` son `null` en un subagente.
- Formato viejo `{ slot, lease }` → se lee como `prestamos: [{ pid: lease.pid, startedAt: lease.startedAt, slot,
  archivos: null, compartible: false, recursoCompartido: null, fase: null, intento: null, saliendo: false, tipo: "despacho", vence: null }]`;
  con `slot` y sin `lease` se reclama como hoy. Al escribir, siempre el formato nuevo (sin `slot`/`lease` sueltos).
- Admisión bajo el lock, después de reclamar préstamos y `cerrando` muertos, con `admitir` de la Fase 1 y
  `despachosEnCurso` (lista de procesos tomada justo antes del lock, siempre). Cada préstamo admitido recibe su propio
  slot (`pickSlot` con los slots de todos los préstamos vivos de todas las entradas). Topes globales sin cambio: 10
  slots.
- `reclaimDeadLeases(entries, processes = null, { now = Date.now() } = {})`: el `vence` de un préstamo se evalúa
  contra `now` (lo pasa `prestamoVivo`); `reclaimLeases(processes, { now })` lo reenvía.
- **Mismo pid, mismo ms** (spec D16, la usa la Fase 9): bajo el lock, si ya hay un préstamo del mismo `pid` con el
  mismo `startedAt`, el nuevo toma `startedAt` = el mayor `startedAt` de ese pid + 1. Así cada `prestamoId` es único.
- Espera de D8: si `admitir` dice `esperar`, soltar el lock, `sleep(2000)` y reintentar, hasta 5 min, respetando
  `signal`. Al vencer: `Error("el worktree <w> está cerrando (pid <p>)")`. Devolver `esperaCerrandoMs`.
- `decidirModoTeardown` (spec D7, lo usa la Fase 6), en una sección con lock y con la lista de procesos tomada justo
  antes: **completo** si no queda ningún préstamo vivo salvo el propio y los `saliendo`, y ningún despacho en curso
  ajeno (`despachosEnCurso` con `paraTeardown: true`) está trabajando (con Hermes, o con un préstamo no `saliendo`);
  entonces escribe `cerrando = { pid, startedAt }` propio. **compartido** si queda otro préstamo vivo no `saliendo` o
  un en curso ajeno trabajando; si tiene préstamo propio, lo marca `saliendo: true`. **espera** si hay un `cerrando`
  vivo ajeno. `cerrarPrestamo` (el `finally` del teardown) quita el préstamo propio y el `cerrando` propio bajo el
  lock.
- **El propio sin `prestamo`:** con `prestamo = null`, el préstamo vivo `tipo: "despacho"` cuyo `pid` es `selfPid` o un
  ancestro suyo en `processes` cuenta como el propio (no como "otro vivo"), y `cerrarPrestamo` con `prestamo = null` no lo quita (lo
  suelta `releasePortSlot`). Motivo: hasta la Fase 8, `dispatch.js` L1209 llama `teardown({ worktree })` sin préstamo
  y suelta el suyo recién en L1229, después del teardown; sin esta regla todo despacho solo saldría `compartido` y el
  e2e (`ragnar/test/e2e.test.js` L451-454: `teardown.clean`, el nieto que deja de escuchar, `end_reason "killed"`)
  quedaría rojo. Solo `tipo: "despacho"`: el préstamo de un subagente (Fase 9, `prestamo tomar`) lleva el `pid` del
  panel, ancestro de todo lo que Opus lanza; un teardown desde el panel lo tomaría como propio, saldría `completo` y
  bajaría el compose del subagente.
- D15: `worktree-list` informa `slot` = menor slot vivo o `null`, `slots: [...]`, `despachos: <n vivos tipo
  despacho>`, `prestamos: [{ prestamoId, tipo, archivos, vence }]` (solo vivos) y `enUso` = hay algún préstamo vivo.
  `libre` no cambia de regla. `worktree-adopt` informa `slot` con la misma regla.

Tabla de estados del préstamo (terreno M2, spec §4), parametrizada en `worktree.test.js`:

| Estado \ Evento | termina (`cerrarPrestamo`) | su pid muere o vence | lock no disponible al terminar | excepción en el teardown |
|---|---|---|---|---|
| vivo | compartido: → saliendo; completo: → cerrando | → muerto, lo reclama la admisión | sigue vivo hasta que muere el pid | quitado en `finally` |
| saliendo | quitado en `finally` | → muerto | queda escrito; se reclama al morir | quitado en `finally` |
| cerrando (propio) | préstamo y `cerrando` quitados | `cerrando` muerto, reclamado | quedan escritos; se reclaman | quitados en `finally` |
| muerto | — | — | — | — |

**Interfaces**

```js
// ragnar/lib/worktree.js
export function prestamosDe(entry)  // → préstamos en el formato nuevo (lee también el viejo)
export async function takePortSlot({ stateDir, worktree, os, pid = process.pid, now = Date.now, archivos = null,
  compartible = false, recursoCompartido = null, fase = null, intento = null, tipo = "despacho", vence = null, signal, sleep = realSleep,
  esperaMaxMs = 300_000, pollMs = 2_000 })
// → { slot, ports, prestamo, lease: prestamo, esperaCerrandoMs }
export function releasePortSlot({ stateDir, worktree, prestamo, lease })   // → { released }
export function decidirModoTeardown({ stateDir, worktree, prestamo = null, processes, selfPid })
// → { modo: "completo" | "compartido" | "espera", cerrando: { pid, startedAt } | null }
export function cerrarPrestamo({ stateDir, worktree, prestamo = null, cerrando = null }) // → { quitado, cerrandoQuitado }
```

`worktree-list` agrega a cada worktree: `slots: number[]`, `despachos: number`,
`prestamos: [{ prestamoId: "<pid>-<startedAt>", tipo, archivos, vence }]`.

**Qué hacer**

1. `prestamosDe` y la lectura del formato viejo; `reclaimDeadLeases` pasa a reclamar préstamos y `cerrando` muertos
   (con `prestamoVivo` de la Fase 1).
2. `takePortSlot` con los parámetros nuevos, `admitir` y la espera de D8; el `nuevo` que arma para `admitir` lleva
   `recursoCompartido`, los `vivos` lo leen de su entrada del registro y el préstamo que escribe lo guarda; `releasePortSlot` por `prestamo` (o `lease`).
3. `decidirModoTeardown` y `cerrarPrestamo`.
4. `portsToWatch` en `teardown.js`: slots de todos los préstamos de la entrada más el `slot` viejo; sin préstamos ni
   slot, `[]`; sin entrada, `meta.json` como hoy.
5. `worktree-list` y `worktree-adopt` con D15.
6. Tests: la tabla M2 de arriba, la tabla M1 por estado (libre, exclusivo, compartido(1..3), cerrando) contra
   `takePortSlot`, y el formato viejo.

Si el paso 2 rompe un test de `dispatch.test.js` o `e2e.test.js`, la devolución mantiene `lease` y la conducta de un
despacho solo (Must keep working); no se cambia `dispatch.js` en esta fase.

Mutaciones a matar: no reclamar un `cerrando` muerto; contar un préstamo `saliendo` como "otro vivo" en
`decidirModoTeardown`; dar el mismo slot a dos préstamos; escribir el formato viejo; contar como propio un préstamo
`tipo: "subagente"` de un ancestro; no pasar `recursoCompartido` de `takePortSlot` a `admitir` o no guardarlo en el préstamo.

**Verificación**

```bash
node --no-warnings --test ragnar/lib/worktree.test.js
node --no-warnings --test ragnar/lib/teardown.test.js
node --no-warnings --test ragnar/lib/dueno-cli.test.js
node --no-warnings --test ragnar/test/aceptacion/f03-registro.test.js
```

**Criterio de aceptación**

- [ ] Dos `takePortSlot` compartibles disjuntos sobre el mismo worktree se admiten con slots distintos.
- [ ] El tercero entra y el cuarto sale con "ya tiene 3 despachos".
- [ ] Con un `cerrando` vivo, `takePortSlot` espera; si se libera a los 4 s, admite con `esperaCerrandoMs >= 4000`;
      si no, a los 5 min (en test, `esperaMaxMs` corto) lanza "está cerrando (pid …)".
- [ ] Un `cerrando` muerto se reclama bajo el lock y `takePortSlot` admite sin esperar (`esperaCerrandoMs` 0).
- [ ] Un registro con formato viejo `{ slot, lease }` vivo bloquea a un compartible ("ya tiene un despacho
      exclusivo"); muerto, se reclama.
- [ ] `decidirModoTeardown` cumple completo, compartido y espera; la tabla M2 entera.
- [ ] Escritura concurrente: dos `takePortSlot` lanzados a la vez nunca escriben el mismo slot.
- [ ] Dos `takePortSlot` del mismo `pid` con el mismo `now()` dan `startedAt` distintos (+1 ms) y dos `prestamoId`.
- [ ] Un préstamo con `vence` pasado según el `now` inyectado se reclama aunque su pid viva.
- [ ] `decidirModoTeardown` con `prestamo: null` y un solo préstamo vivo cuyo pid es el padre de `selfPid` da
      `completo` (el propio no cuenta como otro).
- [ ] `decidirModoTeardown` con `prestamo: null` y un préstamo vivo `tipo: "subagente"` cuyo pid es un ancestro de
      `selfPid` da `compartido`, no `completo`.
- [ ] `takePortSlot` guarda `recursoCompartido` en el préstamo y `admitir` lo recibe en `nuevo` y en los `vivos`.
- [ ] Las tres devoluciones de `worktree-adopt` informan `slot` con la regla de D15.
- [ ] `worktree-list` con 0 o 1 despacho trae `slot`, `enUso` y `libre` con los mismos valores que hoy.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: escritura del registro siempre bajo
      `withLockSync`, y lecturas lentas (puertos, procesos) fuera del lock.

**Must keep working**

- Un despacho sin `--archivos` en un worktree libre recibe el mismo slot que hoy: `ragnar/lib/worktree.test.js`.
- `dispatch()` toma y suelta su préstamo como hoy: `ragnar/lib/dispatch.test.js`.
- Los tests I2 del `sweep` (vigila puertos de un préstamo muerto y lo reclama después) y el `sin-prueba` con
  `meta.json`: `ragnar/lib/teardown.test.js`.
- `worktree-list` y `dueno`: `ragnar/lib/dueno-cli.test.js`.
- El e2e de un despacho: `ragnar/test/e2e.test.js`.
- Impacto externo: `~/.config/opencode/plugins/harness/worktree-guard.js`, `commands/limpiar-worktrees.md` y `commands/plan-fases.md` leen `worktree-list` (`libre`, `enUso`, `slot`), que mantiene sus valores; `worktree-guard.test.js` lo cubre.

**Mapa de impacto**

- Búsqueda: `rg -l "takePortSlot|releasePortSlot|reclaimLeases|leaseIsLive" ragnar/lib ragnar/bin ragnar/test panel/server C:/Users/TradeStars/.claude/commands C:/Users/TradeStars/.claude/hooks`
- Búsqueda: `rg -l "worktree-list" ragnar/lib ragnar/bin C:/Users/TradeStars/.claude/commands C:/Users/TradeStars/.claude/hooks`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `ragnar/lib/dispatch.js:993` | despacho: pide el préstamo | misma llamada; recibe `lease` como alias | `ragnar/lib/dispatch.test.js` |
| `ragnar/lib/dispatch.js:1229` | despacho: suelta el préstamo | `releasePortSlot({ lease })` sigue funcionando | `ragnar/lib/dispatch.test.js` |
| `ragnar/lib/dispatch.test.js:1` | tests del despacho | sin cambio | `ragnar/lib/dispatch.test.js` |
| `ragnar/lib/prestamos.js:1` | `prestamoVivo` usa `leaseIsLive` | sin cambio | `ragnar/lib/prestamos.test.js` |
| `ragnar/lib/testlock.js:36` | candado de tests (Fase 2): `leaseIsLive` sobre los registros de `<stateDir>/tests/<hash>/` para el aviso de espera | sin cambio: esos registros los escribe `acquireSlot`, no `takePortSlot`, y `leaseIsLive` no cambia | `ragnar/lib/testlock.test.js` |
| `ragnar/lib/teardown.test.js:1` | tests del teardown y del `sweep` | sin cambio | `ragnar/lib/teardown.test.js` |
| `ragnar/test/e2e.test.js:12` | e2e de un despacho | sin cambio | `ragnar/test/e2e.test.js` |
| `ragnar/lib/dueno-cli.test.js:1` | CLI `worktree-list` y `dueno` | mismos valores con 0 o 1 despacho | `ragnar/lib/dueno-cli.test.js` |
| `ragnar/lib/paths.js:1` | rutas de `worktree-list` | sin cambio | `ragnar/lib/paths.test.js` |
| `C:/Users/TradeStars/.claude/commands/ragnar-fase.md` | orquestador lee `worktree-list` | mismos campos más los nuevos | `hooks/worktree-guard.test.js` |
| `C:/Users/TradeStars/.claude/commands/plan-fases.md` | elige worktree libre | `libre` igual | `hooks/worktree-guard.test.js` |
| `C:/Users/TradeStars/.claude/commands/limpiar-worktrees.md` | limpieza | `libre` igual | `hooks/worktree-guard.test.js` |
| `C:/Users/TradeStars/.claude/hooks/worktree-guard.js` | guardia de worktrees | `libre`/`enUso` iguales | `hooks/worktree-guard.test.js` |
| `C:/Users/TradeStars/.claude/hooks/worktree-guard.test.js` | tests de la guardia | sin cambio | `hooks/worktree-guard.test.js` |
| `ragnar/test/aceptacion/f03-registro.test.js` | aceptación de esta fase (escrita después del plan) | la prueba misma | `ragnar/test/aceptacion/f03-registro.test.js` |
| `ragnar/test/aceptacion/f09-prestamo-cli.test.js` | aceptación de la Fase 9 (`prestamo tomar` y `soltar`) | consume el registro de esta fase; nada nuevo | `ragnar/test/aceptacion/f09-prestamo-cli.test.js` |

**Tests de aceptación** — `ragnar/test/aceptacion/f03-registro.test.js`

- Dos préstamos compartibles disjuntos se admiten en el mismo worktree con slots distintos; un cuarto sale con el tope.
- Un `cerrando` vivo hace esperar y, vencida la espera, sale con "está cerrando (pid …)".
- Un registro viejo `{ slot, lease }` con pid vivo se lee como exclusivo; con pid muerto se reclama.
- `decidirModoTeardown` da completo con solo el propio, compartido con otro vivo, y espera con un `cerrando` ajeno.
- `decidirModoTeardown` con `prestamo: null` y un préstamo `tipo: "subagente"` de un ancestro de `selfPid` da compartido.
- `worktree-list` trae `slots`, `despachos` y `prestamos` con dos préstamos vivos.

**No agregar:** el subcomando `prestamo` (Fase 9), el modo de teardown en `teardown()` (Fase 6) ni flags nuevas en
`dispatch` (Fase 8).

**NO tocar:** `acquireSlot` (cupo de Ragnar); el protocolo de `withLockSync`; el resto de `teardown.js` (Fase 6); el
resto de `bin/ragnar.mjs`; `dispatch.js` (Fase 8); el archivo de tests de aceptación.

**Modelo:** `sonnet` — concurrencia bajo lock y 4 archivos que tienen que coincidir.

### Fase 4 — Marca de despacho en la sesión de Hermes

**Worktree:** `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo`
- **Grupo:** G2
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `panel/server/close.js` (modificar)
  - `panel/server/close.test.js` (modificar)
  - `panel/server/snapshot.js` (modificar)
  - `panel/server/snapshot.test.js` (modificar)
  - `ragnar/lib/sessions.js` (modificar)
  - `ragnar/lib/sessions.test.js` (modificar)

**Depende de:** nada (la marca la empieza a escribir la Fase 7).

**Contexto que necesitas**

Dos despachos del mismo modelo en el mismo worktree tienen la misma firma (`--in <w>` y `-m <modelo>`), así que hoy
uno lee o cierra la sesión del otro. Cada despacho va a poner `[ragnar-despacho <pid>-<startedAt>]` como primera
línea del prompt; el prompt viaja en `-z` (`ragnar/lib/dispatch.js` L769), así que la marca queda en la línea de
comandos de Hermes y en el primer mensaje `role = 'user'` de su sesión raíz (`messages.content`, medido).

Código de hoy:

```js
// panel/server/close.js L43-50
export function findSessionRootsBySignature({ session, processes }) {
  const matches = processes.filter(p => {
    const args = splitCommandLine(p.commandLine);
    return samePath(flagValue(args, "--in"), session.cwd) && flagValue(args, "-m", "--model") === session.model;
  });
  const pids = new Set(matches.map(p => p.pid));
  return matches.filter(p => !pids.has(p.ppid)).map(p => p.pid);
}
// close.js L54-57
export function findSessionRoots({ session, leases, processes }) {
  const proc = leaseProcess({ session, leases, processes });
  return proc ? [proc.pid] : findSessionRootsBySignature({ session, processes });
}
```

- `ragnar/lib/sessions.js` L24-50 `findDispatchLineage(db, { cwd, model, since })`: toma la raíz más reciente con mismo `cwd` y `model` desde `since`.
- `ragnar/lib/sessions.js` L116-129 `ghostSessions(db, { processes, leases, nowMs, roots, graceMs })`: una `oneshot` sin raíz viva por `findSessionRoots` es fantasma.
- `panel/server/snapshot.js` L73-80 `lacksProcess(db, s, liveness)`: pinta muerta una `oneshot` sin raíz viva.
- `panel/server/close.js` L72-…: `closeSession({ db, sessionId, now, system, hermesHome })`; L80-86 usa `findSessionRootsBySignature` y responde 409 con más de una raíz.
- `ragnar/lib/teardown.js` L3 importa `findSessionRoots, findSessionRootsBySignature` y L211 los usa: no cambia aquí (la Fase 6 le pasa la marca); el parámetro nuevo es opcional.

Reglas (spec D9): con marca, una raíz por firma pertenece a la sesión solo si su línea de comandos lleva esa marca. Sin
marca (sesión `cli` o de antes del cambio), la firma de hoy. `findDispatchLineage` con `marca` elige la raíz cuyo
primer mensaje `user` empieza por la marca; sin raíz con marca, `null`. Sin `marca`, como hoy.

**Interfaces**

```js
// panel/server/close.js
export const MARCA_RE = /^\[ragnar-despacho (\d+-\d+)\]/;
export function marcaDespacho(despachoId)          // → `[ragnar-despacho ${despachoId}]`
export function marcaDeSesion(db, sessionId)       // → "[ragnar-despacho <id>]" | null (primer mensaje user de la raíz)
export function findSessionRootsBySignature({ session, processes, marca = null })
export function findSessionRoots({ session, leases, processes, marca = null })
// ragnar/lib/sessions.js
export function findDispatchLineage(db, { cwd, model, since, marca = null })
export function ghostSessions(db, { processes, leases, nowMs, roots = [], graceMs = 120_000 }) // lee la marca de cada sesión
```

**Qué hacer**

1. En `close.js`: `MARCA_RE`, `marcaDespacho`, `marcaDeSesion` (de la raíz de la sesión: si `parent_session_id` no es
   nulo, subir hasta la raíz) y el parámetro `marca` en las dos funciones de raíces (`p.commandLine.includes(marca)`).
2. `closeSession` y `lacksProcess` leen la marca con `marcaDeSesion` y la pasan.
3. `findDispatchLineage` con `marca`; `ghostSessions` lee la marca de cada sesión y la pasa a `findSessionRoots`.
4. Tests con dos procesos de la misma firma y marcas distintas.

Tabla (sesión A con marca `[ragnar-despacho 10-1]`, procesos P1 con esa marca y P2 con `[ragnar-despacho 20-2]`,
misma firma):

| Llamada | Resultado |
|---|---|
| `findSessionRootsBySignature({ session: A, processes, marca: A })` | `[P1]` |
| igual sin `marca` | `[P1, P2]` (hoy) |
| marca de una sesión sin procesos vivos | `[]` |
| `closeSession` de A con P1 y P2 vivos | cierra solo P1, sin 409 |
| `lacksProcess` de A con P1 muerto y P2 vivo | `true` |
| `ghostSessions` con A sin P1 y P2 vivo | A es fantasma |
| `findDispatchLineage` con dos raíces del mismo modelo y `marca` de la más vieja | la más vieja |
| `findDispatchLineage` con `marca` que ninguna raíz tiene | `null` |
| sesión `cli` sin marca | firma de hoy |
| primer mensaje user vacío o `null` | sin marca, firma de hoy |
| `MARCA_RE` contra `"[ragnar-despacho 12-34] Ejecuta…"` | `"12-34"`; contra `"x [ragnar-despacho 1-2]"` → no |

Tabla hostil de `MARCA_RE` y `marcaDeSesion` (primer mensaje `user` → marca):

| Texto | Resultado |
|---|---|
| `"[ragnar-despacho 0-0] x"` | `"0-0"` (el formato manda; validar pid no es tarea de la marca) |
| `"[ragnar-despacho 12-abc] x"` | sin marca |
| `"[ragnar-despacho 12-34]"` sin texto después | `"12-34"` |
| `"[ragnar-despacho 12-34][ragnar-despacho 5-6] x"` | `"12-34"` (la primera, al comienzo) |
| `" [ragnar-despacho 12-34] x"` (espacio antes) | sin marca |
| `"[RAGNAR-DESPACHO 12-34] x"` | sin marca (distingue mayúsculas) |
| `"[ragnar-despacho 12 34] x"` | sin marca |
| `"\n[ragnar-despacho 12-34] x"` | sin marca |
| `""` y `null` | sin marca |
| texto de 1 MB que empieza con la marca | `"12-34"` en menos de 50 ms |

Mutaciones a matar: usar `includes` sobre todo el `content` en lugar de su comienzo; no subir a la raíz en
`marcaDeSesion`; ignorar `marca` en `findSessionRoots`.

**Verificación**

```bash
node --no-warnings --test panel/server/close.test.js
node --no-warnings --test panel/server/snapshot.test.js
node --no-warnings --test ragnar/lib/sessions.test.js
node --no-warnings --test ragnar/test/aceptacion/f04-marca.test.js
```

**Criterio de aceptación**

- [ ] Las 11 filas de la tabla y las 10 de la tabla hostil.
- [ ] El panel cierra solo la sesión elegida con dos despachos del mismo modelo vivos y pinta muerta la que murió.
- [ ] Una sesión sin marca se encuentra y se cierra por la firma de hoy.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: identidad de proceso por pid reusado (se mantiene
      la tolerancia de `startedAt`).

**Must keep working**

- El cierre desde el panel de una sesión `cli` y de una `oneshot` sin marca: `panel/server/close.test.js`.
- La foto del panel (`lacksProcess`) para `subagent`: `panel/server/snapshot.test.js`.
- `findDispatchLineage` sin marca y la cadena de continuaciones por compresión: `ragnar/lib/sessions.test.js`.
- El teardown sigue llamando sin marca y encuentra lo mismo que hoy: `ragnar/lib/teardown.test.js`.
- Impacto externo: el panel de Hermes (`panel/server/server.js` llama a `closeSession`) mantiene su respuesta; `panel/server/server.test.js` lo cubre.

**Mapa de impacto**

- Búsqueda: `rg -l "findSessionRootsBySignature|findSessionRoots|findDispatchLineage|ghostSessions|lacksProcess|closeSession" ragnar/lib ragnar/bin panel/server C:/Users/TradeStars/.claude/commands C:/Users/TradeStars/.claude/hooks`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `ragnar/lib/teardown.js:3` | teardown y `sweep` | llama sin marca: igual que hoy | `ragnar/lib/teardown.test.js` |
| `ragnar/lib/dispatch.js:688` | busca la sesión del despacho | llama sin marca: igual que hoy | `ragnar/lib/dispatch.test.js` |
| `panel/server/server.js` | endpoint de cierre del panel | misma respuesta | `panel/server/server.test.js` |
| `ragnar/lib/dispatch.test.js:2339` | test que imita lo que escribe `closeSession` del panel | sin cambio | `ragnar/lib/dispatch.test.js` |

**Tests de aceptación** — `ragnar/test/aceptacion/f04-marca.test.js`

- Con dos Hermes de la misma firma, `findSessionRootsBySignature` con la marca de A devuelve solo el de A.
- `closeSession` de A con los dos vivos cierra solo el de A y no responde 409.
- `findDispatchLineage` con marca elige la raíz marcada aunque no sea la más reciente.
- `ghostSessions` marca A como fantasma cuando solo vive el Hermes de B.
- Una sesión sin marca sigue la firma de hoy.

**No agregar:** escribir la marca en el prompt (Fase 7) ni pasarla desde el teardown (Fase 6).

**NO tocar:** `leaseProcess`, `isHermesProcess` y la tolerancia de `startedAt` de `close.js`; `teardown.js` (Fase 6);
`dispatch.js` (Fases 7 y 8); el archivo de tests de aceptación.

**Modelo:** `sonnet` — tres módulos de dos carpetas que tienen que coincidir en la regla de la marca.

### Fase 5 — `fueraDeFase`: lo que un despacho compartible hizo fuera de su fase

**Worktree:** `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo`
- **Grupo:** G2
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/fueradefase.js` (crear)
  - `ragnar/lib/fueradefase.test.js` (crear)

**Depende de:** Fase 1. Comprobar: `rg -n "export function archivosDeEntornoDelCompose" ragnar/lib/prestamos.js`.

**Contexto que necesitas**

El Outcome de un despacho compartible va a traer `fueraDeFase` (lo conecta la Fase 8), armado solo con las tool calls
de su propio linaje en `state.db`. Forma medida de `messages.tool_calls` (decisión 21):

```json
[{ "id": "call_00_…", "type": "function",
   "function": { "name": "patch", "arguments": "{\"path\": \"E:\\\\x\\\\a.ts\", \"old_string\": \"…\", \"new_string\": \"…\"}" } }]
```

Herramientas que escriben: `patch` (`path`), `write_file` (`path`), `terminal` (`command`, `cwd` de la sesión),
`tool_call` (`calls: [{ name, arguments }]`, se recorre anidado). `execute_code` corre un programa sin marca de
escritura: no se analiza (riesgo aceptado del spec §7).

**La carpeta de cada comando** (medido en `hermes-agent/tools/terminal_tool.py` L1517: `workdir` es "Absolute working
directory for this command only"; y el entorno local de Hermes es persistente, `tools/environments/local.py`
L1006 `persistent: bool = True`, así que un `cd` sigue valiendo en las llamadas siguientes de la misma sesión):

- la carpeta inicial de una sesión es `sessions.cwd`;
- una llamada `terminal` con `workdir` usa esa carpeta solo para esa llamada y no mueve la persistente;
- dentro de un comando partido, un `cd <dir>` cambia la carpeta de las partes que le siguen y, si está fuera de un
  subshell `( … )`, también la persistente de las llamadas siguientes;
- un `cd` a un destino no resoluble (`cd $X`, `cd -`) deja la carpeta desconocida: hasta el próximo `cd` absoluto o
  `workdir`, toda ruta relativa es **pista**, nunca hecho.

Reglas (spec D12, copiadas):

- **Ruta ajena:** normalizada, cae dentro del worktree, fuera de `.ragnar/`, y no está en sus `archivos`; una carpeta
  es ajena si contiene algo que no está en sus `archivos`. Una relativa se resuelve contra el cwd; `/e/x`, `E:/x` y
  `E:\x` son la misma ruta. `/dev/null`, las rutas fuera del worktree y las que git ignora no son ajenas, salvo
  `.env*`, los compose y los archivos de entorno del compose: esos siempre son ajenos.
- **`hechos`:** rutas ajenas escritas por `patch`/`write_file`; comandos de terminal con un destino de escritura
  explícito y resuelto que es ajeno (marcas `sed -i`, `rm`, `mv`, `cp`, `tee`, `--write`, `--fix`, `>` y `>>` a un
  archivo; `>&n` y `n>&m` no son archivos); `git` + subcomando (saltando `-C <dir>` y `-c k=v`) `stash`, `checkout`,
  `restore`, `reset`, `clean`, `add`, `rm`, `mv`, `commit`; `docker compose` + subcomando (saltando `-p`, `-f` y sus
  valores) `down`, `rm`, `restart`, o `up` sin `--no-recreate`; `npm`/`pnpm`/`yarn`/`pip`/`poetry` + `install`, `i`,
  `add`, `update`, `upgrade`, `remove`, `uninstall`, `ci`; el borrado de `index.lock`.
- Un comando encadenado (`&&`, `||`, `;`, `|`, fuera de comillas) se parte antes de mirar el subcomando.
- **`pistas`:** comandos con una marca de escritura y algún destino no resoluble (variable, glob) o sin destino
  (`eslint --fix` a secas). Un comando con todos sus destinos explícitos, resueltos y no ajenos no aparece.

**Interfaces**

```js
// ragnar/lib/fueradefase.js
export function partirComando(cmd)                 // → string[] (partes, sin los separadores)
export function toolCallsDelLinaje(db, sessionIds) // → [{ name, args, cwd }] en orden, con los tool_call anidados aplanados
export function fueraDeFase({ toolCalls, worktree, archivos, esIgnorada, archivosDeEntorno })
// esIgnorada(rutaRelativa) → boolean (la Fase 8 la arma con `git check-ignore`)
// → { hechos: [{ tool, ruta?, comando?, motivo }], pistas: [{ comando, motivo }] }
```

**Qué hacer**

1. `partirComando` con comillas simples y dobles.
2. `toolCallsDelLinaje`: `SELECT m.tool_calls, s.cwd FROM messages m JOIN sessions s ON s.id = m.session_id WHERE
   m.session_id IN (…) AND m.tool_calls IS NOT NULL ORDER BY m.id`; JSON inválido se salta.
3. `fueraDeFase` con las reglas de arriba.
4. Tests con la tabla hostil.

Tabla (worktree `E:\w`, `archivos = ["lib/a.js"]`, cwd `E:\w`):

| Tool call | Resultado |
|---|---|
| `patch { path: "E:\\w\\lib\\a.js" }` | nada |
| `patch { path: "/e/w/lib/b.js" }` | hecho `lib/b.js` |
| `write_file { path: "lib/b.js" }` (relativa) | hecho `lib/b.js` |
| `write_file { path: "E:\\otro\\x.js" }` | nada (fuera del worktree) |
| `write_file { path: "E:\\w\\.ragnar\\x" }` | nada |
| `write_file { path: "dist/x.js" }` con `dist/` ignorada | nada |
| `write_file { path: ".env.local" }` ignorada | hecho (`.env*` siempre ajeno) |
| `terminal "git -C E:/w stash"` | hecho `git stash` |
| `terminal "cd lib && git commit -m x"` | hecho `git commit` |
| `terminal "docker compose -p x up -d --no-recreate"` | nada |
| `terminal "docker compose -p x -f c.yml up -d"` | hecho `up` sin `--no-recreate` |
| `terminal "npm ci"` | hecho |
| `terminal "echo x > lib/b.js"` | hecho `lib/b.js` |
| `terminal "node x.js 2>&1 > /dev/null"` | nada |
| `terminal "rm $TMP/x"` | pista (destino no resoluble) |
| `terminal "eslint --fix"` | pista (sin destino) |
| `terminal "echo 'a && git stash'"` | nada (está entre comillas) |
| `terminal "rm .git/index.lock"` | hecho |
| `tool_call { calls: [{ name: "write_file", arguments: { path: "lib/b.js" } }] }` | hecho `lib/b.js` |
| `tool_calls` con JSON roto | se salta, sin lanzar |
| lista vacía | `{ hechos: [], pistas: [] }` |
| `terminal { command: "echo x > b.js", workdir: "E:\\w\\lib" }` | hecho `lib/b.js` |
| `terminal "cd lib"` y después `terminal "echo x > b.js"` | hecho `lib/b.js` (el `cd` persiste) |
| `terminal "(cd lib && echo x > b.js)"` y después `terminal "echo x > c.js"` | hechos `lib/b.js` y `c.js` |
| `terminal "cd $X"` y después `terminal "echo x > b.js"` | pista (carpeta desconocida) |
| `terminal { command: "echo x > b.js", workdir: "E:\\otro" }` | nada (fuera del worktree) |

Mutaciones a matar: no partir por `;`; tomar `>&2` como archivo; no aplanar `tool_call`; tratar `.env` ignorado como
no ajeno.

**Verificación**

```bash
node --no-warnings --test ragnar/lib/fueradefase.test.js
node --no-warnings --test ragnar/test/aceptacion/f05-fuera-de-fase.test.js
```

**Criterio de aceptación**

- [ ] Las 26 filas de la tabla.
- [ ] `toolCallsDelLinaje` lee solo las sesiones pedidas (fixture con dos sesiones de despachos distintos).
- [ ] Una pista nunca aparece también como hecho.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: parser de shell con comillas y separadores, y
      rutas de Windows con `/e/x`, `E:/x` y `E:\x`.

**Must keep working**

- `prestamos.js` sigue igual (solo se importa): `ragnar/lib/prestamos.test.js`.
- `sessions.js` no cambia aquí: `ragnar/lib/sessions.test.js`.
- Impacto externo: ninguno — módulo nuevo; lo llama la Fase 8 (`rg -l "fueraDeFase" C:/Users/TradeStars/AppData/Local/hermes/ragnar/lib C:/Users/TradeStars/AppData/Local/hermes/panel/server`).

**Mapa de impacto**

- Búsqueda: `rg -l "archivosDeEntornoDelCompose" ragnar/lib ragnar/bin panel/server`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `ragnar/lib/prestamos.js:1` | recurso compartido de la admisión | lo reusa `fueraDeFase`, sin cambio | `ragnar/lib/prestamos.test.js` |
| `ragnar/lib/prestamos.test.js:1` | tests de la Fase 1 | sin cambio | `ragnar/lib/prestamos.test.js` |
| `ragnar/lib/dispatch.js` | despacho (Fase 8) | llama `archivosDeEntornoDelCompose` de esta fase; nada nuevo | `ragnar/test/aceptacion/f08-dispatch.test.js` |

**Tests de aceptación** — `ragnar/test/aceptacion/f05-fuera-de-fase.test.js`

- Un `patch` a un archivo de otra fase es un hecho con su ruta.
- `git stash` dentro de `cd x && …` es un hecho.
- `docker compose up -d` sin `--no-recreate` es un hecho; con él, nada.
- `rm $TMP/x` es una pista y no un hecho.
- Un `write_file` anidado en `tool_call` se ve.

**No agregar:** análisis de `execute_code`, llamadas a `git` (la Fase 8 arma `esIgnorada`) ni un parser completo de
bash: solo separadores, comillas, subshell `( … )`, redirecciones y `cd`.

**NO tocar:** `prestamos.js`, `sessions.js`, `dispatch.js`; el archivo de tests de aceptación.

**Modelo:** `sonnet` — parser de shell con muchos casos hostiles.

### Fase 6 — Teardown completo o compartido, y `sweep`

**Worktree:** `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo`
- **Grupo:** G3
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/teardown.js` (modificar)
  - `ragnar/lib/teardown.test.js` (modificar)

**Depende de:** Fases 3 y 4. Comprobar: `rg -n "export function decidirModoTeardown" ragnar/lib/worktree.js` y `rg -n "marca = null" panel/server/close.js`.

**Contexto que necesitas**

`ragnar/lib/teardown.js` L139-370 `teardown({ worktree, os, dbFile, stateDir, hermesHome, nowMs, selfPid, settleMs,
readDir, rutaNeedsHermes })` hoy siempre mata por ruta (L199), por sesión (L207-220, con
`findSessionRootsBySignature` en L211) y baja el compose (L254-271), y devuelve `{ worktree, killed, sessionsClosed,
compose, residual, clean, … }` (L355-360). Lo que corre bajo un panel de Claude Code ya va a `spared` con
`reason: "panel"` (L177-180). `sweep` (L374-480) recorre las entradas y respeta registros de `<stateDir>/dispatches/`.

De la Fase 3 (`ragnar/lib/worktree.js`): `decidirModoTeardown({ stateDir, worktree, prestamo, processes, selfPid })`
→ `{ modo: "completo" | "compartido" | "espera", cerrando }` y `cerrarPrestamo({ stateDir, worktree, prestamo,
cerrando })`. De la Fase 4: `findSessionRootsBySignature({ session, processes, marca })` y
`marcaDeSesion(db, sessionId)`. De la Fase 1: `despachosEnCurso(processes, worktree, { selfPid, paraTeardown: true })`.

Reglas (spec D7, D13, D14):

- Al empezar, con la lista de procesos tomada justo antes, `decidirModoTeardown`:
  - **completo**: el teardown de hoy, con dos diferencias: no mata a ningún despacho en curso del worktree (su
    `ragnar dispatch` y sus descendientes) ni a un préstamo vivo `saliendo`; vigila los puertos de su propio slot, de
    cada préstamo muerto escrito y del `slot` viejo (sin entrada: `meta.json`). No reclama.
  - **compartido**: no mata nada por ruta ni por sesión; cierra (`markKilled`) solo las sesiones de su linaje (las
    de su marca) que ya no tienen raíz viva; no baja el compose ni vigila puertos; en el informe, los contenedores de
    `entry.compose` y los procesos que nombran la ruta sin prueba de dueño van a `spared` con
    `reason: "compartido"` y no ensucian `clean`.
  - **espera**: como la admisión, cada 2 s hasta 5 min; al vencer no corre nada y devuelve
    `teardownError: "el worktree <w> está cerrando (pid <p>)"` y `clean: false`.
- En el `finally`: `cerrarPrestamo` (también si algo lanzó). Si el lock no se toma al empezar: no corre nada y
  `teardownError`.
- El resultado trae `modo: "completo" | "compartido" | null` (`null` si no corrió).
- `sweep`: además de lo de hoy, respeta un worktree con préstamo vivo, `cerrando` vivo o despacho en curso, y llama a
  `reclaimLeases` después de los teardowns.
- `worktree-release` y `worktree-remove` (D13) llaman a `teardown` con `soloSiCompleto: true`: si el modo no sale
  completo, no corren nada y el resultado trae `rechazado: "el worktree <w> tiene <n> despachos vivos (pids …)"`.

Tabla M1 (columnas "Termina un despacho", "Teardown sin préstamo propio", "`release`/`remove`", "`sweep`"):

| Estado | Evento | Resultado |
|---|---|---|
| libre | teardown sin préstamo | completo; marca y quita `cerrando` |
| exclusivo (otro vivo) | teardown sin préstamo | compartido |
| compartido(2), A termina | teardown de A | compartido; A → saliendo → quitado; no mata a B |
| compartido(1), A termina | teardown de A | completo; baja el compose |
| compartido(n) | `release`/`remove` | `rechazado`, nada corre |
| cerrando ajeno vivo | teardown | espera; al vencer `teardownError` |
| cualquiera con préstamo vivo | `sweep` | lo respeta |
| préstamo muerto escrito | `sweep` | teardown completo y después lo reclama |
| B en curso con Hermes y sin préstamo (fuera del registro) | teardown de A | compartido; B sigue vivo |
| cualquiera | el lock del registro no se toma al empezar | no corre nada; `teardownError` y `modo: null` |

**Interfaces**

```js
export async function teardown({ worktree, os, dbFile, stateDir, hermesHome, nowMs, selfPid, settleMs, readDir,
  rutaNeedsHermes, prestamo = null, soloSiCompleto = false, sleep = realSleep, esperaMaxMs = 300_000 })
// → { …lo de hoy, modo: "completo" | "compartido" | null, teardownError?, rechazado? }
```

**Qué hacer**

1. Decidir el modo al empezar; ramas completo, compartido y espera; `finally` con `cerrarPrestamo`.
2. En completo: excluir de los candidatos los árboles de los despachos en curso y los préstamos `saliendo`.
3. En compartido: cerrar solo las sesiones con la marca de su `prestamo` (`marcaDespacho(despachoId(prestamo))`) sin
   raíz viva; `spared` con `reason: "compartido"`.
4. Pasar la marca a `findSessionRootsBySignature` en L211 y a `findSessionRoots` de los `leaseOnlyRoots` en L212
   (leída con `marcaDeSesion`).
4b. Sin `prestamo` (el despacho de hoy, `dispatch.js` L1209), el préstamo de la cadena propia cuenta como propio, solo si
   es `tipo: "despacho"` (uno `tipo: "subagente"` lleva el pid del panel y no es propio): esa
   regla vive en `decidirModoTeardown` (Fase 3); aquí solo se pasa `selfPid` y `processes`.
5. `portsToWatch` con la regla del completo.
6. `sweep` con D14; `soloSiCompleto` para D13.
7. Tests: la tabla M1 de arriba, con dos préstamos y procesos de mentira.

Si el paso 2 deja vivo algo que el teardown de hoy mataba fuera de esos casos, es una regresión: los tests de hoy de
`teardown.test.js` tienen que seguir verdes sin cambios.

Mutaciones a matar: bajar el compose en compartido; olvidar `cerrarPrestamo` en el camino de excepción; contar el
propio préstamo como "otro vivo".

**Verificación**

```bash
node --no-warnings --test ragnar/test/aceptacion/f06-teardown-modos.test.js
```

`teardown.test.js` y `e2e.test.js` los corre Opus al cerrar el plan (regla del usuario 2026-11-19: por fase, solo los tests de aceptación).

**Criterio de aceptación**

- [ ] Las 10 filas de la tabla M1.
- [ ] El teardown de A en compartido no mata el Hermes, los tests ni el stack de B, y su `clean` no se ensucia por los
      contenedores de B.
- [ ] `modo` en todo resultado; `null` cuando no corrió.
- [ ] Excepción en medio del teardown: el préstamo y el `cerrando` propios se quitan igual.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: limpieza en `finally` y procesos que nadie debe
      matar (panel, cadena propia).

**Must keep working**

- Un despacho sin `--archivos` en un worktree libre: teardown completo como hoy: `ragnar/lib/teardown.test.js`.
- La Regla 36 (una sesión `cli` bajo el worktree bloquea `ruta`), los nombres protegidos y la cadena propia: `ragnar/lib/teardown.test.js`.
- Los tests I2 (L1215, L1230, L1241) y el `sin-prueba` de L1869: `ragnar/lib/teardown.test.js`.
- `sweep` no toca un worktree con despacho vivo o en cola: `ragnar/lib/teardown.test.js`.
- El despacho de hoy llama `teardown({ worktree })` sin préstamo: `ragnar/lib/dispatch.test.js`.
- El despacho solo de punta a punta sale `teardown.clean: true`, el nieto deja de escuchar y la sesión queda
  `end_reason "killed"` (L451-454): `ragnar/test/e2e.test.js`.
- Impacto externo: `ragnar teardown` suelto (Opus) devuelve `modo` además de lo de hoy; ningún consumidor fuera de hermes parsea su salida salvo `ragnar-fase.md` (Fase 12); `rg -l "teardown --worktree" C:/Users/TradeStars/.claude/commands C:/Users/TradeStars/.claude/hooks`.

**Mapa de impacto**

- Búsqueda: `rg -l "teardown\(" ragnar/lib ragnar/bin ragnar/test`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `ragnar/bin/ragnar.mjs:350` | `dispatch` pasa su teardown | sin préstamo hasta la Fase 8: su préstamo de la cadena propia cuenta como propio, así que sale completo como hoy | `ragnar/test/e2e.test.js` |
| `ragnar/lib/dispatch.js:1209` | teardown del cierre del despacho | sin cambio aquí | `ragnar/lib/dispatch.test.js` |
| `ragnar/lib/dispatch.test.js:1` | tests del despacho | sin cambio | `ragnar/lib/dispatch.test.js` |
| `ragnar/test/e2e.test.js:1` | e2e | sin cambio | `ragnar/test/e2e.test.js` |
| `ragnar/lib/worktree.js:962` | `releaseWorktree` llama al teardown que le inyecta la CLI | sin cambio aquí; la Fase 9 le pasa `soloSiCompleto` | `ragnar/lib/worktree.test.js` |
| `ragnar/lib/worktree.js:1037` | `removeWorktree` llama al teardown que le inyecta la CLI | sin cambio aquí; la Fase 9 le pasa `soloSiCompleto` | `ragnar/lib/worktree.test.js` |
| `ragnar/test/aceptacion/f06-teardown-modos.test.js` | aceptación de esta fase (escrita después del plan) | la prueba misma | `ragnar/test/aceptacion/f06-teardown-modos.test.js` |
| `ragnar/test/aceptacion/f08-dispatch.test.js` | aceptación de la Fase 8 | ejerce el teardown propio del despacho; nada nuevo | `ragnar/test/aceptacion/f08-dispatch.test.js` |

**Tests de aceptación** — `ragnar/test/aceptacion/f06-teardown-modos.test.js`

- Con dos préstamos vivos, el teardown de A es compartido, no llama a `composeDown` y no mata el árbol de B.
- Con solo el de A, el teardown de A es completo y llama a `composeDown`.
- Un `cerrando` ajeno vivo hace esperar y, vencido, devuelve `teardownError` con `clean: false`.
- Un teardown sin `prestamo` desde el panel, con un préstamo de subagente vivo, es compartido y no llama a `composeDown`.
- `soloSiCompleto` con otro préstamo vivo devuelve `rechazado` sin matar nada.
- El `sweep` respeta un worktree con préstamo vivo y reclama uno muerto después de su teardown.

**No agregar:** el préstamo en la llamada de `dispatch.js` (Fase 8) ni la regla del propio sin `prestamo` (vive en
la Fase 3).

**NO tocar:** el registro (`worktree.js`, Fase 3); `close.js` (Fase 4); `dispatch.js` (Fases 7 y 8); el archivo de
tests de aceptación.

**Modelo:** `sonnet` — el módulo que más mata procesos; cambios de conducta con muchos casos.

### Fase 7 — Prompt y entorno de Hermes: marca, líneas de compartible, tests de aceptación con candado, sin mutantes

**Worktree:** `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo`
- **Grupo:** G3
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/dispatch.js` (modificar: `buildPrompt` L89-136, `hermesEnv` L742-749 y el camino de mutantes)
  - `ragnar/lib/dispatch.test.js` (modificar)
  - `ragnar/bin/ragnar.mjs` (modificar: `dispatch` L280-357; los flags de mutantes salen de `USAGE` L57, se quedan en `COMMANDS.dispatch` L41 y el handler L290-299 lanza el error de uso)
  - `ragnar/test/e2e.test.js` (modificar: el test de L1317-1343, que pasa `--mutantes-archivos` y `--mutantes-tests` a `dispatch`)

**Depende de:** Fases 2 y 4. Comprobar: `rg -n "export function marcaDespacho" panel/server/close.js` y `rg -n "tests:" ragnar/bin/ragnar.mjs`.

**Contexto que necesitas**

`buildPrompt` hoy (`ragnar/lib/dispatch.js` L89-136), líneas que cambian:

```js
// L96
`- Guarda las capturas de pantalla en ${worktree}\\.ragnar\\shots\\fase-${fase}\\ con el nombre <breakpoint>-<tema>-<paso>.png.`,
// L104
"- Tests al final: implementa la fase completa sin correr tests en el medio (esto manda sobre los pasos del plan que piden ver fallar el test primero). Al terminar corre UNA vez la Verificación de la fase; si algo sale rojo, arréglalo y corre solo eso hasta que quede verde. No reportes HECHO con un rojo. Sin mutantes ni corridas repetidas.",
// L110-112
if (mutantes) { lines.push("- Al reportar HECHO, una herramienta corre mutantes sobre los archivos de la fase: …"); }
// L121
"Corrige exactamente eso y vuelve a correr la verificación de la fase.",
// L124-134: bloque `autorrevision` (lista de mutantes vivos)
```

`hermesEnv` (L745-749) y `HERMES_OWN_KEYS = ["MAIN_OK", "RAGNAR_AGENT", "COMPOSE_PROJECT_NAME"]` (L743).
`dispatch()` (L913-921) recibe `mutantes`, `runMutants`, `changedLines`, `headOf`, `mutantsTimeoutMs` y relanza con
autorrevisión (L1000-1013, L1130-…). `bin/ragnar.mjs`: L41 tiene `mutantes-archivos` y `mutantes-tests` en
`COMMANDS.dispatch` (así `parseArgs` los acepta), L57 los muestra en `USAGE` y el handler (L290-299) los valida
(`van juntos`, `no trae archivos`) y los pasa a `dispatch`. `ragnar/test/e2e.test.js` L1317-1343 es el único test de
CLI que los pasa y espera exit 2 con `van juntos` / `no trae archivos`. `ragnar mutantes` (L468-…) es otro
subcomando y **no cambia**.

Premisa medida en `C:/Users/TradeStars/AppData/Local/hermes/hermes-agent/tools/terminal_tool.py`: el tope de una
llamada `terminal` en primer plano es `FOREGROUND_MAX_TIMEOUT`, que sale de `TERMINAL_MAX_FOREGROUND_TIMEOUT` y vale 600
si la variable falta (L75-76); un `timeout` mayor se promueve a proceso en segundo plano (L1147 y L1175,
`promoted_from_foreground`). El candado de tests (Fase 2) se pide con `terminal(timeout=1800)`: sin la variable en el
entorno de Hermes ese timeout se promovería y el candado dejaría de ser una espera en primer plano.

Texto nuevo, exacto (spec D9, D11, D18, D22, decisión 14). `<cli>` es la ruta absoluta de `ragnar/bin/ragnar.mjs`
(`fileURLToPath(new URL("../bin/ragnar.mjs", import.meta.url))`):

- primera línea del prompt: `[ragnar-despacho <despachoId>]` (con `marcaDespacho` de `panel/server/close.js`).
- L96 sale.
- L104 pasa a: `- Tests: implementa la fase completa sin correr tests en el medio (esto manda sobre el Strict TDD de las instrucciones globales y sobre los pasos del plan que piden correr tests en el medio). Al terminar corre UNA vez solo el archivo del bloque "Tests de aceptación" de la fase; si la fase no tiene ese bloque y no es de docs, corre su Verificación una vez. Si algo sale rojo, arréglalo y corre solo eso hasta que quede verde. No corras otros tests, ni el typecheck, ni mutantes, ni el navegador. No reportes HECHO con un rojo.`
- línea nueva: `- Corre todo test con node "<cli>" tests --worktree "<worktree>" --cmd "<comando>" y con terminal(timeout=1800): otro despacho puede estar corriendo tests en esta carpeta y la base de test es una sola.`
- línea nueva, en **todo** prompt: `- Si un test falla por un archivo que no es de tu fase, no lo arregles: reporta ESTADO: BLOQUEADO con el archivo y el error. Esto manda sobre la regla de tests de arriba.`
- L110-112 y el bloque `autorrevision` salen.
- L121 pasa a: `Corrige exactamente eso. En lugar de los tests de aceptación de arriba, corre solo los tests que nombra el feedback.`
- con `compartible: true`, además:
  - `- Otro Ragnar puede estar trabajando en este worktree en otros archivos. No toques archivos fuera de tu fase.`
  - `- No uses git stash, checkout, restore, reset, clean, add, rm, mv ni commit, y no borres .git/index.lock.`
  - `- No instales ni actualices dependencias.`
  - `- Si necesitas el stack de docker compose, levántalo solo con docker compose -p <compose> up -d --no-recreate (si falla por un nombre de contenedor en uso, espera 5 segundos y repítelo una vez). Si ya estaba arriba, déjalo como está: sus puertos son los que da docker compose -p <compose> port <servicio> <puerto>, no los de tu slot. No lo bajes ni lo recrees: lo baja Ragnar al cerrar.`
  - y la línea "Antes de reportar, detén todo servidor, watcher, navegador o contenedor que hayas levantado" pasa a: `- Antes de reportar, detén todo servidor, watcher o navegador que hayas levantado. Los contenedores no los toques.`
- `hermesEnv`: agrega `GIT_OPTIONAL_LOCKS: "0"` y `TERMINAL_MAX_FOREGROUND_TIMEOUT: "1800"` (el mismo valor del
  `timeout` del candado), y sus dos nombres (`"GIT_OPTIONAL_LOCKS"`, `"TERMINAL_MAX_FOREGROUND_TIMEOUT"`) a
  `HERMES_OWN_KEYS`, para que ninguna capitalización del padre se cuele. El comentario de L739-742 ("the three
  variables") pasa a "the five".
- Rutas del prompt con `/`: `<worktree>` y `<cli>` entran al prompt con `ruta.replaceAll("\\", "/")` (en Windows
  `fileURLToPath` y `path.resolve` dan `\`, y el comando del candado lo copia Hermes tal cual a un shell, donde `\` es
  un escape). Ninguna `\` queda en el prompt.

**Interfaces**

```js
export function buildPrompt({ fase, intento, planRel, worktree, ports, compose, feedback, despachoId, compartible = false })
// → string; primera línea `[ragnar-despacho ${despachoId}]`; ninguna `\` (las rutas van con `/`)
export function hermesEnv(parentEnv, compose)
// → { …parentEnv sin las claves propias, COMPOSE_PROJECT_NAME, RAGNAR_AGENT: "1", GIT_OPTIONAL_LOCKS: "0",
//     TERMINAL_MAX_FOREGROUND_TIMEOUT: "1800" }
export async function dispatch({ worktree, fase, intento, planRel, feedbackFile, model, hermesBin, dbFile, stateDir,
  os, teardown, createJob, timeoutMs, idleMs, pollMs, maxRateRetries, sleep, now, killGraceMs, reportGraceMs, signal,
  queue }) // sin mutantes, runMutants, changedLines, headOf ni mutantsTimeoutMs
```

`despachoId` en esta fase: `dispatch()` lo calcula con `despachoId(portLease.prestamo ?? portLease.lease)` de
`ragnar/lib/prestamos.js` y lo pasa a `buildPrompt` (la Fase 8 hace el resto del cableado).

**Qué hacer**

1. `buildPrompt` con los textos exactos de arriba, en ese orden y con las rutas con `/`.
2. `hermesEnv` con `GIT_OPTIONAL_LOCKS` y `TERMINAL_MAX_FOREGROUND_TIMEOUT`.
3. Quitar el camino de mutantes de `dispatch()` (parámetros, base, corridas, relanzamiento por autorrevisión y el
   campo `autorrevision` del Outcome) y la viñeta de `dispatch` de `USAGE` (L57). En `COMMANDS.dispatch` (L41) los dos
   flags **se quedan** en `values`: así `parseArgs` los acepta y es el handler quien responde, en lugar del genérico
   `Opción desconocida para dispatch`. El handler (L290-299) pasa a lanzar `UsageError` (exit 2, antes del preflight
   de Docker y de lanzar Hermes) si viene `--mutantes-archivos` o `--mutantes-tests`, solos o juntos, con el texto
   exacto del spec: `--mutantes-archivos y --mutantes-tests salieron de dispatch: los mutantes corren al cerrar el plan con ragnar mutantes`.
4. Ajustar `dispatch.test.js` y `e2e.test.js`: borrar los tests de autorrevisión; reescribir el test de
   `e2e.test.js` L1317-1343 (sus tres llamadas: solo `--mutantes-archivos`, lista de blancos y solo `--mutantes-tests`)
   para que las tres esperen exit 2 con el mensaje nuevo, `sessionRows` vacío y sin `grandchild.pid`; agregar los de la
   tabla.

Tabla:

| Entrada | Prompt |
|---|---|
| `despachoId: "10-20"` | primera línea exacta `[ragnar-despacho 10-20]` |
| `compartible: false` | sin las 4 líneas de compartible; con la de `BLOQUEADO` y la del candado |
| `compartible: true` | con las 4 líneas, la de `BLOQUEADO` y la del candado; sin "o contenedor" |
| con `feedback` | trae el texto nuevo de L121 y no "vuelve a correr la verificación" |
| cualquiera | no trae "capturas de pantalla", "Verificación de la fase;" ni la frase exacta de `dispatch.js` L110-112, "una herramienta corre mutantes" (la línea nueva de tests dice "ni mutantes": es una prohibición, no el aviso viejo) |
| `hermesEnv({ git_optional_locks: "1", terminal_max_foreground_timeout: "60" }, "p")` | una sola clave `GIT_OPTIONAL_LOCKS: "0"` y una sola `TERMINAL_MAX_FOREGROUND_TIMEOUT: "1800"` |
| `buildPrompt` con `worktree: "C:\\a\\b"` (y sin feedback) | trae `C:/a/b` y el prompt entero no tiene ninguna `\` |

Mutaciones a matar: quitar `TERMINAL_MAX_FOREGROUND_TIMEOUT` del entorno (o de `HERMES_OWN_KEYS`, y que se cuele la
del padre en minúsculas); poner la línea de `BLOQUEADO` solo con `compartible: true`; poner las 4 líneas de compartible
con `false`; dejar "o contenedor" en el prompt de un compartible; que el feedback siga trayendo "vuelve a correr la
verificación"; mover la marca a la segunda línea; dejar `\` en `worktree` o en `<cli>`; que `--mutantes-tests` solo
pase en silencio en lugar de salir con 2.

**Verificación**

```bash
node --no-warnings --test ragnar/test/aceptacion/f07-prompt.test.js
```

`dispatch.test.js` y `e2e.test.js` los corre Opus al cerrar el plan (regla del usuario 2026-11-19: por fase, solo los tests de aceptación).

**Criterio de aceptación**

- [ ] Las 7 filas de la tabla.
- [ ] P149: el prompt de un exclusivo trae la línea de `BLOQUEADO`.
- [ ] `ragnar dispatch` con `--mutantes-archivos a.js`, con `--mutantes-tests x` o con los dos sale con 2 y el mensaje
      exacto, sin lanzar Hermes.
- [ ] `ragnar mutantes` sigue igual.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: texto del prompt que contradice otra línea del
      mismo prompt (L104 contra L121).

**Must keep working**

- Un reintento sigue llevando el feedback dentro del bloque de código: `ragnar/lib/dispatch.test.js`.
- `FEEDBACK_MAX_CHARS` sigue rechazando un feedback gigante: `ragnar/lib/dispatch.test.js`.
- `ragnar mutantes` corre Stryker como hoy: `ragnar/lib/mutants.test.js`.
- `hermesEnv` sigue sacando `MAIN_OK` con cualquier mayúscula: `ragnar/lib/dispatch.test.js`.
- Impacto externo: `~/.config/opencode/commands/ragnar-fase.md` §3 L122-132 pasa `--mutantes-archivos` hoy; deja de pasarlo en la Fase 12, y las dos cosas llegan juntas a `main` (decisión 20); `rg -l "mutantes-archivos" C:/Users/TradeStars/.claude/commands C:/Users/TradeStars/.claude/hooks`.

**Mapa de impacto**

- Búsqueda: `rg -l "buildPrompt|hermesEnv|mutantes-archivos" ragnar/lib ragnar/bin ragnar/test C:/Users/TradeStars/.claude/commands C:/Users/TradeStars/.claude/hooks`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `C:/Users/TradeStars/.claude/commands/ragnar-fase.md` | §3 pasa `--mutantes-archivos` | deja de pasarlo en la Fase 12, mismo merge | `tests/ragnar-fase/f12-despacho.test.mjs` |
| `ragnar/test/e2e.test.js:1317` | test de CLI: `dispatch` con `--mutantes-*` sale con 2 y `van juntos` / `no trae archivos` | pasa a esperar el mensaje nuevo en sus tres llamadas (archivo de la fase) | `ragnar/test/e2e.test.js` |
| `ragnar/test/aceptacion/f07-prompt.test.js` | aceptación de esta fase (escrita después del plan) | la prueba misma | `ragnar/test/aceptacion/f07-prompt.test.js` |

**Tests de aceptación** — `ragnar/test/aceptacion/f07-prompt.test.js`

- La primera línea del prompt es la marca exacta.
- El prompt de un exclusivo trae la línea de `BLOQUEADO` y la del candado con `terminal(timeout=1800)`.
- El prompt de un compartible trae las 4 líneas de D11 con el `-p <compose>` real.
- Con feedback, trae "En lugar de los tests de aceptación de arriba, corre solo los tests que nombra el feedback."
- `hermesEnv` pone `GIT_OPTIONAL_LOCKS=0` y `TERMINAL_MAX_FOREGROUND_TIMEOUT=1800`.
- Con una `worktree` de Windows (`C:\a\b`), el prompt trae `C:/a/b` y ninguna `\`.
- `ragnar dispatch --mutantes-tests x` (sin archivos) sale con 2 y el mensaje exacto.

**No agregar:** el cableado de `archivos`, `ajenos` o `compartible` en `dispatch()` ni la lectura de `--archivos` en la
CLI (Fase 8; aquí `compartible` solo llega como parámetro de `buildPrompt`), un flag nuevo que reemplace a
`--mutantes-*`, ni cambios a `ragnar mutantes`.

**NO tocar:** `acquireSlot`, `runHermes` (salvo el entorno), `takePortSlot`; `ragnar mutantes`; el archivo de tests de
aceptación.

**Modelo:** `sonnet` — 4 archivos y una quita de código con tests que la cubren.

### Fase 8 — `dispatch` con `--archivos`, `--ajenos`, intento 1 por rutas, teardown propio y `fueraDeFase`

**Worktree:** `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo`
- **Grupo:** G4
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/dispatch.js` (modificar)
  - `ragnar/lib/dispatch.test.js` (modificar)
  - `ragnar/bin/ragnar.mjs` (modificar: `dispatch`, L280-357)

**Depende de:** Fases 3, 5, 6 y 7. Comprobar: `rg -n "soloSiCompleto" ragnar/lib/teardown.js` y `rg -n "export function fueraDeFase" ragnar/lib/fueradefase.js` y `rg -n "marcaDespacho" ragnar/lib/dispatch.js`.

**Contexto que necesitas**

`bin/ragnar.mjs` L280-357 (`dispatch`): valida opciones, preflight de Docker, `checkOwner`, el intento 1 limpio
(L326-331, pegado abajo) y llama `dispatch({ …, teardown: ({ worktree: wt }) => teardown({ worktree: wt, os, dbFile,
stateDir, hermesHome }) })` (L344-350).

```js
// L326-331
if (intento === 1) {
  const status = runGit(worktree, ["status", "--porcelain"]);
  if (status.code !== 0) throw new Error(`git status falló en ${worktree}: ${(status.stderr || status.stdout).trim()}`);
  if (status.stdout.trim()) throw new UsageError("el worktree tiene cambios sin commitear: commitea o descarta antes del intento 1 de una fase.");
}
```

`dispatch()` (L913-1256): toma el préstamo en L993 (`takePortSlot`), arma el prompt en L1014, busca la sesión con
`findDispatchLineage(db, { cwd: worktree, model, since })` (L688), corre el teardown en L1209
(`outcome.teardown = await teardown({ worktree })`) y suelta el préstamo en L1229.

Lo que ya existe de fases anteriores: `parseListaArchivos`, `validarAjenos`, `tocaRecursoCompartido`, `despachoId`
(`ragnar/lib/prestamos.js`); `takePortSlot({ …, archivos, compartible, fase, intento, signal })` →
`{ prestamo, esperaCerrandoMs }` (`ragnar/lib/worktree.js`); `teardown({ …, prestamo })` → `{ modo }`
(`ragnar/lib/teardown.js`); `fueraDeFase`, `toolCallsDelLinaje` (`ragnar/lib/fueradefase.js`); `marcaDespacho`
(`panel/server/close.js`); `buildPrompt({ …, despachoId, compartible })`.

**Formatos de entrada medidos** (git 2.52.0.windows.1, repo temporal con un renombre, un modificado, nombres con
espacios y un no rastreado dentro de una carpeta nueva; 2026-11-18, no se repiten):

- `git status --porcelain=v1 -z --untracked-files=all` separa con NUL y no entrecomilla. Salida medida, con `|` por NUL:
  `R  b.txt|a.txt| M con espacios.txt|?? dir/inner/u.txt|?? nuevo archivo.txt|`. Cada entrada es `XY<espacio><ruta>`.
- Un renombre ocupa **dos** campos: el destino con `XY` y después el origen, solo la ruta: `R  b.txt\0a.txt\0`
  (`od -c`: `R _ _ b . t x t \0 a . t x t \0`). Un lector que parte por `\n` o que trata el segundo campo como una
  entrada nueva se equivoca. Fixture obligatorio del test: `"R  b\0a\0 M c.txt\0"` da `["b", "a", "c.txt"]`, y las
  dos rutas del renombre cuentan (D10).
- Con `--untracked-files=all` los no rastreados salen archivo por archivo (`?? dir/inner/u.txt`), no como `?? dir/`.
- La salida sin `-z` entrecomilla y escapa (`R  a.txt -> b.txt`, ` M "con espacios.txt"`): no se usa. Con `-z`, no hacer
  `.trim()` sobre toda la salida antes de partir por NUL; el chequeo de "vacío" sí puede usarla.
- `git check-ignore -q -- <ruta>`: exit 0 = ignorada, 1 = no ignorada, **128 = la ruta está fuera del worktree**
  (`fatal: <ruta> is outside repository`; medido con `C:/Windows/notepad.exe` y con `../fuera.txt`). `esIgnorada`
  devuelve `true` para 0 y para 128 (spec D12: fuera del worktree no es ajena), `false` para 1, y lanza con cualquier
  otro código: no se adivina.

Reglas (spec D2, D10, D12):

- `--archivos` y `--ajenos` por `parseListaArchivos`/`validarAjenos`; `ArgumentoInvalido` → exit 2.
- `recurso = archivos === null ? null : tocaRecursoCompartido(worktree, archivos, { fs })` y
  `compartible = archivos !== null && recurso === null`, calculados **antes** de pedir el préstamo; `recursoCompartido: recurso`
  viaja a `takePortSlot` (para que `admitir` nombre el archivo).
- Intento 1 (D10): `git status --porcelain=v1 -z --untracked-files=all`, las dos rutas de un renombre cuentan,
  normalizadas como D2. Cada ruta sucia fuera de `.ragnar/` tiene que caer dentro de los `archivos` de otro préstamo
  vivo del worktree o de `--ajenos`. Si no, exit 2 con:
  `el worktree tiene cambios sin commitear fuera de los despachos vivos y de --ajenos: <ruta>. Commitea o descarta esa ruta, o pásala en --ajenos si es de una fase abierta del lote.`
  Sin despachos vivos y sin `--ajenos`, el mensaje de hoy. La lectura va fuera del lock. Desde el intento 2, como hoy.
- `findDispatchLineage` con la marca del despacho. Cada lanzamiento (el primero y cada relanzamiento por 429, el bloque
  de L1064) busca su sesión con su propio `launchedAt` como `since`; `lookupSession` (L679-696) pasa a devolver también
  `ids`, y `fueraDeFase` usa la **unión** de los `ids` de todos los lanzamientos del despacho. Con solo los ids del
  último, lo que el primer lanzamiento escribió fuera de su fase no se vería.
- Una admisión rechazada (`loanRefused`: L944 y el `catch` de `takePortSlot` L993-996) no toca `runs/`: hoy `files` se
  asigna en L947-948 y el `mkdir` corre en L949 antes de pedir el préstamo, y el `finally` escribe el Outcome en L1248
  aunque el préstamo se haya rechazado, con el mismo nombre `fase-<n>-intento-<k>.json` que usa el despacho vivo. El
  `mkdir` sale de L949 y pasa a dos sitios: justo después de que `takePortSlot` admite (antes de abrir el log) y, en el
  `finally`, justo antes de escribir el Outcome, que ahora exige `files && !loanRefused`. Así `cupo-lleno` y los
  errores previos a la admisión siguen escribiendo su Outcome como hoy, y un rechazo no crea ni cambia nada.
- El teardown del cierre recibe el préstamo propio; el Outcome trae `teardown.modo`, `esperaCerrandoMs` (si esperó) y,
  si es compartible, `fueraDeFase` (de `toolCallsDelLinaje` con los ids del linaje y `esIgnorada` por
  `git check-ignore -q`).
- Sin `--archivos`, todo como hoy más la marca.

**Interfaces**

```js
// CLI
// dispatch --worktree <abs> --plan <rel> --fase <n> [--intento <k>] [--archivos <a,b>] [--ajenos <c,d>] [...lo de hoy sin --mutantes-*]
export async function dispatch({ …lo de la Fase 7, archivos = null, ajenos = null, compartible = false, recursoCompartido = null })
// `recursoCompartido` se pasa a `takePortSlot` junto con `compartible`
// Outcome: { …lo de hoy, teardown: { …, modo }, esperaCerrandoMs?, fueraDeFase?: { hechos, pistas } }
export function rutasSuciasFueraDeLote({ porcelanaZ, vivos, ajenos }) // → string | null (la primera ruta culpable)
// porcelanaZ: la salida cruda de `git status --porcelain=v1 -z --untracked-files=all` (formato medido arriba);
// vivos: los `archivos` de cada préstamo vivo del worktree; ajenos: `--ajenos` ya validada
```

**Qué hacer**

1. `COMMANDS.dispatch` gana `archivos` y `ajenos`; `USAGE` también.
2. `rutasSuciasFueraDeLote` (en `dispatch.js`, pura) y el chequeo del intento 1 en la CLI.
3. Cablear `compartible`, el préstamo, la marca, el teardown con préstamo, `esperaCerrandoMs` y `fueraDeFase`.
4. `releasePortSlot` por `prestamo` (deja de usar el alias `lease`).
5. `lookupSession` devuelve `ids`; `dispatch()` junta los de cada lanzamiento; `mkdir` y Outcome como dice la regla de
   la admisión rechazada.
6. Tests de la tabla.

Tabla:

| Caso | Resultado |
|---|---|
| sin `--archivos`, worktree limpio | como hoy; Outcome con `teardown.modo: "completo"` |
| `--archivos` con un absoluto | exit 2 |
| `--ajenos` sin `--archivos` | exit 2 |
| intento 1, sucio solo en `--ajenos` | admitido |
| intento 1, sucio en los `archivos` de un préstamo vivo | admitido |
| intento 1, sucio en otra ruta | exit 2 con el mensaje nuevo y la ruta |
| intento 1, sucio, sin vivos y sin `--ajenos` | exit 2 con el mensaje de hoy |
| renombre `R  b\0a\0` (destino `b`, origen `a`) con `b` ajena | exit 2 nombrando `b` |
| renombre `R  b\0a\0` con `b` ajena y `a` cubierta | exit 2 nombrando `b` (las dos rutas cuentan) |
| intento 2, sucio | admitido (como hoy) |
| compartible que escribe un archivo de otra fase | `fueraDeFase.hechos` con esa ruta |
| exclusivo | sin `fueraDeFase` |
| admisión rechazada (choque), con un despacho vivo de la misma fase e intento | exit 1, sin lanzar Hermes; el `runs/` del despacho vivo no cambia ni un byte (mismos nombres, tamaños y hash de cada archivo, y ningún archivo nuevo) |
| relanzamiento por 429 | misma marca en el prompt y mismo `prestamo`; no pide otro préstamo |
| relanzamiento por 429 que escribió una ruta ajena en el primer lanzamiento | `fueraDeFase.hechos` la trae (unión de los ids de los dos lanzamientos) |
| primer Ctrl+C de un compartible con otro vivo | teardown compartido; su préstamo se quita |

**Verificación**

```bash
node --no-warnings --test ragnar/test/aceptacion/f08-dispatch.test.js
```

`dispatch.test.js` lo corre Opus al cerrar el plan (regla del usuario 2026-11-19: por fase, solo los tests de aceptación).

Hallazgo de la revisión de la Fase 5 que esta fase debe cubrir: `toolCallsDelLinaje` no devuelve `session_id` y `fueraDeFase` solo reinicia la carpeta de trabajo cuando cambia `cwd`. Los lanzamientos de un relanzamiento por 429 tienen la misma `cwd`, así que un `cd lib` del lanzamiento 1 se arrastra al 2 (`echo x > b.js` sale como `lib/b.js`). Llama a `fueraDeFase` una vez por lanzamiento (o por sesión raíz) y concatena `hechos` y `pistas`.

**Criterio de aceptación**

- [ ] Las 16 filas de la tabla.
- [ ] El Outcome de un exclusivo tiene los mismos campos que hoy más `teardown.modo`.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: lectura de `git status` con espacios y renombres
      (`-z`), y salida con código según el tipo de error (1 admisión, 2 uso).

**Must keep working**

- Un despacho sin `--archivos` en un worktree libre: mismo Outcome (más `teardown.modo`), mismo slot y el prompt de
  hoy más la marca: `ragnar/lib/dispatch.test.js`.
- `--intento 1` en un worktree sucio sin vivos y sin `--ajenos` sale con 2 con el mensaje de hoy: `ragnar/lib/dispatch.test.js`.
- El 429, el colgado, el timeout y el abortado: `ragnar/lib/dispatch.test.js`.
- El e2e de un despacho real con Hermes falso: `ragnar/test/e2e.test.js`.
- Impacto externo: `~/.config/opencode/commands/ragnar-fase.md` empieza a pasar `--archivos`/`--ajenos` en la Fase 12, mismo merge (decisión 20); el panel lee el Outcome JSON y no lee los campos nuevos; `rg -l "fueraDeFase|esperaCerrandoMs" C:/Users/TradeStars/AppData/Local/hermes/panel C:/Users/TradeStars/.claude/commands`.

**Mapa de impacto**

- Búsqueda: `rg -l "findDispatchLineage|releasePortSlot" ragnar/lib ragnar/bin ragnar/test panel/server`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `ragnar/lib/sessions.js:24` | linaje con marca (Fase 4) | sin cambio aquí | `ragnar/lib/sessions.test.js` |
| `ragnar/lib/sessions.test.js:1` | tests de sesiones | sin cambio | `ragnar/lib/sessions.test.js` |
| `ragnar/lib/worktree.js:549` | `releasePortSlot` (Fase 3) | se llama con `prestamo` | `ragnar/lib/worktree.test.js` |
| `ragnar/lib/worktree.test.js:1` | tests del registro | sin cambio | `ragnar/lib/worktree.test.js` |
| `ragnar/test/aceptacion/f03-registro.test.js` | aceptación de la Fase 3 | usa `releasePortSlot`; nada nuevo para esta fase | `ragnar/test/aceptacion/f03-registro.test.js` |
| `ragnar/test/aceptacion/f04-marca.test.js` | aceptación de la Fase 4 | usa `findDispatchLineage`; nada nuevo para esta fase | `ragnar/test/aceptacion/f04-marca.test.js` |

**Tests de aceptación** — `ragnar/test/aceptacion/f08-dispatch.test.js`

- `dispatch --archivos C:/x` sale con 2.
- Intento 1 con una ruta sucia que está en `--ajenos` se admite; con una que no, sale con 2 y el mensaje nuevo.
- Un compartible que escribió en un archivo ajeno trae ese hecho en `fueraDeFase.hechos`.
- El Outcome trae `teardown.modo`.
- Un `--archivos package.json` calcula `recurso` y lo pasa a `takePortSlot` (`recursoCompartido: "package.json"`, `compartible: false`).
- Un rechazo de admisión sale con 1 sin escribir el log de `runs/`, y el `runs/` de un despacho vivo con la misma fase
  e intento queda idéntico (hash antes y después).
- Un relanzamiento por 429 junta los ids de linaje de sus dos lanzamientos para `fueraDeFase`.
- `rutasSuciasFueraDeLote` con el fixture `R  b\0a\0 M c.txt\0` revisa `b`, `a` y `c.txt`.
- `esIgnorada` trata 128 como ignorada y lanza con 2.

Mutaciones a matar: partir la salida de `git status` por `\n` o sin `-z`; tomar solo el destino (o solo el origen) de
un renombre; no normalizar las rutas como D2 (`\`, mayúsculas, `./`); revisar `.ragnar/` como sucio; no dar por cubierto
`lib/x.js` con un préstamo que tiene `lib`; tratar 128 de `git check-ignore` como "no ignorada"; calcular `compartible`
después de pedir el préstamo; pedir un préstamo nuevo en el relanzamiento por 429; llamar a `teardown` sin el préstamo
propio; escribir el Outcome o crear `runs/` con `loanRefused`; usar solo los ids del último lanzamiento.

**No agregar:** el subcomando `prestamo` (Fase 9), una bandera `--compartible` o `--exclusivo` (se deduce de `archivos` y
del recurso compartido), escrituras de git (el chequeo del intento 1 solo lee: nada de `git add`, `stash` ni `clean`),
cambios a `buildPrompt` o `hermesEnv` (Fase 7) ni al registro (Fase 3).

**NO tocar:** `buildPrompt` y `hermesEnv` (Fase 7); `teardown.js`; `worktree.js`; el archivo de tests de aceptación.

**Modelo:** `sonnet` — cableado de 4 módulos en el flujo principal del despacho.

### Fase 9 — `ragnar prestamo tomar|soltar` y `worktree-release`/`remove` con despachos vivos

**Worktree:** `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo`
- **Grupo:** G5
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/bin/ragnar.mjs` (modificar: subcomando `prestamo`, `worktree-release` L423-436, `worktree-remove` L380-401)
  - `ragnar/lib/worktree.js` (modificar: solo `releaseWorktree` L961-977 y `removeWorktree` L1022-…)
  - `ragnar/lib/worktree.test.js` (modificar)
  - `ragnar/lib/dueno-cli.test.js` (modificar)

**Depende de:** Fases 3, 6 y 8. Comprobar: `rg -n "tipo = \"despacho\"" ragnar/lib/worktree.js` y `rg -n "soloSiCompleto" ragnar/lib/teardown.js`.

**Contexto que necesitas**

Un subagente de Claude que trabaja en un worktree con despachos (cupo lleno, escalada a sonnet, arreglo) necesita un
préstamo como el de un despacho, sin lanzar Hermes (spec D16, Q17 "b").

- `ragnar/lib/panel.js` L37-40: `panelOf` devuelve el panel de Claude Code dueño del proceso (`{ pid, startedAt }` o `null`).
- `takePortSlot({ stateDir, worktree, os, pid, now, archivos, compartible, recursoCompartido, tipo, vence, signal })` → `{ slot, ports, prestamo, esperaCerrandoMs }` (Fase 3).
- `teardown({ …, prestamo, soloSiCompleto })` → `{ modo, rechazado? }` (Fase 6).
- `readMeta(worktree)` da `compose`; `slotPorts(slot)` da los puertos.

Reglas:

- `prestamo tomar --worktree <abs> --archivos <a,b> [--ajenos <c,d>]`: valida como D2 (exit 2); calcula como `dispatch`
  (Fase 8) `recurso = tocaRecursoCompartido(worktree, archivos, { fs })` y `compartible = recurso === null`, y pasa
  `compartible` y `recursoCompartido: recurso` a `takePortSlot` (sin eso, el préstamo de un subagente que toca
  `package.json` entraría como compartible); sin panel arriba,
  exit 1 `prestamo tomar necesita correr bajo un panel de Claude Code`; corre la admisión con la espera (exit 1 con el
  mensaje de D5.4 o D8); el préstamo lleva `pid` = el del panel, `startedAt` = el que le da `takePortSlot` (la regla del
  mismo pid y el mismo ms vive en la Fase 3, criterio de aceptación sobre el +1 ms; aquí no se repite),
  `tipo: "subagente"`, `vence` = ahora + 90 min, `fase` e `intento` `null`. No ocupa cupo de Ragnar. Imprime JSON
  `{ prestamoId, slot, ports, compose, vence }`. No revisa el intento 1 limpio.
- `prestamo soltar --worktree <abs> --prestamo <id>`: corre `teardown` con ese préstamo (compartido o completo) y lo
  quita; si ya no estaba, exit 0 con `aviso: "el préstamo <id> ya no estaba"` y teardown sin préstamo propio.
- `worktree-release` y `worktree-remove`: con préstamo vivo o despacho en curso salen con 1 y
  `{ "released": false, "reason": "el worktree <w> tiene <n> despachos vivos (pids ...)" }` (o `removed: false`),
  y no tocan nada. La CLI les inyecta `teardown({ …, soloSiCompleto: true })` (hoy L397 y L433); en
  `ragnar/lib/worktree.js`, `releaseWorktree` (L961-977) y `removeWorktree` (L1033-1045) devuelven
  `reason: tornDown.rechazado` cuando el teardown trae `rechazado`, antes de la rama de hoy
  `"el teardown no quedó limpio"`. `~/.config/opencode/scripts/worktrees.js` L362-376 muestra `json.reason` al usuario, así
  que el mensaje tiene que ir ahí.

Código de hoy (`ragnar/lib/worktree.js` L961-972):

```js
export async function releaseWorktree({ worktree, stateDir, teardown }) {
  const tornDown = await teardown({ worktree });
  const warnings = Array.isArray(tornDown?.warnings) ? [...tornDown.warnings] : [];
  if (tornDown?.clean !== true) {
    return {
      released: false,
      reason: "el teardown no quedó limpio",
      residual: tornDown?.residual,
      ...
```

**Formatos de entrada**

- `prestamo <tomar|soltar>`: un solo positional (`COMMANDS.prestamo.positional: 1`); cualquier otro verbo, o ninguno,
  es error de uso (exit 2).
- `--worktree`: ruta absoluta y existente (como `dispatch`).
- `--archivos` y `--ajenos`: la lista de D2 de la Fase 1 (`parseListaArchivos` / `validarAjenos`): separada por `,`,
  recortada, sin absolutas, sin `..`, sin `*?[`; una entrada inválida es exit 2. `--ajenos` sin `--archivos` es exit 2.
  `soltar` no los recibe.
- `--prestamo`: el `prestamoId` que imprimió `tomar`, `<pid>-<startedAt>` (dos enteros positivos, `startedAt` en
  milisegundos, separados por un solo `-`; el mismo formato de `despachoId`). `abc`, `12`, `12-`, `-3` y `1-2-3` son
  exit 2.
- Panel: `panelOf(processes, selfPid)` da `{ pid, startedAt }` (`startedAt` en ms) o `null`; con `null`, `tomar` sale con 1.
- Salida: un solo objeto JSON en stdout, sin texto antes ni después (`~/.config/opencode/scripts/worktrees.js` lo parsea).

Tabla M3 (préstamo de un subagente, terreno M3), parametrizada en `dueno-cli.test.js`:

| Estado | Evento | Resultado |
|---|---|---|
| pidiendo | admisión ok | vivo, JSON impreso |
| pidiendo | admisión rechazada | exit 1 con el mensaje de D5.4; nada escrito (borde P143) |
| pidiendo | `cerrando` vivo | espera ≤5 min |
| pidiendo | sin panel | exit 1 |
| vivo | `soltar` | teardown con su préstamo, quitado |
| vivo | vence (90 min) | muerto; lo reclama la próxima admisión |
| vivo | el panel muere | muerto; reclamado |
| muerto | `soltar` | exit 0 con `aviso` |
| vivo | `worktree-release` | exit 1 con los pids |
| vivo | segundo `tomar` del mismo panel en el mismo ms | dos `prestamoId` distintos (el +1 ms lo decide `takePortSlot`, Fase 3; aquí solo se comprueba que `tomar` no lo rompa) |
| vivo, otro vivo no saliendo | `soltar` | teardown compartido |
| vivo, sin otro vivo ni despacho trabajando | `soltar` | teardown completo |
| dos préstamos del mismo panel | `soltar` de uno | quita solo el de ese `prestamoId` |
| esperando | vencen los 5 min | exit 1 `el worktree <w> está cerrando (pid <p>)` |

Mutaciones a matar: que `tomar` ocupe un lugar del cupo de Ragnar (`acquireSlot`); escribir el préstamo antes de la
admisión (un rechazo dejaría registro: P143); usar el pid del propio CLI en lugar del del panel; `vence` sin los 90 min
o relativo al `startedAt` y no a `now()`; que `soltar` quite todos los préstamos del panel y no el de su `prestamoId`;
que `soltar` de un id que ya no está salga con 1; dejar pasar `worktree-release` o `worktree-remove` con un despacho
vivo (o inyectar `soloSiCompleto` solo en uno de los dos); devolver `reason: "el teardown no quedó limpio"` cuando el
teardown trae `rechazado`.

**Interfaces**

```
ragnar prestamo tomar --worktree <abs> --archivos <a,b> [--ajenos <c,d>]
  → stdout { "prestamoId": "<pid>-<startedAt>", "slot": n, "ports": {…}, "compose": "ragnar-x", "vence": <ms> }
ragnar prestamo soltar --worktree <abs> --prestamo <pid>-<startedAt>
  → stdout { …resultado del teardown, "aviso"?: "el préstamo <id> ya no estaba" }
COMMANDS.prestamo = { values: ["worktree", "archivos", "ajenos", "prestamo"], booleans: [], positional: 1 }
// ragnar/lib/worktree.js
releaseWorktree({ worktree, stateDir, teardown }) // con tornDown.rechazado → { released: false, reason: tornDown.rechazado }
removeWorktree({ worktree, mainRef, stateDir, teardown, git }) // con tornDown.rechazado → { removed: false, reason: tornDown.rechazado }
```

**Qué hacer**

1. Subcomando `prestamo` con `tomar` y `soltar` como positional.
2. `worktree-release` y `worktree-remove`: la CLI inyecta `soloSiCompleto: true`; `releaseWorktree` y
   `removeWorktree` devuelven `reason: tornDown.rechazado` antes de la rama "el teardown no quedó limpio".
3. Tests de la tabla M3 con `panelOf` y procesos de mentira.

**Verificación**

```bash
node --no-warnings --test ragnar/test/aceptacion/f09-prestamo-cli.test.js
```

**Criterio de aceptación**

- [ ] Las 14 filas de la tabla M3.
- [ ] `prestamo tomar` no toma cupo de Ragnar (el cupo sigue en 5 con un préstamo de subagente vivo).
- [ ] `worktree-release` con un despacho vivo sale con 1 y no toca el registro.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: un comando que se corta a mitad (lo cubre el
      reclamo por pid muerto o `vence`).

**Must keep working**

- `worktree-release` y `worktree-remove` sin despachos: como hoy: `ragnar/lib/dueno-cli.test.js`.
- `dueno` y `worktree-adopt`: `ragnar/lib/dueno-cli.test.js`.
- El subagente de `cupo-lleno` sin despachos vivos trabaja igual, con un préstamo que solo le agrega slot y puertos: `ragnar/lib/worktree.test.js`.
- Impacto externo: `~/.config/opencode/commands/limpiar-worktrees.md` y `scripts/worktrees.js` llaman a `worktree-release`/`remove`; con despachos vivos ahora reciben exit 1 en lugar de un teardown que los mataba; `rg -l "worktree-release|worktree-remove" C:/Users/TradeStars/.claude/commands C:/Users/TradeStars/.claude/hooks C:/Users/TradeStars/.claude/scripts`.

**Mapa de impacto**

- Búsqueda: `rg -l "worktree-release|worktree-remove" ragnar/lib ragnar/bin C:/Users/TradeStars/.claude/commands C:/Users/TradeStars/.claude/hooks C:/Users/TradeStars/.claude/scripts`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `C:/Users/TradeStars/.claude/commands/ragnar-fase.md` | cierre del plan libera el worktree | exit 1 si queda un despacho vivo | `tests/ragnar-fase/f14-cierre.test.mjs` |
| `C:/Users/TradeStars/.claude/commands/limpiar-worktrees.md` | limpieza | exit 1 con despachos vivos | `ragnar/lib/dueno-cli.test.js` |
| `C:/Users/TradeStars/.claude/scripts/worktrees.js` | `limpiar` muestra `json.reason` | exit 1 y `reason` con los pids | `C:/Users/TradeStars/.claude/scripts/worktrees.test.js` |
| `C:/Users/TradeStars/.claude/scripts/worktrees.test.js` | su Ragnar falso responde `worktree-release`/`remove` | sin cambio | `C:/Users/TradeStars/.claude/scripts/worktrees.test.js` |
| `ragnar/lib/jobobject.js:7` | comentario que nombra `worktree-remove` | sin cambio | `ragnar/lib/jobobject.test.js` |

**Tests de aceptación** — `ragnar/test/aceptacion/f09-prestamo-cli.test.js`

- `prestamo tomar` bajo un panel falso imprime el JSON con `prestamoId`, `slot`, `ports`, `compose` y `vence`.
- `prestamo tomar` rechazado por choque sale con 1 y no escribe el registro.
- `prestamo tomar --archivos package.json` entra como no compartible: el préstamo guarda `recursoCompartido: "package.json"`.
- `prestamo soltar` de un id que no está sale con 0 y el `aviso` exacto.
- `worktree-release` con un préstamo vivo sale con 1 y los pids.

**No agregar:** un vencimiento configurable (`--vence`), reintentos de la espera, un `prestamo listar`, ni que `tomar`
revise el intento 1 limpio; el préstamo de un subagente nunca lanza Hermes.

**NO tocar:** `takePortSlot` y `teardown` (Fases 3 y 6); `dispatch` (Fase 8); `panel.js`; el archivo de tests de
aceptación.

**Modelo:** `sonnet` — CLI con concurrencia y 3 subcomandos que tienen que coincidir.

### Fase 10 — README de Ragnar y `SOUL.md` con las reglas nuevas

**Worktree:** `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo`
- **Grupo:** G5
- **Tipo:** docs
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/README.md` (modificar)
  - `SOUL.md` (modificar)

**Depende de:** Fases 2, 7 y 8 (lo descrito tiene que existir). Comprobar: `rg -n "archivos" ragnar/bin/ragnar.mjs`.

**Contexto que necesitas**

`SOUL.md` (raíz de hermes, `688328b`) es el rol de Ragnar. Cambios (spec D18 y D22), por líneas:

- L16-21 ("Tests al final … Opus prueba los mutantes después.") → `- Tests (regla del usuario, 2026-11-18): implementas la fase completa sin correr tests en el medio. Al terminar corres UNA vez solo el archivo del bloque "Tests de aceptación" de la fase (si no lo tiene y no es de docs, su Verificación). Si algo sale rojo, lo arreglas y corres solo eso hasta verde. No corres la Verificación, ni otros tests, ni el typecheck, ni mutantes, ni el navegador. No entregas HECHO con un rojo. Esto manda sobre el Strict TDD y sobre los pasos del plan que piden correr tests en el medio.`
- línea nueva tras esa: `- Todo test lo corres con node "<ragnar>/bin/ragnar.mjs" tests --worktree "<tu carpeta>" --cmd "<comando>" y con terminal(timeout=1800): otro despacho puede estar corriendo tests en la misma carpeta y la base de test es una sola.`
- L26-27 ("Corres solo los tests y validaciones de la Verificación…") → `- Nunca corres la suite completa: corre una sola vez, en main, antes de un deploy, y la corre Opus.`
- L28-33: queda la búsqueda con `rg`, la lectura y "cambias el diseño o lo reportas"; el final ("Sus tests NO los corres … 16 minutos.") pasa a `Sus tests corren al cerrar el plan (verificación completa).`
- `## Validación visual` (L56-68) sale entero, salvo la última línea ("Tu ESTADO: HECHO es tu reporte, no el veredicto: Opus decide si la fase terminó."), que pasa a la sección de arriba.
- `## Cuando arreglas hallazgos`: L75-77 (`## Must keep working` antes de tocar código) sale; L79-81 queda sin "Si la causa es solo visual, guardas la captura de antes." y suma `Una causa solo visual no lleva test ni captura: dilo en el reporte.`; L84-85 (plataforma, tema o breakpoint) sale; L86-88 (tests de la fase y de los archivos tocados tras cada causa) pasa a `Después de cada causa corres solo el test que la reproduce.`

`ragnar/README.md`: documentar `dispatch` (`--archivos`, `--ajenos`, marca, `fueraDeFase`, `teardown.modo`,
`esperaCerrandoMs`, sin `--mutantes-*`), `teardown` (modos completo y compartido; hoy L196 y L341), `prestamo
tomar|soltar`, `tests` y los campos nuevos de `worktree-list`. Mismo estilo que las secciones de hoy.

**Interfaces**

- ninguna — documentación de interfaces que ya existen (Fases 2, 7, 8 y 9).

**Qué hacer**

1. Aplicar los cambios de `SOUL.md` con los textos exactos.
2. Agregar al README una sección por subcomando nuevo y actualizar `dispatch` y `teardown`.

**Verificación**

```bash
rg -n 'ragnar.mjs" tests --worktree "' SOUL.md
rg -n "prestamo tomar" ragnar/README.md
```

**Criterio de aceptación**

- [ ] `SOUL.md` no trae "Validación visual", "capture_screenshot" ni "Opus prueba los mutantes".
- [ ] `SOUL.md` trae la línea del candado con `terminal(timeout=1800)`.
- [ ] El README documenta `tests`, `prestamo tomar|soltar`, `--archivos`, `--ajenos` y `teardown.modo`.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: un texto que contradice a otro del mismo
      documento (revisar que ninguna línea vieja siga pidiendo la Verificación completa).

**Must keep working**

- La regla de no tocar archivos fuera de la fase y de no commitear sigue en `SOUL.md` (revisión de lectura; fase de docs).
- Impacto externo: `SOUL.md` lo lee todo Hermes del perfil al arrancar, recién desde el merge (decisión 20); `rg -l "SOUL.md" C:/Users/TradeStars/.claude/commands C:/Users/TradeStars/.claude/docs`.

**Mapa de impacto**

- Búsqueda: `rg -l "SOUL.md" ragnar/lib ragnar/bin C:/Users/TradeStars/.claude/commands C:/Users/TradeStars/.claude/docs`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `C:/Users/TradeStars/.claude/commands/ragnar-fase.md` | cita el rol de Ragnar | sus citas se actualizan en la Fase 12 | `tests/ragnar-fase/f12-despacho.test.mjs` |
| `C:/Users/TradeStars/.claude/commands/ragnar-semanal.md:65` | el análisis semanal propone reglas para `SOUL.md` | sin cambio: solo nombra la ruta | ninguno — solo cita la ruta del archivo |
| `C:/Users/TradeStars/.claude/docs/contrato-arreglo.md:5-6` | dice que Ragnar recibe la Parte B en su `SOUL.md` ("Cuando arreglas hallazgos") | el archivo no se edita (decisión 18; spec D19 L527): L5-6 sigue siendo verdad porque la sección queda en `SOUL.md`, más corta (salen sus pasos de Must keep working, captura de antes, plataforma/tema/breakpoint y tests tras cada causa); lo que manda sobre la Parte B llega por el header del despacho y el brief del arreglo (Fases 12 y 13, frase ancla 10 de la Fase 13) | `tests/ragnar-fase/f13-revision-arreglos.test.mjs` |
| `C:/Users/TradeStars/.claude/docs/plan-rondas-arreglo.md:23` | plan viejo de rondas de arreglo: dice que Ragnar recibe la Parte B en `SOUL.md` (L205 y L518) | sin cambio: es un plan ya ejecutado y su regla de hoy sigue valiendo fuera de este ciclo | ninguno — solo cita la ruta del archivo |
| `C:/Users/TradeStars/.claude/docs/plan-harness-ragnar.md:1146` | plan viejo del harness: la Fase 9 escribió la sección `## Validación visual` de `SOUL.md` | sin cambio: histórico; la sección sale de `SOUL.md` en esta fase por la regla del usuario del 2026-11-18 | ninguno — documento histórico |
| `C:/Users/TradeStars/.claude/docs/superpowers/specs/2026-10-23-harness-ragnar-design.md:16` | diseño del harness: nombra `SOUL.md` como lo que el análisis semanal cambia | sin cambio: solo nombra la ruta | ninguno — documento histórico |

**No agregar:** reglas que no estén en spec D18, D19 y D22, texto sobre cómo corre Opus el cierre (es de `ragnar-fase.md`),
una sección nueva en `SOUL.md`, ni nada sobre los flags `--mutantes-*` en el README salvo decir que salieron de
`dispatch`.

**NO tocar:** el resto de `SOUL.md` (identidad, reglas de archivos, commit, puertos); el código;
`C:/Users/TradeStars/.claude/docs/contrato-arreglo.md`.

**Modelo:** `sonnet` — dos documentos con textos exactos y criterio para el README.

### Fase 11 — Conexión: tres despachos en el mismo worktree, de punta a punta

**Worktree:** `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo`
- **Grupo:** G5
- **Tipo:** conexion
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/fixtures/fake-hermes.mjs` (modificar)
  - `ragnar/test/e2e.test.js` (modificar)

**Depende de:** Fases 8, 9 y 10 commiteadas. Comprobar: `git -C C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo log --oneline -12`.

**Contexto que necesitas**

`ragnar/test/e2e.test.js` arma un sandbox (L94-280: repo temporal, `state.db` temporal y un Hermes falso copiado de
`ragnar/fixtures/fake-hermes.mjs`, con `RAGNAR_STATE_DIR`, `HERMES_STATE_DB`, `HERMES_BIN`, `RAGNAR_POLL_MS` en el
entorno, L21) y corre el CLI real (`CLI`, L16). El Hermes falso escribe su sesión en el `state.db` temporal. Esta fase
conecta las piezas de las Fases 1-9 en un escenario real de procesos: el Hermes falso guarda el prompt completo como
primer mensaje `user` (así la marca llega a la sesión) y puede quedarse vivo N ms o escribir un archivo pedido por
variable de entorno.

**Formatos de entrada** (medidos en el código de hoy y en la decisión 21, no se repiten):

- El `state.db` del sandbox (`e2e.test.js` L259-261) trae `sessions` completa pero `messages` solo con
  `(id, session_id, timestamp)`: no tiene `role`, `content` ni `tool_calls`. Esta fase le agrega esas tres columnas
  (`role TEXT, content TEXT, tool_calls TEXT`) en el `CREATE TABLE` del sandbox; `sessions.js` ya lee sin ellas
  los `state.db` viejos, así que los demás tests no cambian.
- Un mensaje del Hermes falso: `role = 'user'`, `content = <el prompt completo de -z>` (el primero de la sesión); y para
  el despacho que escribe, un mensaje `role = 'assistant'` con `tool_calls` =
  `[{"function":{"name":"write_file","arguments":"{\"path\":\"<ruta>\",\"content\":\"x\"}"}}]` (la forma de la
  decisión 21: `arguments` es un JSON **en texto**) y el archivo escrito de verdad en el worktree.
- `FAKE_HERMES_HOLD_MS`: entero en milisegundos, `>= 0`; ausente o no numérico, el 1000 de hoy. `FAKE_HERMES_WRITE`:
  ruta relativa al worktree (`--in`), sin absolutas ni `..`; ausente, no escribe nada.
- El Hermes falso de hoy usa `id = "fake-" + Date.now()` y escribe un solo `grandchild.pid` junto al script: tres
  despachos lanzados a la vez chocan en las dos cosas. El `id` pasa a `fake-<Date.now()>-<process.pid>`, y cada uno
  además escribe `grandchild-<process.pid>.pid` (el `grandchild.pid` de hoy se mantiene para los tests que lo leen).
- `runCli` del e2e es `spawnSync` (L405-415): bloquea y no puede lanzar tres `ragnar dispatch` a la vez. Se agrega
  `runCliAsync(sandbox, args, { env })` con `spawn` y las mismas guardias (`assertSafeEnv`, `assertNoRealSlotTaken`),
  que resuelve `{ status, stdout, stderr, json }`.

**Interfaces**

- `fake-hermes.mjs`: lee `FAKE_HERMES_HOLD_MS` (ms que se queda vivo) y `FAKE_HERMES_WRITE` (ruta relativa que
  escribe con una tool call `write_file` en su sesión). Sin ellas, como hoy.

**Qué hacer**

1. `fake-hermes.mjs`: guardar el prompt como primer mensaje `user`; las dos variables; el `id` y el `.pid` por proceso.
2. `e2e.test.js`: las tres columnas de `messages`, `runCliAsync` y el escenario de abajo.

Escenario (terreno M1, de punta a punta): tres `ragnar dispatch --archivos` disjuntos lanzados a la vez en el mismo
worktree; los tres se admiten con slots distintos; un cuarto sale con 1 por el tope; el primero que termina hace
teardown compartido y los otros dos siguen vivos; el último hace teardown completo; cada Outcome lee su propia sesión
(por la marca); uno que escribe un archivo de otro trae ese hecho en `fueraDeFase`; dos `ragnar tests` en ese worktree
no se cruzan.

**Verificación**

```bash
node --no-warnings --test ragnar/test/e2e.test.js
node --no-warnings --test ragnar/test/aceptacion/f11-conexion.test.js
```

**Criterio de aceptación**

- [ ] Los 7 puntos del escenario.
- [ ] Nada queda vivo al terminar el test (sin procesos ni registros de `dispatches/`): se comprueba con los
      `grandchild-<pid>.pid` de cada despacho.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: tests de procesos reales que dejan huérfanos.

**Must keep working**

- El e2e de hoy de un despacho: `ragnar/test/e2e.test.js`.
- El cupo de 5: `ragnar/lib/dispatch.test.js`.
- Impacto externo: ninguno — solo tests y su fixture (`rg -l "fake-hermes" C:/Users/TradeStars/AppData/Local/hermes/ragnar/test C:/Users/TradeStars/AppData/Local/hermes/ragnar/lib`).

**Mapa de impacto**

- Búsqueda: `rg -l "fake-hermes" ragnar/test ragnar/lib ragnar/bin`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `ragnar/test/e2e.test.js:23` | sandbox del e2e | usa las variables nuevas | `ragnar/test/e2e.test.js` |
| `ragnar/lib/dispatch.test.js:859` | tests del despacho con su propio Hermes falso en una carpeta temporal | sin cambio: no usa el fixture | `ragnar/lib/dispatch.test.js` |
| `ragnar/test/aceptacion/f08-dispatch.test.js` | aceptación de la Fase 8 | escribe su propio Hermes falso; no usa el fixture | `ragnar/test/aceptacion/f08-dispatch.test.js` |
| `ragnar/test/aceptacion/f11-conexion.test.js` | aceptación de esta fase (escrita después del plan) | usa el fixture | `ragnar/test/aceptacion/f11-conexion.test.js` |

**Tests de aceptación** — `ragnar/test/aceptacion/f11-conexion.test.js`

- Tres despachos compartibles disjuntos en el mismo worktree se admiten y terminan con Outcome propio.
- El cuarto sale con 1 por el tope.
- El primero en terminar tiene `teardown.modo: "compartido"` y el último `"completo"`.
- Cada Outcome trae el `sessionId` de su propia sesión.
- Un despacho que escribe un archivo de otro trae ese hecho en `fueraDeFase.hechos`.

Mutaciones a matar (el escenario tiene que fallar si el código las trae): dos despachos con el mismo slot; no guardar o
no leer la marca (cada Outcome tomaría la sesión del más nuevo y dos `sessionId` serían iguales); que el teardown del
primero baje el compose o mate a los otros dos; que el último haga teardown compartido (quedaría el stack arriba); un
`ragnar tests` sin candado (dos corridas con un `--cmd` que anota `inicio` y `fin` con la hora y espera 1 s se
solaparían); que el cuarto despacho se admita.

**No agregar:** subcomandos ni flags de Ragnar, esperas fijas mayores de 5 s (se espera por el estado: el registro, el
Outcome o `kill(pid, 0)`), ni tests que listen procesos fuera del sandbox.

**NO tocar:** `ragnar/lib/` y `ragnar/bin/` (si el escenario falla por el código, se reporta con la evidencia para un
arreglo de la fase dueña); el archivo de tests de aceptación.

**Modelo:** `sonnet` — tests de procesos reales con tiempos y limpieza.

### Fase 12 — `ragnar-fase.md`: despacho de hasta 3 por worktree, préstamos, candado, handoff y "Terminada"

**Worktree:** `C:/Users/TradeStars/.claude/.worktrees/sesiones`
- **Grupo:** G6
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `commands/ragnar-fase.md` (modificar: §3, §4a, §4.1-4.3 de "The steps", §5, Rules, y una sección nueva "Finished and discarded phases")

**Depende de:** Fase 11 (el motor existe). Comprobar: `rg -n "prestamo" C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo/ragnar/bin/ragnar.mjs`.

**Contexto que necesitas**

`commands/ragnar-fase.md` es el orquestador (un prompt en inglés que Opus sigue). Las citas son de `ca7e4f2`; las del
spec son de `2afc493`, y desde L318 están 3 líneas más abajo en `8ed15cf`. El spec completo está en el worktree de
hermes: `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo/ragnar/docs/spec-despachos-paralelos.md`
(D10, D16, D17, D18, D21, D22). Esta fase escribe esas decisiones en el orquestador, en inglés.

Lugares (en `ca7e4f2`):
- L117 "**One Ragnar per worktree, at most 4 per Claude instance.**" y Rules L600 "one per worktree (you enforce it)".
- L122-132: `--mutantes-archivos` / `--mutantes-tests` en el despacho.
- L139-140 "While Ragnar works in a worktree, Opus does not edit it"; L144-146 `--intento 1`; L147-149 `cupo-lleno`;
  L163-166 "one Ragnar per worktree, and the next one builds on the commit of the previous".
- §4a L172-194 (handoff; L177-178 lo que exige; L179-181 status/diff; L185-187 `Depende de`; L189-191 "judged in the foreground").
- "The steps" paso 2 (L232-244; la viñeta de L238-239 "Read `autorrevision` first" sale: el Outcome ya no trae `autorrevision`, Fase 7); §5 L276-306 (commit; L282-283 "never commits while Ragnar works"; gate L286-289).

Frases ancla que el test de aceptación exige **literales** (el resto del texto lo redactas tú siguiendo el spec):

1. `up to 3 dispatches per worktree with --archivos, at most 4 per Claude instance`
2. `every dispatch to a worktree with live dispatches or open phases carries --archivos and --ajenos`
3. `$R prestamo tomar --worktree` y `$R prestamo soltar --worktree` y `timeout of at least 360000 ms`
4. `$R tests --worktree` (baseline, rojo de los tests de aceptación antes del intento 1, y la línea del header de contrato de todo subagente que implementa)
5. `abierta <fase|arreglo|subagente> <id>`
6. (P143) `If the dispatch or the prestamo tomar exits 1, leave the ledger as it was before launching and delete its .ragnar/status-<trabajo>-<ms>` y `the subagent's abierta line is written after prestamo tomar exits 0`
7. `git stash push --include-untracked -m "ragnar <trabajo> <ms>" -- <rutas>` y `never run the stash with no paths`
8. `git add -- <the phase's files>` y `git commit -m <msg> -- <the phase's files>`
9. `the implementer runs only the phase's acceptance test file` y `Opus runs no Verificación per phase: the phase's tests, its callers'
   tests and the mutants run once, at close (section 11)`
10. `## Finished and discarded phases` (sección nueva, canónica, spec D21) con:
    - `A phase is finished when it is committed or discarded; a fix is joined when it is merged into the principal or left as arreglo abierto.`
    - (P145) `the connection phase of a group with a discarded phase is not dispatched and is discarded too`
    - (P150) `a phase whose Depende de names a discarded phase is not dispatched and is discarded too`
    - (P147) `the phase that goes alone waits until the earlier phases of the order are finished`
    - (P148) `the phases waiting on a fix of an Interfaces literal go out once that fix is joined`
    - (P146) `If that cause already has a pending, live or open fix` (sin "in review")
    - `Only a red caused by code from before the plan stops the line; a red whose cause a phase not yet dispatched depends on holds that phase until its fix is joined (section 5b).`

Frases que el test exige **ausentes**: `One Ragnar per worktree`, `one per worktree (you enforce it)`,
`--mutantes-archivos`, `--mutantes-tests`, `judged in the foreground`, `never commits while Ragnar works`,
`Opus does not edit it`, `autorrevision`, `Opus's own \`Verificación\` run, the mutants`, `run the tests of every file the lane changed`,
`the tests of every file the group changed`.

**Tabla de eventos de la Fase 12 (recorridos R1, R2, R4, R5, R7; terreno M1, M4 y la fila `implementando` de M6)** — cada fila es una frase que el test de aceptación exige literal (las celdas `imposible` del terreno no llevan frase):

| Paso del recorrido o evento del terreno | Frase literal |
|---|---|
| R1.2 lote | `the baseline and the acceptance tests of every phase of the batch run before the first dispatch of the batch, and the batch goes out in the same turn` |
| R1.5 recurso compartido | `a phase that touches a shared resource splits the batch: the earlier phases go out together, then it goes alone, then the rest together` |
| R1.6, M1 admisión rechazada | `an exit 1 from admission is not an attempt: wait for a live dispatch of that worktree to end and dispatch it again` |
| R2.1 handoff | `the handoff runs git status and git diff with -- <the phase's files>` |
| R2.3 verde | `hand off, commit and dispatch phase N+1 in the same turn` |
| R2.6, M6 aceptación roja por una fase commiteada | `aceptación pendiente fase N` |
| R4.2, M6 baseline rojo por una fase commiteada (Engram #7797) | `a baseline red whose cause is a committed phase holds that dispatch until that cause's fix is joined` |
| R4.2, M6 baseline rojo por una fase viva o abierta | `baseline pendiente fase N: <test>` |
| R4.1, M4 rojo de otra fase en sus archivos | `a red caused by another phase's files does not count as an attempt` |
| R4.4 despacho que tocó lo ajeno | `one retry that does not spend an attempt, with the damaged path and the fact named in the brief` |
| R4.5 archivo ajeno dañado | `git checkout -- <archivo>` |
| R4.5 pregunta | `one single question per file` |
| R5.2, M6 se descarta una fase con test commiteado | `removes its committed acceptance test by paths, in a separate commit` |
| R7.8, P143 status base | `.ragnar/status-<trabajo>-<ms>` |
| M1 `index.lock` al commitear | `if git add, git commit or git stash hits index.lock, retry once after 2 s` |
| M4 intento 1 con un subagente abierto | `pass every open subagent's files and its new paths in --ajenos` |
| M4 `prestamo soltar` | `after prestamo soltar, add the new unowned paths to its abierta line; with a Ragnar dispatch live in that stretch, wait for its Outcome first` |
| M4 commit con despachos vivos | `with live dispatches, compare the diff you judged before committing` |
| M4 veredicto falla | `a rejected open work keeps its abierta line and its files stay in --ajenos until its retry` |
| M4 contexto perdido | `after a /clear or a compaction, read the files of open work from the abierta lines of the ledger` |
| M4 reintento o escalada | `a retry or an escalation carries its own files in --archivos and the other open phases in --ajenos` |
| M4 préstamo vencido | `an expired loan's files count only when they go in --ajenos` |
| M6 carril con una fase descartada | `a lane with a discarded phase is joined with its committed phases` |
| M6 grupo con una descartada o un `arreglo abierto` | `a group's gate counts a discarded phase as finished and an arreglo abierto as joined` |


**Interfaces**

- ninguna — documento del orquestador; los comandos que cita ya existen (`ragnar dispatch --archivos --ajenos`,
  `ragnar prestamo tomar|soltar`, `ragnar tests`, `ragnar teardown` con `modo`).

**Qué hacer**

1. Reescribir los lugares de arriba con las reglas de spec D10, D16, D17, D18 (handoff y header de subagentes), D21
   (sección nueva) y D22, incluyendo las frases ancla literales.
2. Borrar las frases ausentes.
3. Releer el archivo entero buscando otra frase que contradiga las nuevas (`rg -n "foreground|one Ragnar|K\+1"`) y
   corregirla con la misma regla.

**Verificación**

```bash
node --no-warnings --test tests/ragnar-fase/f12-despacho.test.mjs
```

**Criterio de aceptación**

- [ ] Las 10 frases ancla están, literales.
- [ ] P143, P145, P146, P147, P148 y P150 tienen su frase.
- [ ] Las 24 frases de la tabla de eventos de la Fase 12, literales (cubren M4 y la fila `implementando` de M6).
- [ ] Las 11 frases ausentes no están.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: una regla dicha en dos lugares con palabras
      distintas (usar la sección canónica y citarla).

**Must keep working**

- El hook que exige el header de contrato en un despacho de arreglo sigue reconociendo el header: `hooks/fix-round-rules.test.js`.
- La guardia de worktrees sigue leyendo `worktree-list`: `hooks/worktree-guard.test.js`.
- Impacto externo: `/ragnar-fase` es el único lector; el cambio entra a `main` junto con hermes (decisión 20); `rg -l "ragnar-fase" C:/Users/TradeStars/.claude/commands C:/Users/TradeStars/.claude/hooks C:/Users/TradeStars/.claude/docs`.

**Mapa de impacto**

- Búsqueda: `rg -l "One Ragnar per worktree" commands hooks C:/Users/TradeStars/AppData/Local/hermes/ragnar/lib C:/Users/TradeStars/AppData/Local/hermes/ragnar/bin`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `commands/ragnar-fase.md` | regla vieja | se reemplaza (archivo de la fase) | `tests/ragnar-fase/f12-despacho.test.mjs` |
| `commands/ragnar-fase.md:239` | paso 2 de "The steps": "Read `autorrevision` first" (lee `enLineasCambiadas` del Outcome) | la viñeta sale entera: el Outcome ya no trae `autorrevision` (Fase 7) y la palabra pasa a las frases ausentes | `tests/ragnar-fase/f12-despacho.test.mjs` |

**Tests de aceptación** — `tests/ragnar-fase/f12-despacho.test.mjs`

- `commands/ragnar-fase.md` contiene cada una de las 10 frases ancla.
- Recorre la tabla de eventos de la Fase 12: cada frase literal está en `commands/ragnar-fase.md` (un caso por fila).
- No contiene ninguna de las 11 frases ausentes.
- La sección `## Finished and discarded phases` existe y contiene las frases de P145, P146, P147, P148 y P150.
- Contiene la frase de P143.
- Contiene `$R tests --worktree` en el baseline y en el header de contrato de los subagentes.

**No agregar:** una regla que no esté en spec D10, D16, D17, D18, D21 o D22; una segunda redacción de una regla que ya
vive en `## Finished and discarded phases` (se cita esa sección); las reglas de revisión, arreglo o cierre (Fases 13 y
14); ni un recorrido nuevo que el spec no tenga.

**NO tocar:** los pasos 4 y 7 de "The steps" (Fase 13); §4b, §5b, §6, §7, §9, §10, §11 y §12 (Fases 13 y 14); `docs/contrato-arreglo.md`; los hooks; el archivo
de tests de aceptación.

**Modelo:** `sonnet` — reescritura de un prompt largo con reglas que tienen que coincidir con el spec.

### Fase 13 — `ragnar-fase.md`: revisión que solo lee el diff, arreglos en el carril de arreglos y registro que cuenta la ronda

**Worktree:** `C:/Users/TradeStars/.claude/.worktrees/sesiones`
- **Grupo:** G7
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `commands/ragnar-fase.md` (modificar: de "### The steps" solo los pasos 4 y 7; §4b; §5b; §6; §7; §9 párrafos 2 y 3; §10; de §12 solo el punto 7 y el párrafo de la pregunta `¿Se la paso a …?`)

**Depende de:** Fase 12. Comprobar: `rg -n "## Finished and discarded phases" commands/ragnar-fase.md` y
`rg -n "a fix is joined when it is merged into the principal" commands/ragnar-fase.md` (las dos con salida).

**Contexto que necesitas**

`commands/ragnar-fase.md` es el orquestador: un prompt en inglés que Opus sigue. Las decisiones que esta fase escribe
son del usuario, del 2026-11-19, y mandan sobre el spec (`ragnar/docs/spec-despachos-paralelos.md` D19, que decía
"arreglo en el mismo worktree"):

- **Engram #7797.** Por fase: tests de aceptación (sonnet los escribe, Opus verifica el rojo); Ragnar implementa y
  corre solo la aceptación; handoff de minutos → commit → despacho de la fase siguiente; veredicto en segundo plano,
  que es la revisión task-high leyendo el diff. Los arreglos van al **carril de arreglos** (`<slug>-arreglos`), nunca
  al worktree donde trabaja Ragnar. El carril arranca en el HEAD del principal, toca solo archivos de la fase
  entregada (si choca con la fase en curso, espera) y entra al principal entre fases (ff o merge), nunca con Ragnar
  adentro. **Excepción:** si el error rompe la línea base de la fase siguiente, ese arreglo entra antes de
  despacharla.
- **Engram #7800.** Los mutantes no corren por fase: corren una vez al final del plan, en el carril (Fase 14).
- **Engram #7804.** Por fase no corren suites, ni tests de llamadores, ni línea base pesada, ni mutantes. Un arreglo
  solo frena el plan si la revisión encuentra una rotura de la que depende la fase siguiente.
- **Registro.** El registro de Engram de un intento sale `falló` si su revisión manda una ronda de arreglo.

Qué de esto **ya dice** el archivo hoy y se conserva (citas de `ca7e4f2`, igual a `ee8aa4d` en este archivo; la Fase 12
mueve las líneas, así que se ubica todo por encabezado):

- §5b paso 3: el carril `<slug>-arreglos`, creado con `--base <sha of the principal HEAD>`, su base de test propia
  (`<name>_arreglos_test`), su índice de Redis propio, "It holds one fix at a time" y
  `git -C <lane> checkout --detach <sha of the principal HEAD>` antes de cada arreglo. **Se copia tal cual.**
- §5b paso 4: la unión con `git -C <principal> merge --no-edit <sha of the lane HEAD>` y la regla del conflicto
  ("A conflict is never resolved by hand: abort the merge, bring the lane to the principal's HEAD and dispatch the
  fix again on top of it, as one more attempt"). **Se conserva**; sale el párrafo de los tests después de unir.
- §5b paso 6: `arreglo en principal: sin cupo de carril`. **Se conserva**, ahora solo en un hueco entre fases.
- §9 párrafo 2: "A review finding that sends a fix round makes attempt `k` `falló`". **Se conserva la regla**; cambia
  `attempt k+1` por el próximo intento libre y se extiende a la revisión de un arreglo.

Qué **contradice** las decisiones y cambia:

- §4b entero (L195-214): manda a Opus a correr su `Verificación`, los tests de los llamadores, `$R mutantes`, los
  mutantes dirigidos y las capturas en segundo plano, y corre mutantes "in the fix lane of section 5b, checked out at
  phase N's commit" (L203). Todo eso pasa al cierre (Fase 14). El texto de la guardia del script de mutantes (L206-210,
  `git diff --quiet`, `ps -ef | rg <script>`, Engram #7778) **no se pierde**: la Fase 14 lo pega en §11.
- "The steps" paso 4 (L253-254, "render it yourself") y paso 7 (L259-263, Opus vuelve a correr los comandos que
  fallaron): son tests y capturas de Opus por fase. El paso 2 lo reescribe la Fase 12.
- §5b paso 3, viñeta del resultado (L334-335): "goes through the verdict of section 4 in the lane" sin decir que es
  solo handoff + lectura; `--intento <k+1>` (L331).
- §5b paso 4 (L336-344): "The tests of every file the fix touched, plus those of every phase committed since N, run
  right after"; "A fix a sonnet subagent made in the principal itself" (un arreglo en el worktree donde trabaja
  Ragnar); la unión "in the next handoff" sin exigir que el principal no tenga despachos vivos (con la Fase 12 hay
  hasta 3 por worktree).
- §5b paso 5 (L345-346): no tiene la excepción de la línea base.
- §5b paso 7 (L350-352): limpia el carril al unir el último arreglo; ahora el carril sigue hasta el cierre, porque
  los mutantes y los arreglos del cierre corren ahí.
- §6 (L354-370): `--intento <K+1>` y el stash sin rutas (`git -C <w> stash push --include-untracked -m
  "ragnar-fase-<N>-descartado"`), que la Fase 12 reemplazó por la forma única con rutas.
- §7 (L372-385): no tiene la rama del arreglo (pregunta, brief nuevo desde la causa raíz, `arreglo abierto`).
- §9 L400-408: "attempt `k+1`" y "attempt K+1 … count from K+1".
- §10 (L446-450): "every review and fix of those phases is merged (section 5b)".
- §12 punto 7 (L568-571): `--intento <K+1>` "in that same worktree". §12 párrafo de la pregunta (L580-583): el
  subagente del sí no toma préstamo. Ojo: el plan envoltorio vive en `.ragnar/plan-<task-id>.md`, y `.ragnar/` no se
  commitea, así que el carril no lo tiene hasta que Opus lo copia.

`commands/plan-fases.md` L83-91 (viñeta **Revisión**) y `docs/planning-and-execution.md` L68-70 y L124-126 ya dicen
"fixed in parallel in the fix lane … (`/ragnar-fase` section 5b)": son correctos con #7797 y **no se tocan**.

**Texto exacto que escribe esta fase**

Cada bloque reemplaza entero lo que hoy hay entre su encabezado y el siguiente (o el paso numerado que se indica).
El texto va tal cual: las frases ancla de abajo son subcadenas de estos bloques.

*(a) "The steps", paso 4 — reemplaza el paso 4 entero:*

```markdown
4. UI phases: nothing is rendered during the plan; the UI is validated at close (section 11 step 1). Nobody saves
   captures per phase.
```

*(b) "The steps", paso 7 — reemplaza el paso 7 entero:*

```markdown
7. From attempt 2 on, the implementer runs the acceptance file and the test of each cause that the feedback names;
   Opus re-runs none of them during the plan. A cause that comes back in the implementer's pasted output is
   `repetido`: say so in the feedback, and write the next feedback from its root cause
   (`systematic-debugging`), not by repeating the symptom. Before that feedback is dispatched, an opus
   reviewer approves it as a fix plan (contract Part A step 7).
```

*(c) §4b — reemplaza desde `### 4b.` hasta `### The steps` (sin incluirlo):*

```markdown
### 4b. Background verdict — after the next dispatch

The background verdict reads the diff; it runs no tests, no mutants and no screenshots (user rules, 2026-11-19,
Engram #7800 and #7804). It is step 3 below (the full diff read and the `Interfaces` literals) plus the adversarial
review of section 5b, both launched right after the next dispatch and running while that phase is implemented. The
phase's `Verificación`, the tests of its callers, the `## Must keep working` tests, `$R mutantes`, the targeted
mutants and the UI captures run once for the whole plan, at close (section 11 steps 1-2), never per phase and never
per fix.

A finding of that reading is a finding of phase N. It does not stop the line: it goes into a fix brief and the fix
lane exactly as a review finding does (section 5b). The ledger says `veredicto fase N: <cause>`. The reading also
gets the `arreglo pendiente` lines of the ledger: a phase that uses what a pending fix changes enters that fix's
## Must keep working, and if the fix would break that phase, that is one more finding against the fix's brief.
```

*(d) §5b — reemplaza desde `## 5b.` hasta `## 6.` (sin incluirlo):*

```markdown
## 5b. Background review and fix lane (user rules, 2026-11-16 and 2026-11-19)

The review of a phase and the fix it asks for run beside the implementation, never in front of it. This holds in
both harness modes, with Ragnar or with only sonnet. A fix runs in the fix lane, never in a worktree where a phase is
being implemented (Engram #7797): the principal is where the phases run, and nobody else writes there while they do.

1. **Review.** After the commit of phase N, one read-only `task-high` (opus) agent, described
   `Review: fase N <slug>`, with `run_in_background: true`, reviews `git -C <principal> diff <sha before N>..<sha
   of N>` against the phase, the spec, `~/.config/opencode/instructions/fallas-recurrentes.md`, the contract section `## Reviewer`
   and the `arreglo pendiente` lines of the ledger. It reads the diff and runs no test. It never edits a worktree.
   Its findings go through the stop rule (step 8 of The steps): Minor and everything under the bar go to the ledger
   and close the phase.
2. **Fix brief.** A Critical or Important finding gets a brief written per contract Part A (root cause, blast
   radius, `## Must keep working`, the phases committed since N included) and approved once by that same reviewer
   (`Plan revisado: aprobado`). The ledger gets `arreglo pendiente fase N: <hallazgo> — <archivos>`. A fix touches
   only the files of the phase it fixes and the test of each cause; a brief that needs a file of another phase is
   split, one fix per phase. The brief names the path of the test that reproduces each cause and carries this line:
   `this brief overrides Part B steps 0, 1, 2 (the visual part), 4 and 5 of the fix contract and the fixer's
   SOUL.md`. The fixer runs only the test of each cause, through `$R tests --worktree <lane>`, and renders nothing.
   Meanwhile the principal keeps implementing.
3. **Fix lane.** One extra worktree of the repo, `<slug>-arreglos`, made with
   `$R worktree-create --repo <repo> --name <slug>-arreglos --base <sha of the principal HEAD>` the first time a
   fix is needed (or reused as in section 2), and kept for every fix of the plan and for the close (section 11). It
   gets its own test database (`<principal test db>` → `<name>_arreglos_test`, `CREATE DATABASE` plus `sd -F` on
   the lane's ignored `.env.test.local`, never read): two vitest runs on one test database give intermittent reds
   and transaction timeouts (Engram #7448; seen again 2026-11-18). It also gets its own Redis index: pick one that
   `docker exec <redis-state> redis-cli INFO keyspace` lists as empty and move `TEST_REDIS_URL` and
   `TEST_CACHE_REDIS_URL` to it with `sd` on the same file. Sharing the principal's index shares its BullMQ
   queues and Redis cleanup, and a verdict hung 70 minutes that way (Engram #7777). It holds one fix at a time;
   the others stay `arreglo pendiente`. Before each fix the lane starts at the principal's HEAD:
   `git -C <lane> checkout --detach <sha of the principal HEAD>` (it is clean, so nothing is lost).
   - **Attempt.** Every fix, and every attempt of a fix, takes the next free attempt of that phase: the highest
     attempt of that phase in the ledger (its `abierta` lines included) and in its `.ragnar/runs/`, plus 1. Two
     fixes of one phase never share a stem, an Outcome JSON or an Engram record.
   - Write the abierta arreglo line before running dispatch: `abierta arreglo arreglo-N-i<k>: <archivos>`. If a
     fix dispatch exits 1 or 2, put its line back as it was and recompute the next free attempt.
   - `hermes` mode: `$R dispatch --worktree <lane> --plan <plan relative to the lane> --fase N --intento <the next
     free attempt> --feedback <brief> --sin-cola`, `run_in_background: true`. Exit 3 (`cupo-lleno`) → a sonnet
     subagent in the lane, as in `clasico` mode.
   - `clasico` mode: a sonnet subagent in the lane, described `Fix round <r>: fase N`, with the contract header. It
     runs `$R prestamo tomar --worktree <lane>` before it works and `$R prestamo soltar --worktree <lane>` when it
     ends.
   - Its result goes through the handoff of section 4a in the lane, where the pasted green output is the test of
     each cause; then review only the fix diff, in the background, as in step 1. A fix whose handoff fails stays
     open and waits for its retry: the retry runs the test of each cause. A finding of a fix review is a new
     arreglo pendiente. A passing fix is committed in the lane by paths, as section 5 commits a phase, and the
     ledger gets `arreglo arreglo-N-i<k> commiteado <sha>`.
4. **When a fix goes out.** At each handoff the next phase goes out first; then send to the fix lane the first
   pending fix that collides with no live dispatch and no open phase of the principal. A fix that collides with a
   live dispatch or an open phase of the principal waits until that phase is committed or discarded. A fix that
   admission rejects stays as arreglo pendiente. If no phase stops colliding, the fix goes out in the first gap
   between phases. Before dispatching a pending fix, check its file:line against HEAD; if the design changed, its
   brief goes back to Part A step 7. After a /clear, rebuild pending, live and open fixes from the ledger lines.
5. **Merge into the principal.** A fix enters the principal only in a gap between phases: no live dispatch and no
   open phase there. At the handoff that leaves that gap, before the next dispatch:
   `git -C <principal> merge --no-edit <sha of the lane HEAD>` (a fast-forward when the principal did not move),
   then the next phase is dispatched at once. No test runs after the merge: what the fix touched is tested at close
   (section 11 step 2). A conflict is never resolved by hand: abort the merge, bring the lane to the principal's
   HEAD and dispatch the fix again on top of it, as one more attempt. The ledger gets
   `arreglo arreglo-N-i<k> unido <sha>`. When a fix counts as joined is defined in Finished and discarded phases.
6. **What does wait.** A fix that a phase not yet dispatched depends on is joined before that phase is dispatched:
   its baseline is red by that cause, or the review found that it consumes the broken code (Engram #7797 and
   #7804). A fix that changes a literal of the plan's `Interfaces` holds, the same way, the phases that consume it.
   Each holds only those phases and the phases whose `Depende de` names them; every other fix runs in parallel and
   stops nothing.
7. **No room for the lane.** When the repo already has 3 Ragnar worktrees (a plan with two `carril` lanes), the fix
   runs in the principal only in a gap between phases, as its next dispatch, and the ledger says
   `arreglo en principal: sin cupo de carril`.
8. **The lane stays until the close.** The fix lane stays until the close: the close's mutants and fixes run there
   (section 11). It is released and cleaned in section 11, after the full suite on `main`.
```

*(e) §6 — reemplaza desde `## 6.` hasta `## 7.` (sin incluirlo):*

```markdown
## 6. Failed

A failed handoff (section 4a) of a phase is retried in place, in the phase's own worktree: it is implementation, not
review. A fix is retried in the fix lane (section 5b).

- Write `<worktree>/.ragnar/feedback-fase-N-intento-K.md`. It opens with the header of
  `~/.config/opencode/instructions/contrato-arreglo.md` (`Contrato`, `Severidades`; `Plan revisado` only
  when a cause is `repetido`), then one entry per cause: the command, the output tail or
  the diff line, and what the phase asked for instead. A cause that is not `repetido` gets
  no advice beyond the phase text. A `repetido` cause is a design: its entry also carries
  contract Part A (the root cause with file:line, the design and `## Must keep working`),
  and the opus reviewer approves it before the dispatch (step 7 of The steps). The feedback of a retry names the
  acceptance file and the test of each cause: those are the only tests the retry runs.
- `$R dispatch ... --fase <N> --intento <the next free attempt of that phase> --feedback <that file>`, with
  `--archivos` and `--ajenos` as section 3 says.
- `colgado`, `timeout` and `error` count as attempts when they fail (step 1 of The steps). `limite-proveedor` and
  `cerrada-por-usuario` do not.
- An attempt you drop — `cerrada-por-usuario`, or three failures without the user's yes — is stashed before anything
  else is dispatched in that worktree, with `git stash push --include-untracked -m "ragnar <trabajo> <ms>" -- <rutas>`
  run in `<w>`, only over the phase's dirty paths, and never with no paths. Nothing of it is committed. The phase is
  discarded and the ledger says `fase N descartada: stash <sha> <mensaje>`; Finished and discarded phases says what is
  discarded with it and how its committed acceptance test leaves the tree.
- The drop of this section never applies to a fix: a fix follows section 7.
```

*(f) §7 — reemplaza desde `## 7.` hasta `## 8.` (sin incluirlo):*

```markdown
## 7. Third failed attempt

**Of a phase.**

1. The Engram record first (section 9), with `resultado: falló`.
2. Then stop that phase and tell the user, in Spanish: what the phase was, the three causes with evidence, and
   the question, alone at the end: `¿Se la paso a sonnet?`
3. Only with a yes: one sonnet subagent (`model: "sonnet"`) in the SAME worktree, described
   `Fix round 1: fase N escalada`. It runs `$R prestamo tomar --worktree <w>` before it works and
   `$R prestamo soltar --worktree <w>` when it ends. Its prompt opens with the full contract header (with
   `Plan revisado`) and carries the phase text, the three causes and a `## Must keep working`
   written from contract Part A; an opus reviewer approves that brief first (Part A step 7).
   Its result goes through this same verdict (section 4). Record it with `resultado: escalada`.

Without a yes, the phase is dropped and discarded (section 6), and the next phase goes out. The other phases of the
group keep running. The connection phase waits (section 10).

**Of a fix.** A fix never reverts or stashes a committed phase (user decision, 2026-11-18: "si reviertes,
lógicamente afecta la implementación de lo que se está adelantando de las otras fases; lo correcto es mandar un
arreglo"). Its three failures count per fix, not per phase.

1. After the third failure, ask the user whether the fix moves to the other implementer (from Ragnar to sonnet; if
   it was sonnet, to Ragnar), in Spanish, alone at the end: `¿Paso el arreglo de la fase N a <sonnet|Ragnar>?`. With
   a yes, the other implementer takes it in the fix lane, with three attempts of its own.
2. Without a yes, or if that fails too, find the root cause and write a new brief with another approach, with its
   own three attempts: a separate agent finds it (`systematic-debugging`), and the brief goes through
   Part A step 7. The brief says whether it continues on the failed fix's diff; if not, stash that diff in the lane
   with the stash form of section 6 before dispatching. Its abierta line replaces the failed fix's line.
3. If that fails too, stash its diff in the lane with the stash form of section 6, and its line becomes
   `arreglo abierto fase N: <hallazgo> — <causas> — stash <sha> <mensaje>` (without `stash` when no path was dirty).
   The plan goes on: the close does not wait for it, and shows it to the user before the OK (section 11).
```

*(g) §9 — reemplaza los párrafos 2 y 3 (desde "Save the record of attempt" hasta "before dispatching." inclusive):*

```markdown
Save the record of attempt `k` when its handoff (section 4a) AND its review (section 5b) are both done. A review
that sends a fix round, for a phase or for a fix, makes that attempt falló, with the finding as its cause; the fix
round is the next free attempt of that phase (section 5b), run in the fix lane, with a record of its own. Since the
review comes back in the background, the record of phase N may be saved while phase N+2 is running: that is
expected.

The fixes of the close (section 11), a change the user asks for while section 11 waits for their OK included, go to
the last phase whose `Archivos` cover the change, with the next free attempt of that phase. The earlier attempts keep
their records; each close fix gets its own record under this section, and the three failures of section 7 count from
its first attempt. If the change does not fit the `Archivos` of a single phase, ask the user which phase it belongs
to before dispatching.
```

*(h) §10 — reemplaza desde `## 10.` hasta `## 11.` (sin incluirlo):*

```markdown
## 10. Connection phase

A group's `conexion` phase is dispatched alone, in the plan's development worktree, after every other phase of the
group: the connection phase waits until those phases and their fixes are finished (see Finished and discarded
phases), and until every review of those phases came back. It goes through the same verdict.
```

*(i) §12 punto 7 — reemplaza el punto 7 entero:*

```markdown
7. Passed: commit in the plan's worktree, only that task's files. No merge: the task runs in the plan's worktree, so
   there is nothing to merge it into, and never cherry-pick. A fix round the plan's reviewer asks for is the next
   free attempt of the wrapper's phase 1, in the fix lane of section 5b, with `--feedback <file>`: the feedback file
   is the reviewer's findings under the contract header (step 6). `.ragnar/` is not committed, so copy
   `.ragnar/brief-<task-id>.md` and `.ragnar/plan-<task-id>.md` into the lane's `.ragnar/` before that dispatch.
```

*(j) §12 párrafo de la pregunta — reemplaza el párrafo que empieza "Tasks that need the plan's database":*

```markdown
Tasks that need the plan's database, Redis or fixed ports: check the repo's worktree isolation rules first. Ragnar
slots use ports `493xx`; if the task's tests need other fixed ports or a shared database, stop and ask the user, in
Spanish, alone at the end: `¿Se la paso a <the brief's Modelo, or sonnet>?`. Only with a yes, a subagent on that
model, and, as for any subagent in a worktree with dispatches, Opus takes $R prestamo tomar --worktree <w> --archivos
<the task's files> before launching it and $R prestamo soltar --worktree <w> --prestamo <prestamoId> when its report comes back; ledger `pregunta-usuario → <modelo>`.
```

> Nota de redacción: la frase 18 se parte en dos líneas en el bloque (j) a propósito, para que el archivo no pase de
> 120 columnas. El test compara con los espacios colapsados (ver Tests de aceptación).

Frases ancla **literales** (el test las busca en `commands/ragnar-fase.md` con los espacios en blanco colapsados):

1. `The background verdict reads the diff; it runs no tests, no mutants and no screenshots`
2. `A fix runs in the fix lane, never in a worktree where a phase is being implemented`
3. `git -C <lane> checkout --detach <sha of the principal HEAD>`
4. `A fix touches only the files of the phase it fixes and the test of each cause`
5. `arreglo pendiente fase N: <hallazgo> — <archivos>`
6. `the next free attempt of that phase`
7. `abierta arreglo arreglo-N-i<k>: <archivos>`
8. `arreglo arreglo-N-i<k> commiteado <sha>`
9. `At each handoff the next phase goes out first; then send to the fix lane the first pending fix that collides with no live dispatch and no open phase of the principal`
10. `A fix enters the principal only in a gap between phases: no live dispatch and no open phase there`
11. `git -C <principal> merge --no-edit <sha of the lane HEAD>`
12. `arreglo arreglo-N-i<k> unido <sha>`
13. (excepción #7797) `A fix that a phase not yet dispatched depends on is joined before that phase is dispatched: its baseline is red by that cause, or the review found that it consumes the broken code`
14. `every other fix runs in parallel and stops nothing`
15. `The fix lane stays until the close: the close's mutants and fixes run there`
16. `this brief overrides Part B steps 0, 1, 2 (the visual part), 4 and 5 of the fix contract and the fixer's SOUL.md`
17. `A fix never reverts or stashes a committed phase`
18. `arreglo abierto fase N: <hallazgo> — <causas> — stash <sha> <mensaje>`
19. `fase N descartada`
20. `the connection phase waits until those phases and their fixes are finished (see Finished and discarded phases)`
21. (registro) `A review that sends a fix round, for a phase or for a fix, makes that attempt falló`
22. (§12 punto 7) `A fix round the plan's reviewer asks for is the next free attempt of the wrapper's phase 1, in the fix lane of section 5b`
23. (§12, pregunta con sí) `Opus takes $R prestamo tomar --worktree <w> --archivos <the task's files> before launching it and $R prestamo soltar --worktree <w> --prestamo <prestamoId> when its report comes back`
24. (paso 4) `UI phases: nothing is rendered during the plan; the UI is validated at close (section 11 step 1)`
25. (paso 7) `Opus re-runs none of them during the plan`

Frases **ausentes**, medidas en el texto desde `### The steps` hasta `## 11` (sin incluirlo) y en `## 12`, no en
`## 11` (que reescribe la Fase 14):

- `attempt K+1`, `attempt k+1`, `--intento <K+1>`, `--intento <k+1>`
- `every phase committed since N`
- `checked out at phase N's commit`
- `made in the principal itself`
- `When the plan's last fix is merged`
- `Steps 2, 3 (the literals and the full diff read) and 4 run in the background`
- `the tests of the callers of what the phase changed`
- `render it yourself`
- `ragnar-fase-<N>-descartado`
- `in that same worktree, re-based on nothing`

Frases que **siguen** fuera de `ragnar-fase.md` (no se tocan): `commands/plan-fases.md` contiene
`fixed in parallel in the fix lane` y `docs/planning-and-execution.md` contiene `fix lane`.

**Tabla de eventos de la Fase 13 (recorrido R3; terreno M5; Engram #7797, #7804)** — cada fila es una frase que el test
de aceptación exige literal (las celdas `imposible` del terreno no llevan frase):

| Paso del recorrido o evento del terreno | Frase literal |
|---|---|
| R3.2, M5 el arreglo no choca | `send to the fix lane the first pending fix that collides with no live dispatch and no open phase of the principal` |
| R3.3, M5 choca con una fase viva o abierta del principal | `A fix that collides with a live dispatch or an open phase of the principal waits until that phase is committed or discarded` |
| M5 el carril está ocupado o la admisión lo rechaza | `A fix that admission rejects stays as arreglo pendiente` |
| R3.3, M5 hueco entre fases | `If no phase stops colliding, the fix goes out in the first gap between phases` |
| R3.4, M5 el handoff pasa | `review only the fix diff` |
| M5 el handoff falla | `A fix whose handoff fails stays open and waits for its retry` |
| M5 reintento | `the retry runs the test of each cause` |
| M5 la revisión de su diff trae un hallazgo | `A finding of a fix review is a new arreglo pendiente` |
| R3.5, M5 tercer fallo del primer brief | `After the third failure, ask the user whether the fix moves to the other implementer` |
| R3.6, M5 brief nuevo | `find the root cause and write a new brief with another approach, with its own three attempts` |
| R3.7, M5 tercer fallo del brief nuevo | `arreglo abierto fase N: <hallazgo> — <causas> — stash <sha> <mensaje>` |
| M5 una fase usa lo que el arreglo cambia | `a phase that uses what a pending fix changes enters that fix's ## Must keep working` |
| M5 se commitea una fase que toca sus archivos | `Before dispatching a pending fix, check its file:line against HEAD; if the design changed, its brief goes back to Part A step 7` |
| M5 otro arreglo de la misma fase | `Write the abierta arreglo line before running dispatch` |
| M5 Opus retoma tras un `/clear` | `After a /clear, rebuild pending, live and open fixes from the ledger lines` |
| M5 su despacho sale con 1 o 2 | `If a fix dispatch exits 1 or 2, put its line back as it was and recompute the next free attempt` |
| #7797 la unión choca | `abort the merge, bring the lane to the principal's HEAD and dispatch the fix again on top of it` |
| #7797 el repo no tiene cupo para el carril | `arreglo en principal: sin cupo de carril` |
| #7797 excepción: la línea base de la siguiente sale roja por la causa | `its baseline is red by that cause` |
| #7804 la revisión ve una rotura de la que depende la siguiente | `the review found that it consumes the broken code` |

**Interfaces**

- ninguna — documento del orquestador; los comandos que cita ya existen (`ragnar dispatch --archivos --ajenos`,
  `ragnar prestamo tomar|soltar`, `ragnar tests`, `ragnar worktree-create`, `ragnar worktree-release`).

**Qué hacer**

1. Reemplazar los bloques (a)-(j) de "Texto exacto que escribe esta fase", cada uno en su lugar, tal cual.
2. Releer §4b-§10 y §12 buscando otra frase que contradiga los bloques nuevos
   (`rg -n "K\+1|k\+1|merged into the principal|lane" commands/ragnar-fase.md`) y corregirla con la misma regla, sin
   tocar §3, §4a, §5, "Finished and discarded phases" ni §11.
3. No reescribir con otras palabras una regla que ya vive en "Finished and discarded phases": citar la sección.

**Verificación**

```bash
node --no-warnings --test tests/ragnar-fase/f13-revision-arreglos.test.mjs
```

**Criterio de aceptación**

- [ ] Las 25 frases ancla, literales; las ausentes, ausentes fuera de §11.
- [ ] Las 20 frases de la tabla de eventos de la Fase 13, literales (cubren M5).
- [ ] §5b paso 3 conserva la base de test propia (`_arreglos_test`) y el índice de Redis propio del carril.
- [ ] Las frases de la Fase 12 siguen (el test de la Fase 12 sigue verde).
- [ ] `commands/plan-fases.md` y `docs/planning-and-execution.md` no cambian.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: regla repetida con palabras distintas (citar la
      sección canónica "Finished and discarded phases" en vez de redefinir "joined" o "discarded").

**Must keep working**

- Las frases de la Fase 12: `tests/ragnar-fase/f12-despacho.test.mjs`.
- El hook que exige el header de contrato en un despacho `Fix round <r>: …`: `hooks/fix-round-rules.test.js` y
  `hooks/agent-model-guard.test.js`.
- La guardia de worktrees sigue aceptando `worktree-create --name <slug>-arreglos`: `hooks/worktree-guard.test.js`.
- Impacto externo: `docs/contrato-arreglo.md` no cambia (decisión 18) y sus otros lectores (`plan-fases`,
  `jd-fix-agent`, `judgment-day`, `fix-round-rules.js`, `plan-rondas-arreglo.md`) siguen igual;
  `rg -l "Fix round" hooks docs`.

**Mapa de impacto**

- Búsqueda: `rg -l "fix lane" commands hooks docs`
- Búsqueda: `rg -l "Fix round" hooks docs`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `commands/plan-fases.md` | viñeta **Revisión**: "fixed in parallel in the fix lane (`/ragnar-fase` section 5b)" | nada: ya dice el carril de #7797 | `tests/ragnar-fase/f13-revision-arreglos.test.mjs` (la frase sigue) |
| `docs/planning-and-execution.md` | paso 6: arreglos de sonnet "in the fix lane, exactly as section 5b says" | nada en esta fase; su L68 y L85 ("the mutants … run in the background") quedan desfasadas y se le informan al usuario en el cierre | `tests/ragnar-fase/f13-revision-arreglos.test.mjs` (la frase sigue) |
| `hooks/agent-model-guard.js` | niega un `Fix round` sin header de contrato ni `## Must keep working` | nada: §5b sigue pidiendo `Fix round <r>: fase N` con el header | `hooks/agent-model-guard.test.js` |
| `hooks/agent-model-guard.test.js` | casos `Fix round 2 Task 3` | nada | `hooks/agent-model-guard.test.js` |
| `hooks/fix-round-rules.test.js` | reconoce `Fix round` y el header | nada | `hooks/fix-round-rules.test.js` |
| `docs/contrato-arreglo.md` | Parte A/B, forma `Fix round <n>:` | no cambia (decisión 18); el brief del arreglo manda sobre la Parte B pasos 0, 1, 2 (visual), 4 y 5 | `tests/ragnar-fase/f13-revision-arreglos.test.mjs` (frase 16) |
| `docs/plan-rondas-arreglo.md` | plan viejo de rondas de arreglo | no cambia | `hooks/fix-round-rules.test.js` |

**Tests de aceptación** — `tests/ragnar-fase/f13-revision-arreglos.test.mjs`

- Todas las comparaciones colapsan los espacios en blanco (`/\s+/g` → `" "`) del `.md` y de la frase: las frases
  largas cruzan un salto de línea.
- `commands/ragnar-fase.md` contiene las 25 frases ancla (la 22 y la 23 dentro de `## 12`; la 24 y la 25 dentro de
  `### The steps`; la 1 dentro de `### 4b`; de la 2 a la 15 dentro de `## 5b`; la 21 dentro de `## 9`).
- Recorre la tabla de eventos de la Fase 13: cada frase literal está en `commands/ragnar-fase.md` (un caso por fila).
- No contiene ninguna frase ausente entre `### The steps` y `## 11` (sin incluirlo) ni en `## 12`.
- §5b contiene `_arreglos_test`, `TEST_REDIS_URL` y `<slug>-arreglos`.
- §10 cita "Finished and discarded phases".
- La frase 17 ("A fix never reverts…") está en `## 7`.
- `commands/plan-fases.md` contiene `fixed in parallel in the fix lane` y `docs/planning-and-execution.md` contiene
  `fix lane`.

**No agregar:** tests, mutantes o capturas por fase o por arreglo; arreglos en el worktree donde se implementan las
fases (salvo el caso "sin cupo de carril", y solo en un hueco); una base de test o un índice de Redis distintos de los
del carril de hoy; reglas de cierre (Fase 14); una Parte B nueva en `contrato-arreglo.md`.

**NO tocar:** §3, §4a, los pasos 1-3, 5, 6 y 8 de "The steps", §5 y "Finished and discarded phases" (Fase 12); §11
(Fase 14); el resto de §12 (fuera del punto 7 y del párrafo de la pregunta); `commands/plan-fases.md`;
`docs/planning-and-execution.md`; `docs/contrato-arreglo.md`; el archivo de tests de aceptación.

**Modelo:** `sonnet` — reescritura de secciones largas con reglas que tienen que coincidir entre sí y con la Fase 12.

### Fase 14 — `ragnar-fase.md`: cierre con lab real primero, tests solo del plan y mutantes una vez en el carril, en bucle hasta verde

**Worktree:** `C:/Users/TradeStars/.claude/.worktrees/sesiones`
- **Grupo:** G8
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `commands/ragnar-fase.md` (modificar: §11 entero, y en §12 punto 9 solo la referencia `(section 11.5)`)

**Depende de:** Fase 13. Comprobar:
`rg -n "A fix runs in the fix lane, never in a worktree where a phase is being implemented" commands/ragnar-fase.md`.

**Contexto que necesitas**

Decisiones del usuario del 2026-11-19, que mandan sobre spec D20:

- **Engram #7800.** Los mutantes corren una vez al final del plan, sobre todos los archivos que cambió el plan (solo
  las líneas cambiadas), en el carril de arreglos. Después una ronda de arreglos, y otra corrida solo si hace falta.
- **Engram #7804.** Al terminar TODAS las fases: tests SOLO del plan (los archivos de test que el plan creó o cambió,
  más los de sus llamadores) y mutantes una vez. Si algo falla: bucle de arreglo → re-correr solo lo que falló y lo
  afectado → hasta verde. Más importante que los tests: levantar el lab y hacer pruebas reales, en el navegador si hay
  frontend o con peticiones reales al backend; entra en el mismo bucle. La suite completa corre SOLO al mergear a
  `main`, una vez antes del deploy; si falla, se re-corre solo lo que falló y lo afectado. El plan no se da por
  terminado hasta que todo eso esté verde y la validación real salga limpia. Para un plan del harness de Ragnar, el lab
  es un plan de juguete con dos fases compartibles y dos Ragnar a la vez en el mismo worktree, comprobando teardown,
  préstamos, `fueraDeFase` y el panel.
- El orden "validación primero, verificación después" es de spec D20 y de la tabla de Cobertura del plan; las
  decisiones no lo contradicen.

§11 de hoy (`ca7e4f2`, L452-488): paso 0 espera revisiones y arreglos unidos **y el carril limpio** (L454-455: hoy el
carril se limpia antes del cierre, pero los mutantes del cierre corren en él); paso 1 revisión final + `judgment-day`
+ `/security-review` + "the tests of every file the plan changed" (L456-460, sin lab, sin mutantes, sin bucle); L465-469
la ronda que pide el usuario con `--intento K+1` y "steps 1-2 again"; paso 4 el fast-forward (L470-478); paso 5 la
liberación (L479-488). §12 punto 9 (L577) cita "(section 11.5)": con la numeración nueva la liberación pasa a ser el
paso 8.

La guardia del script de mutantes vivía en §4b (`ca7e4f2` L203-210) y la Fase 13 la sacó de ahí. Este es su texto, que
vuelve en §11 paso 2:

```text
A `sd -F` pattern that matches more than one place is narrowed first (`rg -c` = 1), so a mutant changes one rule
only. The mutant script checks `git diff --quiet` before each mutant and stops when the tree is dirty. On Windows,
`TaskStop` on a background script kills only the task's shell. Before relaunching, `ps -ef | rg <script>` must come
back empty: kill the bash with `kill -9` and its node tree with `taskkill //PID <winpid> //T //F`. Then recreate the
lane's test database, because a cut run leaves committed rows that give false reds. On 2026-11-19, two orphan scripts
mutated the same files at once (Engram #7778).
```

`commands/plan-fases.md` (viñeta **Revisión**, L83-91) ya dice "fixed in parallel in the fix lane (`/ragnar-fase`
section 5b)", que es lo que decidió el usuario: **no se toca**.

**Texto exacto que escribe esta fase**

*(a) §11 — reemplaza desde `## 11. Close` hasta `## 12.` (sin incluirlo):*

```markdown
## 11. Close

Close starts when every phase is committed or discarded, every review came back, no open phase is left and no fix is
pending or live, and every committed fix is joined (see Finished and discarded phases): a discarded phase or an
arreglo abierto does not stop the close. Nothing of the close runs before, neither per phase nor in the background
(user rules, 2026-11-19, Engram #7800 and #7804).

The close works in passes. Each pass runs with no live dispatch in the worktree, so no teardown brings down the stack
under validation and no mutant sees half-written files. A pass goes through everything it owns: run every flow,
collect every failure, then dispatch the fixes, to the fix lane (section 5b), in parallel when they do not collide. A
failure of the close has no phase: its fix goes out with `--fase <the last phase whose Archivos cover the change>` and
the next free attempt of that phase, and is recorded per section 9. When those fixes are joined, the next pass repeats
only what failed. The plan is not finished until every test of step 2 is green and the validation of step 1 comes out
clean.

What does not become a fix: a flow or a test that depends on a discarded phase is noted
`sin probar por la fase N descartada`; a failure whose cause is an arreglo abierto is noted on its line and not
dispatched; a failure whose cause already has a fix joins that fix's `## Must keep working` (Finished and discarded
phases), and a red that stays after its fix was committed is a new fix.

1. **Real validation in the lab.** First the visual or functional validation, always, before anything else: it is
   the best validation there is (user rule, 2026-11-19). Bring the principal's stack up and go through every flow the
   plan changed, as a user would:
   - with UI, capture every step in both themes at every breakpoint and platform of the plan; a console error is a
     failure. Use the browser (chrome-devtools-mcp or playwright) and judge the pixels, not the JSX;
   - with the backend up, simulate the real requests of each flow: happy path, errors and permissions, with `curl` or
     a script, and paste the responses;
   - a plan that changes the Ragnar harness: the lab is a toy plan run with the worktree's CLI
     (`node <worktree>/ragnar/bin/ragnar.mjs`) that exercises what the plan changed, for example two shareable phases
     and two Ragnar at once in the same worktree, checking teardown, loans, `fueraDeFase` and the panel.

   If a fix's teardown brought the stack down, the next pass brings the stack up again.
2. **Plan tests and mutants, once.** When the validation came out clean: Then, once, the full verification of the
   plan: only the plan's tests, never the full suite.
   - In the principal, each command through `$R tests --worktree <principal> --cmd "<command>"`: the test files the
     plan created or changed (`git -C <principal> diff --name-only <base>..HEAD`), the tests of the callers of every
     file the plan changed (`rg` its readers and writers), the `aceptación pendiente` and `baseline pendiente` lines
     of the ledger, and the `## Must keep working` of every fix.
   - When every plan test of this pass is green or noted, and never while a test that is not noted is red, the
     mutants run in the fix lane
     brought to the principal's HEAD (enmienda del usuario 2026-11-21, Engram #8133: antes decía "At the same time";
     en paralelo, un rojo inicial no despachado esperaba para siempre y los dirigidos daban muertos falsos)
     (`git -C <lane> checkout --detach <sha of the principal HEAD>`): `$R mutantes --worktree <lane> --archivos <every
     code file the plan changed> --tests '<the tests of those files, relative to the worktree root>'`, and paste the
     JSON. No absolute path nor `..` in `--tests`, because Stryker runs it inside its own copy of the worktree. Only a
     survivor on a line the plan changed counts (`git -C <principal> diff -U0 <base>..HEAD -- <file>`), unless you
     judge it equivalent and write one line why in the ledger. `soportado: false` is noted in the ledger and that
     file is skipped; an `error` is not a pass: fix the command and run it again.
     A `sd -F` pattern that matches more than one place is narrowed first (`rg -c` = 1), so a mutant changes one rule
     only. The mutant script checks `git diff --quiet` before each mutant and stops when the tree is dirty. On
     Windows, `TaskStop` on a background script kills only the task's shell. Before relaunching,
     `ps -ef | rg <script>` must come back empty: kill the bash with `kill -9` and its node tree with
     `taskkill //PID <winpid> //T //F`. Then recreate the lane's test database, because a cut run leaves committed
     rows that give false reds. On 2026-11-19, two orphan scripts mutated the same files at once (Engram #7778).

   Collect every red and every surviving mutant of the pass: each red or live mutant is a fix. After those fixes are
   joined, the next verification pass runs what was red, the flow that touches those files, and the tests of the
   files the fixes changed, of their callers and of their ## Must keep working. The mutants run a second time only
   over the files the close fixes changed, and only when a fix changed code. A timing test that fails only under
   load is re-run with the base free before it counts.
3. **Final review.** With steps 1 and 2 clean, then the final review, judgment-day and /security-review: an Opus
   reviewer reads the whole `git diff main...HEAD` of the development worktree against the spec and the plan's
   coverage table; `judgment-day` runs on 🔒 blocks if the plan marks any (re-judging only the fix diff from round 2
   on; after round 3, root-cause before asking for another); `/security-review` runs once. Nothing is released or
   adopted in this step. Here and in step 5, a finding of the final review, or a change the user asks for before the
   OK, is a close fix: it is dispatched like any fix of the close (exit 1 with `no hay slots de puertos libres` →
   stop and tell the user, as in section 3); then repeat only the affected flow and the tests of the files that
   changed; the full verification does not run again.
4. `$R sweep` with `clean: true`. A non-empty `ajenos` does not dirty it.
5. **The user's OK.** Before the OK for main, show the user every discarded phase, every arreglo abierto and every
   flow or test that could not be tested: each discarded phase with its ledger line
   `fase N descartada: stash <sha> <mensaje>` and the test it removed, each arreglo abierto with its causes and the
   tests and close failures noted on it, the lines `sin probar por la fase N descartada`, and the Minor findings of the
   ledger. The user decides. Then the user's OK, in their own words, for `main`. Nothing is released before it: while
   it waits, the worktree is still this session's (its `meta.json` owner), so another session sees it `ajeno`, and no
   port slot is held, because `dispatch` only borrows one per run (section 3).
6. Only after that OK, Opus fast-forwards `main` to the worktree's HEAD, in the repo's main checkout:
   - **Improvement record.** A plan that changes Ragnar or its commands has rows in
     `C:/Users/TradeStars/AppData/Local/hermes/ragnar/MEJORAS.md`. Just before the fast-forward, `$R registros` gives
     `ultimoId`: if it differs from the `Corte` the plan's MEJORAS phase wrote, Opus updates that cell and commits
     `docs(mejoras): cut <id>` in the hermes worktree.
   - `MAIN_OK=1 git -C <repo> merge --ff-only <sha of the worktree HEAD>`. Without `MAIN_OK=1` the
     `reference-transaction` lock (when the repo has it installed) rejects the move. Ragnar and subagents never move
     `main`. Push according to the repo's rules. With two repos, one fast-forward per repo, each from its own
     worktree.
7. **Full suite, once.** The full suite runs once, on main after the fast-forward and before any deploy (user rule,
   2026-10-28, and Engram #7804). If it fails, fix it and run again only the tests that failed and those the fix
   affects, never the whole suite: the fix is a close fix (fix lane, joined into the principal), and it reaches
   main through steps 5-6 again, with the user's OK once more.
8. Release each development worktree and the fix lane. First the lane: `$R worktree-release --worktree <lane>`, then
   `node C:/Users/TradeStars/.claude/scripts/worktrees.js limpiar --worktree <lane> --into main --aplicar`; an exit 1
   or an empty `borrados` is reported to the user, and nothing is ever forced. Then each development worktree:
   `$R worktree-release --worktree <worktree>`. It runs the teardown and sets `owner: null`, and keeps the folder,
   `.ragnar/meta.json`, `.ragnar/runs/` and the registry entry, so the worktree shows up `libre: true` in
   `$R worktree-list` for the next plan to reuse (section 2). `released: false` is reported as any residual
   (section 5). Never `git worktree remove` and never `git worktree prune`.
   Then, per repo of the plan, `$R worktree-list --repo <repo>`: that repo keeps at most one free worktree
   (user rule, 2026-11-03).
   - Another worktree of the repo is `libre: true`, `huerfano`, its `git -C <its path> status --porcelain` is empty
     and its HEAD is already in `main` → this one is deleted, after telling the user which:
     `node C:/Users/TradeStars/.claude/scripts/worktrees.js limpiar --worktree <worktree> --into main --aplicar`.
   - Otherwise it is kept for reuse.

While the plan runs, if the UI Stop hook blocks a turn, answer in one line that the visual validation runs at close,
and render nothing in the middle of the plan.
```

*(b) §12 punto 9 — solo cambia `(section 11.5)` por `(section 11 step 8)`; el resto del punto queda igual.*

Frases ancla **literales** (el test las busca en `## 11` con los espacios en blanco colapsados; la 21 en `## 12`):

1. `Close starts when every phase is committed or discarded, every review came back, no open phase is left and no fix is pending or live`
2. `First the visual or functional validation, always, before anything else`
3. `with the backend up, simulate the real requests of each flow`
4. `run every flow, collect every failure, then dispatch the fixes`
5. `Each pass runs with no live dispatch in the worktree`
6. `Then, once, the full verification of the plan: only the plan's tests, never the full suite`
7. (P146) `a red that stays after its fix was committed is a new fix`
8. `Before the OK for main, show the user every discarded phase, every arreglo abierto and every flow or test that could not be tested`
9. `While the plan runs, if the UI Stop hook blocks a turn, answer in one line that the visual validation runs at close`
10. `The plan is not finished until every test of step 2 is green and the validation of step 1 comes out clean`
11. `a plan that changes the Ragnar harness: the lab is a toy plan run with the worktree's CLI`
12. `the test files the plan created or changed`
13. `the tests of the callers of every file the plan changed`
14. `$R mutantes --worktree <lane>`
15. `Only a survivor on a line the plan changed counts`
16. `The mutants run a second time only over the files the close fixes changed, and only when a fix changed code`
17. `two orphan scripts mutated the same files at once (Engram #7778)`
18. `The full suite runs once, on main after the fast-forward and before any deploy`
19. `run again only the tests that failed and those the fix affects, never the whole suite`
20. `$R worktree-release --worktree <lane>`
21. (en `## 12`) `(section 11 step 8)`

Frases **ausentes** en `## 11`: `--intento K+1`, `attempt K+1`, `the fix lane is cleaned`, `steps 1-2 again on the new
diff`. En `## 12`: `(section 11.5)`.

Frases que **siguen** fuera de `ragnar-fase.md`: `commands/plan-fases.md` contiene `fixed in parallel in the fix lane`
(no cambia).

**Tabla de eventos de la Fase 14 (recorrido R6; terreno M6 desde `validando`; Engram #7800, #7804)** — cada fila es una
frase que el test de aceptación exige literal en `## 11` (las celdas `imposible` del terreno no llevan frase):

| Paso del recorrido o evento del terreno | Frase literal |
|---|---|
| R6.2 validación con UI | `with UI, capture every step in both themes at every breakpoint and platform of the plan; a console error is a failure` |
| M6 falla un flujo | `--fase <the last phase whose Archivos cover the change>` |
| R6.3, M6 se unen los arreglos de la pasada | `the next pass repeats only what failed` |
| R6.4, M6 rojo o mutante vivo | `each red or live mutant is a fix` |
| M6 la pasada de verificación siguiente | `the next verification pass runs what was red, the flow that touches those files, and the tests of the files the fixes changed, of their callers and of their ## Must keep working` |
| M6 la verificación sale limpia | `then the final review, judgment-day and /security-review` |
| R6.7, M6 la revisión final o el usuario piden un cambio | `a finding of the final review, or a change the user asks for before the OK, is a close fix` |
| M6 arreglos de la revisión | `repeat only the affected flow and the tests of the files that changed; the full verification does not run again` |
| M6 el teardown de un arreglo baja el stack | `the next pass brings the stack up again` |
| M6 la causa está en un `arreglo abierto` | `a failure whose cause is an arreglo abierto is noted on its line and not dispatched` |
| R6.1, M6 fase descartada o `arreglo abierto` | `a discarded phase or an arreglo abierto does not stop the close` |
| M6 línea de una descartada | `fase N descartada: stash <sha> <mensaje>` |
| R6.6 lo que quedó sin probar | `sin probar por la fase N descartada` |
| #7800 mutantes al final, en el carril | `in the fix lane brought to the principal's HEAD` |
| #7804 la suite completa falla en `main` | `it reaches main through steps 5-6 again, with the user's OK once more` |

**Interfaces**

- ninguna — documento del orquestador; los comandos que cita ya existen (`ragnar tests`, `ragnar mutantes`,
  `ragnar sweep`, `ragnar worktree-release`, `scripts/worktrees.js limpiar`).

**Qué hacer**

1. Reemplazar §11 entero por el bloque (a), tal cual.
2. En §12 punto 9, cambiar solo `(section 11.5)` por `(section 11 step 8)`.
3. `rg -n "section 11" commands/ragnar-fase.md`: toda otra cita de un paso numerado de §11 se ajusta a la numeración
   nueva (0 arranque y pasadas sin número, 1 lab, 2 tests y mutantes, 3 revisión final, 4 sweep, 5 OK, 6 fast-forward,
   7 suite completa, 8 liberación). Las citas de §11 que dejó la Fase 13 ("section 11 step 1", "section 11 steps
   1-2", "section 11 step 2") ya coinciden.

**Verificación**

```bash
node --no-warnings --test tests/ragnar-fase/f14-cierre.test.mjs
```

**Criterio de aceptación**

- [ ] Las 21 frases ancla, literales; las ausentes, ausentes.
- [ ] Las 15 frases de la tabla de eventos de la Fase 14, literales (cubren M6 desde `validando`; la fila
      `implementando` es de la Fase 12).
- [ ] En `## 11`, la frase 2 aparece antes que la 6; `judgment-day` y `/security-review` aparecen después de la 6;
      `MAIN_OK=1` aparece antes que la frase 18; la frase 20 aparece después de la 18.
- [ ] Los tests de las Fases 12 y 13 siguen verdes.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: la suite completa fuera de `main` (el texto dice
      que solo corre en `main`, después del fast-forward).

**Must keep working**

- Las frases de las Fases 12 y 13: `tests/ragnar-fase/f12-despacho.test.mjs` y
  `tests/ragnar-fase/f13-revision-arreglos.test.mjs`.
- El hook que avisa de la suite completa fuera de `main`: `hooks/full-suite-guard.test.js`.
- El hook de UI no cambia: `hooks/unit.test.js`.
- §11 sigue corriendo `judgment-day` y `/security-review` después de la verificación del plan:
  `tests/ragnar-fase/f14-cierre.test.mjs`.
- Impacto externo: `limpiar-worktrees.md` (L8) dice que los worktrees se borran "at a plan's close (`/ragnar-fase`
  sections 5 and 11)", y sigue siendo cierto; `plan-fases.md` no cambia;
  `rg -l "section 11" commands hooks docs`.

**Mapa de impacto**

- Búsqueda: `rg -l "section 11" commands hooks docs`
- Búsqueda: `rg -l "sections 5 and 11" commands hooks docs`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `commands/ragnar-fase.md` §12 punto 9 | cita "(section 11.5)" para borrar el worktree sobrante | pasa a "(section 11 step 8)" (archivo de la fase) | `tests/ragnar-fase/f14-cierre.test.mjs` |
| `commands/ragnar-fase.md` §5, §9, §5b | citan "section 11" sin número o con los pasos 1-2 | ya coinciden con la numeración nueva | `tests/ragnar-fase/f13-revision-arreglos.test.mjs` |
| `commands/limpiar-worktrees.md` | "at a plan's close (`/ragnar-fase` sections 5 and 11)" | nada: el cierre sigue liberando y limpiando | `tests/ragnar-fase/f14-cierre.test.mjs` (§11 contiene `worktrees.js limpiar`) |

**Tests de aceptación** — `tests/ragnar-fase/f14-cierre.test.mjs`

- Todas las comparaciones colapsan los espacios en blanco (`/\s+/g` → `" "`) del `.md` y de la frase.
- `## 11` de `commands/ragnar-fase.md` contiene las frases ancla 1-20; `## 12` contiene la 21.
- Dentro de `## 11`, la frase 2 aparece antes que la 6, y `judgment-day` y `/security-review` después de la 6.
- Dentro de `## 11`, `MAIN_OK=1` aparece antes que la frase 18, y la frase 20 después de la 18.
- `## 11` no contiene `--intento K+1`, `attempt K+1`, `the fix lane is cleaned` ni `steps 1-2 again on the new diff`;
  `## 12` no contiene `(section 11.5)`.
- `## 11` contiene la frase de P146 (frase 7).
- Recorre la tabla de eventos de la Fase 14: cada frase literal está en `## 11` (un caso por fila).
- `## 11` contiene `worktrees.js limpiar`.
- `commands/plan-fases.md` contiene `fixed in parallel in the fix lane`.

**No agregar:** una regla de cierre que no esté en spec D20 o en Engram #7800/#7804; correr la suite completa fuera de
`main`; correr la suite completa otra vez después de un rojo en `main`; mutantes fuera del carril; cambios a
`hooks/stop-gate.js`, a `commands/plan-fases.md` o a `commands/limpiar-worktrees.md`.

**NO tocar:** las secciones de las Fases 12 y 13; de §12 todo salvo la referencia del punto 9;
`commands/plan-fases.md`; `hooks/stop-gate.js`; el archivo de tests de aceptación.

**Modelo:** `sonnet` — reescritura con orden obligatorio y citas cruzadas entre secciones.
