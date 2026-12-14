#!/usr/bin/env node
// Tests of the two sync hooks (hooks/engram-sync-start.js and hooks/engram-sync-end.js): they are run
// for real, as child processes, against a bare remote and a clone in os.tmpdir(); engram and gh are
// the fakes of scripts/fixtures. Nothing here touches ~/engram-memoria, ~/.engram or GitHub.
//
// No fixed waits: the fake register and the log are polled every 100 ms with a 30 s deadline, and
// every test waits for the detached child's final log line before it ends.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const CLI = path.join(ROOT, "scripts", "engram-sync.js");
const FALSO = path.join(ROOT, "scripts", "fixtures", "engram-falso.js");
const HOOK_START = path.join(__dirname, "engram-sync-start.js");
const HOOK_END = path.join(__dirname, "engram-sync-end.js");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "engram-sync-hooks-"));
process.on("exit", () => {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
});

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
  return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).flatMap(linea => {
    try { return [JSON.parse(linea)]; } catch { return []; }
  });
}
const isSync = (call, flag) => Array.isArray(call.args) && call.args.includes("sync") && call.args.includes(flag);
const toMs = v => (typeof v === "number" ? v : Date.parse(v));
// The child's last log line of a run (Phase 4 events).
const FINAL = /^\S+ \d+ (pull|push) (ok|omitido|pendiente|error)\b/;
const INICIO = /^\S+ \d+ push inicio hook motivo=(\S+)$/;

// One "PC": installed clone, own data dir, log and fake-engram register. `env()` is what the hook
// inherits from this process.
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
    inicios: () => a.logLines().filter(l => INICIO.test(l)),
    esperarFinales: (n, what) => waitFor(() => a.finals().length >= n, what || `${n} final log line(s)`),
  };
  return a;
}

// Actors are never shared: a test that finds the log empty cannot run after one that wrote to it.
const actor = opciones => makeActor(opciones);

// Runs a hook as `node hooks/<x>.js` with the scenario's stdin; returns exit status, elapsed ms, the
// wall-clock instant the hook exited and what it printed.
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
const INICIO_SESION = JSON.stringify({ hook_event_name: "SessionStart", source: "startup" });
const SLOW = { timeout: 240000 };

test("sessionend hook exits 0 in under 2000 ms while the detached child still runs sync --all after it", SLOW, async () => {
  const a = actor();
  const r = correrHook(HOOK_END, FIN_PUSH, a.env({ ENGRAM_FALSO_DEMORA_MS: "3000" }), a.base);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}${r.error || ""}`);
  assert.ok(r.ms < 2000, `hook took ${r.ms} ms`);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "");
  await waitFor(() => a.syncAll().length >= 1, "sync --all in the fake register");
  const all = a.syncAll()[0];
  assert.ok(toMs(all.fin) > r.salida, `sync --all fin ${all.fin} not after the hook exit ${r.salida}`);
  await a.esperarFinales(1);
  assert.match(a.finals()[0], / push ok\b/);
});

test("sessionstart hook exits 0 in under 2000 ms and launches sync --import, never sync --all", SLOW, async () => {
  const a = actor();
  const r = correrHook(HOOK_START, INICIO_SESION, a.env({ ENGRAM_FALSO_DEMORA_MS: "3000" }), a.base);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}${r.error || ""}`);
  assert.ok(r.ms < 2000, `hook took ${r.ms} ms`);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "");
  await waitFor(() => a.syncImport().length >= 1, "sync --import in the fake register");
  assert.ok(toMs(a.syncImport()[0].fin) > r.salida, `sync --import fin ${a.syncImport()[0].fin} not after the hook exit ${r.salida}`);
  await a.esperarFinales(1);
  assert.match(a.finals()[0], / pull ok\b/);
  assert.equal(a.syncAll().length, 0, "start must not run sync --all");
});

