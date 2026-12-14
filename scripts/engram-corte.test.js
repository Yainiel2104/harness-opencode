#!/usr/bin/env node
// Unit tests for scripts/engram-corte.js. A fake house lives in os.tmpdir(): a SQLite database with
// observations, sessions, user_prompts and a unicode61 FTS, two JS copies of
// scripts/fixtures/engram-corte-falso.js (1.16.1 in bin-dir/engram.exe, 3.7.2 as --exe-nuevo), a free
// port, ENGRAM_CORTE_PROCESOS and a registry file. The real database and the real exe are never touched.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs"), os = require("node:os"), net = require("node:net"), path = require("node:path");
const { spawnSync } = require("node:child_process");

const SCRIPT = path.join(__dirname, "engram-corte.js");
const FALSO = path.join(__dirname, "fixtures", "engram-corte-falso.js");
const corte = require(SCRIPT);

const emit = process.emitWarning;
process.emitWarning = () => {};
const { DatabaseSync } = require("node:sqlite");
process.emitWarning = emit;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "corte-unit-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const VERSION_LINE = 'const VERSION = "3.7.2";';
const CORTE_ENV = ["ENGRAM_CORTE_PROCESOS", "ENGRAM_CORTE_PUERTO", "ENGRAM_CORTE_EXE_JS",
  "ENGRAM_CORTE_FALSO_REGISTRO", "ENGRAM_CORTE_FALSO_ROMPER"];
const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function falsoCopy(file, version, extra = "") {
  const src = fs.readFileSync(FALSO, "utf8");
  assert.ok(src.includes(VERSION_LINE), `the fake must keep \`${VERSION_LINE}\` as its version line`);
  fs.writeFileSync(file, src.replace(VERSION_LINE, `const VERSION = "${version}";\n${extra}`));
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

// observations 7, sessions 3, prompts 2, maxId 41: a different number per field, so a swapped field fails.
function makeHouse({ dataDirOutside = false, seedConfig = false } = {}) {
  const root = fs.mkdtempSync(path.join(TMP, "mundo-"));
  const casa = path.join(root, "casa");
  const bin = path.join(root, "bin");
  const dataDir = dataDirOutside ? path.join(root, "otros", "datos") : path.join(casa, ".engram");
  const nuevoDir = path.join(root, "nuevo");
  const aux = fs.mkdtempSync(path.join(TMP, "aux-"));
  for (const d of [casa, bin, dataDir, nuevoDir]) fs.mkdirSync(d, { recursive: true });
  const dbPath = path.join(dataDir, "engram.db");
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode=WAL");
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
    shaViejo: sha256(exeViejo),
    shaNuevo: sha256(exeNuevo),
    registro: path.join(aux, "registro.jsonl"),
  };
}

// The exported functions read the environment at call time; this sets the CORTE knobs and returns the undo.
function fijarEntorno(h, extra = {}) {
  const previo = new Map();
  for (const clave of CORTE_ENV) {
    previo.set(clave, process.env[clave]);
    delete process.env[clave];
  }
  process.env.ENGRAM_CORTE_PROCESOS = "[]";
  process.env.ENGRAM_CORTE_EXE_JS = "1";
  process.env.ENGRAM_CORTE_FALSO_REGISTRO = h.registro;
  process.env.ENGRAM_CORTE_PUERTO = String(extra.puerto || 0);
  for (const [clave, valor] of Object.entries(extra)) {
    if (clave === "puerto") continue;
    process.env[clave] = valor;
  }
  return () => {
    for (const clave of CORTE_ENV) {
      const valor = previo.get(clave);
      if (valor === undefined) delete process.env[clave]; else process.env[clave] = valor;
    }
  };
}

const opciones = h => ({ casa: h.casa, binDir: h.bin, dataDir: h.dataDir });
const opcionesAplicar = (h, sha = h.shaNuevo, exe = h.exeNuevo) =>
  ({ ...opciones(h), exeNuevo: exe, sha256: sha, proyectoCasa: "tradestars" });
