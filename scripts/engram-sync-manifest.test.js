#!/usr/bin/env node
// Tests for engram-sync-manifest.js: the reader, the union by chunk id and the git merge driver.
// Two rules: a manifest the union cannot key is rejected instead of silently losing chunks, and
// the union never loses a chunk of either side. Everything lives in os.tmpdir().
const assert = require("node:assert/strict");
const { test, after } = require("node:test");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");

const SCRIPT = path.join(__dirname, "engram-sync-manifest.js");
const manifest = require(SCRIPT);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "engram-sync-manifest-"));
after(() => {
  try {
    fs.rmSync(TMP, { recursive: true, force: true });
  } catch {}
});

let seq = 0;
const newDir = () => {
  const dir = path.join(TMP, `dir-${++seq}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

const chunk = (id, created_at) => ({ id, created_by: "TradeStars", created_at, sessions: 1, memories: 1, prompts: 0 });
const BASE = [chunk("9da31b0c", "2026-11-23T19:53:03Z"), chunk("0fabe5dd", "2026-11-23T22:03:19.9395321Z")];
const OURS = { version: 1, chunks: [...BASE, chunk("f2b576ad", "2026-11-23T23:00:00Z")] };
const THEIRS = { version: 2, chunks: [...BASE, chunk("c645173f", "2026-11-23T23:30:00Z")] };
const ORDER = ["9da31b0c", "0fabe5dd", "f2b576ad", "c645173f"];

// The real file as 3.7.2 writes it: version 2 and two spaces of indentation.
const REAL = `{
  "version": 2,
  "chunks": [
    {
      "id": "9da31b0c",
      "created_by": "TradeStars",
      "created_at": "2026-11-23T19:53:03Z",
      "sessions": 41,
      "memories": 8414,
      "prompts": 1
    }
  ]
}
`;

test("leerManifest reads the measured file and keeps every chunk field", () => {
  const leido = manifest.leerManifest(REAL);
  assert.equal(leido.version, 2);
  assert.deepEqual(leido.chunks.map(c => c.id), ["9da31b0c"]);
  assert.equal(leido.chunks[0].memories, 8414);
  assert.equal(leido.chunks[0].created_by, "TradeStars");
});

test("leerManifest accepts a BOM, CRLF and unknown extra fields", () => {
  assert.equal(manifest.leerManifest("\ufeff" + REAL).chunks.length, 1);
  assert.equal(manifest.leerManifest(REAL.replace(/\n/g, "\r\n")).chunks.length, 1);
  const extra = manifest.leerManifest(JSON.stringify({ version: 2, x: 1, chunks: [{ ...chunk("a", "2026-11-23T19:53:03Z"), org: "x" }] }));
  assert.equal(extra.chunks[0].org, "x");
});

test("leerManifest: hostile inputs throw ManifestInvalido", () => {
  for (const malo of [
    "",
    "null",
    "[]",
    '{"version":2}',
    '{"version":2,"chunks":{}}',
    '{"version":"2","chunks":[]}',
    '{"chunks":[]}',
    '{"version":0,"chunks":[]}',
    '{"version":2.5,"chunks":[]}',
    '{"version":2,"chunks":[{"created_at":"2026-11-23T19:53:03Z"}]}',
    '{"version":2,"chunks":[{"id":5,"created_at":"2026-11-23T19:53:03Z"}]}',
    '{"version":2,"chunks":[{"id":"","created_at":"2026-11-23T19:53:03Z"}]}',
    '{"version":2,"chunks":[{"id":"a","created_at":"ayer"}]}',
    '{"version":2,"chunks":[{"id":"a"}]}',
    '{"version":2,"chunks":[{"id":"a","created_at":2026}]}',
    '{"version":2,"chunks":[null]}',
    '{"version":2,"chunks":[]} basura',
  ]) {
    assert.throws(() => manifest.leerManifest(malo), manifest.ManifestInvalido, JSON.stringify(malo));
  }
  assert.throws(() => manifest.leerManifest(undefined), manifest.ManifestInvalido);
  assert.ok(new manifest.ManifestInvalido("x") instanceof Error);
});

test("unirManifests gives the four measured ids in created_at order and version 2", () => {
  const merged = manifest.unirManifests(OURS, THEIRS);
  assert.deepEqual(merged.chunks.map(c => c.id), ORDER);
  assert.equal(merged.version, 2);
  assert.deepEqual(Object.keys(merged).sort(), ["chunks", "version"]);
});

test("unirManifests: only version and chunks come out, chunk fields travel untouched", () => {
  const merged = manifest.unirManifests({ version: 2, x: 1, chunks: [{ ...chunk("a", "2026-11-23T19:53:03Z"), org: "x" }] }, { version: 2, chunks: [] });
  assert.deepEqual(Object.keys(merged).sort(), ["chunks", "version"]);
  assert.equal(merged.chunks[0].org, "x");
});

test("unirManifests: degenerate cases", () => {
  assert.deepEqual(manifest.unirManifests({ version: 1, chunks: [] }, { version: 2, chunks: [] }), { version: 2, chunks: [] });
  assert.deepEqual(
    manifest.unirManifests({ version: 2, chunks: [] }, { version: 2, chunks: [chunk("b", "2026-11-23T10:00:00Z"), chunk("a", "2026-11-22T10:00:00Z")] }).chunks.map(c => c.id),
    ["a", "b"]
  );
  // The same id twice inside one side: the first occurrence stays.
  const dup = manifest.unirManifests(
    { version: 2, chunks: [{ ...chunk("x", "2026-11-23T10:00:00Z"), memories: 1 }, { ...chunk("x", "2026-11-23T10:00:00Z"), memories: 99 }] },
    { version: 2, chunks: [{ ...chunk("x", "2026-11-23T10:00:00Z"), memories: 7 }] }
  );
  assert.equal(dup.chunks.length, 1);
  assert.equal(dup.chunks[0].memories, 1);
  // Same id on both sides with different data: ours wins.
  const choque = manifest.unirManifests(
    { version: 2, chunks: [{ ...chunk("x", "2026-11-23T10:00:00Z"), memories: 3 }] },
    { version: 2, chunks: [{ ...chunk("x", "2026-11-23T10:00:00Z"), memories: 4 }] }
  );
  assert.equal(choque.chunks[0].memories, 3);
  // Same created_at: the id decides.
  const empate = manifest.unirManifests(
    { version: 2, chunks: [chunk("b", "2026-11-23T10:00:00Z")] },
    { version: 2, chunks: [chunk("a", "2026-11-23T10:00:00Z")] }
  );
  assert.deepEqual(empate.chunks.map(c => c.id), ["a", "b"]);
  const empateAlReves = manifest.unirManifests(
    { version: 2, chunks: [chunk("a", "2026-11-23T10:00:00Z")] },
    { version: 2, chunks: [chunk("b", "2026-11-23T10:00:00Z")] }
  );
  assert.deepEqual(empateAlReves.chunks.map(c => c.id), ["a", "b"]);
  // The version is always the bigger one, never downgraded.
  assert.equal(manifest.unirManifests({ version: 2, chunks: [] }, { version: 1, chunks: [] }).version, 2);
});

test("unirManifests: 10 000 chunks per side in under a second", () => {
  const big = n => ({ version: 2, chunks: Array.from({ length: 10000 }, (_, i) => chunk(`${n}${i}`, new Date(1795000000000 + i * 1000).toISOString())) });
  const t0 = Date.now();
  assert.equal(manifest.unirManifests(big("o"), big("t")).chunks.length, 20000);
  assert.ok(Date.now() - t0 < 1000, `tardo ${Date.now() - t0} ms`);
});

test("serializarManifest writes two spaces of indentation and a trailing newline", () => {
  const texto = manifest.serializarManifest({ version: 2, chunks: BASE });
  assert.ok(texto.endsWith("\n"));
  assert.ok(texto.includes('\n  "version": 2'));
  assert.deepEqual(manifest.leerManifest(texto).chunks.map(c => c.id), BASE.map(c => c.id));
});

test("mergeDriver writes the union into %A and ignores a missing %O", () => {
  const dir = newDir();
  const base = path.join(dir, "base.json"), ours = path.join(dir, "ours.json"), theirs = path.join(dir, "theirs.json");
  fs.writeFileSync(ours, manifest.serializarManifest(OURS));
  fs.writeFileSync(theirs, manifest.serializarManifest(THEIRS));
  assert.equal(manifest.mergeDriver(base, ours, theirs), 0);
  const texto = fs.readFileSync(ours, "utf8");
  assert.ok(texto.endsWith("\n"));
  assert.deepEqual(manifest.leerManifest(texto).chunks.map(c => c.id), ORDER);

  // The base never changes the result: readable, unreadable or absent.
  fs.writeFileSync(base, "no es json");
  assert.equal(manifest.mergeDriver(base, ours, theirs), 0);
  assert.deepEqual(manifest.leerManifest(fs.readFileSync(ours, "utf8")).chunks.map(c => c.id), ORDER);
});

test("mergeDriver with a side that cannot be read or is not a manifest returns 1 and writes nothing", () => {
  const dir = newDir();
  const base = path.join(dir, "base.json"), ours = path.join(dir, "ours.json"), theirs = path.join(dir, "theirs.json");
  fs.writeFileSync(ours, manifest.serializarManifest(OURS));
  fs.writeFileSync(theirs, manifest.serializarManifest(THEIRS));
  const before = fs.readFileSync(ours, "utf8");

  assert.equal(manifest.mergeDriver(base, path.join(dir, "no-existe.json"), theirs), 1);
  assert.equal(manifest.mergeDriver(base, ours, path.join(dir, "no-existe.json")), 1);
  fs.writeFileSync(theirs, "esto no es json");
  assert.equal(manifest.mergeDriver(base, ours, theirs), 1);
  fs.writeFileSync(theirs, '{"version":2}');
  assert.equal(manifest.mergeDriver(base, ours, theirs), 1);
  assert.equal(fs.readFileSync(ours, "utf8"), before);
});

test("mergeDriver returns 1 when %A cannot be written", () => {
  const dir = newDir();
  const ours = path.join(dir, "ours.json"), theirs = path.join(dir, "theirs.json");
  fs.writeFileSync(ours, manifest.serializarManifest(OURS));
  fs.writeFileSync(theirs, manifest.serializarManifest(THEIRS));
  fs.chmodSync(ours, 0o444);
  try {
    assert.equal(manifest.mergeDriver(path.join(dir, "base.json"), ours, theirs), 1);
  } finally {
    fs.chmodSync(ours, 0o666);
  }
});
