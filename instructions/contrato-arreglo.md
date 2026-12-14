# Fix contract

Every fix dispatch carries this file's path: an SDD fix round, a Minor fix the user asked
for, a judgment-day fix agent, an escalated phase, a Ragnar retry. Part A binds whoever writes the
brief (the orchestrator); Part B binds the fixer. Ragnar gets Part B in its SOUL.md
("Cuando arreglas hallazgos").

Why: in Atenea (Oct 2026, 174 findings from round 2 on), 45% of the decisive findings were
regressions introduced by the previous fix and 19% were the same finding left open. Many
regressions were in the design the brief prescribed, executed faithfully: gate B round 1
told the fixer to intersect the selection with the current rows, and a refetch then showed
"0 seleccionados" next to the batch results; round 7 told it to keep the progress track's
last value while it fades, and the next batch started full and emptied backwards. The
briefs said exactly WHAT to change and never looked at WHAT ELSE shares that state.

## Header — the dispatch prompt opens with these three lines

    Contrato: ~/.config/opencode/instructions/contrato-arreglo.md
    Severidades: C=<n> I=<n> M=<n>
    Plan revisado: aprobado (<who reviewed the brief>)

- `C` counts Critical (judgment-day CRITICAL), `I` Important (judgment-day WARNING real),
  `M` Minor (judgment-day SUGGESTION and WARNING theoretical). Every severity gets the
  same rules below: a Minor fix that breaks something is as costly as any other.
- Every item of the brief has a `## Must keep working` section (Part A, step 3).
- `Plan revisado: aprobado` goes in only after the Part A step 7 pass, and only in
  the dispatch prompt: a brief file the prompt names may be an earlier round's, already
  approved, so the hook does not look for the line there.
- `hooks/agent-model-guard.js` denies a fix dispatch without the header, without a
  `## Must keep working` section, or without `Plan revisado: aprobado`.
- The dispatch description (the `summary`, in a `SendMessage`) starts with
  `Fix round <n>:` (`Minor wave:` when the user asks to fix ledger Minors), the form the hook recognizes. A fix
  described in other words ("Fix I1 from review") skips the hook and its checks.

## Part A — writing the brief (orchestrator)

For every finding, before dispatching:

1. **Root cause, read in the code.** The file:line where the defect starts and why, not the
   judge's summary of the symptom. If you cannot name it, you are not ready to brief it:
   investigate with `systematic-debugging` first.
2. **Blast radius.** Search (`rg`) every reader and writer of the state, prop, query key or
   function the fix will change, including tests written by earlier fix rounds of this
   unit. When the fix REPLACES a function, regex or parser, the inputs the old version
   accepted are part of the radius too: list them, or the new version silently drops them.
   The radius does not end at the repo: other projects, integration contracts and external
   flows that consume the state count, and each one gets a scenario in step 3.
   A cheap explorer subagent may run the search; the design below stays yours.
2b. Twins. Search (`rg`) the defect itself, not only its state: the same wrong call, regex,
   missing guard or copied block in every other file of the repo and of the projects that
   copied it. Each twin is an item of this brief, or a ledger line that says why it waits. The
   fixer's "Pattern elsewhere" then only finds what this search could not.
3. **Must keep working.** One line per scenario that exercises what you found in step 2:
   "a second batch in a row starts at 0", "a refetch during a batch keeps the results
   count", "the hardware back still pops the stack". Each line becomes a test, green
   before the fix and green after.
   When the fix introduces a decision (a question to the user, a mode, a condition, a
   fallback), every outcome of it is a scenario: the "yes" and the "no", the first round
   and the later ones, the tracked file and the untracked one. In this harness two extra
   rounds came from outcomes nobody listed (F2: inputs the old parser accepted; F5: the
   user who says no, and round 2).
4. **Design against the radius.** If you prescribe an implementation, walk every "Must keep
   working" line through it before writing it down; if one breaks, change the design. When
   you are not sure, prescribe the outcome and its invariants, not the code.
5. **One item per shared state.** Findings that touch the same state or the same file are
   designed together as ONE item, with one design and one set of scenarios. Two items
   never change the same state independently.
6. **Per item, the brief carries:** root cause (file:line), the reproducing test, the design
   or the invariants, and `## Must keep working`.
7. **The plan is reviewed once before anyone implements it.** Send the brief to the reviewer
   that found the findings (`SendMessage`, summary starting `Review:`; a fresh opus
   reviewer when they came from several). It answers three things: does each item close
   its finding, what does the design break, which outcome is missing from
   `## Must keep working`. Apply what it flags, add `Plan revisado: aprobado (<reviewer>)`
   to the header and dispatch: the brief does not go back for a second reading. One pass
   costs less than an implementation round plus its re-review (both extra rounds of this
   harness were already visible in the brief); repeated passes do not, because the review
   chain ended up costing 3× implementing.

## Reviewer — what every finding carries

Every review dispatch passes this file's path. For each Critical or Important finding
the reviewer returns the root cause (file:line), the fix it proposes, and what that fix
could break: the readers and writers of the same state, and the outcomes of any
decision the fix adds. A Minor carries a one-line fix. The design is still the
orchestrator's (Part A); the reviewer's proposal is its first input.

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