const pre = h => fs.readdirSync(h.dataDir).filter(n => n.startsWith("pre-v3-"));
const registroLineas = h => (fs.existsSync(h.registro) ? fs.readFileSync(h.registro, "utf8") : "")
  .split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l));

function snapshot(root) {
  const out = {};
  const walk = dir => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      // Directories count by presence only: creating and deleting the pre-v3 folder of a failed aplicar bumps
      // the mtime of its parent, and the phase asks exactly for that. "The house unchanged" is the files:
      // which ones exist, their size and their mtime.
      out[path.relative(root, full)] = st.isDirectory() ? "d" : `f:${st.mtimeMs}:${st.size}`;
      if (st.isDirectory()) walk(full);
    }
  };
  walk(root);
  return out;
}

// Every -wal and -shm file of a tree, relative and sorted: a read-only open of a WAL database creates them.
function sidecars(raiz) {
  const out = [];
  const walk = dir => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      if (st.isDirectory()) walk(full);
      else if (name.endsWith("-wal") || name.endsWith("-shm")) out.push(path.relative(raiz, full));
    }
  };
  walk(raiz);
  return out.sort();
}

function runCli(args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", timeout: 120000, windowsHide: true });
  return { status: r.status, out: `${r.stdout || ""}${r.stderr || ""}` };
}

test("huella: one different number per field, integrity ok and no trigram on the unicode61 fixture", async () => {
  const h = makeHouse();
  const h1 = await corte.huella(h.dbPath);
  assert.deepEqual(h1, { observaciones: 7, sesiones: 3, prompts: 2, maxId: 41, integridad: "ok", trigram: false });
});

test("huella of a database without observations_fts is not trigram and does not throw", async () => {
  const h = makeHouse();
  const otro = path.join(h.aux, "sin-fts.db");
  const db = new DatabaseSync(otro);
  db.exec("CREATE TABLE observations (id INTEGER PRIMARY KEY, title TEXT); INSERT INTO observations (id, title) VALUES (1, 'a');");
  db.close();
  const hp = await corte.huella(otro);
  assert.equal(hp.trigram, false);
  assert.equal(hp.observaciones, 1);
  assert.equal(hp.sesiones, null);
  assert.equal(hp.integridad, "ok");
});

test("I4: huella of a WAL database leaves no -wal/-shm behind", async () => {
  const h = makeHouse();
  const antes = fs.readdirSync(h.dataDir).sort();
  await corte.huella(h.dbPath);
  assert.deepEqual(fs.readdirSync(h.dataDir).sort(), antes);
});

test("I4: huella keeps the -wal/-shm that a live writer already had", async () => {
  const h = makeHouse();
  const db = new DatabaseSync(h.dbPath);
  try {
    db.exec("PRAGMA journal_mode=WAL");
    db.prepare("INSERT INTO sessions (id, started_at) VALUES ('z', '2026-11-02')").run();
    assert.equal(sidecars(h.dataDir).length, 2);
    const hp = await corte.huella(h.dbPath);
    assert.equal(hp.sesiones, 4);
    assert.equal(sidecars(h.dataDir).length, 2, "the files of a live writer are not removed");
  } finally {
    db.close();
  }
});

test("I4: huella keeps a residual -wal left by a crashed writer", async () => {
  const h = makeHouse();
  // A writer that exits without close() leaves its committed -wal behind with no handle open on it. The
  // test above uses a live writer and passes without the guard: Windows refuses to delete an open file.
  const codigo = `const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(${JSON.stringify(h.dbPath)});
db.exec("PRAGMA wal_autocheckpoint=0; INSERT INTO sessions (id, started_at) VALUES ('z', '2026-11-02');");
process.exit(0);`;
  const r = spawnSync(process.execPath, ["-e", codigo], { stdio: "ignore", windowsHide: true });
  assert.equal(r.status, 0, "the child writer must run");
  assert.equal(sidecars(h.dataDir).length, 2, "the -wal/-shm of the crashed writer are there");
  const antes = fs.readdirSync(h.dataDir).sort();
  const h1 = await corte.huella(h.dbPath);
  assert.deepEqual(fs.readdirSync(h.dataDir).sort(), antes, "a residual -wal/-shm is not removed");
  assert.equal(h1.sesiones, 4);
  const h2 = await corte.huella(h.dbPath);
  assert.equal(h2.sesiones, 4, "the row of the crashed writer survives");
});

