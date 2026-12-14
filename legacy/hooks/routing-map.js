#!/usr/bin/env node
// SessionStart: inject the working pattern + tool routing into EVERY session.
// Deterministic — not a rule Claude may decide to skip reading.
// The implementation route and the mode line are the two parts that vary; the rest of
// the map is identical in both modes.
const IMPLEMENTATION_ROUTE = {
  hermes: `- multi-step implementation .................. /plan-fases, then /ragnar-fase (Hermes by default;
  haiku/sonnet ONLY on cupo-lleno (all 5 busy) or when the user asks — never Opus's own pick)`,
  clasico: `- multi-step implementation .................. /plan-fases, then /clasico-fase (one sonnet/haiku per phase
  writes its tests, implements, runs them once; never superpowers:subagent-driven-development)`,
};

const originOf = ({ mode, source }) =>
  source === "file" ? "set in ~/.claude/harness-mode" : mode === "hermes" ? "auto: Ragnar installed" : "auto: Ragnar not installed";

function buildMap({ mode, source, warning } = {}) {
  const active = IMPLEMENTATION_ROUTE[mode] ? mode : "clasico";
  const other = active === "hermes" ? "clasico" : "hermes";
  const modeBlock =
    `HARNESS MODE: ${active} (${originOf({ mode: active, source })}). ` +
    `Switch with /harness ${other}; it applies from the next session.` +
    (warning ? `\nWARNING: ${warning}` : "");
  return `## Working pattern (injected every session — this is how work is done here)

Full manual: ~/.claude/docs/planning-and-execution.md. Read it before any
multi-step implementation work. Skip it for one-off questions and trivial edits.

${modeBlock}

HARD GATES — measured against 3,650 turns of this user's real history. Each one
closes a failure that actually happened. Do not negotiate them away.
1. No "done" without evidence: a pasted command output, a passing test, or a
   screenshot. "Should work" is not evidence. (superpowers:verification-before-completion)
2. UI is not done until it has been SEEN: render it, screenshot it, judge the
   pixels — never the JSX. Both themes, real breakpoints. ENFORCED: the Stop hook
   BLOCKS the turn when a UI file was edited and no browser ever rendered it, and
   a passing test does not close it. Use chrome-devtools-mcp or playwright.
3. A test that does not fail before the fix is not a test. Never soften a
   failing test — fix the code. (Strict TDD Mode is on.)
4. Library / framework / SDK / CLI question -> context7 MCP, never memory.
5. One session, one unit of work. Plan lives in a file, not the chat. More than
   two /compact means the session should have ended.
6. Tests: while a plan is implemented (phases, fix rounds, block gates) run
   only the tests of the files that changed, plus the tests of their callers. The full suite runs once, before a deploy, on main after the merge.
   Running it anywhere else was the biggest time sink measured. This overrides
   every skill that asks for the full suite: superpowers:verification-before-completion,
   test-driven-development, executing-plans, subagent-driven-development (its
   implementer prompt), finishing-a-development-branch, requesting-code-review.
7. Whole picture before a solution: before proposing a fix, a design or a plan
   phase, find every reader and writer of the state it changes (rg the callers,
   the tests, the inputs the old version accepted), look past the repo at the
   other projects, integration contracts and external flows that consume it, and
   walk the solution through all of them. Write what must not break as
   "Must keep working" scenarios; each one is a test, green before and after.
   ENFORCED in plans: plan-check rejects a phase without that block or its
   "Impacto externo" line. In Atenea 45% of the decisive findings were
   regressions made by the previous fix: a fix that breaks something else starts
   a fix-and-break loop that costs more than the original bug.

ROUTING — reach for the tool, do not improvise a substitute:
- ambiguous or creative request .............. superpowers:brainstorming
- writing a spec (after brainstorming) ....... /revisor redactar, then /revisor: one pass, answers applied by script
- plan written from a reviewed spec .......... /revisor plan (check-cobertura.mjs) before the user approves it
- bug / test failure / weird behavior ........ superpowers:systematic-debugging
${IMPLEMENTATION_ROUTE[active]}
- formal spec cycle .......................... sdd-* (see ~/.claude/docs/sdd-orchestration.md)
- writing any feature or bugfix .............. superpowers:test-driven-development
- 2+ independent tasks ....................... superpowers:dispatching-parallel-agents
- any UI or visual change .................... frontend-design / ui-ux-pro-max, then a browser MCP to VERIFY
- charts / dashboards ........................ dataviz
- library or framework question .............. context7 MCP
- Expo / React Native / EAS .................. expo:expo-overview (it routes)
- reviewing finished work .................... /code-review, judgment-day, /security-review
- receiving review feedback .................. superpowers:receiving-code-review
- splitting a large change ................... work-unit-commits, chained-pr
- start of work on a known area .............. mem_search FIRST, before reading code

MEMORY MECHANICS — measured on this store (1,491 observations, 19 project keys).
Both rules close a defect that silently returned zero rows for months.
- SEARCHING: mem_search ANDs every term. A 9-word natural-language query returns
  NOTHING; the 2-word subset returns the rows. Use 2-4 SHORT terms, fire several
  small searches instead of one long one, and pass all_projects: true — the default
  scopes to the cwd-derived project, so work stored under another key is invisible.
- SAVING: mem_save ALWAYS needs a real, specific title. 400 of 1,491 observations
  have an empty title: they read as "****" in results and they BLOCK cloud sync
  (25 mutations rejected for a missing title field). No title, no memory.
- A UserPromptSubmit hook (hooks/auto-recall.js) already injects relevant memories
  on every prompt. Treat that block as previews of possibly-STALE state: confirm
  against reality before asserting it as current fact.`;
}

// A SessionStart hook never breaks the session: if the mode cannot be read, the map is
// still printed, on clasico, with a warning.
function activeMode() {
  try {
    const { mode, source, warning } = require("./harness-mode.js").readMode();
    return { mode, source, warning };
  } catch (e) {
    return { mode: "clasico", source: "auto", warning: `no se pudo leer el modo: ${e.message}` };
  }
}

if (require.main === module) {
  process.stdout.write(JSON.stringify({
    suppressOutput: true,
    hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: buildMap(activeMode()) }
  }));
}

module.exports = { buildMap, activeMode };
