# Plan: worktrees-un-solo-tipo

**Objetivo:** todo worktree nace por una sola puerta (Ragnar), con un solo dueño (`.ragnar/meta.json`), sin acaparar
puertos, y `main` solo lo mueve Opus o el usuario, con OK. Se acaba el reguero de worktrees sueltos.

## Decisiones cerradas

Pedido del usuario (2026-10-28): "A partir de ahora cada worktree que se cree se crea con la estructura de hermes ya
sea que trabaje sonnet, opus, ragnar..., solo que no pueden hacer merge a main si no es opus o la sesion mia, siempre
pidiendo confirmacion, no quiero mas el reguero de worktree locos esos".

En todo el plan, `$R` = `node C:/Users/TradeStars/AppData/Local/hermes/ragnar/bin/ragnar.mjs`.

1. **Una sola puerta.** Todo worktree se crea con `$R worktree-create`. Se agrega `--ruta` para la estructura por
   grupo `<padre del repo>/.worktrees/<grupo>/<nombre del repo>` (ej.
   `C:/Users/TradeStars/Documents/Proyectos/Red Kainet/.worktrees/pagos/KAINET`); su slug por defecto sale de
   `adoptedSlug` (`pagos-kainet`). Hay un tope por repo, `RAGNAR_MAX_WORKTREES_POR_REPO` (default 3), cuyo error
   lista los worktrees existentes con su dueño. Comando nuevo `$R worktree-list [--repo <ruta>]` para elegir cuál
   reutilizar. `worktree-adopt` no tiene tope: es la vía para registrar los worktrees viejos.
2. **El slot de puertos es un préstamo por despacho.** `worktree-create` y `worktree-adopt` ya no toman slot
   (`slot: null`). `dispatch` lo toma bajo el lock del registro, anotando el préstamo (`lease: { pid, startedAt }`),
   y lo suelta en su `finally`, después del teardown. Un préstamo cuyo pid murió (o una entrada con slot y sin
   `lease`, del formato viejo) se reclama al tomar un slot y en `sweep`. El teardown no vigila puertos si la entrada
   no tiene slot. Cierra C39 del ledger.
3. **El proyecto compose sale del registro.** `dispatch` y `teardown` usan `entry.compose` de `worktrees.json`, no
   `composeName(path.basename(worktree))`: con grupos todos los basenames son iguales (`KAINET`) y un teardown podría
   bajar el stack de otro worktree. Sin entrada (o con un `compose` que no tenga la forma `ragnar-<a-z0-9_->`), el
   teardown cae a `composeName(adoptedSlug(worktree))` y lo avisa en `warnings`.
4. **Un solo dueño: `.ragnar/meta.json`.** Desaparecen `claude-owner.json`, `worktrees.js dueno` y `worktrees.js
   reclamar`; se usan `$R dueno` y `$R worktree-adopt`. `worktree-release` = teardown + `owner: null`, **sin** borrar
   `meta.json` ni la entrada del registro: el worktree queda libre para que otro plan lo reutilice.
   `scripts/worktrees.js` queda solo con `limpiar`.
5. **Hook PreToolUse `hooks/worktree-guard.js`.** Niega a cualquiera `git worktree add` (también con `-C <dir>`, `-c
   k=v` u opciones globales delante) y el tool `EnterWorktree`, con un mensaje que apunta a `$R worktree-create` y a
   `$R worktree-list`. Formato de la negación:
   `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"..."}}`.
   Se registra en `settings.json` solo con OK del usuario, al cierre, y lo hace Opus.
6. **Candado de `main`.** Hook git `reference-transaction` por repo (git ≥ 2.28; la máquina tiene 2.52): en el estado
   `prepared` lee de stdin líneas `<old> <new> <ref>`, y un exit ≠ 0 aborta la transacción. Bloquea
   `refs/heads/main` y `refs/heads/master` si `RAGNAR_AGENT=1`, o si `CLAUDECODE` está definida y `MAIN_OK` no vale
   `1`. Ragnar agrega `RAGNAR_AGENT=1` (y quita `MAIN_OK`) del env de Hermes en `ragnar/lib/dispatch.js`, junto a
   `COMPOSE_PROJECT_NAME`. Lo instala un script, `scripts/main-lock.js`. Si el repo tiene `core.hooksPath` (KAINET
   apunta a `C:\Users\TradeStars\Documents\Proyectos\KAINET\.git\hooks`, ruta vieja fuera de Red Kainet), el
   instalador no escribe nada, lo informa y sale 3: Opus le pregunta al usuario. Complemento en el mismo
   `worktree-guard.js`: a un **subagente** (el input del hook trae `agent_id`) se le niegan los comandos que mueven
   `main` (ver Fase 5) y todo comando que contenga `MAIN_OK`.
   El mismo instalador escribe un hook `pre-push` con la misma regla: `reference-transaction` no ve el main remoto, y
   `pre-push` lee la ref real que se va a empujar, sea cual sea la grafía del comando. Opus empuja main con
   `MAIN_OK=1`. `git push --no-verify` salta el `pre-push`, por eso el guard se lo niega a los subagentes.
7. **Docs.** `commands/ragnar-fase.md`, `commands/plan-fases.md`, `docs/planning-and-execution.md` y una skill nueva
   `commands/limpiar-worktrees.md` describen el modelo nuevo. En `ragnar-fase.md` §11 el worktree se conserva para
   reutilizarlo (se suelta con `worktree-release`, no se borra) y desaparece el archivado manual 5b; entra C49. El
   CLAUDE.md global prohíbe `using-git-worktrees` y `EnterWorktree`, pero **no es una fase**: el
   `CLAUDE.md` y el `settings.json` del checkout principal de `~/.claude` tienen cambios del usuario sin commitear
   (`git -C C:/Users/TradeStars/.claude status` → ` M CLAUDE.md`, ` M settings.json`), y un fast-forward que los
   tocara se rechazaría. Opus los edita en el checkout principal, al cierre, con OK.
8. **Cierre.** Un barrido único con `/limpiar-worktrees` (con OK) y la adopción de los que sobrevivan.
9. **W2b reducido** entra como la Fase 4: ledger C7, C8, C10, C11, C13, C14, C16, C17, C18, más los 5 Minor de la
   revisión de W2a (C51-C55). C9 y C15 los cierra el rediseño (decisión 4).
10. **Una fase nunca cruza los dos repos.** Bloque A = hermes (F1-F3), Bloque B = `~/.claude` (F4-F8).
11. **Rollback.** Lo de Ragnar se revierte con `git revert` del fast-forward de `main` de hermes (un flag duplicaría
    los dos caminos del slot). Los hooks tienen su propio apagado: `worktree-guard.js` no hace nada con
    `WORKTREE_GUARD=off` o sin registrar; el candado se quita con `node scripts/main-lock.js desinstalar --repo <r>`.
12. **Ejecución en modo `hermes`.** Ragnar implementa (`deepseek-v4-flash`) y Opus juzga. Mientras dure este plan,
    Ragnar corre desde el `main` de hermes, o sea con el código **viejo**: las fases cambian una copia en el
    worktree, no el Ragnar que las ejecuta.

## Worktrees

- `C:/Users/TradeStars/AppData/Local/hermes` → `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo` (nuevo, base `main`)
- `C:/Users/TradeStars/.claude` → `C:/Users/TradeStars/.claude/.worktrees/sesiones` (existe)

## Restricciones globales

- **Dos repos, uno por bloque.** Las rutas de **Archivos** son relativas a la raíz del worktree de SU repo; cada fase
  dice cuál en su línea **Worktree**.
  - Bloque A: `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo`, carpeta `ragnar/`. Node ESM
    (`import`), tests `node:test` + `node:assert/strict`, comentarios en inglés.
  - Bloque B: `C:/Users/TradeStars/.claude/.worktrees/sesiones`. Node CommonJS (`require`), mismos tests.
- TDD estricto: el test nuevo se escribe primero y se ve fallar antes del código.
- Ningún test toca estado real: ni `C:/Users/TradeStars/AppData/Local/hermes/ragnar/state` (ni su `archive`), ni
  `state.db`, ni `runtime/active_sessions.json`, ni `~/.engram/engram.db`, ni `~/.config/opencode/state`, ni
  `~/.config/opencode/relevo`, ni un worktree real. Todo en `os.tmpdir()` y por variables de entorno (`RAGNAR_STATE_DIR`,
  `WORKTREES_STATE_DIR`, `WORKTREES_RAGNAR_STATE_DIR`, `RAGNAR_BIN`). Única excepción ya existente:
  `ragnar/test/e2e.test.js` **lee** el `worktrees.json` real, sin escribirlo.
- Los tests que ejecutan git con el hook de candado deben fijar el env del hijo a mano: el proceso que corre los tests
  vive dentro de Claude Code y hereda `CLAUDECODE=1`.
- Nada de commits ni ramas: Opus commitea. No crear archivos fuera de **Archivos**.
- Comentarios solo para el *por qué*. Mensajes al usuario o al modelo (errores, razones, texto de hooks) en español
  latino con tú.
- Nunca `git worktree remove --force`, nunca `git worktree prune`, nunca `down -v`, nunca `taskkill /T`. Nunca leer
  ni imprimir `.env`, `auth.json`, `config.yaml`, `.credentials.json`.
- Nunca dos suites en paralelo.

## Verificación por niveles

Quien ejecuta sigue estos comandos, no los que sugiera una skill. Se corren desde la raíz del worktree del repo.

- **Por fase:** solo los archivos de test que nombra la **Verificación** de la fase. Nunca la suite completa.
- **Por bloque:** solo los tests de los archivos que cambió el bloque, una vez. Nunca la suite completa.
  - A: `node --no-warnings --test ragnar/lib/worktree.test.js ragnar/lib/dispatch.test.js ragnar/lib/teardown.test.js ragnar/lib/dueno-cli.test.js ragnar/lib/plancheck.test.js ragnar/test/e2e.test.js`
    (`e2e.test.js` lo cambia la Fase 1 y necesita 1 cupo de Ragnar libre).
  - B: `node --test scripts/worktrees.test.js hooks/worktree-guard.test.js scripts/main-lock.test.js`.
- **Final:** la suite completa corre una sola vez, en `main`, después del fast-forward del cierre (regla del usuario,
  2026-10-28): `npm --prefix ragnar test` en hermes y `node --test hooks/*.test.js scripts/*.test.js` en `~/.claude`,
  uno después del otro.

## Bloques

- **A — Ragnar: préstamo de slot, grupos, compose y dueño (hermes):** F1, F2, F3. Gate: el comando A de "Por bloque" y
  una ola con los Minor diferidos del bloque.
