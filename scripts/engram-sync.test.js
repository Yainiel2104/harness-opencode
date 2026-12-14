#!/usr/bin/env node
// Tests for scripts/engram-sync.js: the gate, the argv parser, the dirty tree of a dead run, the
// lost lock between steps and every failure of the step table that the fake can simulate. Real
// git repos (one bare remote, two clones) live in os.tmpdir(); engram and gh are the fakes.
// Never touches ~/engram-memoria, ~/.engram or GitHub.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");

const ROOT = path.join(__dirname, "..");
const CLI = path.join(ROOT, "scripts", "engram-sync.js");
const FALSO = path.join(ROOT, "scripts", "fixtures", "engram-falso.js");
const lock = require(path.join(ROOT, "scripts", "engram-sync-lock.js"));
const cli = require(CLI);

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "engram-sync-cli-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

let seq = 0;
const newDir = prefix => {
  const dir = path.join(TMP, `${prefix}-${++seq}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" };
function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", env: GIT_ENV });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed (${r.status}): ${r.stderr}`);
  return r.stdout;
}
const gitStatus = (cwd, args) => spawnSync("git", args, { cwd, encoding: "utf8", env: GIT_ENV });

const GH_FALSO = path.join(TMP, "gh-falso.js");
fs.writeFileSync(GH_FALSO, 'process.stdout.write((process.env.ENGRAM_FALSO_GH_VISIBILIDAD || "PRIVATE") + "\\n");\n');

const BASE_CHUNK = "9da31b0c";
function makeRemote() {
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
    JSON.stringify({ version: 2, chunks: [{ id: BASE_CHUNK, created_at: "2026-11-01T00:00:00Z" }] }, null, 2) + "\n"
  );
  fs.writeFileSync(path.join(seed, ".engram", "chunks", `${BASE_CHUNK}.jsonl.gz`), "base-chunk");
  git(seed, ["add", "-A"]);
  git(seed, ["commit", "-m", "seed"]);
  git(seed, ["remote", "add", "origin", remote]);
  git(seed, ["push", "origin", "master"]);
  return remote;
}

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
    name, base, dir, dataDir, registro, logFile, gitDir: path.join(dir, ".git"), env,
    cli: (args, extra = {}) => spawnSync(process.execPath, [CLI, ...args], { cwd: base, encoding: "utf8", env: env(extra), timeout: 180000 }),
    calls: () => readRegistro(registro),
    syncAll: () => readRegistro(registro).filter(c => isSync(c, "--all")),
    syncImport: () => readRegistro(registro).filter(c => isSync(c, "--import")),
    manifestIds: () => JSON.parse(fs.readFileSync(path.join(dir, ".engram", "manifest.json"), "utf8")).chunks.map(c => c.id),
    log: () => readLines(logFile),
    install: (extra = {}) => {
      const r = actor.cli(["instalar", "--repo", dir], extra);
      assert.equal(r.status, 0, `instalar failed: ${r.stdout}${r.stderr}`);
    },
    // What the repo looks like when the run starts: `.gitattributes` already committed.
    commitAttributes: () => {
      git(dir, ["add", ".gitattributes"]);
      git(dir, ["commit", "-m", "chore: gitattributes"]);
    },
  };
  return actor;
}

