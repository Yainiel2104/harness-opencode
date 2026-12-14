# Plan: ranking nuevo del hook auto-recall, validado con casos que el candidato no vio

**Objetivo:** que `hooks/auto-recall.js` inyecte las memorias correctas (hoy acierta 7 de 27 casos) con el ranking
candidato (RRF + `scoreTerms` por idf), pero solo si también gana en 15 casos nuevos etiquetados antes de correrlo.

## Worktrees

- `C:/Users/TradeStars/.claude` → `C:/Users/TradeStars/.claude/.worktrees/recall-ranking` (existe)

Creado el 2026-11-25 con `worktree-create` desde `main` (`668d688`); su primer commit es el del plan (`4df31a7`).
Antes de crearlo, `ragnar.mjs worktree-list --repo ~/.claude` daba dos worktrees: `sesiones` (`libre: true`,
`veredicto: "huerfano"`, limpio, HEAD `668d688` = `main`) y `engram-v3-sync-arreglos` (`propio`, base `aa9cf5d`).
`sesiones` no se reutiliza aunque está libre: el plan pnpm aprobado
(`~/AppData/Local/hermes/ragnar/docs/plan-gestor-paquetes.md`, L10 y L689) lo declara para su G3 y puede estar
corriendo en otra sesión. Con `recall-ranking` el repo queda en 3 worktrees, el tope de Ragnar.

## Decisiones cerradas

1. **El candidato es el de `~/recall-eval/candidato-2026-11-25/`** (memoria Engram "Auto-recall: candidato RRF +
   scoreTerms idf sube eval 26% a 41% sin regresiones"). Tres piezas nuevas en el hook, el resto no cambia:
   - `termIndex(terms, file)`: df y filas de cada término en un solo recorrido del índice FTS.
   - `scoreTerms(tokens, index, file)`: cada uno de los 8 mejores términos de `tokenize` suma su idf
     `ln(1 + (N - df + 0.5) / (df + 0.5))` a todas las observaciones donde aparece (OR, sin AND). En el título vale x2.
     Las siglas de menos de 3 letras solo suman +2 a candidatas ya traídas que las contienen como palabra completa.
     Un término presente en más del 25% de la base no vota.
   - `fuse(queries, results, scored)`: reciprocal rank fusion con K=1.5. La lista de `scoreTerms` pesa 1.5, cada query
     pesa 1, y una fila pesa hasta el doble si las palabras de su query están en su título. Sin lista de `scoreTerms`
     conserva el orden de hoy (n, mejor puesto, fecha).
   - `tokenize`, `buildQueries`, `localSearch`, `render`, `parse`, `search` y el dedupe por sesión no cambian.
2. **Medida de partida, reproducida por Opus el 2026-11-25** sobre el snapshot congelado (27 casos, 35 esperadas):
   hook actual 7/27 aciertos@5, 10/27 alguna@5, 11/35 encontradas; candidato 11/27, 16/27, 17/35, y 0 esperadas del
   top 5 base que se pierden (`compare.js` → `EMPEORAN(0)`).
3. **Riesgo de sobreajuste reconocido:** los parámetros se eligieron mirando esos 27 casos. Por eso primero se
   etiquetan 15 casos nuevos (held-out), **antes** de que nadie corra el candidato sobre ellos.
4. **Gate del candidato (aprobado por el usuario):**
   - en los 27 casos viejos, ninguna esperada que el hook actual pone en el top 5 se sale del top 5;
   - en los 15 nuevos, el candidato no rinde peor que el hook actual: aciertos@5 y encontradas mayores o iguales.
5. **Si el gate de los casos nuevos falla, el plan se detiene.** Nadie ajusta parámetros para que pase: ajustar
   sobre el held-out lo convierte en set de entrenamiento y la medida deja de valer. Opus le lleva al usuario el
   resultado caso por caso y el usuario decide.
6. **El eval vive en el repo** (`tests/recall-eval/`): casos, evaluador, línea base y test permanente. El snapshot
   (116 MB, privado) **no** se versiona: el test lo busca en `~/recall-eval/engram-snapshot-2026-11-25.db` (o en
   `RECALL_EVAL_SNAPSHOT`) y se salta si no está, como en la otra PC. `~/.claude` es privado
   (`gh repo view` → `Yainiel2104/claude-config PRIVATE`), así que los prompts reales pueden ir en `casos.json`.
7. **El evaluador mide cualquier versión del hook:** si el hook exporta `termIndex`, `voterTerms`, `scoreTerms` y
   `fuse`, usa el mismo camino que `main()`; si no, usa la copia literal de la fusión vieja. Así la línea base del
   hook `668d688` se puede regenerar siempre.
8. **Interruptor de vuelta atrás:** `AUTO_RECALL_LEGACY=1` en el entorno hace que `main()` use el camino exacto de
   hoy (`buildQueries(tokens)`, sin `termIndex` ni `scoreTerms`, orden viejo). Sin la variable, el ranking nuevo está
   activo.
9. **Fin de línea:** el repo no tiene `.gitattributes` y usa `core.autocrlf=true`: el índice guarda LF y el disco
   CRLF (`git ls-files --eol hooks/auto-recall.js` → `i/lf w/crlf`). Con autocrlf un cambio de fin de línea **no se
   ve** en `git diff` (medido por el revisor del plan en un repo temporal: el archivo entero pasado a LF más una
   línea nueva da `git diff --numstat` = `1 0`). Por eso "conservar CRLF" se comprueba con
   `git ls-files --eol hooks/auto-recall.js`, que tiene que seguir dando `w/crlf`, y `git diff --numstat` solo vigila
   que el archivo no se reescriba entero. El candidato de `~/recall-eval/candidato-2026-11-25/` está en LF: no se copia
   el archivo, se pegan los bloques.
10. **La línea base es siempre la del hook `668d688`.** Todo lo que mide "el hook de hoy" mide una copia de
    `git show 668d688:hooks/auto-recall.js` escrita en `os.tmpdir()` (solo requiere módulos de node:
    `hooks/auto-recall.js:14-15,138`), nunca el `hooks/auto-recall.js` del worktree: desde F3 ese archivo es el hook
    nuevo y da 11/16/17.
11. **El CASE 6 de `hooks/auto-recall.test.js` deja de medir ids contra la base viva (aprobado por el usuario el
    2026-11-25, opción A).** Hoy falla en `main` (`21 passed, 1 failed`): con el prompt
    `"EA sync contenedor transporte archivo"` el hook de hoy devuelve `8442,4632,1378,8902,6711` y el candidato
    `4632,4687,1378,8442,8902`, ninguno del cluster EA. La causa es que `~/.engram/engram.db` crece todos los días y
    las memorias nuevas sobre "EA sync" desplazan al cluster: el test compara contra datos que se mueven. El ranking de
    ese prompt ya lo mide el caso `test-ea-transporte-archivo` del eval (esperada `1342`) sobre el snapshot congelado.
    En F3 el CASE 6 pasa a exigir que el hook devuelva contexto para ese prompt, con un comentario que apunta al caso
    del eval. Hasta F3, el rojo del CASE 6 es conocido y no detiene la línea: está decidido aquí. Ninguna otra
    aserción de `hooks/auto-recall.test.js` se toca.

## Restricciones globales

- Strict TDD: cada fase escribe primero el test que falla.
- CommonJS y `node:test`, como `hooks/auto-recall.js` y `tests/engram-v3/`. Node 24.11.1. Sin dependencias nuevas.
- Ningún test escribe en `~/.engram`, en `~/recall-eval` ni en `~/.config/opencode/projects`. Los únicos que leen datos
  reales lo hacen en solo lectura: el snapshot (`node:sqlite`, `readOnly: true`), las transcripciones
  (`~/.config/opencode/projects/**/*.jsonl`) y, como ya pasa hoy, `hooks/auto-recall.test.js` con `~/.engram/engram.db`.
  Si falta el snapshot o la transcripción, el test se salta (`{ skip: "<motivo>" }`); nunca falla por eso.
  Abrir el snapshot con `readOnly: true` reescribe su `-shm` (la base está en WAL): es inocuo y no cuenta como
  escritura.
- Nunca se ejecuta un binario `engram`: un 3.x sin `ENGRAM_DATA_DIR` migra la base real (incidente del
  2026-11-25, `engram search --help` hizo una búsqueda real). Ojo: si `localSearch` devuelve `null`, el hook cae a
  `search()` y lanza `BIN` (`hooks/auto-recall.js:27-33`), que sin `ENGRAM_BIN` válido es el `engram` del PATH. Todo
  test que lanza el hook con `spawnSync` le pasa `env.ENGRAM_BIN = process.execPath` (existe; `node search ...` sale
  sin stdout y el hook lo lee como `[]`) y `cwd` = un directorio temporal.
- Nada de rutas con el nombre del usuario en archivos versionados: `tests/rutas-portables.test.mjs` lo vigila, y
  también detecta el nombre de carpeta de proyecto `C--Users-<nombre>-...`. En `casos.json` la carpeta de la
  transcripción se escribe con `<usuario>` en lugar del nombre: `projects/c--Users-<usuario>-Documents-.../x.jsonl`.
  `tests/rutas-portables.test.mjs` solo revisa lo que está en `git ls-files`: un archivo sin `git add` pasa sin que
  lo mire. Por eso los tests de aceptación copian sus tres literales (no lo importan: importarlo corre sus tests) y
  los aplican a los archivos nuevos. Literal de `tests/rutas-portables.test.mjs:22-26`:

  ```js
  const PLACEHOLDERS = new Set(["me", "u", "x", "you", "user", "username", "usuario", "alguien", "public", "default"]);
  const USER_PATH = /(?:\b[A-Za-z]:|(?<![\w./:])\/[A-Za-z])(?:\\{1,2}|\/)Users(?:\\{1,2}|\/)([A-Za-z0-9_][^\\/\s"'`<>*|:]*)/gi;
  const PROJECT_SLUG = /\b[A-Za-z]--Users-([A-Za-z0-9_][A-Za-z0-9_.]*)/g;
  // un match cuenta si PLACEHOLDERS no tiene m[1].toLowerCase()
  ```
- Conventional commits, sin atribución de IA.

## Verificación por niveles

Estos comandos mandan sobre cualquier skill que pida otra cosa.

- **Por fase:** solo los tests de la fase y su archivo de aceptación, con `node --test <archivos>` y, cuando la fase
  lo pide, `node hooks/auto-recall.test.js` y `node hooks/unit.test.js`. Nunca la suite completa.
- **Por bloque (gate de B1, una vez):**
  `node --test tests/recall-ranking/ tests/recall-eval/eval.test.js hooks/auto-recall-ranking.test.js tests/rutas-portables.test.mjs tests/engram-v3/f01-auto-recall-trigram.test.js tests/engram-v3/f01-arreglo-cortos.test.js`,
  `node hooks/auto-recall.test.js` y `node hooks/unit.test.js`.
- **Final:** la suite completa, una sola vez, en `main` después del merge: `node --test tests/ hooks/ scripts/`.
  En este repo no hay deploy: el hook vivo es el archivo de `main`.

## Bloques

- **B1 — Eval con held-out y ranking nuevo** (F1, F2, F3, F4). Gate: el comando de bloque de arriba.

No toca dinero, auth ni datos de usuarios finales: no lleva `judgment-day`. Es un hook del harness.

## Revisión

Un revisor opus por fase, en segundo plano: la fase siguiente no lo espera, **salvo F2 → F3**: F3 no arranca hasta
que el revisor de F2 apruebe las etiquetas, porque una etiqueta mala después de ver el candidato ya no se puede
corregir sin sesgo. El revisor de F2 reporta, junto con su veredicto sobre las etiquetas, el `resumen` de
`base-668d688-nuevos.json`: con 0 aciertos y 0 encontradas el gate de F4 no discrimina y Opus se lo lleva al usuario.
Críticos, Importantes y fallas de spec se arreglan en el carril de arreglos (`/ragnar-fase` §5b);
los Menores van al ledger y al reporte de cierre. Todo arreglo sigue `~/.config/opencode/instructions/contrato-arreglo.md` (parte A
para el brief con su `## Must keep working`, parte B para quien arregla), y cada re-revisión ve solo el diff del
arreglo. El revisor propone el arreglo con cada hallazgo y revisa una vez el brief del arreglo antes de que nadie lo
implemente (contrato, parte A, paso 7). Un arreglo de F4 **nunca** toca `hooks/auto-recall.js` (decisión 5).

