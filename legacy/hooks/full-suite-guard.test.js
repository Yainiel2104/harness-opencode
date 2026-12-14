#!/usr/bin/env node
// Tests for full-suite-guard.js — a Bash command that runs a whole test suite (no file, no filter) gets a
// reminder that the full suite runs only before a deploy. It never blocks: the run before a deploy is legitimate.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { fullSuiteWarning } = require("./full-suite-guard.js");

const HOOK = path.join(__dirname, "full-suite-guard.js");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log("  PASS  " + name); }
  catch (e) { fail++; console.log("  FAIL  " + name + "\n        " + e.message); }
};

console.log("\n=== A whole-suite run gets the reminder ===");
for (const cmd of [
  "npm test",
  "npm run test",
  "pnpm test",
  "yarn test",
  "bun test",
  "npx vitest run",
  "npx vitest",
  "npx jest",
  "npx jest --coverage",
  "pytest",
  "pytest -q",
  "python -m pytest",
  "node --test",
  "node --no-warnings --test",
  "go test ./...",
  "cd backend && npm test",
  "cd /c/x && npm test 2>&1 | tail -20",
]) {
  t(`"${cmd}" warns`, () => assert.ok(fullSuiteWarning(cmd), `no warning for ${cmd}`));
}

console.log("\n=== A targeted run stays silent ===");
for (const cmd of [
  "npm test -- src/utils/tax.test.ts",
  "npx vitest run src/utils/tax.test.ts",
  "npx jest auth.test.js",
  "npx jest -t 'login'",
  "pytest tests/test_api.py",
  "pytest -k payments",
  "python -m pytest tests/test_api.py::test_x",
  "node --test ragnar/lib/worktree.test.js",
  "node --no-warnings --test --test-name-pattern=\"slug\" ragnar/lib/dispatch.test.js",
  "node --test --test-name-pattern slug",
  "go test ./pkg/auth/... -run TestLogin",
  "go test ./pkg/auth",
  "node hooks/harness-mode.test.js",
]) {
  t(`"${cmd}" is silent`, () => assert.equal(fullSuiteWarning(cmd), null));
}

console.log("\n=== Commands that are not test runs stay silent ===");
for (const cmd of ["git status", "npm install", "npm run build", "echo npm test", "rg -n \"npm test\" README.md", ""]) {
  t(`"${cmd}" is silent`, () => assert.equal(fullSuiteWarning(cmd), null));
}

console.log("\n=== The reminder says what to do ===");
t("the reminder names the rule and the alternative", () => {
  const w = fullSuiteWarning("npm test");
  assert.match(w, /before a deploy/);
  assert.match(w, /tests of the files that changed/);
});

console.log("\n=== The hook process ===");
const run = (stdin) => spawnSync(process.execPath, [HOOK], { input: stdin, encoding: "utf8" });
t("a whole-suite Bash call gets a PreToolUse additionalContext and exit 0", () => {
  const r = run(JSON.stringify({ tool_name: "Bash", tool_input: { command: "npm test" } }));
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, "PreToolUse");
  assert.match(out.hookSpecificOutput.additionalContext, /before a deploy/);
  assert.equal(out.hookSpecificOutput.permissionDecision, undefined, "the reminder must never block or ask");
});
t("a targeted Bash call prints nothing and exits 0", () => {
  const r = run(JSON.stringify({ tool_name: "Bash", tool_input: { command: "node --test a.test.js" } }));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
});
t("bad stdin fails open: nothing printed, exit 0", () => {
  for (const stdin of ["", "not json", JSON.stringify({ tool_name: "Bash" }), JSON.stringify({ tool_input: { command: 5 } })]) {
    const r = run(stdin);
    assert.equal(r.status, 0, `exit ${r.status} for ${stdin}: ${r.stderr}`);
    assert.equal(r.stdout, "", `printed for ${stdin}`);
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