test("I4: aplicar then revertir leave no -wal/-shm anywhere in the house", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    assert.equal((await corte.aplicar(opcionesAplicar(h))).ok, true);
    assert.deepEqual(sidecars(h.root), []);
    const D = path.join(h.dataDir, pre(h)[0]);
    assert.equal((await corte.revertir({ ...opciones(h), desde: D })).ok, true);
    assert.deepEqual(sidecars(h.root), []);
  } finally {
    restaurar();
  }
});

test("procesosEngram: empty list, a list with a name and an unreadable value", async () => {
  const h = makeHouse();
  const restaurar = fijarEntorno(h);
  try {
    assert.deepEqual(corte.procesosEngram(), []);
    process.env.ENGRAM_CORTE_PROCESOS = JSON.stringify([{ imageName: "engram.exe", pid: 4242 }]);
    assert.deepEqual(corte.procesosEngram().map(p => p.pid), [4242]);
    process.env.ENGRAM_CORTE_PROCESOS = JSON.stringify([7]);
    assert.deepEqual(corte.procesosEngram().map(p => p.pid), [7]);
    process.env.ENGRAM_CORTE_PROCESOS = "no es json";
    assert.equal(corte.procesosEngram(), null);
    process.env.ENGRAM_CORTE_PROCESOS = JSON.stringify({ pid: 1 });
    assert.equal(corte.procesosEngram(), null);
  } finally {
    restaurar();
  }
});

test("revisar reads everything and changes no file of the house", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    sleepSync(30);
    const antes = snapshot(h.root);
    const informe = await corte.revisar({ ...opciones(h), exeNuevo: h.exeNuevo, sha256: h.shaNuevo });
    assert.equal(informe.ok, true);
    assert.equal(informe.puerto.acepta, false);
    assert.equal(informe.exe.version, "engram 1.16.1");
    assert.equal(informe.exeNuevo.coincide, true);
    assert.equal(informe.binDirExiste, true);
    assert.deepEqual(informe.huella, { observaciones: 7, sesiones: 3, prompts: 2, maxId: 41, integridad: "ok", trigram: false });
    assert.deepEqual(snapshot(h.root), antes);
  } finally {
    restaurar();
  }
});

test("aplicar: backup with the same fingerprint, trigram, .instance-id, old exe kept, config.json", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    const original = await corte.huella(h.dbPath);
    const resultado = await corte.aplicar(opcionesAplicar(h));
    assert.equal(resultado.ok, true);
    const dirs = pre(h);
    assert.equal(dirs.length, 1);
    const D = path.join(h.dataDir, dirs[0]);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(D, "huella.json"), "utf8")), original);
    assert.deepEqual(await corte.huella(path.join(D, "engram.db")), original);
    assert.equal(sha256(path.join(D, "engram-1.16.1.exe")), h.shaViejo);
    assert.equal(JSON.parse(fs.readFileSync(path.join(D, "marca.json"), "utf8")).sha256Viejo, h.shaViejo);
    const despues = await corte.huella(h.dbPath);
    assert.equal(despues.trigram, true);
    assert.equal(despues.integridad, "ok");
    assert.equal(despues.observaciones, original.observaciones);
    assert.equal(despues.maxId, original.maxId);
    assert.ok(fs.existsSync(path.join(h.dataDir, ".instance-id")));
    assert.equal(sha256(path.join(h.bin, "engram.exe")), h.shaNuevo);
    assert.equal(sha256(path.join(h.bin, "engram-1.16.1.exe")), h.shaViejo);
    assert.equal(JSON.parse(fs.readFileSync(path.join(h.casa, ".engram", "config.json"), "utf8")).project, "tradestars");
    // every step is reported with its own duration
    for (const paso of resultado.pasos) assert.equal(typeof paso.ms, "number", paso.paso);
    assert.deepEqual(resultado.pasos.map(paso => paso.paso),
      ["bloqueos", "binario", "respaldo", "exe", "primera-apertura", "verificacion", "proyecto-casa"]);
    for (const linea of registroLineas(h)) {
      assert.equal(linea.dataDir, h.dataDir, JSON.stringify(linea));
      assert.equal(linea.noUpdateCheck, "1", JSON.stringify(linea));
    }
  } finally {
    restaurar();
  }
});

