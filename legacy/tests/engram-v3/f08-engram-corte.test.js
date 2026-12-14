#!/usr/bin/env node
// Acceptance tests for phase 8 (scripts/engram-corte.js). The "home", the bin dir, the data dir and
// the fake engram executables all live in os.tmpdir(); the real database and exe are never touched.
// The fake exe is scripts/fixtures/engram-corte-falso.js (made by the phase); the test writes two
// copies of it, one per version, by replacing its `const VERSION = "3.7.2";` line.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs"), os = require("node:os"), net = require("node:net"), path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const SCRIPT = path.join(__dirname, "..", "..", "scripts", "engram-corte.js");
const FALSO = path.join(__dirname, "..", "..", "scripts", "fixtures", "engram-corte-falso.js");
const corte = require(SCRIPT);

const emit = process.emitWarning;
process.emitWarning = () => {};
const { DatabaseSync } = require("node:sqlite");
process.emitWarning = emit;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f08-corte-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const VERSION_LINE = 'const VERSION = "3.7.2";';
const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function falsoCopy(file, version, extra = "") {
  const src = fs.readFileSync(FALSO, "utf8");
  assert.ok(src.includes(VERSION_LINE), "the fake must keep `" + VERSION_LINE + "` as its version line");
  fs.writeFileSync(file, src.replace(VERSION_LINE, `const VERSION = "${version}";\n${extra}`));
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

// observations 7, sessions 3, prompts 2, maxId 41: a different number per field.
function makeHouse({ dataDirOutside = false, seedConfig = false } = {}) {
  const root = fs.mkdtempSync(path.join(TMP, "mundo-"));
  const casa = path.join(root, "casa");
  const bin = path.join(root, "bin");
  const dataDir = dataDirOutside ? path.join(root, "otros", "datos") : path.join(casa, ".engram");
  const nuevoDir = path.join(root, "nuevo");
  const aux = fs.mkdtempSync(path.join(TMP, "aux-"));     // outside `root`: registry and scratch files
  for (const d of [casa, bin, dataDir, nuevoDir]) fs.mkdirSync(d, { recursive: true });
  const dbPath = path.join(dataDir, "engram.db");
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE observations (id INTEGER PRIMARY KEY, type TEXT, title TEXT, content TEXT, tool_name TEXT,
      project TEXT, topic_key TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, started_at TEXT);
    CREATE TABLE user_prompts (id INTEGER PRIMARY KEY, content TEXT);
    CREATE VIRTUAL TABLE observations_fts USING fts5(title, content, tool_name, type, project, topic_key,
      content='observations', content_rowid='id', tokenize='unicode61');`);
  const ins = db.prepare("INSERT INTO observations (id, type, title, content, tool_name, project, topic_key, created_at, updated_at) VALUES (?, 'note', ?, ?, '', 'p', '', '2026-11-01', '2026-11-01')");
  const fts = db.prepare("INSERT INTO observations_fts (rowid, title, content, tool_name, type, project, topic_key) VALUES (?, ?, ?, '', 'note', 'p', '')");
  for (const id of [1, 2, 3, 4, 5, 6, 41]) { ins.run(id, `titulo ${id}`, `contenido ${id}`); fts.run(id, `titulo ${id}`, `contenido ${id}`); }
  for (const s of ["a", "b", "c"]) db.prepare("INSERT INTO sessions (id, started_at) VALUES (?, '2026-11-01')").run(s);
  for (const p of [1, 2]) db.prepare("INSERT INTO user_prompts (id, content) VALUES (?, 'hola')").run(p);
  db.close();
  if (seedConfig) {
    fs.mkdirSync(path.join(casa, ".engram"), { recursive: true });
    fs.writeFileSync(path.join(casa, ".engram", "config.json"), JSON.stringify({ project: "previo" }));
  }
  const exeViejo = path.join(bin, "engram.exe");
  const exeNuevo = path.join(nuevoDir, "engram-3.7.2.exe");
  falsoCopy(exeViejo, "1.16.1");
  falsoCopy(exeNuevo, "3.7.2");
  return {
    root, casa, bin, dataDir, dbPath, aux, exeViejo, exeNuevo,
    shaViejo: sha256(exeViejo), shaNuevo: sha256(exeNuevo),
    registro: path.join(aux, "registro.jsonl"),
  };
}

async function envFor(h, extra = {}, puerto) {
  return {
    ...process.env,
    ENGRAM_CORTE_PROCESOS: "[]",
    ENGRAM_CORTE_PUERTO: String(puerto || await freePort()),
    ENGRAM_CORTE_EXE_JS: "1",
    ENGRAM_CORTE_FALSO_REGISTRO: h.registro,
    ENGRAM_CORTE_FALSO_ROMPER: "",
    ...extra,
  };
}
const homeArgs = h => ["--casa", h.casa, "--bin-dir", h.bin, "--data-dir", h.dataDir];

function run(args, env) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: "utf8", timeout: 120000, windowsHide: true });
  return { status: r.status, out: `${r.stdout || ""}${r.stderr || ""}` };
}
const aplicarArgs = (h, sha = h.shaNuevo, exe = h.exeNuevo) =>
  ["aplicar", "--exe-nuevo", exe, "--sha256", sha, "--proyecto-casa", "tradestars", ...homeArgs(h)];
const pre = h => fs.readdirSync(h.dataDir).filter(n => n.startsWith("pre-v3-"));
const registroLines = h => (fs.existsSync(h.registro) ? fs.readFileSync(h.registro, "utf8") : "")
  .split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l));

function snapshot(root) {
  const out = {};
  const walk = dir => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      out[path.relative(root, full)] = `${st.isDirectory() ? "d" : "f"}:${st.mtimeMs}:${st.isDirectory() ? 0 : st.size}`;
      if (st.isDirectory()) walk(full);
    }
  };
  walk(root);
  return out;
}

function fakeVersion(h, env) {
  const r = spawnSync(process.execPath, [path.join(h.bin, "engram.exe"), "version"],
    { env: { ...env, ENGRAM_DATA_DIR: h.dataDir }, encoding: "utf8", timeout: 30000 });
  return (r.stdout || "").trim();
}

test("aplicar with an engram.exe in the process list exits 4 and creates no pre-v3 folder", async () => {
  const h = makeHouse();
  const env = await envFor(h, { ENGRAM_CORTE_PROCESOS: JSON.stringify([{ name: "engram.exe", imageName: "engram.exe", pid: 4242 }]) });
  const r = run(aplicarArgs(h), env);
  assert.equal(r.status, 4, r.out);
  assert.deepEqual(pre(h), []);
  assert.equal(sha256(h.exeViejo), h.shaViejo);
});

test("happy aplicar: backup with the same fingerprint, trigram index, .instance-id, old exe kept, config.json", async () => {
  const h = makeHouse();
  const original = await corte.huella(h.dbPath);
  assert.equal(original.trigram, false);
  assert.equal(original.observaciones, 7);
  assert.equal(original.sesiones, 3);
  assert.equal(original.prompts, 2);
  assert.equal(original.maxId, 41);
  const env = await envFor(h);
  const r = run(aplicarArgs(h), env);
  assert.equal(r.status, 0, r.out);
  const dirs = pre(h);
  assert.equal(dirs.length, 1);
  const D = path.join(h.dataDir, dirs[0]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(D, "huella.json"), "utf8")), original);
  assert.deepEqual(await corte.huella(path.join(D, "engram.db")), original);
  const after = await corte.huella(h.dbPath);
  assert.equal(after.trigram, true);
  assert.equal(after.integridad, "ok");
  assert.equal(after.observaciones, original.observaciones);
  assert.equal(after.maxId, original.maxId);
  assert.ok(fs.existsSync(path.join(h.dataDir, ".instance-id")));
  assert.ok(fs.existsSync(path.join(h.bin, "engram-1.16.1.exe")));
  assert.equal(sha256(path.join(h.bin, "engram-1.16.1.exe")), h.shaViejo);
  assert.equal(sha256(path.join(h.bin, "engram.exe")), h.shaNuevo);
  const cfg = JSON.parse(fs.readFileSync(path.join(h.casa, ".engram", "config.json"), "utf8"));
  assert.equal(cfg.project, "tradestars");
  assert.equal(JSON.parse(fs.readFileSync(path.join(D, "marca.json"), "utf8")).sha256Viejo, h.shaViejo);
});

test("aplicar with ENGRAM_CORTE_FALSO_ROMPER=1 exits 1 and rolls back by itself", async () => {
  const h = makeHouse();
  const original = await corte.huella(h.dbPath);
  const env = await envFor(h, { ENGRAM_CORTE_FALSO_ROMPER: "1" });
  const r = run(aplicarArgs(h), env);
  assert.equal(r.status, 1, r.out);
  assert.equal(fakeVersion(h, env), "engram 1.16.1");
  assert.equal(sha256(path.join(h.bin, "engram.exe")), h.shaViejo);
  assert.deepEqual(await corte.huella(h.dbPath), original);
  assert.ok(!fs.existsSync(path.join(h.dataDir, ".instance-id")));
});

test("aplicar with a --data-dir other than <casa>/.engram: every child gets dataDir and noUpdateCheck", async () => {
  const h = makeHouse({ dataDirOutside: true });
  const env = await envFor(h);
  const r = run(aplicarArgs(h), env);
  assert.equal(r.status, 0, r.out);
  const lines = registroLines(h);
  assert.ok(lines.length >= 3, `registry lines: ${lines.length}`);
  for (const l of lines) {
    assert.equal(l.dataDir, h.dataDir, JSON.stringify(l));
    assert.equal(l.noUpdateCheck, "1", JSON.stringify(l));
  }
  assert.ok(lines.some(l => l.args[0] === "stats"));
  assert.ok(lines.some(l => l.args[0] === "init"));
  assert.ok(fs.existsSync(path.join(h.dataDir, ".instance-id")));
  assert.ok(!fs.existsSync(path.join(h.casa, ".engram", ".instance-id")));
  assert.ok(fs.existsSync(path.join(h.casa, ".engram", "config.json")));
  assert.ok(!fs.existsSync(path.join(h.dataDir, "config.json")));
});

test("revertir after a happy aplicar restores the db, the exe and removes every v3 leftover", async () => {
  const h = makeHouse();
  const original = await corte.huella(h.dbPath);
  const env = await envFor(h);
  assert.equal(run(aplicarArgs(h), env).status, 0);
  const D = path.join(h.dataDir, pre(h)[0]);
  // leftovers that 3.x or a crashed process could leave behind
  fs.writeFileSync(path.join(h.dataDir, ".instance-id.lock"), "x");
  fs.writeFileSync(path.join(h.dataDir, ".migrate.lock"), "x");
  fs.mkdirSync(path.join(h.dataDir, "tmp"), { recursive: true });
  fs.writeFileSync(path.join(h.dataDir, "tmp", "x"), "x");
  fs.writeFileSync(path.join(h.dataDir, "engram.db-wal"), "basura");
  fs.writeFileSync(path.join(h.dataDir, "engram.db-shm"), "basura");
  const r = run(["revertir", "--desde", D, ...homeArgs(h)], env);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(await corte.huella(h.dbPath), original);
  for (const n of [".instance-id", ".instance-id.lock", ".migrate.lock", "tmp", "engram.db-wal", "engram.db-shm"])
    assert.ok(!fs.existsSync(path.join(h.dataDir, n)), n);
  assert.equal(sha256(path.join(h.bin, "engram.exe")), h.shaViejo);
  assert.ok(!fs.existsSync(path.join(h.casa, ".engram", "config.json")), "config.json created by aplicar is removed");
  assert.ok(fs.existsSync(D), "revertir does not delete the pre-v3 folder");
  assert.equal(fakeVersion(h, env), "engram 1.16.1");
  // running it twice leaves the same state as once
  const first = snapshot(h.root);
  const again = run(["revertir", "--desde", D, ...homeArgs(h)], env);
  assert.equal(again.status, 0, again.out);
  assert.deepEqual(await corte.huella(h.dbPath), original);
  assert.equal(sha256(path.join(h.bin, "engram.exe")), h.shaViejo);
  assert.deepEqual(Object.keys(snapshot(h.root)).sort(), Object.keys(first).sort());
});

test("revertir keeps a config.json that already existed before aplicar", async () => {
  const h = makeHouse({ seedConfig: true });
  const env = await envFor(h);
  assert.equal(run(aplicarArgs(h), env).status, 0);
  const D = path.join(h.dataDir, pre(h)[0]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(D, "marca.json"), "utf8")).creoConfigCasa, false);
  assert.equal(run(["revertir", "--desde", D, ...homeArgs(h)], env).status, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(h.casa, ".engram", "config.json"), "utf8")).project, "previo");
});

test("revertir restores the exe from the backup even if bin-dir had a foreign engram-1.16.1.exe", async () => {
  const h = makeHouse();
  const ajeno = path.join(h.bin, "engram-1.16.1.exe");
  fs.writeFileSync(ajeno, "// binario ajeno, no es el 1.16.1\n");
  const shaAjeno = sha256(ajeno);
  assert.notEqual(shaAjeno, h.shaViejo);
  const env = await envFor(h);
  assert.equal(run(aplicarArgs(h), env).status, 0);
  const D = path.join(h.dataDir, pre(h)[0]);
  assert.equal(run(["revertir", "--desde", D, ...homeArgs(h)], env).status, 0);
  const sha = sha256(path.join(h.bin, "engram.exe"));
  assert.equal(sha, JSON.parse(fs.readFileSync(path.join(D, "marca.json"), "utf8")).sha256Viejo);
  assert.equal(sha, h.shaViejo);
  assert.notEqual(sha, shaAjeno);
});

test("revertir on a folder missing engram.db, huella.json or marca.json exits 2 and changes nothing", async () => {
  const h = makeHouse();
  const env = await envFor(h);
  assert.equal(run(aplicarArgs(h), env).status, 0);
  const D = path.join(h.dataDir, pre(h)[0]);
  for (const missing of ["marca.json", "huella.json", "engram.db"]) {
    const copy = path.join(h.aux, `incompleta-${missing}`);
    fs.cpSync(D, copy, { recursive: true });
    fs.rmSync(path.join(copy, missing));
    sleepSync(20);
    const before = snapshot(h.root);
    const r = run(["revertir", "--desde", copy, ...homeArgs(h)], env);
    assert.equal(r.status, 2, `${missing}: ${r.out}`);
    assert.deepEqual(snapshot(h.root), before, missing);
  }
});

test("aplicar whose automatic revertir fails exits 5 and prints the revertir --desde command", async () => {
  const h = makeHouse();
  // The 3.7.2 copy first corrupts the backed-up old exe (so its sha256 no longer matches marca.json),
  // then fails: aplicar must try to revert, fail again and exit 5.
  const sabotage = `if (process.argv[2] === "stats") {
  const fs = require("node:fs"), path = require("node:path"), d = process.env.ENGRAM_DATA_DIR;
  for (const n of fs.readdirSync(d)) if (n.startsWith("pre-v3-")) fs.writeFileSync(path.join(d, n, "engram-1.16.1.exe"), "// sabotaje");
  process.exit(1);
}`;
  falsoCopy(h.exeNuevo, "3.7.2", sabotage);
  const sha = sha256(h.exeNuevo);
  const env = await envFor(h);
  const r = run(aplicarArgs(h, sha), env);
  assert.equal(r.status, 5, r.out);
  assert.ok(r.out.includes("revertir --desde"), r.out);
  const dirs = pre(h);
  assert.equal(dirs.length, 1);
  assert.ok(r.out.includes(dirs[0]), "the command names this run's pre-v3 folder");
});

test("a TCP server that accepts and never speaks HTTP on the port makes aplicar exit 4", async () => {
  const h = makeHouse();
  const sockets = new Set();
  const srv = net.createServer(s => { sockets.add(s); s.on("error", () => {}); });
  await new Promise(res => srv.listen(0, "127.0.0.1", res));
  try {
    const env = await envFor(h, {}, srv.address().port);
    // async spawn: the server lives in this process and has to keep answering accepts
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [SCRIPT, ...aplicarArgs(h)], { env, windowsHide: true });
      let out = "";
      child.stdout.on("data", d => { out += d; });
      child.stderr.on("data", d => { out += d; });
      const timer = setTimeout(() => { child.kill(); reject(new Error("aplicar did not finish in 120 s")); }, 120000);
      child.on("close", status => { clearTimeout(timer); resolve({ status, out }); });
    });
    assert.equal(result.status, 4, result.out);
    assert.deepEqual(pre(h), []);
  } finally {
    for (const s of sockets) s.destroy();
    await new Promise(res => srv.close(res));
  }
});

test("revisar changes no file of the house (same mtimes before and after)", async () => {
  const h = makeHouse();
  const env = await envFor(h);
  sleepSync(30);
  const before = snapshot(h.root);
  const r = run(["revisar", "--exe-nuevo", h.exeNuevo, "--sha256", h.shaNuevo, ...homeArgs(h)], env);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(snapshot(h.root), before);
});
