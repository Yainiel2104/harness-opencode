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
