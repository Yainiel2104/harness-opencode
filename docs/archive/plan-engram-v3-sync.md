# Plan: Engram 1.16.1 → 3.7.2 en esta PC y memoria sincronizada por git entre las dos PC

**Objetivo:** migrar Engram de 1.16.1 a 3.7.2 con una ventana corta y reversible, y después sincronizar la memoria
entre las dos PC por el repo privado `engram-memoria` (traer al abrir sesión, subir al cerrarla y un comando manual).

Reemplaza a `~/laboratorio/planes/plan-engram-v3-tiempo-muerto.md` (2026-11-06, para 3.6.2, nunca ejecutado), que
queda intacto como histórico. Revisión punto por punto y evidencia: `~/laboratorio/planes/plan-engram-v3-sync-revision.md`.

## Worktrees

- `C:/Users/TradeStars/.claude` → `C:/Users/TradeStars/.claude/.worktrees/sesiones` (existe)
- `C:/Users/TradeStars/AppData/Local/hermes` → `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo` (existe)

Los dos salieron de `ragnar.mjs worktree-list` el 2026-11-23 con `libre: true`, `veredicto: "huerfano"`, limpios y
con su HEAD igual a `main` (`ce6c185` en `~/.claude`, `125ac16` en hermes). El repo `~/engram-memoria` no lleva
worktree: ninguna fase lo toca; solo lo usan los tests (repos temporales) y el runbook.

## Decisiones cerradas

1. **Versión destino 3.7.2** en las dos PC, la misma. Binario: `engram_3.7.2_windows_amd64.zip` de la release
   v3.7.2, el zip con SHA256 `515a716ce966202058d4b9f310626fde72583cfc64ccefbf0dcc81456260089c` (coincide con
   `checksums.txt`) y su `engram.exe` con SHA256 `207a1a56d0a277ca4f84427130c5aafbdeddd0f698b246736b54cde9b3c08098`. 3.7.2 no trae cambios de runtime respecto de 3.7.1 (solo el pin del instalador de Pi).
2. **gentle-ai se queda en 1.34.2** y el plugin de Claude Code se queda en **0.1.1** (commit `07445ba`). Nunca se
   corre `engram setup claude-code`: registraría `mcpServers.engram` (prefijo `mcp__engram__*`) y rompería las listas
   `tools:` de los 13 agentes, que usan `mcp__plugin_engram_engram__*`.
3. **Primero la migración, después el sync.** Los hooks de sync se pueden mergear antes, pero no hacen nada hasta que
   la PC tenga 3.x (`~/.engram/.instance-id` existe) y el repo esté instalado (`.gitattributes` con el driver).
4. **SessionStart:** `git pull --rebase` + `engram sync --import`, con candado y timeout. Nunca bloquea la sesión: el
   hook lanza un proceso aparte y sale en menos de 2 s.
5. **SessionEnd:** `pull --rebase`, `sync --import`, `sync --all`, commit y push, con candado. **No en Stop.** El hook
   también lanza un proceso aparte, porque `sync --all` tarda 8-17 s y SessionEnd tiene un presupuesto de 1,5 s.
6. **Comando manual** `/engram-push` para subir cuando el usuario quiera.
7. **Repo privado, sin escaneo de secretos.** El repo no va a ser público nunca. `instalar` comprueba una sola vez
   que GitHub lo reporta `PRIVATE` y se niega si sale `PUBLIC`.
8. **Manifest:** si las dos PC exportan sin traer antes, `.engram/manifest.json` choca. Se resuelve con un driver
   de merge de git que une las entradas por `id` (los chunks son append-only y tienen nombre único).
9. **`.gitattributes` con `* -text`**, porque git avisó LF→CRLF en el manifest. `core.autocrlf=true` viene del
   gitconfig de sistema, no del global (medido el 2026-11-23: `git config --show-origin --get-all core.autocrlf` →
   `file:C:/Program Files/Git/etc/gitconfig	true`; `git config --global --get core.autocrlf` sale 1, sin valor).
10. **Proyecto por carpeta:** 3.7.2 resuelve el proyecto con `.engram/config.json` → git → nombre de la carpeta. Medido
    el 2026-11-23 con una base aislada: desde el home 3.7.2 da `ambiguous project` y **no guarda** (el home tiene dos
    repos hijos); desde `e:/Proyectos/Red Kainet` da `kainet` (su `.engram/config.json`); desde `Tribu Social` da
    `tribu-social`, igual que hoy. Arreglo: `engram init tradestars` en el home de cada PC (escribe
    `~/.engram/config.json`, que convive con `engram.db`; probado), y `engram init kainet` en la raíz del workspace de
    la otra PC. Se hace después del corte: no se midió si 1.16.1 hereda ese archivo en subcarpetas.
11. **IDs:** el `#ID` es local de cada PC y el `sync_id` es global. Medido: la misma memoria es `#8451` en esta PC y
    `#1` en una base que ya tenía una memoria propia. Una importación inicial en una base **vacía** conservó los 8414 IDs
    del chunk inicial. Ningún hook ni script del harness guarda IDs entre PC. La excepción eran los cortes por ID de
    `/ragnar-semanal` (`ragnar/MEJORAS.md`, `ultimoId`): pasan a fecha con hora (decisión 19).
12. **El corte lo hace un script, no una sesión de Claude.** `scripts/engram-corte.js aplicar` se niega mientras haya
    un `engram.exe` vivo o algo responda en `127.0.0.1:7437`. Una sesión de Claude Code mantiene vivo su propio
    `engram mcp`, así que el usuario lo corre desde una terminal sin Claude.
13. **Respaldo antes del corte:** backup de `engram.db` con la API de backup de SQLite (`node:sqlite` `backup()`), copia
    del exe viejo como `engram-1.16.1.exe` y huella (conteos e `integrity_check`) en `~/.engram/pre-v3-<fecha>/`. No
    hay downgrade de esquema: la vuelta atrás es restaurar ese respaldo.
14. **`mem_update` pide `expected_project` en 3.x.** El valor es el proyecto con el que se guardó la memoria (el mismo
    `project` de su `mem_save`). La doc de 3.7.0 dice: no leas la observación destino para inventar el valor que falta.
15. **En 3.x `stats`, `search`, `context` y `export` son por proyecto.** Todo uso global lleva `--all` (CLI) o
    `all_projects: true` (MCP).
16. **El servidor de `127.0.0.1:7437`** (lo arranca el `session-start.sh` del plugin) nadie lo usa de verdad, porque
    `jq` no está instalado y los scripts del plugin salen vacíos. Se cierra en la ventana. Al reabrir, el plugin
    arranca uno nuevo con 3.7.2.
17. **`ENGRAM_NO_UPDATE_CHECK=1`** se fija con `setx` en la ventana (sigue del plan viejo).
18. **Laboratorio en docker: sobra.** El ensayo del 2026-11-23 y esta revisión ya midieron, contra copias hechas con la
    API de backup, los puntos E1, E2 y E12 del plan viejo: migración, 1.x sobre una base migrada y continuidad del sync.
    Lo que falta se prueba con tests y con el ensayo general de `engram-corte.js` en una casa falsa (runbook R2).
19. **Cortes de `/ragnar-semanal` por fecha con hora** (respuesta del usuario, 2026-11-23). El corte es el
    `created_at` del último registro revisado, y "después" es `created_at > corte`, estricto. `--desde AAAA-MM-DD`
    sigue siendo el día entero (`>=`) y no sirve como corte, porque cuenta como "después" los registros de la mañana
    de una mejora aplicada a media tarde (medido: 20 registros de más el 2026-11-23). Medido sobre copias el
    2026-11-23:
    - `created_at` es TEXT `AAAA-MM-DD HH:MM:SS` y mide 19 caracteres en las 8452 filas. Es igual en 1.16.1 y en
      3.7.2.
    - Está en **UTC**: un `save` de 3.7.2 hecho a las 19:09 hora local (-0300) quedó `2026-11-23 22:09:24`; uno de
      1.16.1 quedó `22:01:07`.
    - La comparación de strings ordena bien con ese formato: `created_at > '2026-11-23 12:51:28'` da 50 registros,
      los mismos 50 que `id > 8344`. Con una `T` da 0 (el espacio va antes que la `T`), así que la `T` se normaliza.
    - La importación conserva `created_at`, tanto en una base vacía (8414 de 8414 iguales) como en una con datos.
      Por eso el corte por fecha vale igual en las dos PC.
    Los tres cortes viejos conservan su ID (4278, 6085 y 8344, todos ≤ 8414: coinciden en la otra PC porque importa
    en una base vacía) y suman su `created_at`. Desde ahí, el corte canónico es la fecha.

## Restricciones globales

- Strict TDD: cada fase escribe primero el test que falla.
- Nada de rutas con el nombre del usuario en archivos vivos del repo `~/.claude`:
  `tests/rutas-portables.test.mjs` lo vigila. El código usa `os.homedir()` y `process.env.LOCALAPPDATA`, y
  `settings.json` y los comandos usan `$HOME`. Ese test recorre `git ls-files` (L40-43): un archivo nuevo sin
  seguimiento no entra. El implementador no hace `git add`; el test ve los archivos nuevos cuando el juez corre la
  Verificación después de su `git add -- <archivos de la fase>`, al commitear (`commands/ragnar-fase.md` §5, L365-366). Antes de entregar,
  el implementador revisa sus archivos nuevos con `rg -n "Users[\\/]" <archivos>`.
- CommonJS y `node:test`, como `scripts/worktrees.js` y `hooks/auto-recall.js`. Sin dependencias nuevas.
- Ningún test toca `~/.engram`, `~/engram-memoria` ni GitHub (única excepción: `hooks/auto-recall.test.js`, que ya
  existe y lee la base real en solo lectura; ver Fase 1). Todo pasa en `os.tmpdir()`: repos git temporales con
  un remoto `--bare` local y un engram falso en JS.
- Ningún hook escribe en stdout. En SessionStart, stdout se vuelve contexto del modelo.
- Conventional commits, sin atribución de IA.

## Verificación por niveles

- **Por fase:** solo los tests de los archivos de la fase y su archivo de aceptación (`node --test <archivo>`).
- **Por bloque:** los tests de todos los archivos que cambió el bloque, una vez, en el gate.
- **Final:** la suite completa corre una sola vez, en `main`, después del merge. En este repo no hay deploy; el
  "deploy" es el runbook. La suite completa no corre en ninguna fase. Esto manda sobre cualquier skill que la pida.

## Bloques

- **B1 — Compatibilidad 3.x, herramienta de corte y cortes por fecha** (F1, F2, F3, F7, F8, F9). Gate: los tests de
  esos archivos.
- **B2 — Sync y `/ragnar-semanal`** (F4, F5, F6, F10). Gate: los tests de esos archivos más los de aceptación F3-F5 y F9.

Ningún bloque toca dinero, auth ni datos de usuarios finales. La base de Engram es dato real, pero ninguna fase la
toca: la tocan el runbook y `engram-corte.js aplicar`, con respaldo. No lleva `judgment-day`.

## Revisión

Un revisor opus por fase, en segundo plano, como manda `/ragnar-fase` §5b. Los arreglos siguen
`~/.config/opencode/instructions/contrato-arreglo.md`.

## Orden

