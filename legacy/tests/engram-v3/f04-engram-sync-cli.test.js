#!/usr/bin/env node
// Acceptance tests for phase 4 (scripts/engram-sync.js CLI). Real git repos (one bare remote and
// two clones) live in os.tmpdir(); engram and gh are the fakes. Never touches ~/engram-memoria,
// ~/.engram or GitHub.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..", "..");
const CLI = path.join(ROOT, "scripts", "engram-sync.js");
const FALSO = path.join(ROOT, "scripts", "fixtures", "engram-falso.js");
const lock = require(path.join(ROOT, "scripts", "engram-sync-lock.js"));

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f04-sync-cli-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

let seq = 0;
const newDir = prefix => {
  const dir = path.join(TMP, `${prefix}-${++seq}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(cond, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (cond()) return; await sleep(25); }
  throw new Error(`timeout waiting for ${what}`);
}

const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" };
function git(cwd, args, env = GIT_ENV) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", env });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed (${r.status}): ${r.stderr}`);
  return r.stdout;
}
const gitStatus = (cwd, args) => spawnSync("git", args, { cwd, encoding: "utf8", env: GIT_ENV });

// gh fake: prints ENGRAM_FALSO_GH_VISIBILIDAD (default PRIVATE), like `gh repo view --json visibility -q .visibility`.
const GH_FALSO = path.join(TMP, "gh-falso.js");
fs.writeFileSync(GH_FALSO, 'process.stdout.write((process.env.ENGRAM_FALSO_GH_VISIBILIDAD || "PRIVATE") + "\\n");\n');

const BASE_CHUNK = "9da31b0c";
function makeRemote({ baseChunk = true } = {}) {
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
    JSON.stringify({ version: 2, chunks: baseChunk ? [{ id: BASE_CHUNK, created_at: "2026-11-01T00:00:00Z" }] : [] }, null, 2) + "\n"
  );
  if (baseChunk) fs.writeFileSync(path.join(seed, ".engram", "chunks", `${BASE_CHUNK}.jsonl.gz`), "base-chunk");
  git(seed, ["add", "-A"]);
  git(seed, ["commit", "-m", "seed"]);
  git(seed, ["remote", "add", "origin", remote]);
  git(seed, ["push", "origin", "master"]);
  return remote;
}

// One "PC": a clone with its own log, data dir, fake-engram register and env.
function makeActor(remote, name, { instanceId = true } = {}) {
  const base = newDir(`pc-${name}`);
  const dir = path.join(base, "repo");
  git(base, ["clone", remote, dir]);
  git(dir, ["config", "user.name", `pc-${name}`]);
  git(dir, ["config", "user.email", `${name}@example.test`]);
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
      ENGRAM_BIN: FALSO,
      ENGRAM_DATA_DIR: dataDir,
      ENGRAM_SYNC_LOG: logFile,
      ENGRAM_SYNC_GH: GH_FALSO,
      ENGRAM_FALSO_REGISTRO: registro,
      ...extra,
    };
    delete e.ENGRAM_SYNC_DISABLE;
    return e;
  };
  const actor = {
    name, dir, dataDir, registro, logFile, gitDir: path.join(dir, ".git"), env,
    cli: (args, extra = {}) => spawnSync(process.execPath, [CLI, ...args], { cwd: base, encoding: "utf8", env: env(extra), timeout: 180000 }),
    cliAsync: (args, extra = {}) => runAsync(args, base, env(extra)),
    install: () => {
      const r = actor.cli(["instalar", "--repo", dir]);
      assert.equal(r.status, 0, `instalar failed: ${r.stdout}${r.stderr}`);
    },
    calls: () => readRegistro(registro),
    syncAll: () => readRegistro(registro).filter(c => isSync(c, "--all")),
    syncImport: () => readRegistro(registro).filter(c => isSync(c, "--import")),
    manifestIds: () => manifestIds(fs.readFileSync(path.join(dir, ".engram", "manifest.json"), "utf8")),
  };
  return actor;
}