function readRegistro(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).flatMap(line => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function runAsync(args, cwd, env) {
  return new Promise(resolve => {
    const child = require("node:child_process").spawn(process.execPath, [CLI, ...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", d => { stdout += d; });
    child.stderr.on("data", d => { stderr += d; });
    child.on("close", status => resolve({ status, stdout, stderr }));
  });
}
const readLines = file => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean) : []);
const isSync = (call, flag) => Array.isArray(call.args) && call.args.includes("sync") && call.args.includes(flag);
const commitCount = dir => Number(git(dir, ["rev-list", "--count", "HEAD"]).trim());
const eventOf = line => line.split(" ")[3];
const lockIsFree = dir => lock.verCandado(dir) === null;

// Runs `fn` with ENGRAM_* env vars set, and restores the previous values after it settles: with an
// async `fn` (the CLI awaits `engram version`) restoring on return would undo them too early.
async function withEnv(vars, fn) {
  const previos = {};
  for (const clave of Object.keys(vars)) {
    previos[clave] = process.env[clave];
    if (vars[clave] === undefined) delete process.env[clave];
    else process.env[clave] = vars[clave];
  }
  try {
    return await fn();
  } finally {
    for (const clave of Object.keys(previos)) {
      if (previos[clave] === undefined) delete process.env[clave];
      else process.env[clave] = previos[clave];
    }
  }
}

// ---- gate ----

test("listo: the five conditions, each with its own reason", async () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");

  const sinGit = await cli.listo({ repo: path.join(TMP, "no-existe"), bin: FALSO, dataDir: A.dataDir });
  assert.deepEqual(sinGit, { ok: false, motivo: "sin-git" });

  const sinAtributos = await cli.listo({ repo: A.dir, bin: FALSO, dataDir: A.dataDir });
  assert.deepEqual(sinAtributos, { ok: false, motivo: "sin-gitattributes" });

  A.install();
  const sinDriver = await withEnv({ ENGRAM_BIN: FALSO }, () => {
    git(A.dir, ["config", "--unset", "merge.engram-manifest.driver"]);
    return cli.listo({ repo: A.dir, bin: FALSO, dataDir: A.dataDir });
  });
  assert.deepEqual(sinDriver, { ok: false, motivo: "sin-driver" });

  A.install();
  const sinInstancia = await cli.listo({ repo: A.dir, bin: FALSO, dataDir: newDir("data-vacia") });
  assert.deepEqual(sinInstancia, { ok: false, motivo: "sin-instance-id" });

  const conTodo = await withEnv({ ENGRAM_BIN: FALSO }, () => cli.listo({ repo: A.dir, bin: FALSO, dataDir: A.dataDir }));
  assert.deepEqual(conTodo, { ok: true });

  const viejo = await withEnv({ ENGRAM_FALSO_VERSION: "1.16.1" }, () => cli.listo({ repo: A.dir, bin: FALSO, dataDir: A.dataDir }));
  assert.deepEqual(viejo, { ok: false, motivo: "engram-viejo" });

  const apagado = await withEnv({ ENGRAM_SYNC_DISABLE: "1" }, () => cli.listo({ repo: A.dir, bin: FALSO, dataDir: A.dataDir }));
  assert.deepEqual(apagado, { ok: false, motivo: "deshabilitado" });

  const sinBin = await cli.listo({ repo: A.dir, bin: path.join(TMP, "no-existe-engram.exe"), dataDir: A.dataDir });
  assert.deepEqual(sinBin, { ok: false, motivo: "engram" });

});

test("requiring the CLI does nothing: the module exports the entry points and no fake call happens", () => {
  assert.equal(typeof cli.push, "function");
  assert.equal(typeof cli.pull, "function");
  assert.equal(typeof cli.estado, "function");
  assert.equal(typeof cli.instalar, "function");
  assert.equal(typeof cli.listo, "function");
  assert.equal(typeof cli.resolverBin, "function");
});

// ---- I6: a timeout kills the whole tree of the child ----

test("I6: correr returns rc, stdout and stderr of a child that ends", async () => {
  const r = await cli.correr(process.execPath, ["-e", "process.stdout.write('hola');process.stderr.write('chau');process.exit(7)"], { timeout: 20000 });
  assert.equal(r.rc, 7);
  assert.equal(r.stdout, "hola");
  assert.equal(r.stderr, "chau");
  assert.equal(r.enoent, false);
  assert.equal(r.timedOut, false);
  assert.equal(r.error, null);
});

test("I6: a child that reads stdin to EOF ends at once", async () => {
  const empezado = Date.now();
  const r = await cli.correr(process.execPath, ["-e", "process.stdin.on('data',()=>{});process.stdin.on('end',()=>process.exit(0))"], { timeout: 5000 });
  const tardanza = Date.now() - empezado;
  assert.equal(r.rc, 0);
  assert.equal(r.timedOut, false);
  assert.ok(tardanza < 3000, "volvió en " + tardanza + " ms");
});

