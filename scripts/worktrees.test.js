#!/usr/bin/env node
// Tests for worktrees.js (cleanup report and deletions). Every test builds throwaway git repos in
// os.tmpdir(); the clock, process list and state dir come from env vars. Nothing real is touched.
const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const SCRIPT = path.join(__dirname, "worktrees.js");
const T = 1_700_000_000_000;
const HOUR = 3600 * 1000;
const NOW = T + 1000 * HOUR;
const p = (pid, ppid, name, startedAt, commandLine = "") => ({ pid, ppid, name, startedAt, commandLine });
// Our own panel (pid 20) and a process under it (pid 40) that plays "self".
const SELF_CHAIN = [p(20, 1, "claude.exe", T), p(40, 20, "bash.exe", T + 10)];

const TMP = [];
afterEach(() => { while (TMP.length) fs.rmSync(TMP.pop(), { recursive: true, force: true }); });

function tmpDir(prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  TMP.push(dir);
  return dir;
}
function git(cwd, ...args) {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}
function makeRepo(branch = "main") {
  const repo = tmpDir("wt-repo-");
  git(repo, "init", "-q", "-b", branch);
  fs.writeFileSync(path.join(repo, "a.txt"), "a");
  // Worktrees live inside the repo; ignoring them (and Ragnar's meta) keeps status about real changes.
  fs.writeFileSync(path.join(repo, ".gitignore"), ".worktrees/\n.ragnar/\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "init");
  return repo;
}
function addWorktree(repo, name) {
  const wt = path.join(repo, ".worktrees", name);
  git(repo, "worktree", "add", "-q", "--detach", wt);
  return wt;
}
function gitDirOf(wt) { return git(wt, "rev-parse", "--absolute-git-dir"); }
// Age the worktree's activity files so inactivity is `hours` before NOW.
function setInactive(wt, hours) {
  const when = new Date(NOW - hours * HOUR);
  const dir = gitDirOf(wt);
  for (const rel of ["index", "HEAD", path.join("logs", "HEAD")]) {
    const file = path.join(dir, rel);
    if (fs.existsSync(file)) fs.utimesSync(file, when, when);
  }
}
function setup(processes = SELF_CHAIN) {
  const state = tmpDir("wt-state-");
  const procFile = path.join(state, "procesos.json");
  fs.writeFileSync(procFile, JSON.stringify(processes));
  return {
    state,
    env: {
      WORKTREES_STATE_DIR: state, WORKTREES_AHORA_MS: String(NOW), CLAUDE_PROCESOS_JSON: procFile,
      CLAUDE_PANEL_SELF_PID: "40", WORKTREES_REPOS_FILE: path.join(state, "no-existe.json"),
      // Archives land in the throwaway state dir: the suite never writes to Ragnar's real state.
      WORKTREES_RAGNAR_STATE_DIR: path.join(state, "ragnar"),
      // Safety net: a test that forgets to inject a fake Ragnar gets a failing call, never the real binary.
      RAGNAR_BIN: path.join(state, "ragnar-inexistente.js"),
    },
    writeProcs(list) { fs.writeFileSync(procFile, JSON.stringify(list)); },
  };
}
function run(env, ...args) { return runOpts({}, env, ...args); }
// Same as run(), with extra spawn options (cwd) for the relative-path cases.
function runOpts(opts, env, ...args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    env: { ...process.env, ...env }, encoding: "utf8", ...opts,
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* not JSON */ }
  return { code: r.status, json, stdout: r.stdout, stderr: r.stderr };
}
const norm = (s) => String(s).replace(/\\/g, "/").toLowerCase();
const find = (list, wt) => list.find((e) => norm(e.ruta) === norm(wt));
function limpiar(env, repo, ...extra) {
  const r = run(env, "limpiar", "--repo", repo, ...extra);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  return r.json;
}
function writeRagnarMeta(wt, owner) {
  fs.mkdirSync(path.join(wt, ".ragnar"), { recursive: true });
  fs.writeFileSync(path.join(wt, ".ragnar", "meta.json"), JSON.stringify({ owner }));
}
// Where the archived .ragnar/runs land, inside the throwaway state dir.
const ragnarArchive = (env) => path.join(env.WORKTREES_RAGNAR_STATE_DIR, "archive");

test("limpiar: merged, clean, ownerless worktree idle 30h is borrable; idle 2h is reciente", () => {
  const repo = makeRepo(); const env = setup().env;
  const old = addWorktree(repo, "viejo"); const fresh = addWorktree(repo, "nuevo");
  setInactive(old, 30); setInactive(fresh, 2);
  const report = limpiar(env, repo);
  const borrable = find(report.borrables, old);
  assert.ok(borrable, JSON.stringify(report));
  assert.equal(borrable.ragnar, false);
  assert.equal(borrable.inactivoHoras, 30);
  assert.equal(norm(borrable.repo), norm(repo));
  assert.equal(find(report.conservados, fresh).razon, "reciente");
  assert.equal(find(report.conservados, fresh).inactivoHoras, 2);
  assert.equal(report.aplicado, false);
});

test("limpiar: --horas-inactivo changes the threshold", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "a"); setInactive(wt, 30);
  assert.equal(find(limpiar(env, repo, "--horas-inactivo", "48").conservados, wt).razon, "reciente");
  assert.ok(find(limpiar(env, repo, "--horas-inactivo", "10").borrables, wt));
});

test("limpiar: a new commit is sin-mergear, an untracked file is cambios", () => {
  const repo = makeRepo(); const env = setup().env;
  const ahead = addWorktree(repo, "ahead"); const dirty = addWorktree(repo, "dirty");
  fs.writeFileSync(path.join(ahead, "b.txt"), "b");
  git(ahead, "add", "."); git(ahead, "commit", "-q", "-m", "more");
  fs.writeFileSync(path.join(dirty, "untracked.txt"), "x");
  setInactive(ahead, 30); setInactive(dirty, 30);
  const report = limpiar(env, repo);
  assert.equal(find(report.conservados, ahead).razon, "sin-mergear");
  assert.equal(find(report.conservados, dirty).razon, "cambios");
  assert.equal(report.borrables.length, 0);
});

test("limpiar: no main/master branch is sin-rama-principal; master is accepted", () => {
  const repoTrunk = makeRepo("trunk"); const wt1 = addWorktree(repoTrunk, "a");
  const repoMaster = makeRepo("master"); const wt2 = addWorktree(repoMaster, "a");
  setInactive(wt1, 30); setInactive(wt2, 30);
  const env = setup().env;
  assert.equal(find(limpiar(env, repoTrunk).conservados, wt1).razon, "sin-rama-principal");
  assert.ok(find(limpiar(env, repoMaster).borrables, wt2));
});

test("limpiar: .ragnar/meta.json of a live foreign or own panel is dueno-vivo; a dead owner does not block", () => {
  const repo = makeRepo();
  const s = setup([...SELF_CHAIN, p(90, 1, "claude.exe", T + 5000)]);
  const foreign = addWorktree(repo, "ajeno"); const dead = addWorktree(repo, "muerto"); const mine = addWorktree(repo, "propio");
  writeRagnarMeta(foreign, { pid: 90, startedAt: T + 5000 });
  writeRagnarMeta(dead, { pid: 77, startedAt: T + 1 });
  writeRagnarMeta(mine, { pid: 20, startedAt: T });
  for (const wt of [foreign, dead, mine]) setInactive(wt, 30);
  const report = limpiar(s.env, repo);
  assert.equal(find(report.conservados, foreign).razon, "dueno-vivo");
  assert.equal(find(report.conservados, mine).razon, "dueno-vivo");
  assert.ok(find(report.borrables, dead));
});

test("limpiar: a Ragnar meta.json owner is honored and marks the borrable as ragnar", () => {
  const repo = makeRepo();
  const s = setup([...SELF_CHAIN, p(90, 1, "claude.exe", T + 5000)]);
  const live = addWorktree(repo, "r-vivo"); const gone = addWorktree(repo, "r-huerfano");
  writeRagnarMeta(live, { pid: 90, startedAt: T + 5000 });
  writeRagnarMeta(gone, null);
  setInactive(live, 30); setInactive(gone, 30);
  const report = limpiar(s.env, repo);
  assert.equal(find(report.conservados, live).razon, "dueno-vivo");
  assert.equal(find(report.borrables, gone).ragnar, true);
});

test("limpiar: a process mentioning the path with backslashes is proceso-vivo; our own chain is ignored", () => {
  const repo = makeRepo();
  const busy = addWorktree(repo, "busy"); const quiet = addWorktree(repo, "quiet");
  setInactive(busy, 30); setInactive(quiet, 30);
  const s = setup([
    p(20, 1, "claude.exe", T),
    // self's own command line mentions quiet: it must not count against it.
    p(40, 20, "bash.exe", T + 10, `node worktrees.js --worktree ${quiet}`),
    p(55, 1, "node.exe", T + 20, `node server.js --root "${busy.replace(/\//g, "\\").toUpperCase()}"`),
  ]);
  const report = limpiar(s.env, repo);
  assert.equal(find(report.conservados, busy).razon, "proceso-vivo");
  assert.ok(find(report.borrables, quiet));
});

test("limpiar: locked is bloqueado; a hand-deleted folder is carpeta-borrada and git metadata is never cleaned up", () => {
  const repo = makeRepo(); const env = setup().env;
  const locked = addWorktree(repo, "locked"); const gone = addWorktree(repo, "gone");
  git(repo, "worktree", "lock", locked);
  setInactive(locked, 30);
  fs.rmSync(gone, { recursive: true, force: true });
  const report = limpiar(env, repo);
  assert.equal(find(report.conservados, locked).razon, "bloqueado");
  assert.equal(find(report.conservados, gone).razon, "carpeta-borrada");
  assert.ok(fs.existsSync(path.join(repo, ".git", "worktrees", "gone")), "worktree metadata must survive");
});

test("limpiar: the main checkout never appears and nothing is deleted", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "a"); setInactive(wt, 30);
  const report = limpiar(env, repo);
  const all = [...report.borrables, ...report.conservados].map((e) => norm(e.ruta));
  assert.ok(!all.includes(norm(repo)));
  assert.equal(all.length, 1);
  assert.ok(fs.existsSync(path.join(wt, "a.txt")));
});

test("limpiar: worktrees in group folders are found", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = path.join(repo, ".worktrees", "vcv-f1", "KAINET");
  git(repo, "worktree", "add", "-q", "--detach", wt);
  setInactive(wt, 50);
  const entry = find(limpiar(env, repo).borrables, wt);
  assert.ok(entry);
  assert.equal(entry.inactivoHoras, 50);
});

test("limpiar: inspecting a worktree does not reset its inactivity (git status takes no optional locks)", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "a"); setInactive(wt, 30);
  limpiar(env, repo);
  assert.equal(find(limpiar(env, repo).borrables, wt).inactivoHoras, 30);
});

