# Plan — menos rondas de arreglo (sonnet y Ragnar)

**Objetivo.** Que cada ronda de arreglo cierre lo que promete: que no rompa otra cosa, que no deje el hallazgo a medias
y que la revisión de la ronda siguiente mire lo que cambió, sin re-juzgar todo. El resultado tiene que seguir saliendo
limpio, Minor incluidos. Aplica igual al flujo con subagentes (sonnet) y al de Ragnar (Hermes + deepseek-v4-flash).

## Decisiones cerradas

1. **Diagnóstico medido** (Atenea, oct 2026, 10 ledgers, 174 hallazgos de la ronda 2 en adelante; reportes en
   `C:/Users/TradeStars/.superpowers/diagnosing-superpowers/atenea-rondas/analisis-ledgers.md` y `analisis-costos.md`):
   - De los 113 hallazgos decisivos, el 45% (51) son regresiones del arreglo anterior. Otro 19% (22) es el mismo
     hallazgo sin cerrar, y solo el 35% (40) es algo que la revisión no vio.
   - El 31% del total son rondas que la regla no pedía: minor-loop (20%) y alcance (11%).
   - Lo más caro son los judgment-day de compuerta: ADM gate B llegó a 8 rondas, PAN gate 2 a 6 y ADC gate C a 5.
   - Arreglo más re-revisión es el 18,7% del gasto de agentes, y el 25,6% contando los jueces. Un despacho de arreglo
     cuesta 2,16M eq, contra 1,20M de un implementador.
2. **Las rondas por Minor se quedan.** Las autoriza el usuario porque quiere que el resultado salga limpio, sin ningún
   error, y eso no se toca: el plan no bloquea ni restringe ninguna ronda por severidad. Lo que falla es el
   *resultado* de cada ronda, sea Critical o Minor: genera fallas nuevas o no resuelve el hallazgo. Ahí va todo el
   refuerzo (palabras del usuario, 2026-10-26).
3. **Contrato de arreglo único**, en el archivo `~/.config/opencode/instructions/contrato-arreglo.md`. Lo llevan todos los despachos de
   arreglo: ronda de SDD, ola del bloque, arreglo de judgment-day y escalada. Ragnar recibe las mismas reglas en
   `SOUL.md`. El contrato pide:
   - un test que reproduzca el hallazgo, visto en rojo antes de arreglar;
   - un commit por hallazgo;
   - los tests relacionados de cada archivo tocado, después de cada commit;
   - no tocar nada fuera del hallazgo;
   - revisar todas las plataformas y temas del plan.
4. **Se elimina la regla de `jd-fix-agent`** "si arreglas un patrón en un archivo, arréglalo en TODOS los archivos". Hoy
   saca al arreglo fuera del diff juzgado y multiplica las regresiones. Un mismo patrón en otro archivo se reporta, no se
   arregla.
5. **Re-revisión acotada desde la ronda 2.** Se revisa solo el diff del arreglo (`git diff <sha antes>..<sha después>`)
   y se comprueba que cada hallazgo anterior cerró con su test. Un hallazgo nuevo fuera de ese diff se anota y se
   arregla igual, en la ronda siguiente o en la ola del bloque: nada queda abierto al cerrar. Lo que se corta es que
   cada ronda vuelva a leer todo el rango: eso abría hallazgos de "alcance" sin fin (el 11%).
6. **judgment-day:**
   - la ronda 1 juzga el objetivo completo;
   - desde la ronda 2 se aplica la decisión 5;
   - si después de 3 rondas siguen hallazgos confirmados, no se lanza otra ronda a ciegas. Opus hace la causa raíz de
     lo que queda y te la presenta, y tú decides si seguir. Esto ya pasaba en la práctica (ADM:336, 368, 376); ahora va
     con diagnóstico en lugar de "¿otra ronda?".
7. **Hallazgo que sobrevive una ronda.** No se reanuda al implementador. Opus busca la causa raíz
   (`systematic-debugging`) y escribe él mismo el brief de la ronda siguiente. Esto pisa el "rondas 1-3
   reanudan al implementador" del plugin superpowers. El plugin no se edita: vive en `plugins/cache` y se pisa al
   actualizar.
8. **Lista de fallas recurrentes** en `~/.config/opencode/instructions/fallas-recurrentes.md`, con los cinco tipos medidos en Atenea. La
   usan el implementador en su auto-chequeo y el revisor en cada diff. Ataca el 35% que la revisión no vio.
9. **Se fuerza con hook, no con texto.** `hooks/agent-model-guard.js`, que ya está registrado, rechaza un despacho de
   arreglo que no abre con la cabecera del contrato. Es lo único que rechaza: no mira severidades ni cuenta rondas.

   Vigila también `SendMessage`, porque SDD hace las rondas 1-3 reanudando al implementador por ahí. Para eso hay que
   sumar `SendMessage` al matcher de `settings.json`. Ese archivo tiene cambios tuyos sin commitear: se edita, pero no
   se commitea.
10. **Las versiones estacionadas de Ragnar se editan igual que las vigentes**:
    - `~/.config/opencode/ragnar-pendiente/docs/planning-and-execution.md`;
    - `~/.config/opencode/ragnar-pendiente/commands/plan-fases.md`;
    - `~/.config/opencode/ragnar-pendiente/commands/ragnar-fase.md`.

    Si no, encender Ragnar pisaría estos arreglos. Ragnar **no se enciende** en este plan.
11. **`SOUL.md` se cambia en el worktree `harness-c-int`** de Hermes, con commit libre dentro del worktree y sin tocar
    `main`. El SHA final que usará el script de encendido pasa a ser el nuevo HEAD de `-int`.
12. **Commits en `~/.claude` (`main`).** Se hacen solo con tu OK y solo con los archivos de este plan. Nunca entran
    `CLAUDE.md`, `settings.json`, `output-styles/` ni `plugins/`, que tienen cambios tuyos.
