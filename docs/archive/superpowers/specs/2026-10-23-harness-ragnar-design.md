# Harness C — Opus plans, Ragnar builds, Opus decides

Date: 2026-10-23 · Status: draft for approval · Owner: Yainiel

## 1. Intent

Today every implementation phase runs on a paid sonnet subagent. Ragnar (Hermes Agent with
`deepseek-v4-flash`, local, free) can already implement, run tests and drive a browser. This
harness moves implementation from sonnet to Ragnar, keeps Opus as the planner and the judge,
and turns every Ragnar failure into measured data that makes the next plan better.

Why it matters:

- **Cost.** Sonnet implementation is the largest recurring agent cost. Ragnar costs nothing.
- **Learning loop.** Every phase, pass or fail, leaves a uniform record. A weekly review of
  those records changes Ragnar's harness (SOUL.md, skills, plan template) on evidence, not
  hunches.
- **Speed.** Plans are cut into groups of phases that run in parallel, each in its own copy
  of the repo, with a final connection phase per group.

## 2. Goals, non-goals, anti-goals

**Goals**

1. Ragnar implements every phase that it can; sonnet only enters with the user's explicit
   permission after Ragnar fails 3 times.
2. Opus — never Ragnar — decides when a phase is done, with its own evidence.
3. Every phase leaves one Engram record in a fixed format, so pass rates per phase type can
   be computed.
4. Plans run parallel groups whenever the files do not overlap.

**Non-goals**

- Replacing Opus as planner or reviewer. Ragnar never plans, never reviews, never commits.
- Automating the weekly analysis into a fixed report generator (the first weeks are done by
  hand by Opus; automation comes later if the format proves stable).
- Changing the Ragnar panel. It already shows tasks, history and the manual close.

**Anti-goals — failure even if it "works"**

- Opus tells the user a phase is done because Ragnar wrote `ESTADO: HECHO`.
- A phase silently escalates to sonnet without the user being asked.
- A phase closed by the user from the panel is counted as a Ragnar failure.
- Ragnar touches `.env`, secrets, production, git history or branches.
- Two parallel phases edit the same file and the merge is resolved by guesswork.

## 3. Constraints (already in force, restated so the builder cannot miss them)

- Plan before implementing; the user approves the plan explicitly ("sí", "ok", "procede").
- Never test in production. Backup before destructive changes.
- **No branches without permission.** Parallel copies are git worktrees in detached HEAD
  under `<repo>/.worktrees/`, as the workspace rules already require.
- Ragnar never commits, pushes or creates branches (already in SOUL.md). Opus commits after
  review, conventional commits, no AI attribution.
- Ragnar never reads, writes or prints `.env` files or secrets. Any phase step that needs
  one is cut out of the Ragnar phase and done by Opus (or sonnet, with permission).
- Strict TDD; a test that never failed does not count.
- UI is not done until rendered and screenshotted in both themes at real breakpoints.
- Everything the user reads is español latino with tú; code follows the project language.
- Engram records for this harness use `project: tradestars` unless the phase belongs to a
  repo whose project key is explicit (Sell-Brain → `sell-brain`, etc.).

## 4. The flow (approved by the user)

### Step 1 — Request → questions → spec
The user gives Opus a request. Opus analyzes it, asks questions one at a time, and writes a
spec. Requests that are really several projects are split into separate specs first, in an
agreed order (dependencies first).

### Step 2 — Plan in parallel groups
Opus writes the plan with `/plan-fases`, extended as follows:

- Phases are arranged in **groups**. All phases in a group run in parallel. Groups run one
  after the other.
- **No two phases in the same group touch the same file.** Anything shared (route
  registration, a menu entry, an index file, a schema both sides need) goes into the group's
  **connection phase**, which runs alone after the group's parallel phases pass.
- Every phase carries the eight `/plan-fases` fields, plus:
  - **Patrón a clonar** — the existing file to copy, with its path, and what to change.
  - **Validación visual** (UI phases only) — URL, breakpoints, both themes, the clicks or
    flow to walk, and the screenshot folder (see Step 4).
  - **Ejecutor** — `ragnar` by default; `opus` for any step that touches `.env` or secrets.
    The `Modelo` field (`haiku`/`sonnet`) stays as the fallback model if escalation happens.