## Orden

G1 (F1) → G2 (F2) → G3 (F3) → G4 (F4). Es secuencial a propósito:

- F2 mide el hook actual sobre los casos nuevos, así que corre antes de que F3 cambie el hook.
- F3 no empieza hasta que el revisor de F2 aprueba las etiquetas.
- F4 es el gate (decisión 4): si falla en los casos nuevos, se detiene el plan (decisión 5).

F1 y F2 se pueden mergear solas: agregan el eval sin tocar el hook. F3 sin F4 no se mergea.

Después del merge, Opus actualiza a mano `~/recall-eval/README.md` (fuera del repo) para que apunte a
`tests/recall-eval/evaluar.js` y diga que `~/recall-eval/evaluar.js` quedó como histórico.

La fase de más riesgo es **F2**: la calidad de todo el gate depende de que las 15 etiquetas sean correctas y se
hagan sin mirar el candidato.

## Cobertura del pedido

| Pedido del usuario | Fase(s) |
|---|---|
| Ampliar el eval con ~15 casos nuevos de prompts reales, etiquetados antes de correr el candidato | F2 |
| Gate: el candidato no empeora ninguno de los 27 casos viejos | F4 |
| Gate: el candidato no rinde peor que el hook actual en los nuevos | F2, F4 |
| Implementar el candidato en el hook, conservando los fines de línea | F3 |
| `evaluar.js` llama a `hook.fuse`, `scoreTerms` y `termIndex` en vez de copiar la fusión | F1 |
| El eval como test permanente, que se salta si falta el snapshot | F1, F4 |
| Tests unitarios de `fuse`, `scoreTerms` y `termIndex` | F3 |
| Trabajar en un worktree propio del repo `~/.claude` | F1, F2, F3, F4 |
| CASE 6 deja de medir ids contra la base viva (opción A, decisión 11) | F3 |

## Grupos

G1: F1
G2: F2
G3: F3
G4: F4

### Fase 1 — El eval entra al repo y reproduce la línea base del hook actual

**Worktree:** `C:/Users/TradeStars/.claude/.worktrees/recall-ranking`
- **Grupo:** G1
- **Tipo:** test
- **Ejecutor:** ragnar
- **Archivos:**
  - `tests/recall-eval/evaluar.js` (crear)
  - `tests/recall-eval/casos.json` (crear: copia de `~/recall-eval/casos.json` con la carpeta de `fuente` portable)
  - `tests/recall-eval/base-668d688.json` (crear: salida de `--json` del evaluador sobre el hook actual)
  - `tests/recall-eval/README.md` (crear)

**Depende de:** nada. Comprobar: `git -C C:/Users/TradeStars/.claude/.worktrees/recall-ranking status --short` vacío
y `test -e C:/Users/TradeStars/.claude/.worktrees/recall-ranking/tests/recall-eval/evaluar.js` falla.

**Contexto que necesitas**

El hook `hooks/auto-recall.js` corre en cada prompt (registrado en `settings.json:169`,
`node "$HOME/.claude/hooks/auto-recall.js"`, timeout 15 s) e inyecta las 5 memorias de Engram más parecidas. Hoy
existe un eval **fuera** del repo, en `~/recall-eval/` (no es repo git):

- `~/recall-eval/casos.json`: 27 casos, 35 esperadas. Forma de un caso (literal del primero):

  ```json
  {
   "id": "test-ea-contenedor",
   "prompt": "¿cómo quedó el tema del EA de sync corriendo en el contenedor MT5?",
   "fuente": "hooks/auto-recall.test.js CASE 1 (prompt de prueba del hook, 2026-08)",
   "esperadas": ["1512", "1342"],
   "aceptables": ["1337", "1475", "1491", "1496", "1507", "1435", "1430"],
   "por_que": { "1342": "Transporte TCP→archivo ...", "1512": "Resultado final medido ..." },
   "nota": "Cluster del test actual: ..."
  }
  ```

  24 de los 27 `fuente` nombran una transcripción como
  `projects/c--Users-TradeStars-Documents-Proyectos-Red-Kainet/<uuid>.jsonl línea 2160 (2026-11-12)`. Ese
  `c--Users-TradeStars` lo rechaza `tests/rutas-portables.test.mjs` (regex `PROJECT_SLUG`,
  `/\b[A-Za-z]--Users-([A-Za-z0-9_][A-Za-z0-9_.]*)/g`). En la copia del repo se reemplaza
  `--Users-TradeStars` por `--Users-<usuario>` (el `<` corta el match; verificado con la regex).
- `~/recall-eval/engram-snapshot-2026-11-25.db`: copia congelada de Engram, 8915 observaciones vivas, id máximo 8915,
  `created_at` máximo `2026-11-25 16:47:04` (UTC). Índice FTS trigram. Solo lectura, nunca se modifica.
- `~/recall-eval/evaluar.js`: el evaluador de hoy. Su función `recall` (literal) es la **fusión vieja** que el
  evaluador nuevo conserva como camino legacy:

  ```js
  function recall(prompt) {
    if (isNotification(prompt)) return { queries: [], top: [] };
    const tokens = hook.tokenize(prompt);
    if (tokens.length < 2) return { queries: [], top: [] };
    const df = hook.docFreq(tokens.map(t => t.term), SNAPSHOT);
    const queries = hook.buildQueries(tokens, df);
    if (!queries.length) return { queries, top: [] };
    const hits = new Map();
    const results = hook.localSearch(queries, SNAPSHOT);
    if (results === null) throw new Error("localSearch returned null on the snapshot (no CLI fallback in the eval)");
    for (const rows of results) {
      rows.forEach((r, pos) => {
        const prev = hits.get(r.id);
        if (prev) { prev.n++; prev.best = Math.min(prev.best, pos); }
        else hits.set(r.id, Object.assign({ n: 1, best: pos }, r));
      });
    }
    const fresh = [...hits.values()]
      .sort((a, b) => b.n - a.n || a.best - b.best || String(b.date).localeCompare(String(a.date)))
      .slice(0, MAX_RESULTS);          // MAX_RESULTS = 5
    return { queries, top: fresh };
  }
  // isNotification = prompt => /^\s*<task-notification>/.test(String(prompt || ""))
  ```

  Y el camino nuevo, que es el de `main()` del hook candidato:

  ```js
  const index = hook.termIndex(hook.voterTerms(tokens), snapshot);
  const queries = hook.buildQueries(tokens, index ? index.df : null);
  if (!queries.length) return { queries, top: [] };
  const results = hook.localSearch(queries, snapshot);
  if (results === null) throw new Error("localSearch returned null on the snapshot (no CLI fallback in the eval)");
  const top = hook.fuse(queries, results, hook.scoreTerms(tokens, index, snapshot)).slice(0, 5);
  ```

  Su salida de texto, que el evaluador nuevo repite **igual** (formato literal de `~/recall-eval/evaluar.js`):

  ```text
  \n[<id>] <OK |PARCIAL|FALLA>  <prompt recortado a 110>
    queries: "<q1>" | "<q2>"            (o "(none)")
    esperadas: #<id>=puesto <n>  #<id>=NO
     1. [E] #<id> n=<n> best=<best> <project> <date> — <title recortado a 70>     (E esperada, a aceptable, espacio)
     ...
     (vacio)                             (si el top está vacío)

  ==================== RESUMEN ====================
  hook: <ruta absoluta del hook>
  casos: 27  esperadas: 35
  aciertos@5: 7/27 (25.9%)   casos con TODAS las esperadas
  alguna@5:   10/27 (37.0%)   casos con al menos una esperada
  recall@5:   11/35 (31.4%)   esperadas encontradas
  tiempo_medio_ms: 93.8 por prompt (en proceso, sin arranque de node)
  ```

  Con el camino nuevo, `n` y `best` salen de `fuse` (las filas los traen), así que el formato no cambia.
- `~/recall-eval/base-2026-11-25.txt`: la salida completa del evaluador viejo sobre el hook actual (commit
  `668d688`). Es la referencia que esta fase tiene que reproducir.
- Exportaciones del hook actual (`hooks/auto-recall.js:391`):
  `module.exports = { tokenize, buildQueries, localSearch, parse, docFreq, isTrigram, splitTerms, searchArgs };`.
  No exporta `termIndex`, `voterTerms`, `scoreTerms` ni `fuse`: el evaluador usa el camino legacy con él.

**Interfaces**

```js
// tests/recall-eval/evaluar.js (CommonJS). Uso:
//   node tests/recall-eval/evaluar.js [ruta-hook] [--casos <archivo>] [--quiet] [--json]
//   ruta-hook por defecto: path.join(__dirname, "..", "..", "hooks", "auto-recall.js")
//   --casos por defecto:   path.join(__dirname, "casos.json")
//   sin snapshot: escribe "missing snapshot: <ruta>" en stderr y sale con código 2
const SNAPSHOT_DEFAULT = path.join(os.homedir(), "recall-eval", "engram-snapshot-2026-11-25.db");
function snapshotPath()                       // → process.env.RECALL_EVAL_SNAPSHOT || SNAPSHOT_DEFAULT
function cargarCasos(archivo)                 // → Caso[]; lanza Error("casos inválidos: <motivo>") si no cumple
// Caso = { id: string, prompt: string, fuente: string, esperadas: string[] (1..3), aceptables?: string[],
//          por_que?: { [memId]: string }, nota?: string, momento?: string }
function usaRankingNuevo(hook)                // → boolean: las 4 funciones termIndex, voterTerms, scoreTerms, fuse existen
function recall(hook, prompt, snapshot)       // → { queries: string[], top: Row[] } (top de máximo 5)
function evaluar({ hookPath, casos, snapshot })
// → { resumen: { casos: number, esperadas: number, aciertos: number, alguna: number, encontradas: number,
//                msMedio: number },
//     porCaso: [{ id: string, queries: string[], esperadas: { [memId]: number }, top: Row[] }] }
//   esperadas[memId] = puesto 1..5, o 0 si no está en el top 5
function aJson(resultado)                     // → { resumen: { casos, esperadas, aciertos, alguna, encontradas },
//                                                  casos: { [casoId]: { [memId]: puesto } } }   sin msMedio
function formatear(resultado, hookPath, casos) // → string: el texto de arriba, idéntico al evaluador viejo
module.exports = { SNAPSHOT_DEFAULT, snapshotPath, cargarCasos, usaRankingNuevo, recall, evaluar, aJson, formatear };
// Row = { id: string, type, title, body: string[], date: "AAAA-MM-DD", project, n: number, best: number }
```