test("aplicar with a live engram.exe in the process list is code 4 and creates no backup", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, {
    puerto,
    ENGRAM_CORTE_PROCESOS: JSON.stringify([{ imageName: "engram.exe", pid: 4242 }]),
  });
  try {
    await assert.rejects(corte.aplicar(opcionesAplicar(h)), error => error.code === 4);
    assert.deepEqual(pre(h), []);
    assert.equal(sha256(h.exeViejo), h.shaViejo);
  } finally {
    restaurar();
  }
});

test("aplicar with a wrong SHA256 is code 1 before touching the house", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    const antes = snapshot(h.root);
    await assert.rejects(corte.aplicar(opcionesAplicar(h, "0".repeat(64))), error => error.code === 1);
    assert.deepEqual(snapshot(h.root), antes);
    assert.deepEqual(pre(h), []);
  } finally {
    restaurar();
  }
});

test("aplicar without bin-dir/engram.exe is code 2 and changes nothing", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    fs.rmSync(h.exeViejo);
    const antes = snapshot(h.root);
    await assert.rejects(corte.aplicar(opcionesAplicar(h)), error => error.code === 2);
    assert.deepEqual(snapshot(h.root), antes);
  } finally {
    restaurar();
  }
});

test("aplicar whose backup fails (unreadable database) is code 1 and leaves no pre-v3 folder", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    const antesSha = sha256(h.dbPath);
    fs.writeFileSync(h.dbPath, "esto no es una base sqlite\n");
    const antes = snapshot(h.root);
    await assert.rejects(corte.aplicar(opcionesAplicar(h)), error => error.code === 1);
    assert.deepEqual(pre(h), []);
    assert.equal(sha256(h.exeViejo), h.shaViejo);
    assert.deepEqual(snapshot(h.root), antes);
    assert.notEqual(sha256(h.dbPath), antesSha);
  } finally {
    restaurar();
  }
});

test("aplicar with a --data-dir other than <casa>/.engram: every child gets dataDir and noUpdateCheck", async () => {
  const h = makeHouse({ dataDirOutside: true });
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    assert.equal((await corte.aplicar(opcionesAplicar(h))).ok, true);
    const lineas = registroLineas(h);
    assert.ok(lineas.length >= 3, `registry lines: ${lineas.length}`);
    for (const linea of lineas) {
      assert.equal(linea.dataDir, h.dataDir, JSON.stringify(linea));
      assert.equal(linea.noUpdateCheck, "1", JSON.stringify(linea));
    }
    assert.ok(lineas.some(linea => linea.args[0] === "stats"));
    assert.ok(lineas.some(linea => linea.args[0] === "init"));
    assert.ok(fs.existsSync(path.join(h.dataDir, ".instance-id")));
    assert.ok(!fs.existsSync(path.join(h.casa, ".engram", ".instance-id")));
    assert.ok(fs.existsSync(path.join(h.casa, ".engram", "config.json")));
    assert.ok(!fs.existsSync(path.join(h.dataDir, "config.json")));
  } finally {
    restaurar();
  }
});

test("I3: a second aplicar on a cut house is code 1 and changes nothing", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    assert.equal((await corte.aplicar(opcionesAplicar(h))).ok, true);
    sleepSync(20);
    const antes = snapshot(h.root);
    await assert.rejects(corte.aplicar(opcionesAplicar(h)), error => error.code === 1);
    assert.deepEqual(snapshot(h.root), antes);
    assert.equal(pre(h).length, 1);
    assert.equal(sha256(path.join(h.bin, "engram.exe")), h.shaNuevo);
  } finally {
    restaurar();
  }
});

