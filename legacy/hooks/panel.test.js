#!/usr/bin/env node
// Tests for panel.js: identity of the Claude Code panel (claude.exe, or node.exe running
// claude-code/cli.js) that owns a session. Process lists are hand-written; PowerShell is never run.
const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const {
  listProcesses, selfPid, isPanelProcess, ancestorsOf, panelOf, panelAlive, ownerVerdict, sameStart, underPanel,
} = require("./panel.js");

const p = (pid, ppid, name, startedAt, commandLine = "") => ({ pid, ppid, name, startedAt, commandLine });
const T = 1_000_000_000_000;
const CLAUDE_JS = "node C:\\x\\@anthropic-ai\\claude-code\\cli.js";

const realChain = () => [
  p(10, 1, "Code.exe", T),
  p(20, 10, "claude.exe", T + 1000),
  p(30, 20, "bash.exe", T + 2000),
  p(40, 30, "bash.exe", T + 3000),
];

const TMP = [];
const savedJson = process.env.CLAUDE_PROCESOS_JSON;
const savedSelf = process.env.CLAUDE_PANEL_SELF_PID;
function restoreEnv(name, value) {
  if (value === undefined) delete process.env[name]; else process.env[name] = value;
}
afterEach(() => {
  restoreEnv("CLAUDE_PROCESOS_JSON", savedJson);
  restoreEnv("CLAUDE_PANEL_SELF_PID", savedSelf);
  while (TMP.length) fs.rmSync(TMP.pop(), { recursive: true, force: true });
});
function tmpJson(content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "panel-test-"));
  TMP.push(dir);
  const file = path.join(dir, "procesos.json");
  fs.writeFileSync(file, content);
  return file;
}

test("isPanelProcess: claude.exe in any case is a panel", () => {
  assert.equal(isPanelProcess(p(1, 0, "claude.exe", T)), true);
  assert.equal(isPanelProcess(p(1, 0, "Claude.EXE", T)), true);
});

test("isPanelProcess: node.exe running claude-code cli.js/.mjs/.cjs is a panel, either slash", () => {
  assert.equal(isPanelProcess(p(1, 0, "node.exe", T, CLAUDE_JS)), true);
  assert.equal(isPanelProcess(p(1, 0, "node.exe", T, "node /usr/lib/@anthropic-ai/claude-code/cli.mjs")), true);
  assert.equal(isPanelProcess(p(1, 0, "node.exe", T, "node C:\\x\\CLAUDE-CODE\\cli.cjs")), true);
});

test("isPanelProcess: other files, other names and missing fields are not panels", () => {
  assert.equal(isPanelProcess(p(1, 0, "node.exe", T, "node C:\\x\\claude-code\\cli-tools\\x.js")), false);
  assert.equal(isPanelProcess(p(1, 0, "node.exe", T, "node C:\\x\\@anthropic-ai\\claude-code\\vendor\\x.js")), false);
  assert.equal(isPanelProcess(p(1, 0, "node.exe", T, "node C:\\x\\@anthropic-ai\\claude-code\\bin\\run.js")), false);
  assert.equal(isPanelProcess(p(1, 0, "node.exe", T, "node server.js")), false);
  assert.equal(isPanelProcess(p(1, 0, "node.exe", T, null)), false);
  assert.equal(isPanelProcess(p(1, 0, "bash.exe", T, CLAUDE_JS)), false);
  assert.equal(isPanelProcess({ pid: 1 }), false);
});

test("ancestorsOf: own pid first, then parents; unknown pid is empty", () => {
  assert.deepEqual(ancestorsOf(40, realChain()).map((x) => x.pid), [40, 30, 20, 10]);
  assert.deepEqual(ancestorsOf(999, realChain()), []);
  assert.deepEqual(ancestorsOf(10, realChain()).map((x) => x.pid), [10]);
});

test("ancestorsOf: cycles and self-parent terminate", () => {
  assert.deepEqual(ancestorsOf(1, [p(1, 2, "a.exe", T), p(2, 1, "b.exe", T)]).map((x) => x.pid), [1, 2]);
  assert.deepEqual(ancestorsOf(5, [p(5, 5, "a.exe", T)]).map((x) => x.pid), [5]);
});

