#!/usr/bin/env node
// Tests for agent-model-guard.js — policy of 2026-10-20: reviewers run on Opus
// (a stronger model reviews the weaker implementer); implementers still need
// the user's explicit authorization to use Opus.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");

const GUARD = path.join(__dirname, "agent-model-guard.js");
// Isolated home: the guard logs authorizations and resolves agent files under it.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "guard-test-"));
fs.mkdirSync(path.join(HOME, ".claude", "agents"), { recursive: true });
fs.writeFileSync(path.join(HOME, ".claude", "agents", "jd-judge-a.md"), "---\nname: jd-judge-a\nmodel: opus\n---\nJudge.\n");
fs.writeFileSync(path.join(HOME, ".claude", "agents", "sdd-spec.md"), "---\nname: sdd-spec\nmodel: sonnet\n---\nSpec.\n");

// Returns the decision and the model the subagent will actually run on.
function dispatch(input) {
  const env = { ...process.env, USERPROFILE: HOME, HOME, CLAUDE_OPUS_SUBAGENTS: "" };
  const r = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_name: "Agent", tool_input: input, session_id: "t", cwd: HOME }),
    env, encoding: "utf8",
  });
  const out = (r.stdout || "").trim();
  if (!out) return { decision: "allow", model: input.model };
  const h = JSON.parse(out).hookSpecificOutput;
  return { decision: h.permissionDecision, model: (h.updatedInput || input).model, reason: h.permissionDecisionReason };
}
const decide = input => dispatch(input).decision;
const runsOn = input => {
  const r = dispatch(input);
  return r.decision === "allow" ? r.model : r.decision;
};

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log("  PASS  " + name); }
  catch (e) { fail++; console.log("  FAIL  " + name + "\n        " + e.message); }
};

console.log("\n=== Reviewers may use Opus without the marker ===");
t("task review dispatch on opus is allowed", () => {
  assert.equal(decide({ description: "Review Task 3 (spec + quality)", model: "opus", prompt: "You are reviewing one task's implementation" }), "allow");
});
t("scoped re-review on opus is allowed", () => {
  assert.equal(decide({ description: "Re-review Task 3 fix round 1", model: "opus", prompt: "You are re-reviewing one task's fix round." }), "allow");
});
t("final whole-branch review on opus is allowed", () => {
  assert.equal(decide({ description: "Final code review of the branch", model: "opus", prompt: "Review the whole branch diff" }), "allow");
});
t("reviewer prompt template is recognized even with a neutral description", () => {
  assert.equal(decide({ description: "Task 3 gate", model: "opus", prompt: "You are reviewing one task's implementation: first whether" }), "allow");
});
t("judge agent whose definition pins opus is allowed", () => {
  assert.equal(decide({ description: "Judge A round 1", subagent_type: "jd-judge-a", prompt: "Review these files" }), "allow");
});

console.log("\n=== Implementers still need the user's authorization ===");
t("implementer on opus without marker is denied", () => {
  assert.equal(decide({ description: "Implement Task 3", model: "opus", prompt: "You are implementing Task 3" }), "deny");
});
t("model deny message has no voseo", () => {
  const r = dispatch({ description: "Implement Task 3", model: "opus", prompt: "You are implementing Task 3" });
  assert.equal(r.decision, "deny");
  assert.ok(!/(?<!\p{L})(vos|despachá|re-despachá|podés|acotá|pedile|tenés|hacé|mandá)(?!\p{L})/iu.test(r.reason), r.reason);
  assert.match(r.reason, /Vuelve a despachar/);
});
t("'review' inside an implementer description does not unlock opus", () => {
  assert.equal(decide({ description: "Implement the review endpoint", model: "opus", prompt: "You are implementing Task 3" }), "deny");
});
t("implementer on opus with the marker is allowed", () => {
  assert.equal(decide({ description: "Implement Task 3", model: "opus", prompt: "OPUS_AUTORIZADO_POR_EL_USUARIO do it" }), "allow");
});
t("sonnet implementer is untouched", () => {
  assert.equal(decide({ description: "Implement Task 3", model: "sonnet", prompt: "x" }), "allow");
});

