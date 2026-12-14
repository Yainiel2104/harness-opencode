---
description: Write a phase-structured implementation plan that subagents can execute with zero shared context
model: opencode/big-pickle
---
Write an implementation plan for: $ARGUMENTS

Write it to a FILE. Do not implement anything. Stop when the file is done.

Write it YOURSELF, on Opus. Never hand the plan, or any part of it, to a sonnet or
haiku subagent: they execute phases, they do not plan them (user rule, 2026-10-22).
Research subagents may gather facts; the plan text is yours.

CONTEXT:

- Working directory: !`pwd`
- Current project: !`basename "$(pwd)"`

## Step 1 — Closed decisions

Scan this conversation for decisions already made: approach, algorithms, formulas,
trade-offs the user approved. Collect them into a numbered "Decisiones cerradas"
section at the TOP of the plan file, each one stated in full — the executor will
never see this conversation.

If a decision that changes the design is still open, ask ONE question and stop.
Do not guess.

## Step 2 — Write the plan

File: `<scratchpad>/plan-<slug>.md` — the session's scratchpad, never the main checkout of a repo.
`/ragnar-fase` copies it into the plan's development worktree and commits it there.
Same language the user is speaking.

Before writing: if the worktree the plan will name already exists (`<repo>/.worktrees/<slug>` or
`<padre>/.worktrees/<grupo>/<repo>`), ask `$R dueno --worktree <w>` for its
`veredicto`, where `$R` is `node "$HOME/AppData/Local/hermes/ragnar/bin/ragnar.mjs"`. The owner lives
only in `.ragnar/meta.json`. An `ajeno` means another session is working there: stop and tell the user. Exit 2 means
the worktree has no `meta.json` (an old one): stop and ask the user before adopting it.

Header of the file:

- Goal, two lines max
- **`## Worktrees`** — mandatory, one line per repo the plan touches, in the exact format
  `ragnar plan-check` validates, absolute paths:
  - ``- `<repo absoluto>` → `<repo absoluto>/.worktrees/<nombre>` (nuevo, base `main`)`` — the worktree gets
    created once, and its dependencies installed once;
  - ``- `<repo>` → `<padre del repo>/.worktrees/<grupo>/<nombre del repo>` (nuevo, base `main`)`` — the group form,
    for a plan whose repos share one parent folder: the same `<grupo>` for every repo, and the last folder is exactly
    the repo's own folder name;
  - ``- `<repo absoluto>` → `<ruta absoluta de un worktree que ya existe>` (existe)`` — a clean worktree of that
    repo, under `<repo>/.worktrees/` or in the group form: the one the session already works in, or a free one from
    `$R worktree-list`.
  - ``- `<repo>` → `<repo>/.worktrees/<slug>-carril-N>` (nuevo, base `main`, carril N)`` and
    ``- `<repo>` → `<ruta absoluta de un worktree que ya existe>` (existe, carril N)`` — a lane: an extra worktree
    of a repo that already has its main one, for a group that runs in parallel with another group. N is 2, 3 or 4,
    and a repo has at most 2 lanes on top of its main worktree, because Ragnar caps a repo at 3 worktrees. The lane
    folder is named `<slug>-carril-N`, a name `phaseWorktreeProblem` accepts.
  Use `existe` when you already have that clean worktree; otherwise `nuevo`. Before proposing a `nuevo`, run
  `$R worktree-list --repo <repo>`: a worktree with `libre: true`,
  `veredicto: "huerfano"`, clean and with its HEAD in `main` is reused as `existe` instead (`/ragnar-fase` section 2
  brings it up to `main`; Ragnar caps each repo at 3 worktrees). The repo's main worktree, the one without a lane,
  is lane 1. The user approves this decision
  together with the plan, because `/ragnar-fase` follows it literally and never picks another worktree.
- Decisiones cerradas, numbered — phases cite them by number
- Global constraints: project rules that bind every phase (file mirroring, TDD,
  feature flags, integration-contract-first, naming conventions)