- **B — Harness: un dueño, guardia, candado y docs (`~/.claude`):** F4, F5, F6, F7, F8. Gate: su comando de bloque y
  una ola de Minor.

🔒 Bloque B: F5 y F6 deciden quién puede crear worktrees y mover `main` (permisos). `judgment-day` una vez, en el gate
del Bloque B, sobre `hooks/worktree-guard.js` y `scripts/main-lock.js`. El Bloque A no es 🔒.

## Revisión

Un revisor (opus) por fase. Critical, Important y fallas contra la spec se arreglan dentro de la fase; los Minor van al
ledger y se arreglan en la ola del bloque. Una fase nunca itera por un Minor. Toda ronda de arreglo sigue
`~/.config/opencode/instructions/contrato-arreglo.md` (Parte A para el brief, con su `## Must keep working`; Parte B para quien
arregla); desde la ronda 2, la re-revisión ve solo el diff del arreglo. El revisor propone el arreglo con cada hallazgo
y aprueba el brief de arreglo antes de que nadie lo implemente.

Ledger: `C:/Users/TradeStars/.claude/.worktrees/sesiones/.harness/ledger/worktrees-un-solo-tipo/progress.md`.

## Orden

**Antes de la Fase 1 (Opus):**

1. `$R plan-check docs/plan-worktrees-un-solo-tipo.md` → exit 0, y el OK del usuario sobre este archivo.
2. `$R sweep` con `clean: true`.
3. En `~/.config/opencode/.worktrees/sesiones`: commit `docs(plan): worktrees-un-solo-tipo` solo con este archivo, para que
   `git status --porcelain` quede vacío (el worktree es `existe`).
4. `$R worktree-create --repo C:/Users/TradeStars/AppData/Local/hermes --name un-solo-tipo --base main`. Copiar este
   plan a `ragnar/docs/plan-worktrees-un-solo-tipo.md` de ese worktree y commitearlo ahí:
   `docs(plan): worktrees-un-solo-tipo`. Las fases del Bloque A se despachan con
   `--plan ragnar/docs/plan-worktrees-un-solo-tipo.md`; las del Bloque B con `--plan docs/plan-worktrees-un-solo-tipo.md`.
5. `ragnar/CAUSAS.md` está modificado sin commitear en el checkout principal de hermes y no es de este plan: no se
   toca, y el worktree nuevo no lo trae.

**Ejecución:** G1 → G2 → G3 (Bloque A, gate A) → G4 → G5 (Bloque B, gate B). F1 es la única que se puede publicar sola:
cierra C39 aunque el resto no se haga. F4-F6 no dependen de F1-F3 en tiempo de ejecución (los tests de F4 usan un
Ragnar falso).

**Cierre (Opus, cada ✋ con OK del usuario en sus palabras):**

1. Revisión final de `git diff main...HEAD` de cada worktree contra este plan y su tabla de cobertura, `judgment-day`
   del Bloque B, `/security-review`.
2. ✋ Fast-forward de `main` de hermes y de `~/.claude` a sus worktrees, y ✋ push según las reglas de cada repo.
   Antes del de `~/.claude`, `git -C C:/Users/TradeStars/.claude status --porcelain` no debe listar ningún archivo que
   el diff toque.
3. ✋ En el checkout principal de `~/.claude`: registrar `hooks/worktree-guard.js` en `settings.json`
   (`PreToolUse`, `"matcher": "Bash|PowerShell|EnterWorktree"`, `"timeout": 10`, mismo formato que la entrada de
   `agent-model-guard.js`) y agregar a `CLAUDE.md`, en "Working rules", una línea: los worktrees se crean solo con
   `$R worktree-create` (nunca `git worktree add`, `EnterWorktree` ni `using-git-worktrees`), y `main` lo
   mueve solo Opus con `MAIN_OK=1` tras el OK del usuario.
4. ✋ `node scripts/main-lock.js instalar --repo <r>` (escribe `reference-transaction` y `pre-push`) en hermes, `~/.claude` y cada repo de Red Kainet; los que salgan 3
   por `core.hooksPath` (KAINET) se le preguntan al usuario uno por uno.
5. ✋ Barrido único `/limpiar-worktrees`, y `$R worktree-adopt` de los que queden sin `meta.json`.

## Cobertura del pedido

| Pedido del usuario | Fase(s) |
|---|---|
| Todo worktree se crea con la estructura de Ragnar, trabaje quien trabaje | 2, 5, 7, 8 |
| Estructura por grupo `Red Kainet/.worktrees/<grupo>/<repo>` | 2 |
| No más reguero: tope por repo y elegir uno existente para reutilizar | 2, 8 |
| Un worktree terminado se suelta y otro plan lo reutiliza | 1, 3, 7 |
| Los slots de puertos no se agotan con worktrees ociosos (C39) | 1 |
| Un teardown nunca baja el compose de otro worktree | 3 |
| Un solo dueño, sin `claude-owner.json` ni `reclamar` | 3, 4 |
| Nadie usa `git worktree add` ni `EnterWorktree` | 5 |
| Solo Opus o la sesión del usuario mueven `main`, siempre con confirmación | 3, 5, 6, 7 |
| Ragnar no puede mover `main` | 3, 6 |
| Limpieza solo manual, con una skill | 4, 8 |
| Cerrar los Minor pendientes de `worktrees.js` (W2b + revisión de W2a) | 4 |
| La ronda de arreglo pedida durante la espera del OK queda definida (C49) | 7 |

## Grupos

G1: F1
G2: F2
G3: F3
G4: F4, F5, F6
G5: F7, F8

### Fase 1 — El slot de puertos pasa a ser un préstamo del despacho

- **Worktree:** `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo`
- **Grupo:** G1
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/worktree.js` (modificar)
  - `ragnar/lib/worktree.test.js` (modificar)
  - `ragnar/lib/dispatch.js` (modificar)
  - `ragnar/lib/dispatch.test.js` (modificar)
  - `ragnar/lib/teardown.js` (modificar)
  - `ragnar/lib/teardown.test.js` (modificar)
  - `ragnar/test/e2e.test.js` (modificar)

**Depende de:** nada. Comprobar que el worktree está en la base: `git -C <worktree> log --oneline -1` muestra el commit
`docs(plan): worktrees-un-solo-tipo` y `git -C <worktree> status --porcelain` está vacío.

**Contexto que necesitas**

Ragnar es un CLI Node ESM en `ragnar/`. Lleva un registro de worktrees en `<stateDir>/worktrees.json` (lista de
entradas `{ path, repo, slug, slot, compose, base, createdAt }`) protegido por `withLockSync(stateDir, fn)`
(`ragnar/lib/worktree.js:191`), un lock síncrono: dentro de `fn` no puede haber `await`. `createStore(stateDir)`
(`worktree.js:231`) da `read()`, `write(entries)`, `add(entry)` y `remove(path)`, todos sin lock (el que llama lo
tiene). `normPath` compara rutas.

Hoy el slot de puertos (0-9; el slot `s` da los puertos `49300 + 10*s` a `+9`, ver `slotPorts`, `worktree.js:12`) lo
toma `createWorktree` (`worktree.js:541-611`) y `adoptWorktree` (`worktree.js:676-769`) y queda atado a la entrada
mientras exista. Con 10 slots, los worktrees ociosos los agotan (C39). Lo que hace hoy `createWorktree` antes y dentro
del lock:

```js
const listening = (await os.portsInUse(allPorts)).map(Number);
const excluded = (await os.excludedPortRanges?.()) ?? [];
for (const port of allPorts) {
  if (excluded.some((range) => port >= range.start && port <= range.end)) listening.push(port);
}
// ... dentro de withLockSync:
const picked = pickSlot({ taken: store.read().map((e) => e.slot), listening });
if (picked === null) throw new Error("no hay slots de puertos libres");
store.add({ path: worktree, repo, slug, slot: picked, compose, base, createdAt });
```

`reconcileStore` (`worktree.js:332-387`) re-registra worktrees que están en `<repo>/.worktrees/` con `meta.json` pero
sin entrada, tomando `meta.slot` (L365-373: rechaza un slot inválido o ya tomado).

`dispatch` (`ragnar/lib/dispatch.js:768`) hoy lee el slot del registro, solo lectura (L816-821):

```js
const entry = createRegistry(stateDir).find(worktree);
if (!entry || !isValidSlot(entry.slot)) {
  throw new Error(`el worktree ${worktree} no está en el registro de ragnar (...)`);
}
const compose = composeName(path.basename(path.resolve(worktree)));
const ports = slotPorts(entry.slot);
```

y en su `finally` (L909-934) corre `teardown({ worktree })` y después `release?.()` (el cupo de Ragnar, que es otra
cosa: `acquireSlot` limita a 5 Ragnar simultáneos con registros en `<stateDir>/dispatches/`; **no** lo toques).
`isAlive(pid)` (`dispatch.js:117`) usa `process.kill(pid, 0)` y cuenta `EPERM` como vivo.

`teardown` (`ragnar/lib/teardown.js:104`) vigila puertos con `portsToWatch` (L51-63): entrada con slot válido → sus
puertos; sin entrada → los de `meta.json` con un aviso. `sweep` (L325) recorre las entradas del registro.

`ragnar/test/e2e.test.js:70-95` reserva en el registro del sandbox los slots que tiene el registro **real** (lo lee,
nunca lo escribe) con entradas `{ path, repo, slug: "reserved-<n>", slot, compose, base, createdAt }` sin `meta.json`.

**Interfaces**

Nuevas en `ragnar/lib/worktree.js`:

```js
// A lease is { pid, startedAt }: who borrowed the slot and when (ms).
export function leaseIsLive(lease)            // true when Number.isInteger(lease?.pid) and the pid is alive (EPERM = alive)
export async function takePortSlot({ stateDir, worktree, os, pid = process.pid, now = Date.now })
  // → { slot, ports: slotPorts(slot), lease: { pid, startedAt } }
  // throws Error("el worktree <w> no está en el registro de ragnar ...") when there is no entry
  // throws Error("el worktree <w> ya tiene un despacho con el slot <s> (pid <p>)") when its lease is live
  // throws Error("no hay slots de puertos libres: <path> (pid <p>), ...") naming every live holder
export function releasePortSlot({ stateDir, worktree, lease })
  // → { released: true } only when the entry's lease has the same pid AND startedAt; otherwise { released: false }