```json
// tests/recall-eval/base-668d688.json = stdout de
//   git show 668d688:hooks/auto-recall.js > <tmp>/hook-668d688.js
//   node tests/recall-eval/evaluar.js <tmp>/hook-668d688.js --json      (decisión 10)
// Las claves numéricas salen ordenadas por JS ("1342" antes que "1512"); la comparación es deepEqual.
{ "resumen": { "casos": 27, "esperadas": 35, "aciertos": 7, "alguna": 10, "encontradas": 11 },
  "casos": { "test-ea-contenedor": { "1512": 0, "1342": 0 }, "...": {} } }
```

**Qué hacer**

1. Escribe el test de la fase (`tests/recall-eval/evaluar.test.js` **no**: el de aceptación es del juez; tus tests
   propios van dentro de él solo si el juez lo pide). Tu trabajo es que pase
   `tests/recall-ranking/f01-eval-en-repo.test.js`.
2. Crea `tests/recall-eval/casos.json`: lee `~/recall-eval/casos.json` (`path.join(os.homedir(), "recall-eval",
   "casos.json")`), reemplaza en cada `fuente` la subcadena `--Users-TradeStars` por `--Users-<usuario>` y escribe el
   JSON con 1 espacio de indentación y `\n` final. Ningún otro campo cambia. Si el archivo de origen no existe, para
   y repórtalo: no inventes casos.
3. Crea `tests/recall-eval/evaluar.js` con las firmas de **Interfaces**:
   - `cargarCasos` valida con esta tabla (cada fila lanza `Error` cuyo mensaje empieza con `casos inválidos:`,
     salvo las marcadas "válido"):

     | Entrada | Resultado |
     |---|---|
     | archivo que no existe | lanza (`ENOENT` envuelto: `casos inválidos: no existe <ruta>`) |
     | JSON roto (`{`) | lanza `casos inválidos: JSON` |
     | `{}` (no es array) | lanza `casos inválidos: no es una lista` |
     | `[]` | lanza `casos inválidos: lista vacía` |
     | caso sin `id` o con `id` vacío | lanza, nombra el índice |
     | dos casos con el mismo `id` | lanza, nombra el `id` repetido |
     | `prompt` ausente, vacío o no string | lanza, nombra el `id` |
     | `esperadas` vacío | lanza |
     | `esperadas` con 4 elementos | lanza |
     | `esperadas` con un número (`1342`) en vez de string | lanza |
     | `esperadas` con un id repetido (`["1","1"]`) | lanza |
     | `aceptables` ausente | válido (se toma como `[]`) |
     | caso con un campo extra desconocido | válido |
     | los 27 de `tests/recall-eval/casos.json` | válido, 27 casos |

   - `recall` elige el camino con `usaRankingNuevo(hook)`: el nuevo es el bloque "camino nuevo" de **Contexto** y el
     legacy es la función `recall` vieja, copiada literal. Las dos empiezan con el corte de notificación y el de
     `tokens.length < 2`.
   - `evaluar` hace un `recall` de calentamiento (`"warm up sync contenedor"`, dentro de `try`) y después mide cada
     caso con `process.hrtime.bigint()`, como el viejo.
   - `formatear` reproduce el texto del evaluador viejo, carácter por carácter, salvo la línea `hook:` (ruta) y la
     de `tiempo_medio_ms`.
   - El bloque CLI corre solo con `require.main === module`. `--json` imprime `JSON.stringify(aJson(r), null, 1)`.
     Parseo de argumentos, con esta tabla (todo error escribe una línea en stderr y sale con 2, sin abrir la base):

     | Argumentos | Resultado |
     |---|---|
     | (ninguno) | hook por defecto, `casos.json` por defecto, texto |
     | `<hook>` | ese hook |
     | `<hook> --casos x.json` | ese hook y esos casos |
     | `--casos x.json` (sin hook) | hook por defecto y `x.json`: el valor de `--casos` nunca se toma como hook |
     | `--casos` sin valor | sale 2, `--casos necesita un archivo` |
     | `--foo` | sale 2, `opción desconocida: --foo` |
     | `<hook1> <hook2>` | sale 2, `sobra un argumento: <hook2>` |
     | `<hook>` que no existe | sale 2, `no existe el hook: <ruta>` |
     | hook sin `tokenize`, `buildQueries` o `localSearch` | sale 2, `hook does not export <fn>: <ruta>` |
     | hook legacy sin `docFreq` | sale 2, `hook does not export docFreq: <ruta>` |
     | `--json --quiet` | solo el JSON |
     | `--quiet` | solo el bloque RESUMEN |
     | `--casos` con un archivo inválido | sale 2 con el mensaje de `cargarCasos` |
     | sin snapshot | sale 2, `missing snapshot: <ruta>` |

4. Escribe la copia del hook de la línea base: `git show 668d688:hooks/auto-recall.js` a
   `<os.tmpdir()>/hook-668d688.js` (decisión 10). Corre `node tests/recall-eval/evaluar.js <esa copia>` y compáralo
   con `~/recall-eval/base-2026-11-25.txt` quitando de los dos las líneas `hook:` y `tiempo_medio_ms` y normalizando
   `\r`: tiene que dar cero diferencias (el revisor del plan lo midió con el evaluador viejo: idéntico). Si difiere, el
   evaluador nuevo está mal: no sigas.
5. Genera `tests/recall-eval/base-668d688.json` con el comando de **Interfaces** (stdout a ese archivo).
6. Escribe `tests/recall-eval/README.md` (español, corto): qué es cada archivo, el comando para medir, dónde va el
   snapshot (`~/recall-eval/` o `RECALL_EVAL_SNAPSHOT`), que nunca se versiona, que nunca se corre un binario
   `engram`, y que `base-668d688.json` es la medida del hook del commit `668d688` y no se regenera con otro hook.
7. Corre la **Verificación**.

**Verificación**

```bash
node --test tests/recall-ranking/f01-eval-en-repo.test.js
node --test tests/rutas-portables.test.mjs
```

**Criterio de aceptación**

- [ ] `cargarCasos` da 27 casos y 35 esperadas para `tests/recall-eval/casos.json`, y cada fila hostil de la tabla da
      su resultado.
- [ ] Ningún `fuente` de `tests/recall-eval/casos.json` contiene `Users-TradeStars`; el resto de cada caso es igual al
      de `~/recall-eval/casos.json`.
- [ ] `evaluar` con la copia del hook `668d688` (decisión 10) da `aciertos 7, alguna 10, encontradas 11` sobre el
      snapshot, y `aJson` de esa corrida es igual a `tests/recall-eval/base-668d688.json`.
- [ ] La salida de texto es igual a `~/recall-eval/base-2026-11-25.txt` salvo las líneas `hook:` y `tiempo_medio_ms`.
- [ ] Cada fila de la tabla de argumentos de la CLI da su resultado.
- [ ] Los 4 archivos nuevos no tienen rutas con usuario según los literales de `tests/rutas-portables.test.mjs:22-26`.
- [ ] Un hook falso que exporta las 4 funciones nuevas va por el camino nuevo (las llama con el snapshot) y uno que no
      las exporta va por el legacy.
- [ ] `snapshotPath()` devuelve `RECALL_EVAL_SNAPSHOT` cuando está definida.
- [ ] Sin snapshot, la CLI sale con código 2 y `missing snapshot:` en stderr; los tests que lo necesitan se saltan.
- [ ] Caso vacío que se olvida: un prompt que es una `<task-notification>` o de una sola palabra da `top: []` sin
      abrir la base.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 3 (restos de la edición), 4 (tests que no
      muerden) y 5 (reescrituras fuera de alcance).

**Must keep working**

- Ningún archivo versionado lleva un nombre de usuario de Windows: `tests/rutas-portables.test.mjs`.
- El hook no cambia y sigue dando lo mismo: `hooks/auto-recall.test.js` (todo verde salvo el CASE 6, rojo conocido
  hasta F3 por la decisión 11) y `hooks/unit.test.js`.
- Los tests de trigram del hook siguen verdes: `tests/engram-v3/f01-auto-recall-trigram.test.js`.
- Impacto externo: ninguno — `rg -n "recall-eval" C:/Users/TradeStars/.claude/hooks C:/Users/TradeStars/.claude/tests C:/Users/TradeStars/.claude/scripts C:/Users/TradeStars/.claude/commands C:/Users/TradeStars/AppData/Local/hermes/ragnar/lib`
  no encuentra nada hoy. `~/recall-eval/` queda intacto (solo se lee).

**Mapa de impacto**

- Búsqueda: `rg -n "module.exports" C:/Users/TradeStars/.claude/.worktrees/recall-ranking/hooks/auto-recall.js`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `hooks/auto-recall.js:391` | exportaciones que el evaluador consume | sin cambio: el evaluador solo las lee | `tests/recall-ranking/f01-eval-en-repo.test.js` |

- Búsqueda: `rg -n "PROJECT_SLUG" C:/Users/TradeStars/.claude/.worktrees/recall-ranking/tests/rutas-portables.test.mjs`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `tests/rutas-portables.test.mjs:26` | guardián de rutas con usuario | revisa los archivos nuevos al quedar en `git ls-files` | `tests/rutas-portables.test.mjs` |
| `tests/rutas-portables.test.mjs:31` | mismo guardián | sin cambio | `tests/rutas-portables.test.mjs` |

**Tests de aceptación** — `tests/recall-ranking/f01-eval-en-repo.test.js`

- `cargarCasos("tests/recall-eval/casos.json")` → 27 casos, 35 esperadas, ids únicos.
- Las 14 filas de la tabla de `cargarCasos`, cada una con su resultado (fixtures en `os.tmpdir()`, un valor distinto
  por campo).
- Cada caso del repo es igual al de `~/recall-eval/casos.json` salvo `fuente`, y ningún `fuente` contiene
  `Users-TradeStars` (se salta si falta `~/recall-eval/casos.json`).
- Con snapshot: `evaluar` de `git -C <raíz del repo> show 668d688:hooks/auto-recall.js` escrito en `os.tmpdir()`
  (nunca el `hooks/auto-recall.js` del worktree, que desde F3 es el hook nuevo) → `resumen` con `aciertos 7,
  alguna 10, encontradas 11, casos 27, esperadas 35`, y `aJson` igual a `tests/recall-eval/base-668d688.json`.
- Las 14 filas de la tabla de argumentos de la CLI, lanzando `evaluar.js` con `spawnSync` (código de salida y
  stderr; las filas que llegan a medir usan un `--casos` de 1 caso en `os.tmpdir()`).
- Los literales `PLACEHOLDERS`, `USER_PATH` y `PROJECT_SLUG` de `tests/rutas-portables.test.mjs:22-26`, copiados en el
  test, no encuentran nada en los 4 archivos nuevos (lo comprueba aunque no tengan `git add`).
- Con snapshot y con `~/recall-eval/base-2026-11-25.txt`: `formatear` coincide línea por línea salvo `hook:` y
  `tiempo_medio_ms`.
- Hook falso en `os.tmpdir()` con las 4 funciones nuevas que registran sus llamadas: `recall` las llama con la ruta
  del snapshot; sin ellas usa `docFreq` (mutación que tiene que fallar: invertir la condición de
  `usaRankingNuevo`).
- `RECALL_EVAL_SNAPSHOT=<tmp>/no-existe.db node tests/recall-eval/evaluar.js` → código 2 y `missing snapshot:`
  (esta prueba corre siempre, haya snapshot o no).
- `recall(hook, "<task-notification>x</task-notification>", snap)` y `recall(hook, "dale", snap)` → `top: []`.

**NO tocar**

