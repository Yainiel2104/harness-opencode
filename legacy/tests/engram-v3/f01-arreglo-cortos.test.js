#!/usr/bin/env node
// Fix tests for phase 1 (I1 + M1): the short-only queries of one `localSearch` call share a
// single scan of `observations` (they used to scan it once per query), and a row whose
// `title` is NULL is still found by short terms. Every database lives in os.tmpdir(); the
// real ~/.engram is never opened.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");

const HOOK = path.join(__dirname, "..", "..", "hooks", "auto-recall.js");
const hook = require(HOOK);

const emit = process.emitWarning;
process.emitWarning = () => {};
const { DatabaseSync, StatementSync } = require("node:sqlite");
process.emitWarning = emit;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f01-arreglo-cortos-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

let seq = 0;
const UNICODE61 = "unicode61";
const TRIGRAM = "trigram remove_diacritics 1";
const SEARCH_LIMIT = 5;

// Same fixture as tests/engram-v3/f01-auto-recall-trigram.test.js (copied, not imported):
// the real FTS shape, six columns, external content.
function makeDb(tokenizer, rows = []) {
  const file = path.join(TMP, `db-${++seq}.sqlite`);
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE observations (
    id INTEGER PRIMARY KEY, type TEXT, title TEXT, content TEXT, tool_name TEXT, project TEXT,
    topic_key TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT);
    CREATE VIRTUAL TABLE observations_fts USING fts5(title, content, tool_name, type, project, topic_key,
      content='observations', content_rowid='id', tokenize='${tokenizer}');`);
  const ins = db.prepare(`INSERT INTO observations
    (id, type, title, content, tool_name, project, topic_key, created_at, updated_at, deleted_at)
    VALUES (?, 'note', ?, ?, '', ?, ?, '2026-11-20 10:00:00', ?, ?)`);
  const fts = db.prepare(`INSERT INTO observations_fts (rowid, title, content, tool_name, type, project, topic_key)
    VALUES (?, ?, ?, '', 'note', ?, ?)`);
  for (const r of rows) {
    const key = r.topic_key || "";
    const proj = r.project === undefined ? "proj" : r.project;
    ins.run(r.id, r.title, r.content, proj, key, `2026-11-20 10:00:${String(r.id % 60).padStart(2, "0")}`,
      r.deleted ? "2026-11-21 00:00:00" : null);
    fts.run(r.id, r.title, r.content, proj === null ? "" : proj, key);
  }
  db.close();
  return file;
}

const ids = result => result.map(rows => rows.map(r => r.id));

// Cuenta las sentencias que recorren `observations` sin `MATCH`: hoy una por query de
// solo cortos, con el arreglo una por llamada.
function contarRecorridos(fn) {
  const all = StatementSync.prototype.all, iterate = StatementSync.prototype.iterate;
  let n = 0;
  const cuenta = sql => /observations/i.test(String(sql || "")) && !/MATCH/i.test(String(sql || ""));
  StatementSync.prototype.all = function (...args) {
    if (cuenta(this.sourceSQL)) n++;
    return all.apply(this, args);
  };
  StatementSync.prototype.iterate = function (...args) {
    if (cuenta(this.sourceSQL)) n++;
    return iterate.apply(this, args);
  };
  try { fn(); return n; }
  finally { StatementSync.prototype.all = all; StatementSync.prototype.iterate = iterate; }
}

test("I1: las tres queries de solo cortos comparten un solo recorrido de observations", () => {
  const rows = [
    { id: 1, title: "bd pg", content: "relleno comun 1" },
    { id: 2, title: "ws io", content: "relleno comun 2" },
    { id: 3, title: "f1 v2", content: "relleno comun 3" },
  ];
  for (let i = 4; i <= 200; i++) rows.push({ id: i, title: `nota ${i}`, content: `relleno comun ${i}` });
  const file = makeDb(TRIGRAM, rows);
  let result = null;
  const n = contarRecorridos(() => { result = hook.localSearch(["bd pg", "ws io", "f1 v2"], file); });
  assert.deepEqual(ids(result), [["1"], ["2"], ["3"]]);
  assert.ok(n <= 1, `recorridos completos de observations: ${n} (esperado a lo sumo 1)`);
});

test("M1: una fila con title NULL aparece por terminos cortos", () => {
  const file = makeDb(TRIGRAM, [
    { id: 1, title: null, content: "migrar bd pg" },
    { id: 2, title: "otra cosa", content: "sin los pares" },
  ]);
  assert.deepEqual(ids(hook.localSearch(["bd pg"], file)), [["1"]]);
});

test("cada query de solo cortos trae solo sus filas", () => {
  const file = makeDb(TRIGRAM, [
    { id: 1, title: "bd pg", content: "postgres" },
    { id: 2, title: "ws io", content: "sockets" },
    { id: 3, title: "bd pg ws io", content: "las cuatro palabras" },
  ]);
  assert.deepEqual(ids(hook.localSearch(["bd pg", "ws io"], file)), [["3", "1"], ["3", "2"]]);
});

test("orden y limite: SEARCH_LIMIT filas, las de updated_at mas nuevo, en orden DESC", () => {
  const rows = [];
  for (let i = 1; i <= 9; i++) rows.push({ id: i, title: "bd", content: `fila ${i}` });
  rows.push({ id: 10, title: "sin el par", content: "otra" });
  const file = makeDb(TRIGRAM, rows);
  const [got] = hook.localSearch(["bd"], file);
  assert.equal(got.length, SEARCH_LIMIT);
  assert.deepEqual(got.map(r => r.id), ["9", "8", "7", "6", "5"]);
});

test("una fila con deleted_at no nulo nunca aparece", () => {
  const file = makeDb(TRIGRAM, [
    { id: 1, title: "bd pg", content: "viva" },
    { id: 2, title: "bd pg", content: "borrada", deleted: true },
  ]);
  assert.deepEqual(ids(hook.localSearch(["bd pg"], file)), [["1"]]);
});

test("mayusculas y no ASCII: BD encuentra bd y ñu encuentra Ñu", () => {
  const file = makeDb(TRIGRAM, [
    { id: 1, title: "bd local", content: "x" },
    { id: 2, title: "Ñu de prueba", content: "y" },
  ]);
  assert.deepEqual(ids(hook.localSearch(["BD"], file)), [["1"]]);
  assert.deepEqual(ids(hook.localSearch(["ñu"], file)), [["2"]]);
});

test("palabra completa: ea no matchea dentro de idea", () => {
  const file = makeDb(TRIGRAM, [
    { id: 1, title: "una idea bonita", content: "sin el par" },
    { id: 2, title: "el EA de sync", content: "KainetSync" },
  ]);
  assert.deepEqual(ids(hook.localSearch(["ea"], file)), [["2"]]);
});

test("query mixta: el MATCH va con el largo y el corto filtra como palabra completa", () => {
  const file = makeDb(TRIGRAM, [
    { id: 1, title: "EA de sync", content: "el EA KainetSync v2" },
    { id: 2, title: "idea de sync", content: "una idea sobre sync" },
    { id: 3, title: "solo idea", content: "sin el par de nadie" },
  ]);
  assert.deepEqual(ids(hook.localSearch(["ea sync"], file)), [["1"]]);
});

test("con trigram y solo cortos devuelve un arreglo; una query sin terminos da []", () => {
  const file = makeDb(TRIGRAM, [{ id: 1, title: "bd pg", content: "x" }]);
  const soloCortos = hook.localSearch(["bd"], file);
  assert.notEqual(soloCortos, null);
  assert.ok(Array.isArray(soloCortos) && Array.isArray(soloCortos[0]));
  assert.deepEqual(hook.localSearch(['""'], file), [[]]);
  assert.deepEqual(hook.localSearch([], file), []);
});

// Copia literal de localSearch de hoy para la rama unicode61 (abre la base a mano).
function legacyLocalSearch(queries, file) {
  let db = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const cols = "o.id, o.type, o.title, o.content, o.project, o.created_at";
    const byKey = db.prepare(`SELECT ${cols} FROM observations o
      WHERE o.topic_key = ? AND o.deleted_at IS NULL ORDER BY o.updated_at DESC LIMIT 5`);
    const byText = db.prepare(`SELECT ${cols} FROM observations_fts fts JOIN observations o ON o.id = fts.rowid
      WHERE observations_fts MATCH ? AND o.deleted_at IS NULL ORDER BY fts.rank LIMIT 5`);
    return queries.map(q => {
      const fts = q.split(/\s+/).map(w => `"${w.replace(/"/g, "")}"`).join(" ");
      const found = [...(q.includes("/") ? byKey.all(q) : []), ...byText.all(fts)];
      const unique = [...new Map(found.map(o => [o.id, o])).values()];
      return unique.slice(0, 5).map(o => ({
        id: String(o.id),
        type: o.type || "",
        title: o.title || "",
        body: String(o.content || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean),
        date: String(o.created_at || "").slice(0, 10),
        project: o.project || "",
      }));
    });
  } catch { return null; }
  finally { try { db && db.close(); } catch {} }
}

