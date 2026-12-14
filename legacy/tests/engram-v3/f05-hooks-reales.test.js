#!/usr/bin/env node
// Acceptance tests for phase 5 (hooks/engram-sync-start.js and hooks/engram-sync-end.js). The hooks run
// for real as child processes against a bare remote and a clone in os.tmpdir(); engram and gh are the
// fakes. Never touches ~/engram-memoria, ~/.engram or GitHub. No fixed waits: the register and the log
// are polled every 100 ms with a 30 s deadline, and every test waits for the detached child's final log
// line before the tmp is removed.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..", "..");
const CLI = path.join(ROOT, "scripts", "engram-sync.js");
const FALSO = path.join(ROOT, "scripts", "fixtures", "engram-falso.js");
const HOOK_START = path.join(ROOT, "hooks", "engram-sync-start.js");
const HOOK_END = path.join(ROOT, "hooks", "engram-sync-end.js");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f05-hooks-reales-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

let seq = 0;
const newDir = prefix => {
  const dir = path.join(TMP, `${prefix}-${++seq}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const POLL_MS = 100;
const DEADLINE_MS = 30000;
async function waitFor(cond, what, deadline = DEADLINE_MS) {
  const end = Date.now() + deadline;
  while (Date.now() < end) { if (cond()) return; await sleep(POLL_MS); }
  throw new Error(`timeout waiting for ${what}`);
}

const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" };
function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", env: GIT_ENV });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed (${r.status}): ${r.stderr}`);
  return r.stdout;
}

const GH_FALSO = path.join(TMP, "gh-falso.js");
fs.writeFileSync(GH_FALSO, 'process.stdout.write("PRIVATE\\n");\n');

const BASE_CHUNK = "9da31b0c";
function makeRemote() {
  const remote = newDir("remote.git");
  git(remote, ["init", "--bare", "--initial-branch=master"]);
  const seed = newDir("seed");
  git(seed, ["init", "--initial-branch=master"]);
  git(seed, ["config", "user.name", "seed"]);
  git(seed, ["config", "user.email", "seed@example.test"]);
  git(seed, ["config", "commit.gpgsign", "false"]);
  fs.mkdirSync(path.join(seed, ".engram", "chunks"), { recursive: true });
  fs.writeFileSync(path.join(seed, ".gitignore"), "*.db\n*.db-wal\n*.db-shm\n");
  fs.writeFileSync(
    path.join(seed, ".engram", "manifest.json"),
    JSON.stringify({ version: 2, chunks: [{ id: BASE_CHUNK, created_at: "2026-11-01T00:00:00Z" }] }, null, 2) + "\n"
  );
  fs.writeFileSync(path.join(seed, ".engram", "chunks", `${BASE_CHUNK}.jsonl.gz`), "base-chunk");
  git(seed, ["add", "-A"]);
  git(seed, ["commit", "-m", "seed"]);
  git(seed, ["remote", "add", "origin", remote]);
  git(seed, ["push", "origin", "master"]);
  return remote;
}

function readRegistro(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).flatMap(line => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
}
const isSync = (call, flag) => Array.isArray(call.args) && call.args.includes("sync") && call.args.includes(flag);
const toMs = v => (typeof v === "number" ? v : Date.parse(v));
// The child's last log line of a run (Phase 4 events).
const FINAL = /^\S+ \d+ (pull|push) (ok|omitido|pendiente|error)\b/;

// One "PC": installed clone, own data dir, log and fake-engram register. `env()` is what the hook inherits.
function makeActor({ instanceId = true } = {}) {
  const remote = makeRemote();
  const base = newDir("pc");
  const dir = path.join(base, "repo");
  git(base, ["clone", remote, dir]);
  git(dir, ["config", "user.name", "pc"]);
  git(dir, ["config", "user.email", "pc@example.test"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
  const dataDir = path.join(base, "data");
  fs.mkdirSync(dataDir);
  if (instanceId) fs.writeFileSync(path.join(dataDir, ".instance-id"), "test-instance\n");
  const registro = path.join(base, "registro.jsonl");
  const logFile = path.join(base, "sync.log");
  const env = (extra = {}) => {
    const e = {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      ENGRAM_SYNC_REPO: dir,
      ENGRAM_SYNC_LOG: logFile,
      ENGRAM_DATA_DIR: dataDir,
      ENGRAM_BIN: FALSO,
      ENGRAM_SYNC_GH: GH_FALSO,
      ENGRAM_FALSO_REGISTRO: registro,
    };
    delete e.ENGRAM_SYNC_DISABLE;
    return { ...e, ...extra };
  };
  const instalado = spawnSync(process.execPath, [CLI, "instalar", "--repo", dir], { cwd: base, encoding: "utf8", env: env() });
  assert.equal(instalado.status, 0, `instalar failed: ${instalado.stdout}${instalado.stderr}`);
  const a = {
    dir, base, dataDir, registro, logFile, env,
    calls: () => readRegistro(registro),
    syncAll: () => readRegistro(registro).filter(c => isSync(c, "--all")),
    syncImport: () => readRegistro(registro).filter(c => isSync(c, "--import")),
    logLines: () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").split(/\r?\n/).filter(Boolean) : []),
    finals: () => a.logLines().filter(l => FINAL.test(l)),
    esperarFinales: (n, what) => waitFor(() => a.finals().length >= n, what || `${n} final log line(s)`),
  };
  return a;
}

// Runs a hook as `node hooks/<x>.js` with the scenario's stdin; returns exit status, elapsed ms and the
// wall-clock instant the hook exited.
function correrHook(hook, stdin, env, cwd) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [hook], { cwd, input: stdin, encoding: "utf8", env, timeout: 20000 });
  const salida = Date.now();
  return { status: r.status, ms: salida - t0, salida, stdout: r.stdout, stderr: r.stderr, error: r.error };
}