13. **El brief de Opus es parte del arreglo, y donde más se rompe.** Medido en el gate B de ADM y en PAN:
    - el brief de la ronda 1 mandó intersectar la selección con las filas actuales, y en la ronda 3 apareció
      "0 seleccionados" junto a los resultados;
    - el de la ronda 7 mandó conservar el último valor de la barra al salir, y un segundo lote arrancó lleno y se
      vació al revés;
    - en PAN, el ruling de m2 dejó pantallas atascadas en Android.

    En los tres casos el sonnet ejecutó fiel un diseño que no se había contrastado con lo que comparte ese estado. Los
    briefs dicen bien qué cambiar y no miran qué más depende de eso. Antes de despachar cualquier arreglo, Opus hace
    para cada hallazgo:
    - la causa raíz leída en el código;
    - el radio de impacto: quién más lee o escribe ese estado o función, buscado con `rg`;
    - una sección `## Must keep working` con un escenario por línea, que se vuelve test;
    - el diseño, recorrido contra cada uno de esos escenarios antes de escribirlo.

    Los hallazgos que comparten estado o archivo se diseñan juntos, como un solo ítem. Si el diseño prescrito rompe un
    escenario, el sonnet se detiene y lo reporta, sin improvisar otro diseño. La búsqueda de lectores y escritores se
    puede delegar a un explorador barato; el diseño, nunca. El hook exige la sección `## Must keep working` en todo
    despacho de arreglo (palabras del usuario, 2026-10-26: "la falla está en el plan de arreglos que le da Opus a los
    sonnet").

14. **El revisor entrega el arreglo, no solo la rotura.** Cada Critical o Important trae su causa raíz (archivo:línea),
    el arreglo que el revisor propone y lo que ese arreglo podría romper. Un Minor trae el arreglo en una línea. El
    diseño sigue siendo de Opus (Parte A); la propuesta del revisor es su primer insumo. Va en una sección nueva del
    contrato, `## Reviewer`, y cada despacho de revisión pasa la ruta del contrato.

15. **El plan de arreglo se revisa antes de que alguien lo implemente** (Parte A, paso 7). Opus le devuelve el brief al
    revisor que encontró los hallazgos (`SendMessage`, con un summary que empieza con `Review:`). Si los hallazgos
    vienen de varios revisores, va a un revisor opus nuevo. El revisor responde tres cosas:
    - si cada ítem cierra su hallazgo;
    - qué rompe el diseño;
    - qué salida de una decisión falta en `## Must keep working`.

    Solo cuando responde `aprobado`, el brief lleva en su cabecera la línea `Plan revisado: aprobado (<revisor>)` y se
    despacha. El hook niega un despacho de arreglo sin esa línea, en el prompt o en el brief .md que el prompt nombra.
    Por qué: las dos rondas extra de esta sesión ya estaban en el brief. La regresión de la ronda 1 de la F2 estaba en el
    código del tokenizador pegado ahí, y los H1/H2 de la F5 estaban en la frase prescrita. El revisor las encontró
    leyendo un diff que repetía el brief (palabras del usuario, 2026-10-26: "opus no arma un plan para solucionar las
    fallas que encontró la ronda, porque si él hace eso [...] debe de darse cuenta que eso daña alguna otra cosa").

16. **Cada salida de una decisión nueva es un escenario** (Parte A, paso 3). Si el arreglo introduce una pregunta al
    usuario, un modo, una condición o un respaldo, cada salida es una línea de `## Must keep working`:
    - el sí y el no;
    - la primera ronda y las siguientes;
    - el archivo trackeado y el que no lo está.

    Lo aprobó el usuario el 2026-10-26.

17. **Ragnar.** Un reintento de Ragnar no pasa por la revisión del plan: Opus ya verifica cada intento, y casi todas sus
    causas son un comando que falla. Una causa `repetido` sí pasa por un revisor opus antes del siguiente intento, porque
    ahí el feedback es un diseño.

## Restricciones globales

- **Idioma.** Los artefactos (docs del harness, código del hook, mensajes de commit) van en inglés, como los archivos
  vecinos. `SOUL.md` y los mensajes del hook que ve el orquestador van en español latino con tú, nunca voseo.
- **Finales de línea.** `commands/plan-fases.md` y `docs/planning-and-execution.md` vigentes están en CRLF; `SOUL.md`
  también. Los estacionados y el resto están en LF. Cada edición conserva el final de línea del archivo:
  verifícalo con `file <ruta>` antes y después.
- **TDD estricto** para el hook: test primero, visto en rojo.
- **No tocar:**
  - `plugins/`;
  - `settings.json`, salvo la línea del matcher en F2;
  - `CLAUDE.md`;
  - `output-styles/`;
  - el `main` de Hermes;
  - `hooks/routing-map.js`.
- **Nunca** `git add -A` ni `git add .` en `~/.claude`: solo rutas explícitas.

## Verificación por niveles

- **Por fase:** el comando de `Verificación` de la fase y nada más.
- **Por bloque**, una vez al final:
  - `node C:/Users/TradeStars/.claude/hooks/agent-model-guard.test.js`;
  - `node C:/Users/TradeStars/.claude/hooks/fix-round-rules.test.js`;
  - `node C:/Users/TradeStars/.claude/hooks/unit.test.js`;
  - el `plan-check` del ejemplo de `plan-fases` estacionado (comando en F4).
- **Final:** la revisión final de Opus sobre el diff completo de los dos repos, contra las decisiones 1-12.
- Ningún archivo de este plan obliga a correr la suite completa de un proyecto.

## Bloques

- **B1 — Rondas** (F1-F8). No lleva 🔒: no toca auth, dinero, PII ni permisos, así que no lleva judgment-day.
  - Compuerta: los comandos de bloque, después una ola única para los Minor diferidos y después la revisión final.

## Revisión

Las fases F1, F3, F4 y F6 son transcripción de texto pegado aquí. Su revisión la hace Opus en persona: lee el diff contra
el texto de la fase, sin subagente revisor. Así se aplica la lección del diagnóstico: no se paga un revisor completo
por copiar texto.

F2 (código del hook), F5 (judgment-day, tres archivos que deben coincidir) y F7 (contrato + hook vivo) llevan un revisor `opus` cada una. F8 es transcripción de texto exacto: la revisa Opus en persona.

Todo hallazgo se arregla **ya con el contrato de F1**: Critical, Important y spec dentro de la fase, y Minor según
autorices.

## Orden

F1 → F2 → (F3 ∥ F4 ∥ F5) → F6 → F7 → F8 (agregadas el 2026-10-26, decisiones 14-17). F1 va primero porque todas las demás citan sus dos archivos. F2 va antes del resto
porque desde ahí el hook ya vigila las rondas de arreglo del propio plan.

- **Fase que se puede entregar sola:** F1. Con solo los dos documentos, Opus ya puede pegar el contrato a mano en
  cada arreglo.
- **Fase más riesgosa:** F2. Es un hook PreToolUse sobre cada despacho de agente: un falso positivo bloquea trabajo
  legítimo. Por eso falla abierto y su regex está cubierta por tests de falsos positivos.

## Cobertura del pedido

| Pedido del usuario | Fase(s) |
|---|---|
| Que el arreglo no genere fallas nuevas (regresión, 45%) | F1, F2, F3, F5, F6 |
| Que el arreglo resuelva el problema a la primera (repetido, 19%) | F1, F3, F5, F6 |
| Captar más errores en una sola ronda (lo que la revisión no ve, 35%) | F1 (`fallas-recurrentes.md`), F3, F4 |
| Gastar menos tokens del límite semanal (re-juicio del rango completo, judgment-day de 8 rondas) | F3, F5 |
| Que las mismas fallas no aparezcan con Hermes / Ragnar | F3 y F4 (estacionados), F6 |
| El resultado sigue saliendo limpio, Minor incluidos | todas: ninguna fase restringe rondas por severidad |

---

## Fase 1 — Contrato de arreglo y lista de fallas recurrentes

1. **Archivos**
   - `C:/Users/TradeStars/.claude/docs/contrato-arreglo.md` — crear
   - `C:/Users/TradeStars/.claude/docs/fallas-recurrentes.md` — crear
2. **Depende de:** nada. Comprobación: `test ! -e C:/Users/TradeStars/.claude/docs/contrato-arreglo.md && echo libre`.
3. **Contexto que necesitas.** Los dos archivos se crean con el contenido exacto de abajo, en LF.

   **Interfaces.** El hook de F2 busca dos cosas en el prompt:
   - el texto literal `contrato-arreglo.md`;
   - la línea `Severidades: C=<n> I=<n> M=<n>`.

   La cabecera del contrato tiene que mostrar exactamente ese formato. Las severidades no deciden nada: sirven para
   que el ledger y la medición sepan qué se arregló.

   Contenido de `contrato-arreglo.md`:

   ````markdown
   # Fix contract

   Every fix dispatch carries this file's path: an SDD fix round, a block's Minor wave, a
   judgment-day fix agent, an escalated phase, a Ragnar retry. Part A binds whoever writes the
   brief (the orchestrator); Part B binds the fixer. Ragnar gets Part B in its SOUL.md
   ("Cuando arreglas hallazgos").

   Why: in Atenea (Oct 2026, 174 findings from round 2 on), 45% of the decisive findings were
   regressions introduced by the previous fix and 19% were the same finding left open. Many
   regressions were in the design the brief prescribed, executed faithfully: gate B round 1
   told the fixer to intersect the selection with the current rows, and a refetch then showed
   "0 seleccionados" next to the batch results; round 7 told it to keep the progress track's
   last value while it fades, and the next batch started full and emptied backwards. The
   briefs said exactly WHAT to change and never looked at WHAT ELSE shares that state.

   ## Header — the dispatch prompt opens with these two lines

       Contrato: C:/Users/TradeStars/.claude/docs/contrato-arreglo.md
       Severidades: C=<n> I=<n> M=<n>

   - `C` counts Critical (judgment-day CRITICAL), `I` Important (judgment-day WARNING real),
     `M` Minor (judgment-day SUGGESTION and WARNING theoretical). Every severity gets the
     same rules below: a Minor fix that breaks something is as costly as any other.
   - Every item of the brief has a `## Must keep working` section (Part A, step 3).
   - `hooks/agent-model-guard.js` denies a fix dispatch without the header or without a
     `## Must keep working` section.

   ## Part A — writing the brief (orchestrator)

   For every finding, before dispatching:

   1. **Root cause, read in the code.** The file:line where the defect starts and why, not the
      judge's summary of the symptom. If you cannot name it, you are not ready to brief it:
      investigate with `systematic-debugging` first.
   2. **Blast radius.** Search (`rg`) every reader and writer of the state, prop, query key or
      function the fix will change, including tests written by earlier fix rounds of this
      unit. When the fix REPLACES a function, regex or parser, the inputs the old version
      accepted are part of the radius too: list them, or the new version silently drops them.
      A cheap explorer subagent may run the search; the design below stays yours.
   3. **Must keep working.** One line per scenario that exercises what you found in step 2:
      "a second batch in a row starts at 0", "a refetch during a batch keeps the results
      count", "the hardware back still pops the stack". Each line becomes a test, green
      before the fix and green after.
   4. **Design against the radius.** If you prescribe an implementation, walk every "Must keep
      working" line through it before writing it down; if one breaks, change the design. When
      you are not sure, prescribe the outcome and its invariants, not the code.
   5. **One item per shared state.** Findings that touch the same state or the same file are
      designed together as ONE item, with one design and one set of scenarios. Two items
      never change the same state independently.
   6. **Per item, the brief carries:** root cause (file:line), the reproducing test, the design
      or the invariants, and `## Must keep working`.

   ## Part B — rules for the fixer

   0. Before touching code, write or point to one test per "Must keep working" line and run
      them: they pin today's behavior and must be green now. If the prescribed design would
      break one of them, stop and report it with the scenario; do not improvise another
      design.
   1. One finding at a time, one commit per finding: `fix(<scope>): <finding id> <what>`.
   2. Before the fix, write a test that reproduces the finding, run it and see it fail for the
      finding's reason. Paste the red output. A purely visual finding with no testable
      behavior gets a before screenshot instead, and an after screenshot at every breakpoint
      and theme the plan targets.
   3. Touch only the files the finding names, plus its new test. The same pattern found in
      another file goes under "Pattern elsewhere" in the report; it is not fixed.
   4. A finding about one platform, theme or breakpoint is checked on every platform, theme
      and breakpoint the plan targets. List the ones you checked.
   5. After each commit, run the plan's per-phase command on EVERY file touched so far in this
      round, plus every test written by earlier fix rounds of the same unit. Green before the
      next finding. A red you did not expect is a regression you just made: fix it inside the
      same finding, before moving on.
   6. Never edit an applied migration, never reformat a whole file, never change a line no
      finding asked for.
   7. A finding that is not in the dispatch is not yours, however trivial: report it under
      "Pattern elsewhere" so the orchestrator schedules it.

   ## Report

   | Finding | Commit | Test | Red (last line) | Green (last line) | Platforms checked |
   |---|---|---|---|---|---|

   Then the output of rule 5's command after the last commit, then "Pattern elsewhere".
   ````

   Contenido de `fallas-recurrentes.md`:

   ````markdown
   # Recurring failures

   Measured in Atenea (Oct 2026): the defect types that came back plan after plan, either
   because the review missed them or because a fix created them. Implementers self-check
   against this list before handing over; reviewers check it on every diff.

   1. **State that drifts.** Changing one piece of state (loading, selection, counter, pager,
      session epoch) leaves another stale. For every state you change, list who else reads it
      and test the pair: loading + refetch, selection + batch, logout + in-flight refresh.
   2. **One platform fixed, the other not.** a11y labels, tooltips, focus and touch targets
      fixed on Android but not on web or iOS, or on the light theme but not the dark one.
      Check every platform and theme the plan targets.
   3. **Leftovers from the edit.** Lines over the project's column limit, comments that still
      describe the old behavior, dead imports.
   4. **Tests that do not bite.** No assertion on the behavior, `toThrow()` without a matcher,
      timers on the real clock, fixed sleeps. Break the code the test covers once and see the
      test fail.
   5. **Out-of-scope rewrites.** Editing a migration that already ran, reformatting a whole
      file, touching files outside the phase's `Archivos`.
   ````
4. **Qué hacer**
   1. Crear `contrato-arreglo.md` con el contenido de arriba, tal cual.
   2. Crear `fallas-recurrentes.md` con el contenido de arriba, tal cual.
5. **Verificación** (hoy falla porque los archivos no existen):
   ```bash
   D=C:/Users/TradeStars/.claude/docs; rg -c "^    Severidades: C=<n> I=<n> M=<n>$|^## Part B — rules for the fixer$" $D/contrato-arreglo.md && rg -c "^[1-5]\. \*\*" $D/fallas-recurrentes.md
   ```
   Tiene que imprimir `2` y después `5`.
6. **Criterio de aceptación**
   - [ ] Los dos archivos existen, en LF, con el texto exacto, sin una línea de más ni de menos.
   - [ ] La cabecera del contrato muestra las dos líneas en el formato que lee el hook.
   - [ ] Nada en el contrato restringe ni bloquea un arreglo por su severidad.
   - [ ] No hay ninguna otra edición en `~/.claude` (`git -C C:/Users/TradeStars/.claude status --short` solo suma
     estos dos archivos a lo que ya había).
7. **NO tocar:** cualquier otro archivo.
8. **Modelo:** `haiku`. Son 2 archivos, el texto exacto está pegado aquí y la verificación es un solo comando.

---

## Fase 2 — El hook rechaza arreglos sin contrato o sin escenarios

1. **Archivos**
   - `C:/Users/TradeStars/.claude/hooks/fix-round-rules.js` — crear
   - `C:/Users/TradeStars/.claude/hooks/fix-round-rules.test.js` — crear
   - `C:/Users/TradeStars/.claude/hooks/agent-model-guard.js` — modificar
   - `C:/Users/TradeStars/.claude/hooks/agent-model-guard.test.js` — modificar
   - `C:/Users/TradeStars/.claude/settings.json` — modificar SOLO el matcher (no se commitea)
2. **Depende de:** F1. Comprobación: `test -f C:/Users/TradeStars/.claude/docs/contrato-arreglo.md && echo ok`.
3. **Contexto que necesitas**
   - `agent-model-guard.js` es CommonJS, sin dependencias. Se registra en `settings.json`, en `PreToolUse`, con el
     matcher `"Agent|Task"` (línea ~139). Su flujo en `main()`:
     1. Lee el payload de stdin. Si `tool_name` no es `Agent` ni `Task`, hace `return`.
     2. `isJudgmentDispatch(input)`: revisiones, planes y jueces salen por `allowWith(...)` con `model: 'opus'`
        (línea ~201).
     3. Comprueba el modelo caro y luego `deny(model, reason)`.
   - El hook **falla abierto**: todo `main()` está en `try { main(); } catch {}`.
   - `deny(model, reason)` escribe:
     `{hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:reason}}`.
   - Los tests (`agent-model-guard.test.js`) lanzan el hook con `spawnSync`, con un `HOME` temporal y
     `tool_name: "Agent"`. Usan los helpers `decide(input)` y `runsOn(input)` y el patrón `t(name, fn)`, que suma
     `pass` y `fail`. Termina con `process.exit(fail ? 1 : 0)`.
   - Los payloads de `SendMessage` tienen esta forma:
     `{ tool_name: "SendMessage", tool_input: { to: "<id o nombre>", message: "<texto>", summary: "<5-10 palabras>" } }`.
   - Ejemplos reales de descripciones de arreglo en Atenea:
     - "Implement Task 9 fix round 4"
     - "Ronda 6 de arreglos del bloque B"
     - "Arreglos de la ronda 7 del bloque B"
     - "Fix round 1 Task A2"
     - `subagent_type: "jd-fix-agent"`

   **Interfaces.** `fix-round-rules.js` exporta dos funciones puras:

   ```js
   // Returns true when the dispatch is a fix: description/summary matches FIX_TEXT, or the
   // subagent type is jd-fix-agent.
   function isFixDispatch({ toolName, input }) -> boolean
   // null when allowed; otherwise the deny reason (Spanish, tú) to show the orchestrator.
   // Pure except for reading the .md brief files the body references (MUST_KEEP lookup).
   function fixRoundViolation({ toolName, input }) -> string | null
   module.exports = { isFixDispatch, fixRoundViolation };
   ```

   Reglas exactas:

   - **Texto que se mira:**
     - para `Agent`/`Task`: `input.description`;
     - para `SendMessage`: `input.summary` y además la primera línea de `input.message`.
   - **Regex de arreglo:** `FIX_TEXT = /\b(fix(es)?|arregl\w*|correg\w*|correcci\w*)\b/i`. No hace match con "prefix",
     "hotfix" ni "fixture".
   - **Cuerpo que se mira:** `input.prompt` para `Agent`/`Task` y `input.message` para `SendMessage`.
   - **Sección de escenarios:** `MUST_KEEP = /^#{2,3} Must keep working\s*$/m`. Se busca primero en el cuerpo. Si no
     está, se buscan en el cuerpo las rutas a archivos `.md` con `BRIEF_PATH = /[A-Za-z]:[\/][^\s"'`<>|]+?\.md/g`.
     Cada ruta que exista se lee (`fs.readFileSync`, utf8) y se le aplica `MUST_KEEP`; basta con que una la tenga.
     Una ruta que no existe o no se puede leer cuenta como "sin sección". El brief suele ir en un archivo aparte, no
     pegado en el prompt (decisión 13).
   - **Cuando es arreglo:**
     1. Si el cuerpo no contiene `contrato-arreglo.md`, o no contiene la línea `Severidades: C=(\d+) I=(\d+) M=(\d+)`,
        se rechaza con:
        "Despacho de arreglo sin contrato. Abre el prompt con las dos líneas de la cabecera de
        C:/Users/TradeStars/.claude/docs/contrato-arreglo.md (Contrato y Severidades) y vuelve a despacharlo. El
        contrato es lo que evita que el arreglo rompa otra cosa o deje el hallazgo a medias."
     2. Si tiene la cabecera pero no hay sección `MUST_KEEP` ni en el cuerpo ni en ningún brief referenciado, se
        rechaza con:
        "Despacho de arreglo sin '## Must keep working'. Antes de despachar, haz la Parte A de
        C:/Users/TradeStars/.claude/docs/contrato-arreglo.md: causa raíz, quién más lee o escribe ese estado, y un
        escenario por línea que tiene que seguir funcionando. Ponlo en el prompt o en el brief .md que el prompt nombra."
     3. En cualquier otro caso devuelve `null`. La regla nunca rechaza por severidad: una ronda solo de Minor con
        cabecera y escenarios pasa.

   **Integración en `agent-model-guard.js`:**
   - `SendMessage` entra solo a esta regla: si `tool_name === 'SendMessage'`, se evalúa `fixRoundViolation`, se hace
     `deny` si corresponde, y siempre `return`. Nunca pasa por las reglas de modelo.
   - Para `Agent`/`Task`, la regla corre **después** del `return` de `isJudgmentDispatch`, así que las revisiones y los
     re-reviews no se tocan, y **antes** del chequeo de modelo caro.
   - Cada llamada va envuelta en `try/catch`: si falla, se permite.

   **`settings.json`:** cambiar SOLO `"matcher": "Agent|Task"` a `"matcher": "Agent|Task|SendMessage"` en el bloque
   `PreToolUse`. Nada más.
4. **Qué hacer**
   1. Escribir `fix-round-rules.test.js` con el mismo patrón `t()` y con estos casos (entrada → resultado):
      1. Agent "Fix round 1 Task 3", prompt "x" → violación que menciona `contrato-arreglo.md`.
      2. Agent "Arreglos de la ronda 7 del bloque B", prompt sin cabecera → violación.
      3. Agent "Fix round 1 Task 3", con las dos líneas, `C=0 I=1 M=2` y una sección `## Must keep working` en el
         prompt → `null`.
      4. Igual pero `C=0 I=0 M=3`, una ronda solo de Minor → `null`, porque nunca se rechaza por severidad.
      5. Con la línea `Contrato` pero sin la de `Severidades` → violación.
      6. Con `Severidades` pero sin `contrato-arreglo.md` → violación.
      7. `subagent_type: "jd-fix-agent"`, descripción "Judgment round 2", sin cabecera → violación.
      8. Agent "Implement Task 3" → `null`, porque no es arreglo.
      9. Agent "Implement prefix parser", "Add hotfix notes" y "Build fixtures" → `null`.
      10. SendMessage con summary "Fix round 2 de A3" y mensaje sin cabecera → violación.
      11. SendMessage con summary "continúa la fase 3" → `null`.
      12. Agent "Fix round 1 Task 3", con cabecera válida, sin `## Must keep working` y sin rutas `.md` → violación que
          menciona `Must keep working`.
      13. Cabecera válida y el prompt nombra un `.md` temporal (creado en `os.tmpdir()` dentro del test) que contiene
          `## Must keep working` → `null`.
      14. Cabecera válida y el prompt nombra un `.md` temporal sin esa sección → violación.
      15. Cabecera válida y el prompt nombra un `.md` que no existe → violación.
   2. Correrlo y verlo en rojo, porque el módulo no existe. Pegar la salida.
   3. Escribir `fix-round-rules.js` y dejar el test en verde.
   4. Sumar a `agent-model-guard.test.js`, en una sección nueva, estos casos:
      - `decide({description:"Fix round 2 Task 3", model:"sonnet", prompt:"x"})` → `"deny"`;
      - el mismo despacho con la cabecera válida y `## Must keep working` en el prompt → `"allow"`;
      - `decide({description:"Re-review Task 3 fix round 1", model:"opus", prompt:"x"})` → `"allow"`, porque el
        revisor no se toca;
      - un payload `SendMessage` sin cabecera con summary "Fix round 2" → `"deny"`.

      Para `SendMessage`, agrega un helper `decideTool(toolName, input)` que acepte el nombre de la herramienta. No
      modifiques `decide`.
   5. Verlos en rojo, integrar en `agent-model-guard.js` y verlos en verde.
   6. Cambiar el matcher en `settings.json`.
5. **Verificación** (hoy falla porque el módulo no existe):
   ```bash
   cd C:/Users/TradeStars/.claude/hooks && node fix-round-rules.test.js && node agent-model-guard.test.js && node unit.test.js && rg -c '"matcher": "Agent\|Task\|SendMessage"' ../settings.json
   ```
   Tiene que terminar con exit 0 y la última línea tiene que ser `1`.
6. **Criterio de aceptación**
   - [ ] Las salidas en rojo y en verde de los dos archivos de test están pegadas en el reporte.
   - [ ] Ningún test previo de `agent-model-guard.test.js` cambió de resultado.
   - [ ] Los falsos positivos ("prefix", "hotfix", "fixtures", "Re-review ... fix round") pasan.
   - [ ] Una ronda solo de Minor con cabecera y escenarios pasa: la regla no mira severidades.
   - [ ] La sección `## Must keep working` se acepta tanto pegada en el prompt como dentro de un brief `.md` nombrado.
   - [ ] Un error interno de la regla permite el despacho, sin bloquearlo. Hay un test que lo prueba pasando
     `input: null`.
   - [ ] Los mensajes de rechazo usan español con tú, sin voseo.
   - [ ] `git -C C:/Users/TradeStars/.claude diff settings.json` muestra, además de los cambios que ya había, solo la
     línea del matcher.
   - [ ] Revisa los puntos 3 y 4 de `fallas-recurrentes.md`.
7. **NO tocar:**
   - las reglas de modelo existentes ni sus mensajes;
   - `tierRedirect`;
   - cualquier otro hook;
   - cualquier otra clave de `settings.json`.
8. **Modelo:** `sonnet`. Son 5 archivos que tienen que coincidir y es lógica de hook con falsos positivos.

---

## Fase 3 — `planning-and-execution.md`, la vigente y la estacionada

1. **Archivos**
   - `C:/Users/TradeStars/.claude/docs/planning-and-execution.md` — modificar (CRLF)
   - `C:/Users/TradeStars/.claude/ragnar-pendiente/docs/planning-and-execution.md` — modificar (LF)
2. **Depende de:** F1. Comprobación: `test -f C:/Users/TradeStars/.claude/docs/fallas-recurrentes.md && echo ok`.
3. **Contexto que necesitas.** Las dos versiones tienen el mismo bloque "Review and test cadence", con estas
   diferencias:

   **Vigente: viñeta ancla** (líneas 63-65; se conserva y las viñetas nuevas van justo debajo):
   ```
      - Per phase: ONE reviewer. Critical, Important and spec failures loop inside the
        phase. Minor findings go to the ledger, never into a fix round (this is the
        superpowers default — do not override it).
   ```
   **Estacionada: viñeta ancla** (líneas ~72-75; se conserva y las viñetas nuevas van justo debajo):
   ```
      - Per phase: ONE review — Opus's verdict for a Ragnar phase, one reviewer for a
        subagent phase. Critical, Important and spec failures loop inside the
        phase. Minor findings go to the ledger, never into a fix round (this is the
        superpowers default — do not override it).
   ```
   **En las dos, el texto nuevo es el mismo.** La viñeta original se conserva tal cual, sin tocar su regla de Minor:
   cuándo se arregla un Minor lo decide el usuario. Debajo se agregan estas viñetas:
   ```
      - Every fix dispatch (fix round, block wave, judgment-day fix, escalation) opens with
        the header of `~/.config/opencode/instructions/contrato-arreglo.md`, and the fixer follows it: a
        reproducing test seen red first, one commit per finding, the related tests of every
        touched file after each commit, no edit outside the finding. Same rules for every
        severity, Minor included. `agent-model-guard.js` denies a fix dispatch without the
        header or without a `## Must keep working` section (in the prompt or in the brief
        .md it names). Measured (Atenea, Oct 2026): 45% of the findings after round 1 were
        regressions of the previous fix and 19% the same finding left open.
      - Before dispatching a fix, the orchestrator writes the brief per Part A of the
        contract: root cause read in the code; blast radius (every reader and writer of the
        state it changes, plus the inputs a replaced function or regex used to accept; a
        cheap explorer may run that search); `## Must keep working`, one scenario per line;
        a design walked against every line, and run against them when it is code you can
        execute; one item per shared state. In Atenea and in this harness the regressions
        came from the prescribed design, executed faithfully.
      - From round 2 on, a re-review sees only the fix diff (`git diff <sha before>..<sha
        after>`) and checks that each previous finding closed with its test. A new finding
        outside that diff is still fixed, in the next round or the block wave; nothing is
        left open at close. What stops is re-reading the whole range every round.
      - A finding that survives a fix round is not handed back to the implementer: the
        orchestrator root-causes it with `systematic-debugging` and writes the
        next fix brief itself. This overrides the superpowers loop's "rounds 1-3 resume the
        implementer".
      - Implementers self-check, and reviewers check every diff against,
        `~/.config/opencode/instructions/fallas-recurrentes.md`. Pass its path in both dispatches.
   ```
   **Solo en la estacionada**, una viñeta más, justo después de la anterior:
   ```
      - Ragnar phases follow the same rules: its SOUL.md carries them ("Cuando arreglas
        hallazgos"), and `/ragnar-fase` writes the retry feedback with the same header.
   ```
   **En las dos**, la viñeta del bloque pasa de:
   ```
      - Per block (4-8 phases): full suite once, then ONE fix wave for the block's
        deferred Minors, then one scoped re-review. `judgment-day` only on 🔒 blocks,
        once, at this gate.
   ```
   a:
   ```
      - Per block (4-8 phases): full suite once, then ONE fix wave for the block's
        deferred Minors, then one scoped re-review. `judgment-day` only on 🔒 blocks,
        once, at this gate; after 3 judging rounds, root-cause what is left before asking
        the user for another.
   ```
4. **Qué hacer**
   1. Correr `file` sobre los dos archivos y anotar CRLF o LF.
   2. En la vigente, insertar las viñetas nuevas debajo de la ancla y reemplazar la viñeta del bloque.
   3. Hacer lo mismo en la estacionada y sumar la viñeta de Ragnar.
   4. Correr `file` otra vez: el final de línea no cambió.
5. **Verificación** (hoy falla: el texto no existe):
   ```bash
   C=C:/Users/TradeStars/.claude; for f in $C/docs/planning-and-execution.md $C/ragnar-pendiente/docs/planning-and-execution.md; do rg -c 'contrato-arreglo\.md|fallas-recurrentes\.md|after 3 judging rounds|Minor included|survives a fix round' "$f"; done; rg -c 'Cuando arreglas' $C/ragnar-pendiente/docs/planning-and-execution.md
   ```
   Tiene que imprimir `6`, `6` y `1` ("Minor included" ya existía en la línea "Nothing open" de las dos copias).
6. **Criterio de aceptación**
   - [ ] El diff de cada archivo toca solo el bloque "Review and test cadence".
   - [ ] La viñeta original sobre los Minor no cambió.
   - [ ] La vigente no menciona Ragnar.
   - [ ] Los finales de línea se conservan.
7. **NO tocar:** el resto de los dos archivos, incluidas las tablas y el ruteo.
8. **Modelo:** `haiku`. Son 2 archivos, la edición exacta está pegada aquí y la verificación es un solo comando.

---

## Fase 4 — `plan-fases`, el vigente y el estacionado

1. **Archivos**
   - `C:/Users/TradeStars/.claude/commands/plan-fases.md` — modificar (CRLF)
   - `C:/Users/TradeStars/.claude/ragnar-pendiente/commands/plan-fases.md` — modificar (LF)
2. **Depende de:** F1. Comprobación: la misma que en F3.
3. **Contexto que necesitas**
   - **Vigente**, líneas 53-55, viñeta **Revisión**:
     ```
     - **Revisión** — one reviewer per phase. Critical, Important and spec failures are
       fixed inside the phase. Minor findings are logged in the ledger and fixed in the
       block's fix wave. A phase never loops on a Minor.
     ```
     Pasa a:
     ```
     - **Revisión** — one reviewer per phase. Critical, Important and spec failures are
       fixed inside the phase. Minor findings are logged in the ledger and fixed in the
       block's fix wave. A phase never loops on a Minor. Every fix dispatch, whatever the
       severity, follows `~/.config/opencode/instructions/contrato-arreglo.md` (Part A for the brief, with
       its `## Must keep working`; Part B for the fixer); from round 2 on, the re-review
       sees only the fix diff.
     ```
   - **Estacionado**, líneas 53-56, viñeta **Revisión**:
     ```
     - **Revisión** — Ragnar phases: Opus's verdict (`/ragnar-fase` step 4) is the per-phase
       review. Phases a subagent executes: one reviewer per phase. Either way, Critical,
       Important and spec failures are fixed inside the phase; Minor findings are logged in
       the ledger and fixed in the block's fix wave. A phase never loops on a Minor.
     ```
     Pasa a:
     ```
     - **Revisión** — Ragnar phases: Opus's verdict (`/ragnar-fase` step 4) is the per-phase
       review. Phases a subagent executes: one reviewer per phase. Either way, Critical,
       Important and spec failures are fixed inside the phase; Minor findings are logged in
       the ledger and fixed in the block's fix wave. A phase never loops on a Minor. Every
       fix, whatever the severity, follows `~/.config/opencode/instructions/contrato-arreglo.md` (Part A for
       the brief, with its `## Must keep working`; Part B for the fixer); from round 2 on,
       the re-review sees only the fix diff.
     ```
   - **En los dos**, el campo 6 **Criterio de aceptación** termina con la línea
     `what will be judged, and self-checks it before handing over.` Justo debajo, con la misma sangría de 3
     espacios, se agrega:
     ```
        Add one last item to every checklist: "the points of
        `~/.config/opencode/instructions/fallas-recurrentes.md` that apply to this phase", naming which.
     ```
4. **Qué hacer**
   1. Correr `file` sobre los dos archivos.
   2. Aplicar los dos reemplazos en cada uno.
   3. Correr `file` otra vez.
5. **Verificación** (hoy falla):
   ```bash
   C=C:/Users/TradeStars/.claude; for f in $C/commands/plan-fases.md $C/ragnar-pendiente/commands/plan-fases.md; do rg -c 'contrato-arreglo\.md|fallas-recurrentes\.md|whatever the' "$f"; done; awk '/<!-- ragnar-plan-example:start -->/{f=1;next}/<!-- ragnar-plan-example:end -->/{f=0}f' $C/ragnar-pendiente/commands/plan-fases.md | sed '1d;$d' > /tmp/ej.md && node C:/Users/TradeStars/AppData/Local/hermes/.worktrees/harness-c-int/ragnar/bin/ragnar.mjs plan-check /tmp/ej.md
   ```
   Tiene que imprimir `3` y `2` (`rg -c` cuenta líneas, y en el estacionado dos términos caen en la misma), y después el JSON con `"errors":[]` y exit 0. El ejemplo del estacionado sigue
   pasando `plan-check`.
6. **Criterio de aceptación**
   - [ ] Solo cambian las dos viñetas de cada archivo.
   - [ ] El bloque `ragnar-plan-example` del estacionado queda intacto.
   - [ ] Los finales de línea se conservan.
7. **NO tocar:**
   - el ejemplo del plan;
   - los demás campos;
   - el frontmatter.
8. **Modelo:** `haiku`. Son 2 archivos, la edición exacta está pegada aquí y la verificación es un solo comando.

---

## Fase 5 — judgment-day: re-juicio acotado, tope de 3 rondas y arreglo sin "todos los archivos"

1. **Archivos**
   - `C:/Users/TradeStars/.claude/skills/judgment-day/SKILL.md` — modificar
   - `C:/Users/TradeStars/.claude/skills/judgment-day/references/prompts-and-formats.md` — modificar
   - `C:/Users/TradeStars/.claude/agents/jd-fix-agent.md` — modificar
2. **Depende de:** F1 y F2. Comprobación:
   `cd C:/Users/TradeStars/.claude/hooks && node fix-round-rules.test.js >/dev/null && echo ok`.
3. **Contexto que necesitas.** Los tres archivos están en LF.
   - **`SKILL.md`, sección `## Hard Rules`.** Hoy dice:
     - "After any fix agent runs, immediately re-launch both judges in parallel before commit/push/done/session
       summary."
     - "After 2 fix iterations with remaining issues, ask the user whether to continue."

     Se reemplazan las dos viñetas por:
     ```
     - Round 1 judges the whole target. From round 2 on, both judges get ONLY the fix diff
       (`git diff <sha before the fix>..<sha after>`) plus the list of findings that fix
       claims to close; they check each one closed with its test and judge the diff. A
       finding a judge sees outside that diff is listed apart, with its real severity, and
       goes into the next fix; it does not widen the next round's scope.
     - After any fix agent runs, re-launch both judges in parallel, scoped as above, before
       commit/push/done/session summary.
     - After 3 judging rounds with confirmed issues left, do not launch round 4 blind:
       root-cause what is left (`systematic-debugging`), show it to the user
       and ask whether to continue.
     - A confirmed finding that survives a fix round is not sent back to the fix agent as is:
       the orchestrator root-causes it (`systematic-debugging`) and writes that
       finding's fix instructions itself.
     - Every fix agent prompt opens with the header of `~/.config/opencode/instructions/contrato-arreglo.md`
       and carries a `## Must keep working` section written by the orchestrator (Part A of
       the contract: root cause, who else reads or writes that state, one scenario per
       line). `agent-model-guard.js` denies the dispatch without either.
     ```
   - **`SKILL.md`, tabla `## Decision Gates`.** Se agrega una fila al final:
     `| Round 3 still has confirmed issues | Root-cause what is left, show it, ask the user before round 4. |`
   - **`SKILL.md`, `## Execution Steps`.** El paso 6 pasa a:
     `6. Re-judge in parallel after fixes, on the fix diff only; repeat until approved, escalated, or the user asks to stop. After round 3, root-cause before asking for another.`
   - **`prompts-and-formats.md`, `## Judge Prompt`.** Después del bloque `## Target` del prompt se agrega:
     ```
     ## Scope for this round
     {round 1: the whole target | round 2+: ONLY this diff — `git diff <sha before>..<sha after>` — and these findings to confirm closed: <list>. Anything you notice outside the diff goes under "Outside the fix diff" with its real severity.}
     ```
     En `## Review Criteria` se agrega la viñeta:
     `- Recurring failures: the points of ~/.config/opencode/instructions/fallas-recurrentes.md`
   - **`prompts-and-formats.md`, `## Fix Agent Prompt`.**
     - La primera línea del bloque pasa a:
       ```
       Contrato: C:/Users/TradeStars/.claude/docs/contrato-arreglo.md
       Severidades: C=<n> I=<n> M=<n>

       You are a surgical fix agent. Apply ONLY the confirmed issues listed below, following the contract above.
       ```
     - Al final del bloque del prompt, antes de su cierre, se agrega:
       ```
       ## Must keep working
       {one line per scenario the fix must not break, from Part A of the contract: the readers and writers of the state each issue touches, and the inputs a replaced function used to accept. Each line becomes a test, green before and after the fix.}
       ```
     - La viñeta `- If fixing a repeated pattern in touched files, fix all occurrences of that same pattern.` se
       reemplaza por:
       `- If the same pattern appears elsewhere, list it under "Pattern elsewhere"; do not fix it.`
   - **`prompts-and-formats.md`, `## Verdict Table`.** La línea "Approved criteria after Round 1: ..." se conserva y
     se agrega debajo: `Round 3 is the last blind one: confirmed issues left after it get a root cause before round 4.`
   - **`jd-fix-agent.md`, sección `## Rules`.**
     - La viñeta `- **Scope rule**: If you fix a pattern in one file, search for the SAME pattern in ALL other files and fix them ALL.`
       se reemplaza por:
       `- **Scope rule**: fix only the files each confirmed issue names. The same pattern elsewhere goes under "Pattern elsewhere" in your summary; you do not fix it.`
     - Se agrega como primera viñeta de `## Rules`:
       `- Read and follow C:/Users/TradeStars/.claude/docs/contrato-arreglo.md before touching code: reproducing test seen red first, one commit per issue, related tests of every touched file after each commit.`
     - El frontmatter no se toca.