test("limpiar: lock held 10 min ago is omitido; lock from 3h ago is retaken and released", () => {
  const repo = makeRepo(); const s = setup();
  const lock = path.join(s.state, "worktrees-limpieza.lock");
  fs.mkdirSync(lock);
  fs.utimesSync(lock, new Date(NOW - 10 * 60 * 1000), new Date(NOW - 10 * 60 * 1000));
  const skipped = run(s.env, "limpiar", "--repo", repo);
  assert.equal(skipped.code, 0);
  assert.deepEqual(skipped.json, { omitido: "otra limpieza en curso" });
  assert.ok(fs.existsSync(lock), "a lock we did not take stays");
  fs.utimesSync(lock, new Date(NOW - 3 * HOUR), new Date(NOW - 3 * HOUR));
  const ran = run(s.env, "limpiar", "--repo", repo);
  assert.equal(ran.code, 0);
  assert.equal(ran.json.aplicado, false);
  assert.ok(!fs.existsSync(lock), "lock released in finally");
});

test("limpiar: a missing repo goes to errores and the others are still processed", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "a"); setInactive(wt, 30);
  const missing = path.join(os.tmpdir(), "wt-no-existe-" + process.pid);
  const r = run(env, "limpiar", "--repo", missing, "--repo", repo);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.errores.length, 1);
  assert.equal(norm(r.json.errores[0].ruta), norm(missing));
  assert.ok(r.json.errores[0].error);
  assert.ok(find(r.json.borrables, wt));
});

test("limpiar: repos come from WORKTREES_REPOS_FILE; none at all is exit 2", () => {
  const repo = makeRepo(); const s = setup();
  const none = run(s.env, "limpiar");
  assert.equal(none.code, 2);
  const reposFile = path.join(s.state, "repos.json");
  fs.writeFileSync(reposFile, JSON.stringify([repo]));
  const wt = addWorktree(repo, "a"); setInactive(wt, 30);
  const r = run({ ...s.env, WORKTREES_REPOS_FILE: reposFile }, "limpiar");
  assert.equal(r.code, 0, r.stderr);
  assert.ok(find(r.json.borrables, wt));
});

test("limpiar: writes the report to --informe (default <state>/worktrees-limpieza.json) atomically", () => {
  const repo = makeRepo(); const s = setup();
  const wt = addWorktree(repo, "a"); setInactive(wt, 30);
  const out = limpiar(s.env, repo);
  const saved = JSON.parse(fs.readFileSync(path.join(s.state, "worktrees-limpieza.json"), "utf8"));
  assert.deepEqual(saved, out);
  assert.equal(out.fecha, new Date(NOW).toISOString());
  const custom = path.join(s.state, "otro.json");
  limpiar(s.env, repo, "--informe", custom);
  assert.ok(fs.existsSync(custom));
  assert.deepEqual(fs.readdirSync(s.state).filter((f) => f.includes(".tmp")), []);
});

test("limpiar: process list unavailable stops with exit 1 instead of assuming nobody uses the worktrees", () => {
  const repo = makeRepo(); const s = setup();
  fs.writeFileSync(s.env.CLAUDE_PROCESOS_JSON, "not json");
  const r = run(s.env, "limpiar", "--repo", repo);
  assert.equal(r.code, 1);
});

test("cli: dueno and reclamar are gone; unknown subcommand and missing --worktree are exit 2", () => {
  const env = setup().env;
  const wt = path.join(env.WORKTREES_STATE_DIR, "x");
  for (const removed of ["dueno", "reclamar"]) {
    const r = run(env, removed, "--worktree", wt);
    assert.equal(r.code, 2, removed);
    assert.match(r.stderr, new RegExp(`Subcomando desconocido: ${removed}`), removed);
  }
  assert.equal(run(env, "borrar").code, 2);
  assert.equal(run(env, "limpiar", "--worktree").code, 2);
});

// ---- Fix round 1 (F7): unmerged work that used to read as borrable, MSYS paths, surviving mutants ----

const msys = (p) => p.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`);
function commitIn(wt, file = "b.txt") {
  fs.writeFileSync(path.join(wt, file), file);
  git(wt, "add", ".");
  git(wt, "commit", "-q", "-m", `add ${file}`);
  return git(wt, "rev-parse", "HEAD");
}
function setAges(wt, { index, head, log }) {
  const dir = gitDirOf(wt);
  const at = (rel, hours) => { const t = new Date(NOW - hours * HOUR); fs.utimesSync(path.join(dir, rel), t, t); };
  at("index", index); at("HEAD", head); at(path.join("logs", "HEAD"), log);
}
const reason = (report, wt) => (find(report.conservados, wt) || {}).razon;

test("limpiar: an operation in progress in the git-dir is cambios (rebase-merge dir, MERGE_HEAD file)", () => {
  const repo = makeRepo(); const env = setup().env;
  const rebase = addWorktree(repo, "rebase"); const merge = addWorktree(repo, "merge");
  fs.mkdirSync(path.join(gitDirOf(rebase), "rebase-merge"));
  fs.writeFileSync(path.join(gitDirOf(merge), "MERGE_HEAD"), git(merge, "rev-parse", "HEAD") + "\n");
  setInactive(rebase, 30); setInactive(merge, 30);
  const report = limpiar(env, repo);
  assert.equal(reason(report, rebase), "cambios");
  assert.equal(reason(report, merge), "cambios");
  assert.equal(report.borrables.length, 0);
});

test("limpiar: a commit left only in the worktree reflog (checkout --detach main afterwards) is sin-mergear", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "a");
  commitIn(wt);
  git(wt, "checkout", "-q", "--detach", "main");
  setInactive(wt, 30);
  const report = limpiar(env, repo);
  assert.equal(reason(report, wt), "sin-mergear");
  assert.equal(report.borrables.length, 0);
});

test("limpiar: untracked files count even with status.showUntrackedFiles=no in the repo config", () => {
  const repo = makeRepo(); const env = setup().env;
  git(repo, "config", "status.showUntrackedFiles", "no");
  const wt = addWorktree(repo, "a");
  fs.writeFileSync(path.join(wt, "untracked.txt"), "x");
  setInactive(wt, 30);
  assert.equal(reason(limpiar(env, repo), wt), "cambios");
});

test("limpiar: a process with an MSYS path (/c/...) to the worktree is proceso-vivo; another MSYS dir is not", () => {
  const repo = makeRepo();
  const busy = addWorktree(repo, "msys"); const other = addWorktree(repo, "otro");
  setInactive(busy, 30); setInactive(other, 30);
  const s = setup([
    ...SELF_CHAIN,
    p(55, 1, "bash.exe", T + 20, `bash.exe -c "cd \\"${msys(busy)}\\" && npm run dev"`),
    p(56, 1, "bash.exe", T + 21, `bash.exe -c "cd /c/otra/cosa && npm run dev"`),
  ]);
  const report = limpiar(s.env, repo);
  assert.equal(reason(report, busy), "proceso-vivo");
  assert.ok(find(report.borrables, other));
});

test("limpiar: a worktree path with a space is proceso-vivo in Windows-quoted, MSYS-quoted and MSYS backslash-space forms", () => {
  const repo = makeRepo();
  const forms = {
    win: (wt) => `node x.js --root "${wt.replace(/\//g, "\\")}"`,
    msysQuoted: (wt) => `bash.exe -c "cd \\"${msys(wt)}\\" && npm run dev"`,
    msysEscaped: (wt) => `bash.exe -c cd ${msys(wt).replace(/ /g, "\\ ")} && npm run dev`,
  };
  for (const [name, build] of Object.entries(forms)) {
    const wt = addWorktree(repo, `con espacio ${name}`);
    setInactive(wt, 30);
    const s = setup([...SELF_CHAIN, p(55, 1, "bash.exe", T + 20, build(wt))]);
    assert.equal(reason(limpiar(s.env, repo), wt), "proceso-vivo", name);
  }
});

test("limpiar: normal harness flow (commits, then main fast-forwarded to them) is borrable", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "a");
  const sha = commitIn(wt);
  git(repo, "merge", "-q", "--ff-only", sha);
  setInactive(wt, 30);
  assert.ok(find(limpiar(env, repo).borrables, wt));
});

test("limpiar: same flow with merge --no-ff is borrable", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "a");
  const sha = commitIn(wt);
  git(repo, "merge", "-q", "--no-ff", "-m", "merge", sha);
  setInactive(wt, 30);
  assert.ok(find(limpiar(env, repo).borrables, wt));
});

test("limpiar: a reflog commit that lives in another branch, a tag or a remote ref does not block", () => {
  const env = setup().env;
  const cases = {
    rama: (repo, sha) => git(repo, "branch", "otra", sha),
    tag: (repo, sha) => git(repo, "tag", "v1", sha),
    remota: (repo, sha) => git(repo, "update-ref", "refs/remotes/origin/x", sha),
  };
  // A throwaway repo per case: no worktree has to be deleted between cases.
  for (const [name, protect] of Object.entries(cases)) {
    const repo = makeRepo();
    const wt = addWorktree(repo, name);
    const sha = commitIn(wt);
    protect(repo, sha);
    git(wt, "checkout", "-q", "--detach", "main");
    setInactive(wt, 30);
    assert.ok(find(limpiar(env, repo).borrables, wt), name);
  }
});

test("limpiar: amend followed by fast-forward is sin-mergear (the reflog keeps the amended-away commit)", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "a");
  commitIn(wt);
  git(wt, "commit", "-q", "--amend", "-m", "amended");
  git(repo, "merge", "-q", "--ff-only", git(wt, "rev-parse", "HEAD"));
  setInactive(wt, 30);
  assert.equal(reason(limpiar(env, repo), wt), "sin-mergear");
});

test("limpiar: a worktree without logs/HEAD, or with it empty, is not blocked by the reflog check", () => {
  const repo = makeRepo(); const env = setup().env;
  const missing = addWorktree(repo, "falta"); const empty = addWorktree(repo, "vacio");
  fs.rmSync(path.join(gitDirOf(missing), "logs", "HEAD"));
  fs.writeFileSync(path.join(gitDirOf(empty), "logs", "HEAD"), "");
  setInactive(missing, 30); setInactive(empty, 30);
  const report = limpiar(env, repo);
  assert.ok(find(report.borrables, missing), JSON.stringify(report));
  assert.ok(find(report.borrables, empty), JSON.stringify(report));
});

test("limpiar: a git failure on rev-parse --absolute-git-dir inside classify goes to errores, never borrables", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "a");
  writeRagnarMeta(wt, null); // a meta.json owner does not skip classify's rev-parse: the git dir is still needed
  setInactive(wt, 30);
  fs.rmSync(path.join(wt, ".git"));
  fs.writeFileSync(path.join(wt, ".git"), "garbage\n");
  const report = limpiar(env, repo);
  assert.equal(report.borrables.length, 0);
  assert.ok(report.errores.some((e) => norm(e.ruta) === norm(wt)), JSON.stringify(report));
});

test("limpiar: inactivity exactly equal to --horas-inactivo is borrable", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "a"); setInactive(wt, 24);
  assert.ok(find(limpiar(env, repo, "--horas-inactivo", "24").borrables, wt));
});

test("limpiar: inactivity is the MAXIMUM of index, HEAD and logs/HEAD", () => {
  const repo = makeRepo(); const env = setup().env;
  const onlyLog = addWorktree(repo, "solo-log"); const onlyIndex = addWorktree(repo, "solo-index");
  setAges(onlyLog, { index: 30, head: 30, log: 2 });
  setAges(onlyIndex, { index: 2, head: 30, log: 30 });
  const report = limpiar(env, repo);
  assert.equal(reason(report, onlyLog), "reciente");
  assert.equal(reason(report, onlyIndex), "reciente");
});

test("limpiar: a prunable block whose folder still exists is carpeta-borrada", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "a");
  fs.rmSync(path.join(wt, ".git"));
  assert.match(git(repo, "worktree", "list", "--porcelain"), /^prunable/m, "git must flag it prunable");
  assert.ok(fs.existsSync(wt));
  assert.equal(reason(limpiar(env, repo), wt), "carpeta-borrada");
});

test("limpiar: the default threshold is 24h (18h idle is reciente)", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "a"); setInactive(wt, 18);
  assert.equal(reason(limpiar(env, repo), wt), "reciente");
});

test("cli: a broken process list stops limpiar with exit 1 and a clear message", () => {
  const repo = makeRepo(); const s = setup(); const wt = addWorktree(repo, "a");
  fs.writeFileSync(s.env.CLAUDE_PROCESOS_JSON, "not json");
  for (const args of [["limpiar", "--repo", repo], ["limpiar", "--worktree", wt]]) {
    const r = run(s.env, ...args);
    assert.equal(r.code, 1, args.join(" "));
    assert.match(r.stderr, /No pude listar los procesos/, args.join(" "));
  }
});

// ---- Phase 8: limpiar --aplicar and --worktree (real deletions, always in throwaway repos) ----

// Fake ragnar.mjs: records argv (one JSON line per call) and answers per subcommand. FAKE_RAGNAR_REPLY overrides
// the worktree-remove answer; FAKE_RAGNAR_EXIT its exit code; FAKE_RAGNAR_RELEASE_REPLY, FAKE_RAGNAR_RELEASE_EXIT
// and FAKE_RAGNAR_RELEASE_STDERR override the worktree-release answer (JSON, exit code and stderr; default
// { released: true } with exit 0).
// FAKE_RAGNAR_PROCS_FILE/CONTENT rewrites the process list when called, to simulate a
// process appearing between the report and the deletion.
function fakeRagnar() {
  const dir = tmpDir("wt-ragnar-");
  const bin = path.join(dir, "ragnar.js"); const log = path.join(dir, "calls.jsonl");
  fs.writeFileSync(bin, `const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + "\\n");
