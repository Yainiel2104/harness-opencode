"use strict";
// Aceptacion F3 (plan-recall-ranking): el hook rankea con scoreTerms + RRF y tiene interruptor de vuelta atras.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..");
// Como hooks/auto-recall.test.js: AUTO_RECALL_HOOK permite apuntar a otra copia (para probar mutaciones).
const HOOK = process.env.AUTO_RECALL_HOOK || path.join(ROOT, "hooks", "auto-recall.js");
const HOOK_TEST = path.join(ROOT, "hooks", "auto-recall.test.js");

const emitir = process.emitWarning;
process.emitWarning = () => {};
let DatabaseSync;
try { ({ DatabaseSync } = require("node:sqlite")); } finally { process.emitWarning = emitir; }

// ---- ayudas ----
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f03-ranking-"));
let seq = 0;

const NECESARIAS = ["termIndex", "voterTerms", "scoreTerms", "fuse"];
function hook() {
  const h = require(HOOK);
  const faltan = NECESARIAS.filter((n) => typeof h[n] !== "function");
  assert.equal(faltan.length, 0,
    `hooks/auto-recall.js no exporta: ${faltan.join(", ")} (F3 no esta aplicada en ${HOOK})`);
  return h;
}

function fila(id, title, content, date = "2026-01-01") {
  return { id, title, content, date };
}