- **Verificación por niveles** — the three exact commands for THIS project, and the
  rule that the executor follows them instead of any skill default:
  - per phase: only the tests related to the change plus an incremental typecheck
    (e.g. `npx vitest run --changed HEAD~1`, `npx jest --findRelatedTests <files>`,
    `npx tsc --noEmit --incremental`). Never the full suite inside a phase.
  - per block: the tests of every file the block changed, once, at the block gate.
    Never the full suite.
  - final: the full suite, once, on `main` after the merge and before a deploy. It is
    the ONLY place the full suite runs (user rule, 2026-10-28).
- **Bloques** — group the phases into blocks of 4-8 that close one capability. Each
  block ends with a gate: the block's changed-file tests. Mark 🔒 the blocks that touch
  money, auth (permissions included) or real data (PII, migrations): only those get
  `judgment-day`, once, at the block gate — never per phase, and never for harness hooks
  or scripts.
- **Revisión** — one reviewer per phase, in the background: the next phase does not wait
  for it. Critical, Important and spec failures are fixed in parallel in the fix lane
  (`/ragnar-fase` section 5b), so a phase that consumes what a fix may change declares it
  in `Depende de`. Minor findings are logged in the ledger, where they stay: no
  fix wave, and they go to the user in the close report. A phase never loops on a Minor.
  Every fix dispatch, whatever the severity, follows `~/.config/opencode/instructions/contrato-arreglo.md`
  (Part A for the brief, with its `## Must keep working`; Part B for the fixer); every
  re-review sees only the fix diff. The reviewer proposes the fix with each finding and
  reviews the fix brief once before anyone implements it (contract Part A step 7).
- Phase order, and which phase is independently shippable
- `## Cobertura del pedido` — exactly this heading, then a table
  `| Pedido del usuario | Fase(s) |`, one row per thing the user asked for, each row citing
  the number of at least one existing phase. The user approves the plan after seeing it.
- `## Grupos` — one line per group, `G1: F1, F2`, in dispatch order. The phases of a group run
  in any order, one after another in the plan's single development worktree, so no two of them
  touch the same file, or a folder and a file inside it. A group that runs in a lane says so at
  the end of its line, with the suffix ` — carril N`, for example `G2: F4, F5 — carril 2` (`—`, `–` or `-`, with or
  without spaces). The lane is one the group's repo declares in `## Worktrees`. Two groups in different lanes
  never touch the same file, nor a folder and a file inside it: they run at the same time, so
  `plan-check` rejects the clash. Groups without the suffix run in lane 1, the repo's main
  worktree, one after another. A group has at most one `conexion` phase,
  and it is the group's last.

These three sections and the three Ragnar fields below (Grupo, Tipo, Ejecutor) are what
`/ragnar-fase` needs. Write them in both harness modes (the `HARNESS MODE:` line of the
session start): in `clasico` they cost nothing, and the plan stays ready for Hermes.

Then one section per phase, headed exactly `### Fase <N> — <título>`. Inside a phase use
`####` or bold for sub-blocks, never `#`-`###`: any such heading ends the phase for the
plan checker. **Each phase will be executed by a subagent with a virgin context: it did
not read this conversation and it did not read the other phases.** Write every phase for
someone with amnesia.

Every phase MUST carry all thirteen fields. Write Grupo, Tipo, Ejecutor and Archivos as
`- **Campo:** valor` lines, with every path of Archivos in backticks, one per bullet:

1. **Archivos** — exact list, each marked create or modify. One coherent deliverable,
   usually 2-6 files. Same-shape edits (one field across N files, N similar
   endpoints) go in ONE phase, not one phase per file: every phase pays a full
   dispatch + review cycle, so splitting too fine multiplies cost, not quality.