if (process.env.FAKE_RAGNAR_PROCS_FILE) fs.writeFileSync(process.env.FAKE_RAGNAR_PROCS_FILE, process.env.FAKE_RAGNAR_PROCS_CONTENT);
const cmd = process.argv[2];
if (cmd === "worktree-release") {
  if (process.env.FAKE_RAGNAR_RELEASE_STDERR) console.error(process.env.FAKE_RAGNAR_RELEASE_STDERR);
  const released = process.env.FAKE_RAGNAR_RELEASE_REPLY ? JSON.parse(process.env.FAKE_RAGNAR_RELEASE_REPLY) : { released: true };
  console.log(JSON.stringify(released));
  process.exit(process.env.FAKE_RAGNAR_RELEASE_EXIT ? Number(process.env.FAKE_RAGNAR_RELEASE_EXIT) : 0);
}
const reply = process.env.FAKE_RAGNAR_REPLY ? JSON.parse(process.env.FAKE_RAGNAR_REPLY) : { removed: true };
console.log(JSON.stringify(reply));
process.exit(process.env.FAKE_RAGNAR_EXIT ? Number(process.env.FAKE_RAGNAR_EXIT) : (reply.removed ? 0 : 1));
`);
  return { bin, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []) };
}
const aplicar = (env, repo, ...extra) => run(env, "limpiar", "--repo", repo, "--aplicar", ...extra);
const exists = (wt) => fs.existsSync(wt);
const listed = (repo, wt) => git(repo, "worktree", "list", "--porcelain").replace(/\\/g, "/").toLowerCase().includes(norm(wt));

test("aplicar: deletes the borrable for real and leaves every conservado intact", () => {
  const repo = makeRepo();
  const s = setup([...SELF_CHAIN, p(90, 1, "claude.exe", T + 5000)]);
  const gone = addWorktree(repo, "gone"); const dirty = addWorktree(repo, "dirty"); const ahead = addWorktree(repo, "ahead");
  const fresh = addWorktree(repo, "fresh"); const owned = addWorktree(repo, "owned");
  fs.writeFileSync(path.join(dirty, "x.txt"), "x");
  fs.writeFileSync(path.join(ahead, "b.txt"), "b"); git(ahead, "add", "."); git(ahead, "commit", "-q", "-m", "more");
  writeRagnarMeta(owned, { pid: 90, startedAt: T + 5000 });
  for (const wt of [gone, dirty, ahead, owned]) setInactive(wt, 30);
  setInactive(fresh, 1);
  const r = aplicar(s.env, repo);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.aplicado, true);
  assert.equal(r.json.borrables, undefined);
  assert.equal(r.json.borrados.length, 1);
  assert.equal(norm(r.json.borrados[0].ruta), norm(gone));
  assert.equal(typeof r.json.liberadoBytes, "number");
  assert.equal(exists(gone), false);
  assert.equal(listed(repo, gone), false);
  for (const wt of [dirty, ahead, fresh, owned]) { assert.ok(exists(wt), wt); assert.ok(listed(repo, wt), wt); }
  assert.equal(r.json.conservados.length, 4);
});

test("aplicar: without the flag nothing is deleted, in limpiar and in --worktree", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "a"); setInactive(wt, 30);
  assert.equal(limpiar(env, repo).aplicado, false);
  const r = run(env, "limpiar", "--worktree", wt);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.aplicado, false);
  assert.ok(find(r.json.borrables, wt));
  assert.ok(exists(wt) && listed(repo, wt));
  assert.equal(fs.existsSync(ragnarArchive(env)), false, "nothing is archived without --aplicar");
});

test("aplicar: a Ragnar worktree goes through RAGNAR_BIN worktree-remove, never git worktree remove", () => {
  const repo = makeRepo(); const rag = fakeRagnar(); const env = { ...setup().env, RAGNAR_BIN: rag.bin };
  const wt = addWorktree(repo, "rag"); writeRagnarMeta(wt, null); setInactive(wt, 30);
  withRuns(wt);
  const r = aplicar(env, repo);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(rag.calls().length, 1);
  assert.deepEqual(rag.calls()[0].slice(0, 2), ["worktree-remove", "--worktree"]);
  assert.equal(norm(rag.calls()[0][2]), norm(wt));
  assert.deepEqual(rag.calls()[0].slice(3), ["--main", "main"]);
  assert.ok(exists(wt) && listed(repo, wt), "the fake ragnar removes nothing and git must not have either");
  assert.equal(r.json.borrados.length, 1);
  assert.equal(r.json.borrados[0].archivado, undefined, "Ragnar archives on its own");
  assert.equal(fs.existsSync(ragnarArchive(env)), false, "we never archive twice");
});

test("aplicar: Ragnar answering removed:false goes to errores and does not count as deleted", () => {
  const repo = makeRepo(); const rag = fakeRagnar();
  const env = { ...setup().env, RAGNAR_BIN: rag.bin, FAKE_RAGNAR_REPLY: JSON.stringify({ removed: false, reason: "tiene-trabajo" }) };
  const wt = addWorktree(repo, "rag"); writeRagnarMeta(wt, null); setInactive(wt, 30);
  const r = aplicar(env, repo);
  assert.equal(r.json.borrados.length, 0);
  assert.equal(r.json.errores.length, 1);
  assert.match(r.json.errores[0].error, /tiene-trabajo/);
  assert.equal(r.json.liberadoBytes, 0);
});

test("aplicar: every borrable is re-classified right before deleting (a process that appears in between saves it)", () => {
  const repo = makeRepo(); const rag = fakeRagnar(); const s = setup();
  const first = addWorktree(repo, "a1"); const second = addWorktree(repo, "a2");
  for (const wt of [first, second]) { writeRagnarMeta(wt, null); setInactive(wt, 30); }
  const busy = [...SELF_CHAIN, p(55, 1, "node.exe", T + 20, `node server.js --root "${second}" "${first}"`)];
  const env = {
    ...s.env, RAGNAR_BIN: rag.bin,
    FAKE_RAGNAR_PROCS_FILE: path.join(s.state, "procesos.json"), FAKE_RAGNAR_PROCS_CONTENT: JSON.stringify(busy),
  };
  const r = aplicar(env, repo);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(rag.calls().length, 1, "only the first call goes through; the process appeared after it");
  assert.equal(r.json.borrados.length, 1);
  assert.equal(r.json.conservados.length, 1);
  assert.equal(r.json.conservados[0].razon, "proceso-vivo");
});

test("aplicar: an empty grupo folder is removed after the delete; with another worktree inside it stays", () => {
  const repo = makeRepo(); const env = setup().env;
  const lone = path.join(repo, ".worktrees", "g1", "repo2"); const pairA = path.join(repo, ".worktrees", "g2", "repoA");
  const pairB = path.join(repo, ".worktrees", "g2", "repoB");
  for (const wt of [lone, pairA, pairB]) git(repo, "worktree", "add", "-q", "--detach", wt);
  setInactive(lone, 30); setInactive(pairA, 30); setInactive(pairB, 1);
  const r = aplicar(env, repo);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(exists(lone), false);
  assert.equal(exists(path.dirname(lone)), false, "empty group folder is removed");
  assert.equal(exists(pairA), false);
  assert.ok(exists(pairB) && exists(path.dirname(pairB)), "group folder with another worktree stays");
  assert.ok(exists(path.join(repo, ".worktrees")), "the .worktrees folder itself is never removed");
});

test("--worktree --into <folder>: deletes a 1-minute-old worktree merged into that folder; refuses (sin-mergear) if not merged", () => {
  const repo = makeRepo(); const env = setup().env;
  const into = addWorktree(repo, "int"); const merged = addWorktree(repo, "merged"); const unmerged = addWorktree(repo, "unmerged");
  for (const [wt, file] of [[merged, "m.txt"], [unmerged, "u.txt"]]) {
    fs.writeFileSync(path.join(wt, file), file); git(wt, "add", "."); git(wt, "commit", "-q", "-m", file); setInactive(wt, 1 / 60);
  }
  git(into, "merge", "-q", "--ff-only", git(merged, "rev-parse", "HEAD"));
  const no = run(env, "limpiar", "--worktree", unmerged, "--into", into, "--aplicar");
  assert.equal(no.code, 1);
  assert.equal(find(no.json.conservados, unmerged).razon, "sin-mergear");
  assert.ok(exists(unmerged));
  const yes = run(env, "limpiar", "--worktree", merged, "--into", into, "--aplicar");
  assert.equal(yes.code, 0, yes.stderr + yes.stdout);
  assert.equal(yes.json.borrados.length, 1);
  assert.equal(exists(merged), false);
  assert.ok(exists(into));
});

test("--worktree --into <branch>: merged into that branch is deleted, a commit outside it is sin-mergear", () => {
  const repo = makeRepo(); const env = setup().env;
  git(repo, "branch", "feature");
  const wt = addWorktree(repo, "w"); fs.writeFileSync(path.join(wt, "w.txt"), "w"); git(wt, "add", "."); git(wt, "commit", "-q", "-m", "w");
  setInactive(wt, 1);
  assert.equal(find(run(env, "limpiar", "--worktree", wt, "--into", "feature").json.conservados, wt).razon, "sin-mergear");
  git(repo, "branch", "-f", "feature", git(wt, "rev-parse", "HEAD"));
  const r = run(env, "limpiar", "--worktree", wt, "--into", "feature", "--aplicar");
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(exists(wt), false);
});

test("--worktree: an own owner is deleted through Ragnar, a foreign live owner is dueno-vivo (exit 1); reciente does not apply", () => {
  const repo = makeRepo(); const rag = fakeRagnar();
  const s = setup([...SELF_CHAIN, p(90, 1, "claude.exe", T + 5000)]);
  const env = { ...s.env, RAGNAR_BIN: rag.bin };
  const mine = addWorktree(repo, "mine"); const theirs = addWorktree(repo, "theirs");
  writeRagnarMeta(mine, { pid: 20, startedAt: T }); writeRagnarMeta(theirs, { pid: 90, startedAt: T + 5000 });
  setInactive(mine, 0.01); setInactive(theirs, 30);
  const no = run(env, "limpiar", "--worktree", theirs, "--aplicar");
  assert.equal(no.code, 1);
  assert.equal(find(no.json.conservados, theirs).razon, "dueno-vivo");
  assert.ok(exists(theirs));
  assert.equal(rag.calls().length, 0, "a worktree with a live owner is never handed to Ragnar");
  const yes = run(env, "limpiar", "--worktree", mine, "--aplicar");
  assert.equal(yes.code, 0, yes.stderr + yes.stdout);
  assert.deepEqual(rag.calls().map((c) => c[0]), ["worktree-remove"]);
  assert.equal(norm(rag.calls()[0][2]), norm(mine));
});

test("--worktree: a Ragnar worktree with --into <folder> is released first and then removed with git; --into <branch> uses worktree-remove", () => {
  const repo = makeRepo(); const rag = fakeRagnar(); const env = { ...setup().env, RAGNAR_BIN: rag.bin };
  const into = addWorktree(repo, "int"); const a = addWorktree(repo, "ra"); const b = addWorktree(repo, "rb");
  for (const wt of [a, b]) { writeRagnarMeta(wt, null); setInactive(wt, 1); }
  const viaFolder = run(env, "limpiar", "--worktree", a, "--into", into, "--aplicar");
  assert.equal(viaFolder.code, 0, viaFolder.stderr + viaFolder.stdout);
  assert.equal(rag.calls().length, 1);
  assert.equal(rag.calls()[0][0], "worktree-release");
  assert.equal(norm(rag.calls()[0][2]), norm(a));
  assert.equal(exists(a), false, "removed by git after the release");
  const viaBranch = run(env, "limpiar", "--worktree", b, "--into", "main", "--aplicar");
  assert.equal(viaBranch.code, 0, viaBranch.stderr + viaBranch.stdout);
  assert.equal(rag.calls()[1][0], "worktree-remove");
  assert.deepEqual(rag.calls()[1].slice(3), ["--main", "main"]);
  assert.ok(exists(b), "the fake ragnar removes nothing");
});

test("--worktree --into: a rewritten (amended) worktree stays sin-mergear; there is no way to skip it", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "amend");
  fs.writeFileSync(path.join(wt, "b.txt"), "b"); git(wt, "add", "."); git(wt, "commit", "-q", "-m", "one");
  git(wt, "commit", "-q", "--amend", "-m", "two");
  git(repo, "merge", "-q", "--ff-only", git(wt, "rev-parse", "HEAD"));
  setInactive(wt, 1);
  const r = run(env, "limpiar", "--worktree", wt, "--into", "main", "--aplicar");
  assert.equal(r.code, 1);
  assert.equal(find(r.json.conservados, wt).razon, "sin-mergear");
  assert.ok(exists(wt));
});

test("aplicar: the flag works before --repo, and neither the code nor the recorded calls use the dangerous git options", () => {
  const repo = makeRepo(); const rag = fakeRagnar(); const env = { ...setup().env, RAGNAR_BIN: rag.bin };
  const wt = addWorktree(repo, "rag"); writeRagnarMeta(wt, null); setInactive(wt, 30);
  const r = run(env, "limpiar", "--aplicar", "--repo", repo);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.aplicado, true);
  assert.ok(!rag.calls().flat().some((a) => /force|prune/i.test(a)));
  const source = fs.readFileSync(SCRIPT, "utf8");
  assert.ok(!source.includes("--force"));
  assert.ok(!/\bprune\b/.test(source));
});

test("--worktree: the report goes to stdout only; the default report file is untouched unless --informe is given", () => {
  const repo = makeRepo(); const s = setup();
  const a = addWorktree(repo, "a"); const b = addWorktree(repo, "b"); setInactive(a, 30); setInactive(b, 30);
  const r = run(s.env, "limpiar", "--worktree", a, "--aplicar");
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(fs.existsSync(path.join(s.state, "worktrees-limpieza.json")), false);
  const out = path.join(s.state, "uno.json");
  assert.equal(run(s.env, "limpiar", "--worktree", b, "--aplicar", "--informe", out).code, 0);
  assert.equal(JSON.parse(fs.readFileSync(out, "utf8")).borrados.length, 1);
  limpiar(s.env, repo);
  assert.ok(fs.existsSync(path.join(s.state, "worktrees-limpieza.json")), "the normal sweep still writes it");
});

// ---- Fix round 1 (F8): the ## Must keep working scenarios ----

test("--worktree: a foreign lock held 10 min ago is omitido with exit 0 when --aplicar is not passed", () => {
  const repo = makeRepo(); const s = setup();
  const wt = addWorktree(repo, "a"); setInactive(wt, 30);
  const lock = path.join(s.state, "worktrees-limpieza.lock");
  fs.mkdirSync(lock);
  fs.utimesSync(lock, new Date(NOW - 10 * 60 * 1000), new Date(NOW - 10 * 60 * 1000));
  const r = run(s.env, "limpiar", "--worktree", wt);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.deepEqual(r.json, { omitido: "otra limpieza en curso" });
  assert.ok(exists(wt) && listed(repo, wt));
  assert.ok(fs.existsSync(lock), "a lock we did not take stays");
});

test("--worktree --aplicar: the lock this run took is released even when it exits 1", () => {
  const repo = makeRepo();
  const s = setup([...SELF_CHAIN, p(90, 1, "claude.exe", T + 5000)]);
  const theirs = addWorktree(repo, "theirs");
  writeRagnarMeta(theirs, { pid: 90, startedAt: T + 5000 }); setInactive(theirs, 30);
  const r = run(s.env, "limpiar", "--worktree", theirs, "--aplicar");
  assert.equal(r.code, 1, r.stderr + r.stdout);
  assert.equal(find(r.json.conservados, theirs).razon, "dueno-vivo");
  assert.ok(!fs.existsSync(path.join(s.state, "worktrees-limpieza.lock")), "own lock released in finally");
});

test("aplicar: --into <branch> passes that branch as --main to worktree-remove", () => {
  const repo = makeRepo(); const rag = fakeRagnar(); const env = { ...setup().env, RAGNAR_BIN: rag.bin };
  git(repo, "branch", "feature");
  const wt = addWorktree(repo, "rag"); writeRagnarMeta(wt, null); setInactive(wt, 30);
  const r = run(env, "limpiar", "--worktree", wt, "--into", "feature", "--aplicar");
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(rag.calls().length, 1);
  assert.equal(rag.calls()[0][0], "worktree-remove");
  assert.deepEqual(rag.calls()[0].slice(3), ["--main", "feature"]);
});

test("--worktree: a folder outside every repo, or one that does not exist, is errores (exit 0 without --aplicar, 1 with it)", () => {
  const s = setup();
  const plain = tmpDir("wt-fuera-");
  const missing = path.join(plain, "no-existe");
  for (const ruta of [plain, missing]) {
    const report = run(s.env, "limpiar", "--worktree", ruta);
    assert.equal(report.code, 0, report.stderr + report.stdout);
    assert.equal(report.json.errores.length, 1);
    assert.equal(norm(report.json.errores[0].ruta), norm(ruta));
    assert.ok(report.json.errores[0].error);
    const app = run(s.env, "limpiar", "--worktree", ruta, "--aplicar");
    assert.equal(app.code, 1);
    assert.equal(norm(app.json.errores[0].ruta), norm(ruta));
  }
});

test("--worktree: a subfolder of a linked worktree is exit 2 (not a worktree of the repo)", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "a");
  const sub = path.join(wt, "node_modules"); fs.mkdirSync(sub);
  const r = run(env, "limpiar", "--worktree", sub, "--aplicar");
  assert.equal(r.code, 2, r.stderr + r.stdout);
  assert.ok(exists(wt));
});

// ---- Fix round 1 (F8) findings ----

test("--worktree --aplicar: with a foreign lock held, exit 1, nothing deleted, the lock and the report stay", () => {
  const repo = makeRepo(); const s = setup();
  const wt = addWorktree(repo, "a"); setInactive(wt, 30);
  const lock = path.join(s.state, "worktrees-limpieza.lock");
  fs.mkdirSync(lock);
  fs.utimesSync(lock, new Date(NOW - 10 * 60 * 1000), new Date(NOW - 10 * 60 * 1000));
  const out = path.join(s.state, "informe.json");
  const r = run(s.env, "limpiar", "--worktree", wt, "--aplicar", "--informe", out);
  assert.equal(r.code, 1, r.stderr + r.stdout);
  assert.deepEqual(r.json, { omitido: "otra limpieza en curso" });
  assert.ok(exists(wt), "the worktree is still on disk");
  assert.ok(listed(repo, wt), "the worktree is still listed by git");
  assert.ok(fs.existsSync(lock), "a lock we did not take stays");
  assert.ok(!fs.existsSync(out), "no report is written when the lock is taken");
});

test("aplicar: a repo whose main branch is master passes --main master to worktree-remove (sweep)", () => {
  const repo = makeRepo("master"); const rag = fakeRagnar();
  const env = { ...setup().env, RAGNAR_BIN: rag.bin };
  const wt = addWorktree(repo, "rag"); writeRagnarMeta(wt, null); setInactive(wt, 30);
  const r = aplicar(env, repo);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(rag.calls().length, 1);
  assert.equal(rag.calls()[0][0], "worktree-remove");
  assert.equal(norm(rag.calls()[0][2]), norm(wt));
  assert.deepEqual(rag.calls()[0].slice(3), ["--main", "master"]);
});

test("--worktree --aplicar: a repo whose main branch is master passes --main master to worktree-remove", () => {
  const repo = makeRepo("master"); const rag = fakeRagnar();
  const env = { ...setup().env, RAGNAR_BIN: rag.bin };
  const wt = addWorktree(repo, "rag"); writeRagnarMeta(wt, null); setInactive(wt, 30);
  const r = run(env, "limpiar", "--worktree", wt, "--aplicar");
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(rag.calls().length, 1);
  assert.equal(rag.calls()[0][0], "worktree-remove");
  assert.equal(norm(rag.calls()[0][2]), norm(wt));
  assert.deepEqual(rag.calls()[0].slice(3), ["--main", "master"]);
});

test("--worktree: the main checkout is exit 2 and untouched, with and without .ragnar/meta.json", () => {
  const repo = makeRepo(); const rag = fakeRagnar();
  const env = { ...setup().env, RAGNAR_BIN: rag.bin };
  const plain = run(env, "limpiar", "--worktree", repo, "--aplicar");
  assert.equal(plain.code, 2, plain.stderr + plain.stdout);
  assert.ok(fs.existsSync(path.join(repo, ".git")), "the main checkout keeps its .git");
  assert.ok(fs.existsSync(path.join(repo, "a.txt")));
  assert.equal(rag.calls().length, 0, "Ragnar is never asked about the main checkout");
  writeRagnarMeta(repo, null);
  const ragnar = run(env, "limpiar", "--worktree", repo, "--aplicar");
  assert.equal(ragnar.code, 2, ragnar.stderr + ragnar.stdout);
  assert.ok(fs.existsSync(path.join(repo, ".git")), "the main checkout keeps its .git");
  assert.equal(rag.calls().length, 0, "a Ragnar meta.json does not turn the main checkout into a candidate");
});

// Each case: a Ragnar worktree merged into a folder destination, where worktree-release is the guard.
function releaseRun(vars) {
  const repo = makeRepo(); const rag = fakeRagnar();
  const env = { ...setup().env, RAGNAR_BIN: rag.bin, ...vars };
  const into = addWorktree(repo, "int"); const wt = addWorktree(repo, "rag");
  writeRagnarMeta(wt, null); setInactive(wt, 1);
  const r = run(env, "limpiar", "--worktree", wt, "--into", into, "--aplicar");
  return { r, rag, repo, wt };
}

test("--worktree --into <folder>: a worktree-release that exits 1 with {released:false} stops before git removes anything", () => {
  const { r, rag, repo, wt } = releaseRun({
    FAKE_RAGNAR_RELEASE_EXIT: "1", FAKE_RAGNAR_RELEASE_REPLY: JSON.stringify({ released: false, reason: "residual" }),
  });
  assert.equal(r.code, 1, r.stderr + r.stdout);
  assert.equal(r.json.errores.length, 1);
  assert.match(r.json.errores[0].error, /residual/);
  assert.equal(r.json.borrados.length, 0);
  assert.ok(exists(wt) && listed(repo, wt), "git worktree remove must not run");
  assert.deepEqual(rag.calls().map((c) => c[0]), ["worktree-release"]);
});

test("--worktree --into <folder>: worktree-release exiting 0 but answering {released:false} also stops before git", () => {
  const { r, rag, repo, wt } = releaseRun({
    FAKE_RAGNAR_RELEASE_REPLY: JSON.stringify({ released: false, reason: "residual" }),
  });
  assert.equal(r.code, 1, r.stderr + r.stdout);
  assert.equal(r.json.errores.length, 1);
  assert.match(r.json.errores[0].error, /residual/);
  assert.equal(r.json.borrados.length, 0);
  assert.ok(exists(wt) && listed(repo, wt), "git worktree remove must not run");
  assert.deepEqual(rag.calls().map((c) => c[0]), ["worktree-release"]);
});

test("--worktree --into <folder>: worktree-release answering {released:true} with exit 1 and stderr also stops before git", () => {
  const { r, rag, repo, wt } = releaseRun({
    FAKE_RAGNAR_RELEASE_EXIT: "1", FAKE_RAGNAR_RELEASE_STDERR: "boom",
  });
  assert.equal(r.code, 1, r.stderr + r.stdout);
  assert.equal(r.json.errores.length, 1);
  assert.match(r.json.errores[0].error, /boom/);
  assert.equal(r.json.borrados.length, 0);
  assert.ok(exists(wt) && listed(repo, wt), "git worktree remove must not run");
  assert.deepEqual(rag.calls().map((c) => c[0]), ["worktree-release"]);
});

// ---- Minor wave W2a: ledger C48, C30-C37, C45-C47 ----

// Gives the worktree the attempt logs Ragnar leaves in .ragnar/runs (git-ignored, so the tree stays clean).
function withRuns(wt, name = "a.log", content = "intento 1\n") {
  fs.mkdirSync(path.join(wt, ".ragnar", "runs"), { recursive: true });
  fs.writeFileSync(path.join(wt, ".ragnar", "runs", name), content);
  return content;
}
const archiveDirs = (env) => (fs.existsSync(ragnarArchive(env)) ? fs.readdirSync(ragnarArchive(env)) : []);

test("C48: a worktree without meta.json is deleted with its .ragnar/runs archived first", () => {
  const repo = makeRepo(); const s = setup();
  const wt = addWorktree(repo, "sin-meta");
  const content = withRuns(wt);
  setInactive(wt, 30);
  const r = aplicar(s.env, repo);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(exists(wt), false);
  assert.equal(r.json.borrados.length, 1);
  const dirs = archiveDirs(s.env);
  assert.equal(dirs.length, 1, JSON.stringify(dirs));
  assert.match(dirs[0], /^sin-meta-\d{4}-\d{2}-\d{2}T/, dirs[0]);
  const dest = path.join(ragnarArchive(s.env), dirs[0]);
  assert.equal(fs.readFileSync(path.join(dest, "runs", "a.log"), "utf8"), content);
  assert.equal(norm(r.json.borrados[0].archivado), norm(dest));
});

test("C48: an unarchivable .ragnar/runs keeps the worktree and is reported as an error", () => {
  const repo = makeRepo(); const s = setup();
  const wt = addWorktree(repo, "sin-meta");
  withRuns(wt);
  fs.mkdirSync(s.env.WORKTREES_RAGNAR_STATE_DIR, { recursive: true });
  fs.writeFileSync(ragnarArchive(s.env), "not a folder");
  setInactive(wt, 30);
  const r = run(s.env, "limpiar", "--worktree", wt, "--aplicar");
  assert.equal(r.code, 1, r.stderr + r.stdout);
  assert.equal(r.json.borrados.length, 0);
  assert.equal(r.json.errores.length, 1);
  assert.match(r.json.errores[0].error, /^no se pudo archivar \.ragnar\/runs: .+/);
  assert.ok(exists(wt) && listed(repo, wt));
});

test("C48: a worktree without .ragnar/runs is deleted and nothing is archived", () => {
  const repo = makeRepo(); const s = setup();
  const wt = addWorktree(repo, "sin-runs"); setInactive(wt, 30);
  const r = aplicar(s.env, repo);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(exists(wt), false);
  assert.equal(r.json.borrados[0].archivado, undefined);
  assert.equal(fs.existsSync(ragnarArchive(s.env)), false, "no archive folder is created");
});

test("C48: a Ragnar worktree released for --into <folder> archives its runs before git removes it", () => {
  const repo = makeRepo(); const rag = fakeRagnar(); const s = setup();
  const env = { ...s.env, RAGNAR_BIN: rag.bin };
  const into = addWorktree(repo, "int"); const wt = addWorktree(repo, "rag");
  writeRagnarMeta(wt, null); const content = withRuns(wt);
  setInactive(wt, 1);
  const r = run(env, "limpiar", "--worktree", wt, "--into", into, "--aplicar");
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(exists(wt), false);
  assert.deepEqual(rag.calls().map((c) => c[0]), ["worktree-release"]);
  const dirs = archiveDirs(env);
  assert.equal(dirs.length, 1, JSON.stringify(dirs));
  const dest = path.join(ragnarArchive(env), dirs[0]);
  assert.equal(fs.readFileSync(path.join(dest, "runs", "a.log"), "utf8"), content);
  assert.equal(norm(r.json.borrados[0].archivado), norm(dest));
});

test("C30: --into <folder> in a repo without main/master deletes instead of failing on the branch name", () => {
  const repo = makeRepo("trunk"); const env = setup().env;
  const into = addWorktree(repo, "int"); const wt = addWorktree(repo, "w");
  fs.writeFileSync(path.join(wt, "w.txt"), "w"); git(wt, "add", "."); git(wt, "commit", "-q", "-m", "w");
  git(into, "merge", "-q", "--ff-only", git(wt, "rev-parse", "HEAD"));
  setInactive(wt, 1);
  const r = run(env, "limpiar", "--worktree", wt, "--into", into, "--aplicar");
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(r.json.borrados.length, 1);
  assert.equal(r.json.errores.length, 0);
  assert.equal(exists(wt), false);
});

test("C31: a group folder that cannot be removed is an aviso, not an error: exit 0 with the worktree deleted", () => {
  const repo = makeRepo(); const s = setup();
  const env = { ...s.env, WORKTREES_FAIL_GROUP_RMDIR: "1" };
  const wt = path.join(repo, ".worktrees", "grupo", "w");
  git(repo, "worktree", "add", "-q", "--detach", wt);
  setInactive(wt, 30);
  const r = run(env, "limpiar", "--worktree", wt, "--aplicar");
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(r.json.errores.length, 0);
  assert.equal(r.json.borrados.length, 1);
  assert.equal(norm(r.json.borrados[0].ruta), norm(wt));
  assert.equal(exists(wt), false);
  assert.equal(r.json.avisos.length, 1, JSON.stringify(r.json));
  assert.equal(norm(r.json.avisos[0].ruta), norm(wt));
  assert.match(r.json.avisos[0].aviso, /EBUSY simulado/);
});

test("C32: Ragnar exiting 0 with {removed:false} keeps the worktree and reports the reason", () => {
  const repo = makeRepo(); const rag = fakeRagnar(); const s = setup();
  const env = {
    ...s.env, RAGNAR_BIN: rag.bin, FAKE_RAGNAR_EXIT: "0",
    FAKE_RAGNAR_REPLY: JSON.stringify({ removed: false, reason: "x" }),
  };
  const wt = addWorktree(repo, "rag"); writeRagnarMeta(wt, null); setInactive(wt, 30);
  const r = run(env, "limpiar", "--worktree", wt, "--aplicar");
  assert.equal(r.code, 1, r.stderr + r.stdout);
  assert.equal(r.json.borrados.length, 0);
  assert.equal(r.json.errores.length, 1);
  assert.equal(r.json.errores[0].error, "x");
  assert.ok(exists(wt) && listed(repo, wt));
});

test("C33: --into without --worktree, and --into with a branch that does not exist, are exit 2", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "a");
  const noSingle = run(env, "limpiar", "--repo", repo, "--into", "main");
  assert.equal(noSingle.code, 2, noSingle.stderr + noSingle.stdout);
  const noBranch = run(env, "limpiar", "--worktree", wt, "--into", "rama-que-no-existe");
  assert.equal(noBranch.code, 2, noBranch.stderr + noBranch.stdout);
});

test("C34: Ragnar's exit 4 with {rechazado:'ajeno'} is reported as a rejection, not as an exit code", () => {
  const repo = makeRepo(); const rag = fakeRagnar(); const s = setup();
  const env = {
    ...s.env, RAGNAR_BIN: rag.bin, FAKE_RAGNAR_EXIT: "4",
    FAKE_RAGNAR_REPLY: JSON.stringify({ rechazado: "ajeno" }),
  };
  const wt = addWorktree(repo, "rag"); writeRagnarMeta(wt, null); setInactive(wt, 30);
  const r = run(env, "limpiar", "--worktree", wt, "--aplicar");
  assert.equal(r.code, 1, r.stderr + r.stdout);
  assert.equal(r.json.errores.length, 1);
  assert.equal(r.json.errores[0].error, "rechazado: ajeno");
  assert.ok(exists(wt));
});

test("C35: --into a subfolder of a worktree is exit 2 (it is not that worktree's root)", () => {
  const repo = makeRepo(); const env = setup().env;
  const into = addWorktree(repo, "int"); const wt = addWorktree(repo, "w");
  const sub = path.join(into, "sub"); fs.mkdirSync(sub);
  const r = run(env, "limpiar", "--worktree", wt, "--into", sub, "--aplicar");
  assert.equal(r.code, 2, r.stderr + r.stdout);
  assert.match(r.stderr, /--into no es la raíz de un worktree/);
  assert.ok(exists(wt));
});

test("C36: --worktree accepts a trailing slash and a path relative to the cwd", () => {
  const repo = makeRepo(); const env = setup().env;
  const trailing = addWorktree(repo, "barra"); const relative = addWorktree(repo, "relativo");
  setInactive(trailing, 30); setInactive(relative, 30);
  const slash = run(env, "limpiar", "--worktree", trailing + path.sep, "--aplicar");
  assert.equal(slash.code, 0, slash.stderr + slash.stdout);
  assert.equal(exists(trailing), false);
  const rel = runOpts({ cwd: repo }, env, "limpiar", "--worktree", path.relative(repo, relative), "--aplicar");
  assert.equal(rel.code, 0, rel.stderr + rel.stdout);
  assert.equal(exists(relative), false);
});

test("C37: --repo and --horas-inactivo are rejected together with --worktree", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "a"); setInactive(wt, 30);
  const withRepo = run(env, "limpiar", "--worktree", wt, "--repo", repo);
  assert.equal(withRepo.code, 2, withRepo.stderr + withRepo.stdout);
  const withHours = run(env, "limpiar", "--worktree", wt, "--horas-inactivo", "48");
  assert.equal(withHours.code, 2, withHours.stderr + withHours.stdout);
  assert.ok(exists(wt) && listed(repo, wt));
});

test("C45: a sweep that finds a 10-minute-old lock is omitido with exit 0 and leaves the lock", () => {
  const repo = makeRepo(); const s = setup();
  const wt = addWorktree(repo, "a"); setInactive(wt, 30);
  const lock = path.join(s.state, "worktrees-limpieza.lock");
  fs.mkdirSync(lock);
  fs.utimesSync(lock, new Date(NOW - 10 * 60 * 1000), new Date(NOW - 10 * 60 * 1000));
  const r = run(s.env, "limpiar", "--repo", repo, "--aplicar");
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.deepEqual(r.json, { omitido: "otra limpieza en curso" });
  assert.ok(fs.existsSync(lock), "a lock we did not take stays");
  assert.ok(exists(wt) && listed(repo, wt));
});

test("C47: deleting a worktree directly under .worktrees keeps the .worktrees folder", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "directo"); setInactive(wt, 30);
  const r = aplicar(env, repo);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(exists(wt), false);
  assert.ok(fs.existsSync(path.join(repo, ".worktrees")), ".worktrees itself is never removed");
});

// What the script should report: the size of every regular file, links not followed (lstat, isFile only).
function filesBytes(dir) {
  let total = 0; const pending = [dir];
  while (pending.length) {
    const current = pending.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(full);
      else if (entry.isFile()) total += fs.lstatSync(full).size;
    }
  }
  return total;
}

test("C55: liberadoBytes is exactly 0 when nothing was freed and > 0 after a real deletion", () => {
  const repo = makeRepo(); const env = setup().env;
  const kept = addWorktree(repo, "vigente"); const chico = addWorktree(repo, "chico");
  fs.writeFileSync(path.join(chico, "peso.bin"), Buffer.alloc(256 * 1024, 1));
  git(chico, "add", "peso.bin"); git(chico, "commit", "-q", "-m", "peso");
  git(repo, "merge", "-q", "--ff-only", git(chico, "rev-parse", "HEAD"));
  setInactive(chico, 30); setInactive(kept, 1);
  const nothing = aplicar(env, repo, "--horas-inactivo", "720");
  assert.equal(nothing.code, 0, nothing.stderr + nothing.stdout);
  assert.equal(nothing.json.borrados.length, 0, JSON.stringify(nothing.json.conservados));
  assert.equal(nothing.json.liberadoBytes, 0, "nothing deleted, nothing freed");
  const expected = filesBytes(chico);
  assert.ok(expected >= 256 * 1024, String(expected));
  const r = aplicar(env, repo);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(r.json.borrados.length, 1, JSON.stringify(r.json));
  // The sum of what was deleted, not the volume's free-space delta: other processes writing to the disk eat that.
  assert.equal(r.json.liberadoBytes, expected);
});

// ---- Phase 4 (worktrees-un-solo-tipo): .ragnar/meta.json is the only owner, plus the W2b ledger wave ----

const lockPath = (env) => path.join(env.WORKTREES_STATE_DIR, "worktrees-limpieza.lock");
// Sleeps without spinning the CPU; the child runs in another process, so blocking here is fine.
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function waitForFile(file, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { return fs.readFileSync(file, "utf8"); } catch { pause(1); }
  }
  return null;
}
function spawnRun(env, ...args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], {
      env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = ""; let stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("exit", (code) => {
      let json = null;
      try { json = JSON.parse(stdout); } catch { /* not JSON */ }
      resolve({ code, json, stdout, stderr, pid: child.pid });
    });
  });
}

test("C9: a corrupt .ragnar/meta.json sends the worktree to errores, never to borrables", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "roto");
  fs.mkdirSync(path.join(wt, ".ragnar"), { recursive: true });
  fs.writeFileSync(path.join(wt, ".ragnar", "meta.json"), "{ esto no es json");
  setInactive(wt, 30);
  const report = limpiar(env, repo);
  assert.equal(report.borrables.length, 0, JSON.stringify(report.borrables));
  assert.equal(report.errores.length, 1, JSON.stringify(report.errores));
  assert.equal(norm(report.errores[0].ruta), norm(wt));
  assert.match(report.errores[0].error, /meta\.json ilegible/);
});

test("C7: a stale lock with a foreign token is taken over and its taker releases it", () => {
  const repo = makeRepo(); const s = setup();
  const wt = addWorktree(repo, "a"); setInactive(wt, 30);
  const lock = lockPath(s.env);
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, "owner"), "999999-tokenajeno");
  fs.utimesSync(lock, new Date(NOW - 3 * HOUR), new Date(NOW - 3 * HOUR));
  const r = run(s.env, "limpiar", "--repo", repo);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.ok(find(r.json.borrables, wt), "a lock whose owner is gone does not block the sweep");
  assert.equal(fs.existsSync(lock), false, "the lock we took is released");
});

test("C7: a stale lock whose token file is missing (old format) is taken over too", () => {
  const repo = makeRepo(); const s = setup();
  const wt = addWorktree(repo, "a"); setInactive(wt, 30);
  const lock = lockPath(s.env);
  fs.mkdirSync(lock);
  fs.utimesSync(lock, new Date(NOW - 3 * HOUR), new Date(NOW - 3 * HOUR));
  const r = run(s.env, "limpiar", "--repo", repo);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.ok(find(r.json.borrables, wt));
  assert.equal(fs.existsSync(lock), false);
});

test("C7: a lock another process takes over mid-run is not deleted by our finally", async () => {
  const repo = makeRepo(); const s = setup();
  const wt = addWorktree(repo, "a"); setInactive(wt, 30);
  const lock = lockPath(s.env);
  const child = spawn(process.execPath, [SCRIPT, "limpiar", "--repo", repo], {
    env: { ...process.env, ...s.env }, stdio: "ignore",
  });
  // The run only reads the token at the end, so replacing it right after the lock appears is safe: the finally
  // must leave a lock it no longer owns alone.
  const mine = waitForFile(path.join(lock, "owner"));
  assert.ok(mine, "the run took the lock");
  assert.ok(mine.startsWith(`${child.pid}-`), `the token names its taker: ${mine}`);
  fs.writeFileSync(path.join(lock, "owner"), "999999-otroproceso");
  const code = await new Promise((resolve) => child.on("exit", resolve));
  assert.equal(code, 0);
  assert.ok(fs.existsSync(lock), "the finally must not delete a lock another process took");
  assert.equal(fs.readFileSync(path.join(lock, "owner"), "utf8"), "999999-otroproceso");
});

test("C7: two limpiar runs that see the same stale lock let exactly one in", async () => {
  const repo = makeRepo(); const s = setup();
  const wt = addWorktree(repo, "a"); setInactive(wt, 30);
  const lock = lockPath(s.env);
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, "owner"), "999999-viejo");
  fs.utimesSync(lock, new Date(NOW - 3 * HOUR), new Date(NOW - 3 * HOUR));
  const [a, b] = await Promise.all([spawnRun(s.env, "limpiar", "--repo", repo), spawnRun(s.env, "limpiar", "--repo", repo)]);
  const ran = [a, b].filter((r) => r.json && r.json.fecha);
  const skipped = [a, b].filter((r) => r.json && r.json.omitido);
  assert.equal(ran.length, 1, JSON.stringify([a.json, b.json]));
  assert.equal(skipped.length, 1, JSON.stringify([a.json, b.json]));
  assert.ok(find(ran[0].json.borrables, wt));
  assert.equal(fs.existsSync(lock), false, "no run leaves a lock behind");
});

test("C7: a stale lock replaced by a fresh one before our rename is left alone and we skip", () => {
  const repo = makeRepo(); const s = setup();
  const wt = addWorktree(repo, "a"); setInactive(wt, 30);
  const lock = lockPath(s.env);
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, "owner"), "999999-viejo");
  fs.utimesSync(lock, new Date(NOW - 3 * HOUR), new Date(NOW - 3 * HOUR));
  // Another process wins the takeover between our stat and our rename: what we would move is its fresh lock.
  const r = run({ ...s.env, WORKTREES_FRESH_LOCK_AFTER_STALE_STAT: "999998-otro" }, "limpiar", "--repo", repo);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.ok(r.json && r.json.omitido, JSON.stringify(r.json));
  assert.ok(fs.existsSync(lock), "the fresh lock of the other process stays where it is");
  assert.equal(fs.readFileSync(path.join(lock, "owner"), "utf8"), "999998-otro");
  assert.deepEqual(fs.readdirSync(s.env.WORKTREES_STATE_DIR).filter((name) => name.includes(".viejo")), [],
    "nothing left behind");
});

test("C8: a lock released between our mkdir and the stat is retried instead of crashing", () => {
  const repo = makeRepo(); const s = setup();
  const wt = addWorktree(repo, "a"); setInactive(wt, 30);
  const lock = lockPath(s.env);
  // The holder releases the lock right after our mkdir fails; only the retry can get in.
  fs.mkdirSync(lock);
  const env = { ...s.env, WORKTREES_DROP_LOCK_BEFORE_STAT: "1" };
  const r = run(env, "limpiar", "--repo", repo);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.ok(find(r.json.borrables, wt), JSON.stringify(r.json));
  assert.equal(fs.existsSync(lock), false);
});

test("C10: with main and master, the trunk is the branch the main checkout has checked out", () => {
  const env = setup().env;
  const trunk = (checkedOut, mergedInto) => {
    const repo = makeRepo("main");
    git(repo, "branch", "master");
    if (checkedOut === "master") git(repo, "checkout", "-q", "master");
    const wt = addWorktree(repo, "w");
    git(repo, "update-ref", `refs/heads/${mergedInto}`, commitIn(wt));
    setInactive(wt, 30);
    return { repo, wt };
  };
  const onMaster = trunk("master", "master");
  assert.ok(find(limpiar(env, onMaster.repo).borrables, onMaster.wt), "master is the trunk of this checkout");
  const onlyMain = trunk("master", "main");
  assert.equal(reason(limpiar(env, onlyMain.repo), onlyMain.wt), "sin-mergear", "main is not the trunk here");
  const onMain = trunk("main", "main");
  assert.ok(find(limpiar(env, onMain.repo).borrables, onMain.wt), "a checkout on main keeps main as the trunk");
  // --repo may name one of the repo's own worktrees: the trunk still comes from the main checkout.
  const viaWorktree = trunk("master", "master");
  const x = addWorktree(viaWorktree.repo, "x");
  assert.ok(find(limpiar(env, x).borrables, viaWorktree.wt), "--repo naming a worktree still reads the main checkout's branch");
});

test("C11: a repo that does not exist says so instead of looking like a missing git", () => {
  const s = setup();
  const missing = path.join(tmpDir("wt-vacio-"), "no-existe");
  const r = run(s.env, "limpiar", "--repo", missing);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(r.json.errores.length, 1, JSON.stringify(r.json));
  assert.equal(r.json.errores[0].error, `no existe el repo: ${missing}`);
});

test("C13: an unknown flag and a negative --horas-inactivo are exit 2", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "a");
  const unknown = run(env, "limpiar", "--repo", repo, "--repos", repo);
  assert.equal(unknown.code, 2, unknown.stderr + unknown.stdout);
  assert.match(unknown.stderr, /Opción desconocida: --repos/);
  const negative = run(env, "limpiar", "--repo", repo, "--horas-inactivo", "-5");
  assert.equal(negative.code, 2, negative.stderr + negative.stdout);
  assert.match(negative.stderr, /horas-inactivo/);
  assert.ok(exists(wt));
});

test("C14: one repo spelled three ways (case, a worktree path inside it) is classified once", () => {
  const repo = makeRepo(); const env = setup().env;
  const a = addWorktree(repo, "a"); const b = addWorktree(repo, "b");
  setInactive(a, 30); setInactive(b, 30);
  const shouty = repo.replace(/[a-z]/g, (c) => c.toUpperCase());
  const r = run(env, "limpiar", "--repo", repo, "--repo", shouty, "--repo", a);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(r.json.errores.length, 0, JSON.stringify(r.json.errores));
  const all = [...r.json.borrables, ...r.json.conservados];
  assert.equal(all.length, 2, JSON.stringify(all));
});

test("C16: the reflog check no longer swallows a stat error on logs/HEAD", () => {
  // Deleting the guard changes nothing observable by itself (git answers an empty reflog without failing), so the
  // test pins the shape: a stat that swallowed its error could clear a worktree for deletion without looking.
  const source = fs.readFileSync(SCRIPT, "utf8");
  const start = source.indexOf("function hasUnreachableReflogCommits");
  assert.ok(start > 0);
  const body = source.slice(start, source.indexOf("\nfunction ", start));
  assert.ok(!body.includes("statSync"), body);
  assert.match(body, /maxBuffer/, "the big reflog needs the bigger buffer (C17)");
  // And the behaviour stays: a worktree whose logs folder is not a folder is still inspected through git.
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "roto");
  const gd = gitDirOf(wt);
  fs.rmSync(path.join(gd, "logs"), { recursive: true, force: true });
  fs.writeFileSync(path.join(gd, "logs"), "no soy una carpeta");
  setInactive(wt, 30);
  const report = limpiar(env, repo);
  assert.equal(report.errores.length, 0, JSON.stringify(report.errores));
  assert.ok(find(report.borrables, wt), JSON.stringify(report.conservados));
});

test("C17: a reflog that overflows the old 1 MB buffer still classifies", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "reflog-grande");
  const sha = git(wt, "rev-parse", "HEAD");
  const line = `0000000000000000000000000000000000000000 ${sha} t <t@t> 1700000000 +0000\tcommit: x\n`;
  fs.writeFileSync(path.join(gitDirOf(wt), "logs", "HEAD"), line.repeat(30000));
  setInactive(wt, 30);
  const report = limpiar(env, repo);
  assert.equal(report.errores.length, 0, JSON.stringify(report.errores));
  assert.ok(find(report.borrables, wt), JSON.stringify(report.conservados));
});

test("C51: a failed worktree-release still leaves the runs archived (archive before release)", () => {
  const repo = makeRepo(); const rag = fakeRagnar(); const s = setup();
  const into = addWorktree(repo, "int"); const wt = addWorktree(repo, "rag");
  writeRagnarMeta(wt, null); const content = withRuns(wt);
  setInactive(wt, 1);
  const env = { ...s.env, RAGNAR_BIN: rag.bin, FAKE_RAGNAR_RELEASE_REPLY: JSON.stringify({ released: false, reason: "residual" }) };
  const r = run(env, "limpiar", "--worktree", wt, "--into", into, "--aplicar");
  assert.equal(r.code, 1, r.stderr + r.stdout);
  assert.match(r.json.errores[0].error, /residual/);
  assert.deepEqual(rag.calls().map((c) => c[0]), ["worktree-release"]);
  assert.ok(exists(wt) && listed(repo, wt), "the worktree stays: the release refused");
  const dirs = archiveDirs(env);
  assert.equal(dirs.length, 1, "the runs are archived even though the release failed");
  assert.equal(fs.readFileSync(path.join(ragnarArchive(env), dirs[0], "runs", "a.log"), "utf8"), content);
});

test("C52: a removal failure after archiving says so and keeps the copy", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "cwd");
  const content = withRuns(wt);
  setInactive(wt, 30);
  // git cannot delete the folder it is running from: the delete fails after the archive already happened.
  const failed = run(env, "limpiar", "--repo", wt, "--aplicar");
  assert.equal(failed.code, 0, failed.stderr + failed.stdout);
  assert.equal(failed.json.borrados.length, 0, JSON.stringify(failed.json));
  assert.equal(failed.json.errores.length, 1, JSON.stringify(failed.json));
  const dirs = archiveDirs(env);
  assert.equal(dirs.length, 1, JSON.stringify(dirs));
  assert.match(failed.json.errores[0].error, /ya archivado en/);
  assert.ok(norm(failed.json.errores[0].error).includes(norm(path.join(ragnarArchive(env), dirs[0]))));
  assert.equal(fs.readFileSync(path.join(ragnarArchive(env), dirs[0], "runs", "a.log"), "utf8"), content);
});

test("C52: a retry that archives the same .ragnar/runs reuses the copy instead of adding another", () => {
  const repo = makeRepo(); const rag = fakeRagnar(); const s = setup();
  const into = addWorktree(repo, "int"); const wt = addWorktree(repo, "rag");
  writeRagnarMeta(wt, null); const content = withRuns(wt);
  setInactive(wt, 1);
  const refusing = { ...s.env, RAGNAR_BIN: rag.bin, FAKE_RAGNAR_RELEASE_REPLY: JSON.stringify({ released: false, reason: "residual" }) };
  const first = run(refusing, "limpiar", "--worktree", wt, "--into", into, "--aplicar");
  assert.equal(first.code, 1, first.stderr + first.stdout);
  assert.equal(archiveDirs(s.env).length, 1, "the first attempt archived before the release refused");
  const retry = run({ ...s.env, RAGNAR_BIN: rag.bin }, "limpiar", "--worktree", wt, "--into", into, "--aplicar");
  assert.equal(retry.code, 0, retry.stderr + retry.stdout);
  assert.equal(exists(wt), false);
  const dirs = archiveDirs(s.env);
  assert.equal(dirs.length, 1, "the identical copy is reused, not copied twice");
  assert.equal(fs.readFileSync(path.join(ragnarArchive(s.env), dirs[0], "runs", "a.log"), "utf8"), content);
  assert.equal(norm(retry.json.borrados[0].archivado), norm(path.join(ragnarArchive(s.env), dirs[0])));
});

test("C53: --into accepts a junction to the worktree root (it is the same folder)", () => {
  const repo = makeRepo(); const env = setup().env;
  const into = addWorktree(repo, "int"); const wt = addWorktree(repo, "w");
  git(into, "merge", "-q", "--ff-only", commitIn(wt));
  setInactive(wt, 1);
  const link = path.join(tmpDir("wt-link-"), "enlace");
  fs.symlinkSync(into, link, "junction");
  const r = run(env, "limpiar", "--worktree", wt, "--into", link, "--aplicar");
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(exists(wt), false);
});

// ---- Judgment-day round 1 (brief feedback-judgment-day-1-y-minors-b) ----

function expectOwnerWriteFailure(prepare, extraEnv = {}) {
  const repo = makeRepo(); const s = setup();
  const lock = lockPath(s.env);
  prepare(lock);
  const r = run({ ...s.env, WORKTREES_FAIL_OWNER_WRITE: "1", ...extraEnv }, "limpiar", "--repo", repo);
  assert.equal(r.code, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /EIO simulado/);
  assert.equal(fs.existsSync(lock), false, "a lock without owner must not stay");
}

test("A1: a failing owner write on the first take is an error and leaves no lock", () => {
  expectOwnerWriteFailure(() => {});
});

test("A1: a failing owner write on the retry after the holder released is an error and leaves no lock", () => {
  expectOwnerWriteFailure((lock) => fs.mkdirSync(lock), { WORKTREES_DROP_LOCK_BEFORE_STAT: "1" });
});

test("A1: a failing owner write when taking over a stale foreign lock is an error and leaves no lock", () => {
  expectOwnerWriteFailure((lock) => {
    fs.mkdirSync(lock);
    fs.writeFileSync(path.join(lock, "owner"), "999999-viejo");
    fs.utimesSync(lock, new Date(NOW - 3 * HOUR), new Date(NOW - 3 * HOUR));
  });
});

test("A1: with a failing owner write, a fresh foreign lock is still omitido and keeps its owner", () => {
  const repo = makeRepo(); const s = setup();
  const lock = lockPath(s.env);
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, "owner"), "999999-ajeno");
  fs.utimesSync(lock, new Date(NOW - 10 * 60 * 1000), new Date(NOW - 10 * 60 * 1000));
  const r = run({ ...s.env, WORKTREES_FAIL_OWNER_WRITE: "1" }, "limpiar", "--repo", repo);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.deepEqual(r.json, { omitido: "otra limpieza en curso" });
  assert.equal(fs.readFileSync(path.join(lock, "owner"), "utf8"), "999999-ajeno");
});

test("A2: an archive folder of another slug sharing the prefix is not reused", () => {
  const repo = makeRepo(); const s = setup();
  const wt = addWorktree(repo, "a");
  const content = withRuns(wt);
  setInactive(wt, 30);
  // `a-b-<stamp>-xxxxxx` starts with `a-` but belongs to the worktree `a-b`: same bytes, different owner.
  const decoy = "a-b-2026-01-01T00-00-00-000Z-abcdef";
  fs.mkdirSync(path.join(ragnarArchive(s.env), decoy, "runs"), { recursive: true });
  fs.writeFileSync(path.join(ragnarArchive(s.env), decoy, "runs", "a.log"), content);
  const r = aplicar(s.env, repo);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(r.json.borrados.length, 1, JSON.stringify(r.json));
  assert.notEqual(path.basename(r.json.borrados[0].archivado), decoy, "the decoy of another slug was reused");
  const dirs = archiveDirs(s.env);
  assert.equal(dirs.length, 2, JSON.stringify(dirs));
  assert.ok(dirs.some((name) => /^a-\d{4}-\d{2}-\d{2}T/.test(name)), JSON.stringify(dirs));
});

// ---- A3 / A4: links inside a worktree (junctions, symlinks) must never cost the data they point to ----

// Creates a junction, or skips the test with the error code when the machine does not allow it.
function junction(t, target, link) {
  try { fs.symlinkSync(target, link, "junction"); return true; } catch (error) {
    t.skip(`junction no disponible: ${error.code}`);
    return false;
  }
}
// A throwaway folder outside every worktree holding one file: what a junction points at.
function destinationWithFile(content = "no me borres\n", megabyte = false) {
  const dest = tmpDir("wt-destino-");
  fs.writeFileSync(path.join(dest, "x.txt"), content);
  if (megabyte) fs.writeFileSync(path.join(dest, "mb.bin"), Buffer.alloc(1024 * 1024, 7));
  return dest;
}
// Git must see the link as ignored, not as an untracked file that blocks `git worktree remove`.
function ignoreInRepo(repo, ...patterns) {
  const file = path.join(repo, ".git", "info", "exclude");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${patterns.join("\n")}\n`);
}
const survives = (dest, content = "no me borres\n") =>
  fs.existsSync(path.join(dest, "x.txt")) && fs.readFileSync(path.join(dest, "x.txt"), "utf8") === content;