function runAsync(args, cwd, env) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", d => { stdout += d; });
    child.stderr.on("data", d => { stderr += d; });
    child.on("close", status => resolve({ status, stdout, stderr }));
  });
}

function readRegistro(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).flatMap(line => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
}
const isSync = (call, flag) => Array.isArray(call.args) && call.args.includes("sync") && call.args.includes(flag);
const toMs = v => (typeof v === "number" ? v : Date.parse(v));
function manifestIds(text) {
  assert.ok(!/^(<<<<<<<|=======|>>>>>>>)/m.test(text), "manifest has conflict markers");
  return JSON.parse(text).chunks.map(c => c.id);
}
const remoteManifestIds = remote => manifestIds(git(remote, ["show", "master:.engram/manifest.json"]));
const remoteSubjects = remote => git(remote, ["log", "--format=%s", "master"]).split(/\r?\n/).filter(Boolean);
const commitCount = dir => Number(git(dir, ["rev-list", "--count", "HEAD"]).trim());
const readLog = file => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean) : []);

const SLOW = { timeout: 240000 };

// ---- push / pull across two clones ----

test("push in A then pull in B: B gets A's chunk and the fake shows sync --import in B", SLOW, async () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  const B = makeActor(remote, "b");
  A.install();
  B.install();
  git(B.dir, ["add", ".gitattributes"]);
  git(B.dir, ["commit", "-m", "chore: gitattributes in B"]);

  const pushed = A.cli(["push", "--repo", A.dir]);
  assert.equal(pushed.status, 0, pushed.stdout + pushed.stderr);
  const chunkA = A.manifestIds().find(id => id !== BASE_CHUNK);
  assert.ok(chunkA, "A's push exported a new chunk");
  assert.ok(remoteManifestIds(remote).includes(chunkA), "the remote manifest has A's chunk");
  assert.ok(git(remote, ["ls-tree", "-r", "--name-only", "master"]).includes(`.engram/chunks/${chunkA}.jsonl.gz`));
  assert.ok(git(remote, ["ls-tree", "-r", "--name-only", "master"]).includes(".gitattributes"), "A's push uploaded .gitattributes");

  const pulled = B.cli(["pull", "--repo", B.dir]);
  assert.equal(pulled.status, 0, pulled.stdout + pulled.stderr);
  assert.ok(fs.existsSync(path.join(B.dir, ".engram", "chunks", `${chunkA}.jsonl.gz`)), "B has A's chunk file");
  assert.ok(B.manifestIds().includes(chunkA), "B manifest has A's chunk");
  assert.ok(B.syncImport().length >= 1, "the fake shows sync --import in B");
  assert.equal(B.syncAll().length, 0, "pull never exports");
});

test("manifest driver: B commits its own chunk unpushed, A pushes, B pushes: both chunks, no conflict marks", SLOW, async () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  const B = makeActor(remote, "b");
  A.install();
  B.install();

  // B exports through the fake and commits, without pushing.
  const exported = spawnSync(process.execPath, [FALSO, "sync", "--all"], { cwd: B.dir, encoding: "utf8", env: B.env() });
  assert.equal(exported.status, 0, exported.stderr);
  const chunkB = B.manifestIds().find(id => id !== BASE_CHUNK);
  assert.ok(chunkB, "the fake wrote B's chunk");
  git(B.dir, ["add", "-A", ".engram", ".gitattributes"]);
  git(B.dir, ["commit", "-m", "chore(engram): sync pc-b local"]);

  const pushA = A.cli(["push", "--repo", A.dir]);
  assert.equal(pushA.status, 0, pushA.stdout + pushA.stderr);
  const chunkA = A.manifestIds().find(id => id !== BASE_CHUNK);
  const shaA = git(A.dir, ["rev-parse", "HEAD"]).trim();

  const pushB = B.cli(["push", "--repo", B.dir]);
  assert.equal(pushB.status, 0, pushB.stdout + pushB.stderr);

  for (const ids of [B.manifestIds(), remoteManifestIds(remote)]) {
    assert.ok(ids.includes(BASE_CHUNK) && ids.includes(chunkA) && ids.includes(chunkB), `manifest has all three chunks: ${ids}`);
  }
  assert.equal(gitStatus(remote, ["merge-base", "--is-ancestor", shaA, "master"]).status, 0, "A's commit is in the remote history");
  assert.ok(remoteSubjects(remote).some(s => /sync pc-b local/.test(s)), "B's own commit reached the remote");
  assert.equal(git(B.dir, ["rev-parse", "HEAD"]).trim(), git(remote, ["rev-parse", "master"]).trim());
});

