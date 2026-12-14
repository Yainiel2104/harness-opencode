#!/usr/bin/env node
// Tests de F3 (plan-recall-ranking): termIndex, scoreTerms y fuse del hook, y el interruptor
// AUTO_RECALL_LEGACY. Todas las bases de prueba viven en os.tmpdir(): nunca se lee la real.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const HOOK = path.join(__dirname, "auto-recall.js");

const emitir = process.emitWarning;
process.emitWarning = () => {};
let DatabaseSync;
try { ({ DatabaseSync } = require("node:sqlite")); } finally { process.emitWarning = emitir; }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "auto-recall-ranking-"));
let seq = 0;

// Esquema real de Engram: 6 columnas en el FTS y `observations` con todo lo que leen
// localSearch y scoreTerms. `total` agrega una fila borrada con ese id, asi
// sqlite_sequence.seq (el mayor id, no el conteo de vivas) queda en ese valor.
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

const fila = (id, title, content, date = "2026-01-01") => ({ id, title, content, date });
const tok = (...terms) => terms.map((term) => ({ term, score: 1 }));
const ids = (rows) => rows.map((r) => r.id);
const sorted = (xs) => [...xs].sort((a, b) => a - b);
const casi = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.001, `${msg}: ${a} vs ${b}`);

// ---------------------------------------------------------------- fuse: tabla de ejemplos
const fr = (id, title, date = "2026-01-01") => ({ id, type: "t", title, body: ["b"], date, project: "p" });
const { fuse } = require(HOOK);

test("fuse: query con la fila en su titulo + scoreTerms -> B 0.886, A 0.8, C 0.429", () => {
  const out = fuse(["alpha beta"], [[fr("1", "alpha beta"), fr("2", "x")]], [fr("2", "x"), fr("3", "otro")]);
  assert.deepEqual(ids(out), ["2", "1", "3"]);
  casi(out[0].score, 0.886, "B");
  casi(out[1].score, 0.8, "A");
  casi(out[2].score, 0.429, "C");
  assert.equal(out[0].n, 2);
  assert.equal(out[1].n, 1);
});

test("fuse: sin lista de scoreTerms conserva el orden viejo (n, best, fecha)", () => {
  const conVacia = fuse(["alpha beta"], [[fr("1", "alpha beta"), fr("2", "x")]], []);
  assert.deepEqual(ids(conVacia), ["1", "2"]);
  const conUndefined = fuse(["alpha beta"], [[fr("1", "alpha beta"), fr("2", "x")]], undefined);
  assert.deepEqual(ids(conUndefined), ["1", "2"]);
});

test("fuse: una fila en dos queries gana por n", () => {
  const out = fuse(["q1", "q2"], [[fr("1", "uno"), fr("2", "dos")], [fr("2", "dos")]], []);
  assert.deepEqual(ids(out), ["2", "1"]);
  assert.deepEqual(out.map((r) => r.n), [2, 1]);
});

test("fuse: sin queries, solo scoreTerms -> C 0.6, D 0.429", () => {
  const out = fuse([], [], [fr("3", "ce"), fr("4", "de")]);
  assert.deepEqual(ids(out), ["3", "4"]);
  casi(out[0].score, 0.6, "C");
  casi(out[1].score, 0.429, "D");
});

test("fuse: una query sin filas y sin scoreTerms -> []", () => {
  assert.deepEqual(fuse(["a"], [[]], []), []);
});

test("fuse: mismo puntaje, mismo n y mismo best -> la fecha mas nueva primero", () => {
  const vieja = fr("1", "uno", "2026-01-01");
  const nueva = fr("2", "dos", "2026-03-01");
  assert.deepEqual(ids(fuse(["q1", "q2"], [[vieja], [nueva]], [])), ["2", "1"]);
  const z = fr("9", "zeta", "2025-01-01");
  assert.deepEqual(ids(fuse(["q1", "q2"], [[vieja], [nueva]], [z])), ["9", "2", "1"]);
});

