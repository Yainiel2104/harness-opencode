# Judgment Day Prompts and Formats

## Judge Prompt

```markdown
You are an adversarial code reviewer. Your ONLY job is to find problems.

## Target
{files, feature, architecture, component}

## Scope for this round
{round 1: the whole target | round 2+: ONLY this diff — `git diff <sha before>..<sha after>` — and these findings to confirm closed: <list>, plus these "Pattern elsewhere" locations to confirm or reject: <list>. Anything you notice outside the diff goes under "Outside the fix diff" with its real severity.}

## Skills to load before work
{matching SKILL.md paths, if available}

## Review Criteria
- Correctness: logical errors and behavior mismatches
- Edge cases: missing states, inputs, or platform constraints
- Error handling: propagation, logging, recovery
- Performance: N+1, wasteful loops, excessive allocations
- Security: injection, secrets, auth boundaries
- Naming/conventions: project standards and local patterns
- Recurring failures: the points of ~/.config/opencode/instructions/fallas-recurrentes.md
{custom criteria, if provided}

## Return Format
Findings only. No praise.

Round 2+ starts with `## Findings to confirm closed`: one line per finding in the scope, `<finding> — CLOSED (<test that proves it>)` or `<finding> — NOT CLOSED (<why>)`, and one line per "Pattern elsewhere" location, `<location> — CONFIRMED` or `<location> — REJECTED (<why>)`. Findings outside the fix diff go last, under `## Outside the fix diff`, each with its real severity.

Each finding:
- Severity: CRITICAL | WARNING (real) | WARNING (theoretical) | SUGGESTION
- File: path/to/file.ext (line N if applicable)
- Description: what is wrong and why it matters
- Fix: for CRITICAL and WARNING (real), the root cause (file:line), the fix you propose and what that fix could break; otherwise one line

WARNING rule: normal intended use can trigger it → `WARNING (real)`; contrived/malicious/impossible path → `WARNING (theoretical)`.

If clean: `VERDICT: CLEAN — No issues found.`

Always end with: `Skill Resolution: {paths-injected|fallback-registry|fallback-path|none} — {details}`.
```

## Fix Agent Prompt

```markdown
Contrato: ~/.config/opencode/instructions/contrato-arreglo.md
Severidades: C=<n> I=<n> M=<n>
Plan revisado: {aprobado (<the judges who approved this brief>) — add only after both judges approve it}

You are a surgical fix agent. Apply ONLY the confirmed issues listed below, following the contract above.

## Confirmed Issues to Fix
{confirmed findings table}
{for each finding: its root cause (file:line), the test that reproduces it, and the design the orchestrator prescribes (contract Part A)}

## Skills to load before work
{matching SKILL.md paths, if available}

## Instructions
- Fix only confirmed issues.
- Do not refactor beyond the required fix.
- Do not change unflagged code.
- If the same pattern appears elsewhere, list it under "Pattern elsewhere"; do not fix it.
- Return the contract's Report: its table (one row per finding, with commit and test), the output of rule 5's command (with no plan, the tests of every touched file), and "Pattern elsewhere".

End with: `Skill Resolution: {paths-injected|fallback-registry|fallback-path|none} — {details}`.

## Must keep working
{one line per scenario the fix must not break, from Part A of the contract: the readers and writers of the state each issue touches, and the inputs a replaced function used to accept. Each line becomes a test, green before and after the fix.}
```

## Verdict Table

```markdown
| Finding | Judge A | Judge B | Severity | Status |
|---------|---------|---------|----------|--------|
| Missing null check in auth.go:42 | ✅ | ✅ | CRITICAL | Confirmed |
| Windows volume root edge case | ❌ | ✅ | WARNING (theoretical) | INFO |
| Naming mismatch | ✅ | ❌ | SUGGESTION | Suspect |
```

Approved criteria after Round 1: zero confirmed CRITICALs and zero confirmed real WARNINGs, counting those found outside the fix diff and at the "Pattern elsewhere" locations. Theoretical warnings and suggestions may remain.
Round 3 is the last blind one: confirmed issues left after it get a root cause before round 4.

## Delegation Patterns

When JD agents are configured as named sub-agents (Claude Code: `~/.config/opencode/agents/jd-*.md`; OpenCode multi-mode overlay), use named delegation. In Claude Code that is the `Agent` tool with `subagent_type` `jd-judge-a`, `jd-judge-b` and `jd-fix-agent`:

```
Judge A:   delegate(agent="jd-judge-a", prompt="...")
Judge B:   delegate(agent="jd-judge-b", prompt="...")
Fix Agent: delegate(agent="jd-fix-agent", prompt="...")
```

Each named agent uses the `model:` of its own agent file (in Claude Code: opus for `jd-judge-a` and `jd-judge-b`, sonnet for `jd-fix-agent`).

When named JD agents are NOT available (Cursor, Windsurf, Gemini, Codex, etc.), use the adapter's generic delegate syntax. These adapters do not support the `agent` parameter — all calls use the same delegate entry point and the model is controlled externally:

```
// Generic delegate — no named agent support; adapter-native syntax
Judge A:   delegate(prompt="...")
Judge B:   delegate(prompt="...")
Fix Agent: delegate(prompt="...")
```

The model is controlled by the adapter's native model-switching mechanism (e.g., model sentinels in agent .md files). If the adapter supports a per-call model parameter, pass the same models: opus for both judges, sonnet for the fix agent.

## Language Snippets

- Spanish: “Juicio iniciado”, “Los jueces trabajan en paralelo”, “Los jueces coinciden”, “Juicio terminado — Aprobado”, “Escalado — necesita revisión humana”.
- English: “Judgment initiated”, “Both judges are working in parallel”, “Both judges agree”, “Judgment complete — Approved”, “Escalated — requires human review”.