test("ancestorsOf: stops after 64 hops", () => {
  const procs = [];
  for (let i = 1; i <= 200; i++) procs.push(p(i, i + 1, "x.exe", T));
  const chain = ancestorsOf(1, procs);
  assert.equal(chain.length, 65);
  assert.equal(chain.at(-1).pid, 65);
});

test("ancestorsOf: reused pid (parent started later than tolerance) cuts the chain", () => {
  const at = (delta) => [p(20, 10, "claude.exe", T + delta), p(30, 20, "bash.exe", T)];
  assert.deepEqual(ancestorsOf(30, at(10_000)).map((x) => x.pid), [30]);
  assert.deepEqual(ancestorsOf(30, at(3)).map((x) => x.pid), [30]);
  assert.deepEqual(ancestorsOf(30, at(2)).map((x) => x.pid), [30, 20]);
});

test("ancestorsOf: startedAt 0 on either side never counts as reuse", () => {
  assert.deepEqual(ancestorsOf(30, [p(20, 10, "claude.exe", 0), p(30, 20, "bash.exe", T)]).map((x) => x.pid), [30, 20]);
  assert.deepEqual(ancestorsOf(30, [p(20, 10, "claude.exe", T), p(30, 20, "bash.exe", 0)]).map((x) => x.pid), [30, 20]);
});

test("panelOf: finds the claude.exe ancestor, or the process itself", () => {
  assert.deepEqual(panelOf(realChain(), 40), { pid: 20, startedAt: T + 1000 });
  assert.deepEqual(panelOf(realChain(), 20), { pid: 20, startedAt: T + 1000 });
});

test("panelOf: nearest panel wins; node.exe claude-code is found", () => {
  const procs = [p(10, 1, "claude.exe", T), p(20, 10, "node.exe", T + 1000, CLAUDE_JS), p(30, 20, "bash.exe", T + 2000)];
  assert.deepEqual(panelOf(procs, 30), { pid: 20, startedAt: T + 1000 });
});

test("panelOf: null without a panel, unknown pid, or panel behind a reused pid", () => {
  assert.equal(panelOf([p(10, 1, "Code.exe", T), p(30, 10, "bash.exe", T + 1)], 30), null);
  assert.equal(panelOf(realChain(), 999), null);
  assert.equal(panelOf([p(20, 10, "claude.exe", T + 10_000), p(30, 20, "bash.exe", T)], 30), null);
});

test("sameStart: tolerance of 2 ms and 0 leaves it to the pid", () => {
  assert.equal(sameStart(T, T + 2), true);
  assert.equal(sameStart(T, T + 3), false);
  assert.equal(sameStart(0, T), true);
  assert.equal(sameStart(T, undefined), true);
});

test("panelAlive: same pid within tolerance is alive, beyond it is a reused pid", () => {
  assert.equal(panelAlive({ pid: 20, startedAt: T + 1000 }, realChain()), true);
  assert.equal(panelAlive({ pid: 20, startedAt: T + 1002 }, realChain()), true);
  assert.equal(panelAlive({ pid: 20, startedAt: T + 1003 }, realChain()), false);
  assert.equal(panelAlive({ pid: 20, startedAt: T + 6000 }, realChain()), false);
});

test("panelAlive: startedAt 0 or missing on either side leaves the decision to the pid", () => {
  assert.equal(panelAlive({ pid: 20, startedAt: 0 }, realChain()), true);
  assert.equal(panelAlive({ pid: 20 }, realChain()), true);
  assert.equal(panelAlive({ pid: 20, startedAt: T }, [p(20, 10, "claude.exe", 0)]), true);
});

test("panelAlive: pid must belong to a panel and be present; malformed owners are dead", () => {
  assert.equal(panelAlive({ pid: 30, startedAt: T + 2000 }, realChain()), false);
  assert.equal(panelAlive({ pid: 777, startedAt: T }, realChain()), false);
  for (const bad of [null, undefined, {}, { pid: "20" }, { pid: 20.5 }, "claude"]) {
    assert.equal(panelAlive(bad, realChain()), false);
  }
});