test("non fast-forward rejection: B's first git push is rejected, B rebases, unions and exits 0", SLOW, async () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  const B = makeActor(remote, "b");
  A.install();
  B.install();
  const trace = path.join(TMP, `git-trace-${++seq}.log`);
  // The fake opens this gate in its `sync --all` (step 5), after B's `pull --rebase`: the test
  // knows B is in the middle of the run and releases it when it wants, with no timing race.
  const puerta = path.join(TMP, `puerta-${++seq}`);

  const bRun = B.cliAsync(["push", "--repo", B.dir], { ENGRAM_FALSO_ESPERA_ARCHIVO: puerta, GIT_TRACE: trace });
  await waitFor(() => fs.existsSync(`${puerta}.esperando`), 30000, "B's sync --all at the gate");

  const aRun = await A.cliAsync(["push", "--repo", A.dir]);
  assert.equal(aRun.status, 0, aRun.stdout + aRun.stderr);
  const chunkA = A.manifestIds().find(id => id !== BASE_CHUNK);

  fs.writeFileSync(puerta, "");
  const bDone = await bRun;
  assert.equal(bDone.status, 0, bDone.stdout + bDone.stderr);

  const chunkB = B.manifestIds().find(id => id !== BASE_CHUNK && id !== chunkA);
  assert.ok(chunkA && chunkB);

  const ids = remoteManifestIds(remote);
  assert.ok(ids.includes(chunkA) && ids.includes(chunkB), `remote has both chunks: ${ids}`);
  const pushes = fs.readFileSync(trace, "utf8").split(/\r?\n/).filter(l => /built-in: git push\b/.test(l));
  assert.ok(pushes.length >= 2, `B ran git push twice (rejected, then retried); saw ${pushes.length}`);
});

test("ENGRAM_FALSO_NADA=1: push adds no commits", SLOW, async () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  git(A.dir, ["add", ".gitattributes"]);
  git(A.dir, ["commit", "-m", "chore: gitattributes"]);
  git(A.dir, ["push"]);
  const before = commitCount(A.dir);
  const remoteBefore = git(remote, ["rev-list", "--count", "master"]).trim();

  const r = A.cli(["push", "--repo", A.dir], { ENGRAM_FALSO_NADA: "1" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(commitCount(A.dir), before);
  assert.equal(git(remote, ["rev-list", "--count", "master"]).trim(), remoteBefore);
});

// ---- a commit of an earlier run goes up ----

test("Commit varado: a push whose git push fails leaves a commit ahead and the next push sends it", SLOW, async () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  git(A.dir, ["add", ".gitattributes"]);
  git(A.dir, ["commit", "-m", "chore: gitattributes"]);
  git(A.dir, ["push"]);
  git(A.dir, ["config", "remote.origin.pushurl", path.join(TMP, "pushurl-que-no-existe.git")]);

  const primero = A.cli(["push", "--repo", A.dir]);
  assert.equal(primero.status, 1, primero.stdout + primero.stderr);
  assert.equal(git(A.dir, ["rev-list", "--count", "@{u}..HEAD"]).trim(), "1", "one commit is left ahead");

  git(A.dir, ["config", "--unset", "remote.origin.pushurl"]);
  const segundo = A.cli(["push", "--repo", A.dir], { ENGRAM_FALSO_NADA: "1" });
  assert.equal(segundo.status, 0, segundo.stdout + segundo.stderr);
  const visto = /^engram-sync: commit ([0-9a-f]+)$/m.exec(segundo.stdout);
  assert.ok(visto, "the log says commit <sha>: " + segundo.stdout);
  assert.equal(visto[1], git(A.dir, ["rev-parse", "HEAD"]).trim(), "the sha is HEAD after the push");
  assert.equal(git(remote, ["rev-list", "--count", "master"]).trim(), String(commitCount(A.dir)), "the remote is level with the clone");
});