- `hooks/auto-recall.js` y sus tests, `settings.json`, todo `~/recall-eval/` (solo lectura),
  `tests/recall-ranking/f01-eval-en-repo.test.js` (del juez), cualquier `engram.exe`.
- No agregar: casos nuevos (es F2), el test permanente con umbrales (es F4), dependencias npm.

**Modelo:** sonnet — 4 archivos que tienen que coincidir y reproducir una salida exacta; no cumple las tres
condiciones de haiku.

### Fase 2 — 15 casos nuevos etiquetados sin mirar el candidato, y la medida del hook actual sobre ellos

**Worktree:** `C:/Users/TradeStars/.claude/.worktrees/recall-ranking`
- **Grupo:** G2
- **Tipo:** test
- **Ejecutor:** ragnar
- **Archivos:**
  - `tests/recall-eval/casos-nuevos.json` (crear)
  - `tests/recall-eval/base-668d688-nuevos.json` (crear: salida de `--json` del evaluador sobre el hook actual)
  - `tests/recall-eval/README.md` (modificar: sección "Casos nuevos (held-out)")

**Depende de:** F1. Comprobar (lo hace el orquestador antes de despacharte, no tú: el paso 1 te prohíbe correr el
evaluador): `test -s tests/recall-eval/base-668d688.json` y
`git -C C:/Users/TradeStars/.claude/.worktrees/recall-ranking diff --quiet main -- hooks/auto-recall.js` sale 0 (el
hook sigue igual que en `main`).

**Contexto que necesitas**

El eval de `tests/recall-eval/` mide si el hook `hooks/auto-recall.js` pone en su top 5 las memorias correctas de
Engram para un prompt real. Se va a usar para decidir si un ranking nuevo entra o no. Ese ranking se ajustó mirando
los 27 casos de `tests/recall-eval/casos.json`, así que hacen falta **15 casos que nadie usó para ajustarlo**: este es
el set de control. Su valor depende de dos cosas: que las etiquetas sean correctas y que se hagan sin mirar ningún
ranking.

- Las transcripciones están en `path.join(os.homedir(), ".claude", "projects", "<carpeta>", "<uuid>.jsonl")`, una
  línea JSON por evento. `timestamp` va en ISO UTC (`"2026-11-25T10:53:49.853Z"`). Hay transcripciones de hasta
  578 MB: `fs.readFileSync(..., "utf8")` revienta con `ERR_STRING_TOO_LONG` (medido por el revisor del plan). Léelas
  **siempre** línea por línea con `readline` sobre `fs.createReadStream`.
- Un prompt del usuario es una línea con `type === "user"` e `isMeta` distinto de `true`. Su **texto** se extrae así
  (medido el 2026-11-25 sobre 554 transcripciones: la mayoría de los prompts reales vienen como arreglo de bloques, no
  como string; con solo strings quedan 6 candidatos):
  - si `message.content` es un string, es ese string;
  - si es un arreglo: si trae algún bloque `tool_result` o `image`, la línea se descarta; si no, el texto es la unión
    con `\n` de los `text` de sus bloques `type === "text"`, sin los bloques cuyo texto empieza con
    `<browser_instruction>` o `<ide_` (642 prompts traen un `<browser_instruction>` pegado; 2 un `<ide_opened_file>`);
  - el texto se descarta si, después de `trim()`, está vacío o empieza con `<command-`, `<local-command`,
    `<task-notification>`, `<browser_instruction>`, `<ide_opened_file>`, `This session is being continued`,
    `Caveat:` o `[Request interrupted`, o si es solo un bloque `<pasted_content ...>`.
  Con esa regla hay 3459 prompts únicos: 1530 antes del 2026-11-01, 595 desde el 2026-11-20 y 1105 de menos de 60
  caracteres. Las cuotas del paso 3 son factibles.
- Hay 40 carpetas de proyecto (por ejemplo `e--Proyectos-Red-Kainet`, `e--Proyectos-Atenea`,
  `c--Users-<usuario>-Documents-Proyectos-KAINET`, `C--Users-<usuario>`). La misma transcripción puede estar en dos
  carpetas (`c--Users-<usuario>-Documents-Proyectos-X` y `e--Proyectos-X`, de antes y después de mudar los proyectos
  de disco): para las cuotas, esas dos son **un** proyecto, y su nombre es lo que viene después de `Proyectos-`
  (`X`). Las carpetas sin `Proyectos-` son un proyecto cada una.
- El snapshot es `~/recall-eval/engram-snapshot-2026-11-25.db` (`snapshotPath()` de `tests/recall-eval/evaluar.js`):
  8915 observaciones vivas, id máximo 8915, `created_at` máximo `2026-11-25 16:47:04`, en UTC con el formato
  `AAAA-MM-DD HH:MM:SS`. Ábrelo solo así: `new (require("node:sqlite").DatabaseSync)(ruta, { readOnly: true })`.
  Columnas útiles de `observations`: `id`, `type`, `title`, `content`, `project`, `topic_key`, `created_at`,
  `deleted_at`.
- Formato de un caso (el de `tests/recall-eval/casos.json`, más `momento`, que en los nuevos es obligatorio):

  ```json
  {
   "id": "slug-corto-unico",
   "prompt": "texto exacto del prompt",
   "fuente": "projects/e--Proyectos-Atenea/ff0f4868-db0a-4c1f-b540-b25098f738d5.jsonl línea 16 (2026-11-24)",
   "momento": "2026-11-24T13:05:11.120Z",
   "esperadas": ["8603"],
   "aceptables": ["8712"],
   "por_que": { "8603": "por qué esta memoria responde el prompt, y la evidencia" },
   "nota": "opcional"
  }
  ```

  En `fuente`, la carpeta se escribe con `--Users-<usuario>` en lugar de `--Users-TradeStars`
  (`tests/rutas-portables.test.mjs` rechaza el nombre).

**Interfaces**

- `cargarCasos(archivo)` → `Caso[]` y `aJson(resultado)` de `tests/recall-eval/evaluar.js` (F1), sin cambios.
- `tests/recall-eval/base-668d688-nuevos.json` = stdout de
  `git show 668d688:hooks/auto-recall.js > <tmp>/hook-668d688.js` y después
  `node tests/recall-eval/evaluar.js <tmp>/hook-668d688.js --casos tests/recall-eval/casos-nuevos.json --json`, con la
  forma `{ "resumen": { "casos": 15, "esperadas": <n>, "aciertos": <n>, "alguna": <n>, "encontradas": <n> },
  "casos": { "<casoId>": { "<memId>": <puesto 0-5> } } }`.

**Qué hacer**

1. **Prohibido hasta terminar el paso 5:** ejecutar o leer `hooks/auto-recall.js`, ejecutar
   `tests/recall-eval/evaluar.js`, abrir cualquier cosa de `~/recall-eval/candidato-2026-11-25/` o de
   `~/recall-eval/base-*.txt`, y leer `tests/recall-eval/base-668d688.json`. Las etiquetas no pueden depender de qué
   encuentra ningún ranking.
2. Junta candidatos: prompts reales del usuario (filtro de **Contexto**) con `timestamp < "2026-11-25T16:47:04Z"`,
   de 15 a 600 caracteres, cuyo texto normalizado (minúsculas, espacios colapsados) no esté en
   `tests/recall-eval/casos.json` ni sea uno de los prompts de `hooks/auto-recall.test.js` (líneas `run("...")`).
3. Elige 15 que cumplan **todas** estas cuotas:
   - al menos 4 proyectos distintos, contados como dice **Contexto** (las dos carpetas de un mismo proyecto son uno);
   - como máximo 5 con fecha entre el 2026-11-20 y el 2026-11-25 (el set viejo ya tiene sesgo de recencia);
   - al menos 3 con fecha anterior al 2026-11-01;
   - al menos 3 de menos de 60 caracteres;
   - al menos 2 de seguimiento o con typo ("sigue con...", "y lo de...", una palabra mal escrita);
   - al menos 2 que nombren una sigla o un identificador (`EA`, `F12`, `B2`, un archivo, un id).
4. Etiqueta cada uno con 1 a 3 esperadas. La evidencia, en este orden:
   1. lo que pasó en la misma transcripción después del prompt, hasta el siguiente prompt del usuario: memorias que
      el asistente buscó y abrió (`mem_search`, `mem_get_observation`), o que citó por id o por título para responder;
   2. si no hay, una búsqueda tuya en el snapshot con SQL (`LIKE` o `MATCH` sobre `observations_fts`) del tema que
      el prompt pide, y en `por_que` explicas por qué esa memoria responde.

   Reglas de cada esperada:
   - existe en el snapshot y no está borrada (`deleted_at IS NULL`);
   - su `created_at` es **anterior** a `momento`: compara `created_at` con `momento` pasado a
     `AAAA-MM-DD HH:MM:SS` (cambia la `T` por espacio y corta en 19 caracteres);
   - su id **no** se toma del bloque "Relevant memory (auto-recalled from Engram…)" que el hook inyectó en esa
     transcripción, salvo que el asistente la haya abierto y usado después (si no, la etiqueta copia al hook viejo);
   - cada esperada lleva su entrada en `por_que`.
   Las memorias relacionadas pero secundarias van en `aceptables`. Un prompt para el que no encuentres evidencia
   clara se descarta y se reemplaza por otro: nunca se adivina.
5. Escribe `tests/recall-eval/casos-nuevos.json` (lista de 15, indentación 1, `\n` final) y valida con
   `node -e "console.log(require('./tests/recall-eval/evaluar.js').cargarCasos('tests/recall-eval/casos-nuevos.json').length)"`
   → `15`. Revisa también que ningún **prompt** traiga secretos: la regex
   `/password|passwd|secret|token|api[_-]?key|sk-[a-z0-9]/i` sobre el campo `prompt` de cada caso (no sobre
   `por_que` ni `nota`, donde "tokenize" es legítimo) no encuentra nada; si un prompt la dispara, descártalo.
6. Recién ahora genera `tests/recall-eval/base-668d688-nuevos.json` con el comando de **Interfaces**, medido sobre la
   copia del hook `668d688` (decisión 10). En tu reporte pega su `resumen`: si da 0 aciertos y 0 encontradas, dilo
   explícitamente, porque con esa base el gate de F4 pasaría con cualquier hook.
7. Agrega al README la sección "Casos nuevos (held-out)": de dónde salen, las cuotas, las reglas de etiqueta, y que
   ningún parámetro del hook se ajusta mirando estos casos.
8. Corre la **Verificación**.

Si en el paso 2 no aparecen candidatos suficientes para alguna cuota, no la rebajes: para y repórtalo con los
números.

**Verificación**

```bash
node --test tests/recall-ranking/f02-casos-nuevos.test.js
node --test tests/rutas-portables.test.mjs
```

**Criterio de aceptación**

- [ ] `cargarCasos` acepta `casos-nuevos.json` con exactamente 15 casos, todos con `momento` ISO válido.
- [ ] Ningún `id` coincide con los de `casos.json` y ningún prompt (normalizado) es uno de `casos.json` ni de
      `hooks/auto-recall.test.js`.
- [ ] Se cumplen las 6 cuotas del paso 3.
- [ ] Cada `fuente` apunta a una línea real: en esa línea de esa transcripción está ese prompt, con ese `timestamp`.
- [ ] Cada esperada existe en el snapshot, no está borrada, se creó antes de `momento` y tiene su `por_que`.
- [ ] `base-668d688-nuevos.json` tiene los 15 casos y su `resumen` coincide con lo que dicen sus casos.
- [ ] Sin rutas con usuario ni secretos en los archivos nuevos.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 4 (tests que no muerden) y 5 (reescrituras fuera
      de alcance).