console.log("\n=== Planning, specs and reviews are FORCED onto Opus (policy 2026-10-22) ===");
t("built-in Plan agent asked on sonnet runs on opus", () => {
  assert.equal(runsOn({ description: "Explore approach", subagent_type: "Plan", model: "sonnet", prompt: "x" }), "opus");
});
t("sdd-spec with a sonnet frontmatter and no model runs on opus", () => {
  assert.equal(runsOn({ description: "Write delta specs", subagent_type: "sdd-spec", prompt: "x" }), "opus");
});
t("'Write the implementation plan' on sonnet runs on opus", () => {
  assert.equal(runsOn({ description: "Write the implementation plan for F2", model: "sonnet", prompt: "x" }), "opus");
});
t("'Plan F3 phases' on haiku runs on opus", () => {
  assert.equal(runsOn({ description: "Plan F3 phases", model: "haiku", prompt: "x" }), "opus");
});
t("prompt that runs /plan-fases runs on opus", () => {
  assert.equal(runsOn({ description: "F2 breakdown", model: "sonnet", prompt: "Run /plan-fases for the profile feature" }), "opus");
});
t("prompt that uses superpowers writing-plans runs on opus", () => {
  assert.equal(runsOn({ description: "F2 breakdown", model: "sonnet", prompt: "Use superpowers:writing-plans on the spec" }), "opus");
});
t("task review asked on sonnet runs on opus", () => {
  assert.equal(runsOn({ description: "Review Task 3 (spec + quality)", model: "sonnet", prompt: "x" }), "opus");
});
t("review with no model runs on opus", () => {
  assert.equal(runsOn({ description: "Re-review Task 3 fix round 1", prompt: "x" }), "opus");
});
t("'Implement phase 3 from plan' stays on sonnet", () => {
  assert.equal(runsOn({ description: "Implement phase 3 from plan", model: "sonnet", prompt: "Read docs/plan-x.md and implement phase 3" }), "sonnet");
});

console.log("\n=== Fix rounds need the contract and Must keep working ===");
// SendMessage goes through the same hook; `decide` is Agent-only on purpose.
function decideTool(toolName, input) {
  const env = { ...process.env, USERPROFILE: HOME, HOME, CLAUDE_OPUS_SUBAGENTS: "" };
  const r = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_name: toolName, tool_input: input, session_id: "t", cwd: HOME }),
    env, encoding: "utf8",
  });
  const out = (r.stdout || "").trim();
  return out ? JSON.parse(out).hookSpecificOutput.permissionDecision : "allow";
}
const FIX_HEADER = "Contrato: ~/.claude/docs/contrato-arreglo.md\nSeveridades: C=0 I=1 M=0\nPlan revisado: aprobado (test)\n\n";
t("fix dispatch without the contract is denied", () => {
  assert.equal(decide({ description: "Fix round 2 Task 3", model: "sonnet", prompt: "x" }), "deny");
});
t("fix dispatch with header and Must keep working is allowed", () => {
  assert.equal(decide({ description: "Fix round 2 Task 3", model: "sonnet", prompt: FIX_HEADER + "## Must keep working\n- a\n" }), "allow");
});
t("fix dispatch with header but no scenarios is denied", () => {
  assert.equal(decide({ description: "Fix round 2 Task 3", model: "sonnet", prompt: FIX_HEADER + "do it" }), "deny");
});
t("re-review of a fix round is untouched by the fix rule", () => {
  assert.equal(decide({ description: "Re-review Task 3 fix round 1", model: "opus", prompt: "x" }), "allow");
});
t("SendMessage fix without the contract is denied", () => {
  assert.equal(decideTool("SendMessage", { to: "a1", summary: "Fix round 2", message: "hazlo" }), "deny");
});
t("ordinary SendMessage is allowed", () => {
  assert.equal(decideTool("SendMessage", { to: "a1", summary: "continúa la fase 3", message: "sigue" }), "allow");
});
t("null tool_input fails open", () => {
  assert.equal(decideTool("SendMessage", null), "allow");
  assert.equal(decideTool("Agent", null), "allow");
});