// Base de prueba con el esquema real de Engram: 6 columnas en el FTS y `observations` con todo lo que
// leen localSearch y scoreTerms. `total` agrega una fila borrada con ese id (sqlite_sequence.seq = total).
function crearDb(etiqueta, { tokenizer = "trigram remove_diacritics 1", autoinc = true, filas, total = 0 }) {
  const file = path.join(TMP, `${++seq}-${etiqueta}.db`);
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE observations (id INTEGER PRIMARY KEY${autoinc ? " AUTOINCREMENT" : ""},
    type, title, content, tool_name, project, topic_key, created_at, updated_at, deleted_at)`);
  db.exec(`CREATE VIRTUAL TABLE observations_fts USING fts5(title, content, tool_name, type, project, topic_key,
    content='observations', content_rowid='id', tokenize='${tokenizer}')`);
  const ins = db.prepare(`INSERT INTO observations (id, type, title, content, tool_name, project, topic_key,
    created_at, updated_at, deleted_at) VALUES (?, 'note', ?, ?, '', 'proj', '', ?, ?, NULL)`);
  const insFts = db.prepare(`INSERT INTO observations_fts (rowid, title, content, tool_name, type, project, topic_key)
    VALUES (?, ?, ?, '', 'note', 'proj', '')`);
  for (const f of filas) {
    ins.run(f.id, f.title, f.content, `${f.date}T10:00:00Z`, `${f.date}T10:00:00Z`);
    insFts.run(f.id, f.title, f.content);
  }
  if (total) {
    db.prepare(`INSERT INTO observations (id, type, title, content, tool_name, project, topic_key,
      created_at, updated_at, deleted_at) VALUES (?, 'note', 'Relleno borrado', 'sin contenido', '', 'proj', '',
      '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z')`).run(total);
  }
  db.close();
  return file;
}

const tok = (...terms) => terms.map((term) => ({ term, score: 1 }));
const ids = (rows) => rows.map((r) => r.id);
const sorted = (xs) => [...xs].sort((a, b) => a - b);

// ---------------------------------------------------------------- fuse: tabla de ejemplos
const fr = (id, title, date = "2026-01-01") => ({ id, type: "t", title, body: ["b"], date, project: "p" });
const casi = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.001, `${msg}: ${a} vs ${b}`);

test("fuse fila 1: query + scoreTerms -> B 0.886, A 0.8, C 0.429", () => {
  const { fuse } = hook();
  const out = fuse(["alpha beta"], [[fr("1", "alpha beta"), fr("2", "x")]], [fr("2", "x"), fr("3", "otro")]);
  assert.deepEqual(ids(out), ["2", "1", "3"]);
  casi(out[0].score, 0.886, "B");
  casi(out[1].score, 0.8, "A");
  casi(out[2].score, 0.429, "C");
  assert.equal(out[0].n, 2);
  assert.equal(out[1].n, 1);
});

test("fuse fila 2: scored [] -> orden viejo (A, B)", () => {
  const { fuse } = hook();
  const out = fuse(["alpha beta"], [[fr("1", "alpha beta"), fr("2", "x")]], []);
  assert.deepEqual(ids(out), ["1", "2"]);
});

test("fuse fila 3: scored undefined -> orden viejo (A, B)", () => {
  const { fuse } = hook();
  const out = fuse(["alpha beta"], [[fr("1", "alpha beta"), fr("2", "x")]], undefined);
  assert.deepEqual(ids(out), ["1", "2"]);
});

test("fuse fila 4: dos queries, B en las dos -> B (n=2), A (n=1)", () => {
  const { fuse } = hook();
  const out = fuse(["q1", "q2"], [[fr("1", "uno"), fr("2", "dos")], [fr("2", "dos")]], []);
  assert.deepEqual(ids(out), ["2", "1"]);
  assert.deepEqual(out.map((r) => r.n), [2, 1]);
});

test("fuse fila 5: sin queries, solo scoreTerms -> C 0.6, D 0.429", () => {
  const { fuse } = hook();
  const out = fuse([], [], [fr("3", "ce"), fr("4", "de")]);
  assert.deepEqual(ids(out), ["3", "4"]);
  casi(out[0].score, 0.6, "C");
  casi(out[1].score, 0.429, "D");
});

test("fuse fila 6: una query sin filas y sin scoreTerms -> []", () => {
  const { fuse } = hook();
  assert.deepEqual(fuse(["a"], [[]], []), []);
});

test("fuse fila 7: mismo puntaje, mismo n y best -> la de date mas nueva primero", () => {
  const { fuse } = hook();
  const vieja = fr("1", "uno", "2026-01-01");
  const nueva = fr("2", "dos", "2026-03-01");
  assert.deepEqual(ids(fuse(["q1", "q2"], [[vieja], [nueva]], [])), ["2", "1"]);
  // lo mismo con la rama de scoreTerms: Z lidera por puntaje, el empate entre las otras dos lo decide la fecha
  const z = fr("9", "zeta", "2025-01-01");
  assert.deepEqual(ids(fuse(["q1", "q2"], [[vieja], [nueva]], [z])), ["9", "2", "1"]);
});

// ---------------------------------------------------------------- forma de termIndex
// evaluar.js hace `index ? index.df : null`: si `df` llegara undefined, buildQueries caeria a docFreq()
// sobre la base viva sin avisar. Por eso la forma exacta de Interfaces se fija aqui.
test("termIndex sobre una base de tmpdir devuelve { df: Map, ids: Map, total >= 1, trigram: boolean }", () => {
  const { termIndex } = hook();
  const f = crearDb("forma", {
    total: 20,
    filas: [
      fila(1, "Forma uno", "el sync de la forma uno"),
      fila(2, "Forma dos", "otro sync para la forma dos"),
    ],
  });
  const ix = termIndex(["sync", "ea"], f);
  assert.ok(ix && typeof ix === "object", "debe devolver un objeto");
  assert.deepEqual(Object.keys(ix).sort(), ["df", "ids", "total", "trigram"]);
  assert.ok(ix.df instanceof Map, "df debe ser un Map definido");
  assert.ok(ix.ids instanceof Map, "ids debe ser un Map");
  assert.equal(ix.df.size, 2);
  assert.equal(typeof ix.total, "number");
  assert.ok(ix.total >= 1);
  assert.equal(typeof ix.trigram, "boolean");
});

// ---------------------------------------------------------------- entradas hostiles
test("hostil 1: termIndex(['ea','sync']) -> ea null y sin ids; sync con su df e ids", () => {
  const { termIndex } = hook();
  const f = crearDb("h1", {
    total: 20,
    filas: [
      fila(1, "Reporte nocturno h1", "el sync corre de noche con las cuentas"),
      fila(2, "Otro tema h1", "sync de ordenes del EA en la mesa"),
      fila(3, "Nada que ver h1", "texto de relleno sin la palabra clave"),
    ],
  });
  const ix = termIndex(["ea", "sync"], f);
  assert.equal(ix.trigram, true);
  assert.equal(ix.df.get("ea"), null);
  assert.equal(ix.df.get("sync"), 2);
  assert.equal(ix.ids.has("ea"), false);
  assert.deepEqual(sorted(ix.ids.get("sync")), [1, 2]);
  assert.equal(ix.total, 20);
});

test("hostil 2: termIndex(['\"sync\"']) quita las comillas -> mismo df que sync", () => {
  const { termIndex } = hook();
  const f = crearDb("h2", {
    total: 20,
    filas: [
      fila(1, "Aviso comillas dos", "el sync de la tarde"),
      fila(2, "Otro aviso comillas", "pendiente del sync matutino"),
      fila(3, "Tercero distinto", "nada relacionado"),
    ],
  });
  const plano = termIndex(["sync"], f);
  const comillas = termIndex(['"sync"'], f);
  assert.equal(comillas.df.get('"sync"'), 2);
  assert.equal(comillas.df.get('"sync"'), plano.df.get("sync"));
  assert.deepEqual(sorted(comillas.ids.get('"sync"')), sorted(plano.ids.get("sync")));
});

test("hostil 3: termIndex(['c++']) no lanza y df es numerico", () => {
  const { termIndex } = hook();
  const f = crearDb("h3", {
    total: 20,
    filas: [
      fila(1, "Lenguajes tres uno", "se programa en c++ con plantillas"),
      fila(2, "Lenguajes tres dos", "solo scripts de shell"),
    ],
  });
  let ix;
  assert.doesNotThrow(() => { ix = termIndex(["c++"], f); });
  assert.equal(typeof ix.df.get("c++"), "number");
  assert.equal(ix.df.get("c++"), 1);
});

test("hostil 4: termIndex sobre unicode61 -> trigram false, ids vacio, df numerico", () => {
  const { termIndex } = hook();
  const f = crearDb("h4", {
    tokenizer: "unicode61",
    total: 20,
    filas: [
      fila(1, "Base vieja cuatro", "el sync de siempre"),
      fila(2, "Segunda base vieja", "otro sync mas"),
      fila(3, "Tercera sin nada", "contenido ajeno"),
    ],
  });
  const ix = termIndex(["sync"], f);
  assert.equal(ix.trigram, false);
  assert.equal(ix.ids.size, 0);
  assert.equal(ix.df.get("sync"), 2);
});

test("hostil 5: termIndex sobre un archivo que no existe -> null (y no lo crea)", () => {
  const { termIndex } = hook();
  const f = path.join(TMP, "no-existe.db");
  assert.equal(termIndex(["x"], f), null);
  assert.equal(fs.existsSync(f), false);
});

test("hostil 6: termIndex([]) -> df e ids vacios, total de sqlite_sequence, trigram true", () => {
  const { termIndex } = hook();
  const f = crearDb("h6", {
    total: 20,
    filas: [fila(1, "Vacio seis uno", "cuerpo seis uno"), fila(2, "Vacio seis dos", "cuerpo seis dos")],
  });
  const ix = termIndex([], f);
  assert.equal(ix.df.size, 0);
  assert.equal(ix.ids.size, 0);
  assert.equal(ix.total, 20);
  assert.equal(ix.trigram, true);
});

test("hostil 7: base sin sqlite_sequence -> total 1 y no lanza", () => {
  const { termIndex } = hook();
  const f = crearDb("h7", {
    autoinc: false,
    filas: [
      fila(1, "Sin secuencia uno", "el sync de la manana"),
      fila(2, "Sin secuencia dos", "el sync de la tarde"),
    ],
  });
  const db = new DatabaseSync(f, { readOnly: true });
  const hay = db.prepare("SELECT name FROM sqlite_master WHERE name = 'sqlite_sequence'").all();
  db.close();
  assert.equal(hay.length, 0, "precondicion: la base no tiene sqlite_sequence");
  let ix;
  assert.doesNotThrow(() => { ix = termIndex(["sync"], f); });
  assert.equal(ix.total, 1);
  assert.equal(ix.df.get("sync"), 2);
});

test("hostil 8: scoreTerms(tokens, null) -> []", () => {
  const { scoreTerms } = hook();
  assert.deepEqual(scoreTerms(tok("sync", "orden"), null), []);
});

test("hostil 9: scoreTerms con indice unicode61 -> []", () => {
  const { termIndex, scoreTerms } = hook();
  const f = crearDb("h9", {
    tokenizer: "unicode61",
    total: 20,
    filas: [
      fila(1, "Nueve viejo uno", "el sync de ordenes"),
      fila(2, "Nueve viejo dos", "otro sync con ordenes"),
    ],
  });
  const ix = termIndex(["sync", "ordenes"], f);
  assert.equal(ix.trigram, false);
  assert.deepEqual(scoreTerms(tok("sync", "ordenes"), ix, f), []);
});

// total = sqlite_sequence.seq = 40 -> umbral 10 filas. `zorzal` (df 1) y `mediano` (df 8) votan; `comunes` (df 12) no.
// Con el conteo de filas vivas (21) el umbral seria 5 y `mediano` tampoco votaria: el test lo detecta.
test("hostil 10: un termino en mas del 25% de total no vota; sus filas no suben", () => {
  const { termIndex, scoreTerms } = hook();
  const filas = [fila(1, "Gaviota del puerto", "zorzal visto temprano")];
  for (let n = 2; n <= 13; n++) filas.push(fila(n, `Boletin comun ${n}`, `tema comunes numero ${n}`));
  for (let n = 14; n <= 21; n++) filas.push(fila(n, `Lote ${n} del deposito`, `asunto mediano numero ${n}`));
  const f = crearDb("h10", { total: 40, filas });
  const terms = ["zorzal", "comunes", "mediano"];
  const ix = termIndex(terms, f);
  assert.equal(ix.df.get("comunes"), 12);
  assert.equal(ix.df.get("mediano"), 8);
  assert.equal(ix.df.get("zorzal"), 1);
  const out = scoreTerms(tok(...terms), ix, f);
  assert.deepEqual(ids(out), ["1", "21", "20", "19", "18", "17", "16", "15", "14"]);
});

test("hostil 11: solo siglas cortas, ningun termino que vote -> []", () => {
  const { termIndex, scoreTerms } = hook();
  const f = crearDb("h11", {
    total: 20,
    filas: [
      fila(1, "Siglas once uno", "el ea corre en f6"),
      fila(2, "Siglas once dos", "otro ea con f6 aparte"),
    ],
  });
  const ix = termIndex(["ea", "f6"], f);
  assert.equal(ix.df.get("ea"), null);
  assert.equal(ix.df.get("f6"), null);
  assert.deepEqual(scoreTerms(tok("ea", "f6"), ix, f), []);
});

test("hostil 12: sigla corta + termino raro -> la palabra completa queda arriba de la subcadena", () => {
  const { termIndex, scoreTerms } = hook();
  // la ganadora (palabra completa `EA`) lleva el id MENOR: sin SHORT_WEIGHT el desempate por id mayor la bajaria
  const f = crearDb("h12", {
    total: 20,
    filas: [
      fila(1, "Aviso del lunes", "tucan marcado, el EA quedo en pausa"),
      fila(2, "Aviso del martes", "tucan con una idea nueva"),
      fila(3, "Aviso del miercoles", "solo ea sin ninguna otra marca"),
    ],
  });
  const ix = termIndex(["tucan", "ea"], f);
  const out = scoreTerms(tok("tucan", "ea"), ix, f);
  // la fila 3 solo tiene la sigla: no genera candidata
  assert.deepEqual(ids(out), ["1", "2"]);
});

test("hostil 13: termino en el titulo de una fila y en el cuerpo de otra -> la del titulo primero", () => {
  const { termIndex, scoreTerms } = hook();
  const f = crearDb("h13", {
    total: 20,
    filas: [
      fila(1, "Quimera del taller", "Linea uno sin relacion\n   linea dos con espacios\n", "2026-02-03"),
      fila(2, "Dibujo semanal", "hay una quimera en el cuarto de atras", "2026-02-04"),
      fila(3, "Tercero ajeno", "nada que ver con el tema"),
    ],
  });
  const ix = termIndex(["quimera"], f);
  assert.equal(ix.df.get("quimera"), 2);
  const out = scoreTerms(tok("quimera"), ix, f);
  assert.deepEqual(ids(out), ["1", "2"]);
  assert.deepEqual(out[0], {
    id: "1",
    type: "note",
    title: "Quimera del taller",
    body: ["Linea uno sin relacion", "linea dos con espacios"],
    date: "2026-02-03",
    project: "proj",
  });
});

test("hostil 14: `sueño` en el prompt y `Sueno` en el titulo cuenta como titulo", () => {
  const { termIndex, scoreTerms } = hook();
  const f = crearDb("h14", {
    total: 20,
    filas: [
      fila(1, "Sueno profundo del lunes", "descanso y rutina de la noche"),
      fila(2, "Cuaderno de apuntes", "el sueño largo de ayer por la tarde"),
      fila(3, "Pagina suelta", "sin relacion con el resto"),
    ],
  });
  const ix = termIndex(["sueño"], f);
  assert.equal(ix.df.get("sueño"), 2);
  assert.deepEqual(ids(scoreTerms(tok("sueño"), ix, f)), ["1", "2"]);
});

// ---------------------------------------------------------------- el hook real con casa falsa
function casaFalsa(dbFile) {
  const home = fs.mkdtempSync(path.join(TMP, "casa-"));
  if (dbFile) {
    fs.mkdirSync(path.join(home, ".engram"), { recursive: true });
    fs.copyFileSync(dbFile, path.join(home, ".engram", "engram.db"));
  }
  return home;
}

function correrHook(home, prompt, extraEnv) {
  const env = Object.assign({}, process.env, {
    HOME: home,
    USERPROFILE: home,
    ENGRAM_BIN: process.execPath,
  }, extraEnv || {});
  delete env.AUTO_RECALL_LEGACY;
  if (extraEnv && "AUTO_RECALL_LEGACY" in extraEnv) env.AUTO_RECALL_LEGACY = extraEnv.AUTO_RECALL_LEGACY;
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({
      session_id: `f03-${++seq}`,
      hook_event_name: "UserPromptSubmit",
      cwd: home,
      prompt,
    }),
    encoding: "utf8",
    timeout: 20000,
    cwd: home,
    env,
  });
  assert.equal(r.error, undefined, String(r.error));
  let out;
  assert.doesNotThrow(() => { out = JSON.parse(r.stdout); }, `stdout no es JSON: ${r.stdout}`);
  const ctx = (out.hookSpecificOutput || {}).additionalContext || "";
  return { status: r.status, out, ids: [...ctx.matchAll(/^- #(\d+)/gm)].map((m) => m[1]) };
}

// Prompt de 3 terminos -> 3 queries de pares, cada una con UNA sola fila (ninguna fila lleva los tres):
//   turmalina cobalto -> 4     turmalina zafiro -> 5     cobalto zafiro -> 6
// Orden viejo: n=1 y best=0 en las tres -> manda la fecha: 6, 5, 4. La 7 (solo `turmalina`) no la trae ninguna query.
// Orden nuevo (total=30, df: turmalina 3, cobalto 2, zafiro 2): scoreTerms da 4 (los dos en el titulo), 7, 6, 5;
// fuse: 4 = 0.8 + 0.6, 6 = 0.4 + 0.333, 5 = 0.4 + 0.273, 7 = 0.429 -> 4, 6, 5, 7.
const PROMPT_HOOK = "turmalina cobalto zafiro";
function dbDelHook() {
  return crearDb("hook", {
    total: 30,
    filas: [
      fila(4, "Cobalto con turmalina", "mezcla de laboratorio uno", "2026-01-01"),
      fila(5, "Informe de bodega", "turmalina y zafiro guardados", "2026-02-01"),
      fila(6, "Lista de cajas", "cobalto junto al zafiro", "2026-03-01"),
      fila(7, "Ficha de turmalina negra", "solo una piedra", "2026-04-01"),
    ],
  });
}

test("hook con AUTO_RECALL_LEGACY=1 inyecta los ids en el orden viejo", () => {
  const home = casaFalsa(dbDelHook());
  const r = correrHook(home, PROMPT_HOOK, { AUTO_RECALL_LEGACY: "1" });
  assert.equal(r.status, 0);
  assert.deepEqual(r.ids, ["6", "5", "4"]);
});

test("hook sin AUTO_RECALL_LEGACY inyecta los ids en el orden de fuse + scoreTerms, distinto del viejo", () => {
  const home = casaFalsa(dbDelHook());
  const nuevo = correrHook(home, PROMPT_HOOK);
  assert.equal(nuevo.status, 0);
  assert.deepEqual(nuevo.ids, ["4", "6", "5", "7"]);
  const viejo = correrHook(home, PROMPT_HOOK, { AUTO_RECALL_LEGACY: "1" });
  assert.notDeepEqual(nuevo.ids, viejo.ids);
});

test("hook: casa falsa sin .engram/engram.db y ENGRAM_BIN=node -> codigo 0 y stdout JSON valido", () => {
  const home = casaFalsa(null);
  assert.equal(fs.existsSync(path.join(home, ".engram", "engram.db")), false);
  const r = correrHook(home, PROMPT_HOOK);
  assert.equal(r.status, 0);
  assert.deepEqual(r.ids, []);
});

test("hook: base unicode61 y base sin sqlite_sequence no lo rompen (codigo 0, JSON valido)", () => {
  const viejo = crearDb("hook-unicode", {
    tokenizer: "unicode61",
    total: 30,
    filas: [
      fila(4, "Cobalto con turmalina", "mezcla de laboratorio uno", "2026-01-01"),
      fila(6, "Lista de cajas", "cobalto junto al zafiro", "2026-03-01"),
    ],
  });
  const sinSeq = crearDb("hook-sinseq", {
    autoinc: false,
    filas: [
      fila(4, "Cobalto con turmalina", "mezcla de laboratorio uno", "2026-01-01"),
      fila(6, "Lista de cajas", "cobalto junto al zafiro", "2026-03-01"),
    ],
  });
  for (const f of [viejo, sinSeq]) {
    const r = correrHook(casaFalsa(f), PROMPT_HOOK);
    assert.equal(r.status, 0);
  }
});

// ---------------------------------------------------------------- git: alcance del cambio
function git(...args) {
  const r = spawnSync("git", ["-c", "core.quotepath=off", "-C", ROOT, ...args], {
    encoding: "utf8",
    maxBuffer: 1 << 26,
  });
  assert.equal(r.status, 0, `git ${args.join(" ")} fallo: ${r.stderr}`);
  return r.stdout;
}

// Se mide contra 668d688, el commit de main donde nace el plan: contra `main` el diff se vacia en cuanto el
// plan llega a main (fast-forward) y estos dos tests se ponen rojos solos. Si un plan posterior cambia
// hooks/auto-recall.js o hooks/auto-recall.test.js, ese plan actualiza o borra estos dos tests.
const BASE = "668d688";

test("git diff --numstat 668d688 -- hooks/auto-recall.js: hay cambios y borra menos de 30 lineas", () => {
  const out = git("diff", "--numstat", BASE, "--", "hooks/auto-recall.js").trim();
  assert.notEqual(out, "", "el hook no cambio respecto de 668d688 (F3 no esta aplicada)");
  const [agregadas, borradas] = out.split(/\s+/).map(Number);
  assert.ok(agregadas > 0, `agregadas: ${agregadas}`);
  assert.ok(borradas < 30, `borradas: ${borradas} (>= 30: se reescribio algo fuera de alcance)`);
});

test("git ls-files --eol: hooks/auto-recall.js y hooks/auto-recall.test.js siguen en CRLF", () => {
  for (const f of ["hooks/auto-recall.js", "hooks/auto-recall.test.js"]) {
    const out = git("ls-files", "--eol", f);
    assert.ok(out.includes("w/crlf"), `${f}: ${out.trim()}`);
  }
});

// ---------------------------------------------------------------- CASE 6 (decision 11)
// Las 4 lineas de hooks/auto-recall.test.js:78-81 en 668d688.
const CASE6_VIEJO = [
  'console.log("\\n=== CASE 6: a specific EA prompt reaches the EA cluster ===");',
  'const c6 = run("EA sync contenedor transporte archivo", "t-1342");',
  'check("surfaces an EA cluster id", idsOf(c6.ctx).some(id => EA_CLUSTER.includes(id)),',
  "  `got ids ${idsOf(c6.ctx).join(\",\")} — none in the EA cluster`);",
];

test("hooks/auto-recall.test.js: CASE 6 nuevo, sin el viejo", () => {
  const txt = fs.readFileSync(HOOK_TEST, "utf8");
  assert.ok(txt.includes("returns context for a specific EA prompt"), "falta el check nuevo del CASE 6");
  assert.ok(txt.includes("test-ea-transporte-archivo"), "falta la referencia al caso del eval");
  assert.ok(!txt.includes("surfaces an EA cluster id"), "sigue el check viejo del CASE 6");
});

test("git diff 668d688 -- hooks/auto-recall.test.js: las lineas borradas son solo las 4 del CASE 6 viejo", () => {
  const out = git("diff", "--no-color", BASE, "--", "hooks/auto-recall.test.js");
  const borradas = out
    .replace(/\r/g, "")
    .split("\n")
    .filter((l) => l.startsWith("-") && !l.startsWith("---"))
    .map((l) => l.slice(1));
  assert.deepEqual(borradas, CASE6_VIEJO);
});