2. **Depende de** — which phase, plus a command that verifies it is already applied.
3. **Contexto que necesitas** — paste the code fragments, schemas, conventions and
   `file:line` references the executor needs. Do NOT send it hunting; every search
   it runs is a chance to find the wrong file. Every phase carries a mandatory
   **Interfaces** block: the exact signatures, types and payloads the phase consumes
   and exposes, pasted as literals and never described — most review findings are
   mismatches the implementer could not see. Exact format:

   ```markdown
   **Interfaces**

   - `firma exacta` → `retorno`        (o un bloque de código, o "- ninguna — <motivo>")
   ```

   A phase that adds or changes no signature writes `- ninguna — <motivo>`. Names,
   fields, defaults and messages go pasted: a block that is missing or empty is a
   `plan-check` error in a v2 plan.
4. **Qué hacer** — numbered steps, no prose.
5. **Verificación** — an exact, TARGETED command (the phase's own tests, not the
   full suite) that FAILS today and PASSES when the phase is done. For UI phases: the URL, the breakpoints, both themes, and that the
   screenshots must be pasted before the phase counts as complete.
   One command per line of the phase's own test files: no pipe (`|`) outside quotes and never a bare runner
   (`node --test`, `npm test`, `jest`, `vitest`, `pytest`) without test files. `plan-check` rejects both in a v2 plan.
6. **Criterio de aceptación** — binary checklist. Include the case that always gets
   forgotten: cross-tenant access, empty state, concurrent write, expired token.
   This checklist is ALSO the reviewer's checklist: the implementer sees exactly
   what will be judged, and self-checks it before handing over.
   Add one last item to every checklist: "the points of
   `~/.config/opencode/instructions/fallas-recurrentes.md` that apply to this phase", naming which.
   Close the field with a bold `**Must keep working**` sub-block (HARD GATE 7): before
   writing the phase, `rg` every reader and writer of the state, function, regex or
   payload it changes (callers, their tests, the inputs the old version accepted) and
   walk the phase's design through them; one line per scenario that must not break,
   each one a test green before and after the phase. If the walk breaks a line, change
   the design, not the line. Keep it a bold line, never a `- **Campo:**` line.
   Each scenario names its test file in backticks (`lib/a.test.js`, `tests/test_a.py::test_x`);
   `plan-check` rejects one that does not, except in a `docs` phase.
   Close the block with one bullet `- Impacto externo: <...>`: search past the repo, in
   the other projects of the workspace, the integration contracts (`docs/integraciones/`
   when it exists) and the external flows (webhooks, jobs, EAs, deploys, other sessions'
   tools) that consume what the phase changes. Name each one and how the phase keeps it
   working; a consumer that breaks is a scenario above, and a contract that changes is its
   own phase, first. With none, write ``- Impacto externo: ninguno — `<the exact search>` ``.
   `plan-check` rejects a phase without the block, without a scenario or without that line.
7. **NO tocar** — the blast radius the executor must not cross.
8. **Modelo** — `haiku` or `sonnet`, plus one line saying which rule below decided it.
   In `clasico` mode this model implements every phase. In `hermes` mode it is the
   FALLBACK implementer: the phase goes to Ragnar first, and to this model only
   when all 5 Ragnar slots are busy (`cupo-lleno`), when the user asks for it, or when the
   user says yes to a question (third failure, fixed ports / a shared database). The
   orchestrator never picks it on its own; when it falls back, it uses exactly this value.

   `haiku` ONLY if ALL THREE hold (Haiku executes a closed plan, it is bad at building
   one — alone it scored 30% where Haiku+Sonnet scored 70%):
   - 1-2 files, and the code to write or the exact edit is already pasted in the phase;
   - the executor never has to choose what to read (no search, no "find where");
   - the verification is one binary command. Typical: rename, config/flag edit, add a
     field mirrored from one already pasted, boilerplate cloned from a pasted example.

   `sonnet` for everything else: 3+ files that must agree, debugging, anything that
   needs judgment about what to read, UI, migrations, auth/money/data paths.

   Never `opus` (or `fable`) for the implementer — only when the user asks for it in
   their own words. Reviewers are the exception: every reviewer, re-reviewer, the final
   review and judgment-day judges run on `opus`, whatever this field says.
   If unsure, `sonnet`: the savings from a wrong `haiku` are smaller than the retry.