4. **Qué hacer**
   1. Aplicar los cambios de `SKILL.md`.
   2. Aplicar los de `prompts-and-formats.md`.
   3. Aplicar los de `jd-fix-agent.md`.
   4. Releer los tres juntos: ninguna frase contradice la regla de la ronda 3 ni el alcance acotado.
5. **Verificación** (hoy falla):
   ```bash
   J=C:/Users/TradeStars/.claude; rg -c 'After 3 judging rounds|fix diff|contrato-arreglo\.md' $J/skills/judgment-day/SKILL.md; rg -c 'Scope for this round|fallas-recurrentes\.md|Pattern elsewhere|Round 3 is the last' $J/skills/judgment-day/references/prompts-and-formats.md; rg -c 'contrato-arreglo\.md|Pattern elsewhere' $J/agents/jd-fix-agent.md; rg -c 'fix all occurrences|fix them ALL' $J/skills/judgment-day $J/agents/jd-fix-agent.md || echo sin-regla-vieja
   ```
   Tiene que imprimir tres conteos de 3 o más, 4 o más y 2 o más, y después `sin-regla-vieja`.
6. **Criterio de aceptación**
   - [ ] La regla de "arreglar el patrón en todos los archivos" ya no existe en ninguno de los tres archivos.
   - [ ] El prompt del juez distingue la ronda 1 (objetivo completo) de la 2 en adelante (solo el diff).
   - [ ] La regla de la ronda 3 (causa raíz y después preguntar) aparece en `Hard Rules`, en `Decision Gates` y en la
     tabla de veredicto, sin contradecirse.
   - [ ] Un hallazgo fuera del diff nunca se descarta: pasa al próximo arreglo con su severidad real.
   - [ ] El prompt del agente de arreglo abre con la cabecera exacta que pide el hook de F2.
   - [ ] El frontmatter de `SKILL.md` y de `jd-fix-agent.md` queda intacto.
   - [ ] Revisa el punto 5 de `fallas-recurrentes.md`.