test("A4: a worktree with ignored junctions (top level and inside node_modules) is deleted and the targets keep their files", (t) => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "con-enlaces");
  ignoreInRepo(repo, "link", "node_modules/");
  const first = destinationWithFile(); const second = destinationWithFile();
  fs.mkdirSync(path.join(wt, "node_modules"));
  if (!junction(t, first, path.join(wt, "link"))) return;
  if (!junction(t, second, path.join(wt, "node_modules", "pkg"))) return;
  setInactive(wt, 30);
  const r = aplicar(env, repo);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(r.json.borrados.length, 1, JSON.stringify(r.json));
  assert.equal(exists(wt), false);
  assert.ok(survives(first), "the target of link was emptied");
  assert.ok(survives(second), "the target of node_modules/pkg was emptied");
});

test("A4: a Ragnar worktree has its links removed before worktree-remove runs", (t) => {
  const repo = makeRepo(); const rag = fakeRagnar(); const env = { ...setup().env, RAGNAR_BIN: rag.bin };
  const wt = addWorktree(repo, "rag-enlace"); writeRagnarMeta(wt, null);
  ignoreInRepo(repo, "link");
  const dest = destinationWithFile();
  const link = path.join(wt, "link");
  if (!junction(t, dest, link)) return;
  setInactive(wt, 30);
  const r = aplicar(env, repo);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(rag.calls()[0][0], "worktree-remove");
  assert.ok(exists(wt), "the fake Ragnar deletes nothing");
  assert.throws(() => fs.lstatSync(link), { code: "ENOENT" });
  assert.ok(survives(dest));
});