console.log("\n=== A broken fix-round-rules.js never takes the model rules down ===");
// Copies the guard next to a fake rules file, so the real require path is exercised.
function guardWithRules(rulesSource) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guard-broken-"));
  fs.copyFileSync(GUARD, path.join(dir, "agent-model-guard.js"));
  if (rulesSource !== null) fs.writeFileSync(path.join(dir, "fix-round-rules.js"), rulesSource);
  return { dir, guard: path.join(dir, "agent-model-guard.js") };
}
function runGuard(guard, toolName, input) {
  const env = { ...process.env, USERPROFILE: HOME, HOME, CLAUDE_OPUS_SUBAGENTS: "" };
  const r = spawnSync(process.execPath, [guard], {
    input: JSON.stringify({ tool_name: toolName, tool_input: input, session_id: "t", cwd: HOME }),
    env, encoding: "utf8",
  });
  const out = (r.stdout || "").trim();
  return out ? JSON.parse(out).hookSpecificOutput : { permissionDecision: "allow" };
}
const BROKEN = {
  "throws at load": "throw new Error('boom');",
  "missing file": null,
  "function throws": "module.exports = { fixRoundViolation() { throw new Error('boom'); } };",
};
for (const [label, source] of Object.entries(BROKEN)) {
  const { dir, guard } = guardWithRules(source);
  t(`rules ${label}: a fix dispatch is allowed`, () => {
    assert.equal(runGuard(guard, "Agent", { description: "Fix round 2 Task 3", model: "sonnet", prompt: "x" }).permissionDecision, "allow");
  });
  t(`rules ${label}: a review on sonnet is still forced to opus`, () => {
    const h = runGuard(guard, "Agent", { description: "Review: Task 3", model: "sonnet", prompt: "x" });
    assert.equal(h.permissionDecision, "allow");
    assert.equal(h.updatedInput.model, "opus");
  });
  t(`rules ${label}: an implementer on opus is still denied`, () => {
    assert.equal(runGuard(guard, "Agent", { description: "Implement Task 3", model: "opus", prompt: "x" }).permissionDecision, "deny");
  });
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}
t("SendMessage fix round from live guard: Re-review is allowed", () => {
  assert.equal(decideTool("SendMessage", { to: "a1", summary: "Re-review fix round 2", message: "mira" }), "allow");
});

console.log("\n=== Final block review: a fix is never a judge ===");
t("fix round whose prompt names plan-fases.md keeps the fix rule and its model", () => {
  const read = "Read " + path.join(os.homedir(), ".claude", "commands", "plan-fases.md").replace(/\\/g, "/") + " and fix step 3 of /plan-fases";
  assert.equal(decide({ description: "Fix round 1 F4", model: "sonnet", prompt: read }), "deny");
  assert.equal(runsOn({ description: "Fix round 1 F4", model: "sonnet", prompt: FIX_HEADER + "## Must keep working\n- a\n" + read }), "sonnet");
  assert.equal(decide({ description: "Fix round 1 F4", prompt: "Use superpowers:writing-plans notes, then fix" }), "deny");
});
t("jd-fix-agent described as 'Judge…' is still a fix, never a judge", () => {
  assert.equal(decide({ subagent_type: "jd-fix-agent", description: "Judge fixes round 1", prompt: "x" }), "deny");
  assert.equal(runsOn({ subagent_type: "jd-fix-agent", description: "Judge fixes round 1", model: "sonnet", prompt: FIX_HEADER + "## Must keep working\n- a\n" }), "sonnet");
});
t("a reviewer prompt stays on opus even when its description names a fix round", () => {
  assert.equal(runsOn({ description: "Task 3: re-review after fix round 1", model: "sonnet", prompt: "You are re-reviewing the fix" }), "opus");
});
t("a planning prompt that is not a fix still runs on opus", () => {
  assert.equal(runsOn({ description: "F2 breakdown", model: "sonnet", prompt: "Run /plan-fases for the fix round 1 notes" }), "opus");
});

try { fs.rmSync(HOME, { recursive: true, force: true }); } catch {}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