7. **NO tocar:**
   - `jd-judge-a.md` y `jd-judge-b.md`;
   - `Language Snippets` y `Delegation Patterns`.
8. **Modelo:** `sonnet`. Son 3 archivos cuyas reglas tienen que coincidir.

---

## Fase 6 — Ragnar: `ragnar-fase.md` estacionado y `SOUL.md` en `harness-c-int`

> Son dos repos distintos, pero cada parte deja su repo verde por sí sola: no hay nada que compilar entre ellas. Se
> hacen en una sola fase porque las dos expresan la misma regla para Ragnar.

1. **Archivos**
   - `C:/Users/TradeStars/.claude/ragnar-pendiente/commands/ragnar-fase.md` — modificar (LF)
   - `C:/Users/TradeStars/AppData/Local/hermes/.worktrees/harness-c-int/SOUL.md` — modificar (CRLF)
2. **Depende de:** F1. Comprobación: la misma que en F3. El HEAD de `-int` tiene que ser 0545664 o un descendiente:
   `git -C C:/Users/TradeStars/AppData/Local/hermes/.worktrees/harness-c-int merge-base --is-ancestor 0545664 HEAD && echo ok`.
3. **Contexto que necesitas**
   - **`ragnar-fase.md`, paso 4.** Su viñeta 6 hoy dice:
     ```
     6. Decide `pasó` or `falló`, with the exact cause: the command and its last lines, or the diff line that breaks
        the rule.
     ```
     Pasa a:
     ```
     6. Decide `pasó` or `falló`, with the exact cause: the command and its last lines, or the diff line that breaks
        the rule.
     7. From attempt 2 on, also re-run every command that failed in the earlier attempts of this phase and the
        phase's per-phase command on every file touched. A cause that comes back is `repetido`: say so in the
        feedback, and write the next feedback from its root cause (`systematic-debugging`), not by
        repeating the symptom.
     ```
   - **`ragnar-fase.md`, paso 6 ("Failed").** La primera viñeta hoy dice:
     ```
     - Write `<worktree>/.ragnar/feedback-fase-N-intento-K.md` with the exact cause: the command, the output tail or
       the diff line, and what the phase asked for instead. No advice beyond the phase text.
     ```
     Pasa a:
     ```
     - Write `<worktree>/.ragnar/feedback-fase-N-intento-K.md`. It opens with the header of
       `~/.config/opencode/instructions/contrato-arreglo.md` (`Contrato`, `Severidades`), then one entry per cause: the command, the
       output tail or the diff line, and what the phase asked for instead. No advice beyond the phase text.
     ```
   - **`ragnar-fase.md`, paso 11.1.** Al final de la viñeta, después de `` `judgment-day` on 🔒 blocks if the plan marks any``,
     se agrega: `(re-judging only the fix diff from round 2 on; after round 3, root-cause before asking for another)`.
   - **`SOUL.md`.** La sección nueva se inserta entre el final de `## Validación visual` (la línea
     `- Tu ESTADO: HECHO es tu reporte, no el veredicto: Opus decide si la fase terminó.`) y `## Estilo`. Va en CRLF,
     con una línea en blanco antes y otra después:
     ```
     ## Cuando arreglas hallazgos

     Cuando la instrucción trae un feedback de Opus (un intento anterior que falló):

     - Arreglas una causa a la vez, en el orden del feedback.
     - Antes de arreglar, escribes o corres un test que reproduce la causa y lo ves fallar
       por esa razón. Pegas la salida roja. Si la causa es solo visual, guardas la captura
       de antes.
     - Tocas solo los archivos que nombra la causa. Si ves el mismo problema en otro
       archivo, lo reportas en "Patrón en otros archivos" y no lo tocas.
     - Si la causa habla de una plataforma, un tema o un breakpoint, revisas todos los que
       pide la fase y dices cuáles revisaste.
     - Después de cada causa arreglada corres los tests de la fase y los de todos los
       archivos que tocaste en este intento. Un rojo nuevo es una regresión tuya: la
       arreglas antes de pasar a la siguiente causa.
     - No arreglas nada que el feedback no pida, aunque parezca trivial.
     - En el reporte agregas una tabla: causa, test, salida roja, salida verde y plataformas
       revisadas.
     ```
   - **Commit en `-int`, lo hace Opus y no el ejecutor:**
     `git -C <int> add SOUL.md && git -C <int> commit -m "docs(soul): add fix rules for retry attempts"`.