**Must keep working**

- Los 27 casos viejos y su línea base no cambian: `tests/recall-ranking/f01-eval-en-repo.test.js`.
- Ningún archivo versionado lleva un nombre de usuario: `tests/rutas-portables.test.mjs`.
- El hook no cambia: `hooks/auto-recall.test.js` (todo verde salvo el CASE 6, rojo conocido hasta F3 por la
  decisión 11).
- Impacto externo: ninguno — `rg -n "casos-nuevos" C:/Users/TradeStars/.claude/hooks C:/Users/TradeStars/.claude/tests C:/Users/TradeStars/.claude/scripts C:/Users/TradeStars/AppData/Local/hermes/ragnar/lib`
  no encuentra nada hoy. Las transcripciones y el snapshot solo se leen.

**Mapa de impacto**

- Búsqueda: `rg -n "cargarCasos" C:/Users/TradeStars/.claude/.worktrees/recall-ranking/tests C:/Users/TradeStars/.claude/.worktrees/recall-ranking/hooks`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `tests/recall-eval/evaluar.js` (de F1) | carga y valida casos | sin cambio: valida el archivo nuevo | `tests/recall-ranking/f02-casos-nuevos.test.js` |
| `tests/recall-ranking/f01-eval-en-repo.test.js` (de F1) | tests de F1 | sin cambio | `tests/recall-ranking/f01-eval-en-repo.test.js` |
| `tests/recall-ranking/f02-casos-nuevos.test.js` (esta fase) | test de aceptación de F2 | lo escribe el juez | `tests/recall-ranking/f02-casos-nuevos.test.js` |

**Tests de aceptación** — `tests/recall-ranking/f02-casos-nuevos.test.js`

- `cargarCasos("tests/recall-eval/casos-nuevos.json")` → 15 casos; cada uno con `momento` que `Date.parse` acepta y
  `fuente` que matchea `^projects/[^/]+/[0-9a-f-]{36}\.jsonl línea \d+ \(\d{4}-\d{2}-\d{2}\)$`.
- Ids disjuntos con `casos.json`; prompts normalizados disjuntos con `casos.json` y con los `run("...")` de
  `hooks/auto-recall.test.js`.
- Cuotas: ≥ 4 proyectos distintos (las carpetas `c--Users-<usuario>-Documents-Proyectos-X` y `e--Proyectos-X` cuentan
  como uno); ≤ 5 con fecha ≥ 2026-11-20; ≥ 3 con fecha < 2026-11-01; ≥ 3 prompts de < 60 caracteres. (Las de
  seguimiento/typo y siglas las juzga el revisor: no son binarias.)
- Si existe la transcripción (la carpeta con `<usuario>` reemplazado por `path.basename(os.homedir())`), leída con
  `readline` en streaming (hay archivos de 578 MB): la línea N es un evento `user` cuyo texto, extraído con la regla
  de **Contexto**, es igual al `prompt`, y cuyo `timestamp` es igual a `momento`. Si no existe, ese chequeo se salta.
- Con snapshot: cada esperada existe, `deleted_at IS NULL`, `created_at < momento` normalizado, y tiene `por_que`.
- `base-668d688-nuevos.json`: 15 claves en `casos`, y `aciertos`, `alguna`, `encontradas` recalculados desde
  `casos` coinciden con su `resumen`.
- Los literales de `tests/rutas-portables.test.mjs:22-26`, copiados en el test, no encuentran nada en
  `casos-nuevos.json` ni en el README; la regex de secretos del paso 5 no encuentra nada en los `prompt`.
- Mutaciones que el test tiene que rechazar, cada una sobre una copia de `casos-nuevos.json` en `os.tmpdir()` con un
  solo campo cambiado:

  | Mutación | Qué chequeo la caza |
  |---|---|
  | una esperada con id `99999` | existe en el snapshot |
  | una esperada borrada (`deleted_at` no nulo; búscala en el snapshot) | no borrada |
  | una esperada creada después de `momento` | `created_at < momento` |
  | una esperada `"abc"` | id numérico |
  | `momento` = `"ayer"` | `Date.parse` |
  | `momento` corrido 1 s | igual al `timestamp` de la línea |
  | `fuente` con una línea mayor que el largo del archivo | la línea existe |
  | `fuente` apuntando a una línea `assistant` | la línea es un `user` |
  | `fuente` con un uuid que no existe | se salta solo si la carpeta entera falta; con la carpeta presente, falla |
  | `prompt` con un espacio doble agregado | texto igual |
  | un `id` repetido de `casos.json` | ids disjuntos |
  | un prompt de `casos.json` con mayúsculas cambiadas | prompts normalizados disjuntos |
  | 4 casos movidos a una sola carpeta (dejando 3 proyectos) | cuota de proyectos |

**NO tocar**

- `hooks/auto-recall.js` y sus tests, `tests/recall-eval/casos.json`, `tests/recall-eval/base-668d688.json`,
  `tests/recall-eval/evaluar.js`, todo `~/recall-eval/` (y nunca abrir `~/recall-eval/candidato-2026-11-25/`),
  `~/.config/opencode/projects` (solo lectura), `tests/recall-ranking/f02-casos-nuevos.test.js` (del juez).
- No agregar: más de 15 casos, casos sintéticos, cambios al evaluador.

**Modelo:** sonnet — etiquetar exige juicio sobre qué memoria responde cada prompt; no cumple las condiciones de
haiku.

### Fase 3 — El hook rankea con `scoreTerms` + RRF, con interruptor de vuelta atrás

**Worktree:** `C:/Users/TradeStars/.claude/.worktrees/recall-ranking`
- **Grupo:** G3
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `hooks/auto-recall.js` (modificar)
  - `hooks/auto-recall-ranking.test.js` (crear)
  - `hooks/auto-recall.test.js` (modificar: solo el CASE 6, decisión 11)

**Depende de:** F2 aprobada por su revisor. Comprobar: `test -s tests/recall-eval/base-668d688-nuevos.json` y
`rg -n "termIndex" hooks/auto-recall.js` no encuentra nada.

**Contexto que necesitas**

`hooks/auto-recall.js` es el hook `UserPromptSubmit` (`settings.json:169`, timeout 15 s) que en cada prompt inyecta 5
memorias de Engram leyendo `~/.engram/engram.db` en solo lectura. Piezas que esta fase usa sin cambiarlas:

- L74-117 `tokenize(prompt)` → `[{ term, score }]` ordenados por score.
- L132-141 `openEngramDb(file)` → `DatabaseSync` de solo lectura, o `null` si el archivo no existe.
- L146-149 `isTrigram(db)` → `true` si `observations_fts` usa `tokenize='trigram ...'` (Engram 3.x).
- L165-168 `wordRegex(w)` → regex de palabra completa, sin distinguir mayúsculas.
- L172-192 `docFreq(terms, file)` → `Map<term, number|null>`; con trigram, un término de menos de 3 caracteres da
  `null`.
- L194-235 `buildQueries(tokens, df)`: si `df === undefined` llama a `docFreq` sobre su top 8; si `df` es `null` no
  poda nada; poda los términos con `df.get(term) === 0`.
- L265-344 `localSearch(queries, file)` → un array de filas por query (5 como máximo), o `null`.
- L391 `module.exports = { tokenize, buildQueries, localSearch, parse, docFreq, isTrigram, splitTerms, searchArgs };`
- L414-441, el centro de `main()` hoy (literal):

  ```js
      const tokens = tokenize(d.prompt);
      if (tokens.length < 2) return done("");          // "dale", "ok", "si" — nothing to recall

      const queries = buildQueries(tokens);
      if (!queries.length) return done("");

      const hits = new Map();                          // id -> row + how many queries found it
      const results = localSearch(queries) || await Promise.all(queries.map(search));
      for (const rows of results) {
        rows.forEach((r, pos) => {
          const prev = hits.get(r.id);
          if (prev) { prev.n++; prev.best = Math.min(prev.best, pos); }
          else hits.set(r.id, Object.assign({ n: 1, best: pos }, r));
        });
      }
      if (!hits.size) return done("");

      const sid = String(d.session_id || "nosession").replace(/[^\w.-]/g, "");
      const file = path.join(DIR, sid + ".recall");
      const st = loadState(file);
      st.n += 1;

      const fresh = [...hits.values()]
        .filter(r => !(r.id in st.seen) || st.n - st.seen[r.id] >= WINDOW)
        // Sin `best`, el empate lo resolvia la fecha y la memoria nueva desplazaba al mejor
        // resultado de cada query: el corpus crecio y el caso de hooks/gates dejo de pasar.
        .sort((a, b) => b.n - a.n || a.best - b.best || String(b.date).localeCompare(String(a.date)))
        .slice(0, MAX_RESULTS);
  ```

El código nuevo es el del candidato `~/recall-eval/candidato-2026-11-25/auto-recall.js` (diff en
`~/recall-eval/candidato-2026-11-25/auto-recall.diff`), pegado acá completo. Se agrega tal cual, con sus comentarios.

Después de `docFreq` (antes de `buildQueries`):

```js
// termIndex — lo mismo que docFreq, pero guarda tambien QUE observaciones tiene cada
// termino. buildQueries necesita el df (poda los que no existen) y scoreTerms necesita las
// filas de cada termino: sacarlas juntas recorre el indice una vez, no dos (el recorrido
// del indice trigram es lo que cuesta, no el conteo). Devuelve { df, ids, total } o null si
// no hay base. `ids` solo se llena con trigram; sin el, scoreTerms no opina.
function termIndex(terms, file = ENGRAM_DB) {
  let db = null;
  try {
    db = openEngramDb(file);
    if (!db) return null;
    const trigram = isTrigram(db);
    const st = db.prepare("SELECT rowid id FROM observations_fts WHERE observations_fts MATCH ?");
    const df = new Map(), ids = new Map();
    for (const term of terms) {
      const clean = String(term).replace(/"/g, "");
      if (trigram && [...clean].length < 3) { df.set(term, null); continue; }
      try {
        const rows = st.all('"' + clean + '"');
        df.set(term, rows.length);
        if (trigram) ids.set(term, rows.map(r => r.id));
      } catch { df.set(term, null); }
    }
    // observations es AUTOINCREMENT: sqlite_sequence da el mayor id sin recorrer la tabla.
    let total = 0;
    try { const seq = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'observations'").get(); total = (seq && seq.seq) || 0; } catch {}
    return { df, ids, total: total || 1, trigram };
  } catch { return null; }
  finally { try { db && db.close(); } catch {} }
}
```

Después de `localSearch` (antes de `searchArgs`):