test("con base unicode61 todo sigue identico a la funcion de hoy", () => {
  const file = makeDb(UNICODE61, [
    { id: 1, title: "EA de sync", content: "el EA KainetSync v2" },
    { id: 2, title: "idea de sync", content: "una idea sobre sync" },
    { id: 3, title: "pg tuning", content: "postgres pg" },
    { id: 4, title: "EA sync", content: "EA sync borrada", deleted: true },
  ]);
  for (const queries of [["ea sync"], ["pg"], ["cancion"], ["ea sync", "pg"], ['""'], []]) {
    assert.deepEqual(hook.localSearch(queries, file), legacyLocalSearch(queries, file),
      JSON.stringify(queries));
  }
});

test("con base unicode61 el orden por rank, proyecto nulo, lineas en blanco y topic_key igualan a la funcion de hoy", () => {
  const file = makeDb(UNICODE61, [
    { id: 1, title: "pg pg pg", content: "pg pg" },
    { id: 2, title: "una pg", content: "x" },
    { id: 3, title: "sin proyecto pg", content: "", project: null },
    { id: 4, title: "lineas pg", content: "uno\n\ndos" },
    { id: 5, title: "otro", content: "nada", topic_key: "pg" },
  ]);
  assert.equal(ids(legacyLocalSearch(["pg"], file))[0][0], "1");
  for (const queries of [["pg"], ["pg", "lineas"]]) {
    assert.deepEqual(hook.localSearch(queries, file), legacyLocalSearch(queries, file),
      JSON.stringify(queries));
  }
});