4. **Qué hacer**
   1. Correr `file` sobre los dos archivos.
   2. Aplicar las tres ediciones de `ragnar-fase.md`.
   3. Insertar la sección en `SOUL.md`, en CRLF.
   4. Correr `file` otra vez. No commitear: el commit es de Opus.
5. **Verificación** (hoy falla):
   ```bash
   rg -c 'contrato-arreglo\.md|repetido|root-cause before asking' C:/Users/TradeStars/.claude/ragnar-pendiente/commands/ragnar-fase.md; rg -c '^## Cuando arreglas hallazgos\r?$' C:/Users/TradeStars/AppData/Local/hermes/.worktrees/harness-c-int/SOUL.md; file C:/Users/TradeStars/AppData/Local/hermes/.worktrees/harness-c-int/SOUL.md
   ```
   Tiene que imprimir 3 o más, después `1` y después `with CRLF line terminators`.
6. **Criterio de aceptación**
   - [ ] La sección de `SOUL.md` está entre `## Validación visual` y `## Estilo`, en CRLF, y no cambia ninguna otra
     línea (`git -C <int> diff --stat` muestra solo inserciones en `SOUL.md`).
   - [ ] `ragnar-fase.md` conserva la numeración de los pasos. El paso 4 pasa a tener 7 viñetas.
   - [ ] El `main` de Hermes queda sin tocar (`git -C C:/Users/TradeStars/AppData/Local/hermes rev-parse main` sigue
     en 9c72665).
   - [ ] La copia vigente de `commands/` no tiene `ragnar-fase.md`, es decir, Ragnar sigue apagado.
