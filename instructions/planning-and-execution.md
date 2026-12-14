# Planning & Execution

Read this before any multi-step implementation work: a feature, a refactor, a
migration, a bug that touches more than one file.

## Why this file exists

Measured over 3,650 user turns and 33,739 tool calls of this user's history: the
plans are good. The gap is everything after the plan — verification and context
management. Five failure modes, each with a gate that closes it and a tool
already installed to enforce it.

| Measured failure | Gate | Tool |
|---|---|---|
| Plan degrades — 117 compactions in one session, 126 manual `/compact` | Plan lives in a file; each phase runs in isolated context | `/plan-fases` → `/ragnar-fase` |
| Zero browser calls in 33,739 tool calls, against 91 "no se ve / no carga" complaints | A UI change is not done until it has been rendered and screenshotted | `chrome-devtools-mcp:chrome-devtools` or playwright MCP |
| 1 test run per 12 edits, with "Strict TDD" declared | Test written first, seen failing first | `test-driven-development` + `verification-before-completion` |
| Memory write-only — 261 saves vs 26 searches | Search before building | `mem_search` / `mem_context` |
| Library APIs answered from training data | Fetch the real docs | context7 MCP |

## The workflow

Each step names the tool. Do not improvise a substitute.

1. **Recall** — `mem_search` on the feature area. Past decisions, past bugs,
   past conventions. Never start cold on a codebase with history.
2. **Understand** — `brainstorming` for anything creative or
   ambiguous. Settle WHAT before HOW. `systematic-debugging` when
   the work starts from a bug or a failure.
   When the work needs a spec (a feature or a behavior change, not a one-file fix), write it with
   `/revisor redactar` (template with capabilities, definitions and state tables, checked by
   `check-estados.mjs`), then run `/revisor` once. It returns the walkthrough, the questions and a pre-reviewed
   block for every option; the answers are applied with `aplicar-bloques.mjs` and verified by script, never by
   another LLM round. A finding after that goes to the plan as a risk with its test; it never reopens the spec.
3. **Plan** — `/plan-fases <feature>`. Writes `<scratchpad>/plan-<slug>.md` and stops: the
   session's scratchpad, never a repo's main checkout, and the plan carries a `## Worktrees`
   section that `/ragnar-fase` follows literally.
   **Plans, specs, designs and reviews run on Opus — always** (user rule, 2026-10-22).
   Sonnet and Haiku only execute phases. The orchestrator writes the plan itself and
   never delegates it to a cheaper subagent. Enforced: `/plan-fases` pins `model: opus`,
   and `agent-model-guard.js` rewrites any planning, spec, design or review dispatch to
   `opus`, whatever model it asked for.
   For a formal spec cycle, the `sdd-*` chain instead (see
   `sdd-orchestration.md`).
4. **Review the plan** — the user reads the file and applies the five filters:
   amnesia, exact command, size, model, plan checker (`ragnar plan-check` exits 0;
   only where Ragnar is installed). Nothing executes before this.
   When the plan comes from a spec reviewed with `/revisor`, run `/revisor plan`
   (`check-cobertura.mjs <recorrido> <plan> <spec or terreno>`: the spec when it has `## Máquinas de estado`,
   otherwise `recorrido-<slug>.terreno.md`) and get exit 0 before the user reads the plan.
5. **Clear** — the planning conversation is dead weight once the file exists.
   Everything needed is in the file.