```js
// scoreTerms — segunda opinion sobre el MISMO prompt, sin AND. Las queries de pares de
// arriba exigen que dos terminos esten en la misma observacion y se quedan con 5 filas
// por query: con pares genericos (miles de filas) el top 5 de bm25 es azar, y un solo
// termino de mas (o un typo) deja la query en 0 filas. Aca cada termino aporta su
// peso idf a TODAS las observaciones donde aparece (OR), asi gana la que reune mas
// terminos distintivos aunque ninguna query de pares la haya traido.
//   - idf = log(1 + (N - df + .5) / (df + .5)): un termino que esta en media base
//     (`plan`, `sigue`) pesa casi nada y uno raro (`riesgo_sin_datos`) pesa mucho.
//     Sale solo del df que ya se calculo: no hay lista de palabras ni umbral por caso.
//   - Un termino en el TITULO vale TITLE_BOOST veces mas: el titulo es lo que el
//     autor eligio para resumir la observacion.
//   - Las siglas de 1-2 letras (`ea`, `f6`, `b2`) no indexan con trigram: no generan
//     candidatas (devolverian media base), solo suman SHORT_WEIGHT a las que otros
//     terminos ya trajeron y que las contienen como palabra completa.
// Vota el mismo top-8 de tokenize que usa buildQueries. Devuelve filas en el formato de
// localSearch, mejor primero. [] si no puede opinar (base sin trigram, sin terminos con
// indice, error): el hook sigue solo con las queries.
const SCORE_TERMS = 8;        // terminos del prompt que votan (los mejores por tokenize)
const voterTerms = tokens => tokens.slice(0, SCORE_TERMS).map(t => t.term);
const SCORE_POOL = 300;       // candidatas que se re-puntuan con titulo y siglas
const SCORE_DEPTH = 30;       // filas que se devuelven
const TITLE_BOOST = 2;
const VOTE_MAX_SHARE = 0.25;  // un termino en mas de esta fraccion de la base no discrimina: no vota
const SHORT_WEIGHT = 2;
// Sin tilde ni mayusculas, como indexa FTS (`remove_diacritics 1`): `sueño` y `Sueno` son el mismo termino.
const plainText = s => String(s || "").toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "");

function scoreTerms(tokens, index, file = ENGRAM_DB) {
  if (!index || !index.trigram) return [];
  let db = null;
  try {
    const { df, ids, total } = index;
    const idf = n => Math.log(1 + (total - n + 0.5) / (n + 0.5));
    const voters = tokens.slice(0, SCORE_TERMS).filter(t => df.get(t.term) !== 0);
    const short = voters.filter(t => df.get(t.term) == null && [...t.term].length < 3);
    const votes = voters.filter(t => df.get(t.term) > 0 && df.get(t.term) <= VOTE_MAX_SHARE * total);
    if (!votes.length) return [];

    const score = new Map();
    const weight = new Map();
    for (const t of votes) {
      const w = idf(df.get(t.term));
      weight.set(t.term, w);
      for (const id of ids.get(t.term)) score.set(id, (score.get(id) || 0) + w);
    }

    db = openEngramDb(file);
    if (!db) return [];
    const pool = [...score.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]).slice(0, SCORE_POOL);
    // Primero solo el titulo (barato); el contenido solo se baja si hay siglas que buscar
    // y, para el resto, unicamente de las filas que quedan arriba.
    const regs = short.map(t => wordRegex(t.term));
    const cols = regs.length ? "o.id, o.title, o.content" : "o.id, o.title";
    const base = new Map(pool);
    const ranked = db.prepare(`SELECT ${cols} FROM observations o
      WHERE o.deleted_at IS NULL AND o.id IN (${pool.map(([id]) => Number(id)).join(",")})`).all().map(o => {
      const title = plainText(o.title);
      let s = base.get(o.id);
      for (const t of votes) if (title.includes(plainText(t.term))) s += TITLE_BOOST * weight.get(t.term);
      if (regs.length) {
        const text = String(o.title ?? "") + "\n" + String(o.content ?? "");
        for (const re of regs) if (re.test(text)) s += SHORT_WEIGHT;
      }
      return [o.id, s];
    }).sort((a, b) => b[1] - a[1] || b[0] - a[0]).slice(0, SCORE_DEPTH);

    const top = new Map(db.prepare(`SELECT o.id, o.type, o.title, o.content, o.project, o.created_at FROM observations o
      WHERE o.id IN (${ranked.map(([id]) => Number(id)).join(",")})`).all().map(o => [o.id, o]));
    return ranked.map(([id]) => top.get(id)).filter(Boolean).map(o => ({
      id: String(o.id),
      type: o.type || "",
      title: o.title || "",
      body: String(o.content || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean),
      date: String(o.created_at || "").slice(0, 10),
      project: o.project || "",
    }));
  } catch { return []; }
  finally { try { db && db.close(); } catch {} }
}

// fuse — junta las listas de las queries (cada una, 5 filas) y la de scoreTerms en UNA
// lista con reciprocal rank fusion: cada fila suma peso / (RRF_K + puesto + 1) por cada
// lista que la trae. Con RRF_K chico el primer puesto de cada lista pesa mucho, asi que
// lo que una query de pares puso primero no se pierde (el AND es una señal fuerte cuando
// acierta) y lo que scoreTerms puso arriba entra aunque ninguna query lo haya traido.
//   - Una fila que una query trajo y que lleva los terminos de ESA query en el titulo
//     pesa hasta (1 + QUERY_TITLE) veces: por el mismo motivo que TITLE_BOOST.
//   - scoreTerms pesa un poco mas que una query suelta (SCORE_WEIGHT): es la unica lista
//     que mira todos los terminos a la vez, mientras que cada query ve dos.
// Sin lista de scoreTerms (CLI, base vieja) conserva el orden de siempre: n, best, fecha.
// Devuelve TODAS las filas ordenadas; quien llama corta y descarta las ya inyectadas.
const RRF_K = 1.5;
const QUERY_WEIGHT = 1;
const QUERY_TITLE = 1;
const SCORE_WEIGHT = 1.5;

function fuse(queries, results, scored) {
  const hits = new Map();                          // id -> row + n (listas que la trajeron) + best + score
  const add = (rows, weight, titleShare) => rows.forEach((r, pos) => {
    const prev = hits.get(r.id);
    const gain = weight * (1 + QUERY_TITLE * titleShare(r)) / (RRF_K + pos + 1);
    if (prev) { prev.n++; prev.best = Math.min(prev.best, pos); prev.score += gain; }
    else hits.set(r.id, Object.assign({ n: 1, best: pos, score: gain }, r));
  });
  results.forEach((rows, i) => {
    const words = String(queries[i] || "").split(/\s+/).filter(Boolean).map(plainText);
    add(rows, QUERY_WEIGHT, r => {
      if (!words.length) return 0;
      const title = plainText(r.title);
      return words.filter(w => title.includes(w)).length / words.length;
    });
  });
  const useScore = scored && scored.length > 0;
  if (useScore) add(scored, SCORE_WEIGHT, () => 0);
  const byDate = (a, b) => String(b.date).localeCompare(String(a.date));
  return [...hits.values()].sort(useScore
    ? (a, b) => b.score - a.score || b.n - a.n || a.best - b.best || byDate(a, b)
    : (a, b) => b.n - a.n || a.best - b.best || byDate(a, b));
}
```

**Interfaces**

```js
// hooks/auto-recall.js
module.exports = { tokenize, buildQueries, localSearch, scoreTerms, fuse, voterTerms, parse, docFreq, termIndex,
  isTrigram, splitTerms, searchArgs };
function termIndex(terms, file = ENGRAM_DB)
// → { df: Map<term, number|null>, ids: Map<term, number[]>, total: number (>= 1), trigram: boolean } | null
//   null si no hay base o falla la apertura; sin trigram `ids` queda vacío
const voterTerms = tokens => tokens.slice(0, 8).map(t => t.term)   // → string[]
function scoreTerms(tokens, index, file = ENGRAM_DB)
// → Row[] (máx 30, mejor primero) | []   ([] si index es null, sin trigram, sin votantes o ante cualquier error)
function fuse(queries, results, scored)
// queries: string[]; results: Row[][] (uno por query); scored: Row[] | [] | undefined
// → (Row & { n: number, best: number, score: number })[]  ordenadas, TODAS (quien llama corta)
// Row = { id: string, type, title, body: string[], date: "AAAA-MM-DD", project }
// Entorno: AUTO_RECALL_LEGACY === "1" → main() usa el camino de hoy (ver Qué hacer, paso 4)
```

Ejemplos de `fuse` (con `RRF_K = 1.5`; ganancia = peso × (1 + proporción de palabras de la query en el título) ÷
(1.5 + puesto + 1)):

| Entrada | Salida (orden, puntaje) |
|---|---|
| `fuse(["alpha beta"], [[A "alpha beta", B "x"]], [B, C])` | B 0.886 (0.286 + 0.6), A 0.8, C 0.429 |
| `fuse(["alpha beta"], [[A "alpha beta", B "x"]], [])` | A, B (orden viejo: n, best, fecha) |
| `fuse(["alpha beta"], [[A "alpha beta", B "x"]], undefined)` | A, B (orden viejo) |
| `fuse(["q1", "q2"], [[A, B], [B]], [])` | B (n=2), A (n=1) |
| `fuse([], [], [C, D])` | C 0.6, D 0.429 |
| `fuse(["a"], [[]], [])` | `[]` |
| dos filas con el mismo puntaje y mismo n y best | la de `date` más nueva primero |

**Qué hacer**

1. Escribe primero `hooks/auto-recall-ranking.test.js` (`node:test`) con las bases de prueba en `os.tmpdir()`: una
   `trigram remove_diacritics 1` y otra `unicode61`, con las 6 columnas reales del FTS
   (`fts5(title, content, tool_name, type, project, topic_key, content='observations', content_rowid='id', tokenize='trigram remove_diacritics 1')`)
   y `observations` con todas las columnas que leen `localSearch` y `scoreTerms`:
   `id INTEGER PRIMARY KEY AUTOINCREMENT, type, title, content, tool_name, project, topic_key, created_at, updated_at, deleted_at`
   (AUTOINCREMENT para que exista `sqlite_sequence`; sin `updated_at` o `deleted_at`, `localSearch` devuelve `null` y
   el hook cae al binario `engram`). Cubre la tabla de ejemplos de `fuse` y la de entradas hostiles del paso 3.
   Tienen que fallar (no existen las funciones).
2. Agrega `termIndex`, el bloque de `scoreTerms` (constantes incluidas) y el de `fuse` donde dice **Contexto**, y
   cambia `module.exports` por el de **Interfaces**.
3. Entradas hostiles que tus tests cubren:

   | Entrada | Resultado |
   |---|---|
   | `termIndex(["ea", "sync"], trigram)` | `df: ea → null, sync → n`; `ids` sin `ea` |
   | `termIndex(['"sync"'], trigram)` | las comillas se quitan; mismo df que `sync` |
   | `termIndex(["c++"], trigram)` | no lanza; df numérico |
   | `termIndex(["sync"], unicode61)` | `trigram: false`, `ids` vacío, df numérico |
   | `termIndex(["x"], "<tmp>/no-existe.db")` | `null` |
   | `termIndex([], trigram)` | `{ df: Map(0), ids: Map(0), total, trigram: true }` |
   | base sin `sqlite_sequence` (tabla sin AUTOINCREMENT) | `total: 1`, no lanza |
   | `scoreTerms(tokens, null)` | `[]` |
   | `scoreTerms(tokens, índice unicode61)` | `[]` |
   | término presente en más del 25% de `total` (= `sqlite_sequence.seq`, el mayor id, no el conteo de filas), y que solo está en las filas que deben quedar abajo | no suma puntaje (no vota): esas filas no suben |
   | solo siglas cortas, ningún término que vote | `[]` |
   | sigla corta + término raro | la fila con la sigla como palabra completa queda arriba de la que la tiene como subcadena (`ea` en `idea`) |
   | término en el título de una fila y en el cuerpo de otra | la del título queda primero |
   | `sueño` en el prompt, `Sueno` en el título | cuenta como título (sin tildes ni mayúsculas) |

   En las filas de orden, la fila que tiene que ganar lleva el id **menor**: `scoreTerms` desempata por id mayor
   (`b[0] - a[0]`), así que con el id mayor una mutación como `TITLE_BOOST = 0` pasaría igual por el desempate
   (medido por el revisor del plan).