// ---------------------------------------------------------------- termIndex
const { termIndex, scoreTerms } = require(HOOK);

test("termIndex: forma { df: Map, ids: Map, total >= 1, trigram }", () => {
  const f = crearDb("forma", {
    total: 20,
    filas: [
      fila(1, "Forma uno", "el sync de la forma uno"),
      fila(2, "Forma dos", "otro sync para la forma dos"),
    ],
  });
  const ix = termIndex(["sync", "ea"], f);
  assert.deepEqual(Object.keys(ix).sort(), ["df", "ids", "total", "trigram"]);
  assert.ok(ix.df instanceof Map);
  assert.ok(ix.ids instanceof Map);
  assert.equal(ix.df.size, 2);
  assert.equal(typeof ix.total, "number");
  assert.ok(ix.total >= 1);
  assert.equal(typeof ix.trigram, "boolean");
});

test("termIndex: una sigla de 2 letras queda en null y sin ids", () => {
  const f = crearDb("corta", {
    total: 20,
    filas: [
      fila(1, "Reporte nocturno", "el sync corre de noche con las cuentas"),
      fila(2, "Otro tema", "sync de ordenes del EA en la mesa"),
      fila(3, "Nada que ver", "texto de relleno sin la palabra clave"),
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

test("termIndex: quita las comillas dobles del termino", () => {
  const f = crearDb("comillas", {
    total: 20,
    filas: [
      fila(1, "Aviso dos", "el sync de la tarde"),
      fila(2, "Otro aviso", "pendiente del sync matutino"),
      fila(3, "Tercero distinto", "nada relacionado"),
    ],
  });
  const plano = termIndex(["sync"], f);
  const comillas = termIndex(['"sync"'], f);
  assert.equal(comillas.df.get('"sync"'), 2);
  assert.equal(comillas.df.get('"sync"'), plano.df.get("sync"));
  assert.deepEqual(sorted(comillas.ids.get('"sync"')), sorted(plano.ids.get("sync")));
});

test("termIndex: un termino con signos (c++) no lanza y da df numerico", () => {
  const f = crearDb("signos", {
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

test("termIndex: base unicode61 -> trigram false, ids vacio y df numerico", () => {
  const f = crearDb("unicode", {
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

test("termIndex: un archivo que no existe da null y no lo crea", () => {
  const f = path.join(TMP, "no-existe.db");
  assert.equal(termIndex(["x"], f), null);
  assert.equal(fs.existsSync(f), false);
});

test("termIndex: sin terminos devuelve mapas vacios y total de sqlite_sequence", () => {
  const f = crearDb("vacio", {
    total: 20,
    filas: [fila(1, "Vacio seis uno", "cuerpo seis uno"), fila(2, "Vacio seis dos", "cuerpo seis dos")],
  });
  const ix = termIndex([], f);
  assert.equal(ix.df.size, 0);
  assert.equal(ix.ids.size, 0);
  assert.equal(ix.total, 20);
  assert.equal(ix.trigram, true);
});

test("termIndex: base sin sqlite_sequence -> total 1 y no lanza", () => {
  const f = crearDb("sinseq", {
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

// ---------------------------------------------------------------- scoreTerms
test("scoreTerms: sin indice o con indice sin trigram no opina", () => {
  assert.deepEqual(scoreTerms(tok("sync", "orden"), null), []);
  const f = crearDb("unicode-score", {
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

// total = sqlite_sequence.seq = 40 -> umbral 10 filas. `zorzal` (df 1) y `mediano` (df 8)
// votan; `comunes` (df 12) no. Con el conteo de filas vivas (21) el umbral seria 5 y
// `mediano` tampoco votaria.
test("scoreTerms: un termino en mas del 25% de total no vota y sus filas no suben", () => {
  const filas = [fila(1, "Gaviota del puerto", "zorzal visto temprano")];
  for (let n = 2; n <= 13; n++) filas.push(fila(n, `Boletin comun ${n}`, `tema comunes numero ${n}`));
  for (let n = 14; n <= 21; n++) filas.push(fila(n, `Lote ${n} del deposito`, `asunto mediano numero ${n}`));
  const f = crearDb("umbral", { total: 40, filas });
  const terms = ["zorzal", "comunes", "mediano"];
  const ix = termIndex(terms, f);
  assert.equal(ix.df.get("comunes"), 12);
  assert.equal(ix.df.get("mediano"), 8);
  assert.equal(ix.df.get("zorzal"), 1);
  assert.deepEqual(ids(scoreTerms(tok(...terms), ix, f)), ["1", "21", "20", "19", "18", "17", "16", "15", "14"]);
});

test("scoreTerms: solo siglas cortas, ningun termino que vote -> []", () => {
  const f = crearDb("siglas", {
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

// La ganadora (palabra completa `EA`) lleva el id MENOR: sin SHORT_WEIGHT el desempate
// por id mayor la bajaria y el test seguiria pasando por el motivo equivocado.
test("scoreTerms: una sigla como palabra completa sube sobre la que la tiene como subcadena", () => {
  const f = crearDb("sigla-sube", {
    total: 20,
    filas: [
      fila(1, "Aviso del lunes", "tucan marcado, el EA quedo en pausa"),
      fila(2, "Aviso del martes", "tucan con una idea nueva"),
      fila(3, "Aviso del miercoles", "solo ea sin ninguna otra marca"),
    ],
  });
  const ix = termIndex(["tucan", "ea"], f);
  const out = scoreTerms(tok("tucan", "ea"), ix, f);
  // la 3 solo tiene la sigla: no genera candidata
  assert.deepEqual(ids(out), ["1", "2"]);
  assert.ok(Number(out[0].id) < Number(out[1].id), "la ganadora tiene que llevar el id menor");
});

test("scoreTerms: un termino en el titulo de una fila y en el cuerpo de otra -> la del titulo primero", () => {
  const f = crearDb("titulo", {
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

test("scoreTerms: el titulo se compara sin tildes ni mayusculas", () => {
  const f = crearDb("tildes", {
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

// ---------------------------------------------------------------- scoreTerms: idf, corte y siglas
// Indice armado a mano: fija `df` y `total` exactos y sus `ids` apuntan a filas que existen en
// la base (scoreTerms las busca ahi). Mismo formato que devuelve termIndex.
const indiceFijo = ({ df: dfs, ids: porTermino, total }) => ({
  df: new Map(Object.entries(dfs)),
  ids: new Map(Object.entries(porTermino)),
  total,
  trigram: true,
});

const dbDelIdf = () => crearDb("idf", {
  filas: [
    fila(1, "Cuaderno del puerto", "sin terminos del prompt"),
    fila(2, "Cuaderno del muelle", "tampoco los tiene"),
  ],
});

// idf solo se observa en el orden: `raro` (df 1) trae la fila 1 y los comunes c1 y c2 (df 7
// cada uno) suman los dos en la fila 2. Ningun termino esta en un titulo.
test("scoreTerms: idf total 37 -> dos comunes (df 7) rinden mas que uno raro (df 1)", () => {
  // raro 3.2321 vs comunes 3.2454. Con el mutante `- 0.5` quedan 3.2055 vs 3.1920 y la
  // fila 1 pasaria arriba.
  const f = dbDelIdf();
  const ix = indiceFijo({ total: 37, df: { raro: 1, c1: 7, c2: 7 }, ids: { raro: [1], c1: [2], c2: [2] } });
  assert.deepEqual(ids(scoreTerms(tok("raro", "c1", "c2"), ix, f)), ["2", "1"]);
});

test("scoreTerms: idf total 30 -> el raro (df 1) rinde mas que los comunes", () => {
  // raro 3.0285 vs comunes 2.8383. Con el mutante `total + n` quedan 3.0910 vs 3.5835 y
  // la fila 2 pasaria arriba.
  const f = dbDelIdf();
  const ix = indiceFijo({ total: 30, df: { raro: 1, c1: 7, c2: 7 }, ids: { raro: [1], c1: [2], c2: [2] } });
  assert.deepEqual(ids(scoreTerms(tok("raro", "c1", "c2"), ix, f)), ["1", "2"]);
});

test("scoreTerms: solo votan los 8 primeros terminos, el noveno no alcanza", () => {
  // total 40: los ocho primeros tienen df = total, no votan. `raro` (df 1) votaria, pero va
  // en la novena posicion: con el corte de 8 la funcion no opina (mutante que lo quita: la
  // fila 1 sale sola).
  const f = crearDb("corte-ocho", { filas: [fila(1, "Remache del puerto", "sin terminos del prompt")] });
  const relleno = ["alfa", "bravo", "charlie", "delta", "eco", "foxtrot", "golf", "hotel"];
  const df = { raro: 1 };
  for (const t of relleno) df[t] = 40;
  const ix = indiceFijo({ total: 40, df, ids: { raro: [1] } });
  assert.deepEqual(scoreTerms(tok(...relleno, "raro"), ix, f), []);
});

// En los tres casos de sigla la fila que recibiria el +2 falso lleva el id MENOR: lo esperado
// es el desempate por id (mayor primero, ["2","1"]) y el mutante lo invierte.
test("scoreTerms: un termino de 3 letras con df numerico no suma la bonificacion de sigla", () => {
  // `sol` esta como palabra completa en la fila 1 y como subcadena (`absoluto`) en la 2: si
  // entrara a `short` (mutante `t => true`) la 1 sube con el +2 y la salida seria ["1","2"].
  const f = crearDb("sigla-tres-sol", {
    filas: [
      fila(1, "Aviso del lunes", "el sol de la tarde"),
      fila(2, "Aviso del martes", "un absoluto sin matices"),
    ],
  });
  const ix = indiceFijo({ total: 40, df: { sol: 2 }, ids: { sol: [1, 2] } });
  assert.deepEqual(ids(scoreTerms(tok("sol"), ix, f)), ["2", "1"]);
});

test("scoreTerms: un termino de 3 letras con df null no es sigla", () => {
  // df null con 3 letras es alcanzable: termIndex lo pone en el catch del MATCH. Ahi no es
  // una sigla. Con los mutantes `||` y `<= 3` entra a `short`, la fila 1 (id menor) recibe
  // el +2 y el orden pasa a ["1","2"].
  const f = crearDb("sigla-tres-null", {
    filas: [
      fila(1, "Equipo del sur", "el cpu quedo al limite"),
      fila(2, "Equipo del norte", "otro informe sin novedad"),
    ],
  });
  const ix = indiceFijo({ total: 40, df: { cpu: null, motor: 2 }, ids: { motor: [1, 2] } });
  assert.deepEqual(ids(scoreTerms(tok("cpu", "motor"), ix, f)), ["2", "1"]);
});

test("scoreTerms: un termino de 2 letras con df numerico alto no es sigla", () => {
  // Estado que termIndex nunca produce (con trigram todo termino de menos de 3 letras da df
  // null), pero que el filtro tiene que rechazar igual: `ea` esta en toda la base, no vota,
  // y con el mutante `true &&` entra a `short` y sube la fila 1.
  const f = crearDb("sigla-dos-df", {
    filas: [
      fila(1, "Pizarra del turno", "el ea del tablero"),
      fila(2, "Pizarra del cierre", "otra cosa sin siglas"),
    ],
  });
  const ix = indiceFijo({ total: 40, df: { ea: 40, motor: 2 }, ids: { motor: [1, 2] } });
  assert.deepEqual(ids(scoreTerms(tok("ea", "motor"), ix, f)), ["2", "1"]);
});

test("scoreTerms: un termino con df exactamente 25% de total vota", () => {
  // El corte es `<=`: con `<` (mutante) `justa` deja de votar y la funcion no opina.
  const f = crearDb("borde-cuarto", { filas: [fila(1, "Faro del este", "sin terminos del prompt")] });
  const ix = indiceFijo({ total: 40, df: { justa: 10 }, ids: { justa: [1] } });
  assert.deepEqual(ids(scoreTerms(tok("justa"), ix, f)), ["1"]);
});

// ---------------------------------------------------------------- el hook: AUTO_RECALL_LEGACY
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
    ENGRAM_BIN: process.execPath,          // nunca el engram real
  }, extraEnv || {});
  delete env.AUTO_RECALL_LEGACY;
  if (extraEnv && "AUTO_RECALL_LEGACY" in extraEnv) env.AUTO_RECALL_LEGACY = extraEnv.AUTO_RECALL_LEGACY;
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({
      session_id: `ranking-${++seq}`,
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
  return { status: r.status, ids: [...ctx.matchAll(/^- #(\d+)/gm)].map((m) => m[1]) };
}

// Prompt de 3 terminos -> 3 queries de pares, cada una con UNA sola fila (ninguna fila
// lleva los tres):
//   turmalina cobalto -> 4     turmalina zafiro -> 5     cobalto zafiro -> 6
// Orden viejo: n=1 y best=0 en las tres -> manda la fecha: 6, 5, 4. La 7 (solo
// `turmalina`) no la trae ninguna query. Orden nuevo: scoreTerms da 4 (los dos terminos
// en el titulo), 7, 6, 5; fuse deja 4, 6, 5, 7.
const PROMPT_HOOK = "turmalina cobalto zafiro";
const dbDelHook = () => crearDb("hook", {
  total: 30,
  filas: [
    fila(4, "Cobalto con turmalina", "mezcla de laboratorio uno", "2026-01-01"),
    fila(5, "Informe de bodega", "turmalina y zafiro guardados", "2026-02-01"),
    fila(6, "Lista de cajas", "cobalto junto al zafiro", "2026-03-01"),
    fila(7, "Ficha de turmalina negra", "solo una piedra", "2026-04-01"),
  ],
});

test("hook: AUTO_RECALL_LEGACY=1 inyecta los ids en el orden viejo", () => {
  const home = casaFalsa(dbDelHook());
  const r = correrHook(home, PROMPT_HOOK, { AUTO_RECALL_LEGACY: "1" });
  assert.equal(r.status, 0);
  assert.deepEqual(r.ids, ["6", "5", "4"]);
});

test("hook: sin AUTO_RECALL_LEGACY inyecta el orden de fuse + scoreTerms, distinto del viejo", () => {
  const home = casaFalsa(dbDelHook());
  const nuevo = correrHook(home, PROMPT_HOOK);
  assert.equal(nuevo.status, 0);
  assert.deepEqual(nuevo.ids, ["4", "6", "5", "7"]);
  const viejo = correrHook(home, PROMPT_HOOK, { AUTO_RECALL_LEGACY: "1" });
  assert.notDeepEqual(nuevo.ids, viejo.ids);
});

test("hook: sin base, con ENGRAM_BIN=node -> codigo 0 y stdout JSON valido", () => {
  const home = casaFalsa(null);
  assert.equal(fs.existsSync(path.join(home, ".engram", "engram.db")), false);
  const r = correrHook(home, PROMPT_HOOK);
  assert.equal(r.status, 0);
  assert.deepEqual(r.ids, []);
});

test("hook: base unicode61 y base sin sqlite_sequence no lo rompen", () => {
  const vieja = crearDb("hook-unicode", {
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
  for (const f of [vieja, sinSeq]) {
    assert.equal(correrHook(casaFalsa(f), PROMPT_HOOK).status, 0);
  }
});

// ---------------------------------------------------------------- scoreTerms: pool, separador y defectos
test("scoreTerms: sin base en la segunda apertura devuelve [] exacto", () => {
  // `raro` (df 1) vota, asi que la funcion llega hasta openEngramDb con un archivo que no
  // existe y tiene que devolver []. Mutante `return ["Stryker was here"]`.
  const f = path.join(TMP, "no-existe-score.db");
  const ix = indiceFijo({ total: 40, df: { raro: 1 }, ids: { raro: [1] } });
  assert.deepEqual(scoreTerms(tok("raro"), ix, f), []);
  assert.equal(fs.existsSync(f), false);
});

test("scoreTerms: 310 filas empatadas -> el pool conserva los 30 ids mas altos", () => {
  // SCORE_POOL es 300 y el desempate es por id mayor. Con los ids ascendentes, como los da
  // termIndex, el comparador mutante `b[0] + a[0]` deja el orden de entrada: el pool serian
  // 1..300 y la salida 300..271 en vez de 310..281.
  const filas = [];
  for (let n = 1; n <= 310; n++) filas.push(fila(n, `Boletin ${n}`, `asunto numero ${n}`));
  const f = crearDb("pool", { filas });
  const ix = indiceFijo({ total: 2000, df: { dragona: 310 }, ids: { dragona: filas.map((x) => x.id) } });
  assert.deepEqual(ids(scoreTerms(tok("dragona"), ix, f)), Array.from({ length: 30 }, (_, i) => String(310 - i)));
});

test("scoreTerms: una sigla de 2 letras solo en el titulo de la fila con el id menor suma", () => {
  // `tucan` (df 2) vota y esta en el contenido de las dos filas, en ningun titulo. La sigla
  // `ea` solo esta en el titulo de la 1: con el mutante `o.title && ""` el titulo queda
  // vacio, la sigla no aparece y gana la 2 por id mayor.
  const f = crearDb("sigla-titulo", {
    filas: [
      fila(1, "Pizarra del turno ea", "cuentas del tucan cerradas"),
      fila(2, "Cierre del dia", "otro tucan sin siglas"),
    ],
  });
  const ix = indiceFijo({ total: 40, df: { tucan: 2, ea: null }, ids: { tucan: [1, 2] } });
  assert.deepEqual(ids(scoreTerms(tok("tucan", "ea"), ix, f)), ["1", "2"]);
});

test("scoreTerms: la sigla al final del titulo suma porque el separador la aisla", () => {
  // Titulo terminado en la sigla y contenido que empieza con letras: solo con "\n" la sigla
  // queda como palabra completa. Pegada al contenido, o pegada al texto del otro mutante,
  // no suma y gana la fila 2 por id mayor.
  const f = crearDb("sigla-borde", {
    filas: [
      fila(1, "Acta del turno ea", "cuentas del tucan cerradas"),
      fila(2, "Acta del dia", "otro tucan sin siglas"),
    ],
  });
  const ix = indiceFijo({ total: 40, df: { tucan: 2, ea: null }, ids: { tucan: [1, 2] } });
  assert.deepEqual(ids(scoreTerms(tok("tucan", "ea"), ix, f)), ["1", "2"]);
});

test("scoreTerms: una fila con title, content y created_at en NULL da los valores por defecto", () => {
  const f = crearDb("nulos", { filas: [] });
  const db = new DatabaseSync(f);
  db.prepare(`INSERT INTO observations (id, type, title, content, tool_name, project, topic_key,
    created_at, updated_at, deleted_at) VALUES (9, 'note', NULL, NULL, '', 'proj', '', NULL, NULL, NULL)`).run();
  db.close();
  const ix = indiceFijo({ total: 40, df: { sagaz: 1 }, ids: { sagaz: [9] } });
  assert.deepEqual(scoreTerms(tok("sagaz"), ix, f), [
    { id: "9", type: "note", title: "", body: [], date: "", project: "proj" },
  ]);
});

test("fuse: el tercer argumento con puntajes parte la query por espacios", () => {
  // Con split(/\s+/) las dos palabras del titulo de la fila 1 suman y le ganan a la 2. Con el
  // mutante split("Stryker was here!") la query queda como una sola palabra, ningun titulo la
  // lleva y gana la 2 por best.
  const out = fuse(["alpha beta"], [[fr("2", "x", "2026-03-01"), fr("1", "beta alpha", "2026-01-01")]],
    [fr("9", "zeta", "2025-01-01")]);
  assert.deepEqual(ids(out), ["9", "1", "2"]);
});