// ---- gate ----

test("without .instance-id: push --desde-hook exits 0 without sync, push without the flag exits 3", SLOW, async () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a", { instanceId: false });
  A.install();

  const hook = A.cli(["push", "--repo", A.dir, "--desde-hook"]);
  assert.equal(hook.status, 0, hook.stdout + hook.stderr);
  assert.equal(A.calls().filter(c => c.args.includes("sync")).length, 0, "hook mode did not call sync");

  const manual = A.cli(["push", "--repo", A.dir]);
  assert.equal(manual.status, 3, manual.stdout + manual.stderr);
  assert.equal(A.calls().filter(c => c.args.includes("sync")).length, 0, "manual mode did not call sync");
});

// ---- lock ----

test("two concurrent push --desde-hook: no sync --all overlaps another, at most two, one owner pid", SLOW, async () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();

  const extra = { ENGRAM_FALSO_DEMORA_MS: "1500" };
  const runs = await Promise.all([
    A.cliAsync(["push", "--repo", A.dir, "--desde-hook"], extra),
    A.cliAsync(["push", "--repo", A.dir, "--desde-hook"], extra),
  ]);
  for (const r of runs) assert.equal(r.status, 0, r.stdout + r.stderr);

  const all = A.syncAll().sort((x, y) => toMs(x.inicio) - toMs(y.inicio));
  assert.ok(all.length >= 1 && all.length <= 2, `1 or 2 sync --all calls, saw ${all.length}`);
  for (let i = 1; i < all.length; i++) {
    assert.ok(toMs(all[i - 1].fin) <= toMs(all[i].inicio), "a sync --all started before the previous one ended");
  }
  // Events are `<ISO> <pid> <op> <event> <detail>`: only the lock owner finishes with `ok`.
  const okPids = new Set(readLog(A.logFile).map(l => l.split(" ")).filter(p => p[3] === "ok").map(p => p[1]));
  assert.equal(okPids.size, 1, `a single pid finished the sync, saw ${[...okPids]}`);
});

test("estado with the lock taken and pending=push: reports both and leaves them on disk", SLOW, async () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  const taken = lock.tomarCandado(A.gitDir, { op: "push" });
  assert.equal(taken.ok, true);
  lock.marcarPendiente(A.gitDir, "push");
  const statusBefore = git(A.dir, ["status", "--porcelain"]);
  try {
    const r = A.cli(["estado", "--repo", A.dir]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const state = JSON.parse(r.stdout);
    assert.ok(state.candado, "estado reports the lock owner");
    assert.equal(state.candado.pid, process.pid);
    assert.ok(JSON.stringify(state.pendiente).includes("push"), `estado reports pending=push: ${JSON.stringify(state.pendiente)}`);

    assert.ok(lock.verCandado(A.gitDir), "the lock is still on disk");
    assert.ok(JSON.stringify(lock.verPendiente(A.gitDir)).includes("push"), "the pending mark is still on disk");
    assert.equal(git(A.dir, ["status", "--porcelain"]), statusBefore, "estado did not touch the working tree");
  } finally {
    taken.soltar();
    lock.tomarPendiente(A.gitDir);
  }
});

// ---- instalar ----