6. **Execute** — depends on the harness mode. The session-start context says it in its
   `HARNESS MODE:` line; `/harness` shows it and switches it (from the next session).
   Everything else in this manual is the same in both modes.
   - **`clasico`:** `/clasico-fase <scratchpad>/plan-<slug>.md` — never
     `subagent-driven-development` (user decision, 2026-12-01: its implementer
     prompt ran tests while iterating and the full suite before committing, against the
     run-once rule, and the orchestrator overrode most of its loop anyway). One subagent per
     phase on the phase's `Modelo` follows `~/.config/opencode/instructions/contrato-implementador.md`: it
     writes the phase's acceptance tests first and commits them red, implements without
     running tests, runs that file once at the end, fixes until green and reports. Opus only
     runs the handoff (green pasted, acceptance file unchanged since its red commit, files
     inside `Archivos`), commits and dispatches the next phase in the same turn; the opus
     review runs in the background and its findings are fixed by a sonnet subagent in the fix
     lane, in parallel. Worktrees are still made only with `$R` (defined in the `hermes`
     paragraph). The close is `/ragnar-fase` section 11, as in `hermes`.
   - **`hermes`:** the rest of this step.

   `/ragnar-fase <scratchpad>/plan-<slug>.md`. Hermes (Ragnar,
   `deepseek-v4-flash`) is the default implementer: one Ragnar per worktree and at most 4 per session,
   at most 5 across all sessions (the CLI enforces it), all phases of a repo in that repo's development
   worktree, or in a lane worktree for the groups the plan marks `— carril N` — the one its `## Worktrees`
   names, `nuevo` created once with
   `$R worktree-create`, `existe` taken as it is (adopted with `$R worktree-adopt` only
   when it has no `meta.json`, with the user's OK) — where `$R` is
   `node "$HOME/AppData/Local/hermes/ragnar/bin/ragnar.mjs"` — and Opus judges and
   commits there, then fast-forwards `main`. Ledger at
   `.harness/ledger/<plan>/progress.md`.
   Phases of one group are dispatched one after another in their worktree, each one as soon as the previous
   passed its handoff (`/ragnar-fase` section 4a) and was committed, never waiting for Opus's own verification,
   the mutants or the review, which run in the background (section 4b); groups of different lanes run in parallel.
   The port slot is lent by `dispatch`: taken when a phase launches, returned when it ends; with none free it
   exits 1 naming who holds them — stop and tell the user. The worktree stays this session's
   (owner in `meta.json`) while it waits for the user's OK. Only Opus moves `main`, after that
   OK in the user's words: `MAIN_OK=1 git -C <repo> merge --ff-only <sha>`; Ragnar and
   subagents never. After the fast-forward and the push, `$R worktree-release --worktree <w>`.
   A plan's worktree is kept after the release and reused for the next piece of work (find a
   free one with `$R worktree-list --repo <repo>`); nothing deletes worktrees in the background.
   A lane is only for groups that run in parallel and is deleted once it is merged into the
   principal. At a plan's close each repo keeps at most one free worktree; merged, clean ones
   beyond it are deleted with `scripts/worktrees.js limpiar`, never `git worktree remove --force`
   or `prune`. `/limpiar-worktrees` cleans what is left over, and never touches what is not
   merged into the main branch, has changes, or a live session owns.
   **Fallback — the previous harness, unchanged:** a phase goes to a fresh subagent, briefed
   with `~/.config/opencode/instructions/contrato-implementador.md` as `/clasico-fase` does, ONLY when all 5 Ragnar slots are busy
   (`cupo-lleno`, no question asked), when the user asks for sonnet or haiku in their own
   words, or when the user says yes to a question (third failure, fixed ports / shared
   database). **Opus never picks haiku or sonnet over Ragnar on its own.**
   **Model per phase (both modes):** dispatch every implementer subagent with an explicit `model` parameter
   equal to the phase's `Modelo` field (`haiku` | `sonnet`). Never omit it, never
   upgrade it on your own, never `opus`/`fable` for an implementer without the user
   asking for it in their own words (`agent-model-guard.js` denies it anyway).
   **Reviewers run on `opus`** (user policy, 2026-10-20: the stronger model reviews the
   weaker one): dispatch every reviewer, re-reviewer and final review with
   `model: "opus"` and a description starting with "Review" / "Re-review" /
   "Final ... review" — that is how the guard recognizes them. judgment-day judges pin
   `opus` in their own definition. If a `haiku` phase fails
   its verification, retry that phase ONCE with `sonnet`; do not retry on Haiku.
   Plan without a `Modelo` field: use `sonnet`. Check the mix with `/costo`.
   **Review and test cadence** — applies only to plans STARTED after the plans in
   progress on 2026-10-20 finish; a plan already executing keeps the review strategy
   written in its own file. (Measured on Atenea F3, 2026-10: 710 subagent runs,
   34% of agent-hours were fix rounds, 1011 full-suite runs — the per-phase "fix every
   Minor + run everything" policy cost about half the wall-clock for no gain in final
   quality):
   - Per phase: ONE reviewer, in the background (user rule, 2026-11-16, both modes). The
     implementation never stops for a review nor for Opus's own verification: the next phase
     is dispatched as soon as the previous one passed its handoff (`/ragnar-fase` section 4a)
     and was committed. Critical, Important and spec
     failures are fixed in parallel in the fix lane and merged into the principal between
     phases (`/ragnar-fase` section 5b); only phases that depend on what a fix changes, the
     group gate and the close wait for it. Minor findings go to the ledger, never into a fix
     round.
   - Whole picture before any solution, not only before a fix (HARD GATE 7, user rule
     2026-10-29): a plan phase, a design or a fix is checked against every reader and
     writer of the state it changes, and against the other projects, integration
     contracts and external flows that consume it, before anyone implements it. What must
     not break is written down as `**Must keep working**` scenarios (plan phases: inside
     Criterio de aceptación, `/plan-fases` field 6, with its `Impacto externo` line, and
     `plan-check` rejects a phase without them; fixes: the contract's Part A).
     A solution that breaks something else opens a fix-and-break loop.
   - Every fix dispatch (fix round, judgment-day fix, escalation) opens with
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
     came from the prescribed design, executed faithfully. The brief goes back once to the
     reviewer that found the findings before anyone implements it (Part A step 7);
     `agent-model-guard.js` denies a fix dispatch without `Plan revisado: aprobado`.
   - Every re-review sees only the fix diff (`git diff <sha before>..<sha after>`) and
     checks that each previous finding closed with its test. A new Critical or Important
     finding outside that diff is still fixed in the next round; a new Minor goes to the
     ledger. What stops is re-reading the whole range every round.
   - A finding that survives a fix round is not handed back to the implementer: the
     orchestrator root-causes it with `systematic-debugging` and writes the
     next fix brief itself. This overrides the superpowers loop's "rounds 1-3 resume the
     implementer".
   - Every reviewer returns, for each Critical or Important finding, its root cause
     (file:line), the fix it proposes and what that fix could break (contract section
     `## Reviewer`). Pass the contract path in every review dispatch.
   - Implementers self-check, and reviewers check every diff against,
     `~/.config/opencode/instructions/fallas-recurrentes.md`. Pass its path in both dispatches.
   - Per phase, tests: only the plan's tier-1 command (related tests + incremental
     typecheck). This overrides the implementer prompt's "full suite before commit".
   - Per block (4-8 phases): the tests of every file the block changed, once (never
     the full suite). There is no Minor wave (measured 2026-10-16 to 30: the review
     chain cost 3× implementing). `judgment-day` only on 🔒 blocks, once, at this gate;
     after 3 judging rounds, root-cause what is left before asking the user for another.
   - End of plan: final whole-branch review + `/security-review` + the changed-file
     tests. The full suite runs only once, on `main` after the merge and before a
     deploy (user rule, 2026-10-28).
     Nothing Critical or Important open when the plan closes. Minors stay in the ledger
     and go to the user in the close report; nobody fixes them unless the user asks.