createRegistry(stateDir).reclaimLeases()      // → { reclaimed: [paths] }, under the lock
```

Cambian:
- `createWorktree(...)` → `{ path, slot: null, ports: null, compose, envFiles, installed, warnings }`; su entrada y su
  `meta.json` llevan `slot: null` (y `meta.ports: null`). Ya no lee puertos.
- `adoptWorktree(...)` → mismo objeto que hoy, con `slot` y `ports` en `null` para una adopción nueva; para una ya
  registrada, `slot: entry.slot ?? null` y `ports: isValidSlot(entry.slot) ? slotPorts(entry.slot) : null`.
- `sweep(...)` → suma `slotsReclaimed: [paths]` al resultado solo cuando no está vacío.

**Qué hacer**

1. Tests primero en `worktree.test.js`: `takePortSlot` da slots distintos a dos worktrees; salta slots con puertos en
   escucha y en rangos excluidos (mueve ahí los casos de los tests actuales "consecutive createWorktree calls get
   different slots", "createWorktree skips slots whose ports fall inside a Windows-excluded range" y "concurrent
   createWorktree calls get different slots"); reclama un préstamo de pid muerto (usa un pid que no existe, p. ej.
   `2 ** 31 - 2`) y una entrada con slot sin `lease`; rechaza un worktree con préstamo vivo; con los 10 slots
   prestados a pids vivos (`process.pid`) falla con `no hay slots de puertos libres` y nombra a los dueños;
   `releasePortSlot` con otro `startedAt` no suelta; `createWorktree` y `adoptWorktree` dejan `slot: null`;
   `reconcile` re-registra con `slot: null` aunque `meta.json` diga otro slot. Ajusta los tests viejos que afirmaban un
   slot numérico después de crear o adoptar.
2. En `worktree.js`: `leaseIsLive`; `store.update(path, fn)` (lee, aplica `fn` a la entrada de esa ruta, escribe);
   `takePortSlot` (lee puertos y rangos excluidos **antes** del lock, como `createWorktree` hoy; dentro del lock:
   reclama préstamos muertos, valida, `pickSlot` con `taken` = slots de entradas con préstamo vivo, escribe
   `slot` + `lease`); `releasePortSlot`; `reclaimLeases` en `createRegistry`.
3. `createWorktree` y `adoptWorktree`: quitar la lectura de puertos y el `pickSlot`; entrada y `meta.json` con
   `slot: null`, `ports: null`. Mantener todo lo demás (lock, reconcile, choque de compose, rollback).
4. `reconcileStore`: re-registrar con `slot: null` e ignorar `meta.slot` (el agente puede escribir `meta.json`: un
   préstamo nunca se reconstruye desde ahí). Borrar las ramas de "slot inválido" y "su slot lo tiene".
5. Tests en `dispatch.test.js`: `dispatch` toma un slot al lanzar, pasa sus puertos al prompt y lo suelta después del
   teardown (el teardown todavía ve el slot en el registro); lo suelta también cuando Hermes falla o se aborta; con
   todos los slots prestados el resultado es un error con `no hay slots de puertos libres`. Después, en
   `dispatch.js`: reemplazar L816-821 por la comprobación de entrada + `const portLease = await takePortSlot({
   stateDir, worktree, os })` y `ports = portLease.ports` (deja el `compose` como está: lo cambia la Fase 3); en el
   `finally`, después del teardown y antes de `release?.()`, `releasePortSlot` dentro de un `try` cuyo error va a
   `warnings` (`no pude soltar el slot de puertos: ...`).
6. Tests en `teardown.test.js` y después el código: `portsToWatch` con entrada y `slot: null` → `{ ports: [], warning:
   null }`; `sweep` llama a `createRegistry(stateDir).reclaimLeases()` al empezar y reporta `slotsReclaimed`.
7. `e2e.test.js`: las entradas reservadas llevan `lease: { pid: process.pid, startedAt: Date.now() }` para que el
   sandbox no las reclame.

**Verificación** (desde la raíz del worktree; hoy falla porque `takePortSlot` no existe):

```bash
node --no-warnings --test ragnar/lib/worktree.test.js ragnar/lib/dispatch.test.js ragnar/lib/teardown.test.js
```

**Criterio de aceptación**

- [ ] `createWorktree` y `adoptWorktree` nunca toman slot: entrada y `meta.json` con `slot: null`.
- [ ] Dos `takePortSlot` concurrentes (dos procesos, como el test concurrente actual) obtienen slots distintos.
- [ ] Un préstamo de pid muerto y una entrada vieja con slot sin `lease` se reclaman; uno vivo nunca.
- [ ] `releasePortSlot` solo suelta su propio préstamo (pid **y** `startedAt`).
- [ ] `dispatch` suelta el slot en todos los caminos (éxito, error, abort, teardown que lanza), y siempre después del
  teardown.
- [ ] `dispatch` con `cupo-lleno` no toma slot de puertos.
- [ ] El teardown de un worktree sin slot no vigila puertos y no avisa.
- [ ] `reconcile` nunca toma `meta.slot`.
- [ ] Ningún test escribe en el `ragnar/state` real.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 1 (estado que deriva: el slot del registro),
  3 (comentarios que hablan del slot atado al worktree), 4 (tests que muerden), 5 (fuera de alcance).

**NO tocar:** `acquireSlot` y el cupo de 5 Ragnar (`dispatch.js:394-537`), el protocolo del lock (`worktree.js:55-207`),
`removeWorktree`, `bin/ragnar.mjs`, el cálculo de `compose` (Fase 3).

**Modelo:** `sonnet` — 7 archivos que tienen que coincidir y un cambio de concurrencia.

### Fase 2 — `--ruta` por grupo, tope por repo y `worktree-list`

- **Worktree:** `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo`
- **Grupo:** G2
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/worktree.js` (modificar)
  - `ragnar/lib/worktree.test.js` (modificar)
  - `ragnar/bin/ragnar.mjs` (modificar)
  - `ragnar/lib/dueno-cli.test.js` (modificar)
  - `ragnar/lib/plancheck.js` (modificar)
  - `ragnar/lib/plancheck.test.js` (modificar)

**Depende de:** Fase 1. Comprobar: `rg -q "export async function takePortSlot" ragnar/lib/worktree.js && echo OK`.

**Contexto que necesitas**

Estructura por grupo: para el repo `C:/X/Red Kainet/KAINET`, el worktree del grupo `pagos` es
`C:/X/Red Kainet/.worktrees/pagos/KAINET`. Es decir: `basename(worktree) === basename(repo)`,
`basename(dirname(dirname(worktree))) === ".worktrees"` y `dirname(dirname(dirname(worktree)))` es la carpeta padre
del repo. La carpeta padre (Red Kainet) **no** es un repo git.

`adoptedSlug` (`ragnar/lib/worktree.js:668-673`, hoy privada) ya da el slug de un grupo:

```js
function adoptedSlug(worktree) {
  const parent = path.dirname(worktree);
  const name = path.basename(worktree);
  const raw = path.basename(parent) === ".worktrees" ? name : `${path.basename(parent)}-${name}`;
  return raw.toLowerCase().replace(/[^a-z0-9.-]/g, "-");
}
```

`createWorktree({ repo, slug, base = "main", stateDir, os, install = true, selfPid, git, npm })`
(`worktree.js:541`) hoy arma `const worktree = path.join(repo, ".worktrees", slug)` y dentro del lock hace el
reconcile, el chequeo "ya existe", el choque de compose y `store.add`. `reconcileStore` (`worktree.js:332`) solo
re-registra carpetas cuyo padre es `<repo>/.worktrees` (L355-357) y usa `slugOf(dir) = basename(dir)`.
`reposToReconcile` (`worktree.js:793-798`) suma el repo deducido de un worktree `<repo>/.worktrees/<x>`.

CLI (`ragnar/bin/ragnar.mjs`): la tabla `COMMANDS` (L31-42) declara por subcomando sus flags con valor, booleanos y
posicionales; `USAGE` (L44-55); `handlers` (L180-342) devuelve `{ result, exit }` y `main` imprime un solo JSON.
`worktree-create` hoy (L181-192):

```js
async "worktree-create"({ options }) {
  const { stateDir } = settings();
  const result = await createWorktree({
    repo: required(options, "repo"), slug: required(options, "name"), base: options.base,
    stateDir, os: cliOs(), install: !options["no-install"],
  });
  return { result, exit: EXIT_OK };
},
```

`dueno` (L287-294) muestra cómo sacar el veredicto: `panelOf(processes, cliSelfPid())`, `readMeta(w).owner`,
`ownerVerdict({ owner, self, processes })` → `"propio" | "ajeno" | "huerfano"`. `leaseIsLive` lo exporta
`worktree.js` desde la Fase 1.

Tests de CLI: `ragnar/lib/dueno-cli.test.js:28-75` tiene `makeFixture(ctx)` con un repo temporal, `stateDir` propio,
una tabla de procesos falsa (`RAGNAR_PROCESOS_JSON`, paneles 100 y 200, `RAGNAR_SELF_PID=300` cuelga del 100) y
`f.run(args, extraEnv)` → `{ status, json, stderr, stdout }`. Clona ese fixture para los tests nuevos; para el caso de
grupo crea el repo en `<root>/padre/repo` y el worktree en `<root>/padre/.worktrees/g1/repo`.

`plan-check` (`ragnar/lib/plancheck.js:266-268`) hoy exige que el worktree esté dentro de `<repo>/.worktrees/`:

```js
if (!normalizePath(entry.worktree).startsWith(normalizePath(entry.repo) + "/.worktrees/")) {
  errors.push(`Worktrees: ${entry.worktree} no está dentro de ${entry.repo.replace(/[\\/]+$/, "")}/.worktrees/`);
  valid = false;
}
```

con `normalizePath = (p) => p.trim().replace(/[\\]/g, "/").replace(/^\.\//, "").replace(/\/+$/, "").toLowerCase()`.

**Interfaces**

- `export function adoptedSlug(worktree)` (sin cambios de lógica, ahora exportada).
- `export function groupPathProblem(repo, worktree)` → `null` si `worktree` es
  `<dirname(repo)>/.worktrees/<grupo>/<basename(repo)>` (comparando con `normPath`), o el texto del problema.
- `createWorktree({ repo, slug, ruta, base, stateDir, os, install, maxPerRepo = maxWorktreesPerRepo(), ... })`:
  con `ruta`, `worktree = path.resolve(ruta)`, se valida con `groupPathProblem` y `slug ??= adoptedSlug(worktree)`;
  sin `ruta`, `slug` es obligatorio y el worktree es `<repo>/.worktrees/<slug>` como hoy.
- `maxWorktreesPerRepo()` lee `RAGNAR_MAX_WORKTREES_POR_REPO`; un valor que no sea entero positivo vale 3.
- Error de tope (dentro del lock, después del reconcile, contando entradas con el mismo `repo`):
  `el repo <repo> ya tiene <n> worktrees de ragnar (tope <max>, RAGNAR_MAX_WORKTREES_POR_REPO): <ruta> (dueño pid <p> | sin dueño), ... Reutiliza uno libre (ragnar worktree-list --repo <repo>) o bórralo con /limpiar-worktrees`.