test("A4: a link that cannot be removed keeps the worktree, reports it and frees nothing", (t) => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "enlace-firme");
  ignoreInRepo(repo, "link");
  const dest = destinationWithFile();
  if (!junction(t, dest, path.join(wt, "link"))) return;
  setInactive(wt, 30);
  const r = aplicar({ ...env, WORKTREES_FAIL_UNLINK: "1" }, repo);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(r.json.borrados.length, 0, JSON.stringify(r.json));
  assert.equal(r.json.errores.length, 1, JSON.stringify(r.json));
  assert.match(r.json.errores[0].error, /no se pudo quitar el enlace/);
  assert.ok(exists(wt));
  assert.ok(survives(dest));
  assert.equal(r.json.liberadoBytes, 0);
});

test("A4: a removal failure puts the junction back where it was", (t) => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "cwd-enlace");
  withRuns(wt);
  ignoreInRepo(repo, "link");
  const dest = destinationWithFile();
  const link = path.join(wt, "link");
  if (!junction(t, dest, link)) return;
  setInactive(wt, 30);
  // git cannot delete the folder it runs from (C52): the delete fails after the link was already removed.
  const failed = run(env, "limpiar", "--repo", wt, "--aplicar");
  assert.equal(failed.code, 0, failed.stderr + failed.stdout);
  assert.equal(failed.json.borrados.length, 0, JSON.stringify(failed.json));
  assert.equal(failed.json.errores.length, 1, JSON.stringify(failed.json));
  assert.match(failed.json.errores[0].error, /ya archivado en/);
  assert.doesNotMatch(failed.json.errores[0].error, /enlaces sin rehacer/);
  assert.ok(exists(wt));
  assert.ok(fs.lstatSync(link).isSymbolicLink(), "the junction was not put back");
  assert.equal(norm(fs.realpathSync.native(link)), norm(dest));
  assert.ok(survives(dest));
  assert.equal(failed.json.liberadoBytes, 0);
});