4. En `main()`, reemplaza el centro pegado en **Contexto** por:

   ```js
       const tokens = tokenize(d.prompt);
       if (tokens.length < 2) return done("");          // "dale", "ok", "si" — nothing to recall

       // AUTO_RECALL_LEGACY=1 vuelve al ranking de antes sin revertir el commit: mismas queries, sin
       // scoreTerms, y fuse() con la lista vacia ordena como siempre (n, best, fecha).
       const legacy = process.env.AUTO_RECALL_LEGACY === "1";
       // df de los terminos que votan: lo comparten buildQueries (poda los que no existen) y scoreTerms (idf).
       const index = legacy ? null : termIndex(voterTerms(tokens));
       const queries = legacy ? buildQueries(tokens) : buildQueries(tokens, index ? index.df : null);
       if (!queries.length) return done("");

       const results = localSearch(queries) || await Promise.all(queries.map(search));
       const ranked = fuse(queries, results, legacy ? [] : scoreTerms(tokens, index));
       if (!ranked.length) return done("");

       const sid = String(d.session_id || "nosession").replace(/[^\w.-]/g, "");
       const file = path.join(DIR, sid + ".recall");
       const st = loadState(file);
       st.n += 1;

       // El orden lo pone fuse(); aca solo se descartan las ya inyectadas en esta sesion.
       const fresh = ranked
         .filter(r => !(r.id in st.seen) || st.n - st.seen[r.id] >= WINDOW)
         .slice(0, MAX_RESULTS);
   ```

   Lo demás de `main()` (dedupe, poda de `st.seen`, `render`, `done`) no cambia.
5. Agrega a `hooks/auto-recall-ranking.test.js` dos pruebas del interruptor, lanzando el hook con `spawnSync` y una
   casa falsa (`HOME` y `USERPROFILE` apuntando a un dir temporal con `.engram/engram.db` = tu base trigram de
   prueba, `env.ENGRAM_BIN = process.execPath` y `cwd` = ese dir temporal, para que nunca se lance el `engram` real):
   con `AUTO_RECALL_LEGACY=1` el orden de los ids inyectados es el del orden viejo; sin la variable, el de `fuse` con
   `scoreTerms`. Arma la base para que los dos órdenes sean distintos.
6. Fin de línea (decisión 9): no conviertas el archivo ni lo copies del candidato (está en LF); pega los bloques.
   Comprueba que `git ls-files --eol hooks/auto-recall.js` sigue dando `w/crlf` y que
   `git diff --numstat main -- hooks/auto-recall.js` da unas 150 agregadas y menos de 30 borradas (el diff del
   candidato da 150 y 15). Si `--eol` da `w/lf`, cambiaste los fines de línea: deshazlo.
7. CASE 6 (decisión 11). Hoy, en `hooks/auto-recall.test.js:78-81` (literal):

   ```js
   console.log("\n=== CASE 6: a specific EA prompt reaches the EA cluster ===");
   const c6 = run("EA sync contenedor transporte archivo", "t-1342");
   check("surfaces an EA cluster id", idsOf(c6.ctx).some(id => EA_CLUSTER.includes(id)),
     `got ids ${idsOf(c6.ctx).join(",")} — none in the EA cluster`);
   ```

   Reemplaza esas 4 líneas por estas, y nada más del archivo (`EA_CLUSTER` lo sigue usando el CASE 1):

   ```js
   console.log("\n=== CASE 6: a specific EA prompt still recalls something ===");
   // Which ids come back is measured by the eval case test-ea-transporte-archivo (tests/recall-eval/casos.json)
   // on the frozen snapshot. Against the live ~/.engram/engram.db the EA cluster kept losing its place to newer
   // EA-sync memories as the store grew, so an id check here measured the data, not the ranking.
   const c6 = run("EA sync contenedor transporte archivo", "t-1342");
   check("returns context for a specific EA prompt", idsOf(c6.ctx).length > 0, "hook returned nothing");
   ```

   Edítalo con un reemplazo de texto exacto (no reescribas el archivo): `git ls-files --eol hooks/auto-recall.test.js`
   tiene que seguir dando lo mismo que en `main`.
8. Corre la **Verificación**.

**Verificación**

```bash
node --test hooks/auto-recall-ranking.test.js
node --test tests/recall-ranking/f03-ranking-hook.test.js
node hooks/unit.test.js
node hooks/auto-recall.test.js
node --test tests/engram-v3/f01-auto-recall-trigram.test.js
node --test tests/engram-v3/f01-arreglo-cortos.test.js
```

**Criterio de aceptación**

- [ ] `termIndex`, `voterTerms`, `scoreTerms` y `fuse` se exportan con las firmas de **Interfaces**.
- [ ] Cada fila de la tabla de ejemplos de `fuse` da su orden y su puntaje (tolerancia 0.001).
- [ ] Cada fila de la tabla de entradas hostiles da su resultado, y ninguna lanza.
- [ ] Con `AUTO_RECALL_LEGACY=1` el hook inyecta en el orden viejo; sin ella, en el orden nuevo.
- [ ] `node hooks/auto-recall.test.js` termina con `0 failed`: el CASE 6 reescrito (decisión 11) pasa y las demás
      aserciones son las de `main`, sin cambios.
- [ ] `hooks/unit.test.js` y los dos tests de `tests/engram-v3/f01-*` siguen verdes: `tokenize`, `buildQueries` y
      `localSearch` no cambiaron.
- [ ] La base que no existe, la base `unicode61` y la base sin `sqlite_sequence` no rompen el hook: devuelve su
      contexto o nada, siempre con código 0.
- [ ] `git diff --numstat main -- hooks/auto-recall.js` da menos de 30 líneas borradas y
      `git ls-files --eol hooks/auto-recall.js` da `w/crlf`.
- [ ] Ningún test lanza el binario `engram`: todo `spawnSync` del hook lleva `ENGRAM_BIN = process.execPath`.
- [ ] El CASE 9 de `hooks/auto-recall.test.js` (respuesta en menos de 3 s) sigue pasando.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 3 (restos de la edición), 4 (tests que no
      muerden) y 5 (reescrituras fuera de alcance).

**Must keep working**

- `tokenize` y `buildQueries` no cambian (D1-D4): `hooks/unit.test.js`.
- `localSearch` con trigram y sin trigram devuelve lo mismo que antes: `tests/engram-v3/f01-auto-recall-trigram.test.js`
  y `tests/engram-v3/f01-arreglo-cortos.test.js`.
- El hook real no repite ids en la misma sesión, calla con `dale` y con una `<task-notification>`, no rompe con
  basura en stdin y responde en menos de 3 s: `hooks/auto-recall.test.js` (CASE 3, 4, 5, 7, 9).
- La salida sigue siendo `{ suppressOutput, hookSpecificOutput }` con el mismo `render`: `hooks/auto-recall.test.js`.
- El evaluador de F1 pasa al camino nuevo solo, porque el hook ahora exporta las 4 funciones:
  `tests/recall-ranking/f01-eval-en-repo.test.js` (su chequeo de la línea base usa `base-668d688.json`, que no se
  regenera).
- Impacto externo: la otra PC recibe el hook por `git pull` y lo corre contra su propia base (otros ids, mismo
  esquema trigram): nada del cambio depende de ids. El plan de Hermes `plan-tablero-tareas.md:468,508` solo mira
  que el hook deje su marcador en `~/.config/opencode/plugins/harness/state/`, y el archivo `<session>.recall` no cambia de formato.
  Búsqueda: `rg -n "auto-recall" C:/Users/TradeStars/AppData/Local/hermes/ragnar/lib C:/Users/TradeStars/.claude/settings.json`.

**Mapa de impacto**

- Búsqueda: `rg -n "auto-recall.js" C:/Users/TradeStars/.claude/.worktrees/recall-ranking/settings.json C:/Users/TradeStars/.claude/.worktrees/recall-ranking/hooks C:/Users/TradeStars/.claude/.worktrees/recall-ranking/tests C:/Users/TradeStars/.claude/.worktrees/recall-ranking/scripts C:/Users/TradeStars/AppData/Local/hermes/ragnar/lib`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `settings.json:169` | registro del hook UserPromptSubmit | sin cambio: misma ruta y timeout | `hooks/auto-recall.test.js` |
| `hooks/auto-recall.test.js:7` | test e2e del hook contra la base real | CASE 6 reescrito (decisión 11); el resto igual | `hooks/auto-recall.test.js` |
| `hooks/unit.test.js:6` | tests de `tokenize` y `buildQueries` | sin cambio | `hooks/unit.test.js` |
| `tests/engram-v3/f01-arreglo-cortos.test.js:10` | tests de los términos cortos con trigram | sin cambio | `tests/engram-v3/f01-arreglo-cortos.test.js` |
| `tests/engram-v3/f01-auto-recall-trigram.test.js:8` | tests de `localSearch` y `docFreq` con trigram | sin cambio | `tests/engram-v3/f01-auto-recall-trigram.test.js` |
| `hooks/routing-map.js:87` | texto del patrón de trabajo que nombra el hook | sin cambio: solo lo nombra | ninguno — solo texto |
| `tests/recall-ranking/f01-eval-en-repo.test.js` (de F1) | tests de F1 sobre el evaluador | sin cambio | `tests/recall-ranking/f01-eval-en-repo.test.js` |
| `tests/recall-ranking/f03-ranking-hook.test.js` (esta fase) | test de aceptación de F3 | lo escribe el juez | `tests/recall-ranking/f03-ranking-hook.test.js` |
| `tests/recall-ranking/f04-eval-permanente.test.js` (de F4) | test de aceptación de F4 | sin cambio: copia el hook `668d688` por `git show` | `tests/recall-ranking/f04-eval-permanente.test.js` |
| `tests/recall-eval/README.md` (de F1) | documentación del eval | sin cambio: solo lo nombra | ninguno — solo texto |

- Búsqueda: `rg -n "termIndex|scoreTerms|voterTerms|AUTO_RECALL_LEGACY" C:/Users/TradeStars/.claude/.worktrees/recall-ranking/hooks C:/Users/TradeStars/.claude/.worktrees/recall-ranking/tests C:/Users/TradeStars/.claude/.worktrees/recall-ranking/scripts C:/Users/TradeStars/AppData/Local/hermes/ragnar/lib`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `tests/recall-eval/evaluar.js` (de F1) | `usaRankingNuevo` y el camino nuevo | empieza a usar las funciones que esta fase exporta | `tests/recall-ranking/f01-eval-en-repo.test.js` |
| `tests/recall-ranking/f03-ranking-hook.test.js` (esta fase) | test de aceptación de F3 | lo escribe el juez | `tests/recall-ranking/f03-ranking-hook.test.js` |
| `tests/recall-ranking/f01-eval-en-repo.test.js` (de F1) | tests de F1 sobre el evaluador | sin cambio | `tests/recall-ranking/f01-eval-en-repo.test.js` |
| `tests/recall-eval/README.md` (de F1) | documentación del eval | sin cambio: solo lo nombra | ninguno — solo texto |

**Tests de aceptación** — `tests/recall-ranking/f03-ranking-hook.test.js`

- Las 7 filas de la tabla de ejemplos de `fuse`, con orden y puntaje.
- Las 14 filas de la tabla de entradas hostiles (bases en `os.tmpdir()`, cada fila con títulos y cuerpos distintos
  para que un campo cambiado no pase).
