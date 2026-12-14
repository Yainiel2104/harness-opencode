---
name: judgment-day
description: "Trigger: judgment day, dual review, adversarial review, juzgar. Run blind dual review, fix confirmed issues, then re-judge."
license: Apache-2.0
metadata:
  author: gentleman-programming
  version: "1.4"
---

## Activation Contract

Load this skill only when the user explicitly asks for Judgment Day, dual/adversarial review, or equivalent Spanish trigger (`juzgar`, `que lo juzguen`). Review a specific target: files, feature, PR, or architecture slice.

## Hard Rules

- Resolve project skills before launching agents: read skill registry, match skill paths by target files/task, and inject the same `Skills to load before work` block into both judge prompts and fix prompts.
- Launch **two blind judges in parallel** with identical target and criteria; never review the code yourself.
- Wait for both judges before synthesis; never accept a partial verdict.
- Classify warnings as `WARNING (real)` only if normal intended use can trigger them; otherwise downgrade to INFO as `WARNING (theoretical)`.
- Ask before fixing Round 1 confirmed issues.
- Round 1 judges the whole target. From round 2 on, both judges get ONLY the fix diff
  (`git diff <sha before the fix>..<sha after>`) plus the list of findings that fix
  claims to close and the "Pattern elsewhere" locations it reported; they check each
  one closed with its test and judge the diff. A finding a judge sees outside that
  diff is listed apart, with its real severity, and goes through the same buckets as
  any other (confirmed → next fix, suspect → triage); it does not widen the next
  round's scope.
- After any fix agent runs, re-launch both judges in parallel, scoped as above, before
  push/merge/done/session summary. The fix agent's own commits are allowed: the contract
  asks for one per finding, and their diff is the next round's scope.
- Terminal states are only `JUDGMENT: APPROVED` or `JUDGMENT: ESCALATED`.
- After 3 judging rounds with confirmed issues left, do not launch round 4 blind:
  root-cause what is left (`systematic-debugging`), show it to the user
  and ask whether to continue.
- A confirmed finding that survives a fix round is not sent back to the fix agent as is:
  the orchestrator root-causes it (`systematic-debugging`) and writes that
  finding's fix instructions itself.
- Every fix agent prompt opens with the header of
  `~/.config/opencode/instructions/contrato-arreglo.md` and carries a
  `## Must keep working` section written by the orchestrator (Part A of
  the contract: root cause, who else reads or writes that state, one scenario per
  line). `agent-model-guard.js` denies a `jd-fix-agent` dispatch without the header,
  the section or `Plan revisado: aprobado`.
- Before the fix agent runs, both judges review the fix brief (`SendMessage`, summary
  starting `Review:`): does each item close its finding, what does it break, which
  outcome is missing. Only when both answer `aprobado` does the prompt get
  `Plan revisado: aprobado (Judge A, Judge B)` and go to the fix agent.

## Decision Gates

| Condition | Action |
|---|---|
| Target unclear | Ask for scope; do not launch judges. |
| No skill registry | Warn, proceed with generic criteria, and record `Skill Resolution: none`. |
| Both judges find same CRITICAL/real WARNING | Confirmed; ask/fix according to round rules. |
| One judge finds issue | Suspect; report and triage, do not auto-fix. |
| Judges contradict | Escalate for manual decision. |
| Round 2+ has only theoretical warnings/suggestions | Report as INFO; do not re-judge. |
| Round 3 still has confirmed issues | Root-cause what is left, show it, ask the user before round 4. |

## Execution Steps

1. Confirm target and optional custom criteria.
2. Resolve exact skill paths from registry or warn if missing.
3. Start Judge A and Judge B concurrently via delegation.
4. Synthesize findings into confirmed, suspect, contradiction, and INFO buckets. Findings listed "Outside the fix diff" go through the same buckets.
5. Ask before Round 1 fixes; delegate a separate fix agent for confirmed approved fixes only. Record the sha before each fix. If the target has uncommitted changes (untracked files included: `git add` them by name, since `git commit -a` leaves them out), ask in that same question to commit them first (inside a worktree, commit them yourself): without a base commit the fix diff mixes the fix with that work. If the user declines the fixes, end with `JUDGMENT: ESCALATED ⚠️` (reason: fixes declined) and list the confirmed findings. If the user accepts the fixes but declines the commit, do not fix in any round: report the confirmed findings and end with `JUDGMENT: ESCALATED ⚠️` (reason: no base commit). A fix on uncommitted work cannot be isolated: untracked files fall out of any diff, and every later round would commit that work.
6. Re-judge in parallel after fixes, on the fix diff only; repeat until approved, escalated, or the user asks to stop. After round 3, root-cause before asking for another. Every "Pattern elsewhere" location the fix agent reported goes into the next round's scope as a finding to confirm; the ones both judges confirm are fixed like any other. If the user stops, end with `JUDGMENT: ESCALATED ⚠️` (reason: stopped by the user, with the findings still open).
7. Before any terminal action, verify every active Judgment Day has a terminal state.

## Output Contract

Return `## Judgment Day — {target}` with round number, verdict table, confirmed/suspect/contradiction counts (outside-diff and Pattern elsewhere findings included), fixes applied, re-judgment result, `Skill Resolution`, and final `JUDGMENT: APPROVED ✅` or `JUDGMENT: ESCALATED ⚠️`.

## References

- [references/prompts-and-formats.md](references/prompts-and-formats.md) — judge/fix prompts, warning rubric, verdict tables, and language snippets.