test("argumentos: the start pulls and the end pushes with a validated reason", () => {
  const a = actor({ instanceId: false });
  const script = path.join(ROOT, "scripts", "engram-sync.js");
  const razones = ["clear", "resume", "logout", "prompt_input_exit", "other"];
  // null, undefined, "texto" and [] cannot cross JSON: the entries are built inside the child.
  const codigo = `
const hostiles = [{ reason: "x; rm -rf ~" }, { reason: 5 }, {}, { hook_event_name: "SessionEnd" }, null, "texto", [], undefined];
const casos = [m.argumentos("start", {})];
for (const razon of ["clear", "resume", "logout", "prompt_input_exit", "other"]) casos.push(m.argumentos("end", { reason: razon }));
for (const entrada of hostiles) casos.push(m.argumentos("end", entrada));
const salida = casos;
`;
  // ENGRAM_SYNC_DISABLE=1: a `main()` that ran by mistake must not launch anything either.
  const r = cargarEnHijo(HOOK_END, codigo, a.env({ ENGRAM_SYNC_DISABLE: "1" }));
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.startsWith("OK "), `stdout no empieza con OK: ${r.stdout}${r.stderr}`);
  const casos = JSON.parse(r.stdout.slice(3));
  assert.deepEqual(casos[0], [script, "pull", "--desde-hook"]);
  razones.forEach((razon, i) => {
    assert.deepEqual(casos[1 + i], [script, "push", "--desde-hook", "--motivo", razon], razon);
  });
  const hostiles = [{ reason: "x; rm -rf ~" }, { reason: 5 }, {}, { hook_event_name: "SessionEnd" }, null, "texto", [], undefined];
  assert.equal(casos.length, 1 + razones.length + hostiles.length);
  hostiles.forEach((entrada, i) => {
    assert.deepEqual(
      casos[1 + razones.length + i],
      [script, "push", "--desde-hook", "--motivo", "other"],
      `entrada ${JSON.stringify(entrada)}`
    );
  });
});

// Each row: what the hook gets on stdin and the `--motivo` the child must log. A payload that does
// not parse, or that carries a reason outside the five, is `other`.
const SETENTA_KB = JSON.stringify({ reason: "clear", relleno: "x".repeat(70000) });
const TABLA_STDIN = [
  { etiqueta: "stdin vacio", stdin: "", motivo: "other" },
  { etiqueta: "null", stdin: "null", motivo: "other" },
  { etiqueta: "array", stdin: "[]", motivo: "other" },
  { etiqueta: "texto suelto", stdin: '"texto"', motivo: "other" },
  { etiqueta: "JSON truncado", stdin: '{"reason":', motivo: "other" },
  { etiqueta: "70 KB de JSON valido", stdin: SETENTA_KB, motivo: "other" },
  { etiqueta: "bytes binarios", stdin: Buffer.from([0x7b, 0x00, 0xff, 0xfe, 0x0a]), motivo: "other" },
  { etiqueta: "reason numerico", stdin: '{"reason":5}', motivo: "other" },
  { etiqueta: "reason con shell", stdin: '{"reason":"clear; rm -rf ~"}', motivo: "other" },
  { etiqueta: "sin reason", stdin: '{"hook_event_name":"SessionEnd"}', motivo: "other" },
  { etiqueta: "BOM y clear", stdin: `\uFEFF${JSON.stringify({ reason: "clear" })}`, motivo: "clear" },
  { etiqueta: "BOM en el medio", stdin: '{"reason":"cl\uFEFFear"}', motivo: "other" },
  { etiqueta: "logout", stdin: JSON.stringify({ reason: "logout" }), motivo: "logout" },
];

test("cada fila hostil de stdin sale 0 y deja su motivo en el log", SLOW, async () => {
  // Without `.instance-id` the gate closes fast, but the `inicio` line (and its motivo) is already written.
  const a = actor({ instanceId: false });
  let previos = a.inicios().length;
  for (const fila of TABLA_STDIN) {
    const r = correrHook(HOOK_END, fila.stdin, a.env(), a.base);
    assert.equal(r.status, 0, `${fila.etiqueta}: ${r.stdout}${r.stderr}${r.error || ""}`);
    assert.equal(r.stdout, "", `${fila.etiqueta} escribio en stdout`);
    assert.equal(r.stderr, "", `${fila.etiqueta} escribio en stderr`);
    await waitFor(() => a.inicios().length > previos, `inicio for ${fila.etiqueta}`);
    const linea = a.inicios()[a.inicios().length - 1];
    assert.equal(INICIO.exec(linea)[1], fila.motivo, `${fila.etiqueta}: ${linea}`);
    previos = a.inicios().length;
  }
  await a.esperarFinales(TABLA_STDIN.length);
  for (const linea of a.finals()) assert.match(linea, / push omitido sin-instance-id\b/);
});