// Pins Number.isInteger(owner.pid): a process with no pid at all would match {} through undefined === undefined.
test("panelAlive: a pid-less process never matches a pid-less owner", () => {
  assert.equal(panelAlive({}, [{ name: "claude.exe" }]), false);
  assert.equal(panelAlive({ pid: undefined }, [{ name: "claude.exe" }]), false);
});

test("ownerVerdict: propio when the owner is alive and is self", () => {
  const self = { pid: 20, startedAt: T + 1000 };
  assert.equal(ownerVerdict({ owner: { pid: 20, startedAt: T + 1000 }, self, processes: realChain() }), "propio");
});

test("ownerVerdict: ajeno when another panel is self, or self is null", () => {
  const procs = [...realChain(), p(50, 1, "claude.exe", T + 5000)];
  const owner = { pid: 20, startedAt: T + 1000 };
  assert.equal(ownerVerdict({ owner, self: { pid: 50, startedAt: T + 5000 }, processes: procs }), "ajeno");
  assert.equal(ownerVerdict({ owner, self: null, processes: realChain() }), "ajeno");
});

test("ownerVerdict: ajeno when same pid but self.startedAt differs beyond tolerance", () => {
  const owner = { pid: 20, startedAt: T + 1000 };
  assert.equal(
    ownerVerdict({ owner, self: { pid: 20, startedAt: T + 6000 }, processes: [p(20, 10, "claude.exe", T + 1000)] }),
    "ajeno",
  );
});

test("ownerVerdict: huerfano when dead, malformed, or pid reused", () => {
  const self = { pid: 20, startedAt: T + 1000 };
  assert.equal(ownerVerdict({ owner: { pid: 888, startedAt: T }, self, processes: realChain() }), "huerfano");
  assert.equal(ownerVerdict({ owner: { pid: 20, startedAt: T + 6000 }, self, processes: realChain() }), "huerfano");
  for (const bad of [null, undefined, {}, { pid: "20" }]) {
    assert.equal(ownerVerdict({ owner: bad, self, processes: realChain() }), "huerfano");
  }
});

test("ownerVerdict: startedAt 0 in self or owner leaves propio to the pid", () => {
  const procs = realChain();
  assert.equal(ownerVerdict({ owner: { pid: 20, startedAt: T + 1000 }, self: { pid: 20, startedAt: 0 }, processes: procs }), "propio");
  assert.equal(ownerVerdict({ owner: { pid: 20, startedAt: 0 }, self: { pid: 20, startedAt: T + 1000 }, processes: procs }), "propio");
});

test("underPanel: a hermes.exe anywhere in the chain means not covered", () => {
  const chain = (a, b) => [p(10, 1, a, T), p(20, 10, b, T + 1000), p(30, 20, "node.exe", T + 2000)];
  assert.equal(underPanel(30, chain("claude.exe", "hermes.exe")), false);
  assert.equal(underPanel(30, chain("hermes.exe", "claude.exe")), false);
  assert.equal(underPanel(30, chain("claude.exe", "bash.exe")), true);
  assert.equal(underPanel(12345, chain("claude.exe", "bash.exe")), false);
});

test("underPanel: an orphan with no panel and no hermes is not covered", () => {
  const procs = [p(10, 1, "Code.exe", T), p(30, 10, "bash.exe", T + 1)];
  assert.equal(underPanel(30, procs), false);
});

test("underPanel: a pid absent from the list is not covered", () => {
  assert.equal(underPanel(999, realChain()), false);
});

test("underPanel: the pid itself being a panel counts as covered", () => {
  assert.equal(underPanel(20, realChain()), true);
  assert.equal(underPanel(30, [p(30, 20, "node.exe", T + 2000, CLAUDE_JS)]), true);
});

test("underPanel: hermes.exe is matched case-insensitively", () => {
  const procs = [p(10, 1, "claude.exe", T), p(20, 10, "Hermes.EXE", T + 1000), p(30, 20, "node.exe", T + 2000)];
  assert.equal(underPanel(30, procs), false);
});