test("I3: aplicar refuses a house whose exe is not 1.16.1, whose db is trigram, or that has .instance-id", async () => {
  const casos = {
    exe: h => falsoCopy(h.exeViejo, "1.15.0"),
    trigram: h => {
      const db = new DatabaseSync(h.dbPath);
      try {
        db.exec(`DROP TABLE observations_fts; CREATE VIRTUAL TABLE observations_fts USING fts5(title, content,
          tool_name, type, project, topic_key, content='observations', content_rowid='id', tokenize='trigram');`);
      } finally {
        db.close();
      }
    },
    "instance-id": h => fs.writeFileSync(path.join(h.dataDir, ".instance-id"), "x"),
  };
  for (const [nombre, sabotea] of Object.entries(casos)) {
    const h = makeHouse();
    const puerto = await freePort();
    const restaurar = fijarEntorno(h, { puerto });
    try {
      sabotea(h);
      sleepSync(20);
      const antes = snapshot(h.root);
      await assert.rejects(corte.aplicar(opcionesAplicar(h)), error => error.code === 1, nombre);
      assert.deepEqual(snapshot(h.root), antes, nombre);
      assert.deepEqual(pre(h), [], nombre);
    } finally {
      restaurar();
    }
  }
});

test("I3: aplicar, revertir and aplicar again works", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    assert.equal((await corte.aplicar(opcionesAplicar(h))).ok, true);
    const D = path.join(h.dataDir, pre(h)[0]);
    assert.equal((await corte.revertir({ ...opciones(h), desde: D })).ok, true);
    assert.equal((await corte.aplicar(opcionesAplicar(h))).ok, true);
    assert.equal(pre(h).length, 2);
    assert.equal(sha256(path.join(h.bin, "engram.exe")), h.shaNuevo);
  } finally {
    restaurar();
  }
});

test("I3: aplicar after an automatic rollback works", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto, ENGRAM_CORTE_FALSO_ROMPER: "1" });
  try {
    const original = await corte.huella(h.dbPath);
    await assert.rejects(corte.aplicar(opcionesAplicar(h)),
      error => error.code === 1 && /Se revirtió solo desde /.test(error.message));
    assert.equal(sha256(path.join(h.bin, "engram.exe")), h.shaViejo);
    assert.deepEqual(await corte.huella(h.dbPath), original);
    assert.ok(!fs.existsSync(path.join(h.dataDir, ".instance-id")));
    assert.deepEqual(sidecars(h.root), []);
    delete process.env.ENGRAM_CORTE_FALSO_ROMPER;
    assert.equal((await corte.aplicar(opcionesAplicar(h))).ok, true);
  } finally {
    restaurar();
  }
});

test("I2: the exit-5 command carries --casa, --bin-dir and --data-dir", async () => {
  const h = makeHouse({ dataDirOutside: true });
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    const sabotage = `if (process.argv[2] === "stats") {
  const fs = require("node:fs"), path = require("node:path"), d = process.env.ENGRAM_DATA_DIR;
  for (const n of fs.readdirSync(d)) if (n.startsWith("pre-v3-")) fs.writeFileSync(path.join(d, n, "engram-1.16.1.exe"), "// sabotaje");
  process.exit(1);
}`;
    falsoCopy(h.exeNuevo, "3.7.2", sabotage);
    const sha = sha256(h.exeNuevo);
    let mensaje = "";
    await assert.rejects(corte.aplicar(opcionesAplicar(h, sha)), error => {
      mensaje = error.message;
      return error.code === 5;
    });
    const barra = ruta => ruta.split(path.sep).join("/");
    const D = path.join(h.dataDir, pre(h)[0]);
    assert.ok(mensaje.includes(`node "$HOME/.claude/scripts/engram-corte.js" revertir --desde "${barra(D)}" --casa "${barra(h.casa)}" --bin-dir "${barra(h.bin)}" --data-dir "${barra(h.dataDir)}"`), mensaje);
    assert.ok(mensaje.includes("El revertir automático también falló"), mensaje);
    assert.ok(mensaje.includes("Corre a mano:"), mensaje);
  } finally {
    restaurar();
  }
});