test("I6: a timeout kills the whole tree: the grandchild never writes its file", async () => {
  const repo = newDir("i6-repo");
  git(repo, ["init", "--initial-branch=master"]);
  const nieto = path.join(repo, "nieto.js");
  const fin = path.join(newDir("i6-fin"), "fin.txt");
  fs.writeFileSync(
    nieto,
    "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 8000);\nrequire('node:fs').writeFileSync(process.argv[2], 'x');\n"
  );
  // git is the middleman, as in production: with a node middleman libuv closes its job and the
  // grandchild dies too with spawnSync, so the test would not bite.
  const ruta = r => r.replace(/\\/g, "/");
  const alias = 'alias.lento=!"' + ruta(process.execPath) + '" "' + ruta(nieto) + '" "' + ruta(fin) + '"';
  const empezado = Date.now();
  const r = await cli.correr("git", ["-c", alias, "lento"], { cwd: repo, timeout: 500 });
  const tardanza = Date.now() - empezado;
  assert.equal(r.timedOut, true);
  assert.ok(tardanza < 6000, "volvió en " + tardanza + " ms, sin esperar al nieto");
  const limite = Date.now() + 10000;
  while (Date.now() < limite) {
    assert.equal(fs.existsSync(fin), false, "el nieto escribió su archivo después del timeout");
    await sleep(250);
  }
});

test("I6: the CLI process ends right after estado", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  const empezado = Date.now();
  const r = A.cli(["estado", "--repo", A.dir]);
  const tardanza = Date.now() - empezado;
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(tardanza < 15000, "el proceso del CLI tardó " + tardanza + " ms en terminar");
});

// ---- push / pull ----

test("push uploads the new chunk and pull brings it with sync --import, never sync --all", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  const B = makeActor(remote, "b");
  A.install();
  B.install();
  B.commitAttributes();

  const pushed = A.cli(["push", "--repo", A.dir]);
  assert.equal(pushed.status, 0, pushed.stdout + pushed.stderr);
  assert.equal(lockIsFree(A.gitDir), true, "the lock is released");
  const chunkA = A.manifestIds().find(id => id !== BASE_CHUNK);
  assert.ok(chunkA, "A exported a chunk");
  assert.ok(git(remote, ["show", "master:.engram/manifest.json"]).includes(chunkA));

  const pulled = B.cli(["pull", "--repo", B.dir]);
  assert.equal(pulled.status, 0, pulled.stdout + pulled.stderr);
  assert.equal(lockIsFree(B.gitDir), true);
  assert.ok(fs.existsSync(path.join(B.dir, ".engram", "chunks", `${chunkA}.jsonl.gz`)), "B has A's chunk");
  assert.ok(B.syncImport().length >= 1, "pull imports");
  assert.equal(B.syncAll().length, 0, "pull never exports");
});

test("a dirty .engram of a dead run is committed before the pull, and the chunk goes up", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  // What a run killed in step 5 leaves behind: an untracked chunk and a modified manifest.
  const exportado = spawnSync(process.execPath, [FALSO, "sync", "--all"], { cwd: A.dir, encoding: "utf8", env: A.env() });
  assert.equal(exportado.status, 0, exportado.stderr);
  assert.match(git(A.dir, ["status", "--porcelain"]), /\.engram/);

  const pushed = A.cli(["push", "--repo", A.dir]);
  assert.equal(pushed.status, 0, pushed.stdout + pushed.stderr);
  assert.equal(gitStatus(A.dir, ["status", "--porcelain", "--", ".engram", ".gitattributes"]).stdout.trim(), "");
  const asuntos = git(remote, ["log", "--format=%s", "master"]).split(/\r?\n/).filter(Boolean);
  assert.ok(asuntos.some(a => /^chore\(engram\): sync pendiente /.test(a)), `saw ${asuntos}`);
  assert.ok(asuntos.some(a => /^chore\(engram\): sync /.test(a)), `saw ${asuntos}`);
});

// ---- C1 / I1: the tree and the index of an earlier run ----