test("a hook whose stdin never closes still exits 0 in under 2000 ms", SLOW, async () => {
  const a = actor({ instanceId: false });
  const env = a.env();
  for (const hook of [HOOK_END, HOOK_START]) {
    const t0 = Date.now();
    const child = spawn(process.execPath, [hook], { cwd: a.base, env, stdio: ["pipe", "pipe", "pipe"] });
    let salida = "";
    child.stdout.on("data", d => { salida += d; });
    child.stderr.on("data", d => { salida += d; });
    child.stdin.on("error", () => {});
    // The stdin is left open on purpose: nothing is written and it is never ended.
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
});

test("a hook whose stdin errors still exits 0 and writes nothing", SLOW, async () => {
  const a = actor({ instanceId: false });
  // A write-only fd as stdin: reading it makes process.stdin emit `error` (EBADF on Windows). Without
  // the listener the hook dies with 1 and a stack on stderr.
  const fd = fs.openSync(path.join(a.base, "solo-escritura"), "w");
  try {
    for (const hook of [HOOK_END, HOOK_START]) {
      const r = spawnSync(process.execPath, [hook], {
        cwd: a.base,
        env: a.env(),
        stdio: [fd, "pipe", "pipe"],
        encoding: "utf8",
        timeout: 20000,
      });
      assert.equal(r.status, 0, `${path.basename(hook)} did not exit 0: ${r.stderr}`);
      assert.equal(r.stdout, "", `${path.basename(hook)} escribio en stdout`);
      assert.equal(r.stderr, "", `${path.basename(hook)} escribio en stderr`);
    }
  } finally {
    fs.closeSync(fd);
  }
  await a.esperarFinales(2, "both children's final log lines");
});

test("ENGRAM_SYNC_DISABLE=1 launches nothing", SLOW, async () => {
  const a = actor({ instanceId: false });
  const env = a.env({ ENGRAM_SYNC_DISABLE: "1" });
  for (const [hook, entrada] of [[HOOK_END, FIN_PUSH], [HOOK_START, INICIO_SESION]]) {
    const r = correrHook(hook, entrada, env, a.base);
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}${r.error || ""}`);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr, "");
  }
  const fin = Date.now() + 3000;
  while (Date.now() < fin) {
    assert.equal(a.calls().length, 0, "a disabled hook launched the fake engram");
    assert.equal(a.logLines().length, 0, "a disabled hook launched the CLI");
    await sleep(POLL_MS);
  }
});

test("requiring each hook neither reads stdin nor launches anything: register and log stay empty", SLOW, async () => {
  const a = actor({ instanceId: false });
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

test("settings.json sigue siendo valido y suma los dos hooks del sync sin tocar los cuatro de SessionStart", () => {
  const crudo = fs.readFileSync(path.join(ROOT, "settings.json"), "utf8");
  const settings = JSON.parse(crudo);
  const previos = [
    'gentle-ai skill-registry refresh --quiet --no-gitignore --cwd "${CLAUDE_PROJECT_DIR:-$PWD}" || true',
    'node "$HOME/.claude/hooks/routing-map.js"',
    'node "$HOME/.claude/skills/relevo/hooks/relevo-hook.js"',
    'node "$HOME/.claude/skills/modo-sueno/hooks/modo-sueno-hook.js"',
  ];
  const comandos = settings.hooks.SessionStart.flatMap(entrada => entrada.hooks.map(h => h.command));
  for (const previo of previos) assert.ok(comandos.includes(previo), `falta el hook previo: ${previo}`);
  assert.equal(settings.hooks.SessionStart.length, 5);
  assert.deepEqual(settings.hooks.SessionStart[4], {
    matcher: "startup|resume|clear",
    hooks: [{ type: "command", command: 'node "$HOME/.claude/hooks/engram-sync-start.js"', timeout: 5 }],
  });
  assert.deepEqual(settings.hooks.SessionEnd, [
    { matcher: "", hooks: [{ type: "command", command: 'node "$HOME/.claude/hooks/engram-sync-end.js"', timeout: 5 }] },
  ]);
  for (const archivo of ["settings.json", "hooks/engram-sync-start.js", "hooks/engram-sync-end.js"]) {
    const texto = fs.readFileSync(path.join(ROOT, archivo), "utf8");
    assert.ok(!/Users[\\/]/.test(texto), `${archivo} lleva una ruta con nombre de usuario`);
  }
});
