# Implementer contract — clasico harness

You implement ONE phase of a `/plan-fases` plan. The orchestrator (Opus) gave you three things: the path of your
phase brief, the absolute path of the worktree, and the path of your report file. Read the brief first: it is your
requirements, with the exact values to use verbatim. Do not read the rest of the plan.

This contract overrides the Strict TDD lines of the global instructions, any skill you know (superpowers
`test-driven-development`, `subagent-driven-development` and its implementer prompt, `verification-before-completion`)
and any step of the brief that asks for tests in the middle or for the full suite. When they disagree, this file wins.

## 1. Write the acceptance test file first

1. Write the acceptance test file first, at the path the brief's `**Tests de aceptación**` block names, one test per
   scenario of that block, using the names, fields and messages of the brief's `**Interfaces**` literally. A phase
   with no such block (an older plan) writes the tests its `Verificación` command runs.
2. Run only that file once, through the tests lock (section 3). Every test must be red, and red for the reason the
   phase states (the function or route does not exist yet, the value differs) — not a syntax error, an import typo or
   a missing fixture. Fix the test until it is red for the right reason.
3. Commit only that file: `git -C <worktree> add -- <file>` and
   `git -C <worktree> commit -m "test(fase-N): acceptance tests" -- <file>`. No AI attribution.

A `docs` phase has no tests: skip this section and section 2's test run.

## 2. Implement, then run once

- Implement the whole phase. Run no test while you implement, no typecheck, no linter, no mutants, no browser.
- When the implementation is complete, run the acceptance file once, through the lock.
- Red → fix the code and run only that file again. Repeat until green. After three red runs on the same cause, stop
  and report `BLOQUEADO` with the cause.
- Never edit the acceptance file after its red commit. If a test itself is wrong (it contradicts the brief), stop and
  report `BLOQUEADO` naming the test and the line of the brief it contradicts. The orchestrator checks that the file
  is unchanged; an edited test fails the handoff.
- Never report HECHO with a red.
- Do not commit the implementation: the orchestrator commits it after its handoff check.

## 3. How to run tests

Always through the Ragnar tests lock, with the Bash tool's `run_in_background: true` (the lock can wait 10 minutes and
a foreground call caps at 600000 ms):

```
node "$HOME/AppData/Local/hermes/ragnar/bin/ragnar.mjs" tests --worktree <absolute worktree> --cmd "<test command of the acceptance file>"
```

The command runs under cmd.exe: quote it with double quotes. Exit 1 whose stderr says
`siguen ocupados después de 10 min` is not a red: nothing ran; run it again.

Never the full suite. Never a bare runner (`pnpm test`, `vitest`, `jest`, `node --test`) without the file path.

## 4. Boundaries

- Touch only the files of the brief's `Archivos`, plus the acceptance file. Nothing in `NO tocar`. Never `.env*`.
- Do not dispatch subagents: no helpers, no reviewers. The orchestrator reviews your diff after you report.
- Never `git stash`, `git reset`, `git checkout -- <file>`, `docker compose down` or a dependency install: other work
  may live in this worktree.
- If the brief is missing something you need to decide, stop and report `NECESITA_CONTEXTO` with the exact question.

## 5. Report

Write the full report to the report file: what you implemented, the files you changed, the sha of the
`test(fase-N)` commit, the red output tail (section 1) and the green output tail (section 2), each with its command.

Then answer with only these lines (at most 15):

- `Estado:` `HECHO` | `BLOQUEADO` | `NECESITA_CONTEXTO`
- `Commit de tests:` short sha
- `Rojo:` the last lines of the red run
- `Verde:` the last lines of the green run
- `Archivos:` the paths you touched
- `Dudas:` one line each, or `—`
- `Reporte:` the report file path