9. **Grupo** — the group id from `## Grupos` (`G1`). The phase appears in that group's line.
10. **Tipo** — exactly one of `backend`, `frontend`, `ui`, `migracion`, `test`, `debug`,
    `docs`, `conexion`. `ui` phases need the screenshots of field 5. `conexion` is the phase
    that wires the group's parallel pieces together: it runs alone, after the others were committed.
11. **Ejecutor** — `ragnar` by default. `opus` ONLY when the phase touches `.env*` or
    secrets: Ragnar may not even name `.env`, so the plan checker rejects a `ragnar` phase
    whose Archivos mentions it, and Opus does that phase itself. Not a way to pick a model.
12. **Mapa de impacto** — mandatory in a v2 plan, and its block goes before `NO tocar` inside
    the phase. Each line names one search the executor actually ran for a symbol, a command or
    a payload the phase touches, and the table says what happens to every file the search finds.
    Exact format:

    ```markdown
    **Mapa de impacto**

    - Búsqueda: `rg -n "<símbolo>" <ruta absoluta> <ruta absoluta>`

    | Uso | Flujo | Qué le pasa | Prueba |
    |---|---|---|---|
    | `<ruta>:<línea>` | <flujo que lo usa> | <qué cambia para él> | <test que lo cubre> |
    ```

    - Each search covers **every** repo of the workspace and `docs/integraciones/` when it
      exists, with absolute paths: the consumer outside the phase's repo is what breaks the
      phase after it ships.
    - `plan-check` runs every search again, without shell, from the repo root of the plan, and
      rejects a file it finds that is not in the `Uso` column. The plan file itself and the
      files of the phase's `Archivos` are exempt.
    - Flags: only the search flags of the whitelist in `ragnar/lib/impactmap.js`. No `--pre`,
      `--hostname-bin`, `-z`, `-q`, `-m`, `-E`, `-v`, `-d`/`--max-depth`, `--max-filesize`,
      `--files`, `-c`, `--json`, `-0`, `--stats`, `--`, no lone `-`, and no network paths: two
      leading separators in any mix, `//h`, `\\h`, `/\h`, `\/h`, or `\??\` (a pattern that
      starts that way goes with `-e`). No shell operators outside quotes, so `|`, `;`, `&`,
      `<`, `>`, a backtick and `$(` are errors; a quoted `|` is a regex, not a pipe.
    - Every row names the flow that uses the symbol and the test that covers it: a row without
      its test is how a consumer breaks unnoticed.
13. **Tests de aceptación** — mandatory unless `Tipo` is `docs`, and its block goes before
    `NO tocar` inside the phase. The file belongs to the judge, never to the executor: it does
    not go in `Archivos`, it is committed before attempt 1, and `NO tocar` covers it. Exact
    format:

    ```markdown
    **Tests de aceptación** — `<ruta del archivo de test, que NO va en Archivos>`

    - <escenario binario>
    ```

    - One scenario per binary point of the Criterio de aceptación: a test that fails today, for
      the reason the phase states.
    - A `sonnet` subagent writes the file before attempt 1 and Opus reviews it: every scenario
      must fail today, and for the right reason.
    - A `docs` phase carries no Tests de aceptación, and `plan-check` rejects the block in a
      v2 phase without the file, without a scenario, or with a file that is also in `Archivos`.

**Spec reviewed with `/revisor`.** When the spec has a `recorrido-<slug>.md` next to it, every phase names the
walkthrough steps it implements (`R1.2`, anywhere in the phase), and its Tests de aceptación block names the steps it
proves, the state tables it turns into a parametrized test (`M1`) and the applied answers and edges it proves (`P3`).
A gap of the spec found while planning goes to a `## Riesgos` section of the plan with its test; it never reopens the
spec.

Banned phrasings — rewrite any phase that contains one: "según lo definido arriba",
"los cambios necesarios", "los endpoints correspondientes", "testear que funcione",
"continuar con lo anterior", "seguir el patrón existente".

Every phase leaves the repo green and committable. Everything ships behind a flag.

## Step 3 — Self-review before handing over

Run all seven filters against every phase. Fix what fails; do not report the fixes.

1. **Amnesia** — cover the rest of the document. Is the phase still executable on
   its own? If it needs another phase to make sense, rewrite it.
2. **Comando** — is there an exact command that fails today and passes after? If
   the criterion is "que funcione", it is not a phase yet.
3. **Tamaño** — crossing two repos/services? Split it: a cross-repo phase cannot
   leave the repo green. Too small? Two adjacent phases that touch the same files
   or repeat the same shape get merged. More than ~40 phases in the whole plan
   means it is cut too fine — merge before handing over. A phase is also at most
   4 code files (tests and `.md` do not count), one single repo and one new
   interface: anything bigger is split, and `plan-check` errors over the 4 code files.
4. **Modelo** — every `haiku` phase passes all three conditions of field 8. If one
   fails, change it to `sonnet`. A phase you cannot confidently call closed is not.
5. **Plan checker** — run
   `node "$HOME/AppData/Local/hermes/ragnar/bin/ragnar.mjs" plan-check <scratchpad>/plan-<slug>.md`.
   It must exit 0 with `errors: []`. Fix every error it lists and run it again. On a machine
   without Ragnar (that file does not exist), skip this filter and say so in the report.
   A new plan (first commit after `PLAN_RULES_V2_SINCE`) comes out with `v2: true`, and its
   impact searches really run: if `plan-check` says it cannot find rg, install ripgrep or
   define `RAGNAR_RG`; never delete the search.
6. **Premises.** A phase is not ready until each point holds; a missing point is an Important finding.
   1. Every claim about the code cites `path:line`, read in this session, never from memory or from the plan.
   2. Every claim about external behavior (a CLI, the OS, a service, a library) is measured, and the command with
      its output is pasted in the phase.
   3. Each new behavior has input → output examples; a state machine has its table of states and transitions.
   4. Each step that can fail says what happens when it fails ("if step k fails, ...").
   5. Each parser or validator lists at least 10 hostile inputs with their expected result.
   6. Degenerate inputs (empty, one item, duplicates, huge) and failing dependencies (timeout, ENOENT, non-zero
      exit) are rows of that table.
   7. Each behavior has a negative check: a named mutation that must make a test fail. Fixtures use a distinct
      value per field, so a swapped field cannot pass.
   8. UI: a measured budget at 360 and 1280 px (what fits, what wraps), in both themes.
   9. `rg` of every symbol the phase adds or changes, across every phase of the plan and the spec: no other phase
      redefines or contradicts it.
   10. A "Do not add" line names what stays out of scope.
   11. The Verificación runs only the phase's own test files: no pipe and never the full suite.
7. **Cobertura del recorrido** — when the spec has a `recorrido-<slug>.md`, run
   `node "$HOME/.config/opencode/skills/revisor/scripts/check-cobertura.mjs" <recorrido> <plan> <spec or terreno> --escribir`
   (the spec when it has `## Máquinas de estado`, otherwise `recorrido-<slug>.terreno.md`).
   It must exit 0: every walkthrough step has a phase that implements it and a test that proves it, every state
   table has its test, and every applied answer and edge `P<n>` has its test.

## Step 4 — Stop

Report five things: the file path, the phase order, which phase ships on its own,
which phase is riskiest and why, and the command that executes it in the session's harness
mode: `/ragnar-fase <scratchpad>/plan-<slug>.md` in `hermes`, and in `clasico` `/clasico-fase <scratchpad>/plan-<slug>.md`.

Then STOP. Do not implement. Do not start phase 1. The user reviews the file first.