- CLI: `worktree-create --repo <ruta> (--name <slug> | --ruta <padre>/.worktrees/<grupo>/<repo>) [--base] [--no-install]`;
  sin `--name` ni `--ruta` → exit 2 con `Falta --name o --ruta.`
- CLI nuevo, solo lectura (no hace reconcile): `worktree-list [--repo <ruta>]` → exit 0 con
  `{ "worktrees": [{ path, repo, slug, compose, base, slot, existe, enUso, owner, veredicto, libre }] }`, donde
  `enUso = leaseIsLive(entry.lease)`, `owner = readMeta(path)?.owner ?? null`, `libre = veredicto !== "ajeno" && !enUso`.

**Qué hacer**

1. Tests primero: `groupPathProblem` (acepta el caso bueno; rechaza otro basename, otro padre, falta de `.worktrees`);
   `createWorktree` con `ruta` crea `<padre>/.worktrees/g1/repo` con slug `g1-repo` y compose `ragnar-g1-repo`;
   rechaza una `ruta` inválida sin registrar nada; el tope corta en la 4ª creación con el texto de arriba (y con
   `RAGNAR_MAX_WORKTREES_POR_REPO=1` en la 2ª); `adoptWorktree` no tiene tope; `reconcile` re-registra un worktree de
   grupo con `meta.json` y sin entrada, con slug `adoptedSlug`.
2. `worktree.js`: exportar `adoptedSlug`; `groupPathProblem`; `ruta` y tope en `createWorktree`; en `reconcileStore`
   aceptar también las carpetas de grupo de cada repo (slug `adoptedSlug(dir)`, `compose = composeName(slug)`); en
   `reposToReconcile`, para un worktree de grupo, sumar `path.join(dirname^3(worktree), basename(worktree))`.
3. `bin/ragnar.mjs`: `"ruta"` en los valores de `worktree-create`; la regla de `--name`/`--ruta`; el subcomando
   `worktree-list` en `COMMANDS`, `USAGE` y `handlers`. Tests de CLI en `dueno-cli.test.js` para los dos.
4. `plancheck.js`: aceptar también un worktree igual a `<dirname(repo)>/.worktrees/<grupo>/<basename(repo)>`;
   cambiar el texto del error a `... no está dentro de <repo>/.worktrees/ ni es <padre>/.worktrees/<grupo>/<nombre del repo>`.
   Tests en `plancheck.test.js` para el caso de grupo bueno y uno malo.

**Verificación** (hoy falla: `groupPathProblem` y `worktree-list` no existen):

```bash
node --no-warnings --test ragnar/lib/worktree.test.js ragnar/lib/dueno-cli.test.js ragnar/lib/plancheck.test.js
```

**Criterio de aceptación**

- [ ] `--ruta` solo acepta `<padre del repo>/.worktrees/<grupo>/<nombre del repo>`; cualquier otra ruta falla antes de
  tocar el registro o git.
- [ ] El slug y el compose de un worktree de grupo incluyen el grupo (`g1-repo`, `ragnar-g1-repo`): dos grupos del
  mismo repo no chocan.
- [ ] El tope cuenta solo las entradas del mismo repo, se evalúa bajo el lock y su error lista cada worktree con su
  dueño.
- [ ] `worktree-list` no escribe nada (ni registro ni `meta.json`) y sale 0 con el registro vacío (`worktrees: []`).
- [ ] Un worktree de grupo borrado a mano se purga y uno con `meta.json` sin entrada se re-registra.
- [ ] `plan-check` acepta el grupo y sigue rechazando `..` y rutas relativas.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 1 (registro y disco coinciden), 3 (USAGE y
  comentarios al día), 4 (tests que muerden), 5 (fuera de alcance).

**NO tocar:** `takePortSlot`/`releasePortSlot` (Fase 1), `dispatch.js`, `teardown.js`, `releaseWorktree` (Fase 3),
el formato de la sección `## Worktrees` (`WORKTREE_ENTRY_RE`, `plancheck.js:143`).

**Modelo:** `sonnet` — 6 archivos, CLI + lógica + validador que tienen que coincidir.

### Fase 3 — Compose desde el registro, release que conserva el dueño y `RAGNAR_AGENT`

- **Worktree:** `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/un-solo-tipo`
- **Grupo:** G3
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `ragnar/lib/worktree.js` (modificar)
  - `ragnar/lib/worktree.test.js` (modificar)
  - `ragnar/lib/dispatch.js` (modificar)
  - `ragnar/lib/dispatch.test.js` (modificar)
  - `ragnar/lib/teardown.js` (modificar)
  - `ragnar/lib/teardown.test.js` (modificar)
  - `ragnar/lib/dueno-cli.test.js` (modificar)
  - `ragnar/README.md` (modificar)

**Depende de:** Fase 2. Comprobar: `rg -q "export function adoptedSlug" ragnar/lib/worktree.js && rg -q "worktree-list" ragnar/bin/ragnar.mjs && echo OK`.

**Contexto que necesitas**

Con worktrees de grupo, muchos worktrees comparten basename (`.worktrees/pagos/KAINET`, `.worktrees/copy/KAINET`).
Hoy el proyecto compose se calcula del basename en dos lugares:

- `ragnar/lib/dispatch.js:820`: `const compose = composeName(path.basename(path.resolve(worktree)));` — se pasa a
  `buildPrompt` (`-p ${compose}`) y a `runHermes`, que lo pone en el env de Hermes (L645-650):

  ```js
  child = spawn(command, args, {
    cwd: worktree,
    env: { ...process.env, COMPOSE_PROJECT_NAME: compose },
    stdio: ["ignore", fd, fd],
    windowsHide: true,
  });
  ```
- `ragnar/lib/teardown.js:95-100`, usado en L213 para elegir qué proyecto bajar:

  ```js
  function ownComposeProject(worktree) {
    return composeName(path.basename(worktree));
  }
  ```

El registro (`<stateDir>/worktrees.json`) guarda `compose` en cada entrada (`createWorktree`/`adoptWorktree` lo
calculan con `composeName(slug)`); el agente no puede escribir ese archivo (vive en `stateDir`, fuera del worktree),
a diferencia de `meta.json`. `composeName(slug)` = `` `ragnar-${slug.toLowerCase().replace(/[^a-z0-9_-]/g, "-")}` ``.
`adoptedSlug(worktree)` está exportada desde la Fase 2.

`releaseWorktree` hoy (`ragnar/lib/worktree.js:771-791`), después de un teardown limpio, borra la entrada y el
`meta.json`:

```js
const store = createStore(stateDir);
withLockSync(stateDir, () => {
  store.remove(worktree);
  fs.rmSync(path.join(worktree, ".ragnar", "meta.json"), { force: true });
});
return warnings.length ? { released: true, warnings } : { released: true };
```

`writeOwner(worktree, owner)` (`worktree.js:655`) reescribe el `owner` de `meta.json` de forma atómica.
Tests que hoy afirman el comportamiento viejo: `ragnar/lib/dueno-cli.test.js:184` ("entry and meta.json gone") y los
de `releaseWorktree` en `ragnar/lib/worktree.test.js` (~L2350-2515).

El candado de `main` (lo instala la Fase 6, en el otro repo) bloquea `refs/heads/main` y `refs/heads/master` cuando el
proceso trae `RAGNAR_AGENT=1`; `MAIN_OK=1` es el permiso de Opus y Hermes nunca debe heredarlo.

`ragnar/README.md` documenta `worktree-create` (L28-45), `dispatch` (L60-75), el teardown (L110-130),
`worktree-adopt` (L175-190) y `worktree-release` (L190-200) con el modelo viejo (slot por worktree, release borra
`meta.json`).

**Interfaces**

- `releaseWorktree({ worktree, stateDir, teardown })` → mismo resultado que hoy; con teardown limpio deja la entrada
  y el `meta.json`, con `owner: null`.
- `teardown(...)` → mismo objeto; suma a `warnings` `el worktree no está en el registro con un compose válido; se baja el proyecto derivado de su ruta: <nombre>` cuando cae al respaldo.
- env de Hermes: `{ ...process.env (sin MAIN_OK), COMPOSE_PROJECT_NAME: compose, RAGNAR_AGENT: "1" }`.

**Qué hacer**

1. Tests primero: dos worktrees de grupo con el mismo basename y composes distintos en el registro → el teardown de
   uno baja solo su proyecto y deja el otro en `residual.containers` si vive dentro, o intacto si no; sin entrada,
   el teardown usa `composeName(adoptedSlug(worktree))` y avisa; una entrada con `compose: "otro"` (sin el prefijo
   `ragnar-`) cae al respaldo y avisa; `dispatch` usa `entry.compose` en el prompt y en `COMPOSE_PROJECT_NAME`; el env
   de Hermes trae `RAGNAR_AGENT=1` y no trae `MAIN_OK` aunque el proceso padre lo tenga; `releaseWorktree` limpio deja
   entrada y `meta.json` con `owner: null`; con teardown sucio no toca nada.
2. `teardown.js`: `ownComposeProject(worktree, stateDir)` lee la entrada (solo lectura, como `portsToWatch`), valida
   `/^ragnar-[a-z0-9_-]+$/` y si no, respaldo + aviso. Ajustar el comentario de L95-97.
3. `dispatch.js`: `compose = entry.compose` (la entrada ya se lee en ese bloque desde la Fase 1; si no tiene la forma
   válida, error `el registro no tiene un compose válido para <w>`); en `runHermes`, armar el env copiando
   `process.env`, borrando `MAIN_OK` y agregando `COMPOSE_PROJECT_NAME` y `RAGNAR_AGENT: "1"`. Ajustar el comentario
   de L813-815.
4. `worktree.js`: `releaseWorktree` pone `owner: null` con `writeOwner` dentro del mismo `withLockSync` y no borra
   nada. Actualizar su comentario (L771).
5. Actualizar `dueno-cli.test.js:184` y los tests de `releaseWorktree` al comportamiento nuevo.
6. `README.md`: `worktree-create` con `--ruta` y el tope; `worktree-list`; slot prestado por `dispatch`; compose desde
   el registro; `worktree-release` conserva `meta.json` y la entrada; `RAGNAR_AGENT=1`.

**Verificación** (hoy falla: el env no trae `RAGNAR_AGENT` y release borra `meta.json`):

```bash
node --no-warnings --test ragnar/lib/worktree.test.js ragnar/lib/dispatch.test.js ragnar/lib/teardown.test.js ragnar/lib/dueno-cli.test.js
```