test("docFreq con trigram cuenta un termino de 3 letras y poda el que no aparece", () => {
  const file = makeDb(TRIGRAM, [{ id: 1, title: "tun", content: "afinado" }]);
  const df = hook.docFreq(["tun", "zzz"], file);
  assert.equal(df.get("tun"), 1);
  assert.equal(df.get("zzz"), 0);
});

test("query trigram con dos terminos largos los junta con espacio", () => {
  const file = makeDb(TRIGRAM, [
    { id: 1, title: "EA de sync", content: "el EA KainetSync v2" },
    { id: 2, title: "idea de sync", content: "una idea sobre sync" },
    { id: 3, title: "solo idea", content: "sin el par de nadie" },
  ]);
  assert.deepEqual(ids(hook.localSearch(["kainetsync sync"], file)), [["1"]]);
});

test("query mixta: el corto cuenta en el titulo solo y en el contenido solo", () => {
  const enTitulo = makeDb(TRIGRAM, [{ id: 1, title: "EA nuevo", content: "kainetsync" }]);
  assert.deepEqual(ids(hook.localSearch(["ea kainetsync"], enTitulo)), [["1"]]);
  const enContenido = makeDb(TRIGRAM, [{ id: 1, title: "kainetsync", content: "el EA va" }]);
  assert.deepEqual(ids(hook.localSearch(["ea kainetsync"], enContenido)), [["1"]]);
  const alFinalDelTitulo = makeDb(TRIGRAM, [{ id: 1, title: "nuevo EA", content: "kainetsync" }]);
  assert.deepEqual(ids(hook.localSearch(["ea kainetsync"], alFinalDelTitulo)), [["1"]]);
});

test("fila sin titulo conserva title vacio para que render caiga al cuerpo", () => {
  const file = makeDb(TRIGRAM, [{ id: 1, title: "", content: "kainetsync va" }]);
  assert.equal(hook.localSearch(["kainetsync"], file)[0][0].title, "");
});

test("query con barra junta topic_key y texto sin pasar de 5 filas", () => {
  const rows = [];
  for (let i = 1; i <= 5; i++) rows.push({ id: i, title: "clave", content: "uno", topic_key: "x/y" });
  for (let i = 6; i <= 10; i++) rows.push({ id: i, title: "texto", content: "x y" });
  const file = makeDb(UNICODE61, rows);
  assert.equal(hook.localSearch(["x/y"], file)[0].length, 5);
  assert.deepEqual(ids(hook.localSearch(["x/y"], file))[0].slice().sort(), ["1", "2", "3", "4", "5"]);
});

test("dos queries de solo cortos: llenar una no corta el recorrido de la otra", () => {
  const rows = [{ id: 1, title: "pg viejo", content: "x" }];
  for (let i = 2; i <= 6; i++) rows.push({ id: i, title: `bd ${i}`, content: "x" });
  const file = makeDb(TRIGRAM, rows);
  assert.deepEqual(ids(hook.localSearch(["bd", "pg"], file)), [["6", "5", "4", "3", "2"], ["1"]]);
});

test("el recorrido de solo cortos para apenas junta SEARCH_LIMIT filas", () => {
  const rows = [];
  for (let i = 1; i <= 20; i++) rows.push({ id: i, title: `bd ${i}`, content: "x" });
  const file = makeDb(TRIGRAM, rows);
  const iterate = StatementSync.prototype.iterate;
  let leidas = 0;
  StatementSync.prototype.iterate = function (...args) {
    const it = iterate.apply(this, args), next = it.next.bind(it);
    it.next = (...b) => { const r = next(...b); if (!r.done) leidas++; return r; };
    return it;
  };
  let result = null;
  try { result = hook.localSearch(["bd"], file); }
  finally { StatementSync.prototype.iterate = iterate; }
  assert.deepEqual(ids(result), [["20", "19", "18", "17", "16"]]);
  assert.equal(leidas, SEARCH_LIMIT);
});