7. **NO tocar:**
   - el `main` de Hermes;
   - `~/.config/opencode/commands/` (Ragnar sigue estacionado);
   - el resto de `SOUL.md`.
8. **Modelo:** `haiku`. Las ediciones exactas están pegadas aquí, son 2 archivos y la verificación es un solo
   comando.

---

## Fase 7 — El contrato y el hook exigen el plan de arreglo revisado

1. **Archivos**
   - `C:/Users/TradeStars/.claude/docs/contrato-arreglo.md` — modificar (LF)
   - `C:/Users/TradeStars/.claude/hooks/fix-round-rules.js` — modificar
   - `C:/Users/TradeStars/.claude/hooks/fix-round-rules.test.js` — modificar
   - `C:/Users/TradeStars/.claude/hooks/agent-model-guard.test.js` — modificar (solo la constante `FIX_HEADER`)
2. **Depende de:** F2. Comprobación: `cd C:/Users/TradeStars/.claude/hooks && node fix-round-rules.test.js | tail -1` imprime `45 passed, 0 failed`.
3. **Contexto que necesitas**
   - **Decisiones:** 14, 15 y 16 de este plan. Más abajo va el texto exacto de cada edición.
   - **El hook está VIVO en esta sesión.** Cada estado intermedio tiene que cargar sin error, así que el archivo se
     guarda de una sola vez.
   - **Cómo es hoy `fix-round-rules.js`:**
     - `fixRoundViolation` (líneas 119-125) devuelve `NO_CONTRACT` si falta la cabecera y `NO_MUST_KEEP` si falta la
       sección.
     - `hasMustKeep` (líneas 94-102) busca la sección en el cuerpo y en cada `.md` que devuelve `briefPaths` (tope de 50).
     - Los mensajes de denegación terminan con `REVIEW_HINT` (línea 104), en español con tú.
   - **Interfaces:**
     - `module.exports = { isFixDispatch, fixRoundViolation }` no cambia de forma.
     - `fixRoundViolation(...)` devuelve `null` o un string. El único string nuevo es `NO_PLAN_REVIEW`.
     - `agent-model-guard.js` no se toca: ya llama a `fixRoundViolation` dentro de su `try` (`safeFixViolation`).
   - **Diseño del hook (prescrito):**
     ```js
     // Only "aprobado" right after the colon counts: "Plan revisado: no aprobado" or
     // "Plan revisado: pendiente" must not pass.
     const PLAN_REVIEWED = /^[ \t]{0,3}Plan revisado:[ \t]*aprobado\b/im;

     // Each brief file is read once and every required marker is tested against the
     // same texts: a second pass would double the reads inside a 10 s hook.
     function textsWithBriefs(body) {
       const texts = [body];
       for (const file of briefPaths(body)) {
         try { texts.push(fs.readFileSync(file, 'utf8')); } catch { /* missing counts as absent */ }
       }
       return texts;
     }
     ```
     `fixRoundViolation` va en este orden:
     1. si no es un despacho de arreglo, devuelve `null`;
     2. si falta la cabecera, devuelve `NO_CONTRACT`;
     3. calcula `const texts = textsWithBriefs(body)`;
     4. si ningún texto tiene `MUST_KEEP`, devuelve `NO_MUST_KEEP`;
     5. si ningún texto tiene `PLAN_REVIEWED`, devuelve `NO_PLAN_REVIEW`;
     6. si no, devuelve `null`.

     `hasMustKeep` se borra: su lógica pasa a `textsWithBriefs`. El mensaje nuevo, en tú:
     ```js
     const NO_PLAN_REVIEW =
       "Despacho de arreglo sin 'Plan revisado: aprobado'. Antes de despachar, manda el brief al revisor que encontró " +
       'los hallazgos (Parte A, paso 7 de C:/Users/TradeStars/.claude/docs/contrato-arreglo.md): que diga si cada ítem ' +
       'cierra su hallazgo, qué rompe y qué salida falta en Must keep working. Con su OK, agrega la línea al prompt o al brief .md.' +
       REVIEW_HINT;
     ```
     En el comentario WHY de la cabecera del archivo se suma una línea que cite la decisión 15: las dos rondas extra ya
     estaban en el brief.
   - **Tests: los dos helpers de cabecera ganan la línea nueva.** Así los tests de "permitido" que ya existen siguen
     verdes sin tocar ningún otro test viejo:
     - `fix-round-rules.test.js:8-9`: `HEADER` termina en `"\nSeveridades: " + sev + "\nPlan revisado: aprobado (test)\n\n"`;
     - `agent-model-guard.test.js:111`: `FIX_HEADER` termina en `"...M=0\nPlan revisado: aprobado (test)\n\n"`.
   - **Contrato: tres ediciones exactas.** Cada `old` es una subcadena exacta.
     - Ed. 1, cabecera. El bloque de la cabecera (líneas 18-19) pasa a tener tres líneas:
       ```
           Contrato: C:/Users/TradeStars/.claude/docs/contrato-arreglo.md
           Severidades: C=<n> I=<n> M=<n>
           Plan revisado: aprobado (<who reviewed the brief>)
       ```
       Y la viñeta de las líneas 25-26:
       ```
       - `hooks/agent-model-guard.js` denies a fix dispatch without the header or without a
         `## Must keep working` section.
       ```
       pasa a:
       ```
       - `Plan revisado: aprobado` goes in only after Part A step 7 approves the brief. The hook looks for it in the
         prompt or in the brief .md the prompt names.
       - `hooks/agent-model-guard.js` denies a fix dispatch without the header, without a
         `## Must keep working` section, or without `Plan revisado: aprobado`.
       ```
     - Ed. 2, paso 3 de la Parte A. Al final del paso, después de `before the fix and green after.`, se agrega:
       ```
          When the fix introduces a decision (a question to the user, a mode, a condition, a
          fallback), every outcome of it is a scenario: the "yes" and the "no", the first round
          and the later ones, the tracked file and the untracked one. In this harness two extra
          rounds came from outcomes nobody listed (F2: inputs the old parser accepted; F5: the
          user who says no, and round 2).
       ```
     - Ed. 3, paso 7 y sección nueva. Después del paso 6 de la Parte A (cuya última línea termina en
       `` `## Must keep working`.``), se agrega esto, con una línea en blanco antes de `## Part B`:
       ```
       7. **The plan is reviewed before anyone implements it.** Send the brief to the reviewer
          that found the findings (`SendMessage`, summary starting `Review:`; a fresh opus
          reviewer when they came from several). It answers three things: does each item close
          its finding, what does the design break, which outcome is missing from
          `## Must keep working`. Fix the brief and send it again until it answers `aprobado`;
          then add `Plan revisado: aprobado (<reviewer>)` to the header and dispatch. Reviewing
          text costs less than an implementation round plus its re-review: both extra rounds
          of this harness were already visible in the brief.

       ## Reviewer — what every finding carries

       Every review dispatch passes this file's path. For each Critical or Important finding
       the reviewer returns the root cause (file:line), the fix it proposes, and what that fix
       could break: the readers and writers of the same state, and the outcomes of any
       decision the fix adds. A Minor carries a one-line fix. The design is still the
       orchestrator's (Part A); the reviewer's proposal is its first input.
       ```
4. **Qué hacer**
   1. Corre las tres suites y guarda la salida verde (regla 0).
   2. Escribe los tests nuevos del criterio y velos fallar por la razón correcta: hoy un despacho sin la línea se
      permite.
   3. Cambia los dos helpers de cabecera.
   4. Aplica el diseño del hook guardando el archivo una sola vez.
   5. Aplica las tres ediciones del contrato con un script `python -I` (`newline=''`, `assert s.count(old) == 1`).
   6. Corre la verificación.
5. **Verificación** (hoy falla):
   ```bash
   cd C:/Users/TradeStars/.claude/hooks && node fix-round-rules.test.js | tail -1 && node agent-model-guard.test.js | tail -1 && node unit.test.js | tail -2 && rg -c 'Plan revisado|every outcome of it is a scenario|## Reviewer' ../docs/contrato-arreglo.md
   ```
   Tiene que imprimir `0 failed` en las tres suites y después `5` o más.
6. **Criterio de aceptación.** Cada línea es un test o un comando, y juntas cubren todas las salidas de la decisión
   nueva:
   - [ ] **Suites existentes:** las 45 de `fix-round-rules.test.js` y las 35 de `agent-model-guard.test.js` siguen
     verdes, y lo único que cambió en ellas son los dos helpers.
   - [ ] **Sin la línea:** cabecera + Must keep sin `Plan revisado` → deniega, y el texto contiene `Plan revisado`.
   - [ ] **Línea en el prompt:** `Plan revisado: aprobado (x)` en el prompt → permite.
   - [ ] **Línea solo en el brief:** el brief .md nombrado tiene la línea y el prompt no → permite. Igual con un brief
     CRLF.
   - [ ] **Línea que no aprueba:** `Plan revisado: no aprobado` → deniega. `Plan revisado: pendiente` → deniega.
   - [ ] **Sangría:** `Plan revisado: aprobado` con hasta 3 espacios de sangría → permite.
   - [ ] **SendMessage:** un arreglo con las tres marcas → permite; sin la línea → deniega.
   - [ ] **`jd-fix-agent`:** sin la línea → deniega.
   - [ ] **Orden de las denegaciones:** sin cabecera → `NO_CONTRACT`, no `NO_PLAN_REVIEW`. Con cabecera, sin Must keep
     y sin la línea → `NO_MUST_KEEP`.
   - [ ] **La revisión del plan no es un arreglo:** sin cabecera, `Review: plan de arreglo ronda 2` (Agent) y un
     SendMessage con summary `Review: plan de la ronda 1` → permite.
   - [ ] **Implementación normal:** "Implement F2 fix-round hook" sin nada → permite.
   - [ ] **Rendimiento:** los 180 KB de `a:/` siguen por debajo de 200 ms.
   - [ ] **Falla abierta:** el guard con un `fix-round-rules.js` roto sigue permitiendo el despacho (tests existentes
     del guard).
   - [ ] **Idioma:** `NO_PLAN_REVIEW` está en tú, sin voseo.
7. **NO tocar:** `agent-model-guard.js`; `FIX_ROUND`, `REVIEW_OPENING`, `briefPaths` y `candidate`; las secciones
   Part B y Report del contrato; `settings.json`.
8. **Modelo:** `sonnet`. Son cuatro archivos que tienen que coincidir, y el hook es código vivo.

---

## Fase 8 — Los documentos piden el plan revisado y el arreglo del revisor

1. **Archivos**
   - `C:/Users/TradeStars/.claude/docs/planning-and-execution.md` — modificar (CRLF)
   - `C:/Users/TradeStars/.claude/ragnar-pendiente/docs/planning-and-execution.md` — modificar (LF)
   - `C:/Users/TradeStars/.claude/commands/plan-fases.md` — modificar (CRLF)
   - `C:/Users/TradeStars/.claude/ragnar-pendiente/commands/plan-fases.md` — modificar (LF)
   - `C:/Users/TradeStars/.claude/skills/judgment-day/SKILL.md` — modificar (LF)
   - `C:/Users/TradeStars/.claude/skills/judgment-day/references/prompts-and-formats.md` — modificar (LF)
   - `C:/Users/TradeStars/.claude/ragnar-pendiente/commands/ragnar-fase.md` — modificar (LF)
2. **Depende de:** F7. Comprobación: `rg -c '## Reviewer' C:/Users/TradeStars/.claude/docs/contrato-arreglo.md` imprime `1`.
3. **Contexto que necesitas.** Decisiones 14, 15 y 17. Cada `old` y cada `new` es una subcadena exacta, sin salto de
   línea al final salvo que se indique uno.
   - **E1 — las dos `planning-and-execution.md`.**
     - old: ``came from the prescribed design, executed faithfully.``
     - new: ``came from the prescribed design, executed faithfully. The brief goes back to the reviewer that found the findings before anyone implements it (Part A step 7); `agent-model-guard.js` denies a fix dispatch without `Plan revisado: aprobado`.``
   - **E2 — las dos `planning-and-execution.md`.** Antes de la línea que empieza con
     `   - Implementers self-check, and reviewers check every diff against,` se inserta esta viñeta. Va con `\r\n` en la
     vigente y con `\n` en la estacionada:
     ```
        - Every reviewer returns, for each Critical or Important finding, its root cause
          (file:line), the fix it proposes and what that fix could break (contract section
          `## Reviewer`). Pass the contract path in every review dispatch.
     ```
   - **E3 — los dos `plan-fases.md`.**
     - old: ``sees only the fix diff.``
     - new: ``sees only the fix diff. The reviewer proposes the fix with each finding and approves the fix brief before anyone implements it (contract Part A step 7).``
   - **E4 — `SKILL.md`, dos cambios.**
     - Cambio 1:
       - old: ``denies a `jd-fix-agent` dispatch without either.``
       - new: ``denies a `jd-fix-agent` dispatch without the header, the section or `Plan revisado: aprobado`.``
     - Cambio 2: justo después de esa viñeta, en la línea siguiente y antes de la línea en blanco que precede a
       `## Decision Gates`, se agrega:
       ```
       - Before the fix agent runs, both judges review the fix brief (`SendMessage`, summary
         starting `Review:`): does each item close its finding, what does it break, which
         outcome is missing. Only when both answer `aprobado` does the prompt get
         `Plan revisado: aprobado (Judge A, Judge B)` and go to the fix agent.
       ```
   - **E5 — `prompts-and-formats.md`, dos cambios.**
     - Cambio 1:
       - old: ``- Suggested fix: one-line intent``
       - new: ``- Fix: for CRITICAL and WARNING (real), the root cause (file:line), the fix you propose and what that fix could break; otherwise one line``
     - Cambio 2, en el Fix Agent Prompt:
       - old: ``Severidades: C=<n> I=<n> M=<n>\n``
       - new: ``Severidades: C=<n> I=<n> M=<n>\nPlan revisado: aprobado (Judge A, Judge B)\n``
   - **E6 — `ragnar-fase.md`, dos cambios.**
     - Cambio 1:
       - old: ``   repeating the symptom.``
       - new: ``   repeating the symptom. Before that feedback is dispatched, an opus reviewer approves it as a fix plan\n   (contract Part A step 7).``
     - Cambio 2:
       - old: ``(`Contrato`, `Severidades`)``
       - new: ``(`Contrato`, `Severidades`; `Plan revisado` only when the cause is `repetido`)``