7. **Verify** — see Hard gates below.
8. **Review** — `/code-review` for correctness; `judgment-day` only for money, auth and
   real data, at the block gate, not per phase, and never for harness hooks or scripts;
   `/security-review` before anything user-facing ships.
9. **Close** — `finishing-a-development-branch`, then
   `mem_session_summary`.

## Hard gates — never skipped, never negotiated

- **No "done" without evidence.** A pasted command output, a passing test, or a
  screenshot. `verification-before-completion` exists for exactly
  this. "Should work" is not evidence.
- **UI is not done until it has been SEEN.** Render it, screenshot it, judge the
  pixels — never the JSX. Both themes, the real breakpoints. Use
  `chrome-devtools-mcp:chrome-devtools` or playwright. This gate has a 0%
  compliance rate historically; it is the single highest-value habit to fix.
- **A test that does not fail before the fix is not a test.** Mutation-catching
  or it does not count. Never soften a failing test to make it pass; fix the code.
- **Every phase leaves the repo green and committable.** A phase that cannot is
  cut wrong — split it.
- **Library or framework question → context7, not memory.** Resolve the library
  id, query the docs. Training data lags reality; guessed APIs are the quiet
  failure mode nobody catches in review.

## Tool routing

| Situation | Reach for |
|---|---|
| Ambiguous or creative request | `brainstorming` |
| Bug, test failure, unexpected behavior | `systematic-debugging` |
| Multi-step implementation | `/plan-fases`, then by harness mode: `hermes` → `/ragnar-fase` (subagent on the phase's `Modelo` only on `cupo-lleno` or when the user asks); `clasico` → `/clasico-fase` |
| Show or switch the harness mode | `/harness [hermes \| clasico]` |
| Formal spec-driven change | `sdd-*` chain (`sdd-orchestration.md`) |
| Writing any feature or bugfix | `test-driven-development` |
| 2+ genuinely independent tasks | `dispatching-parallel-agents` |
| Any UI or visual change | `frontend-design:frontend-design` / `ui-ux-pro-max`, then a browser MCP to verify |
| Charts, dashboards, data viz | `dataviz` |
| Library, framework, SDK, CLI question | context7 MCP |
| Expo / React Native / EAS work | `expo:expo-overview` first, it routes |
| Reviewing finished work | `/code-review`, `judgment-day`, `/security-review` |
| Receiving review feedback | `receiving-code-review` — verify before agreeing |
| Splitting a large change | `work-unit-commits`, `chained-pr` |
| Cleanup pass, no bug hunt | `/simplify` |

## Context discipline

- One session, one unit of work. Finish, then `/clear`.
- More than two `/compact` in a session means the session should have ended.
  Open a fresh one and hand it the plan file.
- The plan file and the ledger are the memory. The chat is not.
- After compaction, trust the ledger and `git log` over recollection.

## Where rules live

- Universal, every project, every session → this file, or `~/.config/opencode/AGENTS.md`
  if it is one line. This layer is always in context, so it is the expensive one.
- Universal but only relevant to SOME files — una regla en `~/.config/opencode/rules/`.
  OpenCode las carga en cada sesión (`instructions: ["rules/*.md"]` en `opencode.jsonc`), así que
  se escriben cortas y con el "aplica cuando" en la primera línea. Testing, verificación de UI y
  código de riesgo viven ahí.
- One project only (mirroring rules, integration contracts, stack, commands) —
  `AGENTS.md` del proyecto, o su `.opencode/` si son agentes, órdenes o skills propias.
- A repeatable procedure — a slash command in `~/.config/opencode/commands/` or a skill.
- Something that must ALWAYS happen, not just be remembered — a plugin hook. Text
  informs; only hooks compel.

A rule typed twice into a prompt is a rule filed in the wrong place.
