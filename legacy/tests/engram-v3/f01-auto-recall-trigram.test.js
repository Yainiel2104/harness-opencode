#!/usr/bin/env node
// Acceptance tests for phase 1 (auto-recall with the trigram FTS index). Every database lives in
// os.tmpdir(); the real ~/.engram is never opened.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");

const HOOK = path.join(__dirname, "..", "..", "hooks", "auto-recall.js");
const hook = require(HOOK);

const emit = process.emitWarning;
process.emitWarning = () => {};
const { DatabaseSync } = require("node:sqlite");
process.emitWarning = emit;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f01-auto-recall-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

let seq = 0;
const UNICODE61 = "unicode61";
const TRIGRAM = "trigram remove_diacritics 1";

const BASE_ROWS = [
  { id: 1, title: "EA de sync", content: "el EA KainetSync v2" },
  { id: 2, title: "idea de sync", content: "una idea sobre sync" },
  { id: 3, title: "canción", content: "migración de la BD" },
  { id: 4, title: "EA sync", content: "EA sync borrada", deleted: true },
  { id: 5, title: "pg tuning", content: "postgres pg" },
];

// Real FTS shape: six columns, external content (see the phase context).
function makeDb(tokenizer, rows = BASE_ROWS) {
  const file = path.join(TMP, `db-${++seq}.sqlite`);
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE observations (
    id INTEGER PRIMARY KEY, type TEXT, title TEXT, content TEXT, tool_name TEXT, project TEXT,
    topic_key TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT);
    CREATE VIRTUAL TABLE observations_fts USING fts5(title, content, tool_name, type, project, topic_key,
      content='observations', content_rowid='id', tokenize='${tokenizer}');`);
  const ins = db.prepare(`INSERT INTO observations
    (id, type, title, content, tool_name, project, topic_key, created_at, updated_at, deleted_at)
    VALUES (?, 'note', ?, ?, '', 'proj', ?, '2026-11-20 10:00:00', ?, ?)`);
  const fts = db.prepare(`INSERT INTO observations_fts (rowid, title, content, tool_name, type, project, topic_key)
    VALUES (?, ?, ?, '', 'note', 'proj', ?)`);
  for (const r of rows) {
    const key = r.topic_key || "";
    ins.run(r.id, r.title, r.content, key, `2026-11-20 10:00:${String(r.id % 60).padStart(2, "0")}`,
      r.deleted ? "2026-11-21 00:00:00" : null);
    fts.run(r.id, r.title, r.content, key);
  }
  db.close();
  return file;
}

const ids = result => result.map(rows => rows.map(r => r.id));

// Verbatim copy of localSearch as it is today (unicode61 behaviour), with the db opened by hand.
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

test("isTrigram is false on unicode61 and true on trigram", () => {
  for (const [tok, expected] of [[UNICODE61, false], [TRIGRAM, true]]) {
    const db = new DatabaseSync(makeDb(tok), { readOnly: true });
    try { assert.equal(hook.isTrigram(db), expected, tok); } finally { db.close(); }
  }
});

test("trigram: docFreq does not prune short terms (null) and counts long ones", () => {
  const file = makeDb(TRIGRAM);
  const df = hook.docFreq(["ea", "sync"], file);
  assert.ok(df instanceof Map);
  assert.equal(df.get("ea"), null);
  assert.ok(df.get("sync") >= 2, `sync=${df.get("sync")}`);
});

test("trigram: localSearch(['ea sync']) gives only #1 (not 'idea', not the deleted #4)", () => {
  assert.deepEqual(ids(hook.localSearch(["ea sync"], makeDb(TRIGRAM))), [["1"]]);
});

test("trigram: short-only queries do not throw and give [[]] or [[#5]]", () => {
  const file = makeDb(TRIGRAM);
  assert.deepEqual(ids(hook.localSearch(["ea pg"], file)), [[]]);
  assert.deepEqual(ids(hook.localSearch(["pg"], file)), [["5"]]);
});

test("trigram: accent-less 'cancion' finds 'canción'", () => {
  assert.deepEqual(ids(hook.localSearch(["cancion"], makeDb(TRIGRAM))), [["3"]]);
});

test("trigram: a query with '/' finds the exact topic_key first", () => {
  const file = makeDb(TRIGRAM, [
    ...BASE_ROWS,
    { id: 6, title: "decision de arquitectura", content: "texto sin relacion", topic_key: "arquitectura/ea" },
  ]);
  const result = hook.localSearch(["arquitectura/ea"], file);
  assert.equal(result.length, 1);
  assert.equal(result[0][0].id, "6");
});

test("trigram: 'a.' is escaped (matches 'nota a. b', not 'ab'); 'c+' and the emoji do not throw", () => {
  const file = makeDb(TRIGRAM, [
    { id: 1, title: "nota a. b", content: "x" },
    { id: 2, title: "ab", content: "y" },
    { id: 3, title: "uso c+ hoy", content: "z" },
    { id: 4, title: "🔥 urgente", content: "w" },
  ]);
  assert.deepEqual(ids(hook.localSearch(["a."], file)), [["1"]]);
  assert.deepEqual(ids(hook.localSearch(["c+"], file)), [["3"]]);
  assert.deepEqual(ids(hook.localSearch(["🔥"], file)), [["4"]]);
});

test("trigram: hostile terms from the phase table give their result and never throw", () => {
  const file = makeDb(TRIGRAM, [
    { id: 1, title: "EA KainetSync", content: "el EA sync" },
    { id: 2, title: "idea", content: "una idea" },
    { id: 3, title: "paren", content: "texto ( abierto" },
    { id: 4, title: "la ña", content: "plural" },
    { id: 5, title: "caña", content: "de azucar" },
    { id: 6, title: "e sola", content: "letra e" },
    { id: 7, title: "dijo é fin", content: "tilde" },
    { id: 8, title: "pulgar", content: "👍🏽 ok" },
    { id: 9, title: "ruta", content: "carpeta a\\b" },
    { id: 10, title: "lenguaje c++", content: "codigo c++ moderno" },
  ]);
  const q = query => ids(hook.localSearch([query], file));
  assert.deepEqual(q("ea"), [["1"]]);
  assert.deepEqual(q("EA"), [["1"]]);
  assert.deepEqual(q('"ea"'), [["1"]]);
  assert.deepEqual(q("("), [["3"]]);
  assert.deepEqual(q("ña"), [["4"]]);
  assert.deepEqual(q("é"), [["7"]]);
  assert.deepEqual(q("👍🏽"), [["8"]]);
  assert.notEqual(hook.localSearch(["\\"], file), null);
  assert.notEqual(hook.localSearch(["c++"], file), null);
  const empty = hook.localSearch(['""'], file);
  assert.ok(Array.isArray(empty) && empty.length === 1 && Array.isArray(empty[0]));
  assert.deepEqual(hook.localSearch([], file), []);

  assert.deepEqual(hook.splitTerms(["ea", "sync", "🔥"]), { long: ["sync"], short: ["ea", "🔥"] });
  assert.deepEqual(hook.splitTerms(['"ea"']), { long: [], short: ["ea"] });
  assert.deepEqual(hook.splitTerms(['""']), { long: [], short: [] });
});

test("unicode61: localSearch matches the copy of today's function (same ids, same order)", () => {
  const file = makeDb(UNICODE61);
  for (const queries of [["ea sync"], ["sync"], ["pg"], ["cancion", "ea sync"]]) {
    const expected = legacyLocalSearch(queries, file);
    const actual = hook.localSearch(queries, file);
    assert.deepEqual(ids(actual), ids(expected), JSON.stringify(queries));
  }
  assert.deepEqual(ids(hook.localSearch(["ea sync"], file)), [["1"]]);
});

test("a database without observations_fts makes localSearch return null", () => {
  const file = path.join(TMP, "sin-fts.sqlite");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE observations (id INTEGER PRIMARY KEY, title TEXT, content TEXT, deleted_at TEXT)");
  db.close();
  assert.equal(hook.localSearch(["ea sync"], file), null);
});

test("searchArgs adds --all only when .instance-id exists in the data dir", () => {
  const dir = fs.mkdtempSync(path.join(TMP, "datadir-"));
  assert.deepEqual(hook.searchArgs("x", dir), ["search", "x", "--limit", "5"]);
  fs.writeFileSync(path.join(dir, ".instance-id"), "abc");
  const con = hook.searchArgs("x", dir);
  assert.deepEqual(con.slice(0, 4), ["search", "x", "--limit", "5"]);
  assert.ok(con.includes("--all"));
});
