#!/usr/bin/env node
// Acceptance tests for phase 3 (sync lock + manifest union). Everything lives in os.tmpdir().
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const LOCK_JS = path.join(__dirname, "..", "..", "scripts", "engram-sync-lock.js");
const MANIFEST_JS = path.join(__dirname, "..", "..", "scripts", "engram-sync-manifest.js");
const lock = require(LOCK_JS);
const manifest = require(MANIFEST_JS);

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f03-candado-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

let seq = 0;
const newDir = (prefix = "git") => {
  const dir = path.join(TMP, `${prefix}-${++seq}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const MIN = 60 * 1000;
const lockDir = gitDir => path.join(gitDir, "engram-sync.lock");
const readOwner = gitDir => JSON.parse(fs.readFileSync(path.join(lockDir(gitDir), "owner.json"), "utf8"));
const writeLock = (gitDir, owner) => {
  fs.mkdirSync(lockDir(gitDir));
  fs.writeFileSync(path.join(lockDir(gitDir), "owner.json"), JSON.stringify(owner));
};
// A pid that certainly does not live: the pid of a child that already exited.
const deadPid = () => spawnSync(process.execPath, ["-e", ""]).pid;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(cond, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (cond()) return; await sleep(20); }
  throw new Error(`timeout waiting for ${what}`);
}

// ---- lock ----

test("tomarCandado twice: the second is ok:false with the pid of the first", () => {
  const gitDir = newDir();
  const first = lock.tomarCandado(gitDir, { op: "push" });
  assert.equal(first.ok, true);
  const second = lock.tomarCandado(gitDir, { op: "pull" });
  assert.equal(second.ok, false);
  assert.equal(second.dueno.pid, process.pid);
  assert.equal(second.dueno.op, "push");
  first.soltar();
});

test("a lock owned by a dead pid is reclaimed and the new owner is in owner.json", () => {
  const gitDir = newDir();
  const dead = deadPid();
  writeLock(gitDir, { pid: dead, startedAt: Date.now(), op: "push" });
  const got = lock.tomarCandado(gitDir, { op: "pull", pid: 424242, isAlive: p => p !== dead });
  assert.equal(got.ok, true);
  const owner = readOwner(gitDir);
  assert.equal(owner.pid, 424242);
  assert.equal(owner.op, "pull");
});

test("a live pid with startedAt 59 min ago is not reclaimed; 61 min ago, it is", () => {
  const young = newDir();
  writeLock(young, { pid: process.pid, startedAt: Date.now() - 59 * MIN, op: "push" });
  const no = lock.tomarCandado(young, { op: "pull", pid: 777001 });
  assert.equal(no.ok, false);
  assert.equal(no.dueno.pid, process.pid);

  const old = newDir();
  writeLock(old, { pid: process.pid, startedAt: Date.now() - 61 * MIN, op: "push" });
  const yes = lock.tomarCandado(old, { op: "pull", pid: 777002 });
  assert.equal(yes.ok, true);
  assert.equal(readOwner(old).pid, 777002);
});

test("soltar() of an owner whose lock was reclaimed leaves the new owner's folder untouched", () => {
  const gitDir = newDir();
  const a = lock.tomarCandado(gitDir, { op: "push", pid: 111111, now: Date.now() - 5000 });
  assert.equal(a.ok, true);
  const b = lock.tomarCandado(gitDir, { op: "pull", pid: 222222, now: Date.now(), isAlive: p => p !== 111111 });
  assert.equal(b.ok, true);
  const before = fs.readFileSync(path.join(lockDir(gitDir), "owner.json"), "utf8");
  a.soltar();
  assert.ok(fs.existsSync(lockDir(gitDir)));
  assert.equal(fs.readFileSync(path.join(lockDir(gitDir), "owner.json"), "utf8"), before);
  assert.equal(readOwner(gitDir).pid, 222222);
  b.soltar();
  assert.ok(!fs.existsSync(lockDir(gitDir)));
  assert.doesNotThrow(() => b.soltar());
});

test("marcarPendiente: push wins over pull; tomarPendiente returns it once and then null", () => {
  const gitDir = newDir();
  lock.marcarPendiente(gitDir, "push");
  lock.marcarPendiente(gitDir, "pull");
  assert.equal(lock.tomarPendiente(gitDir), "push");
  assert.equal(lock.tomarPendiente(gitDir), null);
});

test("verCandado and verPendiente are read-only", () => {
  const gitDir = newDir();
  const held = lock.tomarCandado(gitDir, { op: "push" });
  lock.marcarPendiente(gitDir, "push");
  const snap = () => ["engram-sync.lock", path.join("engram-sync.lock", "owner.json"), "engram-sync.pending"]
    .map(f => { const s = fs.statSync(path.join(gitDir, f)); return [f, s.mtimeMs, s.size]; });
  const before = snap();
  const dueno = lock.verCandado(gitDir);
  assert.equal(dueno.pid, process.pid);
  assert.equal(dueno.op, "push");
  assert.equal(lock.verPendiente(gitDir), "push");
  assert.deepEqual(snap(), before);
  assert.equal(lock.tomarPendiente(gitDir), "push");
  held.soltar();
  assert.equal(lock.verCandado(gitDir), null);
});

test("16 processes claim a lock of a dead pid at once: exactly one gets ok", async () => {
  const gitDir = newDir();
  const dead = deadPid();
  writeLock(gitDir, { pid: dead, startedAt: Date.now(), op: "push" });
  const sync = newDir("sync");
  const childSource = `
    const fs = require("node:fs"), path = require("node:path");
    const [lockJs, gitDir, sync, id] = process.argv.slice(1);
    const lock = require(lockJs);
    const wait = (file) => { const end = Date.now() + 20000; while (!fs.existsSync(file) && Date.now() < end) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); };
    fs.writeFileSync(path.join(sync, "ready-" + id), "");
    wait(path.join(sync, "go"));
    const r = lock.tomarCandado(gitDir, { op: "push" });
    console.log(JSON.stringify({ id, pid: process.pid, ok: r.ok }));
    wait(path.join(sync, "done"));
  `;
  const N = 16;
  const results = [];
  const children = [];
  for (let i = 0; i < N; i++) {
    const child = spawn(process.execPath, ["-e", childSource, LOCK_JS, gitDir, sync, String(i)],
      { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
    let buf = "";
    child.stdout.on("data", d => {
      buf += d;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (line) results.push(JSON.parse(line));
      }
    });
    children.push(child);
  }
  try {
    await waitFor(() => fs.readdirSync(sync).filter(f => f.startsWith("ready-")).length === N, 30000, "children ready");
    fs.writeFileSync(path.join(sync, "go"), "");
    await waitFor(() => results.length === N, 30000, "children results");
    const winners = results.filter(r => r.ok);
    assert.equal(winners.length, 1, JSON.stringify(results));
    assert.equal(readOwner(gitDir).pid, winners[0].pid);
  } finally {
    fs.writeFileSync(path.join(sync, "done"), "");
    await waitFor(() => children.every(c => c.exitCode !== null), 10000, "children exit").catch(() => children.forEach(c => c.kill()));
  }
});

// ---- manifest ----

const chunk = (id, created_at) => ({ id, created_by: "TradeStars", created_at, sessions: 1, memories: 1, prompts: 0 });
const BASE_CHUNKS = [chunk("9da31b0c", "2026-11-23T19:53:03Z"), chunk("0fabe5dd", "2026-11-23T22:03:19.9395321Z")];
const ours = { version: 1, chunks: [...BASE_CHUNKS, chunk("f2b576ad", "2026-11-23T23:00:00Z")] };
const theirs = { version: 2, chunks: [...BASE_CHUNKS, chunk("c645173f", "2026-11-23T23:30:00Z")] };
const ORDER = ["9da31b0c", "0fabe5dd", "f2b576ad", "c645173f"];

test("unirManifests of the measured manifests gives the four ids in created_at order, version 2", () => {
  const merged = manifest.unirManifests(ours, theirs);
  assert.deepEqual(merged.chunks.map(c => c.id), ORDER);
  assert.equal(merged.version, 2);
});

test("mergeDriver writes a valid manifest with the four ids into %A, ending in a newline", () => {
  const dir = newDir("merge");
  const base = path.join(dir, "base.json"), a = path.join(dir, "ours.json"), b = path.join(dir, "theirs.json");
  fs.writeFileSync(base, manifest.serializarManifest({ version: 2, chunks: BASE_CHUNKS }));
  fs.writeFileSync(a, manifest.serializarManifest(ours));
  fs.writeFileSync(b, manifest.serializarManifest(theirs));
  assert.equal(manifest.mergeDriver(base, a, b), 0);
  const text = fs.readFileSync(a, "utf8");
  assert.ok(text.endsWith("\n"));
  const merged = manifest.leerManifest(text);
  assert.deepEqual(merged.chunks.map(c => c.id), ORDER);
});

test("mergeDriver with an unreadable side returns 1 and does not write; a missing %O still merges", () => {
  const dir = newDir("merge");
  const a = path.join(dir, "ours.json"), b = path.join(dir, "theirs.json");
  fs.writeFileSync(a, manifest.serializarManifest(ours));
  fs.writeFileSync(b, "esto no es json");
  const before = fs.readFileSync(a, "utf8");
  assert.equal(manifest.mergeDriver(path.join(dir, "no-existe.json"), a, b), 1);
  assert.equal(fs.readFileSync(a, "utf8"), before);

  fs.writeFileSync(b, manifest.serializarManifest(theirs));
  assert.equal(manifest.mergeDriver(path.join(dir, "no-existe.json"), a, b), 0);
  assert.deepEqual(manifest.leerManifest(fs.readFileSync(a, "utf8")).chunks.map(c => c.id), ORDER);
});

test("leerManifest throws ManifestInvalido on a non-string version and on an unparsable created_at", () => {
  assert.throws(() => manifest.leerManifest('{"version":"2","chunks":[]}'), manifest.ManifestInvalido);
  assert.throws(() => manifest.leerManifest('{"version":2,"chunks":[{"id":"a","created_at":"ayer"}]}'), manifest.ManifestInvalido);
});

test("leerManifest: hostile inputs table", () => {
  const ok = JSON.stringify({ version: 2, chunks: [chunk("a", "2026-11-23T19:53:03Z")] }, null, 2);
  for (const bad of [
    "", "null", "[]", '{"version":2}', '{"version":2,"chunks":{}}', '{"chunks":[]}',
    '{"version":2,"chunks":[{"created_at":"2026-11-23T19:53:03Z"}]}',
    '{"version":2,"chunks":[{"id":5,"created_at":"2026-11-23T19:53:03Z"}]}',
    '{"version":2,"chunks":[]} basura',
  ]) assert.throws(() => manifest.leerManifest(bad), manifest.ManifestInvalido, JSON.stringify(bad));

  assert.equal(manifest.leerManifest("﻿" + ok).chunks.length, 1);
  assert.equal(manifest.leerManifest(ok.replace(/\n/g, "\r\n")).chunks.length, 1);
  const extra = manifest.leerManifest(JSON.stringify({ version: 2, x: 1, chunks: [{ ...chunk("a", "2026-11-23T19:53:03Z"), org: "x" }] }));
  const merged = manifest.unirManifests(extra, { version: 2, chunks: [] });
  assert.equal(merged.chunks[0].org, "x");
  assert.deepEqual(Object.keys(merged).sort(), ["chunks", "version"]);
});

test("unirManifests: degenerate cases", () => {
  assert.deepEqual(manifest.unirManifests({ version: 1, chunks: [] }, { version: 2, chunks: [] }), { version: 2, chunks: [] });
  const one = manifest.unirManifests({ version: 2, chunks: [] }, { version: 2, chunks: [chunk("b", "2026-11-23T10:00:00Z"), chunk("a", "2026-11-22T10:00:00Z")] });
  assert.deepEqual(one.chunks.map(c => c.id), ["a", "b"]);
  const dup = manifest.unirManifests(
    { version: 2, chunks: [{ ...chunk("x", "2026-11-23T10:00:00Z"), memories: 1 }, { ...chunk("x", "2026-11-23T10:00:00Z"), memories: 99 }] },
    { version: 2, chunks: [{ ...chunk("x", "2026-11-23T10:00:00Z"), memories: 7 }] });
  assert.equal(dup.chunks.length, 1);
  assert.equal(dup.chunks[0].memories, 1);
  const tie = manifest.unirManifests({ version: 2, chunks: [chunk("b", "2026-11-23T10:00:00Z")] },
    { version: 2, chunks: [chunk("a", "2026-11-23T10:00:00Z")] });
  assert.deepEqual(tie.chunks.map(c => c.id), ["a", "b"]);
  const big = n => ({ version: 2, chunks: Array.from({ length: 10000 }, (_, i) => chunk(`${n}${i}`, new Date(1795000000000 + i * 1000).toISOString())) });
  const t0 = Date.now();
  assert.equal(manifest.unirManifests(big("o"), big("t")).chunks.length, 20000);
  assert.ok(Date.now() - t0 < 1000, `took ${Date.now() - t0} ms`);
});