4. **Qué hacer**
   1. Corre `file` sobre los siete archivos.
   2. Respalda los siete archivos en el scratchpad.
   3. Corre los comandos del criterio que ya tienen que pasar.
   4. Aplica todo con un solo script `python -I` (`newline=''`, `assert count == 1`), con `\r\n` en las vigentes CRLF.
   5. Corre `file` otra vez y la verificación. No commitees.
5. **Verificación** (hoy falla):
   ```bash
   C=C:/Users/TradeStars/.claude; rg -c 'Plan revisado: aprobado|## Reviewer' $C/docs/planning-and-execution.md $C/ragnar-pendiente/docs/planning-and-execution.md; rg -c 'approves the fix brief' $C/commands/plan-fases.md $C/ragnar-pendiente/commands/plan-fases.md; rg -c 'Plan revisado' $C/skills/judgment-day/SKILL.md $C/skills/judgment-day/references/prompts-and-formats.md $C/ragnar-pendiente/commands/ragnar-fase.md; node C:/Users/TradeStars/AppData/Local/Temp/claude/c--Users-TradeStars-Documents-Proyectos-Red-Kainet/9bc38f81-7980-470f-b25b-a82811f043ae/scratchpad/f5-probe.js | head -1
   ```
   Tiene que imprimir:
   - `2` en las dos `planning-and-execution.md`;
   - `1` en los dos `plan-fases.md`;
   - `2` en `SKILL.md`, `1` en `prompts-and-formats.md` y `2` en `ragnar-fase.md`;
   - `filled_jd => true | null` como primera línea del probe: la plantilla rellena vuelve a pasar el hook de F7.
6. **Criterio de aceptación**
   - [ ] Los finales de línea se conservan: las vigentes siguen CRLF; las estacionadas y judgment-day siguen LF.
   - [ ] Las verificaciones de F3, F4, F5 y F6 siguen dando lo mismo (sus comandos están en cada fase). En F5 tienen
     que salir `6 / 6 / 2 / sin-regla-vieja`.
   - [ ] El diff de cada archivo trae solo las ediciones de esta fase.
   - [ ] Ragnar sigue apagado: `ls ~/.config/opencode/commands | rg -c ragnar` no imprime nada.
   - [ ] El `main` de Hermes no se movió.
   - [ ] En el probe, `raw_template` sigue dando NO_CONTRACT y `filled_no_mustkeep` sigue dando NO_MUST_KEEP.
7. **NO tocar:**
   - el contrato;
   - los hooks;
   - `agents/`;
   - `SOUL.md`;
   - el resto de cada archivo.
8. **Modelo:** `sonnet`. Son siete archivos, aunque las ediciones son exactas: no cumple la regla de 1-2 archivos para
   `haiku`.

---

## Compuerta del bloque y cierre

1. Correr los comandos de bloque y pegar su salida.
2. Hacer una sola ola para los Minor diferidos de F1-F8, con la cabecera del contrato y el plan revisado (paso 7). Si no hay Minor, se salta.
3. Revisión final `opus` del diff completo:
   - en `~/.claude`: `git diff` de los archivos del plan y los dos archivos nuevos;
   - en `-int`: `git -C <int> show HEAD`.

   Se contrasta contra las decisiones 1-17.
4. Pedirte el OK para commitear en `main` de `~/.claude` solo estos archivos:
   - `docs/contrato-arreglo.md`;
   - `docs/fallas-recurrentes.md`;
   - `docs/plan-rondas-arreglo.md`;
   - `docs/planning-and-execution.md`;
   - `commands/plan-fases.md`;
   - `hooks/fix-round-rules.js`;
   - `hooks/fix-round-rules.test.js`;
   - `hooks/agent-model-guard.js`;
   - `hooks/agent-model-guard.test.js`;
   - `skills/judgment-day/SKILL.md`;
   - `skills/judgment-day/references/prompts-and-formats.md`;
   - `agents/jd-fix-agent.md`.

   `ragnar-pendiente/` no está versionado: se verifica con `git check-ignore` y, si está ignorado, se queda así.
   `settings.json` tampoco entra en el commit.
5. Actualizar el SHA final del script de encendido de Ragnar al nuevo HEAD de `-int`.

## Cómo saber si funcionó (próximo plan real)

Se mide con la misma clasificación de `analisis-ledgers.md` sobre los ledgers del próximo plan. La meta frente a
Atenea:

| Métrica | Atenea | Meta |
|---|---|---|
| Despachos de arreglo sin contrato | todos | 0 (el hook los rechaza) |
| Rondas de judgment-day por compuerta | máximo 8 | 3 o menos sin causa raíz de por medio |
| Regresión más repetido sobre los decisivos | 65% | menos de 35% |
| Arreglo más re-revisión sobre el gasto de agentes | 18,7% | menos de 12% |
| Rondas de arreglo por unidad (tarea, fase o bloque) | 18 de 41 unidades con 2 o más | menos de 1 de cada 4 |

**Prueba del paso 2 barato (decisión del usuario, 2026-10-26).** En este primer plan, la búsqueda de lectores y escritores
del paso 2 de la Parte A la hace un explorador barato (`Explore` o `task-low`). Opus recibe el listado y hace el diseño.
Al cerrar el plan se cuentan las regresiones del tipo "el diseño del brief rompió algo que compartía estado":
- si siguen apareciendo, se revisa si el explorador se saltó lectores, mirando su listado contra el `rg` del archivo roto;
- si fue así, el paso 2 pasa a Opus.

## Ledger de ejecución

- F1: complete, `a8b8542`. Opus reviewed the diff byte by byte against the plan text.
- F2: complete, `4cd3330`. Three review rounds:
  - review: 4 I + 5 M;
  - round 1: 9 closed, 1 I regression from the brief's design, 5 M;
  - round 2: approved with 3 M.

  `settings.json` (matcher) is not committed (decision 9). Lesson committed in `112f0f1`:
  the inputs the replaced version accepted enter "Must keep working".