**Criterio de aceptación**

- [ ] Ningún cálculo de compose en `dispatch.js` ni `teardown.js` usa `path.basename(worktree)` directo
  (`rg -n "composeName\(path.basename" ragnar/lib` no encuentra nada).
- [ ] Un teardown nunca baja el proyecto de otro worktree con el mismo basename.
- [ ] Un `compose` manipulado en el registro no hace bajar un proyecto ajeno al prefijo `ragnar-`.
- [ ] Hermes corre con `RAGNAR_AGENT=1` y sin `MAIN_OK`, en el primer lanzamiento y en el relanzamiento por 429.
- [ ] `worktree-release` deja la carpeta, `meta.json` (`owner: null`) y la entrada; un `worktree-adopt` posterior la
  toma sin re-registrarla.
- [ ] El README describe el modelo nuevo y ya no dice que release borra `meta.json` ni que el slot va con el worktree.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 1, 3 (comentarios de L95-97 y L813-815),
  4, 5.

**NO tocar:** `takePortSlot`/`releasePortSlot`, `acquireSlot`, `siblingsOf`, `removeWorktree`, `bin/ragnar.mjs`.

**Modelo:** `sonnet` — 8 archivos y una decisión de seguridad (qué proyecto compose se baja).

### Fase 4 — `worktrees.js` con un solo dueño, más la ola W2b

- **Worktree:** `C:/Users/TradeStars/.claude/.worktrees/sesiones`
- **Grupo:** G4
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `scripts/worktrees.js` (modificar)
  - `scripts/worktrees.test.js` (modificar)

**Depende de:** el commit de W2a. Comprobar: `git -C C:/Users/TradeStars/.claude/.worktrees/sesiones log --oneline | rg -q c132571 && echo OK`.

**Contexto que necesitas**

`scripts/worktrees.js` es un CLI CommonJS con tres subcomandos: `dueno`, `reclamar` y `limpiar`. La decisión nueva es
que el único dueño de un worktree es `.ragnar/meta.json` (lo maneja Ragnar con `ragnar dueno` y `ragnar
worktree-adopt`), así que `dueno`, `reclamar` y el archivo `<git-dir>/claude-owner.json` desaparecen y queda solo
`limpiar`. Hoy:

- `USAGE` (L16-22) lista los tres; `main` (L461-468) los despacha; `cmdDueno` (L114-121) y `cmdReclamar` (L123-141).
- `readOwner(worktree)` (L100-112) lee `meta.json` y si no hay, `claude-owner.json`; `classify` (L190-230) lo usa.
  Nuevo: solo `meta.json`; un `meta.json` que existe pero no se puede leer o parsear → `classify` lanza
  (`meta.json ilegible: <ruta>`) y el worktree cae a `errores` (C9).
- `worktree-release` de Ragnar ahora **conserva** `meta.json` y su entrada, con `owner: null` (ya no lo borra). La
  rama de `removeWorktree` (L308-319) con `item.ragnar && ctx.intoFolder` hace release, archiva y `git worktree
  remove`: sigue siendo correcta (la entrada que queda en el registro de Ragnar la purga su reconcile).

Ítems del ledger a cerrar (las líneas del ledger son de antes de W2a; búscalos por la función):

| Id | Dónde | Defecto | Arreglo |
|---|---|---|---|
| C7 | `takeLock` (L143-152) y el `finally` de `cmdLimpiar` (L456-458) | Dos procesos que ven el mismo lock viejo entran los dos, y el `finally` borra un lock ajeno | Lock con token: el dueño escribe un archivo `owner` con `<pid>-<hex aleatorio>` dentro de la carpeta del lock; tomar uno viejo = `renameSync` a un nombre aparte (solo un proceso gana) y borrar lo movido; soltar solo si el token del archivo es el propio |
| C8 | `takeLock`, entre `EEXIST` y `statSync` | El lock se suelta en ese hueco → `ENOENT` corta con exit 1 | Ante `ENOENT` en el `statSync`, reintentar el `mkdir` una vez |
| C10 | `mainBranchRef` (L182-188) | Con `main` y `master` gana `main` aunque el tronco sea `master` | Si existen las dos, usar la rama en la que está el checkout principal (`git -C <repo> symbolic-ref -q --short HEAD`) si es una de ellas; si no, `main` |
| C11 | `listEntries` (L234-236) | Repo inexistente → `spawnSync git ENOENT` que parece "no hay git" | `fs.existsSync(repo)` antes, con `no existe el repo: <ruta>` en `errores` |
| C13 | `parseArgs` (L42-54) | Flags desconocidos aceptados en silencio; horas negativas | Lista blanca de flags de `limpiar` (`repo`, `horas-inactivo`, `informe`, `aplicar`, `worktree`, `into`) → exit 2 con `Opción desconocida: --x`; `--horas-inactivo` negativo → exit 2 |
| C14 | `cmdLimpiar`, bucle de repos (L434-442) | No deduplica repos escritos con otra mayúscula o como ruta de un worktree | Deduplicar por `normalizePath` de la ruta del primer bloque de `git worktree list --porcelain` |
| C16 | `hasUnreachableReflogCommits` (L71) | El `try { statSync(logs/HEAD) } catch { return false }` sobra y traga cualquier error | Borrar la línea |
| C17 | `hasUnreachableReflogCommits` (L72-76) | `log -g` y `rev-list` con `maxBuffer` de 1 MB: reflog grande → `ENOBUFS` → `errores` para siempre | `rev-list ... -n 1` y `maxBuffer: 64 * 1024 * 1024` en el `log -g` (pasa la opción por `git()`/`gitOk()`) |
| C18 | `scripts/worktrees.test.js`, el test que usa `git worktree remove --force` | Choca con la regla global | Un repo nuevo por caso (`makeRepo()`), sin borrar worktrees con `--force` |
| C51 | `removeWorktree`, rama `ragnar && intoFolder` (L308-317) | Suelta y después archiva: si el archivo falla, pierde el dueño por un error ajeno | Archivar primero, soltar después |
| C52 | `removeWorktree` (L315-319) | Si `git worktree remove` falla tras archivar, cada reintento crea otra copia y el error no dice que ya se archivó | El error agrega `(ya archivado en <ruta>)`; un reintento con una copia igual (`runs` sin diferencias) no copia otra vez |
| C53 | `resolveTarget` (L246) | Compara `--show-toplevel` con `path.resolve`, sin `realpath`: junction o nombre 8.3 → exit 2 falso | Comparar `fs.realpathSync.native` de los dos lados |
| C54 | `scripts/worktrees.test.js`, `ragnarArchive` | Es un `const` declarado debajo de los tests que lo usan | Moverlo junto a los otros helpers |
| C55 | `scripts/worktrees.test.js`, test de C47 (b) | `liberadoBytes >= 0` pasa con casi cualquier código | Afirmar `liberadoBytes === 0` cuando no se borró nada, y `> 0` cuando sí |

Los tests corren el script con `spawnSync` y un `env` aislado que arma `setup()` (`WORKTREES_STATE_DIR`,
`WORKTREES_RAGNAR_STATE_DIR`, `RAGNAR_BIN` apuntando a un Ragnar falso). La suite tarda ~7 min.

**Interfaces**

- CLI: `worktrees.js limpiar [--repo <ruta>]... [--horas-inactivo 24] [--informe <archivo>] [--aplicar]` y
  `worktrees.js limpiar --worktree <ruta> [--into <ruta | rama>] [--informe <archivo>] [--aplicar]`. `dueno` y
  `reclamar` → exit 2 con `Subcomando desconocido: dueno` (el mensaje de `main` de hoy).
- El JSON de `limpiar` no cambia de forma.

**Qué hacer**

1. Tests primero, uno por ítem de la tabla y uno por cada subcomando borrado; borrar los tests de `dueno`,
   `reclamar` y `claude-owner.json`.
2. Borrar `cmdDueno`, `cmdReclamar`, sus líneas de `USAGE` y `main`, y la lectura de `claude-owner.json`. Actualizar
   el comentario de cabecera (L2-3).
3. Aplicar los arreglos de la tabla.

**Verificación** (hoy falla: `dueno` sale 0 y los tests nuevos de C7-C55 están rojos):

```bash
node --test scripts/worktrees.test.js 2>&1 | tail -8
```

**Criterio de aceptación**

- [ ] `rg -n "claude-owner|cmdDueno|cmdReclamar|reclamar" scripts/worktrees.js` no encuentra nada.
- [ ] Un `meta.json` corrupto lleva el worktree a `errores`, nunca a `borrables`.
- [ ] Dos `limpiar` a la vez sobre un lock viejo: entra uno solo y ninguno borra el lock del otro.
- [ ] `--aplicar` nunca borra un worktree con dueño vivo, con cambios o sin mergear (los tests de hoy siguen verdes).
- [ ] Ningún test usa `--force` ni `prune` (`rg -n -- "--force|prune" scripts/worktrees.test.js` solo encuentra
  opciones de `fs`).
- [ ] Ningún test toca `C:/Users/TradeStars/AppData/Local/hermes/ragnar/state/archive` real (su cantidad de entradas
  es la misma antes y después de la suite).
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 1 (lock), 3 (USAGE y comentarios), 4, 5.

**NO tocar:** `hooks/panel.js`, `archiveRuns`/`archiveSlug` salvo C52, el formato del informe JSON, cualquier otro
archivo.

**Modelo:** `sonnet` — 15 arreglos con criterio (lock, reflog, deduplicación) sobre un script de 480 líneas.

### Fase 5 — Hook `worktree-guard.js`: una sola puerta y `main` fuera del alcance de los subagentes

- **Worktree:** `C:/Users/TradeStars/.claude/.worktrees/sesiones`
- **Grupo:** G4
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `hooks/worktree-guard.js` (crear)
  - `hooks/worktree-guard.test.js` (crear)

**Depende de:** nada. Comprobar: `test ! -e hooks/worktree-guard.js && echo OK`.

**Contexto que necesitas**

Un hook `PreToolUse` de Claude Code recibe por stdin un JSON `{ tool_name, tool_input, cwd, session_id, agent_id?,
agent_type? }`. `agent_id` viene **solo** cuando el que llama es un subagente. Para negar, imprime en stdout:

```js
process.stdout.write(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: reason,
  },
}));
```

y sale 0. Para permitir, no imprime nada y sale 0. Molde: `hooks/agent-model-guard.js` (lee stdin con
`fs.readFileSync(0, "utf8")`, `JSON.parse` dentro de `try`, y ante cualquier error permite: un hook nunca bloquea
trabajo por romperse) y su test `hooks/agent-model-guard.test.js:17-27` (lanza el hook con `spawnSync(process.execPath,
[GUARD], { input: JSON.stringify(payload), env, encoding: "utf8" })` y parsea `hookSpecificOutput`).