test("C1: instalar keeps a real change of .gitignore", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  fs.appendFileSync(path.join(A.dir, ".gitignore"), "*.tmp\n");

  A.install();

  assert.ok(fs.readFileSync(path.join(A.dir, ".gitignore"), "utf8").includes("*.tmp"), "the real change is still there");
  assert.match(git(A.dir, ["diff", "--ignore-cr-at-eol", "--name-only"]), /\.gitignore/, "it is still a real change");
});

test("C1: a real uncommitted change outside .engram makes push fail in the open", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  A.commitAttributes();
  fs.appendFileSync(path.join(A.dir, ".gitignore"), "*.tmp\n");

  const r = A.cli(["push", "--repo", A.dir]);

  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(A.log().some(l => /error arbol-sucio$/.test(l)), A.log().join("\n"));
  assert.match(r.stderr, /engram-sync: error arbol-sucio/);
  assert.ok(fs.readFileSync(path.join(A.dir, ".gitignore"), "utf8").includes("*.tmp"), "the change is not hidden");
  assert.equal(git(A.dir, ["stash", "list"]).trim(), "", "no stash");
  assert.equal(fs.existsSync(path.join(A.gitDir, "rebase-merge")), false, "no half rebase");
  assert.equal(fs.existsSync(path.join(A.gitDir, "rebase-apply")), false, "no half rebase");
  assert.equal(lockIsFree(A.gitDir), true);
});

test("C1: a manifest staged with only CRLF is restored and not committed", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  A.commitAttributes();
  const primero = A.cli(["push", "--repo", A.dir]);
  assert.equal(primero.status, 0, primero.stdout + primero.stderr);
  const antes = commitCount(A.dir);

  const rutaManifest = path.join(A.dir, ".engram", "manifest.json");
  fs.writeFileSync(rutaManifest, fs.readFileSync(rutaManifest, "utf8").replace(/\n/g, "\r\n"));
  git(A.dir, ["add", "--", ".engram/manifest.json"]);
  assert.match(gitStatus(A.dir, ["status", "--porcelain"]).stdout, /^M /m, "the manifest is staged");

  const r = A.cli(["push", "--repo", A.dir], { ENGRAM_FALSO_NADA: "1" });

  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(commitCount(A.dir), antes, "a line-ending change makes no commit");
  const asuntos = git(A.dir, ["log", "--format=%s", "-n", "3"]).split(/\r?\n/).filter(Boolean);
  assert.equal(asuntos.some(a => /^chore\(engram\): sync pendiente /.test(a)), false, "saw " + asuntos);
  assert.equal(gitStatus(A.dir, ["status", "--porcelain"]).stdout.trim(), "", "the tree is clean");
});

test("C1: a .gitignore checked out in CRLF before instalar does not jam the push when the other PC changes it", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  const B = makeActor(remote, "b");
  A.install();
  B.install();
  B.commitAttributes();

  // B changes .gitignore for real and pushes it while A still has it in CRLF from the clone.
  fs.appendFileSync(path.join(B.dir, ".gitignore"), "*.bak\n");
  git(B.dir, ["add", "--", ".gitignore"]);
  git(B.dir, ["commit", "-m", "chore: ignore *.bak"]);
  const pushB = B.cli(["push", "--repo", B.dir]);
  assert.equal(pushB.status, 0, pushB.stdout + pushB.stderr);

  const pushA = A.cli(["push", "--repo", A.dir]);
  assert.equal(pushA.status, 0, pushA.stdout + pushA.stderr);
  assert.equal(git(A.dir, ["stash", "list"]).trim(), "", "no stash was left");
  assert.equal(gitStatus(A.dir, ["status", "--porcelain"]).stdout.includes("UU "), false, "no conflict marks");
  assert.ok(fs.readFileSync(path.join(A.dir, ".gitignore"), "utf8").includes("*.bak"), "A has B's line");

  const idsRemoto = JSON.parse(git(remote, ["show", "master:.engram/manifest.json"])).chunks.map(c => c.id);
  const idsA = A.manifestIds();
  assert.ok(idsA.every(id => idsRemoto.includes(id)), "the remote has A's chunk: " + idsRemoto);
  assert.ok(idsRemoto.length >= 3, "the remote has the chunk of A and the one of B: " + idsRemoto);

  const otraVez = A.cli(["push", "--repo", A.dir]);
  assert.equal(otraVez.status, 0, otraVez.stdout + otraVez.stderr);
});