- Phases are written in Spanish (Ragnar's language), with code and paths verbatim.

### Step 3 — Coverage check before execution
Before the first phase runs, Opus checks spec and plan against the user's original request
text, point by point: every function, flow, role, reminder and export the user named maps to
a phase. The check is written into the plan file as a table "pedido del usuario → fase".
Anything unmapped is fixed before execution. The user approves the plan after seeing it.

### Step 4 — Ragnar executes one phase
Opus dispatches the phase to Ragnar in its own worktree:

```
hermes.exe --in <worktree> -m deepseek-v4-flash --provider custom --usage-file <file> \
  -z "Ejecuta la Fase N de <plan.md>. Lee primero las reglas generales. Tu carpeta es <worktree>. Haz solo esa fase."
```

Parallel phases of a group are dispatched together, one Hermes process per worktree.

For UI phases Ragnar validates visually before reporting, with its own browser tools
(`browser_navigate`, `browser_click`, `browser_type`, `browser_snapshot`, `browser_console`,
`browser_vision`, `browser_cdp`): it walks the flow, checks the console for errors, and saves
screenshots to `<worktree>/.ragnar/shots/fase-N/` named `<breakpoint>-<theme>-<step>.png`.
Opus may also send Ragnar on a pure debugging errand ("abre esta URL, reproduce este flujo,
dime qué sale en consola y en red") without any code change; that errand is a phase of type
`debug` with its own record.

Ragnar ends with its report and one of `ESTADO: HECHO | BLOQUEADO | FALLIDO`.

### Step 5 — Opus decides
Regardless of Ragnar's `ESTADO`, Opus:

1. runs the phase's verification command itself in the worktree;
2. reads the full diff and checks it against the phase's file list and "NO tocar";
3. for UI phases, opens the screenshots (and renders it itself if the screenshots are
   missing or doubtful);
4. decides **pasó** or **falló**, with the exact cause.

Pasó → next phase (or the connection phase, when the whole group passed). Falló → a
**correction phase**: same worktree, prompt carries the exact failure (command + output tail
or the diff line that breaks the rule), attempt counter +1.

### Step 6 — Three failures → ask the user
After the 3rd failed attempt of the same phase, Opus stops that phase and reports to the user:
what the phase was, the three causes with evidence, and the question "¿se la paso a sonnet?".
Nothing escalates without a yes. The exact Ragnar failure is recorded in Engram (Step 9)
before asking. Other phases of the group keep running; the connection phase waits.

### Step 7 — Secrets
Steps that touch `.env` or secrets are never in a Ragnar phase. Opus does them itself, or a
sonnet subagent does them with the user's permission.

### Step 7b — Worktree environment (decided by the user)
Ragnar needs the real environment to start the worktree and validate the real code visually.
When Opus creates a worktree it also:

- copies the repo's local `.env` file(s) into the worktree (gitignored there too; Opus checks
  `git check-ignore` before Ragnar starts, so a copied `.env` can never be committed);
- installs dependencies (`npm install` or the project's equivalent);
- assigns the worktree its own dev-server ports, written into the phase prompt, so parallel
  UI phases do not collide.

Ragnar may **run** processes that load the `.env` (tests, dev servers), but never opens,
prints, edits or copies it. A phase that needs a new or changed variable is split: Opus makes
the `.env` change, Ragnar does the code. Ragnar stops every dev server it started before
reporting (workspace rule: stop processes as soon as they are not in use).

Shared local database: phases in the same group never both run migrations or reseed data;
any schema change goes in its own phase or in the connection phase (my call).

### Step 7c — Teardown: nothing keeps running (decided by the user, high priority)
The machine has saturated before from background terminals left running. So, as soon as Opus
gives its verdict on a phase (pass, fail, escalation or user close):

1. **The Hermes process is gone.** If it is still alive (Ragnar idle after reporting, hung on
   a retry, waiting on a 429), Opus kills its tree (`taskkill /T /F` on the root, found the
   same way the panel's close does).
2. **Its session is closed in `state.db`.** A killed process never writes `ended_at`, and the
   panel then shows it as running forever. Opus marks it `ended_at = now`,
   `end_reason = 'killed'` (or keeps `closed_from_panel` if the user closed it).
3. **Everything the phase started is down.** Any dev server, test watcher, browser, or
   process whose command line or cwd is inside the worktree is killed. Docker containers or
   compose projects started for the worktree are stopped and removed (`docker compose -p
   <worktree-project> down`).
4. **Proof, not trust.** Opus lists processes whose command line references the worktree
   path and the open sessions for that cwd; both lists must be empty before the next phase
   is dispatched. That listing goes into the phase's Engram record.
5. **Sweep at both ends.** Before the first dispatch and after the last phase, Opus runs the
   same check across every `.worktrees/` path and every open Hermes session with no live
   process, and cleans what it finds.
6. **A worktree is removed only after everything in it is in `main`** (decided by the user).
   Teardown stops processes, never deletes code. Before `git worktree remove`, Opus proves:
   - `git merge-base --is-ancestor <worktree HEAD> main` succeeds, so every commit of the
     worktree is already in `main`;
   - `git status --porcelain` in the worktree is empty, so there is no uncommitted or untracked
     work (the copied `.env` and `node_modules` are ignored and do not count).
   If either check fails, the worktree stays and Opus reports it. `git worktree remove --force`
   is never used. Since `main` only moves with the user's OK, a worktree is never removed
   without the user having approved the merge first.

Panel complement (my call): a lane whose session has no live process (no lease, no matching
process) is shown as "sin proceso" instead of "sin actividad", so a ghost is visible at a
glance even if a sweep missed it.

### Step 8 — Manual close from the panel
If a Ragnar session ends with `end_reason = closed_from_panel`, it is **not** a failure and
does not consume an attempt. Opus stops dispatching that phase and asks the user why they
closed it. Detection: query `state.db` for the session (same model, same worktree path,
started after the dispatch) — the logic already exists in `hermes-bench/closed.mjs`.

### Step 9 — One Engram record per phase
Every phase outcome, pass or fail, saves one observation:

- `project`: the repo's project key
- `type`: `learning`
- `topic_key`: `ragnar/fase/<plan-slug>/<fase-n>` (upserted per attempt)
- `title`: `Ragnar fase <n> <tipo>: <pasó|falló|escalada|cerrada por usuario>`
- content, fixed fields:

```
plan: <path>            fase: <n>           tipo: <backend|frontend|ui|migracion|test|debug|conexion>
modelo: deepseek-v4-flash   intentos: <k>   resultado: pasó | falló | escalada | cerrada-por-usuario
causa: <exact cause of each failed attempt, one line each; "—" if passed first time>
evidencia: <verification command + last lines of output, or diff line>
tokens: <input/output from usage file>      duración: <minutes>
```

### Step 9b — Commits inside worktrees (decided by the user)
Opus may commit **inside a worktree** (detached HEAD) without asking, once a phase or group
passes, so the next group's worktrees start from that code and from the plan file. Those
commits are local, never pushed. Nothing reaches `main` without the user's explicit OK, every
time.

### Step 10 — Close
When every group passed, Opus reviews the whole result against the spec and the coverage
table, merges the worktrees into the main working tree, runs the full verification, and
commits (after the user's OK, as usual).

### Step 11 — Weekly analysis
Once a week Opus pulls the `ragnar/fase/*` records, computes pass-rate per phase type and the
most frequent failure causes, and proposes concrete harness changes (a SOUL.md rule, a skill,
a change to the plan template). The user approves each change; changes are versioned in the
Hermes repo.

## 5. Decided vs left to the builder

**Decided by the user:** Steps 1-11 above, parallel groups + connection phase, Opus as sole
judge of "done", 3 attempts then ask, no `.env` for Ragnar, `closed_from_panel` ≠ failure,
records for successes too, weekly analysis, Ragnar's browser debugging as a tool Opus can use.

**My calls (to check while reading):**

- The harness lives as a new section in `~/.claude/docs/planning-and-execution.md` plus a
  change to `commands/plan-fases.md` (the new fields), and a new command
  `commands/ragnar-fase.md` that dispatches one phase and runs Step 5.
- Screenshot folder `<worktree>/.ragnar/shots/fase-N/`, gitignored.
- Record format and `topic_key` in Step 9.
- The weekly analysis is manual at first.
- Ragnar becomes the **default implementer for every plan**; sonnet is only the escalation
  path. Step 5 *is* the per-phase review (Opus), replacing the separate per-phase reviewer
  subagent. The rest of `planning-and-execution.md` stays: Minor findings go to the ledger,
  each group ends with the full suite of the touched package (the group plays the role of a
  block), `judgment-day` only on 🔒 groups at that gate, and the plan closes with the final
  review, `/security-review` and the full `verify`.
- The deliverable of this design is the harness itself, proven with a dry run (a stand-in
  Hermes, as `HERMES_BIN` in hermes-bench). The jerarquías pilot is the first real plan
  after it, with its own spec.
- **At most 5 Ragnar processes at once** (confirmed by the user 2026-10-23). Measured 2026-10-23 on `api.nan.builders` with a
  6-call task: 1, 3, 5 and 8 parallel processes all passed with flat latency (~110-120 s);
  12 parallel failed with `HTTP 429 … Limit type: max_parallel_requests. Current limit: 7`.
  The limit is 7 in-flight requests per API key, shared with interactive Ragnar sessions and
  with Hermes' own subagents, so 5 leaves 2 slots of headroom. RAM is not the constraint
  (~250 MB per process, 32 GB machine). Groups with more phases queue. On a 429 the
  dispatcher waits for the reset time the provider reports and does not count it as an
  attempt.

**Left to the builder:** the exact script that dispatches and watches a Ragnar process, how
worktrees are merged after a group, and how Opus waits on parallel Hermes processes.

## 6. First use

The Sell-Brain HR module is 5-6 sub-projects. Jerarquías goes first (attendance and approvals
depend on it). Pilot proposal: the jerarquías CRUD as the first plan through this harness.