// Loads a hook in a child process, never in this one: a hook whose guard broke would run its body
// with this process's env, push the real memory and `exit(0)` before the assertions, and the run
// would look green. `codigo` leaves its result in `salida`; the 600 ms wait is deliberate, past the
// hook's 150 ms stdin cap, so a `main()` that ran by mistake has already exited before `OK` is
// written. Never `console.log`: its "\n" would break the `===`.
function cargarEnHijo(hook, codigo, env) {
  assert.ok(env && env.ENGRAM_SYNC_REPO && env.ENGRAM_SYNC_LOG, "cargarEnHijo sin env de actor");
  const script = [
    `const m = require(${JSON.stringify(hook)});`,
    codigo,
    'setTimeout(() => { process.stdout.write("OK " + JSON.stringify(salida)); }, 600);',
  ].join("\n");
  const r = spawnSync(process.execPath, ["-e", script], { cwd: ROOT, encoding: "utf8", env, input: "", timeout: 20000 });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

const FIN_PUSH = JSON.stringify({ hook_event_name: "SessionEnd", reason: "prompt_input_exit" });
const INICIO = JSON.stringify({ hook_event_name: "SessionStart", source: "startup" });
const SLOW = { timeout: 240000 };

test("sessionend hook exits 0 in under 2000 ms while the detached child still runs sync --all after it", SLOW, async () => {
  const a = makeActor();
  const env = a.env({ ENGRAM_FALSO_DEMORA_MS: "3000" });
  const r = correrHook(HOOK_END, FIN_PUSH, env, a.base);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}${r.error || ""}`);
  assert.ok(r.ms < 2000, `hook took ${r.ms} ms`);
  await waitFor(() => a.syncAll().length >= 1, "sync --all in the fake register");
  const all = a.syncAll()[0];
  assert.ok(toMs(all.fin) > r.salida, `sync --all fin ${all.fin} not after the hook exit ${r.salida}`);
  await a.esperarFinales(1);
  assert.match(a.finals()[0], / push ok\b/);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "");
});

test("sessionstart hook launches sync --import and never sync --all", SLOW, async () => {
  const a = makeActor();
  const env = a.env({ ENGRAM_FALSO_DEMORA_MS: "3000" });
  const r = correrHook(HOOK_START, INICIO, env, a.base);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}${r.error || ""}`);
  assert.ok(r.ms < 2000, `hook took ${r.ms} ms`);
  await waitFor(() => a.syncImport().length >= 1, "sync --import in the fake register");
  assert.ok(toMs(a.syncImport()[0].fin) > r.salida, `sync --import fin ${a.syncImport()[0].fin} not after the hook exit ${r.salida}`);
  await a.esperarFinales(1);
  assert.match(a.finals()[0], / pull ok\b/);
  assert.equal(a.syncAll().length, 0, "start must not run sync --all");
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "");
});