Herramientas: `Bash` y `PowerShell` traen `tool_input.command` (string); `EnterWorktree` es el tool nativo de
worktrees de Claude Code.

Reglas:

1. `WORKTREE_GUARD=off` en el env → permite todo.
2. `tool_name === "EnterWorktree"` → niega, a cualquiera.
3. `Bash`/`PowerShell` con `git worktree add` en **posición de comando** → niega, a cualquiera. Posición de comando =
   inicio del string o después de `;`, `&&`, `||`, `|`, `(`, `$(`, salto de línea, con asignaciones `X=y ` opcionales
   delante. En PowerShell, `{` y `}` fuera de comillas también cortan (salvo `${…}`). También después de las palabras
   que preceden a un comando sin serlo: `if`, `then`, `elif`, `else`, `elseif`, `do`, `while`, `until`, `try`,
   `catch`, `trap`, `finally`, `!`, `{`, `}`, `time` y `command` (con sus opciones `-x`), `exec`, `env` (con sus opciones y sus
   asignaciones; `-u X` y `--unset X` se quedan con el nombre, y `-C <dir>`, `-C<dir>`, `--chdir <dir>` y `--chdir=<dir>`
   dejan el directorio desconocido) y, en PowerShell, una asignación `$x =` / `$x=`. Entre `git` y `worktree` puede haber `-C <dir>` (con
   comillas dobles, simples o sin), `-c k=v` y opciones `--x` / `--x=y`. `git.exe` cuenta como `git`. **No** niega
   textos que solo lo mencionan: `rg -n "git worktree add" docs/`, `echo 'git worktree add'`.