test("underPanel: node -> claude.exe -> python -> hermes.exe is not covered", () => {
  const procs = [
    p(10, 1, "hermes.exe", T),
    p(20, 10, "python.exe", T + 1000),
    p(30, 20, "claude.exe", T + 2000),
    p(40, 30, "node.exe", T + 3000),
  ];
  assert.equal(underPanel(40, procs), false);
});

test("underPanel: node -> bash -> claude.exe without hermes is covered", () => {
  const procs = [p(10, 1, "claude.exe", T), p(20, 10, "bash.exe", T + 1000), p(30, 20, "node.exe", T + 2000)];
  assert.equal(underPanel(30, procs), true);
});

test("underPanel: a panel behind a reused pid does not cover the process", () => {
  const procs = [p(10, 1, "claude.exe", T + 10_000), p(30, 10, "node.exe", T)];
  assert.equal(underPanel(30, procs), false);
});

test("underPanel: a ppid cycle with no panel terminates as false", () => {
  assert.equal(underPanel(1, [p(1, 2, "a.exe", T), p(2, 1, "b.exe", T)]), false);
});

test("listProcesses: reads CLAUDE_PROCESOS_JSON without calling PowerShell", () => {
  const list = realChain();
  process.env.CLAUDE_PROCESOS_JSON = tmpJson(JSON.stringify(list));
  assert.deepEqual(listProcesses(), list);
});

test("listProcesses: a single object is wrapped in an array", () => {
  process.env.CLAUDE_PROCESOS_JSON = tmpJson(JSON.stringify(p(1, 0, "claude.exe", T)));
  assert.deepEqual(listProcesses(), [p(1, 0, "claude.exe", T)]);
});

test("listProcesses: a missing or malformed file gives null (never falls back to PowerShell)", () => {
  process.env.CLAUDE_PROCESOS_JSON = path.join(os.tmpdir(), "panel-test-no-such-file.json");
  assert.equal(listProcesses(), null);
  process.env.CLAUDE_PROCESOS_JSON = tmpJson("{not json");
  assert.equal(listProcesses(), null);
});

// Fake spawn: records the calls and returns a canned result, so PowerShell never really runs.
function fakeSpawn(result) {
  const calls = [];
  const spawn = (...args) => { calls.push(args); return result; };
  return { spawn, calls };
}
const SAMPLE = [{ pid: 1, ppid: 0, name: "x", commandLine: "a", startedAt: 0 }];

test("listProcesses: fake spawn with status 0 returns the array or wraps an object", () => {
  delete process.env.CLAUDE_PROCESOS_JSON;
  assert.deepEqual(listProcesses({ spawn: fakeSpawn({ status: 0, stdout: JSON.stringify(SAMPLE) }).spawn }), SAMPLE);
  assert.deepEqual(listProcesses({ spawn: fakeSpawn({ status: 0, stdout: JSON.stringify(SAMPLE[0]) }).spawn }), SAMPLE);
});

test("listProcesses: spawn error, empty stdout and non-zero status give null", () => {
  delete process.env.CLAUDE_PROCESOS_JSON;
  assert.equal(listProcesses({ spawn: fakeSpawn({ error: new Error("ETIMEDOUT"), status: null, stdout: "" }).spawn }), null);
  assert.equal(listProcesses({ spawn: fakeSpawn({ status: 0, stdout: "" }).spawn }), null);
  assert.equal(listProcesses({ spawn: fakeSpawn({ status: 1, stdout: JSON.stringify(SAMPLE) }).spawn }), null);
});

test("listProcesses: spawns powershell with the expected args and options", () => {
  delete process.env.CLAUDE_PROCESOS_JSON;
  const { spawn, calls } = fakeSpawn({ status: 0, stdout: "[]" });
  listProcesses({ spawn });
  assert.equal(calls.length, 1);
  const [exe, args, options] = calls[0];
  assert.equal(exe, "powershell");
  assert.deepEqual(args.slice(0, 3), ["-NoProfile", "-NonInteractive", "-Command"]);
  assert.equal(options.windowsHide, true);
  assert.equal(options.timeout, 20000);
  assert.equal(options.encoding, "utf8");
});

