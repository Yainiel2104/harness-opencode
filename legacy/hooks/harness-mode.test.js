#!/usr/bin/env node
// Tests for harness-mode.js + routing-map.js: the mode switch ("hermes" = Ragnar
// implements, "clasico" = haiku/sonnet subagents implement) lives in a local
// ~/.claude/harness-mode file, and the SessionStart hook injects the active mode.
// Every test runs against a throwaway home: the real ~/.claude is never touched.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");

const MAP_HOOK = path.join(__dirname, "routing-map.js");
const MODE_HOOK = path.join(__dirname, "harness-mode.js");

const HOMES = [];
function freshHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "harness-mode-test-"));
  HOMES.push(home);
  return home;
}
function envFor(home) {
  return { ...process.env, USERPROFILE: home, HOME: home };
}
function writeModeFile(home, content) {
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(home, ".claude", "harness-mode"), content);
}
function installFakeRagnar(home) {
  const dir = path.join(home, "AppData", "Local", "hermes", "ragnar", "bin");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "ragnar.mjs"), "// fake ragnar\n");
}
// Runs routing-map.js as Claude Code would: nothing on stdin, JSON on stdout.
function runMap(home) {
  const r = spawnSync(process.execPath, [MAP_HOOK], { env: envFor(home), encoding: "utf8" });
  assert.equal(r.status, 0, "routing-map.js should exit 0: " + r.stderr);
  return r.stdout;
}
function mapText(home) {
  const out = runMap(home);
  return JSON.parse(out).hookSpecificOutput.additionalContext;
}
function runCli(home, args) {
  return spawnSync(process.execPath, [MODE_HOOK, ...args], { env: envFor(home), encoding: "utf8" });
}
const readMode = home => require(MODE_HOOK).readMode(home);

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log("  PASS  " + name); }
  catch (e) { fail++; console.log("  FAIL  " + name + "\n        " + e.message); }
};

console.log("\n=== The injected routing line follows the mode ===");
t("file 'hermes' routes multi-step implementation to /ragnar-fase", () => {
  const home = freshHome();
  writeModeFile(home, "hermes\n");
  const text = mapText(home);
  assert.ok(text.includes("/plan-fases, then /ragnar-fase"), "missing the hermes routing line");
  assert.ok(
    text.includes(
      "HARNESS MODE: hermes (set in ~/.claude/harness-mode). Switch with /harness clasico; it applies from the next session."
    ),
    "missing the HARNESS MODE line"
  );
  // The routing line, not the skill name: gate 6 names that skill in both modes to override its full-suite rule.
  assert.ok(!text.includes("/clasico-fase"), "clasico routing leaked into hermes mode");
});
t("file 'clasico' routes multi-step implementation to /clasico-fase", () => {
  const home = freshHome();
  writeModeFile(home, "clasico\n");
  const text = mapText(home);
  assert.ok(text.includes("/plan-fases, then /clasico-fase"), "missing the clasico routing line");
  // The superpowers loop is replaced, not wrapped: its implementer prompt fought the run-tests-once rule.
  assert.ok(!text.includes("/plan-fases, then superpowers:subagent-driven-development"), "the old clasico route is still injected");
  assert.ok(
    text.includes(
      "HARNESS MODE: clasico (set in ~/.claude/harness-mode). Switch with /harness hermes; it applies from the next session."
    ),
    "missing the HARNESS MODE line"
  );
  assert.ok(!text.includes("/ragnar-fase"), "hermes routing leaked into clasico mode");
});

console.log("\n=== Without the file the mode is detected ===");
t("no file and no ragnar.mjs detects clasico", () => {
  const text = mapText(freshHome());
  assert.ok(text.includes("HARNESS MODE: clasico (auto: Ragnar not installed)"), "should detect clasico");
});
t("no file and a ragnar.mjs present detects hermes", () => {
  const home = freshHome();
  installFakeRagnar(home);
  const text = mapText(home);
  assert.ok(text.includes("HARNESS MODE: hermes (auto: Ragnar installed)"), "should detect hermes");
});

console.log("\n=== readMode normalizes and never throws ===");
t("'  HERMES\\n' is read as hermes from the file", () => {
  const home = freshHome();
  writeModeFile(home, "  HERMES\n");
  const r = readMode(home);
  assert.equal(r.mode, "hermes");
  assert.equal(r.source, "file");
  assert.equal(r.warning, null);
});
t("an invalid file falls back to the detected mode and warns", () => {
  const home = freshHome();
  writeModeFile(home, "sonnet\n");
  const text = mapText(home);
  assert.ok(text.includes("HARNESS MODE: clasico (auto: Ragnar not installed)"), "should fall back to the detected mode");
  assert.ok(
    text.includes('WARNING: harness-mode inválido: "sonnet"; se usa el modo detectado'),
    "missing the WARNING line"
  );
});

