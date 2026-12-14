#!/usr/bin/env node
// Tests for engram-sync-lock.js: the folder lock that keeps one Engram sync per repo. Two rules
// that have to hold: a live owner is never stolen, and when a stale lock has many reclaimers
// exactly one wins. Everything lives in os.tmpdir().
const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const { test, after } = require("node:test");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");

const LOCK_JS = path.join(__dirname, "engram-sync-lock.js");
const lock = require(LOCK_JS);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "engram-sync-lock-"));
after(() => {
  try {
    fs.rmSync(TMP, { recursive: true, force: true });
  } catch {}
});

const MIN = 60 * 1000;
const lockDir = gitDir => path.join(gitDir, "engram-sync.lock");
const readOwner = gitDir => JSON.parse(fs.readFileSync(path.join(lockDir(gitDir), "owner.json"), "utf8"));

let seq = 0;
const newGitDir = () => {
  const dir = path.join(TMP, `git-${++seq}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

// A pid that certainly does not live: the pid of a child that already exited.
const deadPid = () => spawnSync(process.execPath, ["-e", ""]).pid;

const writeLock = (gitDir, owner, { mtimeMs } = {}) => {
  fs.mkdirSync(lockDir(gitDir));
  if (owner !== null) fs.writeFileSync(path.join(lockDir(gitDir), "owner.json"), JSON.stringify(owner));
  if (mtimeMs !== undefined) fs.utimesSync(lockDir(gitDir), mtimeMs / 1000, mtimeMs / 1000);
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(cond, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (cond()) return;
    await sleep(20);
  }
  throw new Error(`timeout esperando ${what}`);
}

test("tomarCandado twice: the second is ok:false with the owner of the first", () => {
  const gitDir = newGitDir();
  const first = lock.tomarCandado(gitDir, { op: "push" });
  assert.equal(first.ok, true);
  const owner = readOwner(gitDir);
  assert.equal(owner.pid, process.pid);
  assert.equal(owner.op, "push");
  assert.equal(typeof owner.startedAt, "number");

  const second = lock.tomarCandado(gitDir, { op: "pull" });
  assert.equal(second.ok, false);
  assert.equal(second.dueno.pid, process.pid);
  assert.equal(second.dueno.op, "push");
  first.soltar();
  assert.equal(lock.verCandado(gitDir), null);
});

test("a lock of a dead pid is reclaimed and the new owner is in owner.json", () => {
  const gitDir = newGitDir();
  const dead = deadPid();
  writeLock(gitDir, { pid: dead, startedAt: Date.now(), op: "push" });
  const got = lock.tomarCandado(gitDir, { op: "pull", pid: 424242, isAlive: p => p !== dead });
  assert.equal(got.ok, true);
  assert.equal(readOwner(gitDir).pid, 424242);
  assert.equal(readOwner(gitDir).op, "pull");
  // No .stale-* left behind.
  assert.deepEqual(fs.readdirSync(gitDir).sort(), ["engram-sync.lock"]);
});

test("pidVivo: the test pid lives, an exited child pid does not", () => {
  assert.equal(lock.pidVivo(process.pid), true);
  assert.equal(lock.pidVivo(deadPid()), false);
  assert.equal(lock.pidVivo(0), false);
  assert.equal(lock.pidVivo(-1), false);
});

test("a live pid 59 min old is not reclaimed; 61 min old, it is", () => {
  const young = newGitDir();
  writeLock(young, { pid: process.pid, startedAt: Date.now() - 59 * MIN, op: "push" });
  const no = lock.tomarCandado(young, { op: "pull", pid: 777001 });
  assert.equal(no.ok, false);
  assert.equal(no.dueno.pid, process.pid);
  assert.equal(readOwner(young).pid, process.pid);

  const old = newGitDir();
  writeLock(old, { pid: process.pid, startedAt: Date.now() - 61 * MIN, op: "push" });
  const yes = lock.tomarCandado(old, { op: "pull", pid: 777002 });
  assert.equal(yes.ok, true);
  assert.equal(readOwner(old).pid, 777002);
  assert.equal(lock.STALE_MS, 60 * MIN);
});

test("an orphan folder (no owner.json) is reclaimed after 30 s and not before", () => {
  const joven = newGitDir();
  writeLock(joven, null, { mtimeMs: Date.now() - 5 * 1000 });
  const no = lock.tomarCandado(joven, { op: "push", pid: 888001 });
  assert.equal(no.ok, false);
  assert.equal(no.dueno, null);
  assert.equal(lock.verCandado(joven), null);

  const viejo = newGitDir();
  writeLock(viejo, null, { mtimeMs: Date.now() - 31 * 1000 });
  const yes = lock.tomarCandado(viejo, { op: "push", pid: 888002 });
  assert.equal(yes.ok, true);
  assert.equal(readOwner(viejo).pid, 888002);
  assert.equal(lock.ORPHAN_DIR_MS, 30 * 1000);
});

test("a gate 31 s old is removed and the reclaim goes on; a gate 5 s old gives ok:false and stays", () => {
  const gate = (gitDir, ms) => {
    const dir = path.join(gitDir, "engram-sync.lock.reclaim");
    fs.mkdirSync(dir);
    fs.utimesSync(dir, ms / 1000, ms / 1000);
    return dir;
  };

  const vieja = newGitDir();
  const dead = deadPid();
  writeLock(vieja, { pid: dead, startedAt: Date.now() - 5 * MIN, op: "push" });
  const now = Date.now();
  const puertaVieja = gate(vieja, now - 31 * 1000);
  const got = lock.tomarCandado(vieja, { op: "pull", pid: 555001, now, isAlive: p => p !== dead });
  assert.equal(got.ok, true);
  assert.equal(readOwner(vieja).pid, 555001);
  assert.ok(!fs.existsSync(puertaVieja), "la puerta vieja tiene que quedar borrada");

  const nueva = newGitDir();
  writeLock(nueva, { pid: dead, startedAt: Date.now() - 5 * MIN, op: "push" });
  const puertaNueva = gate(nueva, now - 5 * 1000);
  const no = lock.tomarCandado(nueva, { op: "pull", pid: 555002, now, isAlive: p => p !== dead });
  assert.equal(no.ok, false);
  assert.equal(readOwner(nueva).pid, dead);
  assert.ok(fs.existsSync(puertaNueva), "la puerta reciente no se borra");
  assert.deepEqual(fs.readdirSync(nueva).sort(), ["engram-sync.lock", "engram-sync.lock.reclaim"]);
});

test("the reclaim judges with the injected isAlive, never with a fixed pidVivo", () => {
  const gitDir = newGitDir();
  writeLock(gitDir, { pid: 999111, startedAt: Date.now() - 59 * MIN, op: "push" });
  const no = lock.tomarCandado(gitDir, { op: "pull", pid: 999112, isAlive: () => true });
  assert.equal(no.ok, false);
  assert.equal(no.dueno.pid, 999111);
  assert.equal(readOwner(gitDir).pid, 999111);

  const yes = lock.tomarCandado(gitDir, { op: "pull", pid: 999113, isAlive: () => false });
  assert.equal(yes.ok, true);
  assert.equal(readOwner(gitDir).pid, 999113);
});

test("16 processes reclaim a stale lock at once, 10 rounds: one winner per round and no leftovers", async () => {
  const N = 16;
  const ROUNDS = 10;
  const sync = path.join(TMP, "sync-16");
  fs.mkdirSync(sync, { recursive: true });
  const childSource = `
    const fs = require("node:fs"), path = require("node:path");
    const [lockJs, gitDir, sync, id] = process.argv.slice(1);
    const lock = require(lockJs);
    const wait = (file) => { const end = Date.now() + 30000; while (!fs.existsSync(file) && Date.now() < end) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); };
    fs.writeFileSync(path.join(sync, "ready-" + id), "");
    wait(path.join(sync, "go"));
    const r = lock.tomarCandado(gitDir, { op: "push" });
    console.log(JSON.stringify({ id, pid: process.pid, ok: r.ok }));
    wait(path.join(sync, "done"));
  `;
  for (let ronda = 0; ronda < ROUNDS; ronda++) {
    const gitDir = newGitDir();
    const dead = deadPid();
    writeLock(gitDir, { pid: dead, startedAt: Date.now() - 5 * MIN, op: "push" });
    for (const f of fs.readdirSync(sync)) fs.rmSync(path.join(sync, f), { force: true });
    const results = [];
    const children = [];
    for (let i = 0; i < N; i++) {
      const child = spawn(process.execPath, ["-e", childSource, LOCK_JS, gitDir, sync, String(i)], {
        stdio: ["ignore", "pipe", "inherit"],
        windowsHide: true,
      });
      let buf = "";
      child.stdout.on("data", chunk => {
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) results.push(JSON.parse(line));
        }
      });
      children.push(child);
    }
    try {
      await waitFor(() => fs.readdirSync(sync).filter(f => f.startsWith("ready-")).length === N, 30000, `ronda ${ronda}: hijos listos`);
      fs.writeFileSync(path.join(sync, "go"), "");
      await waitFor(() => results.length === N, 60000, `ronda ${ronda}: resultados de los hijos`);
      const winners = results.filter(r => r.ok);
      assert.equal(winners.length, 1, `ronda ${ronda}: ${JSON.stringify(results)}`);
      assert.equal(readOwner(gitDir).pid, winners[0].pid, `ronda ${ronda}: el dueño no es el ganador`);
      // The winners are still alive: the round has not ended yet.
      const restos = fs.readdirSync(gitDir).filter(f => f.includes(".reclaim") || f.includes(".stale-"));
      assert.deepEqual(restos, [], `ronda ${ronda}: quedan restos`);
      assert.deepEqual(fs.readdirSync(gitDir), ["engram-sync.lock"], `ronda ${ronda}: sobra algo en gitDir`);
    } finally {
      fs.writeFileSync(path.join(sync, "done"), "");
      await waitFor(() => children.every(c => c.exitCode !== null), 30000, `ronda ${ronda}: hijos terminados`).catch(
        () => children.forEach(c => c.kill())
      );
    }
  }
});

test("a reclaimer that judged X and enters the gate after another took a new lock gives ok:false and leaves it intact", () => {
  const gitDir = newGitDir();
  const dead = deadPid();
  writeLock(gitDir, { pid: dead, startedAt: Date.now() - 5 * MIN, op: "push" });
  // Between the judgment and the gate, another session reclaimed and took a new lock.
  const isAlive = pid => {
    if (pid !== dead) return true;
    fs.rmSync(lockDir(gitDir), { recursive: true, force: true });
    writeLock(gitDir, { pid: 222222, startedAt: Date.now(), op: "pull" });
    return false;
  };
  // The gate is opened after the new lock exists; the re-read inside it has to see it.
  const got = lock.tomarCandado(gitDir, { op: "push", pid: 333333, isAlive });
  assert.equal(got.ok, false);
  assert.equal(got.dueno.pid, 222222);
  assert.equal(readOwner(gitDir).pid, 222222);
  assert.equal(readOwner(gitDir).op, "pull");
  assert.equal(lock.verCandado(gitDir).pid, 222222);
  assert.deepEqual(fs.readdirSync(gitDir), ["engram-sync.lock"]);
});

test("a lock that vanishes between the judgment and the gate is created again by the reclaimer", () => {
  const gitDir = newGitDir();
  const dead = deadPid();
  writeLock(gitDir, { pid: dead, startedAt: Date.now(), op: "push" });
  const isAlive = pid => {
    if (pid !== dead) return true;
    fs.rmSync(lockDir(gitDir), { recursive: true, force: true });
    return false;
  };
  const got = lock.tomarCandado(gitDir, { op: "push", pid: 444444, isAlive });
  assert.equal(got.ok, true);
  assert.equal(readOwner(gitDir).pid, 444444);
});

test("soltar: deletes its own folder, twice does not throw, and never deletes a reclaimed lock", () => {
  const gitDir = newGitDir();
  const a = lock.tomarCandado(gitDir, { op: "push", pid: 111111, now: Date.now() - 5000 });
  assert.equal(a.ok, true);
  const b = lock.tomarCandado(gitDir, { op: "pull", pid: 222222, now: Date.now(), isAlive: p => p !== 111111 });
  assert.equal(b.ok, true);
  const before = fs.readFileSync(path.join(lockDir(gitDir), "owner.json"), "utf8");
  a.soltar();
  assert.ok(fs.existsSync(lockDir(gitDir)));
  assert.equal(fs.readFileSync(path.join(lockDir(gitDir), "owner.json"), "utf8"), before);
  b.soltar();
  assert.ok(!fs.existsSync(lockDir(gitDir)));
  assert.doesNotThrow(() => b.soltar());
  assert.equal(lock.verCandado(gitDir), null);
});

test("verCandado and verPendiente leave every file and mtime as it was", () => {
  const gitDir = newGitDir();
  const held = lock.tomarCandado(gitDir, { op: "push" });
  lock.marcarPendiente(gitDir, "push");
  const snap = () =>
    ["engram-sync.lock", path.join("engram-sync.lock", "owner.json"), "engram-sync.pending"].map(f => {
      const s = fs.statSync(path.join(gitDir, f));
      return [f, s.mtimeMs, s.size];
    });
  const before = snap();
  assert.equal(lock.verCandado(gitDir).pid, process.pid);
  assert.equal(lock.verCandado(gitDir).op, "push");
  assert.equal(lock.verPendiente(gitDir), "push");
  assert.deepEqual(snap(), before);
  held.soltar();
  assert.equal(lock.verCandado(gitDir), null);
});

test("marcarPendiente: push wins over pull; tomarPendiente returns it once and then null", () => {
  const gitDir = newGitDir();
  assert.equal(lock.verPendiente(gitDir), null);
  assert.equal(lock.tomarPendiente(gitDir), null);

  lock.marcarPendiente(gitDir, "push");
  lock.marcarPendiente(gitDir, "pull");
  assert.equal(lock.verPendiente(gitDir), "push");
  assert.equal(lock.tomarPendiente(gitDir), "push");
  assert.equal(lock.tomarPendiente(gitDir), null);
  assert.ok(!fs.existsSync(path.join(gitDir, "engram-sync.pending")));

  lock.marcarPendiente(gitDir, "pull");
  assert.equal(lock.tomarPendiente(gitDir), "pull");
  assert.equal(lock.tomarPendiente(gitDir), null);
});

test("two processes reclaim the same stale lock at once: exactly one wins", async () => {
  const gitDir = newGitDir();
  const dead = deadPid();
  writeLock(gitDir, { pid: dead, startedAt: Date.now(), op: "push" });
  const sync = path.join(TMP, "sync-2");
  fs.mkdirSync(sync, { recursive: true });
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
  const N = 2;
  const results = [];
  const children = [];
  for (let i = 0; i < N; i++) {
    const child = spawn(process.execPath, ["-e", childSource, LOCK_JS, gitDir, sync, String(i)], {
      stdio: ["ignore", "pipe", "inherit"],
      windowsHide: true,
    });
    let buf = "";
    child.stdout.on("data", chunk => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) results.push(JSON.parse(line));
      }
    });
    children.push(child);
  }
  try {
    await waitFor(() => fs.readdirSync(sync).filter(f => f.startsWith("ready-")).length === N, 30000, "hijos listos");
    fs.writeFileSync(path.join(sync, "go"), "");
    await waitFor(() => results.length === N, 30000, "resultados de los hijos");
    const winners = results.filter(r => r.ok);
    assert.equal(winners.length, 1, JSON.stringify(results));
    assert.equal(readOwner(gitDir).pid, winners[0].pid);
    assert.equal(fs.readdirSync(gitDir).filter(f => f.startsWith("engram-sync.lock")).length, 1);
  } finally {
    fs.writeFileSync(path.join(sync, "done"), "");
    await waitFor(() => children.every(c => c.exitCode !== null), 10000, "hijos terminados").catch(() =>
      children.forEach(c => c.kill())
    );
  }
});