4. Solo con `agent_id` (subagente), en `Bash`/`PowerShell`:
   - el comando FIJA `MAIN_OK` → niega. Se lee el comando sin `"`, `'`, `` ` `` ni `\` y sin distinguir mayúsculas
     (`MAIN""_OK=1` y `MAIN\_OK=1` también fijan). Fijarlo = `MAIN_OK=` o `MAIN_OK+=` sin espacio antes del `=` (así
     asigna Bash, y `env $'MAIN_OK=1'` también); `env:MAIN_OK =` con o sin espacios (`$env:MAIN_OK = "1"`,
     `${env:MAIN_OK}=`); `export`/`declare`/`typeset`/`local`/`readonly` sobre `MAIN_OK` en posición de comando
     (inicio, tras un separador o `{`, tras `then`/`do`/`else`, o tras un `(` o `$(` que no sigue a una letra), salvo
     `declare`/`typeset`/`readonly`/`local` con `-p` antes del primer nombre (solo muestran; `export -p MAIN_OK` y
     `declare -x MAIN_OK -p` sí exportan y niegan), juzgando cada orden por separado;
     `Set-Item`/`si`/`New-Item`/`ni`/`Set-Content`/`sc`/`Add-Content`/`ac`/`Copy-Item`/`cpi`/`Move-Item`/`mi`/
     `Rename-Item`/`rni` sobre `env:MAIN_OK`; o `SetEnvironmentVariable(MAIN_OK`. Leerlo no niega: `rg MAIN_OK docs/`,
     `echo $MAIN_OK`, `[ "$MAIN_OK" = 1 ]`, `declare -p MAIN_OK`, `echo $env:MAIN_OK`, `Test-Path env:MAIN_OK`, y un
     `export`/`local`… que no está en posición de comando (`git commit -m "docs(local): explica MAIN_OK"`). Falsos
     positivos aceptados: un texto que contiene `MAIN_OK=` (`rg "MAIN_OK=1"`, `git commit -m "… MAIN_OK=1"`, un
     heredoc que escribe `MAIN_OK=1`);
   - las palabras de redirección (`2>&1`, `>/dev/null`, `2>`, `&>`, `>>`, `<`, y su destino si va separado) no
     cuentan como argumentos de git; una opción corta agrupada (`-Dq`, `-fB`) se lee letra por letra, como getopt: una
     letra que toma valor (`-m` de update-ref, `-o` de push, `-B` de checkout, `-C` de switch) se queda con el resto de
     la palabra (`-mmotivo`, `-oci.skip`, `-Bmain`) y solo si no queda nada toma la palabra siguiente. Una opción larga
     se reconoce también abreviada, como en git: un prefijo de una opción que la regla mira cuenta como esa opción
     (`--dele`, `--mirr`, `--stdi`, `--force-c`); `--merged` y `--contains` no son prefijos de nada que se mire;
   - en posición de comando (`main`/`master` sin distinguir mayúsculas, prefijo incluido: en Windows
     `REFS/HEADS/MAIN` es el mismo archivo que `refs/heads/main`): `git push` con `--all`, `--branches`, `--mirror` o
     `--no-verify` (saltaría el `pre-push`), con un refspec cuyo destino es `main`/`master` (`main`, `+main`, `HEAD:main`,
     `:main`, `refs/heads/main`, `heads/main`), el
     refspec `:` o un destino con `*` que, leído como patrón (`*` = cualquier texto, sin distinguir mayúsculas), cubre
     `refs/heads/main|master`, o `main|master` y `heads/main|master` si no empieza por `refs/` (`refs/heads/*`,
     `refs/heads/ma*`, `heads/*` y `refs/*`
     niegan; `refs/remotes/origin/*` y `refs/heads/x/*` permiten); `git fetch` y `git pull` con un
     refspec (los posicionales menos el remoto; el valor de `--depth 1`, `-j 4` y demás opciones con valor no es un
     posicional) `<src>:main` o con ese mismo destino `*`; `git update-ref` con
     `--stdin` o con `refs/heads/main|master`; `git branch` que
     borra (`-d`, `-D`, `--delete`) o renombra (`-m`, `-M`, `--move`) `main`/`master`, que copia (`-c`, `-C`,
     `--copy`) sobre ellas, o que fuerza (`-f`, `-F`, `--force`) con `main`/`master` como primer nombre
     (`branch -f feature main` permite); `git checkout -B main` y `git switch -C|--force-create main` → niega;
   - en posición de comando, juzgados por la rama actual de su directorio efectivo (niega si es `main` o `master`):
     `git merge|rebase|reset|pull|cherry-pick|revert|commit|am`, `git push` sin refspec (solo el remoto o nada: empuja
     la rama actual; con `--tags` y sin refspec empuja solo tags y no se juzga) o con el refspec `HEAD`/`@` (`HEAD` sin distinguir
     mayúsculas),
     `git branch -m|-M|--move <nombre>` con un solo nombre (renombra la actual) y `git update-ref [-m <motivo>] HEAD`.
     Directorio efectivo = el `-C <dir>` del comando, resuelto contra el directorio en que corre ese comando; ese
     directorio arranca en el `cwd` del input y sigue los `cd`, `pushd`, `Set-Location`, `sl`, `chdir` y
     `Push-Location` anteriores del mismo comando, en orden. En Bash, un `cd` dentro de `( … )` o `$( … )`, o en una
     parte unida por `|` o por un `&` suelto (corre en un subshell), no cambia el directorio de afuera. En los dos
     shells, el `&` de una redirección (`2>&1`, `>&`, `<&`, `&>`, `&>>`) no separa: la redirección queda dentro de su
     comando. Una lista son las partes unidas por `&&`, `||` o `|`; termina en `;`, en un `&` suelto o en un salto de
     línea, salvo el salto que sigue a `&&`, `||` o `|`, que la continúa. Desde el primer `||` de una lista, un comando
     se juzga en su directorio actual y en todos los directorios por los que pasó la lista: el de arranque, el de
     antes de cada `cd` y cada destino (niega si alguno está en main). Antes de ese `||`, solo en su directorio actual:
     `cd X && git commit` se juzga en `X`. Una línea `cd` del cuerpo de un heredoc es texto y no mueve el directorio,
     aunque el heredoc no tenga comillas; los `$(…)` de ese cuerpo sí corren. Bash traduce `/c/…` a `C:/…`;
     `~`, `~/x` y `~\x` son el home. Un destino que no se puede resolver (`$VAR`, `%VAR%`, `-`, `popd`, o una palabra que
     contiene un `$(…)`, como `cd "$(git rev-parse --show-toplevel)"`) deja el directorio desconocido y la regla
     permite. La sustitución de OTRA palabra no cuenta: `git -C "C:/The_Eyes" commit -m "$(cat <<'EOF' …)"` se juzga en
     `C:/The_Eyes`. La rama
     sale de `git -C <dir> symbolic-ref -q --short HEAD`, una vez por directorio (solo en estos casos; si falla,
     permite).

Mensajes (español, tú):
- worktrees: `Los worktrees se crean solo con Ragnar: node C:/Users/TradeStars/AppData/Local/hermes/ragnar/bin/ragnar.mjs worktree-create --repo <repo> --name <slug> (o --ruta <padre>/.worktrees/<grupo>/<repo>). Antes revisa si hay uno libre con worktree-list --repo <repo>.`
- `main`: `Un subagente no mueve main: eso lo hace Opus, con el OK del usuario. Deja tu trabajo commiteable en el worktree y repórtalo.`

**Interfaces**

- Entrada: el JSON de stdin descrito arriba. Salida: nada (permite) o el JSON de negación. Exit siempre 0.
- Exporta nada; se usa como proceso.

**Qué hacer**

1. Test primero, con casos que niegan y que permiten: `git worktree add x`, `git -C "C:/a b" worktree add --detach
   x main`, `git -c core.x=1 worktree add x`, `cd r && git worktree add x`, `FOO=1 git worktree add x`, `EnterWorktree`
   (niegan); `git worktree list`, `git worktree remove x`, `rg -n "git worktree add" docs`, `echo 'git worktree add'`,
   `WORKTREE_GUARD=off` con `git worktree add` (permiten); para subagente, `git push origin main`, `git push origin
   HEAD:main`, `MAIN_OK=1 git merge --ff-only abc`, `git update-ref refs/heads/main abc`, `git merge x` en un repo
   temporal parado en `main` (niegan); y lo mismo sin `agent_id` (permiten), `git commit` de un subagente en un
   worktree detached (permite), `git push origin feature` (permite); stdin que no es JSON (permite).
2. Escribir `hooks/worktree-guard.js` (CommonJS, `#!/usr/bin/env node`, cabecera con el por qué en 3-5 líneas).

**Verificación** (hoy falla: el archivo no existe):

```bash
node --test hooks/worktree-guard.test.js
```

**Criterio de aceptación**

- [ ] Niega `git worktree add` en todas sus formas de la lista y permite las menciones dentro de comillas o como
  argumento de otro comando.
- [ ] Niega `EnterWorktree` a cualquiera.
- [ ] Las reglas de `main` aplican solo con `agent_id`; Opus (sin `agent_id`) nunca recibe esas negaciones.
- [ ] Solo ejecuta git en el caso de la rama actual, y si git falla, permite.
- [ ] Cualquier excepción del hook → permite y sale 0.
- [ ] No escribe archivos ni logs.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 4 (cada regla con un caso que la tumba), 5.

**NO tocar:** `settings.json` (el registro lo hace Opus al cierre, con OK), `hooks/agent-model-guard.js`, cualquier
otro hook.

**Modelo:** `sonnet` — regex de posición de comando y casos borde que requieren criterio.

### Arreglo de la ronda 2 — Ragnar quita los enlaces antes de `git worktree remove`

Git for Windows 2.52 entra a una junction ignorada y vacía su destino, aunque esté fuera del worktree, y sale con exit 0
(reproducido el 2026-10-29). `scripts/worktrees.js` ya desenlaza; Ragnar llamado directo no. En `ragnar/lib/worktree.js`,
`removeWorktree` y la limpieza de `createWorktree` quitan primero los enlaces que git no trackea, como
`scripts/worktrees.js`: recorren sin entrar a un enlace, filtran los `120000` de `ls-files -s -z` solo si hay enlaces,
quitan el enlace y nunca su destino, y lo rehacen si el borrado falla. Si no se pudo recorrer, leer un enlace, leer el
índice o quitar un enlace, `git worktree remove` no corre. `dropMissingWorktree` no cambia: solo corre con la carpeta
ausente, así que no hay nada adentro donde entrar.

### Fase 6 — Candado de `main`: hook `reference-transaction` e instalador

- **Worktree:** `C:/Users/TradeStars/.claude/.worktrees/sesiones`
- **Grupo:** G4
- **Tipo:** backend
- **Ejecutor:** ragnar
- **Archivos:**
  - `scripts/main-lock.js` (crear)
  - `scripts/main-lock.test.js` (crear)

**Depende de:** nada. Comprobar: `test ! -e scripts/main-lock.js && echo OK`.

**Contexto que necesitas**

Git (≥ 2.28; la máquina tiene 2.52) ejecuta el hook `reference-transaction` en cada transacción de refs, tres veces:
con `$1` = `prepared`, `committed` o `aborted`. En `prepared` recibe por stdin una línea `<old> <new> <ref>` por ref, y
un exit ≠ 0 aborta la transacción (el commit, merge, reset o update-ref falla y la ref no se mueve). Git for Windows
corre los hooks con su `sh`. El directorio de hooks de un repo es el de su git-dir común (todos los worktrees del repo
lo comparten): `git -C <repo> rev-parse --git-common-dir` + `/hooks`. Si `git -C <repo> config --get core.hooksPath`
devuelve algo, git usa esa carpeta en su lugar.

Texto exacto del hook (LF, sin BOM). La segunda línea es la marca que identifica al hook como nuestro:

```sh
#!/bin/sh
# main-lock: managed by ~/.config/opencode/scripts/main-lock.js
# Only Opus moves main, with MAIN_OK=1 after the user's OK. Ragnar never does.
[ "$1" = prepared ] || { while read -r _; do :; done; exit 0; }
block=0
if [ "$RAGNAR_AGENT" = 1 ]; then block=1
elif [ -n "$CLAUDECODE" ] && [ "$MAIN_OK" != 1 ]; then block=1
fi
status=0
while read -r old new ref; do
  # Any case, prefix included: on Windows REFS/HEADS/MAIN is the same loose file as refs/heads/main.
  case "$ref" in
    [Rr][Ee][Ff][Ss]/[Hh][Ee][Aa][Dd][Ss]/[Mm][Aa][Ii][Nn]|[Rr][Ee][Ff][Ss]/[Hh][Ee][Aa][Dd][Ss]/[Mm][Aa][Ss][Tt][Ee][Rr])
      if [ "$block" = 1 ]; then
        echo "main-lock: $ref solo lo mueve Opus con el OK del usuario (MAIN_OK=1). Ragnar y los subagentes no." >&2
        status=1
      fi ;;
  esac
done
exit $status
```

El `while read` vacía stdin con un builtin (sin crear procesos) para que git nunca reciba un pipe roto.

`reference-transaction` no ve el main remoto. Por eso el instalador escribe también un hook `pre-push`: git le pasa por
stdin una línea `<local ref> <local sha> <remote ref> <remote sha>` por ref y un exit ≠ 0 cancela todo el push. Cubre
cualquier grafía del comando, `--mirror`, `--all` y `--delete`, porque lee la ref ya resuelta. Texto exacto (LF, sin BOM):

```sh
#!/bin/sh
# main-lock: managed by ~/.config/opencode/scripts/main-lock.js
# Only Opus pushes main, with MAIN_OK=1 after the user's OK. Ragnar never does.
block=0
if [ "$RAGNAR_AGENT" = 1 ]; then block=1
elif [ -n "$CLAUDECODE" ] && [ "$MAIN_OK" != 1 ]; then block=1
fi
status=0
while read -r local_ref local_sha remote_ref remote_sha; do
  # Any case: a remote on Windows reads REFS/HEADS/MAIN as refs/heads/main.
  case "$remote_ref" in
    [Rr][Ee][Ff][Ss]/[Hh][Ee][Aa][Dd][Ss]/[Mm][Aa][Ii][Nn]|[Rr][Ee][Ff][Ss]/[Hh][Ee][Aa][Dd][Ss]/[Mm][Aa][Ss][Tt][Ee][Rr])
      if [ "$block" = 1 ]; then
        echo "main-lock: push a $remote_ref solo lo hace Opus con el OK del usuario (MAIN_OK=1). Ragnar y los subagentes no." >&2
        status=1
      fi ;;
  esac
done
exit $status
```

`git push --no-verify` no corre el `pre-push`: lo niega el guard a los subagentes (Fase 5, regla 4).

`git pack-refs --all` y el pack-refs de `git gc` mandan `refs/heads/main` en la transacción, así que con `CLAUDECODE`
y sin `MAIN_OK=1` fallan (exit 128) y main queda intacto: falla cerrado, a propósito. Se corren con `MAIN_OK=1` o desde
la terminal del usuario. Ignorar las líneas que no mueven la ref abriría un hueco: un `branch -D main` con main
empaquetado se ve igual. Un `git gc --auto` imprime `fatal: ref updates aborted by hook` y sigue con exit 0: ese
`fatal` no es un fallo del commit que lo disparó.

CLI CommonJS, mismo estilo que `scripts/worktrees.js` (`ExitError(code, message)`, un JSON por stdout, mensajes en
español):

- `main-lock.js instalar --repo <ruta>`: con `core.hooksPath` definido → exit 3, nada escrito,
  `{ "instalado": false, "motivo": "core.hooksPath=<valor>: no instalo; pregúntale al usuario" }`. Si ya existe un
  `reference-transaction` sin la marca → exit 3, intacto, `motivo: "ya hay un reference-transaction ajeno en <ruta>"`.
  Lo mismo con un `pre-push` sin la marca (`motivo: "ya hay un pre-push ajeno en <ruta>"`; Git LFS instala uno). Mira
  los dos ANTES de escribir: con cualquiera ajeno no escribe ninguno. Con la marca o sin archivo → escribe los dos (modo
  `0o755`) y sale 0 con `{ "instalado": true, "ruta": "<reference-transaction>", "rutaPrePush": "<pre-push>" }`.
- `main-lock.js desinstalar --repo <ruta>`: borra cada archivo solo si tiene la marca; exit 0 con
  `{ "desinstalado": true|false }` (`true` si borró al menos uno).
- `main-lock.js estado --repo <ruta>`: `{ "instalado": bool, "ruta", "rutaPrePush", "hooksPath": <valor o null> }`, exit 0.
  `instalado` es `true` solo si los dos hooks son nuestros; con uno solo, `false`, e `instalar` completa el que falta.
- `--repo` que no existe o no es un repo git → exit 2.

**Interfaces**

- Las tres líneas de CLI de arriba. El hook lee solo `RAGNAR_AGENT`, `CLAUDECODE` y `MAIN_OK`.

**Qué hacer**

1. Test primero, sobre repos temporales en `os.tmpdir()` con `main` y un commit. Cada `git` del test arma su env desde
   `process.env` **borrando** `CLAUDECODE`, `MAIN_OK` y `RAGNAR_AGENT`, y agrega solo lo que el caso pide. Casos:
   `git update-ref refs/heads/main <sha>` con `RAGNAR_AGENT=1` → falla y la ref no se mueve; con
   `RAGNAR_AGENT=1 MAIN_OK=1` → falla; con `CLAUDECODE=1` → falla; con `CLAUDECODE=1 MAIN_OK=1` → pasa; sin nada →
   pasa; `refs/heads/master` igual que `main`; `refs/heads/otra` con `CLAUDECODE=1` → pasa; `git commit` en `main` con
   `CLAUDECODE=1` → falla; un commit en un worktree detached del mismo repo con `CLAUDECODE=1` → pasa; instalar dos
   veces → igual; `core.hooksPath` → exit 3 sin escribir; hook ajeno → exit 3 intacto; desinstalar uno ajeno → no lo
   borra; `--repo` inexistente → exit 2.
2. Escribir `scripts/main-lock.js` con el hook embebido tal cual.

**Verificación** (hoy falla: el archivo no existe):

```bash
node --test scripts/main-lock.test.js
```

**Criterio de aceptación**

- [ ] `refs/heads/main` y `refs/heads/master` no se mueven con `RAGNAR_AGENT=1` (con o sin `MAIN_OK`) ni con
  `CLAUDECODE` sin `MAIN_OK=1`.
- [ ] Opus con `MAIN_OK=1` y el usuario en su terminal (sin `CLAUDECODE`) sí mueven `main`.
- [ ] Las demás refs y los worktrees detached no se ven afectados.
- [ ] Con `core.hooksPath` o un hook ajeno no escribe nada y sale 3.
- [ ] Desinstalar nunca borra un hook sin la marca.
- [ ] Ningún test toca un repo real.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 4 (control negativo: el caso que debe pasar
  pasa), 5.

**NO tocar:** los repos reales (instalar es un paso del cierre, con OK), `scripts/worktrees.js`, cualquier hook de
Claude Code.

**Modelo:** `sonnet` — script de shell + instalador + tests de git con env controlado.

### Fase 7 — `ragnar-fase.md` con el modelo nuevo

- **Worktree:** `C:/Users/TradeStars/.claude/.worktrees/sesiones`
- **Grupo:** G5
- **Tipo:** docs
- **Ejecutor:** ragnar
- **Archivos:**
  - `commands/ragnar-fase.md` (modificar)

**Depende de:** Fases 4, 5 y 6 (para que lo descrito exista). Comprobar:
`test -e hooks/worktree-guard.js && test -e scripts/main-lock.js && ! rg -q cmdReclamar scripts/worktrees.js && echo OK`.

**Contexto que necesitas**

`commands/ragnar-fase.md` es la skill que ejecuta un plan con Ragnar (`$R` =
`node C:/Users/TradeStars/AppData/Local/hermes/ragnar/bin/ragnar.mjs`). Describe el modelo viejo. El modelo nuevo:

- **Dueño:** solo `.ragnar/meta.json`. Se consulta con `$R dueno --worktree <w>` (veredicto `propio`, `ajeno` o
  `huerfano`; sale 2 si el worktree no tiene `meta.json`). `worktrees.js dueno` y `worktrees.js reclamar` ya no
  existen. Un worktree sin `meta.json` es viejo: se para y se le pregunta al usuario antes de adoptarlo.
- **Slot:** `worktree-create` y `worktree-adopt` no toman slot. `dispatch` lo pide al lanzar y lo suelta al terminar;
  si no hay, sale 1 con `{ "error": "no hay slots de puertos libres: <ruta> (pid <p>), ..." }` → parar y decirle al
  usuario quién los tiene. No existe la regla "el slot se retiene mientras dura el trabajo" ni hace falta soltar antes
  de esperar el OK.
- **Crear:** antes de `$R worktree-create`, `$R worktree-list --repo <repo>`: si hay uno `libre: true` y limpio, se
  propone reutilizarlo. `worktree-create` acepta `--name <slug>` (`<repo>/.worktrees/<slug>`) o `--ruta
  <padre>/.worktrees/<grupo>/<repo>`; tope de 3 por repo (`RAGNAR_MAX_WORKTREES_POR_REPO`). Nunca `git worktree add`,
  `EnterWorktree` ni `using-git-worktrees` (el hook `worktree-guard.js` los niega).
- **Plan con dos repos:** cada fase dice su worktree; se despacha al worktree del repo de la fase, con `--plan` relativo
  a ese worktree.
- **`main`:** solo Opus, tras el OK del usuario en sus palabras: `MAIN_OK=1 git -C <repo> merge --ff-only <sha>`. Sin
  `MAIN_OK=1` el candado `reference-transaction` (si está instalado) lo rechaza. Ragnar y los subagentes nunca.
- **Cierre:** después del FF y el push, `$R worktree-release --worktree <w>` (teardown + `owner: null`; conserva la
  carpeta, `meta.json` y la entrada) y el worktree queda para reutilizar. No se borra: borrar es solo
  `/limpiar-worktrees`. Mientras espera el OK, el worktree sigue siendo de esta sesión (no se suelta antes).
- **Ronda de arreglo pedida por el usuario durante la espera del OK (C49):** es el intento K+1 de la última fase
  cuyo `Archivos` cubre el cambio, con `--fase <esa fase> --intento K+1`; el intento K queda `pasó` en su registro y el
  K+1 se registra según §9; los 3 fallos de §7 se cuentan desde K+1; si el cambio no cabe en el `Archivos` de una sola
  fase, se le pregunta al usuario. Después, otra vez los pasos 1-2 de §11 sobre el diff nuevo y el OK.

Secciones a reescribir (números de línea de hoy): §1 L38-42 (dueño); §2 L44-63 (worktree de desarrollo); §3 L67-70
(un worktree por repo de la fase); §5 L125-136 (slot retenido y "adopt de un worktree ya soltado"); §9 (excepción de
C49); §11 L233-243 (paso 3, soltar antes del OK) y L245-288 (paso 5, borrar con dry run y archivado manual 5b →
reemplazar por el release que conserva); §12 L296-301 y L350-355; Rules L369-371.

**Interfaces:** ninguna de código.

**Qué hacer**

1. Reescribir esas secciones con el modelo de arriba, en inglés, el mismo tono y nivel de detalle del archivo.
2. Quitar toda mención de `reclamar`, `claude-owner.json`, `worktrees.js dueno`, `git worktree add` (salvo para
   prohibirlo) y del archivado manual.

**Verificación** (hoy falla: el archivo todavía nombra `reclamar`):

```bash
f=commands/ragnar-fase.md; ! rg -q "reclamar|claude-owner|worktrees\.js dueno|Manual archive" $f && rg -q "worktree-list" $f && rg -q "MAIN_OK=1" $f && rg -q "intento K\+1|K\+1" $f && rg -q "limpiar-worktrees" $f && echo OK
```

**Criterio de aceptación**

- [ ] Ningún paso pide soltar el slot antes del OK ni retenerlo entre fases.
- [ ] El FF de `main` lleva `MAIN_OK=1` y solo después del OK del usuario.
- [ ] El cierre conserva el worktree con `worktree-release`; nada lo borra salvo `/limpiar-worktrees`.
- [ ] La excepción de C49 está en §9 y §7 cuenta desde K+1.
- [ ] Un worktree sin `meta.json` → parar y preguntar; nunca adoptar sin OK.
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 1 (las secciones que se citan entre sí siguen
  coincidiendo), 3, 5.

**NO tocar:** el resto de `commands/ragnar-fase.md` (veredicto §4, fallos §6-§8, conexión §10), cualquier otro archivo.

**Modelo:** `sonnet` — reescritura de varias secciones que se citan entre sí.

### Fase 8 — `plan-fases.md`, `planning-and-execution.md` y la skill `/limpiar-worktrees`

- **Worktree:** `C:/Users/TradeStars/.claude/.worktrees/sesiones`
- **Grupo:** G5
- **Tipo:** docs
- **Ejecutor:** ragnar
- **Archivos:**
  - `commands/plan-fases.md` (modificar)
  - `docs/planning-and-execution.md` (modificar)
  - `commands/limpiar-worktrees.md` (crear)

**Depende de:** Fases 4, 5 y 6. Comprobar: el mismo comando de la Fase 7.

**Contexto que necesitas**

El modelo nuevo es el de la Fase 7 (dueño solo en `meta.json` con `$R dueno`; slot prestado por `dispatch`;
`worktree-list` antes de crear; `--name` o `--ruta` por grupo; tope 3 por repo; `main` solo Opus con `MAIN_OK=1` tras
el OK; al cierre `worktree-release` conserva el worktree; borrar es solo `/limpiar-worktrees`), con `$R` =
`node C:/Users/TradeStars/AppData/Local/hermes/ragnar/bin/ragnar.mjs`.

- `commands/plan-fases.md` L33-37: el chequeo de dueño usa `worktrees.js dueno` y menciona `claude-owner.json` →
  pasa a `$R dueno` (sale 2 sin `meta.json`: parar y preguntar). En la descripción de `## Worktrees` (L41-48) sumar
  la forma de grupo: ``- `<repo>` → `<padre del repo>/.worktrees/<grupo>/<nombre del repo>` (nuevo, base `main`)``, y
  que antes de proponer un `nuevo` se mira `$R worktree-list --repo <repo>` por uno libre.
- `docs/planning-and-execution.md` L49-56 (modo `clasico`): hoy crea con `git worktree add --detach` y reclama con
  `worktrees.js reclamar` → en los dos modos el worktree se crea con `$R worktree-create` y se adopta con
  `$R worktree-adopt`; en `clasico`, al cierre, `$R worktree-release`. L66-73 (modo `hermes`): quitar la regla del slot
  retenido y el `reclamar`; el slot lo presta `dispatch`. L74-77 (se conserva y reutiliza; solo `/limpiar-worktrees`
  borra) queda y se ajusta.
- `commands/limpiar-worktrees.md` (nuevo): skill manual. Frontmatter como `commands/harness.md`:

  ```
  ---
  description: Find idle worktrees and delete the ones that are merged and unowned, only with the user's OK
  argument-hint: [--repo <ruta>]...
  ---
  ```

  Pasos que tiene que pedir, en inglés:
  1. Informe sin borrar: `node C:/Users/TradeStars/.claude/scripts/worktrees.js limpiar [--repo <r>]...` (sin
     `--repo` lee `~/.config/opencode/worktrees-repos.json`). Mostrar `borrables`, `conservados` (con `razon`) y `errores`.
  2. Preguntar UNA vez cuáles borrar. Sin OK en palabras del usuario no se borra nada.
  3. Con OK: `node C:/Users/TradeStars/.claude/scripts/worktrees.js limpiar --worktree <w> --aplicar`, uno por uno;
     respuesta `{ "omitido": "otra limpieza en curso" }` = reintentar más tarde, no es un rechazo.
  4. Después: `$R worktree-list` y, para los que sobrevivieron sin `meta.json`, proponer `$R worktree-adopt --worktree
     <w>` (con OK).
  5. Nunca `git worktree remove --force` ni `git worktree prune`; nunca tocar un worktree `ajeno`, con cambios o sin
     mergear; nada corre en segundo plano.

**Interfaces:** ninguna de código.

**Qué hacer**

1. Editar las líneas citadas de `commands/plan-fases.md` y `docs/planning-and-execution.md`.
2. Crear `commands/limpiar-worktrees.md` con el frontmatter y los 5 pasos.

**Verificación** (hoy falla: los dos archivos nombran `reclamar`/`claude-owner` y la skill no existe):

```bash
! rg -q "reclamar|claude-owner|worktrees\.js dueno|git worktree add --detach" commands/plan-fases.md docs/planning-and-execution.md && rg -q "worktree-list" commands/plan-fases.md && rg -q "MAIN_OK=1|worktree-release" docs/planning-and-execution.md && rg -q "^description:" commands/limpiar-worktrees.md && rg -q -- "--aplicar" commands/limpiar-worktrees.md && echo OK
```

**Criterio de aceptación**

- [ ] Los dos modos (`hermes` y `clasico`) crean y adoptan worktrees solo con Ragnar.
- [ ] La skill nunca borra sin un OK explícito y nunca corre sola.
- [ ] La forma de grupo de `## Worktrees` aparece igual que la acepta `plan-check` (Fase 2).
- [ ] Puntos de `~/.config/opencode/instructions/fallas-recurrentes.md` que aplican: 1, 3, 5.

**NO tocar:** `CLAUDE.md` y `settings.json` (los edita Opus en el checkout principal, al cierre), `commands/ragnar-fase.md`
(Fase 7), cualquier otro archivo.

**Modelo:** `sonnet` — tres documentos que tienen que contar el mismo modelo.