test("I2: revertir with the D of another house is code 2 and touches nothing", async () => {
  const h1 = makeHouse();
  const h2 = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h1, { puerto });
  try {
    assert.equal((await corte.aplicar(opcionesAplicar(h1))).ok, true);
    const D = path.join(h1.dataDir, pre(h1)[0]);
    sleepSync(20);
    const antes = snapshot(h2.root);
    await assert.rejects(corte.revertir({ ...opciones(h2), desde: D }), error => error.code === 2);
    assert.deepEqual(snapshot(h2.root), antes);
  } finally {
    restaurar();
  }
});

test("revertir after a happy aplicar restores base, exe and removes every v3 leftover", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    const original = await corte.huella(h.dbPath);
    assert.equal((await corte.aplicar(opcionesAplicar(h))).ok, true);
    const D = path.join(h.dataDir, pre(h)[0]);
    fs.writeFileSync(path.join(h.dataDir, ".instance-id.lock"), "x");
    fs.writeFileSync(path.join(h.dataDir, ".migrate.lock"), "x");
    fs.mkdirSync(path.join(h.dataDir, "tmp"), { recursive: true });
    fs.writeFileSync(path.join(h.dataDir, "tmp", "x"), "x");
    fs.writeFileSync(path.join(h.dataDir, "engram.db-wal"), "basura");
    fs.writeFileSync(path.join(h.dataDir, "engram.db-shm"), "basura");
    const resultado = await corte.revertir({ ...opciones(h), desde: D });
    assert.equal(resultado.ok, true);
    assert.equal(resultado.version, "engram 1.16.1");
    assert.deepEqual(await corte.huella(h.dbPath), original);
    for (const nombre of [".instance-id", ".instance-id.lock", ".migrate.lock", "tmp", "engram.db-wal", "engram.db-shm"]) {
      assert.ok(!fs.existsSync(path.join(h.dataDir, nombre)), nombre);
    }
    assert.equal(sha256(path.join(h.bin, "engram.exe")), h.shaViejo);
    assert.ok(!fs.existsSync(path.join(h.casa, ".engram", "config.json")));
    assert.ok(fs.existsSync(D), "revertir does not delete the pre-v3 folder");
    // twice leaves the same tree as once
    const primera = snapshot(h.root);
    assert.equal((await corte.revertir({ ...opciones(h), desde: D })).ok, true);
    assert.deepEqual(Object.keys(snapshot(h.root)).sort(), Object.keys(primera).sort());
  } finally {
    restaurar();
  }
});

test("revertir restores the exe from the backup, not the foreign engram-1.16.1.exe of bin-dir", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    const ajeno = path.join(h.bin, "engram-1.16.1.exe");
    fs.writeFileSync(ajeno, "// binario ajeno, no es el 1.16.1\n");
    const shaAjeno = sha256(ajeno);
    assert.notEqual(shaAjeno, h.shaViejo);
    assert.equal((await corte.aplicar(opcionesAplicar(h))).ok, true);
    const D = path.join(h.dataDir, pre(h)[0]);
    assert.equal((await corte.revertir({ ...opciones(h), desde: D })).ok, true);
    const sha = sha256(path.join(h.bin, "engram.exe"));
    assert.equal(sha, h.shaViejo);
    assert.notEqual(sha, shaAjeno);
    assert.equal(sha256(ajeno), shaAjeno, "the foreign binary is not overwritten");
  } finally {
    restaurar();
  }
});

test("revertir keeps a config.json that already existed before aplicar", async () => {
  const h = makeHouse({ seedConfig: true });
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    assert.equal((await corte.aplicar(opcionesAplicar(h))).ok, true);
    const D = path.join(h.dataDir, pre(h)[0]);
    assert.equal(JSON.parse(fs.readFileSync(path.join(D, "marca.json"), "utf8")).creoConfigCasa, false);
    assert.equal((await corte.revertir({ ...opciones(h), desde: D })).ok, true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(h.casa, ".engram", "config.json"), "utf8")).project, "previo");
  } finally {
    restaurar();
  }
});