test("I1: a staged chunk of a dead run is committed by step 2 of the next pull", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  A.commitAttributes();
  // A run killed after its `git add`: the chunk and the manifest are staged, not committed.
  const exportado = spawnSync(process.execPath, [FALSO, "sync", "--all"], { cwd: A.dir, encoding: "utf8", env: A.env() });
  assert.equal(exportado.status, 0, exportado.stderr);
  git(A.dir, ["add", "--", ".engram"]);
  assert.match(gitStatus(A.dir, ["status", "--porcelain", "--", ".engram"]).stdout, /^A {2}/m, "the chunk is staged");
  const antes = commitCount(A.dir);

  const r = A.cli(["pull", "--repo", A.dir]);

  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(commitCount(A.dir), antes + 1, "one new commit");
  assert.match(git(A.dir, ["log", "--format=%s", "-n", "1"]), /^chore\(engram\): sync pendiente /);
  assert.equal(gitStatus(A.dir, ["status", "--porcelain", "--", ".engram"]).stdout.trim(), "", "nothing left staged");
});

// ---- C2: a commit of an earlier run goes up ----

test("C2: a commit whose push failed goes up with the next push even with nothing new", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  A.commitAttributes();
  git(A.dir, ["push"]);
  // A is installed and level with the remote before the failing push.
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

test("C2: a dead run's chunk plus Nothing new is committed and pushed", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  A.commitAttributes();
  const exportado = spawnSync(process.execPath, [FALSO, "sync", "--all"], { cwd: A.dir, encoding: "utf8", env: A.env() });
  assert.equal(exportado.status, 0, exportado.stderr);
  const chunk = A.manifestIds().find(id => id !== BASE_CHUNK);
  assert.ok(chunk, "the fake wrote a chunk");
  assert.match(gitStatus(A.dir, ["status", "--porcelain", "--", ".engram"]).stdout, /\.engram/, "the chunk is uncommitted");

  const r = A.cli(["push", "--repo", A.dir], { ENGRAM_FALSO_NADA: "1" });

  assert.equal(r.status, 0, r.stdout + r.stderr);
  const idsRemoto = JSON.parse(git(remote, ["show", "master:.engram/manifest.json"])).chunks.map(c => c.id);
  assert.ok(idsRemoto.includes(chunk), "the remote manifest has the chunk: " + idsRemoto);
  assert.ok(git(remote, ["ls-tree", "-r", "--name-only", "master"]).includes(`.engram/chunks/${chunk}.jsonl.gz`), "the remote has the chunk file");
});

test("C2: nothing ahead and nothing new leaves the remote alone", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  A.commitAttributes();
  git(A.dir, ["push"]);
  git(A.dir, ["config", "remote.origin.pushurl", path.join(TMP, "pushurl-que-no-existe.git")]);
  const trace = path.join(TMP, `git-trace-${++seq}.log`);

  const r = A.cli(["push", "--repo", A.dir], { ENGRAM_FALSO_NADA: "1", GIT_TRACE: trace });

  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /nada nuevo/);
  const intentos = fs.readFileSync(trace, "utf8").split(/\r?\n/).filter(l => /built-in: git push\b/.test(l));
  assert.equal(intentos.length, 0, "no git push at all: " + intentos.join("\n"));
});

// ---- the owner checks it still holds the lock ----