test("listProcesses: the command forces UTF-8 output and ASCII-escapes after ConvertTo-Json", () => {
  delete process.env.CLAUDE_PROCESOS_JSON;
  const { spawn, calls } = fakeSpawn({ status: 0, stdout: "[]" });
  listProcesses({ spawn });
  const command = calls[0][1][3];
  assert.ok(command.startsWith("try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch {}; "));
  assert.ok(command.includes("ConvertTo-Json -Compress | ForEach-Object { [regex]::Replace("));
});

test("listProcesses: a raw control byte inside a PowerShell string is escaped, not fatal", () => {
  delete process.env.CLAUDE_PROCESOS_JSON;
  const stdout = '[{"pid":1,"ppid":0,"name":"x","commandLine":"a\u0007b","startedAt":0}]';
  const result = listProcesses({ spawn: fakeSpawn({ status: 0, stdout }).spawn });
  assert.deepEqual(result, [{ pid: 1, ppid: 0, name: "x", commandLine: "a\u0007b", startedAt: 0 }]);
});

test("listProcesses: stdout with escaped \u00f1 comes back as n with tilde", () => {
  delete process.env.CLAUDE_PROCESOS_JSON;
  // PowerShell's ASCII_ESCAPE_STAGE emits the six ASCII bytes backslash-u-0-0-f-1, never the raw n with tilde.
  const stdout = '[{"pid":1,"ppid":0,"name":"x","commandLine":"a\\u00f1b","startedAt":0}]';
  assert.ok(/^[\x00-\x7f]*$/.test(stdout));
  assert.equal(listProcesses({ spawn: fakeSpawn({ status: 0, stdout }).spawn })[0].commandLine, "a\u00f1b");
});

test("listProcesses: a JSON null or number gives null, a BOM is tolerated", () => {
  process.env.CLAUDE_PROCESOS_JSON = tmpJson("null");
  assert.equal(listProcesses(), null);
  process.env.CLAUDE_PROCESOS_JSON = tmpJson("42");
  assert.equal(listProcesses(), null);
  process.env.CLAUDE_PROCESOS_JSON = tmpJson("\uFEFF" + JSON.stringify(SAMPLE));
  assert.deepEqual(listProcesses(), SAMPLE);
});

test("listProcesses: an empty CLAUDE_PROCESOS_JSON is defined, so null and no PowerShell", () => {
  process.env.CLAUDE_PROCESOS_JSON = "";
  const { spawn, calls } = fakeSpawn({ status: 0, stdout: JSON.stringify(SAMPLE) });
  assert.equal(listProcesses({ spawn }), null);
  assert.equal(calls.length, 0);
});

test("listProcesses: file source never calls spawn, multi-line files and literal accents survive", () => {
  const list = [{ pid: 1, ppid: 0, name: "x", commandLine: "ca\u00f1on", startedAt: 0 }];
  process.env.CLAUDE_PROCESOS_JSON = tmpJson(JSON.stringify(list, null, 2));
  const { spawn, calls } = fakeSpawn({ status: 0, stdout: "[]" });
  assert.deepEqual(listProcesses({ spawn }), list);
  assert.equal(calls.length, 0);
});

test("selfPid: honors CLAUDE_PANEL_SELF_PID, else process.pid", () => {
  process.env.CLAUDE_PANEL_SELF_PID = "4321";
  assert.equal(selfPid(), 4321);
  delete process.env.CLAUDE_PANEL_SELF_PID;
  assert.equal(selfPid(), process.pid);
});

test("selfPid: anything that is not a positive integer literal falls back to process.pid", () => {
  for (const junk of ["", " ", "abc", "0", "-1", "1.5", "0x10"]) {
    process.env.CLAUDE_PANEL_SELF_PID = junk;
    assert.equal(selfPid(), process.pid, `CLAUDE_PANEL_SELF_PID=${JSON.stringify(junk)}`);
  }
});
