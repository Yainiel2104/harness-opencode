---
description: "Execute a /plan-fases plan in the clasico harness — one sonnet/haiku per phase writes its tests, implements and runs them once; Opus hands off, reviews in the background and fixes in parallel"
model: opencode/big-pickle
---
Execute: $ARGUMENTS

The clasico harness: a fresh subagent on the phase's `Modelo` implements each phase; Opus prepares the worktree,
dispatches, hands off, commits, reviews in the background, sends fixes to the fix lane and runs the close.
Never invoke `subagent-driven-development`: this command replaces it. Its implementer prompt told the
subagent to run tests while iterating and the full suite before committing, which fought the run-once rule, and its
review-then-fix-then-next loop made the implementation wait for the review.

```
R="node $HOME/AppData/Local/hermes/ragnar/bin/ragnar.mjs"
```

Ragnar implements nothing here; its CLI only makes the worktrees, lends the ports (`prestamo`) and holds the tests
lock (`tests`). Never `git worktree add`, `EnterWorktree` or `using-git-worktrees`.

Ledger: `<principal worktree>/.harness/ledger/<plan-slug>/progress.md`, one line per dispatch, verdict, commit, fix
and ruling. After a compaction or a `/clear`, trust the ledger and `git log`, never your recollection.

## 1. Preconditions — all of them, or stop

- `$R plan-check <plan>` exits 0. Paste its JSON: `groups` is the dispatch order, `worktrees` the plan's worktrees.
- The user approved the plan file, in their own words, after seeing its coverage table.
- `$R sweep --worktree <every worktree of the plan's ## Worktrees, comma-separated>` exits 0 with `clean: true`.
  Never the bare `$R sweep`. A `residual` stops you: ask the user.
- Every worktree of the plan that already exists answers `$R dueno --worktree <w>` with a `veredicto` other than
  `ajeno`. `ajeno` → another session runs it: stop and tell the user. Exit 2 (no `meta.json`) → ask the user, and only
  with their yes `$R worktree-adopt --worktree <w>`.
- **Plan review, once.** A read-only `task-high` agent (`model: "opus"`), described `Revisión del plan: <slug>`,
  re-runs every `Mapa de impacto` search, checks every `Interfaces` block against the real signatures, every
  `Must keep working` scenario against an existing or a new test, and the size of each phase (at most 4 code files,
  one repo, one new interface). Critical and Important findings are fixed in the plan and `plan-check` runs again;
  if the coverage table moved, the user approves it again.

## 2. Worktree

From the plan's `## Worktrees`, literally:

- `existe`: the folder exists, `git -C <w> status --porcelain` is empty and `$R dueno` is not `ajeno`. A worktree
  behind `main` is brought up with `git -C <w> checkout --detach main`.
- `nuevo`: first `$R worktree-list --repo <repo>`; an entry with `libre: true`, `veredicto: "huerfano"`, a clean
  status and its HEAD in `main` is reused as `existe` (update the plan line and run `plan-check` again). Otherwise
  `$R worktree-create --repo <repo> --name <slug> --base <base>` (or `--ruta` for the group form). Over the cap of
  worktrees per repo, stop and tell the user which ones exist.
- Lanes (`carril N`) are created the same way with `--name <slug>-carril-<N>`.
- Copy the plan into the principal and commit it: `docs(plan): <slug>`.
- **Baseline, once per plan.** Run, through `$R tests --worktree <principal> --cmd "<command>"` with
  `run_in_background: true`, the existing tests that the phases' `Must keep working` name. A red here is code from
  before the plan: stop and tell the user before the first dispatch.

## 3. Dispatch one phase

The phases of one worktree go one after another, in the order of `groups`; groups of a lane run in their own worktree
at the same time. Before each dispatch, check the phase's `Depende de` against the ledger: every phase it names is
committed or discarded, and every fix it consumes is joined.

1. **Brief.** Extract the phase's section to `<ledger dir>/fase-N-brief.md`:
   `awk '/^### Fase N —/{p=1;print;next} /^#{1,3} /{if(p)exit} p' <plan> > <ledger dir>/fase-N-brief.md`
   and check it is not empty. The subagent never reads the whole plan.
2. **Loan.** `$R prestamo tomar --worktree <w> --archivos <the phase's Archivos>,<its acceptance file>` (Bash timeout
   at least 360000 ms). Exit 1 → nothing ran: wait and take it again.
3. **Dispatch.** `Agent` with `model` = the phase's `Modelo` (`haiku` | `sonnet`; never omit it, never upgrade it),
   `run_in_background: true`, description `Implementa fase N: <título>`, and a prompt with only:
   - `Read ~/.config/opencode/instructions/contrato-implementador.md first: it is how you work and it overrides any other testing rule.`
   - the brief path, the absolute worktree path, the expanded test command:
     `node "$HOME/AppData/Local/hermes/ragnar/bin/ragnar.mjs" tests --worktree <absolute w> --cmd "<command>"`;
   - the report file: `<ledger dir>/fase-N-reporte.md`;
   - interfaces of earlier phases the brief cannot know, and the ledger lines of open findings in the files it
     touches. Nothing else: no history of other phases.
4. Ledger: `abierta fase N: <archivos> — préstamo <prestamoId>`.

Do not poll: the subagent notifies when it ends. Meanwhile prepare the next brief.

## 4. Handoff — the only blocking check (minutes, no test run of your own)