test("lost lock: replacing owner.json during sync --all ends with exit 1, no commit, no push, other owner intact", async () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  A.commitAttributes();
  git(A.dir, ["push"]);
  const cloneBefore = commitCount(A.dir);
  const remoteBefore = git(remote, ["rev-list", "--count", "master"]).trim();
  assert.equal(cloneBefore, Number(remoteBefore), "starts even");

  // The fake opens the gate in its `sync --all` (step 5): the lock is replaced in the middle of the
  // run and the next owner check is the one before step 6, not the one that takes the lock.
  const puerta = path.join(TMP, `puerta-${++seq}`);
  const run = runAsync(["push", "--repo", A.dir], A.base, A.env({ ENGRAM_FALSO_ESPERA_ARCHIVO: puerta }));
  const rutaDueno = path.join(A.gitDir, "engram-sync.lock", "owner.json");
  const limite = Date.now() + 30000;
  while (Date.now() < limite && !fs.existsSync(`${puerta}.esperando`)) await sleep(25);
  assert.ok(fs.existsSync(`${puerta}.esperando`), "the push is at its sync --all");
  const intrometido = { pid: 999999, startedAt: Date.now(), op: "push" };
  fs.writeFileSync(rutaDueno, JSON.stringify(intrometido));
  fs.writeFileSync(puerta, "");

  const resultado = await run;
  assert.equal(resultado.status, 1, resultado.stdout + resultado.stderr);
  assert.equal(A.log().some(l => l.includes("error candado-perdido")), true, A.log().join("\n"));

  assert.equal(commitCount(A.dir), cloneBefore, "no commit was made");
  assert.equal(git(remote, ["rev-list", "--count", "master"]).trim(), remoteBefore, "nothing was pushed");
  assert.deepEqual(JSON.parse(fs.readFileSync(rutaDueno, "utf8")), intrometido);
  fs.rmSync(path.join(A.gitDir, "engram-sync.lock"), { recursive: true, force: true });
});

// ---- failures of the step table ----

test("sync --import and sync --all failing exit 1 and leave the lock free", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  A.commitAttributes();

  const importRoto = A.cli(["push", "--repo", A.dir], { ENGRAM_FALSO_FALLA_IMPORT: "1" });
  assert.equal(importRoto.status, 1, importRoto.stdout + importRoto.stderr);
  assert.equal(lockIsFree(A.gitDir), true);
  assert.equal(A.syncAll().length, 0, "a failed import does not export");
  const logImport = A.log();
  assert.match(logImport.at(-1), /error import$/);
  assert.equal(eventOf(logImport.at(-2)), "engram");
  assert.match(logImport.at(-2), /engram: sync --import failed$/);

  const allRoto = A.cli(["push", "--repo", A.dir], { ENGRAM_FALSO_FALLA_ALL: "1" });
  assert.equal(allRoto.status, 1, allRoto.stdout + allRoto.stderr);
  assert.equal(lockIsFree(A.gitDir), true);
  const logAll = A.log();
  const ultima = logAll.at(-1);
  assert.equal(eventOf(ultima), "error");
  assert.match(ultima, /error all$/);
  assert.equal(eventOf(logAll.at(-2)), "engram");
  assert.match(logAll.at(-2), /engram: sync --all failed$/);
});

test("the engram line keeps the last 500 characters of stderr, and a silent failure adds none", () => {
  // A fake whose `sync --import` fails: with 2000 x's and a reason at the end on stderr, or silent.
  const ruidoso = path.join(TMP, "engram-ruidoso.js");
  fs.writeFileSync(ruidoso, [
    'if (process.argv[2] === "version") { process.stdout.write("engram 3.7.2\\n"); process.exit(0); }',
    'if (process.env.ENGRAM_RUIDO !== "mudo") process.stderr.write("x".repeat(2000) + " motivo-final\\n");',
    "process.exit(1);",
  ].join("\n"));
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  A.commitAttributes();

  const ruido = A.cli(["push", "--repo", A.dir], { ENGRAM_BIN: ruidoso });
  assert.equal(ruido.status, 1, ruido.stdout + ruido.stderr);
  const logRuido = A.log();
  assert.match(logRuido.at(-1), /error import$/);
  assert.equal(eventOf(logRuido.at(-2)), "engram");
  const detalle = logRuido.at(-2).split(" ").slice(4).join(" ");
  assert.equal(detalle.length, 500);
  assert.match(detalle, /^x+ motivo-final$/);

  const mudo = A.cli(["push", "--repo", A.dir], { ENGRAM_BIN: ruidoso, ENGRAM_RUIDO: "mudo" });
  assert.equal(mudo.status, 1, mudo.stdout + mudo.stderr);
  const logMudo = A.log();
  assert.match(logMudo.at(-1), /error import$/);
  assert.equal(eventOf(logMudo.at(-2)), "inicio", "a failure without stderr adds no engram line");
});