console.log("\n=== The hook output stays a valid SessionStart payload ===");
for (const mode of ["hermes", "clasico"]) {
  t(`routing-map.js emits valid JSON with the whole map in ${mode} mode`, () => {
    const home = freshHome();
    writeModeFile(home, mode + "\n");
    const parsed = JSON.parse(runMap(home));
    assert.equal(parsed.suppressOutput, true);
    assert.equal(parsed.hookSpecificOutput.hookEventName, "SessionStart");
    const text = parsed.hookSpecificOutput.additionalContext;
    for (const needle of ["HARD GATES", "ROUTING", "MEMORY MECHANICS", "start of work on a known area"]) {
      assert.ok(text.includes(needle), `map lost "${needle}" in ${mode} mode`);
    }
  });
}

console.log("\n=== The tests gate and the blast-radius gate reach every session ===");
for (const mode of ["hermes", "clasico"]) {
  t(`the map carries gate 6 (affected tests only) and gate 7 (whole picture first) in ${mode} mode`, () => {
    const home = freshHome();
    writeModeFile(home, mode + "\n");
    const text = mapText(home);
    assert.match(text, /^6\. Tests: /m, `gate 6 missing in ${mode} mode`);
    assert.ok(text.includes("only the tests of the files that changed"), "gate 6 must name the affected tests");
    assert.ok(text.includes("once, before a deploy"), "gate 6 must place the full suite before a deploy");
    // The superpowers skills live in the plugin cache and an update overwrites any edit, so the gate names them.
    for (const skill of ["verification-before-completion", "test-driven-development", "executing-plans",
      "subagent-driven-development", "finishing-a-development-branch", "requesting-code-review"]) {
      assert.ok(text.includes(skill), `gate 6 must override ${skill}`);
    }
    assert.match(text, /^7\. Whole picture before a solution: /m, `gate 7 missing in ${mode} mode`);
    assert.ok(text.includes("every reader and writer"), "gate 7 must ask for the readers and writers");
    assert.ok(text.includes("Must keep working"), "gate 7 must turn the radius into scenarios");
    assert.ok(text.includes("other projects, integration contracts and external flows"), "gate 7 must look past the repo");
    assert.ok(text.includes("Impacto externo"), "gate 7 must name the line plan-check requires");
  });
}

console.log("\n=== CLI ===");
t("'harness-mode.js clasico' writes the file and a later run prints the mode", () => {
  const home = freshHome();
  const wrote = runCli(home, ["clasico"]);
  assert.equal(wrote.status, 0, wrote.stderr);
  assert.equal(fs.readFileSync(path.join(home, ".claude", "harness-mode"), "utf8"), "clasico\n");
  const read = runCli(home, []);
  assert.equal(read.status, 0, read.stderr);
  assert.ok(read.stdout.includes("modo: clasico (archivo)"), read.stdout);
});
t("'harness-mode.js sonnet' exits 2 and leaves the file alone", () => {
  const home = freshHome();
  writeModeFile(home, "hermes\n");
  const r = runCli(home, ["sonnet"]);
  assert.equal(r.status, 2, "invalid mode must exit 2");
  assert.match(r.stderr, /modo inválido: "sonnet"/);
  assert.equal(fs.readFileSync(path.join(home, ".claude", "harness-mode"), "utf8"), "hermes\n");
});

console.log("\n=== Without harness-mode.js the map still prints on clasico ===");
t("routing-map.js still prints the map on clasico when harness-mode.js cannot be loaded", () => {
  const home = freshHome();
  const lone = fs.mkdtempSync(path.join(os.tmpdir(), "harness-mode-lone-"));
  HOMES.push(lone);
  fs.copyFileSync(path.join(__dirname, "routing-map.js"), path.join(lone, "routing-map.js"));
  const r = spawnSync(process.execPath, [path.join(lone, "routing-map.js")], { env: envFor(home), encoding: "utf8" });
  assert.equal(r.status, 0, "routing-map.js must exit 0 even without harness-mode.js: " + r.stderr);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.hookSpecificOutput.hookEventName, "SessionStart");
  const text = parsed.hookSpecificOutput.additionalContext;
  assert.ok(
    text.includes("HARNESS MODE: clasico (auto: Ragnar not installed)"),
    "should fall back to clasico when harness-mode.js is missing"
  );
  assert.ok(
    text.includes("WARNING: no se pudo leer el modo: "),
    "missing the WARNING line about the unreadable mode"
  );
  assert.ok(
    text.includes("/plan-fases, then /clasico-fase"),
    "missing the clasico routing line"
  );
});

for (const home of HOMES) { try { fs.rmSync(home, { recursive: true, force: true }); } catch {} }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