- Hook lanzado con `spawnSync` y casa falsa: con `AUTO_RECALL_LEGACY=1` los ids inyectados salen en el orden viejo;
  sin la variable, en el de `fuse` + `scoreTerms`; los dos órdenes difieren. (Mutación que tiene que fallar: leer la
  variable como `!== "1"`.)
- Casa falsa sin `.engram/engram.db`, con `ENGRAM_BIN = process.execPath`: el hook sale con código 0 y stdout JSON
  válido (cae a `search()`, que con ese binario da `[]`).
- `git diff --numstat main -- hooks/auto-recall.js` en el worktree: menos de 30 líneas borradas; y
  `git ls-files --eol hooks/auto-recall.js` contiene `w/crlf`.
- En las filas de orden de la tabla hostil, la fila ganadora tiene el id menor (si no, `TITLE_BOOST = 0` sobrevive
  por el desempate por id).
- Mutaciones que tienen que hacer fallar algún test: `VOTE_MAX_SHARE = 1`; `TITLE_BOOST = 0`; quitar `+ 1` del
  divisor de RRF.
- `hooks/auto-recall.test.js` (decisión 11): contiene `returns context for a specific EA prompt` y
  `test-ea-transporte-archivo`, ya no contiene `surfaces an EA cluster id`; `git diff main -- hooks/auto-recall.test.js`
  no toca ninguna línea fuera del bloque del CASE 6 (las líneas `-` son solo las 4 del CASE 6 viejo); y
  `git ls-files --eol hooks/auto-recall.test.js` contiene `w/crlf`.

**NO tocar**

- `tokenize`, `buildQueries`, `localSearch`, `docFreq`, `render`, `parse`, `search`, `loadState`, el dedupe por
  sesión, las aserciones de `hooks/auto-recall.test.js` fuera del CASE 6, `settings.json`, todo `tests/recall-eval/` (los casos y las líneas base son el gate), todo
  `~/recall-eval/`, `tests/recall-ranking/f03-ranking-hook.test.js` (del juez).
- No agregar: parámetros nuevos, cambios a los valores de las constantes del candidato, dependencias.

**Modelo:** sonnet — hook vivo, base SQLite y un interruptor que tienen que coincidir con 5 archivos de tests; no
cumple las condiciones de haiku.

### Fase 4 — El eval queda como test permanente y hace de gate con los casos nuevos

**Worktree:** `C:/Users/TradeStars/.claude/.worktrees/recall-ranking`
- **Grupo:** G4
- **Tipo:** test
- **Ejecutor:** ragnar
- **Archivos:**
  - `tests/recall-eval/eval.test.js` (crear)
  - `tests/recall-eval/README.md` (modificar: sección "Test permanente y gate")

**Depende de:** F3. Comprobar: `rg -n "function fuse" hooks/auto-recall.js` encuentra una línea y
`test -s tests/recall-eval/base-668d688-nuevos.json`.

**Contexto que necesitas**

`tests/recall-eval/evaluar.js` (F1) mide el hook contra un snapshot congelado de Engram y devuelve, por caso, el
puesto (1 a 5, o 0 si quedó afuera) de cada memoria esperada. Hay dos sets de casos:

- `tests/recall-eval/casos.json`: 27 casos, 35 esperadas. Con ellos se ajustó el ranking nuevo. Su medida con el hook
  viejo (commit `668d688`) está en `tests/recall-eval/base-668d688.json`: aciertos 7, alguna 10, encontradas 11. La
  medida del ranking nuevo sobre ellos, reproducida el 2026-11-25: aciertos 11, alguna 16, encontradas 17, y
  ninguna esperada del top 5 viejo se pierde.
- `tests/recall-eval/casos-nuevos.json`: 15 casos que nadie usó para ajustar el ranking (held-out). Su medida con el
  hook viejo está en `tests/recall-eval/base-668d688-nuevos.json`.

Ese archivo de línea base tiene esta forma:

```json
{ "resumen": { "casos": 27, "esperadas": 35, "aciertos": 7, "alguna": 10, "encontradas": 11 },
  "casos": { "<casoId>": { "<memId>": <puesto 0-5> } } }
```

El snapshot puede faltar (la otra PC no lo tiene): el test se salta entero en ese caso.

**El gate (decisión aprobada por el usuario):** en los 27 viejos ninguna esperada con puesto > 0 en
`base-668d688.json` queda en 0; en los 15 nuevos, `aciertos` y `encontradas` del hook actual son mayores o iguales
que los de `base-668d688-nuevos.json`. **Si el gate de los nuevos falla, esta fase no se arregla tocando el hook:**
se reporta el resultado caso por caso y el plan se detiene para que el usuario decida.

**Interfaces**

```js
// tests/recall-eval/eval.test.js (CommonJS, node:test). Consume, sin cambiarlas, estas exportaciones de F1:
const { snapshotPath, cargarCasos, evaluar, aJson } = require("./evaluar.js");
// evaluar({ hookPath, casos, snapshot }) → { resumen: { casos, esperadas, aciertos, alguna, encontradas, msMedio },
//                                            porCaso: [{ id, queries, esperadas: { [memId]: puesto }, top }] }
// aJson(resultado) → { resumen: { casos, esperadas, aciertos, alguna, encontradas }, casos: { [id]: { [memId]: puesto } } }
// Como AUTO_RECALL_HOOK en hooks/auto-recall.test.js:7: permite medir otro hook sin tocar el del repo.
const HOOK = process.env.RECALL_EVAL_HOOK || path.join(__dirname, "..", "..", "hooks", "auto-recall.js");
// Línea base de los 27 viejos; el test de aceptación la cambia por una falsa para probar que "ninguna se pierde" muerde.
const BASE_VIEJOS = process.env.RECALL_EVAL_BASE_VIEJOS || path.join(__dirname, "base-668d688.json");
const UMBRAL_VIEJOS = { aciertos: 11, alguna: 16, encontradas: 17 };   // medido 2026-11-25 sobre el snapshot
const MS_MEDIO_MAX = 1000;                                              // cordura, no rendimiento: CASE 9 mide eso
```

**Qué hacer**

1. Crea `tests/recall-eval/eval.test.js` con `node:test`. Si `fs.existsSync(snapshotPath())` es falso, todos los
   tests llevan `{ skip: "sin snapshot: <ruta>" }`.
2. Test "viejos: umbrales": `evaluar` del hook con `casos.json` → `aciertos >= 11`, `alguna >= 16`,
   `encontradas >= 17`.
3. Test "viejos: ninguna esperada se pierde": para cada caso y memoria con puesto > 0 en `BASE_VIEJOS`, el
   puesto nuevo es > 0. Un caso o una memoria que no aparece en el resultado de `evaluar` cuenta como puesto 0. El
   mensaje de error lista cada `casoId#memId: <puesto viejo> -> NO`.
4. Test "nuevos: no rinde peor (held-out)": `evaluar` con `casos-nuevos.json` → `aciertos` y `encontradas` mayores
   o iguales a los de `base-668d688-nuevos.json`. El mensaje de error trae la tabla caso por caso: viejo vs nuevo.
5. Test "tiempo": `msMedio < 1000` en las dos corridas.
6. Test "el hook se mide por el camino nuevo": `require(HOOK)` exporta `termIndex`, `voterTerms`, `scoreTerms` y
   `fuse`.
7. Agrega al README la sección "Test permanente y gate": el comando, qué afirma, que se salta sin snapshot, y que si
   el gate de los nuevos falla **no** se ajusta el hook mirando esos casos (decisión 5 del plan).
8. Corre la **Verificación**. Si el test 4 falla, no toques nada más: reporta su mensaje completo.

**Verificación**

```bash
node --test tests/recall-eval/eval.test.js
node --test tests/recall-ranking/f04-eval-permanente.test.js
```

**Criterio de aceptación**

- [ ] Con snapshot: los 5 tests pasan con el hook de F3.
- [ ] Con `RECALL_EVAL_SNAPSHOT` apuntando a un archivo que no existe: los 5 tests salen como `skipped` y el proceso
      termina con código 0.
- [ ] Con `RECALL_EVAL_HOOK` apuntando a la copia de `git show 668d688:hooks/auto-recall.js` (el hook sin F3), el
      test de umbrales y el de "camino nuevo" fallan: el test muerde.
- [ ] El mensaje de falla del test 3 y del test 4 nombra los casos.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 4 (tests que no muerden) y 5 (reescrituras fuera
      de alcance).

**Must keep working**

- El evaluador y las dos líneas base no cambian: `tests/recall-ranking/f01-eval-en-repo.test.js` y
  `tests/recall-ranking/f02-casos-nuevos.test.js`.
- El hook no cambia en esta fase: `hooks/auto-recall-ranking.test.js` y `hooks/auto-recall.test.js` (0 failed
  desde F3).
- Ningún archivo versionado lleva un nombre de usuario: `tests/rutas-portables.test.mjs`.
- Impacto externo: la suite final (`node --test tests/ hooks/ scripts/`) incluye este test; en la otra PC se salta
  porque no tiene el snapshot. Búsqueda: `rg -n "eval.test" C:/Users/TradeStars/.claude/tests C:/Users/TradeStars/.claude/hooks C:/Users/TradeStars/.claude/scripts`.

**Mapa de impacto**

- Búsqueda: `rg -n "snapshotPath" C:/Users/TradeStars/.claude/.worktrees/recall-ranking/tests C:/Users/TradeStars/.claude/.worktrees/recall-ranking/hooks`

| Uso | Flujo | Qué le pasa | Prueba |
|---|---|---|---|
| `tests/recall-eval/evaluar.js` (de F1) | resuelve la ruta del snapshot | sin cambio | `tests/recall-ranking/f01-eval-en-repo.test.js` |
| `tests/recall-ranking/f01-eval-en-repo.test.js` (de F1) | tests de F1 | sin cambio | `tests/recall-ranking/f01-eval-en-repo.test.js` |
| `tests/recall-ranking/f04-eval-permanente.test.js` (esta fase) | test de aceptación: corre `eval.test.js` con y sin snapshot | lo escribe el juez | `tests/recall-ranking/f04-eval-permanente.test.js` |

**Tests de aceptación** — `tests/recall-ranking/f04-eval-permanente.test.js`

- `node --test tests/recall-eval/eval.test.js` con snapshot → código 0 y 5 tests pasados.
- Con `RECALL_EVAL_SNAPSHOT=<tmp>/no-existe.db` → código 0 y 5 tests `skipped`.
- Copia del hook `668d688` (`git show 668d688:hooks/auto-recall.js` a un tmp; nunca `main:`, que después del merge es
  el hook nuevo): `RECALL_EVAL_HOOK=<esa copia> node --test tests/recall-eval/eval.test.js` sale con código ≠ 0 y su
  salida nombra "viejos: umbrales" y "el hook se mide por el camino nuevo" (con snapshot; sin él, se salta).
- Una línea base falsa en `os.tmpdir()` con una esperada que el hook nuevo no trae y puesto 1 → la comprobación de
  "ninguna se pierde" falla y su mensaje nombra `casoId#memId`.

**NO tocar**

- `hooks/auto-recall.js` (ni para que pase el gate: decisión 5), `tests/recall-eval/casos*.json`,
  `tests/recall-eval/base-668d688*.json`, `tests/recall-eval/evaluar.js`, todo `~/recall-eval/`,
  `tests/recall-ranking/f04-eval-permanente.test.js` (del juez).
- No agregar: umbrales más bajos que los de **Interfaces**, casos nuevos, reintentos.

**Modelo:** sonnet — tests que deben fallar por el motivo correcto y un gate con dos líneas base; no cumple las
condiciones de haiku.