test("revertir on a folder missing engram.db, huella.json or marca.json is code 2 and changes nothing", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    assert.equal((await corte.aplicar(opcionesAplicar(h))).ok, true);
    const D = path.join(h.dataDir, pre(h)[0]);
    for (const faltante of ["marca.json", "huella.json", "engram.db"]) {
      const copia = path.join(h.aux, `incompleta-${faltante}`);
      fs.cpSync(D, copia, { recursive: true });
      fs.rmSync(path.join(copia, faltante));
      sleepSync(20);
      const antes = snapshot(h.root);
      await assert.rejects(corte.revertir({ ...opciones(h), desde: copia }), error => error.code === 2);
      assert.deepEqual(snapshot(h.root), antes, faltante);
    }
  } finally {
    restaurar();
  }
});

test("I1: revertir with a corrupt exe in the backup touches nothing", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    assert.equal((await corte.aplicar(opcionesAplicar(h))).ok, true);
    const D = path.join(h.dataDir, pre(h)[0]);
    fs.writeFileSync(path.join(D, "engram-1.16.1.exe"), "// corrupto");
    fs.writeFileSync(path.join(h.dataDir, "engram.db-wal"), "basura");
    fs.writeFileSync(path.join(h.dataDir, "engram.db-shm"), "basura");
    sleepSync(20);
    const antes = snapshot(h.root);
    const shaBase = sha256(h.dbPath);
    const shaExe = sha256(path.join(h.bin, "engram.exe"));
    await assert.rejects(corte.revertir({ ...opciones(h), desde: D }), error => error.code === 1);
    assert.deepEqual(snapshot(h.root), antes);
    assert.equal(sha256(h.dbPath), shaBase);
    assert.equal(sha256(path.join(h.bin, "engram.exe")), shaExe);
    assert.ok(fs.existsSync(path.join(h.dataDir, ".instance-id")));
  } finally {
    restaurar();
  }
});

test("I1: revertir with a backup db that differs from huella.json touches nothing", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    assert.equal((await corte.aplicar(opcionesAplicar(h))).ok, true);
    const D = path.join(h.dataDir, pre(h)[0]);
    const huellaJson = JSON.parse(fs.readFileSync(path.join(D, "huella.json"), "utf8"));
    huellaJson.observaciones += 1;
    fs.writeFileSync(path.join(D, "huella.json"), `${JSON.stringify(huellaJson, null, 2)}\n`);
    fs.writeFileSync(path.join(h.dataDir, "engram.db-wal"), "basura");
    fs.writeFileSync(path.join(h.dataDir, "engram.db-shm"), "basura");
    sleepSync(20);
    const antes = snapshot(h.root);
    const shaBase = sha256(h.dbPath);
    const shaExe = sha256(path.join(h.bin, "engram.exe"));
    await assert.rejects(corte.revertir({ ...opciones(h), desde: D }), error => error.code === 1);
    assert.deepEqual(snapshot(h.root), antes);
    assert.equal(sha256(h.dbPath), shaBase);
    assert.equal(sha256(path.join(h.bin, "engram.exe")), shaExe);
    assert.ok(fs.existsSync(path.join(h.dataDir, ".instance-id")));
  } finally {
    restaurar();
  }
});

test("I1: revertir with a backup without engram-1.16.1.exe is code 2 and touches nothing", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    assert.equal((await corte.aplicar(opcionesAplicar(h))).ok, true);
    const D = path.join(h.dataDir, pre(h)[0]);
    fs.rmSync(path.join(D, "engram-1.16.1.exe"));
    fs.writeFileSync(path.join(h.dataDir, "engram.db-wal"), "basura");
    fs.writeFileSync(path.join(h.dataDir, "engram.db-shm"), "basura");
    sleepSync(20);
    const antes = snapshot(h.root);
    const shaBase = sha256(h.dbPath);
    const shaExe = sha256(path.join(h.bin, "engram.exe"));
    await assert.rejects(corte.revertir({ ...opciones(h), desde: D }), error => error.code === 2);
    assert.deepEqual(snapshot(h.root), antes);
    assert.equal(sha256(h.dbPath), shaBase);
    assert.equal(sha256(path.join(h.bin, "engram.exe")), shaExe);
    assert.ok(fs.existsSync(path.join(h.dataDir, ".instance-id")));
  } finally {
    restaurar();
  }
});