test("without .instance-id the log says omitido and the register has no sync call", SLOW, async () => {
  const a = makeActor({ instanceId: false });
  for (const [hook, entrada] of [[HOOK_END, FIN_PUSH], [HOOK_START, INICIO]]) {
    const r = correrHook(hook, entrada, a.env(), a.base);
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}${r.error || ""}`);
  }
  await a.esperarFinales(2);
  const finales = a.finals();
  assert.equal(finales.length, 2);
  for (const linea of finales) assert.match(linea, / omitido sin-instance-id\b/);
  assert.equal(a.calls().filter(c => c.args.includes("sync")).length, 0);
});

test("two session-end hooks in a row run at most two sync --all and they never overlap", SLOW, async () => {
  const a = makeActor();
  const env = a.env({ ENGRAM_FALSO_DEMORA_MS: "1500" });
  const r1 = correrHook(HOOK_END, FIN_PUSH, env, a.base);
  const r2 = correrHook(HOOK_END, FIN_PUSH, env, a.base);
  assert.equal(r1.status, 0);
  assert.equal(r2.status, 0);
  await a.esperarFinales(2, "both children's final log lines");
  const todas = a.syncAll().sort((x, y) => toMs(x.inicio) - toMs(y.inicio));
  assert.ok(todas.length >= 1 && todas.length <= 2, `${todas.length} sync --all calls`);
  for (let i = 1; i < todas.length; i++) {
    assert.ok(toMs(todas[i - 1].fin) <= toMs(todas[i].inicio), "two sync --all overlap in time");
  }
  const finales = a.finals();
  assert.equal(finales.length, 2);
  assert.ok(finales.every(l => / push (ok|pendiente)\b/.test(l)), finales.join("\n"));
  assert.ok(finales.some(l => / push ok\b/.test(l)), "one of the two must finish with ok");
});

test("a hook whose stdin never closes still exits 0 in under 2000 ms", SLOW, async () => {
  const a = makeActor();
  const env = a.env({ ENGRAM_FALSO_DEMORA_MS: "500" });
  for (const hook of [HOOK_END, HOOK_START]) {
    const t0 = Date.now();
    const child = spawn(process.execPath, [hook], { cwd: a.base, env, stdio: ["pipe", "pipe", "pipe"] });
    let salida = "";
    child.stdout.on("data", d => { salida += d; });
    child.stderr.on("data", d => { salida += d; });
    child.stdin.on("error", () => {});
    // The stdin is left open on purpose: nothing is written and it is not ended.
    const resultado = await new Promise(resolve => {
      child.on("exit", status => resolve({ status, ms: Date.now() - t0 }));
      child.on("error", error => resolve({ status: null, ms: Date.now() - t0, error }));
    });
    try { child.kill(); } catch {}
    child.stdin.destroy();
    assert.equal(resultado.status, 0, `${path.basename(hook)} did not exit 0: ${resultado.error || ""}`);
    assert.ok(resultado.ms < 2000, `${path.basename(hook)} took ${resultado.ms} ms with an open stdin`);
    assert.equal(salida, "");
  }
  await a.esperarFinales(2, "both children's final log lines");
});

test("requiring each hook neither reads stdin nor launches anything: register and log stay empty", SLOW, async () => {
  const a = makeActor({ instanceId: false });
  for (const hook of [HOOK_START, HOOK_END]) {
    // No ENGRAM_SYNC_DISABLE: a body that ran by mistake has to leave its trace in the actor's files.
    const r = cargarEnHijo(hook, "const salida = typeof m.argumentos;", a.env());
    assert.equal(r.status, 0, `${path.basename(hook)}: ${r.stderr}`);
    assert.equal(r.stdout, 'OK "function"', `${path.basename(hook)}: ${r.stdout}${r.stderr}`);
    assert.equal(r.stderr, "", `${path.basename(hook)} escribio en stderr`);
  }
  // A launch would leave a trace within seconds: poll for it and fail as soon as it shows.
  const fin = Date.now() + 3000;
  while (Date.now() < fin) {
    assert.equal(a.calls().length, 0, "require launched the fake engram");
    assert.equal(a.logLines().length, 0, "require left a line in the log");
    await sleep(POLL_MS);
  }
  assert.equal(a.calls().length, 0);
  assert.equal(a.logLines().length, 0);
});

test("ENGRAM_SYNC_DISABLE=1 launches nothing", SLOW, async () => {
  const a = makeActor();
  const env = a.env({ ENGRAM_SYNC_DISABLE: "1" });
  for (const [hook, entrada] of [[HOOK_END, FIN_PUSH], [HOOK_START, INICIO]]) {
    const r = correrHook(hook, entrada, env, a.base);
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}${r.error || ""}`);
  }
  const fin = Date.now() + 3000;
  while (Date.now() < fin) {
    assert.equal(a.calls().length, 0, "a disabled hook launched the fake engram");
    assert.equal(a.logLines().length, 0, "a disabled hook launched the CLI");
    await sleep(POLL_MS);
  }
});

test("settings.json registers the SessionEnd hook with the portable command", () => {
  const settings = JSON.parse(fs.readFileSync(path.join(ROOT, "settings.json"), "utf8"));
  assert.ok(Array.isArray(settings.hooks.SessionEnd), "hooks.SessionEnd missing");
  assert.equal(settings.hooks.SessionEnd[0].hooks[0].command, 'node "$HOME/.claude/hooks/engram-sync-end.js"');
});