test("instalar twice: each .gitattributes line once, and the driver is configured", SLOW, async () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  A.install();
  const lines = fs.readFileSync(path.join(A.dir, ".gitattributes"), "utf8").split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  assert.equal(lines.filter(l => l === "* -text").length, 1);
  assert.equal(lines.filter(l => l === ".engram/manifest.json merge=engram-manifest").length, 1);
  const driver = git(A.dir, ["config", "--get", "merge.engram-manifest.driver"]).trim();
  assert.match(driver, /merge-manifest/);
});

test("instalar with gh reporting PUBLIC: exit 1, no .gitattributes, no driver key", SLOW, async () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  const r = A.cli(["instalar", "--repo", A.dir], { ENGRAM_FALSO_GH_VISIBILIDAD: "PUBLIC" });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(fs.existsSync(path.join(A.dir, ".gitattributes")), false);
  assert.equal(gitStatus(A.dir, ["config", "--get", "merge.engram-manifest.driver"]).status, 1, "driver key must not exist");
  // Control: the same CLI on a PRIVATE repo does install, so the exit 1 above is the visibility guard.
  const B = makeActor(remote, "b");
  const ok = B.cli(["instalar", "--repo", B.dir]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.equal(fs.existsSync(path.join(B.dir, ".gitattributes")), true);
});

// ---- argv ----

test("push --repo without a value and pull --motivo clear exit 2", () => {
  const noValue = spawnSync(process.execPath, [CLI, "push", "--repo"], { cwd: TMP, encoding: "utf8", timeout: 60000 });
  assert.equal(noValue.status, 2, noValue.stdout + noValue.stderr);
  const wrongFlag = spawnSync(process.execPath, [CLI, "pull", "--motivo", "clear"], { cwd: TMP, encoding: "utf8", timeout: 60000 });
  assert.equal(wrongFlag.status, 2, wrongFlag.stdout + wrongFlag.stderr);
});

// ---- real binary (runbook R2) ----

test("real engram binary: a memory saved in A is found in B after push and pull", SLOW, async t => {
  const realBin = process.env.ENGRAM_REAL_BIN;
  if (!realBin) return t.skip("ENGRAM_REAL_BIN is not set");
  // The fake base chunk is not gzip: the real binary rejects it on import ("gzip: invalid header").
  const remote = makeRemote({ baseChunk: false });
  const A = makeActor(remote, "a");
  const B = makeActor(remote, "b");
  const real = { ENGRAM_BIN: realBin };
  // Every call carries the actor's ENGRAM_DATA_DIR: the real binary never opens ~/.engram. The cwd is
  // outside the sync repo, as a real session saves from its own project: a save made inside the repo
  // ties it to that project and 3.7.2 then refuses `sync --import` there ("history under ...").
  const engramReal = (actor, args) =>
    spawnSync(realBin, args, { cwd: path.dirname(actor.dir), encoding: "utf8", env: actor.env(real), timeout: 180000 });
  for (const actor of [A, B]) {
    const r = actor.cli(["instalar", "--repo", actor.dir], real);
    assert.equal(r.status, 0, r.stdout + r.stderr);
  }
  git(B.dir, ["add", ".gitattributes"]);
  git(B.dir, ["commit", "-m", "chore: gitattributes in B"]);

  const marca = `f04real${Date.now()}`;
  const saved = engramReal(A, ["save", `f04 real ${marca}`, `test memory ${marca}`, "--project", "f04-real"]);
  assert.equal(saved.status, 0, saved.stdout + saved.stderr);

  const pushed = A.cli(["push", "--repo", A.dir], real);
  assert.equal(pushed.status, 0, pushed.stdout + pushed.stderr);
  assert.equal(remoteManifestIds(remote).length, 1, "A's push leaves one chunk in the remote");

  const pulled = B.cli(["pull", "--repo", B.dir], real);
  assert.equal(pulled.status, 0, pulled.stdout + pulled.stderr);
  const found = engramReal(B, ["search", marca, "--project", "f04-real"]);
  assert.equal(found.status, 0, found.stdout + found.stderr);
  assert.ok(found.stdout.includes(marca), `B finds A's memory: ${found.stdout}`);
});