test("I1: revertir with a missing --bin-dir is code 2 and touches nothing", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    assert.equal((await corte.aplicar(opcionesAplicar(h))).ok, true);
    const D = path.join(h.dataDir, pre(h)[0]);
    sleepSync(20);
    const antes = snapshot(h.root);
    const shaBase = sha256(h.dbPath);
    const shaExe = sha256(path.join(h.bin, "engram.exe"));
    await assert.rejects(corte.revertir({ casa: h.casa, binDir: path.join(h.root, "no-existe"), dataDir: h.dataDir, desde: D }),
      error => error.code === 2);
    assert.deepEqual(snapshot(h.root), antes);
    assert.equal(sha256(h.dbPath), shaBase);
    assert.equal(sha256(path.join(h.bin, "engram.exe")), shaExe);
    assert.ok(fs.existsSync(path.join(h.dataDir, ".instance-id")));
  } finally {
    restaurar();
  }
});

test("I1: revertir with a live engram.exe is code 4 and touches nothing", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    assert.equal((await corte.aplicar(opcionesAplicar(h))).ok, true);
    const D = path.join(h.dataDir, pre(h)[0]);
    process.env.ENGRAM_CORTE_PROCESOS = JSON.stringify([{ imageName: "engram.exe", pid: 1 }]);
    sleepSync(20);
    const antes = snapshot(h.root);
    const shaBase = sha256(h.dbPath);
    const shaExe = sha256(path.join(h.bin, "engram.exe"));
    await assert.rejects(corte.revertir({ ...opciones(h), desde: D }), error => error.code === 4);
    assert.deepEqual(snapshot(h.root), antes);
    assert.equal(sha256(h.dbPath), shaBase);
    assert.equal(sha256(path.join(h.bin, "engram.exe")), shaExe);
    assert.ok(fs.existsSync(path.join(h.dataDir, ".instance-id")));
  } finally {
    restaurar();
  }
});

test("revertir with an engram.db-wal that cannot be deleted is code 1 and leaves engram.db intact", async () => {
  const h = makeHouse();
  const puerto = await freePort();
  const restaurar = fijarEntorno(h, { puerto });
  try {
    assert.equal((await corte.aplicar(opcionesAplicar(h))).ok, true);
    const D = path.join(h.dataDir, pre(h)[0]);
    // A directory where the WAL belongs: rmdir without recursive fails on every platform, which is the
    // same shape of failure as a WAL an open handle will not let go of.
    fs.mkdirSync(path.join(h.dataDir, "engram.db-wal"));
    fs.writeFileSync(path.join(h.dataDir, "engram.db-wal", "basura"), "x");
    const shaAntes = sha256(h.dbPath);
    const antes = snapshot(h.root);
    await assert.rejects(corte.revertir({ ...opciones(h), desde: D }), error => error.code === 1);
    assert.equal(sha256(h.dbPath), shaAntes);
    assert.deepEqual(snapshot(h.root), antes);
  } finally {
    restaurar();
  }
});

test("the CLI answers usage errors with exit 2", async () => {
  const restaurar = fijarEntorno(makeHouse());
  try {
    assert.equal(runCli(["borrar"]).status, 2);
    assert.equal(runCli([]).status, 2);
    assert.equal(runCli(["aplicar", "--sha256", "x"]).status, 2);
    assert.equal(runCli(["aplicar", "--exe-nuevo"]).status, 2);
    assert.equal(runCli(["push", "--casa"]).status, 2);
  } finally {
    restaurar();
  }
});