When the report comes back:

- `Estado: HECHO`, with the red tail and the green tail pasted, from the acceptance file.
- The acceptance file did not change after its red commit:
  `git -C <w> diff --quiet <test commit sha> -- <acceptance file>` exits 0, and that commit touches only that file.
- `git -C <w> status --porcelain` and `git -C <w> diff --stat`: every touched path is in the phase's `Archivos` (plus
  the acceptance file), nothing in `NO tocar`, no `.env*`.
- `$R prestamo soltar --worktree <w> --prestamo <prestamoId>` exits 0 (`clean: true`).

All hold → commit by paths, `git -C <w> add -- <the phase's files>` and
`git -C <w> commit -m "<conventional message>" -- <the phase's files>`, no AI attribution, then dispatch the next phase
in the same turn (section 3), then launch the review (section 5). Ledger: `fase N commiteada <sha>`.

A failed handoff, `BLOQUEADO` or `NECESITA_CONTEXTO`:

- `NECESITA_CONTEXTO` → answer from the plan or the spec, record `Ruling: <decision> — <why>`, dispatch again.
- Otherwise write `<ledger dir>/fase-N-feedback-K.md` (the command, its output tail or the diff line, and what the
  phase asked for) and dispatch a new subagent with the contract, the brief and that feedback. A `haiku` phase that
  fails is retried once on `sonnet`. A cause that comes back is root-caused with `systematic-debugging`
  before the next feedback.
- After the third failed attempt, stop that phase and ask the user, alone at the end: `¿Qué hago con la fase N?`
  Without an answer the other groups go on; the phases that depend on it wait.
- A dropped attempt is stashed by paths before anything else runs in that worktree:
  `git -C <w> stash push --include-untracked -m "clasico fase-N-K" -- <its dirty paths>`, never without paths.

## 5. Review in the background and the fix lane

The implementation never waits for the review (user rules, 2026-11-16 to 2026-11-19).

1. **Review.** Right after the next dispatch, one read-only `task-high` agent (`model: "opus"`),
   `run_in_background: true`, described `Revisión: fase N <slug>`, reviews
   `git -C <w> diff <sha before N>..<sha of N>` against the brief, the spec, `~/.config/opencode/instructions/fallas-recurrentes.md`
   and the section `## Reviewer` of `~/.config/opencode/instructions/contrato-arreglo.md`. It reads the diff; it runs no tests.
   Minor findings go to the ledger and close nothing; nobody fixes them unless the user asks.
2. **Fix brief.** A Critical, Important or spec finding gets a brief per Part A of
   `~/.config/opencode/instructions/contrato-arreglo.md` (root cause with file:line, blast radius, `## Must keep working`, the phases
   committed since N included), approved once by the same reviewer (`Plan revisado: aprobado`). Ledger:
   `arreglo pendiente fase N: <hallazgo> — <archivos>`.
3. **Fix lane.** One extra worktree, `$R worktree-create --repo <repo> --name <slug>-arreglos --base <principal HEAD>`,
   made the first time a fix is needed and kept until the close, with its own test database and Redis index exactly
   as section 5b step 3 of `~/.config/opencode/commands/ragnar-fase.md` says. One fix at a time; before each, a clean lane goes
   to `git -C <lane> checkout --detach <principal HEAD>`.
4. **Fixer.** `$R prestamo tomar --worktree <lane> --archivos <the fix's files and the test of each cause>`, then a
   `sonnet` subagent, `run_in_background: true`, described `Ronda 1 de arreglos: fase N`, whose prompt opens with the
   contract header of `~/.config/opencode/instructions/contrato-arreglo.md`, carries the brief, and adds: run only the test of each
   cause, written and seen red first, once at the end through `$R tests --worktree <lane>`; no other test, no browser.
   Its result goes through the handoff of section 4 in the lane; it is committed there by paths.
5. **Join.** A committed fix enters the principal only in a gap between phases (no live dispatch there), before the
   next dispatch: `git -C <principal> merge --no-edit <lane HEAD>`. A conflict is never resolved by hand: abort, move
   the lane to the principal's HEAD and dispatch the fix again. Ledger: `arreglo fase N unido <sha>`.
6. **What waits.** Only a phase that consumes what a pending fix changes waits for that fix to be joined; every other
   phase goes on. The third fix born of a fix review is not dispatched: it stays as `arreglo abierto` and goes to the
   user before the OK.

## 6. Block gate

When every phase of a block (4-8 phases) is finished and its reviews came back, run once the tests of every file the
block changed, through `$R tests`. 🔒 blocks (money, auth, real data) get `judgment-day` once, here. A red is a fix
(section 5).

## 7. Close

When every phase is committed or discarded, every review came back and every fix is joined or `arreglo abierto`,
read section 11 of `~/.config/opencode/commands/ragnar-fase.md` and follow it, with two replacements: wherever it dispatches
with `$R dispatch`, use a `sonnet` subagent in the fix lane as in section 5 here; and skip its Engram `ragnar/fase`
records (section 9 there), which are only for Ragnar's attempts. In short: real validation in the lab (screenshots in
both themes and every breakpoint, real requests), the plan's tests and mutants once, final review +
`/security-review`, sweep, the user's OK, `MAIN_OK=1` fast-forward of `main`, the full suite once on `main`, and the
release of the worktrees.

While the plan runs, if the UI Stop hook blocks a turn, answer in one line that the visual validation runs at close.