test("A4: a failing index read keeps the worktree, its link and the target", (t) => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "indice");
  ignoreInRepo(repo, "link");
  const dest = destinationWithFile();
  const link = path.join(wt, "link");
  if (!junction(t, dest, link)) return;
  setInactive(wt, 30);
  const r = aplicar({ ...env, WORKTREES_FAIL_LSFILES: "1" }, repo);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(r.json.borrados.length, 0, JSON.stringify(r.json));
  assert.match(r.json.errores[0].error, /no se pudo leer el índice/);
  assert.ok(exists(wt));
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.ok(survives(dest));
});

test("A4: a worktree without links is deleted even when the index read is forced to fail (it is never read)", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "sin-enlaces"); setInactive(wt, 30);
  const r = aplicar({ ...env, WORKTREES_FAIL_LSFILES: "1" }, repo);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(r.json.borrados.length, 1, JSON.stringify(r.json));
  assert.equal(exists(wt), false);
});

test("A4: a tracked symlink is not collected: the worktree is deleted as before", (t) => {
  const probeFolder = tmpDir("wt-probe-");
  try { fs.symlinkSync(path.join(probeFolder, "x"), path.join(probeFolder, "s"), "file"); } catch (error) {
    t.skip(`symlink no disponible: ${error.code}`);
    return;
  }
  const repo = makeRepo(); const env = setup().env;
  git(repo, "config", "core.symlinks", "true");
  const blobFile = path.join(tmpDir("wt-blob-"), "target.txt");
  fs.writeFileSync(blobFile, "a.txt");
  const blob = git(repo, "hash-object", "-w", blobFile);
  git(repo, "update-index", "--add", "--cacheinfo", `120000,${blob},link`);
  git(repo, "commit", "-q", "-m", "symlink trackeado");
  const wt = addWorktree(repo, "trackeado");
  if (!fs.lstatSync(path.join(wt, "link")).isSymbolicLink()) { t.skip("git no creó el symlink"); return; }
  setInactive(wt, 30);
  const r = aplicar(env, repo);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(r.json.borrados.length, 1, JSON.stringify(r.json));
  assert.equal(exists(wt), false);
});