test("a remote that cannot be reached exits 1 and leaves the lock free", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  A.commitAttributes();
  git(A.dir, ["remote", "set-url", "origin", path.join(TMP, "remoto-que-no-existe.git")]);

  const r = A.cli(["push", "--repo", A.dir]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(lockIsFree(A.gitDir), true);
});

test("ENOENT of ENGRAM_BIN is the gate: hook says omitido and exits 0, manual exits 3", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  const bin = path.join(TMP, "sin-engram.exe");

  const hook = A.cli(["push", "--repo", A.dir, "--desde-hook"], { ENGRAM_BIN: bin });
  assert.equal(hook.status, 0, hook.stdout + hook.stderr);
  assert.equal(A.calls().length, 0, "no engram call at all");
  assert.ok(A.log().some(l => /omitido engram$/.test(l)), A.log().join("\n"));

  const manual = A.cli(["push", "--repo", A.dir], { ENGRAM_BIN: bin });
  assert.equal(manual.status, 3, manual.stdout + manual.stderr);
  assert.equal(lockIsFree(A.gitDir), true);
});

// ---- lock, pending and interval ----

test("lock taken: push --desde-hook exits 0 at once and leaves pending=push", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  const toma = lock.tomarCandado(A.gitDir, { op: "push" });
  assert.equal(toma.ok, true);
  try {
    const empezado = Date.now();
    const r = A.cli(["push", "--repo", A.dir, "--desde-hook"]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(Date.now() - empezado < 10000, "hook mode does not wait");
    assert.equal(lock.verPendiente(A.gitDir), "push");
    assert.equal(A.syncAll().length, 0, "the loser does not sync");
    assert.equal(eventOf(A.log().at(-1)), "pendiente");
  } finally {
    toma.soltar();
    lock.tomarPendiente(A.gitDir);
  }
});

test("interval: a hook push with --motivo clear does nothing right after a good push", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  A.commitAttributes();

  const primero = A.cli(["push", "--repo", A.dir, "--desde-hook", "--motivo", "clear"]);
  assert.equal(primero.status, 0, primero.stdout + primero.stderr);
  const callsAfterFirst = A.calls().length;

  const segundo = A.cli(["push", "--repo", A.dir, "--desde-hook", "--motivo", "clear"]);
  assert.equal(segundo.status, 0, segundo.stdout + segundo.stderr);
  assert.ok(A.log().some(l => /omitido intervalo$/.test(l)), A.log().join("\n"));
  assert.equal(A.calls().length, callsAfterFirst, "no engram call in the interval");

  // A free-form motivo is not the interval: it runs.
  const tercero = A.cli(["push", "--repo", A.dir, "--desde-hook", "--motivo", "clear; rm -rf ~"]);
  assert.equal(tercero.status, 0, tercero.stdout + tercero.stderr);
  assert.ok(A.log().some(l => l.includes("motivo=clear; rm -rf ~")), A.log().join("\n"));
  assert.ok(A.calls().length > callsAfterFirst, "the free-form motivo runs");
});

// ---- estado ----

test("I5: estado leaves .git/index byte for byte", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  A.commitAttributes();
  // A newer mtime makes `git status` want to refresh the entry and write the index back.
  const futuro = new Date(Date.now() + 60000);
  fs.utimesSync(path.join(A.dir, ".gitignore"), futuro, futuro);
  const hash = ruta => crypto.createHash("sha256").update(fs.readFileSync(ruta)).digest("hex");
  const rutaIndice = path.join(A.gitDir, "index");
  const antes = hash(rutaIndice);

  const r = A.cli(["estado", "--repo", A.dir]);

  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout).limpio, true);
  assert.equal(hash(rutaIndice), antes, "estado rewrote .git/index");
});