G1 (F1, F2, F3, F7, F8, F9) → G2 (F4, F10) → G3 (F5, F6). F1, F2, F7, F8 y F9 se pueden mergear solas. F5 se mergea
con F4, porque sus hooks llaman al CLI. F10 va después de F2 (las dos tocan `commands/ragnar-semanal.md`: F2 la L20, F10
las L17, L18, L43-44 y L78-79; y las dos tocan `commands/ragnar-fase.md`: F2 la L642, F10 el paso "Improvement
record" de la sección 11, L798-801) y de F9, porque nombra `ultimaFecha`. F9 y F10 no dependen de la migración: se pueden
mergear antes del corte. Después, el runbook.

La fase de más riesgo es **F8** (`engram-corte.js`): es la única que, en el runbook, toca el exe y la base reales. Su
ensayo general en una casa falsa (R2) es obligatorio antes de la ventana.

## Cobertura del pedido

| Pedido del usuario | Fase(s) |
|---|---|
| Migrar Engram 1.16.1 → 3.7.2 en esta PC, con respaldo y vuelta atrás | F8 |
| auto-recall sigue funcionando con el índice trigram de 3.x | F1 |
| Las instrucciones del harness usan `mem_update` con `expected_project` | F2, F7 |
| SessionStart: pull + import con candado y timeout, sin bloquear nunca | F3, F4, F5 |
| SessionEnd: pull --rebase, sync --all, commit y push, con candado (no en Stop) | F3, F4, F5 |
| Comando manual para subir a pedido | F4, F6 |
| Manifest que choca cuando las dos PC exportan sin traer: unir entradas | F3, F4 |
| `.gitattributes` con `* -text` | F4 |
| Proyecto que depende del home (`tradestars`) y de la raíz del workspace | F8, F6 |
| `#ID` local y `sync_id` global: nada del harness se rompe | F1, F6 |
| Pasos para la otra PC | F6 |
| Hooks y comando con TDD y tests reales de hooks | F4, F5 |
| Cortes de `/ragnar-semanal` por fecha con hora (`created_at > corte`), sin romper los cortes viejos | F9, F10 |
| `registros` devuelve la fecha del último registro (`ultimaFecha`) | F9 |
| `MEJORAS.md`: encabezado nuevo y los cortes 4278, 6085 y 8344 con su `created_at` | F9 |

## Grupos

G1: F1, F2, F3, F7, F8, F9
G2: F4, F10
G3: F5, F6

### Fase 1 — auto-recall: términos cortos con el índice trigram y fallback CLI con `--all`

**Worktree:** `C:/Users/TradeStars/.claude/.worktrees/sesiones`
- **Grupo:** G1
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `hooks/auto-recall.js` (modificar)
  - `hooks/auto-recall.test.js` (modificar: solo la línea 7, `HOOK`)

**Depende de:** nada. Comprobar: `rg -n "isTrigram" hooks/auto-recall.js` no encuentra nada.

**Contexto que necesitas**

`hooks/auto-recall.js` es el hook `UserPromptSubmit` (registrado en `settings.json:147` como
`node "$HOME/.claude/hooks/auto-recall.js"`, timeout 15) que inyecta memorias en cada prompt. Lee
`~/.engram/engram.db` en solo lectura con `node:sqlite`:

- L25: `const ENGRAM_DB = path.join(os.homedir(), ".engram", "engram.db");`
- L27-33: `BIN`, el primer candidato que existe entre `ENGRAM_BIN`, `~/AppData/Local/engram/bin/engram.exe`, … y `"engram"`.
- L143-159 `docFreq(terms)`: `SELECT COUNT(*) c FROM observations_fts WHERE observations_fts MATCH ?` con el término
  entre comillas dobles; `null` si falla ("desconocido, no se poda").
- L161-202 `buildQueries`: poda los términos con `docFreq === 0` (nota "D2"). `tokenize` conserva a propósito las
  siglas de 2 letras (`ea`, `bd`, `ws`, `pg`; nota "D1").
- L232-257 `localSearch(queries, file = ENGRAM_DB)`: `byKey` por `topic_key` exacto si la query trae `/`, y `byText`
  `SELECT … FROM observations_fts fts JOIN observations o ON o.id = fts.rowid WHERE observations_fts MATCH ? AND o.deleted_at IS NULL ORDER BY fts.rank LIMIT 5`,
  con la query armada como `"w1" "w2"`. Devuelve `null` si la base no se puede leer, y el llamador cae al CLI.
- L259-264 `search(query)`: `execFile(BIN, ["search", query, "--limit", "5"], …)`. **En 3.x, sin `--all`, busca solo
  en el proyecto del cwd.**
- L295: `module.exports = { tokenize, buildQueries, localSearch, parse };`
- `hooks/auto-recall.test.js` L7: `const HOOK = path.join(os.homedir(), ".claude", "hooks", "auto-recall.js");` — hoy
  prueba el archivo **vivo**, no el del worktree. Su fixture (L94-105) crea el FTS con 6 columnas:
  `fts5(title, content, tool_name, type, project, topic_key, content='observations', content_rowid='id')`.
- `hooks/unit.test.js` L6 hace `require("./auto-recall.js")` y usa `tokenize` y `buildQueries`.

Lo que cambia en 3.x (medido con Node 24.11.1 sobre una copia migrada):

- 3.x recrea `observations_fts` con las mismas 6 columnas y `tokenize='trigram remove_diacritics 1'`. La sentencia
  se lee con `SELECT sql FROM sqlite_master WHERE name = 'observations_fts'` y solo en 3.x contiene `trigram`.
- Con trigram, un término de menos de 3 caracteres no encuentra nada solo, y dentro de un AND **no filtra nada**.
  Medido el 2026-11-23 con Node 24.11.1, base en memoria:

  ```text
  $ node --no-warnings m1.js
  #   CREATE VIRTUAL TABLE observations_fts USING fts5(title, content, content='observations', content_rowid='id',
  #     tokenize='trigram remove_diacritics 1');  filas: 1 "EA de sync"/"el EA KainetSync v2",
  #     2 "idea de sync"/"una idea sobre sync", 3 "canción"/"migración de la BD"
  #   SELECT rowid FROM observations_fts WHERE observations_fts MATCH ?
  "ea" -> []
  "sync" -> [ 1, 2 ]
  "cancion" -> [ 3 ]
  "ea" "sync" -> [ 1, 2 ]
  ```

  Sin arreglo: `docFreq("ea")` da 0 y D2 lo poda; y aunque no lo podara, `"ea" "sync"` devuelve lo mismo que `"sync"`
  (también la #2, "idea"): el término corto se pierde. Trigram busca subcadenas (`"sync"` también encuentra `async`):
  eso se acepta. `remove_diacritics 1` hace que `cancion` encuentre `canción` (medido arriba).
- 3.x deja `~/.engram/.instance-id` al abrir la base. 1.16.1 no lo crea. Sirve de marca para pasar `--all` al CLI:
  1.16.1 acepta `search x --all` con rc 0, pero devuelve otro primer resultado (#4074 contra #4286), así que no se
  le pasa.
- `node:sqlite` permite funciones SQL: `db.function(name, { deterministic: true }, fn)`.

**Interfaces**

```js
// hooks/auto-recall.js
module.exports = { tokenize, buildQueries, localSearch, parse, docFreq, isTrigram, splitTerms, searchArgs };
function isTrigram(db)                       // → boolean: la sql de observations_fts contiene "trigram" (sin distinguir mayúsculas)
function splitTerms(words)                   // → { long: string[], short: string[] }; corto = [...w].length < 3
function docFreq(terms, file = ENGRAM_DB)    // → Map<term, number|null> | null; con trigram, los cortos dan null
function localSearch(queries, file = ENGRAM_DB) // misma firma que hoy: → Row[][] | null, UN array de filas POR query
// (localSearch(["ea sync"]) → [[filaDe#1]]; una query sin resultados → [[]]; localSearch([]) → [])
// Row = { id: string, type, title, body: string[], date: "AAAA-MM-DD", project }
function searchArgs(query, dataDir = path.join(os.homedir(), ".engram"))
// → ["search", query, "--limit", "5"] y, si existe path.join(dataDir, ".instance-id"), además "--all"
```

```js
// hooks/auto-recall.test.js, línea 7 (única que cambia)
const HOOK = process.env.AUTO_RECALL_HOOK || path.join(__dirname, "auto-recall.js");
```

**Qué hacer**

1. Línea base: cambia **solo** la línea 7 de `hooks/auto-recall.test.js` (la de **Interfaces**), sin tocar todavía
   `hooks/auto-recall.js`, y corre `node hooks/auto-recall.test.js` desde el worktree. Anota en el reporte su línea
   final de pass/fail: es la línea base. Ese test corre el hook del worktree contra la base **real**
   (`~/.engram/engram.db`) en solo lectura: es la única excepción explícita a la restricción global "ningún test toca
   `~/.engram`", porque solo lee. Lo que se compara es la línea de pass/fail, no el contenido de las memorias (la base
   real cambia entre corridas).
2. `localSearch` con trigram:
   - una query con `/` sigue pasando primero por `byKey` (`topic_key` exacto), igual que hoy; la rama trigram cambia
     solo `byText`.
   - con términos largos: `MATCH` solo con los largos, `LIMIT 50`, `ORDER BY fts.rank`. Después filtra en JS las filas
     que contengan cada término corto como palabra completa en `title + "\n" + content`. Se queda con las primeras 5.
   - solo con términos cortos: todas las queries de solo cortos de una llamada comparten **un** recorrido
     `SELECT … FROM observations o WHERE o.deleted_at IS NULL ORDER BY o.updated_at DESC, o.id DESC` con `.iterate()`;
     el texto se arma en JS como `String(o.title ?? "") + "\n" + String(o.content ?? "")`, cada query se llena con
     5 filas que contengan cada corto como palabra completa, y el recorrido corta cuando todas están llenas
     (arreglo de la review: un recorrido completo por query costaba 1.7 s con 6 queries sobre 8 534 filas).
   - palabra completa: `new RegExp("(?<![\\p{L}\\p{N}])" + escapado + "(?![\\p{L}\\p{N}])", "iu")`, con
     `escapado = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")`. Las comillas dobles se quitan del término antes, como hoy.
   - sin trigram: el código de hoy, sin cambios.

   Entradas hostiles (palabra de la query → `splitTerms` → resultado con trigram; texto de las filas entre comillas):

   | Palabra | `splitTerms` | Resultado esperado |
   |---|---|---|
   | `ea` | corto | entra "el EA KainetSync"; queda afuera "idea" |
   | `EA` | corto | igual que `ea` (flag `i`) |
   | `"ea"` | corto (`ea`, sin comillas) | igual que `ea`; nunca llega un `"` al `MATCH` ni al regex |
   | `a.` | corto | el `.` va escapado: entra "nota a. b"; queda afuera "ab" |
   | `c+` | corto | escapado, no lanza `SyntaxError`: entra "uso c+ hoy" |
   | `(` | corto | escapado (`\(`); no es letra ni número, así que entra cualquier fila con "(" |
   | `\` | corto | escapado (`\\`), no lanza |
   | `c++` | largo (3) | va al `MATCH` como `"c++"` entre comillas; no lanza |
   | `🔥` | corto (1 punto de código) | entra "🔥 urgente"; no lanza |
   | `👍🏽` | corto (2 puntos de código) | entra la fila que lo trae; no lanza |
   | `ña` | corto | entra "la ña"; queda afuera "caña" (la `a` va pegada a letras) |
   | `é` | corto | sin quitar tildes en el filtro corto: no entra "e" sola |
   | `""` (vacía tras quitar comillas) | ninguna lista | se descarta; no hace `MATCH ''` |

   Degeneradas: `localSearch([])` → `[]`; una query que solo tiene términos cortos y ninguna fila los trae → `[[]]`;
   la base sin `observations_fts` → `null`; `db.function` que lanza → `null` (cae al CLI).
3. `docFreq(terms, file)`: igual que hoy, y con trigram los cortos dan `null` (no se podan).
4. `search(query)` usa `searchArgs(query)`.
5. No cambies `tokenize`, `buildQueries`, `render` ni el bloque de stdin.
6. Corre la verificación. Después corre otra vez el comando del paso 1: tiene que dar la misma línea final.

**Verificación**

```bash
node --test tests/engram-v3/f01-auto-recall-trigram.test.js
node hooks/auto-recall.test.js
node --test hooks/unit.test.js
```

**Criterio de aceptación**

- [ ] Con un índice `unicode61`, `localSearch` y `docFreq` devuelven exactamente lo de hoy.
- [ ] Con trigram, `localSearch(["ea sync"])` da `[[#1]]`: la fila que tiene "EA" como palabra, y no la que solo lo
      tiene como subcadena ("idea").
- [ ] Con trigram, una query hecha solo de términos cortos no hace un `MATCH` vacío ni lanza: `localSearch(["ea pg"])`
      da `[[]]` y `localSearch(["pg"])` da `[[#5]]`.
- [ ] Con trigram, una query con `/` sigue encontrando por `topic_key` exacto (`byKey`).
- [ ] Con trigram, `docFreq(["ea"])` da `null` y `buildQueries` no poda `ea`.
- [ ] Sin tilde encuentra con tilde (`cancion` → `canción`).
- [ ] Las entradas hostiles de la tabla de **Qué hacer** dan su resultado y ninguna lanza.
- [ ] `searchArgs` agrega `--all` solo si existe `.instance-id` en el `dataDir`.
- [ ] Cualquier excepción de la rama nueva termina en `null` (cae al CLI) y nunca rompe el hook.
- [ ] `node hooks/auto-recall.test.js` da la misma línea final que la línea base.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 4 (tests que no muerden) y 5 (reescrituras fuera
      de alcance).

**Must keep working**

- El hook real con la base de hoy (1.16.1, `unicode61`) devuelve lo mismo que antes: `hooks/auto-recall.test.js`.
- `tokenize` y `buildQueries` no cambian: `hooks/unit.test.js`.
- La salida del hook sigue siendo `{ suppressOutput, hookSpecificOutput }` y una entrada que no es JSON no lo rompe:
  `hooks/auto-recall.test.js`.
- Impacto externo: `ragnar registros` (`hermes/ragnar/lib/registros.js:180-193`) lee la misma base sin FTS y no cambia;
  `rg -l "observations_fts" C:/Users/TradeStars/AppData/Local/hermes/ragnar C:/Users/TradeStars/.claude/hooks C:/Users/TradeStars/.claude/scripts`.

**Mapa de impacto**

- Búsqueda: `rg -l "auto-recall" hooks scripts settings.json`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `settings.json:147` | registro del hook UserPromptSubmit | sin cambio: misma ruta y timeout | `hooks/auto-recall.test.js` |
| `hooks/unit.test.js:6` | tests de `tokenize` y `buildQueries` | sin cambio: las exportaciones viejas siguen | `hooks/unit.test.js` |
| `hooks/routing-map.js:87` | texto del patrón de trabajo que nombra el hook | sin cambio: solo lo nombra | ninguno — solo texto |

**Tests de aceptación** — `tests/engram-v3/f01-auto-recall-trigram.test.js`

- Dos bases temporales con las 6 columnas reales del FTS, una `unicode61` y otra `trigram remove_diacritics 1`. Filas:
  #1 "EA de sync" / "el EA KainetSync v2"; #2 "idea de sync" / "una idea sobre sync"; #3 "canción" / "migración de la BD";
  #4 borrada con "EA sync"; #5 "pg tuning" / "postgres pg".
- `isTrigram` da `false` en la `unicode61` y `true` en la `trigram`.
- Trigram: `docFreq(["ea","sync"], file)` da `ea → null` y `sync >= 2`.
- Trigram: `localSearch(["ea sync"], file)` da `[[#1]]`: ni la #2 ni la #4.
- Trigram: `localSearch(["ea pg"], file)` da `[[]]` sin lanzar, y `localSearch(["pg"], file)` da `[[#5]]`.
- Trigram: `localSearch(["cancion"], file)` da `[[#3]]`.
- Trigram: una fila #6 con `topic_key` `arquitectura/ea` → `localSearch(["arquitectura/ea"], file)` la trae primera.
- Trigram: `localSearch(["a."], file)` con una fila "nota a. b" y otra "ab" trae solo la primera; `localSearch(["c+"])`
  y `localSearch(["🔥"])` no lanzan.
- Unicode61: `localSearch(["ea sync"], file)` da los mismos ids y en el mismo orden que una copia de la función de hoy
  pegada en el test como `legacyLocalSearch`.
- Una base sin `observations_fts` → `localSearch` devuelve `null`.
- `searchArgs("x", dir)` sin `.instance-id` en `dir` no trae `--all`; con el archivo, sí.

**Mutaciones que tienen que morir**

- Quitar los lookarounds del regex de palabra completa (buscar el corto como subcadena) → falla el escenario
  `["ea sync"]` (entra la #2, "idea").
- Quitar el escape de `escapado` → falla el escenario `["a."]` (entra "ab").
- Volver a podar los cortos en `docFreq` con trigram (devolver 0 en vez de `null`) → falla `docFreq(["ea","sync"])`.
- `searchArgs` que agrega `--all` siempre → falla el caso sin `.instance-id`.

**NO tocar:** `settings.json`, el resto de `hooks/`, `scripts/`, `~/.engram/` (el test real solo lo lee) y el archivo
de tests de aceptación.

**Do not add:** stemming, quitar tildes en el filtro de términos cortos, caché de resultados, otra base o índice, ni
cambios a `tokenize`, `buildQueries`, `render` o al bloque de stdin.

**Modelo:** `sonnet` — cambia la búsqueda de un hook que corre en cada prompt, con dos esquemas de índice.

### Fase 2 — Instrucciones del harness: `mem_update` con `expected_project`

**Worktree:** `C:/Users/TradeStars/.claude/.worktrees/sesiones`
- **Grupo:** G1
- **Tipo:** docs
- **Ejecutor:** ragnar
- **Archivos:**
  - `skills/_shared/engram-convention.md` (modificar)
  - `commands/sdd-apply.md` (modificar)
  - `skills/sdd-apply/SKILL.md` (modificar)
  - `agents/sdd-apply.md` (modificar)
  - `commands/ragnar-fase.md` (modificar: solo L642)
  - `commands/ragnar-semanal.md` (modificar: solo L20)

**Depende de:** nada. Comprobar: `rg -n "expected_project" skills commands agents` no encuentra nada.

**Contexto que necesitas**

Engram 3.x rechaza `mem_update` sin `expected_project`. El valor es el proyecto con el que se guardó la memoria (el
mismo `project` de su `mem_save`). La doc de 3.7.0 dice que no hay que leer la observación destino para inventar el
valor que falta. 1.16.1 no lo usa. Fuente: la doc de 3.7.0 (decisión 14); no se midió en esta PC con un comando: P1
del runbook lo comprueba con un `mem_update` real después del corte. Líneas de hoy:

- `skills/_shared/engram-convention.md:108`: `mem_update(id: {observation-id}, content: "{updated full content}")`
- `skills/_shared/engram-convention.md:111`: ``Use `mem_update` when you have the exact ID. Use `mem_save` with same `topic_key` for upserts.``
- `commands/sdd-apply.md:36`: `  mem_update(id: {tasks-observation-id}, content: "{updated tasks with [x] marks}")`
- `skills/sdd-apply/SKILL.md:49`: `… Mark tasks complete via `mem_update(id: {tasks-observation-id}, content: "...")`. …`
- `skills/sdd-apply/SKILL.md:51`: ``(`mem_update` for tasks)``
- `skills/sdd-apply/SKILL.md:182` y `agents/sdd-apply.md:41`: ``via `mem_update` (engram)``
- `commands/ragnar-fase.md:642`: ``in place with `mem_update` before going on.``
- `commands/ragnar-semanal.md:20`: ``…, fix them in place with `mem_update` ``. La L21 (el `select:`) no cambia.

Las líneas `tools:` del frontmatter (`agents/jd-fix-agent.md`, `agents/sdd-onboard.md`, `agents/sdd-init.md`,
`agents/sdd-apply.md`) nombran `mcp__plugin_engram_engram__mem_update` y **no** se tocan: el prefijo no cambia
(decisión 2).

**Interfaces**

- ninguna — es texto que leen los agentes. La firma MCP que documenta es
  `mem_update(id, expected_project, content?, title?, …)`.

**Qué hacer**

En cada paso cambia solo el texto citado dentro de su línea, sin reacomodar el texto: no partas ni juntes líneas, no
re-envuelvas el párrafo y no toques las líneas vecinas.

1. `engram-convention.md:108` → `mem_update(id: {observation-id}, expected_project: "{project}", content: "{updated full content}")`.
   Después de la L111 agrega:
   ``Always pass `expected_project`: the project you saved that observation under (the `project` of its `mem_save`). Never read the observation to fill it in. Engram 3.x rejects `mem_update` without it.``
2. `commands/sdd-apply.md:36` → `  mem_update(id: {tasks-observation-id}, expected_project: "{project}", content: "{updated tasks with [x] marks}")`.
3. `skills/sdd-apply/SKILL.md`: en la L49 ``mem_update(id: {tasks-observation-id}, expected_project: "{project}", content: "...")``;
   en la L51 ``(`mem_update` with `expected_project` for tasks)``; en la L182 ``via `mem_update` with `expected_project` (engram)``.
4. `agents/sdd-apply.md:41` → ``via `mem_update` with `expected_project` (engram)``.
5. `commands/ragnar-fase.md:642` → ``in place with `mem_update` (pass `expected_project`: the project you saved the record under) before going on.``
6. `commands/ragnar-semanal.md:20` → ``…, fix them in place with `mem_update` (pass `expected_project`: the record's project as `registros` lists it)``.

**Verificación**

```bash
rg -n "expected_project" skills commands agents
```

**Criterio de aceptación**

- [ ] Toda línea que nombra `mem_update` en los seis archivos, salvo las `tools:` y las de `select:mcp__`, trae
      `expected_project` en esa línea o en la siguiente.
- [ ] Ninguna línea `tools:` de `agents/*.md` cambió.
- [ ] El diff se limita a las líneas listadas más la frase nueva.
- [ ] Ninguna línea cambió de corte (mismo número de líneas en cada archivo, salvo la frase nueva de `engram-convention.md`).
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 3 (restos de la edición) y 5 (reescrituras fuera
      de alcance).

**Must keep working**

- Los agentes `sdd-*` y `jd-*` cargan las mismas herramientas porque sus líneas `tools:` no cambian (lectura del diff; fase de docs).
- `/ragnar-semanal` sigue cargando `mem_update` con el mismo `select:` (lectura del diff; fase de docs).
- Impacto externo: estos lectores de `mem_update` viven fuera de git y esta fase no los toca:
  - Codex: `~/.codex/engram-instructions.md:39` y `~/.codex/AGENTS.md:121` (`Know exact ID to fix → use mem_update`);
    se ajustan a mano en el runbook (P6).
  - La skill del plugin 0.1.1 (`~/.config/opencode/plugins/cache/engram/engram/0.1.1/skills/memory/SKILL.md:76`): el plugin
    queda fijo en 0.1.1 (decisión 2) y su texto sigue sin `expected_project`; la regla nueva de
    `engram-convention.md` es la que leen los agentes del harness, y un `mem_update` sin el campo lo rechaza 3.x sin
    escribir nada.
  - OpenCode (`~/.config/opencode/AGENTS.md:123`, `skills/_shared/engram-convention.md:108`, `skills/sdd-apply/SKILL.md`
    y `plugins/engram.ts`; sin cambios desde el 2026-06-04): fuera de uso y fuera de este plan.
  - Hermes no expone `mem_update` (su `config.yaml` L2407-2413 solo habilita cuatro tools de lectura);
    `rg -l "mem_update" C:/Users/TradeStars/AppData/Local/hermes/skills C:/Users/TradeStars/AppData/Local/hermes/SOUL.md`.

**Mapa de impacto**

- Búsqueda: `rg -l "mem_update" skills commands agents`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `agents/jd-fix-agent.md` | lista `tools:` del agente | sin cambio | ninguno — frontmatter intacto |
| `agents/sdd-onboard.md` | lista `tools:` del agente | sin cambio | ninguno — frontmatter intacto |
| `agents/sdd-init.md` | lista `tools:` del agente | sin cambio | ninguno — frontmatter intacto |

**NO tocar:** las líneas `tools:` de `agents/`, `hooks/`, `settings.json`, `CLAUDE.md`, `docs/` y el resto de las
líneas de los seis archivos (en `commands/ragnar-fase.md`, todo salvo la L642: el paso "Improvement record" de la
sección 11 lo cambia la Fase 10).

**Do not add:** ejemplos nuevos de `mem_update`, cambios a las líneas `tools:` o `select:`, reglas sobre otros campos
de 3.x, ni ediciones a los lectores fuera de git (Codex, plugin, OpenCode).

**Modelo:** `haiku` — seis ediciones de texto exacto, sin decisiones.

### Fase 3 — Candado de sync y unión del manifest

**Worktree:** `C:/Users/TradeStars/.claude/.worktrees/sesiones`
- **Grupo:** G1
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `scripts/engram-sync-lock.js` (crear)
  - `scripts/engram-sync-lock.test.js` (crear)
  - `scripts/engram-sync-manifest.js` (crear)
  - `scripts/engram-sync-manifest.test.js` (crear)

**Depende de:** nada. Comprobar: `test ! -e scripts/engram-sync-lock.js`.

**Contexto que necesitas**

Piezas puras que usa el CLI de sync (Fase 4). Sin llamadores todavía.

**Candado.** Varias sesiones de Claude Code (hoy 12 a la vez) cierran y abren sin coordinarse. Un solo sync por repo a
la vez. El candado es una carpeta `<gitDir>/engram-sync.lock` (dentro de `.git`, así git nunca la ve) creada con
`fs.mkdirSync` sin `recursive`, que es atómico en Windows y lanza `EEXIST` si ya existe. Adentro va `owner.json`:
`{ "pid": 123, "startedAt": 1795000000000, "op": "push" }`.

- Vencido si el pid no vive (`process.kill(pid, 0)`; `EPERM` cuenta como vivo) o si, con el pid vivo, tiene más de
  `STALE_MS` (60 min). Una carpeta sin `owner.json` (el dueño murió entre `mkdir` y escribir) es huérfana y se reclama
  si su `mtime` tiene más de 30 s.
- **Por qué 60 min.** Un dueño vivo nunca puede parecer vencido: `STALE_MS` tiene que ser mayor que lo más que el CLI
  de la Fase 4 retiene el candado. Una pasada de `push` con todos sus timeouts: pasos 2 y 6 (git `status`/`add`/
  `diff`/`commit`, 30 s cada uno) 180 s + `pull --rebase` 60 s + `rebase --abort` 30 s + `sync --import` 300 s +
  `sync --all` 600 s + `push` 120 s, `pull --rebase` 60 s y `push` 120 s del reintento = 1470 s. Contando solo los
  timeouts largos da 1260 s; con el pendiente, el dueño repite una vez sin soltar (Fase 4, paso 8): 2 × 1470 s = 2940 s
  (49 min). 60 min deja margen.
- **Medido el 2026-11-23** (Node 24.11.1, Windows 11, 16 procesos que arrancan a la vez sobre la misma ruta, 5 rondas):

  ```text
  $ node m3.js     # cada hijo: fs.mkdirSync(target)  o  fs.renameSync(target, target + ".stale-" + process.pid)
  mkdir ronda 0 {"EEXIST":15,"ok":1}        (las 5 rondas: 1 ok y 15 EEXIST)
  rename ronda 0 {"ok":4,"ENOENT":12}  quedan: 1 L.stale-15256
  rename ronda 1 {"ok":9,"ENOENT":7}   quedan: 1 L.stale-39080
  rename ronda 2 {"ok":9,"ENOENT":7}   quedan: 1 L.stale-5532
  ```

  `mkdirSync` es atómico: gana uno. **`renameSync` de una carpeta NO lo es en Windows**: varios procesos reciben `ok`
  renombrando la misma carpeta y queda una sola, con el nombre del último. Por eso **nunca se renombra una carpeta de
  candado**: el reclamo se serializa con una segunda carpeta, la puerta, creada también con `mkdir`.
- **Medido el 2026-11-23, el reclamo** (16 procesos sobre un candado de pid muerto, 25 rondas, los ganadores siguen
  vivos hasta que la sonda termina la ronda): el reclamo con `rename` + relectura + `rename` de vuelta + `mkdir` final
  dejó **8 de 25 rondas con 0 ganadores** (el candado muerto vuelve a su lugar por el `rename` de vuelta tras una
  relectura `null`); el reclamo con puerta dio **0 de 25 rondas sin exactamente un ganador, dos corridas**.
- **Reclamo** de un candado vencido o huérfano (`L` = `<gitDir>/engram-sync.lock`, puerta `G` = `L + ".reclaim"`), en
  orden:
  1. juzga al dueño leído (`{ pid, startedAt }`, o `null` si no hay `owner.json`). El vencimiento usa el `isAlive`
     inyectado en `tomarCandado`, nunca `pidVivo` fijo;
  2. `mkdirSync(G)`. `EEXIST` → otro está reclamando: `ok: false`. Única excepción: una puerta cuyo `mtime` tiene más de
     `ORPHAN_DIR_MS` (30 s; su reclamador murió adentro) se borra con `rmdirSync` y se intenta el `mkdirSync(G)` una
     sola vez más; un segundo `EEXIST` → `ok: false`;
  3. dentro de la puerta, relee `L/owner.json`. Si ya no es el dueño juzgado (mismo `pid` y `startedAt`, o los dos
     `null`) o ya no está vencido (o huérfano viejo) → `ok: false`. Si `L` ya no existe, salta al paso 5;
  4. `rmSync(L, { recursive: true, force: true })`;
  5. crea el candado como un `tomarCandado` libre: `mkdirSync(L)` decide; `EEXIST` → `ok: false` con el dueño nuevo;
  6. la puerta se borra con `rmdirSync(G)` en un `finally`, gane o pierda, y un error al borrarla no cambia el
     resultado.
- **Si falla:** si escribir `owner.json` después del `mkdir` falla, borra su propia carpeta y da `ok: false`. Cualquier
  otro error de `fs` (`EPERM`, `EBUSY`) en el reclamo → `ok: false`, sin borrar nada más que su propia puerta.
- **Límite conocido:** el borrado de una puerta huérfana (paso 2) no es atómico. Dos reclamadores que la ven vieja a la
  vez pueden borrar uno la puerta recién creada por el otro. Solo pasa si un proceso murió dentro de la puerta (una
  ventana de milisegundos) y otros dos reclaman a la vez 30 s después; se acepta.
- **`soltar()`** borra la carpeta solo si `owner.json` sigue con su `pid` y su `startedAt`; si no (lo reclamaron o ya no
  existe), no hace nada. Llamarlo dos veces no lanza.
- **Pendiente:** si el candado está tomado, el hook no espera. Escribe `<gitDir>/engram-sync.pending` con la op
  (`push` gana sobre `pull`) y sale. El dueño, antes de soltar, lee y borra el pendiente y repite una vez (Fase 4).

**Estados del candado** (`L` = `<gitDir>/engram-sync.lock`, `P` = `<gitDir>/engram-sync.pending`):

| Estado | Cómo se ve | `tomarCandado` | `verCandado` | Transición |
|---|---|---|---|---|
| libre | no existe `L` | `mkdir` → `ok: true` | `null` | → tomado |
| tomado | `L/owner.json` con pid vivo y menos de `STALE_MS` | `ok: false`, `dueno` | el dueño | `soltar()` del dueño → libre |
| vencido | pid muerto, o pid vivo con más de `STALE_MS` | reclamo con puerta (6 pasos) → `ok: true` | el dueño viejo | → tomado por el reclamador |
| reclamando | existe `L.reclaim` con `mtime` ≤ 30 s | `ok: false` | el dueño de `L` | → libre o tomado al cerrar la puerta |
| huérfano | `L` sin `owner.json`, `mtime` > 30 s | reclamo → `ok: true` | `null` | → tomado por el reclamador |
| huérfano reciente | `L` sin `owner.json`, `mtime` ≤ 30 s | `ok: false`, `dueno: null` | `null` | → tomado (el dueño escribe) o huérfano |
| pendiente | existe `P` con `pull` o `push` | no lo mira | no lo mira | `marcarPendiente` lo sube a `push`; `tomarPendiente` → sin `P` |

**Manifest.** Formato real de `.engram/manifest.json` (3.7.2 escribe `"version": 2`; 1.16.1 escribía `1`), con
indentación de 2 espacios:

```json
{
  "version": 2,
  "chunks": [
    { "id": "9da31b0c", "created_by": "TradeStars", "created_at": "2026-11-23T19:53:03Z", "sessions": 41, "memories": 8414, "prompts": 1 },
    { "id": "0fabe5dd", "created_by": "TradeStars", "created_at": "2026-11-23T22:03:19.9395321Z", "sessions": 6, "memories": 35, "prompts": 0 }
  ]
}
```

Los chunks son `.engram/chunks/<id>.jsonl.gz`, de solo agregado y con nombre único. Lo único que choca es el
manifest. Medido el 2026-11-23: dos PC exportaron sin traer (chunks `f2b576ad` y `c645173f` sobre el mismo manifest
base), la unión por `id` ordenada por `created_at` dejó un manifest válido, cada PC importó el chunk de la otra y al
re-exportar las dos dijeron "Nothing new to sync" (sin eco).

El driver de merge de git se llama con `%O %A %B` (base, nuestro, de ellos): escribe el resultado en `%A` y sale 0, o
sale distinto de 0 para dejar el conflicto. `mergeDriver` **ignora `%O`**: los chunks son de solo agregado, así que la
base no aporta nada que la unión de `%A` y `%B` no tenga (un `%O` ilegible o ausente no cambia el resultado).

**Entradas hostiles de `leerManifest`** (texto → resultado):

| Entrada | Resultado |
|---|---|
| `""` | lanza `ManifestInvalido` |
| `"null"` | `ManifestInvalido` |
| `"[]"` | `ManifestInvalido` |
| `'{"version":2}'` (sin `chunks`) | `ManifestInvalido` |
| `'{"version":2,"chunks":{}}'` | `ManifestInvalido` (`chunks` no es array) |
| `'{"version":"2","chunks":[]}'` | `ManifestInvalido` (`version` no es entero positivo) |
| `'{"chunks":[]}'` (sin `version`) | `ManifestInvalido` |
| `'{"version":2,"chunks":[{"created_at":"2026-11-23T19:53:03Z"}]}'` | `ManifestInvalido` (chunk sin `id`) |
| `'{"version":2,"chunks":[{"id":5,"created_at":"…"}]}'` | `ManifestInvalido` (`id` no es string) |
| `'{"version":2,"chunks":[{"id":"a","created_at":"ayer"}]}'` | `ManifestInvalido` (`Date.parse` da `NaN`) |
| `'{"version":2,"chunks":[]} basura'` | `ManifestInvalido` (JSON roto) |
| `"﻿" + manifest válido` | acepta (quita el BOM) |
| manifest válido con `\r\n` | acepta |
| chunk con un campo desconocido (`"org":"x"`) | acepta y lo conserva tal cual en la unión |
| clave extra de nivel superior (`"x":1`) | acepta; la unión solo lleva `version` y `chunks` (el formato medido no trae otras) |

**Degeneradas y dependencias que fallan:**

| Caso | Resultado |
|---|---|
| `chunks: []` en los dos lados | `{ version: max, chunks: [] }` |
| un lado con `chunks: []` | los chunks del otro, ordenados |
| un id repetido dentro de un mismo lado | queda la primera aparición |
| el mismo id en los dos lados con datos distintos | queda el de `ours` |
| dos chunks con el mismo `created_at` | desempata el `id` (orden de string) |
| un manifest de 10 000 chunks por lado | une en menos de 1 s |
| `mergeDriver` con `%A` o `%B` que no existe o no se lee | devuelve 1 y no escribe |
| `mergeDriver` con `%A` o `%B` que no es un manifest válido | devuelve 1 y no escribe |
| `mergeDriver` cuando escribir `%A` falla | devuelve 1 (git deja el conflicto) |

**Interfaces**

```js
// scripts/engram-sync-lock.js
const STALE_MS = 60 * 60 * 1000;
const ORPHAN_DIR_MS = 30 * 1000;
function pidVivo(pid)                                        // → boolean
function tomarCandado(gitDir, { op, pid = process.pid, now = Date.now(), isAlive = pidVivo } = {})
// → { ok: true, soltar: () => void } | { ok: false, dueno: { pid, startedAt, op } | null }
// soltar(): borra la carpeta solo si owner.json sigue con este pid y este startedAt
function verCandado(gitDir)                                  // → { pid, startedAt, op } | null; sin efectos
function marcarPendiente(gitDir, op)                         // op: "pull" | "push"; "push" no se pisa con "pull"
function tomarPendiente(gitDir)                              // → "pull" | "push" | null, y borra el archivo
function verPendiente(gitDir)                                // → "pull" | "push" | null; sin efectos, no borra
module.exports = { STALE_MS, ORPHAN_DIR_MS, pidVivo, tomarCandado, verCandado, marcarPendiente, tomarPendiente,
  verPendiente };
```

```js
// scripts/engram-sync-manifest.js
class ManifestInvalido extends Error {}
function leerManifest(texto)          // → { version: number, chunks: Chunk[] }; acepta BOM y CRLF; lanza ManifestInvalido
function unirManifests(ours, theirs)  // → { version: max(ours.version, theirs.version), chunks }
// chunks: unión por id (si el id está en los dos, queda el de ours); orden por Date.parse(created_at) y después por id
function serializarManifest(m)        // → JSON.stringify(m, null, 2) + "\n"
function mergeDriver(basePath, oursPath, theirsPath) // → 0 si escribió la unión en oursPath; 1 si un lado es ilegible
module.exports = { ManifestInvalido, leerManifest, unirManifests, serializarManifest, mergeDriver };
```

**Qué hacer**

1. Escribe primero los dos `.test.js` (`node:test`, carpetas en `fs.mkdtempSync(os.tmpdir())`) y ve que fallan.
2. Implementa las dos librerías con las firmas de **Interfaces**.

**Verificación**

```bash
node --test scripts/engram-sync-lock.test.js
node --test scripts/engram-sync-manifest.test.js
node --test tests/engram-v3/f03-candado-manifest.test.js
```

**Criterio de aceptación**

- [ ] Dos `tomarCandado` seguidos: el primero `ok`, el segundo `ok: false` con el `dueno` del primero.
- [ ] Un candado con pid muerto, uno con pid vivo y `startedAt` de hace 61 min y uno sin `owner.json` con `mtime` de
      hace 31 s se reclaman; uno con pid vivo de hace 59 min y uno sin `owner.json` de hace 5 s no.
- [ ] Dos (y 16) reclamadores en procesos distintos sobre el mismo candado vencido: un solo ganador, y queda un solo
      `owner.json`, el suyo. El test unitario repite la carrera de 16 procesos 10 rondas (los ganadores siguen vivos
      hasta el fin de la ronda) y, al terminar cada una, no queda ninguna `engram-sync.lock.reclaim` ni `.stale-*`.
- [ ] Un reclamador que juzgó vencido al dueño X y entra a la puerta cuando otro ya tomó un candado nuevo da
      `ok: false`, no borra nada y el `owner.json` nuevo queda intacto.
- [ ] Una puerta `engram-sync.lock.reclaim` con `mtime` de hace 31 s se borra y el reclamo sigue; una de hace 5 s da
      `ok: false` y la puerta sigue ahí.
- [ ] El reclamo usa el `isAlive` inyectado: con `isAlive: () => true` y `startedAt` de hace 59 min no reclama; con
      `isAlive: () => false`, sí.
- [ ] `soltar()` borra la carpeta; llamarlo dos veces no lanza; el `soltar()` de un dueño al que le reclamaron el
      candado no borra el del nuevo dueño.
- [ ] `verCandado` y `verPendiente` no cambian nada (mismos archivos y `mtime` antes y después).
- [ ] `marcarPendiente("pull")` después de `"push"` deja `"push"`; `tomarPendiente` lo devuelve una vez y después `null`.
- [ ] `unirManifests` de dos lados que agregaron chunks distintos da la unión, ordenada por `created_at`, sin duplicados
      y con `version` 2 aunque un lado tenga 1.
- [ ] `leerManifest` da el resultado de cada fila de la tabla de entradas hostiles.
- [ ] Las filas de degeneradas dan su resultado, incluido el de 10 000 chunks en menos de 1 s.
- [ ] `mergeDriver` con un lado ilegible devuelve 1 y no escribe; con `%O` ausente une igual.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 1 (estado que se desfasa: candado y pendiente) y
      4 (tests que no muerden: la carrera se prueba con procesos reales, no con llamadas en serie).

**Must keep working**

- Nada lo llama todavía; los tests de `scripts/` que existen siguen verdes: `scripts/worktrees.test.js`.
- Impacto externo: ninguno — módulos nuevos sin llamadores; `rg -l "engram-sync" C:/Users/TradeStars/.claude/.worktrees/sesiones/hooks C:/Users/TradeStars/.claude/.worktrees/sesiones/scripts C:/Users/TradeStars/AppData/Local/hermes/ragnar`.

**Mapa de impacto**

- Búsqueda: `rg -l "engram-sync" hooks scripts commands settings.json`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `scripts/engram-sync-lock.js` | candado del sync (lo usará la Fase 4) | archivo nuevo de esta fase | `scripts/engram-sync-lock.test.js` |
| `scripts/engram-sync-manifest.js` | unión del manifest (lo usará la Fase 4) | archivo nuevo de esta fase | `scripts/engram-sync-manifest.test.js` |
| `scripts/engram-sync.js` | CLI de la Fase 4: usa el candado y la unión del manifest | archivo de la Fase 4, posterior a esta; consume las Interfaces de esta fase sin cambiarlas | `tests/engram-v3/f04-engram-sync-cli.test.js` |
| `scripts/engram-sync.test.js` | unit test de la CLI de la Fase 4 | archivo de la Fase 4, posterior a esta | el mismo archivo |
| `hooks/engram-sync-start.js` | hook SessionStart de la Fase 5: lanza `pull --desde-hook` | archivo de la Fase 5, posterior a esta; no importa estas librerías | `tests/engram-v3/f05-hooks-reales.test.js` |
| `hooks/engram-sync-end.js` | hook SessionEnd de la Fase 5: lanza `push --desde-hook --motivo` | archivo de la Fase 5, posterior a esta; no importa estas librerías | `tests/engram-v3/f05-hooks-reales.test.js` |
| `hooks/engram-sync-hooks.test.js` | unit test de los hooks de la Fase 5 | archivo de la Fase 5, posterior a esta | el mismo archivo |
| `settings.json` | registra los hooks de la Fase 5 | archivo de la Fase 5, posterior a esta; nombra los hooks, no estas librerías | `hooks/engram-sync-hooks.test.js` |
| `commands/engram-push.md` | `/engram-push` de la Fase 6: corre `push` a mano | archivo de la Fase 6, posterior a esta; documenta el CLI de la Fase 4 | review de la Fase 6 |

**Tests de aceptación** — `tests/engram-v3/f03-candado-manifest.test.js`

- `tomarCandado` dos veces sobre el mismo `gitDir`: el segundo devuelve `ok: false` con el pid del primero.
- Un candado de un pid muerto se reclama y el nuevo dueño queda en `owner.json`.
- `marcarPendiente("push")` + `marcarPendiente("pull")` → `tomarPendiente()` da `"push"` y luego `null`.
- `unirManifests` de los dos manifests medidos (base `9da31b0c` + `0fabe5dd`, un lado con `f2b576ad` y el otro con
  `c645173f`) da los cuatro ids en orden `9da31b0c, 0fabe5dd, f2b576ad, c645173f`.
- `mergeDriver` sobre tres archivos temporales escribe en `%A` un JSON que `leerManifest` acepta, termina en `\n` y
  tiene los cuatro ids.
- 16 procesos hijos llaman a `tomarCandado` a la vez sobre un candado de un pid muerto: exactamente uno sale `ok`.
- `soltar()` de un dueño cuyo candado otro reclamó: la carpeta del nuevo dueño sigue y su `owner.json` no cambió.
- Un candado con pid vivo (el del test) y `startedAt` de hace 59 min no se reclama; de hace 61 min, sí.
- `verCandado` sobre un candado tomado da el dueño y `verPendiente` da `"push"`; después, `tomarPendiente` sigue dando
  `"push"` (no lo borraron).
- `leerManifest('{"version":"2","chunks":[]}')` y `leerManifest('{"version":2,"chunks":[{"id":"a","created_at":"ayer"}]}')`
  lanzan `ManifestInvalido`.

**Mutaciones que tienen que morir**

- `soltar()` que borra sin comparar `pid` y `startedAt` → falla "el `soltar()` de un dueño reclamado no borra el nuevo".
- Reclamo sin puerta (sin el `mkdirSync(L + ".reclaim")`) → falla la carrera de 16 procesos.
- Reclamo que borra `L` sin releer `owner.json` dentro de la puerta → falla la carrera de 16 procesos y el escenario del
  reclamador que llega tarde.
- Puerta que no se borra en el `finally` → falla "no queda ninguna `engram-sync.lock.reclaim`".
- `STALE_MS` de vuelta a 10 min → falla "pid vivo de hace 59 min no se reclama".
- `unirManifests` que ordena solo por `id` → falla el orden `9da31b0c, 0fabe5dd, f2b576ad, c645173f`.
- `verPendiente` que borra el archivo → falla "después, `tomarPendiente` sigue dando `push`".

**NO tocar:** todo lo que no esté en Archivos, y el archivo de tests de aceptación.

**Do not add:** espera ni reintentos dentro de `tomarCandado` (esperar es del CLI de la Fase 4), renovación del
candado, locks de archivo del sistema operativo, validación del contenido de los chunks ni dependencias nuevas.

**Modelo:** `sonnet` — concurrencia entre procesos en Windows y un formato ajeno.

### Fase 4 — CLI `scripts/engram-sync.js`: pull, push, instalar, estado y driver del manifest

**Worktree:** `C:/Users/TradeStars/.claude/.worktrees/sesiones`
- **Grupo:** G2
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `scripts/engram-sync.js` (crear)
  - `scripts/engram-sync.test.js` (crear)
  - `scripts/fixtures/engram-falso.js` (crear)

**Depende de:** Fase 3. Comprobar: `node -e "require('./scripts/engram-sync-lock.js').tomarCandado; require('./scripts/engram-sync-manifest.js').unirManifests"`.

**Contexto que necesitas**

El repo de la memoria es `~/engram-memoria`: privado (`Yainiel2104/engram-memoria`), rama `master` que sigue a
`origin/master`, `.gitignore` con `*.db *.db-wal *.db-shm` y la carpeta `.engram/` con `manifest.json` y `chunks/`.
Hoy no tiene `.gitattributes`. `core.autocrlf=true` viene del gitconfig de sistema
(`C:/Program Files/Git/etc/gitconfig`), no del global: `git config --show-origin --get-all core.autocrlf` →
`file:C:/Program Files/Git/etc/gitconfig	true`. Los repos temporales de los tests lo heredan igual, y eso es lo que
se quiere: reproducen el aviso LF→CRLF real. `init.defaultBranch` también viene de ahí (`master`).

Comandos de engram que se usan (3.7.2, cwd = el repo). Tiempos medidos el 2026-11-23 sobre una copia de la base
(revisión, §3, "Tiempos de 3.7.2 sin nada nuevo"); el comando de medición exacto no quedó anotado, y el runbook R2
paso 4 los vuelve a correr contra el binario real con `ENGRAM_REAL_BIN`:

- `engram version` → `engram 3.7.2` (425 ms)
- `engram sync --import` → importa los chunks de `.engram/` que la base no tiene. Sin nada nuevo: 1252 ms.
- `engram sync --all` → exporta todo lo nuevo (todos los proyectos) como un chunk y actualiza el manifest; sin nada
  nuevo imprime `Nothing new to sync — all memories already exported.` Sin nada nuevo: 16979, 12280 y 8185 ms; con
  una memoria nueva: 12177 ms.
- `engram sync --status` → conteos local/remoto/pendiente (2262 ms).
- `ENGRAM_DATA_DIR` cambia la carpeta de la base (los tests la usan). Medido: con el servidor del 7437 vivo,
  `ENGRAM_DATA_DIR=<carpeta vacía> engram stats --all` dio 0 observaciones.

La **puerta** (abajo) se evalúa antes del candado. Orden de `push` (cada paso con timeout; toda llamada sin timeout
propio en esta lista, `git status`/`add`/`diff`/`commit`/`config`/`rebase --abort`/`rev-list` y `engram version`,
lleva 30 s). Todas las llamadas externas son `spawn` async sin shell, con stdin cerrado: al vencer un timeout, en
Windows el CLI mata el **árbol** entero del hijo (`taskkill /PID <pid> /T /F` por ruta absoluta; si falla,
`hijo.kill()`), y en otro sistema solo al hijo directo (`SIGKILL`); después espera su `close` (tope 10 s) antes del
próximo comando. Límite conocido: un nieto MSYS (un `sleep` dentro de un `sh -c`) sobrevive a `taskkill /T`; los
hijos reales de git (`fetch`, `rebase`, `remote-https`, el driver) son nativos y mueren. `spawnSync` no sirve: en Windows su timeout mata solo al hijo directo (el wrapper `cmd/git.exe`) y el
git real o el `rebase`/`fetch` nieto sigue escribiendo mientras corre el `rebase --abort` (review de la Fase 4).

1. candado (`tomarCandado`). Si está tomado: en modo hook, `marcarPendiente("push")` y sale 0; en modo manual, espera
   hasta 120 s probando cada 2 s y, si sigue tomado, sale 1 (stderr `engram-sync: error
   candado-ocupado`; el pid del dueño va en el log: `error candado ocupado por <pid>`).
2. primero restaura, dentro de `.engram .gitattributes`, lo que solo cambió en fin de línea: lo staged con
   `git reset -q --` y lo no staged con `git checkout --` ("solo fin de línea" = sale en `git diff [--cached]
   --name-only` y no en el mismo con `--ignore-cr-at-eol`). Después, si `git status --porcelain -- .engram
   .gitattributes` no está vacío (un run anterior murió a medias, con cambios staged o no), hace `git add` de eso y un
   commit `chore(engram): sync pendiente <host>`.
3. `git pull --rebase` (60 s), **sin `--autostash`**. Un conflicto del manifest lo resuelve el driver; otro conflicto:
   `git rebase --abort` y sale 1. Un archivo con un cambio real fuera de `.engram` hace fallar el pull a la vista
   (exit 1, `error arbol-sucio`), no se esconde en un stash: con `--autostash`, un pop que choca deja `UU` con
   marcas y el repo trabado para siempre (review de la Fase 4).
4. `engram sync --import` (300 s).
5. `engram sync --all` (600 s).
6. la misma restauración de fin de línea del paso 2; `git add -- .engram .gitattributes`; si
   `git diff --cached --quiet` da 1, commit `chore(engram): sync <host> <ISO>`.
7. corre si este run commiteó en el paso 6 **o** si `git rev-list --count @{u}..HEAD` da más de 0 (un commit de un run
   anterior: un `sync pendiente`, o uno cuyo push falló); si da 0 (o falla), no toca el remoto. `git push` (120 s). Si
   lo rechaza por no ser fast-forward: `git pull --rebase` (60 s) y `git push` (120 s) una vez más. Cuando sube algo,
   el `ok` lleva `commit <sha de HEAD>`, leído después del push (el reintento rebasea), aunque ese commit sea de un
   run anterior; `nada nuevo` es que no había nada
   que subir.
8. **antes de soltar**, `tomarPendiente()`. Si da una op, repite desde el paso 2 con **esa** op (`push`: pasos 2-7;
   `pull`: pasos 2-4), sin soltar el candado, una sola vez. Después suelta el candado. Un pendiente que llega durante
   la repetición queda en disco para el próximo dueño.

`pull` = pasos 1-4 y 8 (en modo hook, si está tomado, `marcarPendiente("pull")`).

**El dueño verifica que sigue siéndolo.** El CLI fija `const startedAt = Date.now()` una vez y toma el candado con
`tomarCandado(gitDir, { op, now: startedAt })` (la firma de la Fase 3 ya acepta `now`). Antes de cada paso 2-7, y antes de
cada paso de la repetición del 8, compara `verCandado(gitDir)` con `{ pid: process.pid, startedAt }`. Si no coincide (el
candado ya no existe o es de otro), corta: log `error candado-perdido`, exit 1, sin correr ese paso ni ningún otro y
**sin `soltar()`**. Por qué: `STALE_MS` mide tiempo de reloj y no de ejecución. Si Windows se suspende con un sync a
medias, al despertar otro proceso lo ve vencido y lo reclama con el pid todavía vivo (review de la Fase 3, 2026-11-24).
**Límite conocido:** el chequeo va entre pasos; lo que pasa en medio de un paso no lo ve.

**Secuencia de `push` con pendiente** (A y B son dos sesiones; `P` = el archivo de pendiente):

| Momento | A | B | Candado | `P` |
|---|---|---|---|---|
| t0 | toma el candado, corre pasos 2-7 | — | A | — |
| t1 | sigue | `push --desde-hook`: tomado → `marcarPendiente("push")`, sale 0 | A | `push` |
| t2 | termina el paso 7; `tomarPendiente()` → `push` | — | A | — |
| t3 | repite pasos 2-7 sin soltar (exporta lo de B) | — | A | — |
| t4 | `tomarPendiente()` no se vuelve a llamar; suelta | — | libre | lo que llegó en t3, si llegó |

Si A muere en t3, el candado queda vencido (pid muerto) y el próximo `push` lo reclama (Fase 3).

**Si falla cada paso** (todos escriben `<ISO> <pid> <op> error <detalle>` en el log, con un `<detalle>` que nombra el
paso, y sueltan el candado):

| Paso | Falla | Qué pasa |
|---|---|---|
| puerta | `engram` no existe (`ENOENT`) o no responde en 30 s | hook: `omitido: engram`, exit 0; manual: exit 3 |
| 2 | `git commit` rc≠0 o timeout | exit 1; el árbol sucio queda para la próxima corrida |
| 3 | timeout de 60 s | mata el árbol de git, `git rebase --abort` si quedó un rebase a medias, exit 1 |
| 3 | conflicto que no es del manifest | `git rebase --abort`, exit 1 |
| 3 | credenciales (`GIT_TERMINAL_PROMPT=0`) | exit 1, log `credenciales` |
| 4 | `sync --import` rc≠0, `ENOENT` o timeout de 300 s | exit 1; no exporta ni commitea |
| 5 | `sync --all` rc≠0 o timeout de 600 s | exit 1; un chunk a medias queda sin commitear y lo levanta el paso 2 de la próxima |
| 6 | `git commit` rc≠0 | exit 1; el paso 2 de la próxima corrida lo commitea |
| 7 | rechazo dos veces, red o timeout | exit 1; el commit local queda y lo sube el `git push` de la próxima |
| 8 | la repetición falla en cualquier paso | igual que ese paso; suelta el candado |
| 2-8 | `verCandado` ya no es `{ pid: process.pid, startedAt }` | log `error candado-perdido`, exit 1; no corre el paso y **no** suelta (el candado es de otro) |

Entorno de todo `git`: `GIT_TERMINAL_PROMPT=0` y `GCM_INTERACTIVE=never`, para que nunca abra un prompt de
credenciales; un fallo de credenciales se loguea y sale 1.

**Puerta (`listo`).** En modo hook, `pull` y `push` no hacen nada (log `omitido: <motivo>` y salen 0) si falta una de:

- `ENGRAM_SYNC_DISABLE` distinto de `1`;
- `engram version` responde con mayor ≥ 3;
- existe `<dataDir>/.instance-id` (`dataDir` = `ENGRAM_DATA_DIR` o `~/.engram`);
- el repo tiene `.git` y su `.gitattributes` trae `merge=engram-manifest`;
- `git config merge.engram-manifest.driver` no está vacío.

En modo manual, la misma puerta sale 3 con el motivo en stderr.

**Intervalo mínimo:** en modo hook, `push` con `--motivo clear` o `--motivo resume` no hace nada si el último push que
terminó bien fue hace menos de 120 s (marca `<gitDir>/engram-sync.last-push`, con epoch ms). Se mira **antes** de la
puerta: leer un archivo, sin correr `engram version`.

**`instalar`**, en este orden:

1. **primero**, antes de escribir nada: `<gh> repo view --json visibility -q .visibility` (30 s), con cwd = el repo.
   `<gh>` es `ENGRAM_SYNC_GH` o `"gh"`; si termina en `.js`, se corre con `process.execPath` (así los tests usan un
   `gh` falso). Si da `PUBLIC`, sale 1 y no escribe nada. Si `gh` no está (`ENOENT`), falla o tarda, avisa en stderr y
   sigue;
2. escribe `.gitattributes` con exactamente estas dos líneas, sin duplicarlas si ya están:
   `* -text` y `.engram/manifest.json merge=engram-manifest`; enseguida rehace con `git checkout --` (en todo el
   árbol) los archivos cuyo único cambio es el fin de línea: los que se sacaron antes de `* -text` quedaron en CRLF
   (`core.autocrlf=true`) y se ven modificados. Un cambio real (también en `.gitignore`) queda como está;
3. `git config merge.engram-manifest.name "union de manifest de engram"`;
4. `git config merge.engram-manifest.driver "node \"<ruta absoluta de este script con />\" merge-manifest %O %A %B"`;
5. no commitea: el primer `push` sube `.gitattributes`.

**`estado`** (solo lectura, `git --no-optional-locks status --porcelain`: sin la opción, `git status` reescribe
`.git/index` y toma `index.lock`, y un `git add` de un sync en paralelo puede fallar): imprime un JSON con `version`, `instanceId` (boolean), `repo`, `rama`, `limpio`,
`syncStatus` (texto de `engram sync --status`), `candado` (`verCandado(gitDir)`: el dueño o `null`), `pendiente`
(`verPendiente(gitDir)`) y las últimas 10 líneas del log. Nunca llama a `tomarCandado` ni a `tomarPendiente`.

**Log:** `ENGRAM_SYNC_LOG` o `~/.config/opencode/plugins/harness/state/engram-sync.log` (`/hooks/state/` está en `.gitignore`). Una
línea por evento: `<ISO> <pid> <op> <evento> <detalle>`. Si el log pasa de 1 MB, se renombra a `.1` antes de escribir.
Cada corrida termina con una sola línea final, con uno de estos eventos: `ok` (detalle `commit <sha>` o `nada nuevo`),
`omitido <motivo>`, `pendiente` (modo hook con el candado tomado) o `error <detalle>`.

**Binario:** `ENGRAM_BIN`, o `path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "engram", "bin", "engram.exe")`, o `"engram"`.
Si la ruta termina en `.js`, se corre con `process.execPath` (así los tests usan `scripts/fixtures/engram-falso.js`).

**Engram falso** (`scripts/fixtures/engram-falso.js`): `version` imprime `engram ${ENGRAM_FALSO_VERSION || "3.7.2"}`;
`sync --all` crea `.engram/chunks/<8 hex>.jsonl.gz` y agrega la entrada al manifest (o imprime "Nothing new" si
`ENGRAM_FALSO_NADA=1`); `sync --import` imprime `Imported 0 new chunk(s)`. Cada llamada agrega una línea JSON
`{ args, cwd, inicio, fin }` a `ENGRAM_FALSO_REGISTRO`. Solo `sync --all` espera `ENGRAM_FALSO_DEMORA_MS` (default 0)
antes de escribir el chunk; `version`, `sync --import` y `sync --status` responden enseguida. Con
`ENGRAM_FALSO_ESPERA_ARCHIVO=<ruta>`, `sync --all` crea `<ruta>.esperando` y espera (sondeo de 25 ms, tope 60 s) a
que exista `<ruta>` antes de escribir el chunk: así un test sabe que el CLI ya está en el paso 5 y lo suelta cuando
quiere, sin carreras de tiempo.

**Fixtures de los tests** (en `fs.mkdtempSync(os.tmpdir())`):

- el remoto es `git init --bare --initial-branch=master` y nace con un commit en `master` (hecho desde un clon semilla)
  que trae `.gitignore` (`*.db *.db-wal *.db-shm`) y `.engram/manifest.json` con el chunk base `9da31b0c` y su
  `.engram/chunks/9da31b0c.jsonl.gz`;
- los clones A y B salen de ese remoto, con `user.name`/`user.email` locales;
- `ENGRAM_SYNC_LOG` apunta a un archivo del tmp (nunca a `~/.config/opencode/plugins/harness/state/`), `ENGRAM_BIN` al falso,
  `ENGRAM_DATA_DIR` a una carpeta del tmp con o sin `.instance-id`, `ENGRAM_FALSO_REGISTRO` a un archivo del tmp y
  `ENGRAM_SYNC_GH` a un `gh` falso en JS que imprime `ENGRAM_FALSO_GH_VISIBILIDAD` (default `PRIVATE`);
- `core.autocrlf` se hereda del gitconfig de sistema (arriba): los tests no lo fijan.

**Entradas hostiles de la línea de comandos** (argv → resultado):

| argv | Resultado |
|---|---|
| (sin argumentos) | exit 2, uso en stderr |
| `borrar` | exit 2 (op desconocida) |
| `PUSH` | exit 2 (las ops van en minúscula) |
| `push --repo` (sin valor) | exit 2 |
| `push --repo ""` | exit 2 |
| `push --repo R --repo S` | exit 2 (repetido) |
| `push --motivo` (sin valor) | exit 2 |
| `pull --motivo clear` | exit 2 (`--motivo` es solo de `push`) |
| `push --desconocido` | exit 2 |
| `push --desde-hook=1` | exit 2 (es un flag sin valor) |
| `merge-manifest a b` (dos rutas) | exit 2 |
| `push --repo C:/no/existe` | manual: exit 3 (`sin .git`); con `--desde-hook`: exit 0 y log `omitido` |
| `push --repo relativo` | se resuelve contra el cwd |
| `push --motivo "clear; rm -rf ~"` | un solo argumento, sin shell: va tal cual al log, no al intervalo mínimo |

**Interfaces**

```text
node scripts/engram-sync.js pull     [--repo R] [--desde-hook]
node scripts/engram-sync.js push     [--repo R] [--desde-hook] [--motivo M]
node scripts/engram-sync.js instalar [--repo R]
node scripts/engram-sync.js estado   [--repo R]
node scripts/engram-sync.js merge-manifest <O> <A> <B>
--repo default: ENGRAM_SYNC_REPO o path.join(os.homedir(), "engram-memoria")
entorno: ENGRAM_BIN, ENGRAM_DATA_DIR, ENGRAM_SYNC_LOG, ENGRAM_SYNC_DISABLE, ENGRAM_SYNC_GH (default "gh"; .js → node)
exit: 0 ok o no-op; 1 error; 2 uso; 3 puerta cerrada (solo modo manual)
```

```js
// de la Fase 3 (scripts/engram-sync-lock.js), que este CLI usa tal cual
tomarCandado(gitDir, { op }) // → { ok: true, soltar } | { ok: false, dueno }
marcarPendiente(gitDir, op); tomarPendiente(gitDir) /* → op | null, borra */; verCandado(gitDir); verPendiente(gitDir)
// de la Fase 3 (scripts/engram-sync-manifest.js)
mergeDriver(basePath, oursPath, theirsPath) // → 0 | 1; ignora basePath
```

```js
// scripts/engram-sync.js (exportadas para los tests; el CLI corre solo si require.main === module)
module.exports = { listo, push, pull, instalar, estado, resolverBin, correr };
async function listo({ repo, bin, dataDir })   // → { ok: true } | { ok: false, motivo: string }
async function correr(comando, argumentos, { cwd, timeout, env }) // → { rc, stdout, stderr, enoent, timedOut }; mata el árbol al vencer
async function push({ repo, bin, desdeHook, motivo })  // → { ok, commit: string | null, omitido?: string }
async function pull({ repo, bin, desdeHook })          // → { ok, omitido?: string }
```

**Qué hacer**

1. Escribe primero `scripts/engram-sync.test.js` con repos reales: un remoto `git init --bare` y dos clones (PC A y
   PC B) en `os.tmpdir()`, `ENGRAM_BIN` apuntando al falso y `ENGRAM_DATA_DIR` a una carpeta temporal con o sin
   `.instance-id`. Ve que falla.
2. Implementa el CLI con `spawnSync`/`spawn` (sin shell), usando las librerías de la Fase 3.

**Verificación**

```bash
node --test scripts/engram-sync.test.js
node --test tests/engram-v3/f04-engram-sync-cli.test.js
```

**Criterio de aceptación**

- [ ] `instalar` deja `.gitattributes` con las dos líneas (correrlo dos veces no las duplica) y el driver en `.git/config`.
- [ ] Con el `gh` falso (`ENGRAM_SYNC_GH`) que responde `PUBLIC`, `instalar` sale 1 y no escribe nada: ni
      `.gitattributes` ni `.git/config` cambian.
- [ ] Con `ENGRAM_SYNC_GH` apuntando a una ruta que no existe, `instalar` avisa en stderr e instala igual.
- [ ] `push` en A sube un commit con el chunk nuevo y `.gitattributes`; `pull` en B lo trae y llama a `sync --import`.
- [ ] B tiene un chunk propio ya commiteado y sin subir cuando A hace `push`: el `push` de B trae el de A con
      `pull --rebase`, el driver une el manifest (los dos chunks en el manifest de B y del remoto) y el push sale bien.
- [ ] Un push de A que entra entre el `pull --rebase` y el `push` de B: el push de B es rechazado, rebasea, une y sale
      bien.
- [ ] Sin nada nuevo (`ENGRAM_FALSO_NADA=1`), `push` no crea commit.
- [ ] Puerta: sin `.instance-id`, con `ENGRAM_FALSO_VERSION=1.16.1` o sin el driver, `push --desde-hook` no llama a
      `sync` y sale 0; sin `--desde-hook` sale 3.
- [ ] Candado tomado: `push --desde-hook` sale 0 enseguida y deja `pending=push`; el dueño lo toma antes de soltar y
      repite los pasos 2-7 sin soltar el candado (en el registro, dos `sync --all` del mismo pid y ninguno de otro
      entre medio).
- [ ] Un árbol sucio en `.engram` de un run anterior se commitea antes del pull.
- [ ] Candado perdido: durante el `sync --all` de un `push` (con `ENGRAM_FALSO_ESPERA_ARCHIVO`: el test espera
      `<ruta>.esperando` y crea `<ruta>` recién después del reemplazo), el test reemplaza
      `owner.json` por el de otro dueño → el `push` sale 1 con `error candado-perdido` en el log, no hace commit ni
      `git push` (`git rev-list --count` del clon y del remoto iguales) y el `owner.json` del otro queda intacto. Este
      escenario va en `scripts/engram-sync.test.js`.
- [ ] `estado` no modifica nada (`git status`, el candado y el pendiente iguales antes y después).
- [ ] Cada fila de la tabla de argv da su resultado.
- [ ] Cada fila de "Si falla cada paso" que se puede simular con el falso (rc≠0 de `sync --import` y de `sync --all`,
      `ENOENT` de `ENGRAM_BIN`, rechazo del remoto) sale como dice la tabla y deja el candado libre.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 1 (estado que se desfasa: candado, pendiente y
      commit local sin subir) y 4 (tests que no muerden: nada de esperas fijas, se sondea el registro).

**Must keep working**

- El driver se puede llamar como lo llama git (`merge-manifest %O %A %B`) y une: `scripts/engram-sync-manifest.test.js`.
- El candado de la Fase 3 sigue igual: `scripts/engram-sync-lock.test.js`.
- Ningún archivo vivo nuevo lleva una ruta con nombre de usuario: `tests/rutas-portables.test.mjs` (ve los archivos
  nuevos después del `git add` del juez; ver Restricciones globales).
- Impacto externo: el repo real `~/engram-memoria` no se toca en ninguna prueba (solo repos temporales); GitHub tampoco;
  `rg -l "engram-memoria" C:/Users/TradeStars/.claude/.worktrees/sesiones/hooks C:/Users/TradeStars/.claude/.worktrees/sesiones/scripts C:/Users/TradeStars/AppData/Local/hermes/ragnar`.

**Mapa de impacto**

- Búsqueda: `rg -l "engram-sync" hooks scripts commands settings.json`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `scripts/engram-sync-lock.js` | candado (Fase 3) | lo importa este CLI, sin cambios | `scripts/engram-sync-lock.test.js` |
| `scripts/engram-sync-manifest.js` | unión del manifest (Fase 3) | lo importa este CLI, sin cambios | `scripts/engram-sync-manifest.test.js` |
| `scripts/engram-sync-lock.test.js` | tests de la Fase 3 | sin cambio | `scripts/engram-sync-lock.test.js` |
| `scripts/engram-sync-manifest.test.js` | tests de la Fase 3 | sin cambio | `scripts/engram-sync-manifest.test.js` |
| `hooks/engram-sync-start.js` | hook SessionStart de la Fase 5: lanza `pull --desde-hook` | archivo de la Fase 5, posterior a esta; solo usa la línea de comandos de esta fase | `tests/engram-v3/f05-hooks-reales.test.js` |
| `hooks/engram-sync-end.js` | hook SessionEnd de la Fase 5: lanza `push --desde-hook --motivo` | archivo de la Fase 5, posterior a esta; solo usa la línea de comandos de esta fase | `tests/engram-v3/f05-hooks-reales.test.js` |
| `hooks/engram-sync-hooks.test.js` | unit test de los hooks de la Fase 5 | archivo de la Fase 5, posterior a esta | el mismo archivo |
| `settings.json` | registra los hooks de la Fase 5 | archivo de la Fase 5, posterior a esta; nombra los hooks, no este CLI | `hooks/engram-sync-hooks.test.js` |
| `commands/engram-push.md` | `/engram-push` de la Fase 6: corre `push` a mano | archivo de la Fase 6, posterior a esta; documenta la salida de este CLI | review de la Fase 6 |

**Tests de aceptación** — `tests/engram-v3/f04-engram-sync-cli.test.js`

- Dos clones de un remoto bare: `push` en A y después `pull` en B → B tiene el chunk de A y el registro del falso
  muestra `sync --import` en B.
- Driver: B corre el `sync --all` del falso y commitea su chunk (sin subir); después A hace `push`; después B hace
  `push` → exit 0, el `pull --rebase` de B pasó por el driver (el `.engram/manifest.json` de B y el del remoto tienen
  el chunk de A y el de B, sin marcas de conflicto) y `git log` del remoto tiene los dos commits.
- Rechazo no fast-forward: B hace `push` con `ENGRAM_FALSO_ESPERA_ARCHIVO=<ruta>` (la espera cae en su `sync --all`,
  después de su `pull --rebase`); el test espera `<ruta>.esperando`, A hace `push` y termina, y recién ahí el test crea
  `<ruta>` → el primer `git push` de B es rechazado, B rebasea, une y sale 0; el remoto tiene los dos chunks. Con
  `ENGRAM_FALSO_DEMORA_MS=3000` el push de A (unos 4 s en esta PC) perdía la carrera 8 de 9 veces (review de la Fase 4).
- Con `ENGRAM_FALSO_NADA=1`, `push` no agrega commits (`git rev-list --count` igual).
- Commit varado: un `push` cuyo `git push` falla (`remote.origin.pushurl` inválido) sale 1 con un commit adelantado;
  el siguiente `push` (pushurl arreglado, `ENGRAM_FALSO_NADA=1`) sale 0 con `commit <sha>` y el remoto queda con el
  mismo `git rev-list --count` que el clon.
- Sin `.instance-id`: `push --desde-hook` sale 0 sin llamar a `sync`, y `push` sin el flag sale 3.
- Dos `push --desde-hook` a la vez con `ENGRAM_FALSO_DEMORA_MS=1500`: en el registro, ningún `sync --all` se pisa con
  otro, y hay como máximo dos, del mismo pid.
- `instalar` dos veces → `.gitattributes` tiene `* -text` y `.engram/manifest.json merge=engram-manifest` una vez cada una.
- `instalar` con `ENGRAM_FALSO_GH_VISIBILIDAD=PUBLIC` → exit 1, y no existe `.gitattributes` ni la clave
  `merge.engram-manifest.driver`.
- `estado` con el candado tomado y `pending=push` → el JSON trae los dos, y después siguen en disco.
- `push --repo` sin valor y `pull --motivo clear` → exit 2.
- Con la variable `ENGRAM_REAL_BIN` (la usa el runbook R2 con el 3.7.2 de staging) corre push y pull contra el
  binario real y una base temporal; sin ella el caso se salta.

**Mutaciones que tienen que morir**

- Paso 8 que suelta el candado antes de `tomarPendiente()` → falla "dos `sync --all` del mismo pid y ninguno de otro
  entre medio".
- `instalar` que escribe `.gitattributes` antes de consultar `gh` → falla el escenario `PUBLIC` (el archivo existe).
- Sin el reintento del paso 7 → falla el escenario del rechazo no fast-forward.
- `estado` que usa `tomarPendiente` en vez de `verPendiente` → falla "después siguen en disco".
- Puerta que no mira `.instance-id` → falla "sin `.instance-id` no llama a `sync`".

**NO tocar:** `scripts/engram-sync-lock.js`, `scripts/engram-sync-manifest.js`, `hooks/`, `settings.json` y el
archivo de tests de aceptación.

**Do not add:** escaneo de secretos (decisión 7), reintentos más allá de los de la lista, `git push --force`, `stash`,
otra rama que no sea la que sigue el clon, notificaciones, ni un servicio o daemon en segundo plano.

**Modelo:** `sonnet` — orquesta git y procesos con fallas parciales, candado y reintento.

### Fase 5 — Hooks SessionStart y SessionEnd que lanzan el sync aparte

**Worktree:** `C:/Users/TradeStars/.claude/.worktrees/sesiones`
- **Grupo:** G3
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `hooks/engram-sync-start.js` (crear)
  - `hooks/engram-sync-end.js` (crear)
  - `hooks/engram-sync-hooks.test.js` (crear)
  - `settings.json` (modificar: una entrada en `hooks.SessionStart` y la clave nueva `hooks.SessionEnd`)

**Depende de:** Fase 4. Comprobar: `node -e "require('./scripts/engram-sync.js')"` sale 0 (el CLI solo corre si
`require.main === module`, así que requerirlo no hace nada).

**Contexto que necesitas**

Hooks de Claude Code (doc oficial `code.claude.com/docs/en/hooks`):

- Reciben un JSON por stdin con `session_id`, `cwd`, `hook_event_name` y, en SessionEnd, `reason`
  (`clear`, `resume`, `logout`, `prompt_input_exit`, `other`).
- **SessionEnd** tiene un presupuesto compartido de 1,5 s por defecto. El `timeout` de cada hook lo sube hasta 60 s,
  pero acá no hace falta: el hook sale en menos de 2 s.
- **SessionStart:** matchers `startup`, `resume`, `clear`, `compact`, `fork`. Lo que imprime en stdout entra como
  contexto: estos hooks no imprimen nada.
- La doc no dice si un hijo desacoplado sobrevive al cierre de Claude Code en modo interactivo. Se mide en el runbook
  (P3). Si no sobrevive, no se pierde nada: lo que no se exportó sigue en la base y sale en el siguiente push.

Hoy `settings.json` tiene `hooks.SessionStart` en las L99-140 con cuatro entradas: gentle-ai `skill-registry` async
(L100-109), `routing-map.js` (L110-119), `relevo-hook.js` (L120-129) y `modo-sueno-hook.js` (L130-139). La L141 abre
`UserPromptSubmit`; las demás claves de `hooks` son `PreToolUse` (L173), `PostToolUse` (L205), `Stop` (L237) y
`PermissionRequest` (L259). No hay `SessionEnd`. Forma de una entrada (L110-119, en una línea):
`{"matcher":"","hooks":[{"type":"command","command":"node \"$HOME/.claude/hooks/routing-map.js\"","timeout":10}]}`.

`/config-audit` (`commands/config-audit.md` L35) junta `Object.keys(st.hooks)` en `hook_events_now`, y la L36 solo marca
los eventos de `hook_must_not_contain` (`docs/config-baseline.json` L25: `UserPromptSubmit`). Con esta fase,
`/config-audit` va a ver además `SessionEnd` en `hook_events_now`; no está en `hook_events_expected` (L20-24:
`SessionStart`, `PostToolUse`, `Stop`) pero ese campo no se compara, así que sale como informativo. Esta fase no cambia
la línea base.

**Entradas hostiles de stdin** (stdin → qué hace el hook):

| stdin | Resultado |
|---|---|
| vacío | lanza igual (en `end`, con `reason` `other`) y sale 0 |
| `null` | igual que vacío |
| `[]` | igual que vacío |
| `"texto"` | igual que vacío |
| `{"reason":` (JSON truncado) | igual que vacío |
| 70 KB de JSON válido (más de 64 KB) | lee hasta 64 KB, no parsea, lanza con `other`, sale 0 |
| bytes binarios | igual que vacío |
| `{"reason":5}` | `reason` no es string → `other` |
| `{"reason":"clear; rm -rf ~"}` | no es una de las cinco razones → `other` (nunca llega texto libre al argv) |
| `{"hook_event_name":"SessionEnd"}` (sin `reason`) | `other` |
| un stdin que nunca cierra | a los 150 ms sigue sin él, lanza y sale 0 |
| `"﻿" + '{"reason":"clear"}'` | `clear` (quita el BOM antes de parsear) |

Las cinco razones válidas son las de la doc: `clear`, `resume`, `logout`, `prompt_input_exit` y `other`.

**Dependencias que fallan:** `spawn` que lanza (por ejemplo `EMFILE`) → sale 0 sin escribir nada; un
`scripts/engram-sync.js` que no existe → el hijo muere solo y el hook ya salió 0.

**Interfaces**

```json
// settings.json → hooks.SessionStart (se agrega al final)
{"matcher":"startup|resume|clear","hooks":[{"type":"command","command":"node \"$HOME/.claude/hooks/engram-sync-start.js\"","timeout":5}]}
// settings.json → hooks.SessionEnd (clave nueva)
[{"matcher":"","hooks":[{"type":"command","command":"node \"$HOME/.claude/hooks/engram-sync-end.js\"","timeout":5}]}]
```

```js
// hooks/engram-sync-start.js y hooks/engram-sync-end.js
// 1. lee stdin (máximo 64 KB, 150 ms; si no es JSON sigue igual). 150 y no 300: el reloj corre después del
//    arranque de node (medido hasta ~1200 ms con Defender) y el hook tiene que salir en menos de 2000 ms; un payload
//    real llega y se cierra en el acto (review de la Fase 5). Perderlo da `other`: un push de más, nunca uno de menos.
// 2. si ENGRAM_SYNC_DISABLE === "1", sale 0
// 3. spawn(process.execPath, [path.join(__dirname, "..", "scripts", "engram-sync.js"), OP, "--desde-hook", ...extra],
//          { detached: true, stdio: "ignore", windowsHide: true, env: process.env }).unref()
//    OP = "pull" en start; "push" con ["--motivo", reason || "other"] en end
// 4. sale 0 siempre, incluso si spawn lanza; no escribe en stdout ni en stderr
// los pasos 1-4 corren solo si require.main === module: requerir el archivo no lee stdin ni lanza nada
module.exports = { argumentos };  // argumentos(evento, entrada) → array de argv, para el test
// argumentos("start", {})                 → [<script>, "pull", "--desde-hook"]
// argumentos("end", { reason: "clear" })  → [<script>, "push", "--desde-hook", "--motivo", "clear"]
// argumentos("end", { reason: "x; rm" })  → [<script>, "push", "--desde-hook", "--motivo", "other"]
```

**Qué hacer**

1. Escribe primero `hooks/engram-sync-hooks.test.js` y ve que falla.
2. Crea los dos hooks.
3. Agrega las dos entradas de **Interfaces** a `settings.json`, sin tocar el resto (JSON con la misma indentación).

**Verificación**

```bash
node --test hooks/engram-sync-hooks.test.js
node --test tests/engram-v3/f05-hooks-reales.test.js
node --test tests/rutas-portables.test.mjs
```

**Criterio de aceptación**

- [ ] Cada hook, lanzado de verdad con stdin JSON, sale 0 en menos de 2000 ms aunque el engram falso tarde 3 s.
- [ ] El proceso lanzado sigue vivo y termina su trabajo después de que el hook salió (el registro del falso tiene la
      llamada con `fin` posterior a la salida del hook).
- [ ] Con stdin vacío o basura, el hook sale 0 y lanza igual; cada fila de la tabla de stdin da su resultado.
- [ ] Con un stdin que nunca cierra, el hook sale 0 en menos de 2000 ms.
- [ ] Con `ENGRAM_SYNC_DISABLE=1` no lanza nada.
- [ ] `require("./hooks/engram-sync-start.js")` y `require("./hooks/engram-sync-end.js")` no leen stdin ni lanzan
      ningún proceso (el registro del falso queda vacío).
- [ ] Los hooks no escriben nada en stdout ni en stderr.
- [ ] `settings.json` sigue siendo JSON válido, conserva las cuatro entradas de SessionStart y suma las dos nuevas.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 1 (estado que se desfasa: dos cierres a la vez) y
      4 (tests que no muerden: sondeo con plazo, nunca una espera fija).

**Must keep working**

- Los hooks de SessionStart que ya existen siguen registrados igual: `hooks/engram-sync-hooks.test.js` lee
  `settings.json` y comprueba las cuatro entradas.
- Ninguna ruta con nombre de usuario en `settings.json` ni en los hooks: `tests/rutas-portables.test.mjs` (los hooks
  nuevos entran después del `git add` del juez; ver Restricciones globales).
- Antes del corte (1.16.1, sin `.instance-id`), los hooks no tocan ni la base ni el repo: `tests/engram-v3/f05-hooks-reales.test.js`.
- Impacto externo: el `session-start.sh` del plugin 0.1.1 también corre en SessionStart (arranca `engram serve` e
  importa solo si `<cwd>/.engram/manifest.json` existe, cosa que con `jq` ausente nunca pasa) y no choca con estos
  hooks. `settings.json` lo comparte la otra PC por git: allí la puerta los deja en no-op hasta que tenga 3.x y el repo
  instalado; `rg -l "SessionEnd" C:/Users/TradeStars/.claude/.worktrees/sesiones/settings.json C:/Users/TradeStars/.claude/plugins/cache/engram/engram/0.1.1/hooks`.

**Mapa de impacto**

- Búsqueda: `rg -l "SessionStart|SessionEnd" hooks scripts settings.json commands docs/config-baseline.json`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `settings.json` | registro de hooks | suma dos entradas, el resto igual | `hooks/engram-sync-hooks.test.js` |
| `commands/config-audit.md` | `/config-audit` lista los eventos de `settings.json` (L35-36) | verá `SessionEnd` en `hook_events_now`, como informativo; no es un evento prohibido | ninguno — comando de solo lectura; `hooks/engram-sync-hooks.test.js` comprueba que `settings.json` no suma `UserPromptSubmit` |
| `docs/config-baseline.json` | línea base de `/config-audit` (`hook_events_expected`, L20-24) | sin cambio: esta fase no la toca | ninguno — dato de referencia |
| `hooks/routing-map.js` | hook SessionStart que inyecta el patrón de trabajo | sin cambio: sigue registrado | `hooks/engram-sync-hooks.test.js` |
| `hooks/harness-mode.test.js` | test del hook de modo del harness (payload SessionStart) | sin cambio: no lee la lista de hooks | `hooks/harness-mode.test.js` |
| `hooks/reap-orphans.ps1.disabled` | script desactivado que nombraba SessionEnd | sin cambio: no está registrado | ninguno — archivo desactivado |

**Tests de aceptación** — `tests/engram-v3/f05-hooks-reales.test.js`

Fixture común: un remoto bare y un clon instalados en el tmp como en la Fase 4, y el entorno del hijo fijado por el
test: `ENGRAM_SYNC_REPO` = el clon, `ENGRAM_SYNC_LOG` = un archivo del tmp, `ENGRAM_DATA_DIR` = una carpeta del tmp,
`ENGRAM_BIN` = `scripts/fixtures/engram-falso.js` y `ENGRAM_FALSO_REGISTRO` = un archivo del tmp. La demora del falso
(`ENGRAM_FALSO_DEMORA_MS`) cae solo en `sync --all`. Ninguna espera es fija: el test sondea el registro o el log cada
100 ms con un plazo de 30 s, y antes de borrar el tmp espera la línea final del hijo en el log (evento `ok`, `omitido`,
`pendiente` o `error`, Fase 4).

- `node hooks/engram-sync-end.js` con stdin `{"hook_event_name":"SessionEnd","reason":"prompt_input_exit"}`,
  `.instance-id` presente y `ENGRAM_FALSO_DEMORA_MS=3000`: sale 0 en menos de 2000 ms y, dentro del plazo de 30 s, el
  registro del falso tiene `sync --all` con `fin` posterior a la salida del hook.
- `node hooks/engram-sync-start.js` en las mismas condiciones: el registro muestra `sync --import`, y no `sync --all`.
- Sin `.instance-id` en el `ENGRAM_DATA_DIR`: el log dice `omitido` y el registro queda sin llamadas a `sync`.
- Dos `engram-sync-end.js` seguidos: el registro tiene como máximo dos `sync --all` y no se pisan.
- Un hook con un stdin que nunca cierra sale 0 en menos de 2000 ms.
- `require` de cada hook desde el test no deja ninguna línea en el registro ni en el log.
- `settings.json` parseado: `hooks.SessionEnd[0].hooks[0].command` es `node "$HOME/.claude/hooks/engram-sync-end.js"`.

**Mutaciones que tienen que morir**

- `spawn` sin `detached`/`unref()` (o esperar al hijo) → falla "sale 0 en menos de 2000 ms".
- Leer stdin sin el tope de 150 ms → falla el escenario del stdin que nunca cierra.
- Correr el cuerpo sin el `require.main === module` → falla el escenario del `require`.
- Pasar `reason` sin validar → falla la fila `{"reason":"clear; rm -rf ~"}` (`argumentos` tiene que dar `other`).

**NO tocar:** `scripts/`, el resto de `settings.json`, los otros hooks y el archivo de tests de aceptación.

**Do not add:** salida en stdout o stderr, esperar al hijo, reintentos, matchers `compact` o `fork`, un hook en `Stop`
(decisión 5), ni cambios a `docs/config-baseline.json`.

**Modelo:** `sonnet` — procesos desacoplados en Windows y un registro de hooks que comparten las dos PC.

### Fase 6 — Comando `/engram-push` y manual del sync con los pasos de la otra PC

**Worktree:** `C:/Users/TradeStars/.claude/.worktrees/sesiones`
- **Grupo:** G3
- **Tipo:** docs
- **Ejecutor:** ragnar
- **Archivos:**
  - `commands/engram-push.md` (crear)
  - `docs/engram-sync.md` (crear)
  - `README.md` (modificar: una línea en la sección de Engram, L31)

**Depende de:** Fase 4. Comprobar: `rg -n "merge-manifest" scripts/engram-sync.js`.

**Contexto que necesitas**

Lo que documenta, con los nombres exactos de la Fase 4: `node "$HOME/.claude/scripts/engram-sync.js" pull|push|instalar|estado`,
`--repo`, `--motivo`, `ENGRAM_SYNC_REPO`, `ENGRAM_SYNC_DISABLE`, `ENGRAM_SYNC_LOG`, la puerta y los códigos de salida
0/1/2/3. El log está en `~/.config/opencode/plugins/harness/state/engram-sync.log`.

Comandos de este repo con frontmatter: `commands/harness.md` L1-4 (`description:` y `argument-hint:`) y
`commands/config-audit.md` L1-3 (solo `description:`). `/engram-push` no lleva argumentos: va como `config-audit.md`,
con solo `description:`. (`commands/costo.md` no tiene frontmatter: no lo uses de modelo.)
`/engram-push`:

1. corre `node "$HOME/.claude/scripts/engram-sync.js" push --motivo manual` y espera. Puede tardar 20-60 s, y hasta
   120 s más si otra sesión tiene el candado: con la herramienta Bash, pásale `timeout: 600000`, o córrelo en segundo
   plano (`run_in_background: true`) y espera su notificación. El timeout por defecto de 120 s lo cortaría a medias;
2. corre `node "$HOME/.claude/scripts/engram-sync.js" estado`;
3. reporta en 3 líneas: commit subido o "nada nuevo", pendiente local/remoto y, si salió 3, qué falta de la puerta.

`docs/engram-sync.md` (para personas y para Claude, con `~` y no rutas con usuario):

- cómo funciona: hooks, candado, pendiente, intervalo de 120 s, driver del manifest, `.gitattributes`;
- `#ID` local contra `sync_id` global: citar memorias nuevas por `topic_key` o título, no por `#ID`, si el texto
  va a leerse en la otra PC;
- proyecto por carpeta (decisión 10): `engram init tradestars` en el home y `engram init kainet` en la raíz del
  workspace; una carpeta con varios repos hijos y sin `config.json` da `ambiguous project` y no guarda;
- cómo apagarlo (`ENGRAM_SYNC_DISABLE=1`) y cómo leer el log;
- **pasos de la otra PC**, en orden:
  1. `git pull` de `~/.claude` (trae hooks, scripts y `settings.json`; la puerta los deja en no-op);
  2. cerrar Claude Code, Codex y Hermes en esa PC;
  3. bajar el zip de la release v3.7.2, comprobar el SHA256 de la decisión 1 y dejar `engram.exe` en
     `%LOCALAPPDATA%\engram\bin\` (guardar el viejo como `engram-<versión>.exe`);
  4. esa PC no tiene memorias propias (confirmado por el usuario el 2026-11-23): comprobarlo con
     `engram stats --all` (0 observaciones). Si sale otra cosa, parar y avisar antes de importar;
  5. `git clone` del repo privado en `~/engram-memoria`;
  6. importación inicial a mano desde una terminal sin Claude: `cd ~/engram-memoria && engram sync --import`
     (medido: 209 s para 8414 memorias en una base vacía; conserva los IDs del chunk inicial). Nunca por el hook;
  7. `engram init tradestars` en el home y `engram init kainet` en la raíz del workspace;
  8. `node ~/.config/opencode/scripts/engram-sync.js instalar`;
  9. comprobar: `engram stats --all` (mismos conteos que esta PC), `engram version`, y una sesión nueva de Claude
     con `mem_search` y `all_projects: true`;
  10. plugin en 0.1.1 (commit `07445ba`) y sin `engram setup claude-code` (decisión 2);
  11. `setx ENGRAM_NO_UPDATE_CHECK 1`.

**Interfaces**

- ninguna — documenta las de la Fase 4 y la Fase 5.

**Qué hacer**

1. Escribe `commands/engram-push.md` con el frontmatter y los tres pasos.
2. Escribe `docs/engram-sync.md` con las secciones listadas.
3. En `README.md` L31, después de la línea de `mcp/engram.json`, agrega
   `   - Engram sync between PCs: \`docs/engram-sync.md\`, command \`/engram-push\``.

**Verificación**

```bash
rg -n "engram-sync.js\" push --motivo manual" commands/engram-push.md
rg -n "engram init tradestars" docs/engram-sync.md
node --test tests/rutas-portables.test.mjs
```

**Criterio de aceptación**

- [ ] `/engram-push` corre `push --motivo manual` y `estado`, y explica el exit 3.
- [ ] `/engram-push` dice que el `push` corre con `timeout: 600000` o en segundo plano.
- [ ] El frontmatter de `commands/engram-push.md` tiene `description:` y nada más, como `commands/config-audit.md`.
- [ ] `docs/engram-sync.md` trae los 11 pasos de la otra PC en ese orden, con el SHA256 completo.
- [ ] Ningún archivo trae una ruta con nombre de usuario.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 3 (restos de la edición) y 5 (reescrituras fuera
      de alcance: solo una línea del `README.md`).

**Must keep working**

- La guía de restauración del README (`mcp/engram.json`) sigue igual (lectura del diff; fase de docs).
- Ningún archivo vivo lleva rutas con nombre de usuario: `tests/rutas-portables.test.mjs` (los archivos nuevos entran
  después del `git add` del juez; ver Restricciones globales).
- Impacto externo: ninguno — documentación nueva que nadie importa; `rg -l "engram-push" C:/Users/TradeStars/.claude/.worktrees/sesiones/commands C:/Users/TradeStars/.claude/.worktrees/sesiones/hooks C:/Users/TradeStars/AppData/Local/hermes/ragnar`.

**Mapa de impacto**

- Búsqueda: `rg -l "engram-push" commands docs hooks scripts README.md`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `commands/engram-push.md` | comando manual nuevo | archivo de esta fase | `tests/rutas-portables.test.mjs` |
| `docs/plan-engram-v3-sync.md` | copia de este plan en el worktree (`/ragnar-fase` la commitea ahí) | sin cambio: documento del plan | ninguno — documento del plan |
| `scripts/engram-sync.js` | un comentario (L335) remite a `/engram-push` para leer `arbol-sucio` | sin cambio: archivo de la Fase 4 | `scripts/engram-sync.test.js` |

**NO tocar:** `scripts/`, `hooks/`, `settings.json` y el resto del `README.md`.

**Do not add:** flags nuevos del CLI, un `/engram-pull`, pasos que corran el sync por su cuenta, ni texto que contradiga
los nombres de la Fase 4.

**Modelo:** `haiku` — textos definidos con todos sus datos.

### Fase 7 — Skill de Engram de Hermes: búsquedas globales en 3.x

**Worktree:** `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo`
- **Grupo:** G1
- **Tipo:** docs
- **Ejecutor:** ragnar
- **Archivos:**
  - `skills/note-taking/engram-memory/SKILL.md` (modificar)

**Depende de:** nada. Comprobar: `rg -n "cross-project by default" skills/note-taking/engram-memory/SKILL.md` encuentra la L54.

**Contexto que necesitas**

En 3.x, `engram stats`, `engram search` y `engram context` son por proyecto (el del cwd) salvo con `--all`, y la tool
MCP `mem_search` busca en el proyecto resuelto salvo con `all_projects: true`. Hermes habilita
`mcp --tools=mem_search,mem_context,mem_get_observation,mem_current_project` (`config.yaml` L2407-2413) y corre con
cwd en su carpeta, que 3.7.2 resuelve como proyecto `hermes`. Una búsqueda sin `all_projects` sale vacía. La
resolución también cambió: 3.7.2 usa `.engram/config.json` → git → nombre de la carpeta, y en una carpeta con varios
repos hijos sin `config.json` da `ambiguous project` y no guarda.

Qué está medido y qué no (2026-11-23, base aislada con 3.7.2, decisión 10): desde el home, 3.7.2 dio `ambiguous project`
y no guardó; desde `e:/Proyectos/Red Kainet` resolvió `kainet` y desde `Tribu Social`,
`tribu-social`. Que `search`/`stats` sin `--all` y `mem_search` sin `all_projects` queden en el proyecto del cwd sale
de la decisión 15 (doc de 3.x); el comando con su salida no quedó anotado, así que P5 del runbook lo comprueba en
Hermes con `mem_search` con y sin `all_projects: true`.

Líneas de hoy:

- L34: `engram stats                                  # totals + project breakdown`
- L36: `engram search "<term>" --limit 5 [--project P] [--type TYPE]`
- L54: `1. Search before asking the user to re-explain: one domain term, not a sentence. Search is **cross-project by default**, which is what you want for "what did we decide about X".`
- L69: `Engram derives the project from the git remote URL (lowercased) and falls back to the **cwd basename** outside a repo. …`

**Interfaces**

- ninguna — es texto que lee Hermes.

**Qué hacer**

1. L34 → `engram stats --all                            # totals + project breakdown (3.x: per project without --all)`.
2. L36 → `engram search "<term>" --limit 5 --all [--type TYPE]     # or --project P`.
3. L54 → `1. Search before asking the user to re-explain: one domain term, not a sentence. Engram 3.x searches only the current project by default: pass \`all_projects: true\` to \`mem_search\` (or \`--all\` on the CLI) for "what did we decide about X".`
4. L69 → `Engram 3.x resolves the project from the nearest \`.engram/config.json\`, then the git root folder name, then the cwd folder name; a folder with several git repos inside and no \`config.json\` is ambiguous and saves fail. …` (conserva el resto de la línea).

**Verificación**

```bash
rg -n "all_projects: true" skills/note-taking/engram-memory/SKILL.md
rg -n "stats --all" skills/note-taking/engram-memory/SKILL.md
```

**Criterio de aceptación**

- [ ] La skill ya no dice "cross-project by default".
- [ ] `stats` y `search` del ejemplo llevan `--all`.
- [ ] El diff se limita a las cuatro líneas.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 3 (restos de la edición) y 5 (reescrituras fuera
      de alcance).

**Must keep working**

- El resto de la skill (idioma, títulos, `--project` al guardar) queda igual (lectura del diff; fase de docs).
- Impacto externo: estos lectores dicen lo mismo que la skill vieja (buscar sin `all_projects`), viven fuera de git y
  esta fase no los toca:
  - Codex: `~/.codex/engram-instructions.md:45` y `~/.codex/AGENTS.md:127` (`call mem_search with relevant keywords`);
    en 3.x buscan solo en el proyecto del cwd. P5 del runbook comprueba que su MCP arranca; el alcance de su búsqueda
    queda como degradación conocida.
  - La skill del plugin 0.1.1 (`~/.config/opencode/plugins/cache/engram/engram/0.1.1/skills/memory/SKILL.md:83`): fija en 0.1.1
    (decisión 2). En Claude, el hook auto-recall (Fase 1) y su texto ("mem_search … all_projects: true",
    `hooks/auto-recall.js` `render`) cubren la búsqueda global.
  - Ragnar (`ragnar/lib/registros.js`) no usa esta skill ni el CLI de búsqueda: lee la base con SQL;
    `rg -l "engram-memory" C:/Users/TradeStars/AppData/Local/hermes/ragnar C:/Users/TradeStars/AppData/Local/hermes/SOUL.md`.

**Mapa de impacto**

- Búsqueda: `rg -l "engram-memory" skills SOUL.md`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `skills/note-taking/engram-memory/SKILL.md` | skill de memoria de Hermes | cuatro líneas nuevas | ninguno — lectura del diff |

**NO tocar:** el resto de la skill, `config.yaml`, `SOUL.md` y `ragnar/`.

**Do not add:** nuevas tools en `--tools=` de `config.yaml`, ejemplos de `mem_save`/`mem_update`, ni cambios a los
lectores de fuera de git (Codex, plugin).

**Modelo:** `haiku` — cuatro reemplazos de texto exacto.

### Fase 8 — `scripts/engram-corte.js`: revisar, aplicar y revertir el corte a 3.7.2

**Worktree:** `C:/Users/TradeStars/.claude/.worktrees/sesiones`
- **Grupo:** G1
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `scripts/engram-corte.js` (crear)
  - `scripts/engram-corte.test.js` (crear)
  - `scripts/fixtures/engram-corte-falso.js` (crear)

**Depende de:** nada. Comprobar: `test ! -e scripts/engram-corte.js`.

**Contexto que necesitas**

El corte reemplaza `%LOCALAPPDATA%\engram\bin\engram.exe` (1.16.1) por 3.7.2 y abre la base por primera vez con
3.7.2, que migra el esquema sin vuelta atrás: agrega columnas `org`, `pinned`, `superseded_by_sync_id` y
`embedding_created_at`, unas 10 tablas, `user_version` 1, el FTS trigram y los archivos `.instance-id`,
`.instance-id.lock`, `.migrate.lock` y `tmp/` en `~/.engram`.

Medido el 2026-11-23 sobre una copia de la base real (8449 observaciones) hecha con la API de backup:

| Primera apertura de 3.7.2 (`stats --all`) | Tiempo | Efecto |
|---|---|---|
| sola | 22,3 s (la segunda: 1,3 s) | `integrity_check` ok |
| con una conexión lectora abierta | 52,7 s | ok |
| con lectores que consultan | 40,8 s | 0 lecturas fallidas |
| con escritores (como un `mem_save` de 1.x) | 37,1 s | 5 de 30 escrituras: `database is locked` |
| con aperturas concurrentes con `busy_timeout=0` | — | 3.7.2 abortó: `Engram database generation changed; restart Engram` |

El comando de la tabla fue `engram stats --all` con `ENGRAM_DATA_DIR` = la carpeta de la copia; la carga de
lectores y escritores, scripts de `node:sqlite` en paralelo (revisión, §3). Los comandos exactos de la carga no
quedaron anotados: R2 vuelve a medir la primera apertura sola.

En Windows, sobrescribir un exe que corre falla ("Device or resource busy") y **renombrarlo funciona** (`ren` de cmd y
`mv` de Git Bash; el proceso sigue con la imagen vieja; medido en la revisión, §3). Por eso el corte renombra y
después copia. Pero `aplicar` no se basa en eso: se niega si hay algún `engram.exe` vivo.

`node:sqlite` (Node 24.11.1) trae `backup(sourceDb, destino)` (async). Para listar procesos,
`spawnSync("tasklist", ["/FI", "IMAGENAME eq engram.exe", "/FO", "CSV", "/NH"])` (sin shell: desde Git Bash, el
`/FI` a mano lo convierte en una ruta). Medido el 2026-11-23 en esta PC, sin ningún proceso que coincida:

```text
$ MSYS_NO_PATHCONV=1 tasklist /FI "IMAGENAME eq noexiste.exe" /FO CSV /NH; echo "rc=$?"
INFORMACIÓN: no hay tareas ejecutándose que coincidan con los
criterios especificados.
rc=0
```

El texto sale en el idioma de Windows (aquí español, en la página de códigos de la consola) y ocupa dos líneas: el
parser cuenta solo las líneas CSV cuyo primer campo es `"engram.exe"` y toma el pid del segundo; cualquier otra línea
se ignora. Nunca busca la palabra `INFO`.

**Si falla cada paso de `aplicar`** (pasos abajo):

| Paso | Falla | Qué pasa |
|---|---|---|
| 1 | `tasklist` no existe o sale ≠ 0 | exit 4 ("no pude listar procesos"): sin lista no hay corte |
| 2 | `--exe-nuevo` no existe, SHA256 distinto o `version` no dice `engram 3.` | exit 1; no tocó nada |
| 2 | falta `<bin-dir>/engram.exe` o no existe `bin-dir` | exit 2; no tocó nada |
| 2 | la casa no está en 1.16.1: `<bin-dir>/engram.exe version` no dice exactamente `engram 1.16.1`, o existe `<data-dir>/.instance-id` | exit 1; no tocó nada |
| 3 | la huella original ya tiene `trigram: true` (la base ya fue migrada) | exit 1 antes de crear `pre-v3-*`; no tocó nada |
| 3 | `backup()` lanza a medias (disco lleno, `ENOSPC`) o la huella del respaldo no es igual | borra la carpeta `pre-v3-*` a medias y exit 1; la casa no cambió (los pasos 1-3 no la tocan) |
| 3 | no se puede crear `pre-v3-*` (permisos, disco lleno) | exit 1; no tocó nada |
| 4 | el rename o la copia fallan, o el SHA256 copiado no es igual | `revertir` automático, exit 1 |
| 5 | `stats --all` sale ≠ 0, tarda más de 900 s o el disco se llena en la migración | `revertir` automático, exit 1 |
| 6 | la huella no es igual o falta `.instance-id` | `revertir` automático, exit 1 |
| 7 | `init` sale ≠ 0 | `revertir` automático, exit 1 |
| 4-7 | el `revertir` automático también falla | exit 5 e imprime el comando de R5 con la carpeta `pre-v3-*` de esta corrida |

**`marca.json` entre `aplicar` y `revertir`** (la escribe el paso 3; `D` = la carpeta `pre-v3-*`):

| Momento | `marca.json` | Qué hace `revertir --desde D` |
|---|---|---|
| antes del paso 3 | no existe (no hay `D`) | exit 2: `D` incompleto |
| paso 3 terminado | `{ creoConfigCasa: false, exeViejo, sha256Viejo }` | restaura base y exe (los dos iguales a los de antes) |
| paso 7, antes de `init` (no había `<casa>/.engram/config.json`) | `creoConfigCasa: true`, escrito **antes** de correr `init` | además borra `<casa>/.engram/config.json` si existe |
| paso 7 con `config.json` previo | sigue `creoConfigCasa: false` | no toca `config.json` |
| `revertir` terminado | sigue igual (no se borra `D`) | correrlo otra vez deja lo mismo |

**Interfaces**

```text
node scripts/engram-corte.js revisar  [--exe-nuevo P] [--sha256 H]
node scripts/engram-corte.js aplicar  --exe-nuevo P --sha256 H [--proyecto-casa tradestars]
node scripts/engram-corte.js revertir --desde <carpeta pre-v3>
Opciones para tests: --casa <dir> (default os.homedir()), --bin-dir <dir>
  (default %LOCALAPPDATA%/engram/bin), --data-dir <dir> (default <casa>/.engram)
Entorno para tests: ENGRAM_CORTE_PROCESOS (JSON con la lista de procesos en vez de tasklist),
  ENGRAM_CORTE_PUERTO (default 7437), ENGRAM_CORTE_EXE_JS=1 (los "exe" son JS y se corren con node)
Entorno de TODO hijo que lanza (version, stats --all, init, en aplicar y en revertir):
  { ...process.env, ENGRAM_DATA_DIR: <data-dir>, ENGRAM_NO_UPDATE_CHECK: "1" }
exit: 0 ok; 1 falló (y revirtió si había empezado a cambiar algo); 2 uso, una carpeta de respaldo incompleta o de
  otra casa, o un --bin-dir que no existe;
  4 bloqueado (procesos vivos o puerto en uso); 5 falló y el revertir automático también falló
```

```js
module.exports = { revisar, aplicar, revertir, huella, procesosEngram };
async function huella(dbPath)  // → { observaciones, sesiones, prompts, maxId, integridad: "ok" | string, trigram: boolean }
```

Pasos de `aplicar` (imprime un JSON con cada paso, su duración y el resultado):

El `config.json` de la casa es siempre `<casa>/.engram/config.json`: `engram init <p>` lo escribe en
`<cwd>/.engram/config.json` (decisión 10: en el home deja `~/.engram/config.json`, y en la raíz del workspace,
`<raíz>/.engram/config.json`), y `aplicar` lo corre con cwd = `casa`. Con el `--data-dir` por defecto es la misma
carpeta que la base; en un test con otro `--data-dir`, no.

1. **Bloqueos:** `procesosEngram()` vacío y nada escuchando en `127.0.0.1:<puerto>`: una conexión TCP
   (`net.connect`) con 1 s de timeout que no conecta. Cualquier cosa que acepte la conexión bloquea, hable HTTP o no.
   Si no, exit 4 con la lista de pids o el puerto.
2. **Binario nuevo:** el SHA256 de `--exe-nuevo` es igual a `--sha256` y `<exe-nuevo> version` (con el entorno de
   hijo de **Interfaces**) imprime `engram 3.`. Existe `<bin-dir>/engram.exe`, su `version` imprime exactamente
   `engram 1.16.1` y no existe `<data-dir>/.instance-id` (`aplicar` acepta solo la casa que la última comprobación de
   `revertir` acepta: un segundo `aplicar` sobre una casa cortada sale 1 sin tocar nada).
3. **Respaldo** en `<data-dir>/pre-v3-<AAAA-MM-DD-HHmm>/`: `engram.db` con `backup()`, `engram-1.16.1.exe` (copia),
   `huella.json` (la huella de la base original) y `marca.json`
   (`{ "creoConfigCasa": false, "exeViejo": "...", "sha256Viejo": "..." }`). La huella del respaldo tiene que ser
   igual a la original y con `integridad: "ok"`. Si la huella original ya tiene `trigram: true`, exit 1 antes de crear
   la carpeta.
4. **Cambio de exe:** renombra `engram.exe` → `engram-1.16.1.exe` en `bin-dir` (si ya existe, le agrega el sufijo de
   fecha), copia el nuevo como `engram.exe` y comprueba su SHA256.
5. **Primera apertura:** `engram.exe stats --all` con el entorno de hijo (`ENGRAM_DATA_DIR=<data-dir>`,
   `ENGRAM_NO_UPDATE_CHECK=1`), cwd = `casa`, timeout 900 s.
6. **Verificación:** la huella después tiene los mismos `observaciones`, `sesiones`, `prompts` y `maxId`, con
   `integridad: "ok"` y `trigram: true`, y existe `<data-dir>/.instance-id`.
7. **Proyecto de la casa:** si no existe `<casa>/.engram/config.json`, primero anota `creoConfigCasa: true` en
   `marca.json` y después corre `engram.exe init <proyecto-casa>` con cwd = `casa` y el entorno de hijo.
8. Si falla un paso del 4 al 7: `revertir` automático y exit 1; si ese `revertir` también falla, exit 5 e imprime
   `node "$HOME/.claude/scripts/engram-corte.js" revertir --desde "<D>" --casa "<casa>" --bin-dir "<bin-dir>" --data-dir "<data-dir>"`
   (R5) con la carpeta de esta corrida y las tres rutas de esta corrida, siempre, con `/` como separador: sin ellas, el
   comando copiado de un ensayo operaría sobre la casa real.

Pasos de `revertir --desde D`, en orden. Nada de la casa cambia hasta que todo lo que puede fallar ya pasó:

1. si a `D` le falta `engram.db`, `huella.json`, `marca.json` o `engram-1.16.1.exe`, o no existe `--bin-dir`: exit 2
   sin tocar nada;
2. si `marca.exeViejo` no es `<bin-dir>/engram.exe` (sin distinguir mayúsculas): exit 2 sin tocar nada (el respaldo es
   de otra casa);
3. exit 4 si hay procesos o puerto ocupado (igual que el paso 1 de `aplicar`);
4. **prepara y valida sin tocar la casa:** copia `D/engram.db` a `<data-dir>/engram.db.restaurando` y comprueba que su
   huella es igual a `D/huella.json`; copia `D/engram-1.16.1.exe` a `<bin-dir>/engram.exe.restaurando` y comprueba que su
   SHA256 es el `sha256Viejo` de `D/marca.json`. Nunca usa el `engram-1.16.1.exe` del `bin-dir`: pudo existir antes del
   corte y ser otro binario. Si algo de este paso falla, borra los dos `.restaurando` y exit 1;
5. recién ahora cambia la casa: borra `<data-dir>/engram.db-wal` y `<data-dir>/engram.db-shm` **antes** de poner la
   base (si quedaran, SQLite los aplicaría sobre la base restaurada; si borrar alguno falla, borra los dos
   `.restaurando` y exit 1), y después `renameSync` de la base y del exe;
6. borra `<data-dir>/.instance-id`, `.instance-id.lock`, `.migrate.lock` y la carpeta `<data-dir>/tmp/`;
7. borra `<casa>/.engram/config.json` solo si `marca.json` dice `creoConfigCasa: true`;
8. comprueba que la huella de `<data-dir>/engram.db` es igual a `D/huella.json` y que `engram.exe version` (entorno de
   hijo) imprime `engram 1.16.1`. Si no, exit 1.

`revisar` (solo lectura): imprime los procesos `engram.exe`, si el puerto acepta conexiones (y, si responde HTTP, qué
versión dice `GET /health`), la versión del exe actual (entorno de hijo), el SHA256 del nuevo si se pasa, el espacio
libre de la unidad del `data-dir`, si existe `bin-dir` y la huella de la base abierta en solo lectura. Nunca sale con 4:
informa. Toda apertura de solo lectura (`huella`, la copia con `backup()`) borra al cerrar el `-wal`/`-shm` que ella
misma creó, nunca uno que ya existía: sobre una base WAL, SQLite los crea aunque la conexión sea de solo lectura.

**Engram falso** (`scripts/fixtures/engram-corte-falso.js`): su primera línea de código es `const VERSION = "3.7.2";`.
El test genera dos copias en el tmp, una con `"1.16.1"` y otra con `"3.7.2"` en esa línea, así que la versión viaja
con el archivo cuando `aplicar` lo renombra o lo copia y las dos conviven en una misma corrida. En cada llamada:

- si falta `ENGRAM_DATA_DIR`, sale 1 sin tocar nada;
- agrega una línea JSON `{ args, cwd, dataDir: process.env.ENGRAM_DATA_DIR, noUpdateCheck: process.env.ENGRAM_NO_UPDATE_CHECK, version: VERSION }`
  a `ENGRAM_CORTE_FALSO_REGISTRO`;
- `version` imprime `engram ${VERSION}`;
- `stats --all` abre `ENGRAM_DATA_DIR/engram.db`, recrea `observations_fts` con `tokenize='trigram'`, agrega una
  columna `org` y crea `ENGRAM_DATA_DIR/.instance-id`; con `ENGRAM_CORTE_FALSO_ROMPER=1` sale 1 sin tocar nada;
- `init <p>` escribe `<cwd>/.engram/config.json` con `{ "project": "<p>" }`.

**Qué hacer**

1. Escribe primero `scripts/engram-corte.test.js` con una casa falsa en `os.tmpdir()`: una base SQLite con
   `observations`, `sessions`, `user_prompts` y un FTS `unicode61`, las dos copias JS del falso (1.16.1 en
   `bin-dir/engram.exe` y 3.7.2 como `--exe-nuevo`), `ENGRAM_CORTE_EXE_JS=1`, `ENGRAM_CORTE_PROCESOS='[]'`, un
   `ENGRAM_CORTE_PUERTO` libre y `ENGRAM_CORTE_FALSO_REGISTRO` en el tmp. Los conteos de la base son distintos entre sí
   (por ejemplo 7 observaciones, 3 sesiones, 2 prompts, `maxId` 41), para que un campo cambiado no pase. Ve que falla.
2. Implementa el script.

**Verificación**

```bash
node --test scripts/engram-corte.test.js
node --test tests/engram-v3/f08-engram-corte.test.js
```

**Criterio de aceptación**

- [ ] Con un proceso `engram.exe` en `ENGRAM_CORTE_PROCESOS`, `aplicar` sale 4 y no toca nada (ni respaldo).
- [ ] Con el puerto aceptando conexiones (un servidor TCP de prueba que no habla HTTP), `aplicar` sale 4.
- [ ] Un SHA256 distinto: exit 1 antes de tocar la casa.
- [ ] Sin `<bin-dir>/engram.exe` (o sin `bin-dir`): exit 2 y la casa no cambió.
- [ ] `aplicar` feliz: respaldo con huella igual, exe nuevo en su lugar, viejo como `engram-1.16.1.exe`, FTS trigram,
      `.instance-id` y `<casa>/.engram/config.json`.
- [ ] En el registro del falso, **cada** llamada de `aplicar` y de `revertir` (`version`, `stats --all`, `init`) trae
      `dataDir` igual a `--data-dir` y `noUpdateCheck` igual a `"1"`, también con un `--data-dir` distinto de
      `<casa>/.engram`.
- [ ] Con `ENGRAM_CORTE_FALSO_ROMPER=1`, `aplicar` revierte solo y la casa queda como al principio (exe y huella).
- [ ] Si el `revertir` automático falla (por ejemplo, `D/engram-1.16.1.exe` con otro SHA256), `aplicar` sale 5 e imprime
      el comando de R5 con la carpeta `pre-v3-*` de la corrida y `--casa`, `--bin-dir` y `--data-dir` de la corrida.
- [ ] `backup()` que falla a medias (simulado) deja sin carpeta `pre-v3-*`, exit 1, y la casa sin cambios.
- [ ] `revertir` después de un `aplicar` feliz deja la base con la huella original, sin `.instance-id`,
      `.instance-id.lock`, `.migrate.lock`, `tmp/`, `engram.db-wal` ni `engram.db-shm`, y el exe viejo como
      `engram.exe` (SHA256 igual a `sha256Viejo`); no borra un `config.json` que ya existía antes.
- [ ] `revertir` restaura el exe desde `D/engram-1.16.1.exe` aunque en `bin-dir` haya otro `engram-1.16.1.exe` distinto.
- [ ] `revertir` con una `D` sin `engram.db`, sin `huella.json` o sin `marca.json`: exit 2 y nada cambió.
- [ ] `revertir` con un `engram.db-wal` que no se puede borrar (abierto por el test): exit 1 y `engram.db` intacto.
- [ ] `revertir` dos veces seguidas deja lo mismo que una.
- [ ] `revisar` no cambia ningún archivo de la casa (mtimes iguales).
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 1 (estado que se desfasa: base, WAL, exe, marca y
      `config.json` tienen que volver juntos) y 4 (tests que no muerden: fixtures con un valor distinto por campo).

**Must keep working**

- La base y el exe reales no se tocan en ningún test (todo con `--casa`, `--bin-dir` y `--data-dir` temporales):
  `scripts/engram-corte.test.js`.
- Ningún archivo vivo lleva rutas con nombre de usuario: `tests/rutas-portables.test.mjs` (los archivos nuevos entran
  después del `git add` del juez; ver Restricciones globales).
- Impacto externo: `mcp/engram.json`, el `.mcp.json` del plugin, `config.yaml` de Hermes y `~/.codex/config.toml`
  apuntan a `${LOCALAPPDATA}/engram/bin/engram.exe` o a `engram` en el PATH: el nombre del archivo no cambia, así que
  siguen sirviendo; `rg -l "engram/bin/engram.exe" C:/Users/TradeStars/.claude/.worktrees/sesiones/mcp C:/Users/TradeStars/AppData/Local/hermes/config.yaml`.

**Mapa de impacto**

- Búsqueda: `rg -l "engram-corte|engram-1\.16" hooks scripts commands settings.json mcp README.md`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `scripts/engram-corte.js` | corte a 3.7.2 (runbook R4) | archivo nuevo de esta fase | `scripts/engram-corte.test.js` |

**Tests de aceptación** — `tests/engram-v3/f08-engram-corte.test.js`

- `aplicar` con un `engram.exe` en la lista de procesos sale 4 y la carpeta `pre-v3-*` no existe.
- `aplicar` feliz en la casa falsa → `pre-v3-*/huella.json` igual a la huella original; `.instance-id` existe;
  `huella(db).trigram === true`; `bin-dir/engram-1.16.1.exe` existe.
- `aplicar` con `ENGRAM_CORTE_FALSO_ROMPER=1` → exit 1 y `engram.exe version` (con `ENGRAM_DATA_DIR` = el `data-dir`)
  imprime `engram 1.16.1`.
- `aplicar` feliz con `--data-dir` distinto de `<casa>/.engram` → en el registro del falso, todas las líneas traen
  `dataDir` igual a `--data-dir` y `noUpdateCheck` `"1"`; `.instance-id` aparece en `--data-dir` y no en
  `<casa>/.engram`.
- `revertir --desde <pre-v3>` → huella igual a la original y sin `.instance-id`, `tmp/`, `engram.db-wal` ni
  `engram.db-shm`.
- `revertir` con un `engram-1.16.1.exe` ajeno puesto en `bin-dir` antes de `aplicar` → `engram.exe` queda con el
  SHA256 de `marca.json` (`sha256Viejo`), no con el del ajeno.
- `revertir --desde` una carpeta sin `marca.json` → exit 2 y los mtimes de la casa iguales.
- `aplicar` con el `revertir` automático roto → exit 5 y la salida trae `revertir --desde`.
- Un servidor TCP que acepta y no responde HTTP en `ENGRAM_CORTE_PUERTO` → `aplicar` sale 4.
- `revisar` → mtimes de todos los archivos de la casa iguales antes y después.

**Mutaciones que tienen que morir**

- Un hijo lanzado sin `ENGRAM_DATA_DIR` → el falso sale 1 y falla el `aplicar` feliz (y el registro lo muestra).
- `revertir` que restaura el exe desde `<bin-dir>/engram-1.16.1.exe` → falla el escenario del exe ajeno.
- `revertir` que borra `-wal`/`-shm` después de poner la base → falla "huella igual a la original" con un `-wal` del
  falso que cambia una fila.
- Bloqueo por `GET /health` en vez de conexión TCP → falla el escenario del servidor TCP que no habla HTTP.
- `init` con `<data-dir>/config.json` en vez de `<casa>/.engram/config.json` → falla el `aplicar` feliz con un
  `--data-dir` distinto.
- `revertir` automático que falla y sale 1 → falla el escenario del exit 5.

**NO tocar:** todo lo que no esté en Archivos, y el archivo de tests de aceptación.

**Do not add:** downgrade de esquema, borrado de la carpeta `pre-v3-*`, descarga del zip de la release, `setx` ni
cambios al `PATH`, matar procesos (`taskkill` es del usuario en R4), ni `engram setup` (decisión 2).

**Modelo:** `sonnet` — el único script que toca el exe y la base reales; respaldo, verificación y vuelta atrás.

### Fase 9 — `ragnar registros --desde` con fecha y hora, `ultimaFecha`, y los cortes de `MEJORAS.md`

**Worktree:** `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo`
- **Grupo:** G1
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/registros.js` (modificar: `parseDesde` L28-34, el filtro L190-191 y el resultado L205-216)
  - `ragnar/lib/registros.test.js` (modificar: casos nuevos, más el mensaje de error de la L403)
  - `ragnar/bin/ragnar.mjs` (modificar: solo L74 y L606)
  - `ragnar/README.md` (modificar: L545 y L553-554, y `ultimaFecha` en el JSON de ejemplo de la L569)
  - `ragnar/MEJORAS.md` (modificar: encabezado L3-8 y la columna `Corte` de las 18 filas de la tabla de mejoras)

**Depende de:** nada. Comprobar: `rg -n "fechaHora" ragnar/lib/registros.js` no encuentra nada, y
`git -C C:/Users/TradeStars/AppData/Local/hermes status --short -- ragnar/MEJORAS.md` sale vacío. Si sale con algo, hay
un cambio ajeno en el checkout de `main`: para y avisa, no lo pises.

**Contexto que necesitas**

Hoy (`ragnar/lib/registros.js`):

```js
// L28-34
export function parseDesde(raw) {
  if (raw == null) return null;
  const value = String(raw);
  if (ENT_RE.test(value)) return { id: Number(value) };
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return { fecha: value };
  return null;
}
// L190-191, dentro de revisarRegistros
if (filtro?.id != null) { conditions.push("id > ?"); params.push(filtro.id); }
if (filtro?.fecha) { conditions.push("created_at >= ?"); params.push(filtro.fecha); }
// …ORDER BY id; el resultado trae, entre otros, ultimoId: rows.length ? rows[rows.length - 1].id : null
```

`ragnar/bin/ragnar.mjs` L74: `  registros [--db <ruta>] [--causas <ruta>] [--desde <id|AAAA-MM-DD>]`; L605-606:
`if (desde !== null && parseDesde(desde) === null) { throw new UsageError(\`--desde debe ser un id entero o una fecha AAAA-MM-DD; recibí "${desde}".\`);`.
`ragnar/lib/registros.test.js` L403 fija ese mensaje con `assert.match`.

El problema: el corte de `/ragnar-semanal` es un id (`id > corte`), y el id es local de cada PC. `--desde AAAA-MM-DD`
filtra el día entero (`>=`) y, si una mejora se aplica a media tarde, cuenta como "después" los registros de esa mañana.
El corte nuevo es una fecha con hora y vale con `created_at > corte` (decisión 19). Lo medido sobre copias el
2026-11-23:

- `created_at` es TEXT `AAAA-MM-DD HH:MM:SS` y mide 19 caracteres en todas las filas, igual en 1.16.1 y en 3.7.2. Está
  en UTC.
- En SQLite, `created_at > '2026-11-23 12:51:28'` da los mismos 50 registros de Ragnar que `id > 8344`.
  `> '2026-11-23T12:51:28'` da 0, porque el espacio ordena antes que la `T`. `>= '2026-11-23'` da 70: 20 de más, los
  de esa mañana.
- En los registros de Ragnar, ningún id mayor tiene un `created_at` menor (0 inversiones en esta PC). En la otra PC,
  lo importado conserva su `created_at` original: `ultimaFecha` toma el máximo y no el del último id.
- `created_at` de los tres cortes, leído de una copia de la base hecha con la API de backup:
  `4278` → `2026-10-27 15:51:55`, `6085` → `2026-11-06 04:38:11` y `8344` → `2026-11-23 12:51:28`.

Las consultas de esa medición, sobre la copia (`R` = `(topic_key LIKE 'ragnar/fase%' OR title LIKE 'Ragnar fase%')
AND deleted_at IS NULL`, el filtro de `revisarRegistros`); su salida es la de arriba y la línea de comandos exacta no
quedó anotada:

```sql
SELECT COUNT(*) FROM observations WHERE R AND created_at > '2026-11-23 12:51:28';   -- 50
SELECT COUNT(*) FROM observations WHERE R AND id > 8344;                            -- 50
SELECT COUNT(*) FROM observations WHERE R AND created_at > '2026-11-23T12:51:28';   -- 0
SELECT COUNT(*) FROM observations WHERE R AND created_at >= '2026-11-23';           -- 70
SELECT id, created_at FROM observations WHERE id IN (4278, 6085, 8344);
```

Lo que no depende de la base, medido de nuevo el 2026-11-23 con Node 24.11.1:

```text
$ node -e 'const {DatabaseSync}=require("node:sqlite");const d=new DatabaseSync(":memory:");console.log(d.prepare("SELECT ? > ? a, ? > ? b").get("2026-11-23 12:51:29","2026-11-23T12:51:28","2026-11-23T12:51:29","2026-11-23 12:51:28"))'
[Object: null prototype] { a: 0, b: 1 }
```

(`'… 12:51:29' > '…T12:51:28'` da 0 aunque sea un segundo después: el espacio ordena antes que la `T`.) El R1 del
runbook repite el 50 = 50 en solo lectura después del merge.

`ragnar/MEJORAS.md`, encabezado de hoy (L3-8):

```text
Cada mejora aplicada por `/ragnar-semanal` abre un corte: los registros de Engram con `id` mayor que su corte son el
"después" de esa mejora. `ragnar registros --desde <corte>` trae solo esos. Las filas no se borran ni se reescriben; un
revert se anota en `Revisiones` de la fila original.

- **Causa:** el código de `CAUSAS.md` que la mejora ataca (`—` en el Corte 0).
- **Corte:** el `ultimoId` de `ragnar registros` en el momento de aplicar la mejora.
```

Su tabla tiene 18 filas con `Corte` 4278 (1 fila), 6085 (15 filas) y 8344 (2 filas). `ragnar/CAUSAS.md` tiene, en el
checkout de `main`, tres filas sin commitear (C67-C69) que no son de este plan: esta fase no lo toca.

**Interfaces**

```js
// ragnar/lib/registros.js
export function parseDesde(raw)
// "4278"                     → { id: 4278 }                                   (igual que hoy)
// "2026-11-23"               → { fecha: "2026-11-23" }                        (igual que hoy: día entero, >=)
// "2026-11-23 12:51:28"      → { fechaHora: "2026-11-23 12:51:28" }           (nuevo: >, estricto)
// "2026-11-23T12:51:28"      → { fechaHora: "2026-11-23 12:51:28" }           (la T se normaliza a espacio)
// "2026-11-23T12:51:28Z"     → { fechaHora: "2026-11-23 12:51:28" }           (la Z se acepta: created_at ya es UTC)
// "2026-11-23 12:51:28-03:00", "2026-11-23 12:51", "2026-13-01 00:00:00", "2026-11-23 25:00:00" → null
// revisarRegistros: { fechaHora } agrega `created_at > ?`; el resultado suma
//   ultimaFecha: el máximo created_at de las filas devueltas, o null si no hay filas
//   (ultimoId no cambia)
```

```text
ragnar/bin/ragnar.mjs L74:
  registros [--db <ruta>] [--causas <ruta>] [--desde <id|AAAA-MM-DD|"AAAA-MM-DD HH:MM:SS">]
ragnar/bin/ragnar.mjs L606:
  --desde debe ser un id entero, una fecha AAAA-MM-DD o una fecha con hora "AAAA-MM-DD HH:MM:SS" (UTC); recibí "${desde}".
```

**Qué hacer**

1. En `registros.test.js`, cambia el `assert.match` de la L403 por el mensaje nuevo y escribe los casos nuevos.
   Ve que fallan.
2. Implementa `parseDesde`, el filtro y `ultimaFecha`. La validación de fecha y hora: regex
   `^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})Z?$`, y después
   `new Date(Date.UTC(...))` tiene que devolver los mismos seis campos. Así se rechazan el mes 13, la hora 25 y el 31
   de febrero.
3. `ragnar.mjs` L74 y L606 con los textos de **Interfaces**.
4. `README.md`: la L545 con la misma sintaxis que L74. Las L553-554 pasan a: "`--desde` con un entero toma los
   registros con **id mayor** que ese (el formato de los cortes viejos); con una fecha `AAAA-MM-DD`, los **creados desde
   ese día** (UTC); con fecha y hora `"AAAA-MM-DD HH:MM:SS"` (UTC, también con `T` o `Z`), los **creados después** de
   ese instante: es el corte de `/ragnar-semanal`. Cualquier otro valor es uso incorrecto." En el JSON de ejemplo,
   después de `"ultimoId": 4237,` (L569) agrega `"ultimaFecha": "2026-10-27 12:59:26",`: es el `created_at` del único
   registro del mismo ejemplo (L573), así que el ejemplo queda coherente.
5. `MEJORAS.md`:
   - el encabezado L3-8 pasa a:
     ```text
     Cada mejora aplicada por `/ragnar-semanal` abre un corte: los registros de Engram con `created_at` posterior a su
     corte (UTC, estricto) son el "después" de esa mejora. `ragnar registros --desde "<corte>"` trae solo esos. Las filas
     no se borran ni se reescriben; un revert se anota en `Revisiones` de la fila original.

     - **Causa:** el código de `CAUSAS.md` que la mejora ataca (`—` en el Corte 0).
     - **Corte:** el `ultimaFecha` de `ragnar registros` (fecha y hora UTC del último registro) en el momento de aplicar
       la mejora. Las filas anteriores al 2026-11-23 llevan además entre paréntesis su corte por id, que solo vale en la
       PC que lo escribió y en una que importó la memoria en una base vacía (los ids ≤ 8414 coinciden en las dos PC); el
       canónico es la fecha.
     ```
   - en la columna `Corte`: `4278` → `2026-10-27 15:51:55 (id 4278)`, `6085` → `2026-11-06 04:38:11 (id 6085)` y
     `8344` → `2026-11-23 12:51:28 (id 8344)`. No toques ninguna otra celda, la sección `Hallazgos pendientes` ni
     `CAUSAS.md`.

**Verificación**

```bash
node --no-warnings --test ragnar/lib/registros.test.js
node --no-warnings --test ragnar/test/aceptacion/engram-v3-f09-cortes-fecha.test.js
node --no-warnings --test ragnar/test/rutas-portables.test.js
```

**Criterio de aceptación**

- [ ] `parseDesde` sigue dando `{ id }` con un entero y `{ fecha }` con `AAAA-MM-DD`, y los tests de hoy de esos dos
      casos siguen verdes sin cambios.
- [ ] `parseDesde` da `{ fechaHora }` con espacio, con `T` y con `Z`, y `null` con offset, sin segundos o con valores
      fuera de rango.
- [ ] Con `{ fechaHora: "2026-10-27 12:00:00" }`, un registro de `2026-10-27 12:00:00` queda afuera, uno de
      `2026-10-27 12:00:01` entra y uno de `2026-10-27 09:00:00` queda afuera (el caso de la mañana).
- [ ] `ultimaFecha` es el máximo `created_at` aunque el último id tenga una fecha menor, y es `null` sin filas.
- [ ] La CLI acepta `--desde "2026-10-27 12:00:00"` y rechaza `--desde ayer` con el mensaje nuevo (exit 2).
- [ ] `MEJORAS.md`: las 18 celdas de `Corte` llevan la fecha y el id; ninguna otra celda cambió.
- [ ] El JSON de ejemplo del `README.md` trae `"ultimaFecha": "2026-10-27 12:59:26"`, igual al `created_at` de su
      registro.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 1 (estado que se desfasa: `ultimoId` y
      `ultimaFecha` salen de las mismas filas) y 4 (tests que no muerden: los bordes `12:00:00` y `12:00:01`).

**Must keep working**

- `--desde <id>` y `--desde AAAA-MM-DD` dan los mismos registros que hoy: `ragnar/lib/registros.test.js` (casos de
  las L321 y L329, sin cambios).
- `ultimoId` sigue en el JSON con el mismo valor: `ragnar/lib/registros.test.js` (L275, L304, L326, L374).
- `MEJORAS.md` sigue fuera del guardián de rutas (L17 de `ragnar/test/rutas-portables.test.js`), y sus filas siguen
  empezando con `| 2026-`, que es lo que usa como literal `ragnar/lib/plancheck.test.js` L1191:
  `ragnar/lib/plancheck.test.js`.
- Impacto externo: `/ragnar-fase` (`~/.config/opencode/commands/ragnar-fase.md` L641) usa `registros --desde <id del registro
  nuevo menos 1>`, un id de la misma PC, y sigue valiendo; su paso "Improvement record" (L798-801, `ultimoId` en la
  columna `Corte`) y `/ragnar-semanal` pasan a `ultimaFecha` en la Fase 10, y `ultimoId` sigue en el JSON mientras tanto;
  `rg -l "registros --desde" C:/Users/TradeStars/.claude/commands C:/Users/TradeStars/AppData/Local/hermes/SOUL.md`.

**Mapa de impacto**

- Búsqueda: `rg -l "parseDesde|ultimoId|ultimaFecha" ragnar panel SOUL.md`
- Búsqueda: `rg -l "MEJORAS\.md" ragnar panel SOUL.md`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `ragnar/docs/plan-aprendizaje-hermes.md` | plan histórico que creó `registros` | sin cambio: documento histórico | ninguno — documento histórico |
| `ragnar/docs/plan-ragnar-v2.md` | plan histórico que nombra `ultimoId` y `MEJORAS.md` | sin cambio: documento histórico | ninguno — documento histórico |
| `ragnar/docs/plan-despachos-paralelos.md` | plan histórico que nombra el corte 8344 | sin cambio: documento histórico | ninguno — documento histórico |
| `ragnar/docs/plan-sesiones-sin-choque.md` | plan histórico que nombra `registros` y `MEJORAS.md` | sin cambio: documento histórico | ninguno — documento histórico |
| `ragnar/lib/plancheck.test.js:1191` | literal `grep -c "^| 2026-11-" ragnar/MEJORAS.md` en un test de Verificación | sin cambio: las filas siguen empezando con `| 2026-` | `ragnar/lib/plancheck.test.js` |
| `ragnar/test/rutas-portables.test.js:17` | excluye `MEJORAS.md` del guardián de rutas | sin cambio | `ragnar/test/rutas-portables.test.js` |
| `ragnar/test/aceptacion/engram-v3-f09-cortes-fecha.test.js` | test de aceptación de esta fase (commit `f3b21c3`) | sin cambio: NO tocar | él mismo |

**Tests de aceptación** — `ragnar/test/aceptacion/engram-v3-f09-cortes-fecha.test.js`

- `parseDesde("2026-11-23 12:51:28")`, `parseDesde("2026-11-23T12:51:28")` y `parseDesde("2026-11-23T12:51:28Z")` dan
  `{ fechaHora: "2026-11-23 12:51:28" }`.
- `parseDesde("2026-11-23 12:51:28-03:00")`, `parseDesde("2026-02-31 00:00:00")` y `parseDesde("2026-11-23 12:51")`
  dan `null`.
- `parseDesde("4278")` da `{ id: 4278 }` y `parseDesde("2026-10-27")` da `{ fecha: "2026-10-27" }`.
- Base temporal con registros de Ragnar a las `09:00:00`, `12:00:00` y `12:00:01` del mismo día:
  `revisarRegistros({ desde: "2026-10-27 12:00:00" })` devuelve solo el de `12:00:01`, y con `desde: "2026-10-27"`
  devuelve los tres.
- Base temporal donde el id más alto tiene el `created_at` más viejo: `ultimaFecha` es el `created_at` más nuevo y
  `ultimoId` es el id más alto.
- `node ragnar/bin/ragnar.mjs registros --db <temporal> --desde "2026-10-27 12:00:00"` sale 0, y su JSON trae
  `"desde": "2026-10-27 12:00:00"` y `ultimaFecha`.
- `ragnar/MEJORAS.md` contiene `2026-10-27 15:51:55 (id 4278)`, `2026-11-06 04:38:11 (id 6085)` y
  `2026-11-23 12:51:28 (id 8344)`, y ninguna celda `Corte` con solo un número.

**Mutaciones que tienen que morir**

- `created_at >= ?` en vez de `>` para `{ fechaHora }` → falla "el de `12:00:00` queda afuera".
- No normalizar la `T` a espacio → falla `parseDesde("2026-11-23T12:51:28")` (y, en SQL, el corte daría 0 filas).
- `ultimaFecha` tomada del último id en vez del máximo → falla la base donde el id más alto es el más viejo.
- Validar solo con la regex, sin el ida y vuelta por `Date.UTC` → falla `parseDesde("2026-02-31 00:00:00")`.

**NO tocar:** `ragnar/CAUSAS.md` (tiene cambios ajenos sin commitear en el checkout de `main`), la sección
`Hallazgos pendientes` de `MEJORAS.md`, el resto de `ragnar.mjs`, `SOUL.md` y el archivo de tests de aceptación.

**Do not add:** zonas horarias ni offsets (todo es UTC), milisegundos, un flag nuevo en `registros`, ni reescribir las
filas de `MEJORAS.md` más allá de la columna `Corte`.

**Modelo:** `sonnet` — un filtro que decide qué cuenta como "después" de cada mejora, con fechas como texto y un
formato viejo que tiene que seguir andando.

### Fase 10 — `/ragnar-semanal` y el paso "Improvement record" de `/ragnar-fase` con cortes por fecha y hora

**Worktree:** `C:/Users/TradeStars/.claude/.worktrees/sesiones`
- **Grupo:** G2
- **Tipo:** docs
- **Ejecutor:** ragnar
- **Archivos:**
  - `commands/ragnar-semanal.md` (modificar: L17, L18, L43-44 y L78-79)
  - `commands/ragnar-fase.md` (modificar: solo el paso "Improvement record" de la sección 11, hoy L798-801; se ubica por
    su texto, porque la Fase 2 ya cambió la L642 del mismo archivo)

**Depende de:** Fase 2 (toca la L20 de `ragnar-semanal.md` y la L642 de `ragnar-fase.md`; esta fase va después y no
las toca) y Fase 9 (`ultimaFecha`).
Comprobar: `rg -n "expected_project" commands/ragnar-semanal.md commands/ragnar-fase.md` encuentra la L20 y la L642, y
`rg -n "ultimaFecha" C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo/ragnar/lib/registros.js`
encuentra algo (Fase 9 commiteada en el worktree de hermes; F9 y F10 llegan a `main` juntas en R1).

**Contexto que necesitas**

`commands/ragnar-semanal.md` (con `M` = `MEJORAS.md` y `R` = `ragnar.mjs`). Líneas de hoy:

- L17: ``1. Read `$M`. The last cut gives the last record id already reviewed; every improvement row gives its own cut.``
- L18: ``2. `$R registros` (all records) and `$R registros --desde <last cut id>` (the new ones). Never `mem_search`: it caps at``
- L43-44: ``- **Before:** the records with `id <= cut id` and `version_hermes`/`version_claude` older than the improvement's`` /
  ``  commit. **After:** the records with `id > cut id` whose version contains that commit``
- L78-79: ``3. Each applied change opens a new cut: append a row to `$M` with the date, the cause code it attacks, the repo and`` /
  ``   commit, the last record id at that moment (`ultimoId` of `$R registros`), and `Revisiones` empty.``

Después de la Fase 9, el corte de cada fila de `MEJORAS.md` es una fecha y hora UTC (`2026-11-23 12:51:28`), con el id
viejo entre paréntesis en las filas anteriores al 2026-11-23. `registros --desde "<fecha y hora>"` filtra
`created_at > corte`, y el JSON trae `ultimaFecha` (el `created_at` más nuevo de las filas devueltas). La L20 la cambia
la Fase 2 (`expected_project`): no la toques.

`commands/ragnar-fase.md`, paso "Improvement record" (hoy L798-801, dentro de la lista del paso 6 de la sección 11):

```text
   - **Improvement record.** A plan that changes Ragnar or its commands has rows in
     `~/AppData/Local/hermes/ragnar/MEJORAS.md`. Just before the fast-forward, `$R registros` gives
     `ultimoId`: if it differs from the `Corte` the plan's MEJORAS phase wrote, Opus updates that cell and commits
     `docs(mejoras): cut <id>` in the hermes worktree.
```

La L641 del mismo archivo (`$R registros --desde <id of the new record minus 1>`) usa un id de la misma PC y del mismo
momento: sigue valiendo y no se toca.

**Interfaces**

- ninguna — es texto que sigue Opus. Usa `$R registros --desde "<AAAA-MM-DD HH:MM:SS>"` y `ultimaFecha` (Fase 9).

**Qué hacer**

1. L17 → ``1. Read `$M`. The last cut is the date and time (UTC) of the last record already reviewed; every improvement row gives its own cut. A cut with an id in parentheses is an old row: use its date, never the id.``
2. L18 → ``2. `$R registros` (all records) and `$R registros --desde "<last cut date and time>"` (the new ones: `created_at` strictly after the cut). Never `--desde AAAA-MM-DD` for a cut: it takes the whole day. Never `mem_search`: it caps at`` (la L19 sigue igual).
3. L43-44 → ``- **Before:** the records with `created_at <= cut` and `version_hermes`/`version_claude` older than the improvement's`` /
   ``  commit. **After:** the records with `created_at > cut` whose version contains that commit``.
4. L78-79 → ``3. Each applied change opens a new cut: append a row to `$M` with the date, the cause code it attacks, the repo and`` /
   ``   commit, the date and time of the last record at that moment (`ultimaFecha` of `$R registros`, UTC), and `Revisiones` empty.``
5. `commands/ragnar-fase.md`, paso "Improvement record": busca el texto ``Just before the fast-forward, `$R registros` gives``
   (no por número de línea) y reemplaza sus dos últimas líneas por estas, con la misma sangría:
   ``     `ultimaFecha` (UTC): if it differs from the `Corte` the plan's MEJORAS phase wrote, Opus updates that cell and commits`` /
   ``     `docs(mejoras): cut <fecha y hora>` in the hermes worktree.``
   Las dos primeras líneas del paso quedan igual.

**Verificación**

```bash
rg -n "ultimaFecha" commands/ragnar-semanal.md
rg -n "last cut date and time" commands/ragnar-semanal.md
rg -n "ultimoId|cut <id>" commands/ragnar-fase.md   # nada
rg -n "registros --desde <id of the new record minus 1>" commands/ragnar-fase.md   # la L641, igual
```

**Criterio de aceptación**

- [ ] Ninguna línea de `ragnar-semanal.md` dice `last cut id`, `cut id` ni `ultimoId`.
- [ ] La L20 conserva el `expected_project` de la Fase 2 y la L21 el `select:`.
- [ ] El diff se limita a las seis líneas listadas de `ragnar-semanal.md` y a dos líneas de `ragnar-fase.md`.
- [ ] `ragnar-fase.md` no dice `ultimoId` ni `cut <id>`; dice `ultimaFecha` y `docs(mejoras): cut <fecha y hora>`, y
      conserva la L641 y la L642 (Fase 2) sin cambio.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 1 (estado que se desfasa: el `Corte` que escribe
      `/ragnar-fase` y el que lee `/ragnar-semanal` tienen el mismo formato que el encabezado de `MEJORAS.md` de la
      Fase 9) y 3 (restos de la edición: ningún `cut id` ni `ultimoId` queda en los dos comandos).

**Must keep working**

- `/ragnar-semanal` sigue leyendo `$M` y `$C` desde las mismas rutas, y sigue corriendo `registros` hasta exit 0 (lectura del diff; fase de docs).
- Impacto externo: `/ragnar-fase` (L641) sigue con su `--desde <id del registro nuevo menos 1>` de la misma PC, y no se
  toca; su paso "Improvement record" escribe `Corte` con el mismo formato que lee `/ragnar-semanal`; `rg -l "registros --desde" C:/Users/TradeStars/.claude/.worktrees/sesiones/commands C:/Users/TradeStars/AppData/Local/hermes/SOUL.md`.

**Mapa de impacto**

- Búsqueda: `rg -l "registros --desde|ultimoId" commands docs hooks scripts skills agents`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `commands/ragnar-fase.md` | `/ragnar-fase` valida el registro recién guardado (L641) y escribe el `Corte` de `MEJORAS.md` antes del fast-forward | archivo de la fase: el paso "Improvement record" pasa a `ultimaFecha`; la L641 sigue con el id | Verificación: los dos `rg` de `ragnar-fase.md` |
| `docs/plan-engram-v3-sync.md` | copia de este plan dentro del worktree | sin cambio | ninguno — documento del plan |
| `docs/plan-sesiones-sin-choque.md` | plan histórico | sin cambio | ninguno — documento histórico |
| `docs/plan-despachos-paralelos.md` | plan histórico | sin cambio | ninguno — documento histórico |

**NO tocar:** la L20 y la L21 (Fase 2), el resto de `ragnar-semanal.md`, el resto de `commands/ragnar-fase.md` (en
especial la L641 y la L642) y los archivos de hermes.

**Do not add:** pasos nuevos en `/ragnar-semanal` o `/ragnar-fase`, una conversión de los cortes viejos (es de la
Fase 9), ni cambios a otras secciones de `ragnar-fase.md`.

**Modelo:** `haiku` — ocho reemplazos de texto exacto en dos archivos.

## Runbook (fuera de las fases)

Lo corre Opus con el OK del usuario en cada paso marcado con **OK**, salvo la ventana, que la corre el usuario en una
terminal sin Claude. "En vivo" quiere decir que las sesiones siguen trabajando. "Ventana" quiere decir que no puede
quedar ningún proceso de engram.

| Paso | Qué | Modo | Quién | Dura |
|---|---|---|---|---|
| R0 | commit inicial de `~/laboratorio` con los dos planes | en vivo | Opus, **OK** | 1 min |
| R1 | `/ragnar-fase` de F1-F10 y merge a `main` de `~/.claude` y hermes, con push | en vivo | Opus, **OK** | horas |
| R2 | ensayo general (abajo) | en vivo | Opus | 10 min |
| R3 | último export 1.16.1 al repo y push | en vivo | Opus, **OK** | 1 min |
| R4 | **la ventana** (abajo) | **ventana** | usuario | 10-15 min |
| P1-P7 | después de la ventana (abajo) | en vivo | Opus, **OK** | 20 min |

**R1, por qué puede ir en vivo.** F1 solo usa la rama trigram si el FTS es trigram, y el `--all` solo si existe
`.instance-id`. F5 deja los hooks en no-op sin `.instance-id`. F2 y F7 son texto. F8 no corre hasta R2. Ojo:
mergear F5 activa los hooks en las sesiones abiertas, que salen por la puerta sin hacer nada. Que 1.16.1 ignore un
`expected_project` de más (F2) se infiere del plan viejo; no se re-midió.

**R1, merge de F9 en hermes.** El checkout de `main` de hermes tiene `ragnar/CAUSAS.md` modificado sin commitear (C67-C69,
ajeno a este plan). Antes del merge: `git -C "$HOME/AppData/Local/hermes" status --short -- ragnar/MEJORAS.md ragnar/CAUSAS.md`.
Si `MEJORAS.md` aparece, para y pregunta. `CAUSAS.md` se deja como está: ni `stash`, ni `checkout`, ni `add`; el merge
no lo toca porque F9 no lo cambia. Después del merge, comprobación de solo lectura:
`ragnar.mjs registros --desde "2026-11-23 12:51:28"` y `ragnar.mjs registros --desde 8344` dan el mismo `total` en esta
PC (medido sobre una copia: 50 y 50). F9 y F10 no dependen de la versión de Engram: pueden ir antes de la ventana.

**R2, ensayo general (en vivo).**

1. Copiar el zip verificado de 3.7.2 a `%LOCALAPPDATA%\engram\staging\engram-3.7.2.exe` y comprobar el SHA256.
2. Armar una casa falsa en el scratchpad: una copia de `~/.engram/engram.db` con la API de backup, el `engram.exe`
   1.16.1 real copiado en un `bin-dir` falso y dos repos git hijos (así se reproduce el `ambiguous project`).
3. Con `ENGRAM_CORTE_PROCESOS='[]'` (las sesiones siguen vivas y `revisar` las vería) y `ENGRAM_CORTE_PUERTO` en un
   puerto libre (el 7437 lo tiene el servidor real):
   `node "$HOME/.claude/scripts/engram-corte.js" aplicar --casa <falsa> --bin-dir <falso> --data-dir <falsa>/.engram --exe-nuevo <staging> --sha256 207a1a56…`
   y después
   `node "$HOME/.claude/scripts/engram-corte.js" revertir --desde <falsa>/.engram/pre-v3-<fecha> --casa <falsa> --bin-dir <falso> --data-dir <falsa>/.engram`
   con el 1.16.1 real (las mismas tres rutas del `aplicar`: sin ellas `revertir` opera sobre la casa real, y con
   `ENGRAM_CORTE_PROCESOS='[]'` nada lo frena). Anotar el tiempo de la primera apertura. Solo con
   la Fase 8 mergeada tal como está (el hijo recibe `ENGRAM_DATA_DIR` = `--data-dir`, hallazgo C1): sin eso, el 3.7.2
   real abriría y migraría la base real de `~/.engram`. Antes de correrlo,
   `rg -n "ENGRAM_DATA_DIR" "$HOME/.claude/scripts/engram-corte.js"` tiene que encontrar el env del hijo; si no, no se corre.
4. `ENGRAM_REAL_BIN=<staging> node --test tests/engram-v3/f04-engram-sync-cli.test.js` (sync real contra una base
   temporal).
5. `engram doctor` de 3.7.2 sobre la copia migrada (tarda más de 120 s). Se anota y no se repara: sus hallazgos (26
   observaciones sin título, 28 `sync_target_closed_space`) no afectan al sync por git.

**R3, último export 1.16.1 (en vivo, OK).** `cd ~/engram-memoria && engram sync --all`, commit
`chore(engram): export 1.16.1 previo al corte` y push. Lo que se guarde después sale en el primer push de 3.x
(medido: el export es incremental y 3.7.2 continúa desde los chunks de 1.16.1).

**R4, la ventana.** Antes, el usuario hace esto en orden:

1. En **cada** sesión de Claude Code abierta (hoy 12: terminales y paneles de VS Code), `/pausa-segura`. Espera a que
   termine: frena el trabajo nuevo, espera a los agentes, deja `ESTADO.md`, hace un commit WIP y guarda un punto de
   retoma en Engram. `/pausa-segura` **no cierra** la ventana: después hay que cerrarla (`/exit` o cerrar la
   terminal o el panel), porque su `engram mcp` vive mientras viva la sesión.
2. Confirmar que no corre ningún despacho de Ragnar: `node "$HOME/AppData/Local/hermes/ragnar/bin/ragnar.mjs" worktree-list`
   con `"despachos": 0` en todos.
3. Cerrar Hermes y Codex (hoy 3 procesos `codex.exe`).
4. Abrir una terminal **sin Claude** (PowerShell o Git Bash) y correr
   `node "$HOME/.claude/scripts/engram-corte.js" revisar`. Si quedan `engram.exe` (el servidor del 7437, o un MCP
   huérfano de una sesión cerrada), son huérfanos: `taskkill /IM engram.exe /F` en PowerShell (en Git Bash, `taskkill //IM engram.exe //F`: con una sola
   barra Git Bash la convierte en ruta) y `revisar` otra vez, hasta que salga
   sin procesos y con el puerto libre.
5. `node "$HOME/.claude/scripts/engram-corte.js" aplicar --exe-nuevo <staging> --sha256 207a1a56d0a277ca4f84427130c5aafbdeddd0f698b246736b54cde9b3c08098`.
   con `<staging>` = `"$env:LOCALAPPDATA\engram\staging\engram-3.7.2.exe"` en PowerShell o
   `"$LOCALAPPDATA/engram/staging/engram-3.7.2.exe"` en Git Bash (`%LOCALAPPDATA%` solo lo expande `cmd.exe`).
   Tarda 1-2 min (respaldo de 1-2 s, primera apertura de 22-60 s, verificación). Si sale 1, ya revirtió solo:
   reabrir todo como antes y avisar a Opus.
6. `setx ENGRAM_NO_UPDATE_CHECK 1`.
7. Reabrir las sesiones. En cada una, la retoma de `/pausa-segura`.

Duración: la base está sin uso unos 2 minutos; la ventana completa, con pausar, cerrar y reabrir, dura 10-15 minutos
(más si un `/pausa-segura` tiene que esperar a un agente largo).

**Después de la ventana (en vivo).**

- **P1.** En la primera sesión nueva: `mem_current_project`, `mem_search` con `all_projects: true` y un `mem_save` de
  prueba con título; `mem_update` de esa memoria con `expected_project` (E7 del plan viejo). Desde el home, comprobar
  que guarda en `tradestars`.
- **P2 (OK).** `node "$HOME/.claude/scripts/engram-sync.js" instalar`, después `/engram-push`. El push tiene que
  subir dos commits: `chore(engram): sync pendiente <host>` con `.gitattributes` (lo deja sucio `instalar`) y
  `chore(engram): sync <host> <ISO>` con el primer chunk de 3.x; el manifest tiene que quedar en `"version": 2` con
  el `9da31b0c` conservado.
- **P3.** Medir si el hook de SessionEnd sobrevive al cierre: abrir una sesión descartable, `/exit`, y a los 30 s
  mirar en `~/.config/opencode/plugins/harness/state/engram-sync.log` que haya una línea final `push ok` (detalle `commit <sha>` o
  `nada nuevo`; también vale `push pendiente`) con hora posterior al
  cierre. Si no aparece, anotarlo: el siguiente push lo cubre (decisión 5), y se abre un arreglo aparte.
- **P4.** `ragnar.mjs registros --desde <hoy>` sale 0 contra la base migrada; `node hooks/auto-recall.test.js` desde
  `~/.claude` da la línea base (ahora con trigram).
- **P5.** Hermes: reabrir y hacer una consulta con `mem_search` (`all_projects: true`). Codex: reabrir y comprobar
  que su MCP `--tools=agent` arranca.
- **P6 (OK).** Codex, fuera de git, dos líneas:
  - `~/.codex/engram-instructions.md:39` → `- Know exact ID → use mem_update (pass expected_project: the project you saved it under)`.
  - `~/.codex/AGENTS.md:121` → ``- Know exact ID to fix → use `mem_update` (pass `expected_project`: the project you saved it under)``.
- **P7.** El respaldo `~/.engram/pre-v3-*` se guarda al menos dos semanas. El staging se puede borrar.

**Vuelta atrás (R5).** Con todo cerrado otra vez (pasos 1-4 de R4): `node "$HOME/.claude/scripts/engram-corte.js" revertir --desde "$HOME/.engram/pre-v3-<fecha>"`.
Lo que se haya guardado con 3.x después del corte se pierde de la base local, salvo lo que ya subió al repo; un
1.16.1 no puede importar chunks de 3.x sin probarlo antes (no se midió). Los hooks vuelven solos al no-op porque
`revertir` borra `.instance-id`.

**La otra PC:** los pasos 1-11 de `docs/engram-sync.md` (Fase 6), después de P2 en esta PC.