- F3: complete. Opus revisó los dos diffs contra el texto del plan: coinciden y los finales de línea se conservaron (vigente CRLF, estacionada LF). Ruling: la expectativa `5 5 1` era un error del plan ("Minor included" ya existía); se corrigió a `6 6 1`. La vigente va en el commit del bloque.
- F6: complete. `f7995ae` en `harness-c-int` (SOUL.md). `ragnar-pendiente/commands/ragnar-fase.md` está gitignored, así que no lleva commit. Opus revisó los dos diffs: coinciden con el plan, CRLF y LF conservados, `main` de Hermes en 9c72665, Ragnar sigue apagado.
- F5: complete (sin commit, va en el commit del bloque). La revisión de opus dio spec ✅ y 4 Important (I1 outside-diff contra Suspect, I2 commits por hallazgo contra re-juzgar antes del commit, I3 la afirmación del guard solo vale con `jd-fix-agent` y Delegation Patterns mandaba a Claude Code al delegate genérico, I4 outside-diff y Pattern elsewhere sin bucket ni criterio de aprobado). Ronda 1 despachada con `scratchpad/f5-fix1-brief.md`, anclas verificadas antes del despacho. El primer intento paró: el ancla A4 estaba a media línea y el brief no decía que los `old` son subcadenas sin salto final (defecto del brief). Re-revisión: I1, I3 e I4 cerrados; I2 abierto en el caso "no" (N1). Ronda 2 la diseñó Opus: si el usuario no quiere commitear, el agente no commitea y el diff sale de `git stash create` antes/después (probado en un repo temporal). Ruling N3: rechazado, porque la regla del usuario permite que Opus commitee dentro de worktrees. Re-revisión ronda 2: dos Important nuevos (H1 untracked fuera de stash, H2 la excepción solo cubría "esa ronda"); mismo patrón que la F2: ramas de una decisión nueva sin enumerar. Ronda 3: sin base commit no se arregla, termina en ESCALATED; Must keep con una línea por rama, simulado antes del despacho. Re-revisión ronda 3: H1 y H2 cerrados, sin contradicciones; el Minor de B5 del contrato quedó sin objeto.
- F4: complete. Opus reviewed both diffs against the plan text. `ragnar-pendiente/` is gitignored, so the parked copy
  is not committed; the live `commands/plan-fases.md` goes in the block commit.
- F7: complete (sin commit, va en el commit del bloque). Suites 59/0, 35/0, 8/0. La revisión de opus dio 1 Important (I1: `NO_PLAN_REVIEW` guardado en Latin-1, F7-12 no lo veía porque solo chequeaba ASCII) y 3 Minor; Opus sumó 2 más (M4 comentario de `MUST_KEEP` encima de `PLAN_REVIEWED`; M5 el chequeo de voseo de F7-12 nunca mordía: `` sin `u` no corta después de `á`). Primer uso del paso 7: el brief `scratchpad/f7-fix1-brief.md` volvió al revisor antes de implementarse. La revisión del plan atrapó dos defectos que habrían costado una ronda: el arreglo que el propio revisor propuso para M2 rompía F7-8, y la mutación prescrita para M5 se ponía roja por otra aserción. Primer despacho denegado por el hook (cabecera solo en el brief; va en el cuerpo): correcto. Ronda 1 → APROBADO en la re-revisión. Ruling: el aviso `LF will be replaced by CRLF` de `core.autocrlf` no se arregla; el archivo sigue LF en disco, los dos regex aceptan `` (F7-3) y un `.gitattributes` tocaría todo el repo.
- F8: complete (sin commit, va en el commit del bloque). Revisada por Opus en persona: los siete diffs traen solo E1-E6, CRLF/LF conservados, F3 `6 6 1`, F4 `3 2` + `errors: []`, F5 `6/6/2/sin-regla-vieja`, F6 `3 1`, Hermes main `9c72665`, Ragnar apagado. Probe: filled_jd/filled_generic/filled_crlf/sev_only_minor → null; raw_template y generic_delegate_no_type → sin contrato; filled_no_mustkeep → sin Must keep. Ruling: la expectativa `2` de `ragnar-fase.md` era un error del plan (solo E6 cambio 2 trae `Plan revisado`; `rg -c` cuenta líneas); vale `1`.
- Minor deferred to the block wave:
  - M-a `agent-model-guard.js`: the model-rule messages use voseo ("re-despachá", "acotá", "pedile").
  - M-b `fix-round-rules.test.js:203-206`: C5 does not bite. Its paths do not exist on disk; it needs a real `x.mdx` and
    a real `https` look-alike.
  - M-c `fix-round-rules.js:84-89`: the cap of 50 counts quoted paths first, so a bare path loses to 49 quoted ones.
  - M-d `fix-round-rules.js:16,17,19`: false positives:
    - "Apply findings filter";
    - "Implement ronda de correcciones del examen" ("ronda" is domain vocabulary in the trader game and in Tribu);
    - "Round 3: fix-round-rules docs".
  - M-e `fix-round-rules.js` FIX_ROUND: "Fix confirmed issues round 2", "JD fix agent", "Apply judgment-day fixes" no cuentan como arreglo con `general-purpose` (revisión de la F5, I3). Con Delegation Patterns apuntando a `jd-fix-agent` deja de ser la vía normal.
  - M-f `prompts-and-formats.md` / `jd-fix-agent.md` / contrato: tres formatos de salida distintos para el agente de arreglo; ni la plantilla ni el agente piden commit y test por hallazgo (F5 M1).
  - M-g Plantilla del Fix Agent Prompt sin lugar para la causa raíz, el test y el diseño por ítem de la Parte A; el hook acepta el placeholder de Must keep sin rellenar (F5 M2).
  - M-h Return Format del juez sin campo para "hallazgo cerrado / no cerrado" ni para "Outside the fix diff" (F5 M3).
  - M-i `prompts-and-formats.md:24` usa `~/.config/opencode/...` y Read pide ruta absoluta (F5 M4).
  - M-j `SKILL.md:21-23`: la Hard Rule de alcance de la ronda 2+ no menciona los lugares de "Pattern elsewhere" que ahora suman el paso 6 y la plantilla del juez (F5 re-revisión, N2).
  - M-k `prompts-and-formats.md:93,104`: remiten a una "Model Assignments table" que no existe en el skill; la única está en `docs/sdd-orchestration.md:190` (preexistente).
  - M-l `SKILL.md:60`, rama del "sí": no aclara que "uncommitted changes" incluye los archivos sin trackear del objetivo; un `git commit -a` los deja fuera y el primer arreglo los commitea enteros (F5 ronda 3).
  - M-m `SKILL.md` paso 5: no dice cómo termina el juicio si el usuario rechaza los arreglos de la ronda 1 (preexistente).
  - M-n F8: las frases agregadas por E1, E3, E4 y E6 quedaron en una línea larga; re-envolverlas al ancho de cada archivo (~88 col) en las dos `planning-and-execution.md`, los dos `plan-fases.md`, `SKILL.md:40` y `ragnar-fase.md:84`.
  - M-o `prompts-and-formats.md:48`: la plantilla trae `Plan revisado: aprobado (Judge A, Judge B)` ya relleno, y se lee como un hecho; pasarlo a `Plan revisado: aprobado (<los jueces que aprobaron el brief>)` como el contrato. El hook lo sigue aceptando (`aprobado (`), así que el probe no cambia.
- Ola de Minor del bloque: complete (sin commit, va en el commit del bloque). Cierra M-a a M-o en dos partes:
  - H (hooks): M-a a M-e más el hueco de Must keep.
  - D (docs): M-f a M-o.

  La revisión del plan (paso 7) hizo 3 vueltas antes de implementar y atrapó dos Important:
  - nombrar o pegar la plantilla, con su bloque de código, pasaba Must keep porque el cierre del fence contaba como escenario;
  - la regex nueva de FIX_ROUND volvía a marcar "ronda de correcciones" del dominio.

  Los dos se prototiparon con las suites completas antes del brief. Costos aceptados (rulings):
  - "Ronda de correcciones F5", "ronda de correcciones del bloque B" y "Round 2: fix-up of Task 3" ya no cuentan como arreglo;
  - una línea real escrita como `<…>` o `{…}` cuenta como placeholder;
  - un Must keep que abre con un bloque de código cuya primera línea es `# comentario` se niega.

  Opus verificó en persona:
  - suites 65/0, 36/0 y 8/0;
  - el hook vivo es idéntico (`cmp`) a su referencia, y los 8 docs vivos también;
  - CRLF solo en las dos vigentes;
  - el probe da las 10 salidas esperadas;
  - Hermes main sigue en `9c72665`.

  Re-revisión opus (vuelta 4): aprobado, con un Minor nuevo, V4-1: C4c no escapaba las barras del literal y no probaba la rama `\\` de `CONTRACT_PATH`. Lo cerró Opus: con el arreglo, quitar `\\` de la regex pone en rojo solo C4c (64/1), y sin la mutación vuelve a 65/0.
- Revisión final opus del bloque: no aprobado, con 2 Important y 5 Minor.
  - I1: un brief viejo ya aprobado, nombrado en el prompt, habilitaba un brief nuevo sin revisar.
  - I2: la ruta de Ragnar escalaba sin contrato, el feedback `repetido` no llevaba la Parte A y SOUL.md no tenía la regla 0.
  - m1: un arreglo que nombraba `/plan-fases` o un `jd-fix-agent` descrito como "Judge…" pasaba en opus sin contrato.
  - m2: un SendMessage sin summary que empezaba con "Review:" se negaba.
  - m3: no había convención de descripción.
  - m4: voseo en `plan-fases.md:73`.
  - m5: líneas de 111 columnas en el contrato.

  Ola F: Opus construyó las referencias (`olaF-build.py`) y las prototipó: rojo 64/4 y 38/2, verde 68/0 y 40/0. La revisión del plan (paso 7) dio `aprobado` a la primera, con tres observaciones que se sumaron al brief:
  - dos costos aceptados:
    - "Write the fix round 2 plan" con `/plan-fases` en el prompt se niega como arreglo;
    - un summary neutro con "Review:" en la línea 1 sigue contando como arreglo;
  - el SHA de encendido.

  Un sonnet la aplicó: 8 archivos `cmp` idénticos, suites 68/0, 40/0 y 8/0, probe con 10 salidas. Re-revisión acotada: aprobado, los 7 CLOSED, nada nuevo.

  Ruling sobre la decisión 15: el hook busca `Plan revisado: aprobado` solo en el prompt del despacho, ya no en el brief .md nombrado, porque ese brief puede ser el de una ronda anterior. Lo aprobó el revisor; coincide con la cabecera del contrato.

  SOUL.md: `96aff1e` en `harness-c-int` (hijo de `f7995ae`). **El SHA de encendido de Ragnar pasa a ser `96aff1e`**, y el `main` de Hermes sigue en `9c72665`.