test("A3: liberadoBytes does not count what a junction points at", (t) => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "chico-enlace");
  fs.writeFileSync(path.join(wt, "peso.bin"), Buffer.alloc(64 * 1024, 1));
  git(wt, "add", "peso.bin"); git(wt, "commit", "-q", "-m", "peso");
  git(repo, "merge", "-q", "--ff-only", git(wt, "rev-parse", "HEAD"));
  ignoreInRepo(repo, "link");
  const dest = destinationWithFile("hola\n", true);
  if (!junction(t, dest, path.join(wt, "link"))) return;
  setInactive(wt, 30);
  const expected = filesBytes(wt);
  assert.ok(expected < 1024 * 1024, "the MB of the target must not be inside the expected sum");
  const r = aplicar(env, repo);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(r.json.borrados.length, 1, JSON.stringify(r.json));
  assert.equal(r.json.liberadoBytes, expected);
});

test("A3: a failed delete frees nothing (C52 shape)", () => {
  const repo = makeRepo(); const env = setup().env;
  const wt = addWorktree(repo, "cwd-cero");
  withRuns(wt); setInactive(wt, 30);
  const failed = run(env, "limpiar", "--repo", wt, "--aplicar");
  assert.equal(failed.code, 0, failed.stderr + failed.stdout);
  assert.equal(failed.json.borrados.length, 0);
  assert.equal(failed.json.liberadoBytes, 0);
});