test("estado does not change anything and reports lock, pending and the last log lines", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  A.install();
  A.commitAttributes();
  const toma = lock.tomarCandado(A.gitDir, { op: "pull" });
  lock.marcarPendiente(A.gitDir, "push");
  const antes = git(A.dir, ["status", "--porcelain"]);
  try {
    const r = A.cli(["estado", "--repo", A.dir]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const datos = JSON.parse(r.stdout);
    assert.equal(datos.candado.pid, process.pid);
    assert.equal(datos.pendiente, "push");
    assert.match(datos.version, /engram 3\.7\.2/);
    assert.equal(datos.instanceId, true);
    assert.equal(datos.limpio, true);
    assert.ok(Array.isArray(datos.log));
    assert.equal(git(A.dir, ["status", "--porcelain"]), antes);
    assert.equal(lock.verPendiente(A.gitDir), "push", "estado did not consume the pending mark");
  } finally {
    toma.soltar();
    lock.tomarPendiente(A.gitDir);
  }
});

// ---- instalar ----

test("instalar with a gh that does not exist warns on stderr and installs anyway", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  const r = A.cli(["instalar", "--repo", A.dir], { ENGRAM_SYNC_GH: path.join(TMP, "gh-no-existe.js") });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /no pude consultar la visibilidad/);
  assert.equal(fs.existsSync(path.join(A.dir, ".gitattributes")), true);
  assert.match(git(A.dir, ["config", "--get", "merge.engram-manifest.driver"]), /merge-manifest %O %A %B/);
  // The driver git will run is `node "<this script>" merge-manifest ...`: calling it by hand works.
  const O = path.join(TMP, "driver-o.json"), Aa = path.join(TMP, "driver-a.json"), B = path.join(TMP, "driver-b.json");
  const base = { version: 2, chunks: [{ id: "aaa11111", created_at: "2026-11-01T00:00:00Z" }] };
  fs.writeFileSync(O, JSON.stringify(base));
  fs.writeFileSync(Aa, JSON.stringify(base));
  fs.writeFileSync(B, JSON.stringify({ version: 2, chunks: [{ id: "bbb22222", created_at: "2026-11-02T00:00:00Z" }] }));
  const merged = A.cli(["merge-manifest", O, Aa, B]);
  assert.equal(merged.status, 0, merged.stdout + merged.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(Aa, "utf8")).chunks.map(c => c.id), ["aaa11111", "bbb22222"]);
});

// ---- argv ----

test("argv: every hostile row of the table has its exit code", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  const run = (args, extra) => A.cli(args, extra);

  assert.equal(run([]).status, 2);
  assert.equal(run(["borrar"]).status, 2);
  assert.equal(run(["PUSH"]).status, 2);
  assert.equal(run(["push", "--repo"]).status, 2);
  assert.equal(run(["push", "--repo", ""]).status, 2);
  assert.equal(run(["push", "--repo", A.dir, "--repo", A.dir]).status, 2);
  assert.equal(run(["push", "--motivo"]).status, 2);
  assert.equal(run(["pull", "--motivo", "clear"]).status, 2);
  assert.equal(run(["push", "--desconocido"]).status, 2);
  assert.equal(run(["push", "--desde-hook=1"]).status, 2);
  assert.equal(run(["merge-manifest", "a", "b"]).status, 2);
  assert.equal(run(["estado", "--motivo", "clear"]).status, 2);
});

test("argv: a missing repo is exit 3 in manual mode and omitido in hook mode; a relative path resolves against the cwd", () => {
  const remote = makeRemote();
  const A = makeActor(remote, "a");
  const inexistente = path.join(TMP, "no-existe");

  const manual = A.cli(["push", "--repo", inexistente]);
  assert.equal(manual.status, 3, manual.stdout + manual.stderr);
  assert.match(manual.stderr, /puerta cerrada: sin-git/);

  const hook = A.cli(["push", "--repo", inexistente, "--desde-hook"]);
  assert.equal(hook.status, 0, hook.stdout + hook.stderr);
  assert.ok(A.log().some(l => /omitido sin-git$/.test(l)), A.log().join("\n"));

  // `--repo repo` from the folder that holds the clone.
  A.install();
  A.commitAttributes();
  const relativo = A.cli(["estado", "--repo", "repo"]);
  assert.equal(relativo.status, 0, relativo.stdout + relativo.stderr);
  assert.equal(JSON.parse(relativo.stdout).repo, A.dir);
});
