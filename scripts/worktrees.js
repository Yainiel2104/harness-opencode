#!/usr/bin/env node
// Cleanup across the harness's worktrees. `.ragnar/meta.json` is the only owner of a worktree (Ragnar writes it
// through `ragnar dueno` / `ragnar worktree-adopt`); this script only reads it. `limpiar` reports; only with
// --aplicar does it delete, and always through Ragnar's own remove or a plain `git worktree remove` (which refuses
// dirty trees).
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const panel = require(path.join(__dirname, "..", "hooks", "panel.js"));

const LOCK_STALE_MS = 2 * 3600 * 1000;
const DEFAULT_HOURS_IDLE = 24;
const DEFAULT_HERMES_HOME = path.join(os.homedir(), "AppData", "Local", "hermes").replace(/\\/g, "/");
const DEFAULT_RAGNAR_BIN = `${DEFAULT_HERMES_HOME}/ragnar/bin/ragnar.mjs`;
const DEFAULT_RAGNAR_STATE_DIR = `${DEFAULT_HERMES_HOME}/ragnar/state`;
// Whitelisted on purpose: a typo like --repos must not silently do nothing.
const BOOLEAN_FLAGS = new Set(["aplicar"]);
const VALUE_FLAGS = new Set(["repo", "horas-inactivo", "informe", "worktree", "into"]);
const USAGE = [
  "Uso:",
  "  worktrees.js limpiar [--repo <ruta>]... [--horas-inactivo 24] [--informe <archivo>] [--aplicar]",
  "  worktrees.js limpiar --worktree <ruta> [--into <ruta de worktree | rama>] [--informe <archivo>] [--aplicar]",
].join("\n");

class ExitError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const nowMs = () => (process.env.WORKTREES_AHORA_MS ? Number(process.env.WORKTREES_AHORA_MS) : Date.now());
const stateDir = () => process.env.WORKTREES_STATE_DIR || path.join(os.homedir(), ".claude", "state");
const reposFile = () => process.env.WORKTREES_REPOS_FILE || path.join(os.homedir(), ".claude", "worktrees-repos.json");
// Ragnar's own state dir: the archive of attempt logs lives beside the registry it already keeps there.
const ragnarStateDir = () => process.env.WORKTREES_RAGNAR_STATE_DIR || DEFAULT_RAGNAR_STATE_DIR;
// Windows paths arrive with either slash and any case; unify before comparing.
const normalizePath = (p) => String(p).replace(/\\/g, "/").toLowerCase();
// Process command lines may also carry bash-style paths: "\ " escapes and /c/... drives. Applied to command
// lines only, never to the needle. Known limits: 8.3 short names (TRADES~1) and processes that only have the
// worktree as their cwd are not detected.
const normalizeCommandLine = (line) => normalizePath(String(line).replace(/\\ /g, " "))
  .replace(/(^|[\s"'=;])\/(?:cygdrive\/|mnt\/)?([a-z])\//g, "$1$2:/");
const IN_PROGRESS_MARKERS = ["rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG"];

function parseArgs(argv) {
  const flags = {};
  const repos = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw new ExitError(2, `Argumento inesperado: ${arg}\n${USAGE}`);
    const name = arg.slice(2);
    if (BOOLEAN_FLAGS.has(name)) { flags[name] = true; continue; }
    if (!VALUE_FLAGS.has(name)) throw new ExitError(2, `Opción desconocida: ${arg}\n${USAGE}`);
    const value = argv[++i];
    if (value === undefined) throw new ExitError(2, `Falta el valor de ${arg}\n${USAGE}`);
    if (name === "repo") repos.push(value); else flags[name] = value;
  }
  return { flags, repos };
}

function git(cwd, args, options = {}) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true, ...options });
  if (r.error) throw r.error;
  return { status: r.status, stdout: r.stdout.trim(), stderr: r.stderr.trim() };
}
function gitOk(cwd, args, options = {}) {
  const r = git(cwd, args, options);
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr || `exit ${r.status}`}`);
  return r.stdout;
}

// Commits the worktree's HEAD reflog remembers that no branch, tag or remote ref contains. Detached work can be
// abandoned by `checkout --detach main`: HEAD then looks merged and only the reflog still holds the commits.
// A reflog that cannot be read is an error, not a pass: any git failure throws so the worktree lands in errores,
// never in borrables. Both calls get a big buffer because a long history overflows the default one.
function hasUnreachableReflogCommits(worktree, repo, excludeRevs = ["--branches", "--tags", "--remotes"]) {
  const shas = gitOk(worktree, ["--no-optional-locks", "log", "-g", "--format=%H", "HEAD"], { maxBuffer: 64 * 1024 * 1024 });
  if (shas === "") return false;
  // -n 1: one unreachable commit is all we need, and it keeps the answer small whatever the reflog size.
  const r = spawnSync("git", ["rev-list", "--stdin", "-n", "1", "--not", ...excludeRevs], {
    cwd: repo, input: `${shas}\n`, encoding: "utf8", windowsHide: true,
  });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`git rev-list --stdin: ${r.stderr.trim() || `exit ${r.status}`}`);
  return r.stdout.trim() !== "";
}

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return undefined; }
}

function loadProcesses() {
  const processes = panel.listProcesses();
  if (!processes) throw new ExitError(1, "No pude listar los procesos; no es seguro decidir sin esa lista.");
  return processes;
}
const selfPanel = (processes) => panel.panelOf(processes, panel.selfPid());

// `.ragnar/meta.json` is the only owner a worktree has, and Ragnar writes it. A file that exists but cannot be
// read or parsed is an error, not an ownerless worktree: deleting it would throw away somebody's claim.
function readOwner(worktree) {
  const metaFile = path.join(worktree, ".ragnar", "meta.json");
  if (!fs.existsSync(metaFile)) return null;
  const meta = readJson(metaFile);
  if (meta === undefined) throw new Error(`meta.json ilegible: ${metaFile}`);
  return meta && meta.owner ? meta.owner : null;
}

// The lock is a folder whose `owner` file names its taker: `<pid>-<random>`. Releasing checks the token, so a run
// that lost the lock never deletes somebody else's.
function takeLock(lockDir) {
  fs.mkdirSync(path.dirname(lockDir), { recursive: true });
  const token = `${process.pid}-${crypto.randomBytes(8).toString("hex")}`;
  const take = () => {
    fs.mkdirSync(lockDir);
    try {
      // Test seam: a failing owner write (disk full, EIO) cannot be provoked reliably.
      if (process.env.WORKTREES_FAIL_OWNER_WRITE === "1") throw Object.assign(new Error("EIO simulado"), { code: "EIO" });
      fs.writeFileSync(path.join(lockDir, "owner"), token);
    } catch (error) {
      // A lock folder without its owner file looks like the old format and blocks every sweep for 2 h.
      fs.rmSync(lockDir, { recursive: true, force: true });
      throw error;
    }
    return token;
  };
  try { return take(); } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  // Test seam: another process releasing its lock inside this window cannot be provoked reliably on Windows.
  if (process.env.WORKTREES_DROP_LOCK_BEFORE_STAT === "1") {
    fs.rmSync(lockDir, { recursive: true, force: true });
  }
  // Read before the stat: a lock replaced after this read either looks fresh to the stat or carries another token.
  // A lock without an owner file is the old format: null.
  let staleToken = null;
  try { staleToken = fs.readFileSync(path.join(lockDir, "owner"), "utf8"); } catch { /* old format, or already gone */ }
  let stats;
  try { stats = fs.statSync(lockDir); } catch (error) {
    // The holder released it between our mkdir and now: one more try, and give up if somebody else got in.
    if (error.code !== "ENOENT") throw error;
    try { return take(); } catch (retryError) { if (retryError.code === "EEXIST") return null; throw retryError; }
  }
  if (nowMs() - stats.mtimeMs <= LOCK_STALE_MS) return null;
  // Test seam: another process taking the stale lock over inside this window cannot be provoked reliably on Windows.
  if (process.env.WORKTREES_FRESH_LOCK_AFTER_STALE_STAT) {
    fs.rmSync(lockDir, { recursive: true, force: true });
    fs.mkdirSync(lockDir);
    fs.writeFileSync(path.join(lockDir, "owner"), process.env.WORKTREES_FRESH_LOCK_AFTER_STALE_STAT);
  }
  const moved = `${lockDir}.${token}.viejo`;
  try { fs.renameSync(lockDir, moved); } catch { return null; }
  let movedToken = null;
  try { movedToken = fs.readFileSync(path.join(moved, "owner"), "utf8"); } catch { /* old format */ }
  if (movedToken !== staleToken) {
    // Somebody replaced the stale lock between our stat and our rename: what we moved is their fresh lock. Put it
    // back; if that fails, leave it where it is rather than delete a lock that is not ours.
    try { fs.renameSync(moved, lockDir); } catch { /* left in place */ }
    return null;
  }
  fs.rmSync(moved, { recursive: true, force: true });
  try { return take(); } catch (takeError) { if (takeError.code === "EEXIST") return null; throw takeError; }
}

function releaseLock(lockDir, token) {
  try {
    if (fs.readFileSync(path.join(lockDir, "owner"), "utf8") !== token) return;
  } catch { return; }
  fs.rmSync(lockDir, { recursive: true, force: true });
}

function parseWorktreeBlocks(porcelain) {
  return porcelain.split(/\r?\n\r?\n/).filter((b) => b.trim()).map((block) => {
    const lines = block.split(/\r?\n/);
    const entry = { ruta: null, head: null, locked: false, prunable: false };
    for (const line of lines) {
      if (line.startsWith("worktree ")) entry.ruta = line.slice(9);
      else if (line.startsWith("HEAD ")) entry.head = line.slice(5);
      else if (line === "locked" || line.startsWith("locked ")) entry.locked = true;
      else if (line === "prunable" || line.startsWith("prunable ")) entry.prunable = true;
    }
    return entry;
  });
}

function idleHours(worktree, now) {
  let newest = 0;
  try {
    const gitDir = gitOk(worktree, ["rev-parse", "--absolute-git-dir"]);
    for (const rel of ["index", "HEAD", path.join("logs", "HEAD")]) {
      try { newest = Math.max(newest, fs.statSync(path.join(gitDir, rel)).mtimeMs); } catch { /* absent */ }
    }
  } catch { /* fall through to the folder */ }
  if (!newest) {
    try { newest = fs.statSync(worktree).mtimeMs; } catch { return null; }
  }
  return Math.round(((now - newest) / 3600000) * 10) / 10;
}

function mainBranchRef(repo) {
  const present = ["main", "master"].filter((name) => git(repo, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`]).status === 0);
  if (present.length === 0) return null;
  if (present.length === 1) return `refs/heads/${present[0]}`;
  // Both exist: the trunk is whichever one the main checkout has checked out. main is only the tiebreaker.
  const common = git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const head = common.status === 0
    ? git(repo, ["--git-dir", common.stdout, "symbolic-ref", "-q", "--short", "HEAD"])
    : git(repo, ["symbolic-ref", "-q", "--short", "HEAD"]);
  return `refs/heads/${present.includes(head.stdout) ? head.stdout : "main"}`;
}

function classify(entry, ctx) {
  const { repo, processes, self, now, minHours, target, onlyForeignOwner } = ctx;
  const base = { ruta: entry.ruta, repo };
  const keep = (razon, inactivoHoras) => ({ conservado: { ...base, razon, inactivoHoras } });
  if (entry.prunable || !fs.existsSync(entry.ruta)) return keep("carpeta-borrada", null);
  const inactivoHoras = idleHours(entry.ruta, now);
  if (entry.locked) return keep("bloqueado", inactivoHoras);

  const owner = readOwner(entry.ruta);
  const verdict = panel.ownerVerdict({ owner, self, processes });
  // Single-worktree mode only yields to a foreign live owner: the caller may be the owner itself.
  if (onlyForeignOwner ? verdict === "ajeno" : verdict !== "huerfano") return keep("dueno-vivo", inactivoHoras);

  const ownChain = new Set(panel.ancestorsOf(panel.selfPid(), processes).map((proc) => proc.pid));
  const needle = normalizePath(entry.ruta);
  const inUse = processes.some(
    (proc) => !ownChain.has(proc.pid) && normalizeCommandLine(proc.commandLine ?? "").includes(needle),
  );
  if (inUse) return keep("proceso-vivo", inactivoHoras);

  // --no-optional-locks: a plain `git status` rewrites the index and would reset the very inactivity we measure.
  // The explicit flags beat the repo config (status.showUntrackedFiles=no would hide untracked files); ignored
  // files still do not count.
  const gitDir = gitOk(entry.ruta, ["rev-parse", "--absolute-git-dir"]);
  const dirtyTree = gitOk(entry.ruta, [
    "--no-optional-locks", "status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=none",
  ]) !== "";
  const operationInProgress = IN_PROGRESS_MARKERS.some((name) => fs.existsSync(path.join(gitDir, name)));
  if (dirtyTree || operationInProgress) return keep("cambios", inactivoHoras);

  const destination = target || (() => { const ref = mainBranchRef(repo); return ref && { ref, excludeRevs: undefined }; })();
  if (!destination) return keep("sin-rama-principal", inactivoHoras);
  const headSha = gitOk(entry.ruta, ["rev-parse", "HEAD"]);
  if (git(repo, ["merge-base", "--is-ancestor", headSha, destination.ref]).status !== 0) return keep("sin-mergear", inactivoHoras);
  if (hasUnreachableReflogCommits(entry.ruta, repo, destination.excludeRevs)) return keep("sin-mergear", inactivoHoras);

  if (minHours !== null && (inactivoHoras === null || inactivoHoras < minHours)) return keep("reciente", inactivoHoras);
  return {
    borrable: { ...base, ragnar: fs.existsSync(path.join(entry.ruta, ".ragnar", "meta.json")), inactivoHoras },
  };
}

function shortBranch(ref) { return ref.replace(/^refs\/heads\//, ""); }

function listEntries(repo) {
  // A folder that does not exist makes spawnSync fail with ENOENT, which reads like "git is not installed".
  if (!fs.existsSync(repo)) throw new Error(`no existe el repo: ${repo}`);
  return parseWorktreeBlocks(gitOk(repo, ["worktree", "list", "--porcelain"]));
}

// Windows answers the same folder in several spellings (8.3 names, junctions, drive case): ask the filesystem
// instead of comparing the strings the caller typed.
function samePath(a, b) {
  try { return normalizePath(fs.realpathSync.native(a)) === normalizePath(fs.realpathSync.native(b)); }
  catch { return normalizePath(path.resolve(a)) === normalizePath(path.resolve(b)); }
}

// Where "merged" is measured for --worktree: a folder means its HEAD, otherwise a branch. The destination is also
// excluded from the reflog check, so commits that reached it do not look abandoned.
function resolveTarget(repo, into) {
  if (into === undefined) return {};
  if (fs.existsSync(into) && fs.statSync(into).isDirectory()) {
    // `rev-parse HEAD` answers for whichever repo contains the folder, so anything but a worktree root would
    // measure a worktree nobody named: the folder has to be the toplevel git reports for it.
    const top = git(into, ["rev-parse", "--show-toplevel"]);
    if (top.status !== 0 || !samePath(top.stdout, into)) {
      throw new ExitError(2, `--into no es la raíz de un worktree: ${into}`);
    }
    const sha = gitOk(into, ["rev-parse", "HEAD"]);
    return { target: { ref: sha, excludeRevs: ["--branches", "--tags", "--remotes", sha] }, folder: true };
  }
  const ref = git(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${into}`]);
  if (ref.status !== 0) throw new ExitError(2, `--into no es una carpeta ni una rama: ${into}`);
  return { target: { ref: ref.stdout, excludeRevs: ["--branches", "--tags", "--remotes", ref.stdout] }, mainName: into };
}

function ragnarCall(args) {
  const bin = process.env.RAGNAR_BIN || DEFAULT_RAGNAR_BIN;
  const r = spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", windowsHide: true });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* not JSON */ }
  return { status: r.status, json, stderr: (r.stderr || "").trim() };
}

// The path under the nearest .worktrees folder, safe as a file name: `.worktrees/kai-paso1/Kai Asistente` gives
// `kai-paso1-Kai-Asistente`, so two worktrees with the same basename do not collide.
function archiveSlug(ruta) {
  const parts = String(ruta).split(/[\\/]+/).filter(Boolean);
  const at = parts.lastIndexOf(".worktrees");
  const rel = at >= 0 && at < parts.length - 1 ? parts.slice(at + 1).join("/") : path.basename(ruta);
  return rel.replace(/[^A-Za-z0-9._-]/g, "-");
}

// Whether two folders hold the same files with the same bytes; used to recognise the copy already taken.
function sameTree(a, b) {
  const walk = (dir, rel = "") => {
    const out = [];
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const childRel = rel ? path.join(rel, item.name) : item.name;
      if (item.isDirectory()) out.push(...walk(path.join(dir, item.name), childRel));
      else out.push(childRel);
    }
    return out.sort();
  };
  if (!fs.existsSync(a) || !fs.existsSync(b)) return false;
  const mine = walk(a); const theirs = walk(b);
  if (mine.length !== theirs.length || mine.some((file, i) => file !== theirs[i])) return false;
  return mine.every((file) => fs.readFileSync(path.join(a, file)).equals(fs.readFileSync(path.join(b, file))));
}

// `.ragnar/` is outside git, so `git worktree remove` deletes the attempt logs with the folder. They are copied
// into Ragnar's archive layout first: <state>/archive/<slug>-<stamp>-xxxxxx/runs. A retry after a failed delete
// finds its own copy (same runs, byte for byte) and reuses it instead of archiving the same logs twice.
function archiveRuns(ruta) {
  const runs = path.join(ruta, ".ragnar", "runs");
  if (!fs.existsSync(runs)) return { path: null };
  let dest = null;
  try {
    const root = path.join(ragnarStateDir(), "archive");
    fs.mkdirSync(root, { recursive: true });
    const slug = archiveSlug(ruta);
    // `a-b-<stamp>` starts with `a-` but belongs to the slug `a-b`: what follows the slug has to be the stamp.
    const previous = fs.readdirSync(root).find((name) => name.startsWith(`${slug}-`)
      && /^\d{4}-\d{2}-\d{2}T/.test(name.slice(slug.length + 1)) && sameTree(runs, path.join(root, name, "runs")));
    if (previous) return { path: path.join(root, previous), reused: true };
    const stamp = new Date(nowMs()).toISOString().replace(/[:.]/g, "-");
    dest = fs.mkdtempSync(path.join(root, `${slug}-${stamp}-`));
    fs.cpSync(runs, path.join(dest, "runs"), { recursive: true, errorOnExist: true, force: false });
    return { path: dest };
  } catch (error) {
    // Only dest is removed, so a retry does not pile up half-copied folders; the copy error is what matters.
    if (dest !== null) {
      try { fs.rmSync(dest, { recursive: true, force: true }); } catch { /* the copy error wins */ }
    }
    return { error: error.message };
  }
}

// Returns an error message, or null when the worktree is gone. `git worktree remove` takes `.ragnar/runs` with it,
// so the logs are archived before anything removes the folder, and a failed archive leaves the worktree standing.
// Ragnar's own worktree-remove archives on its own: that branch does not archive twice.
function removeWorktree(item, ctx, mainNameFor) {
  if (item.ragnar && !ctx.intoFolder) {
    const r = ragnarCall(["worktree-remove", "--worktree", item.ruta, "--main", mainNameFor(item)]);
    if (r.status !== 0 || !r.json || r.json.removed !== true) {
      return (r.json && (r.json.reason || (r.json.rechazado && `rechazado: ${r.json.rechazado}`)))
        || r.stderr || `ragnar worktree-remove: exit ${r.status}`;
    }
    return null;
  }
  const archived = archiveRuns(item.ruta);
  if (archived.error) return `no se pudo archivar .ragnar/runs: ${archived.error}`;
  if (archived.path) item.archivado = archived.path;
  if (item.ragnar) {
    // ragnar worktree-remove only accepts branches, so a folder destination releases ownership and lets git
    // remove. The release comes after the archive: a release that fails must not cost us the logs.
    const released = ragnarCall(["worktree-release", "--worktree", item.ruta]);
    if (released.status !== 0 || !released.json || released.json.released !== true) {
      return (released.json && released.json.reason) || released.stderr || `ragnar worktree-release: exit ${released.status}`;
    }
  }
  const r = git(item.repo, ["worktree", "remove", item.ruta]);
  if (r.status === 0) return null;
  const failure = r.stderr || `git worktree remove: exit ${r.status}`;
  // The logs are already safe, so a retry must know it and reuse that copy instead of archiving again.
  return item.archivado ? `${failure} (ya archivado en ${item.archivado})` : failure;
}

// A group folder (<x>/.worktrees/<group>/<repo>) left empty goes away; the .worktrees folder itself never does.
function removeEmptyGroupFolder(ruta) {
  // Test seam: a real EBUSY/EPERM on the folder cannot be provoked reliably on Windows.
  if (process.env.WORKTREES_FAIL_GROUP_RMDIR === "1") throw Object.assign(new Error("EBUSY simulado"), { code: "EBUSY" });
  const parent = path.dirname(ruta);
  if (path.basename(parent) === ".worktrees" || path.basename(path.dirname(parent)) !== ".worktrees") return;
  try { fs.rmdirSync(parent); } catch (error) {
    if (error.code !== "ENOTEMPTY" && error.code !== "ENOENT") throw error;
  }
}

// Walks a worktree once without ever entering a link: adds up the size of its regular files (what a delete frees)
// and collects the links it finds. A link must be taken off before git removes the folder: Git for Windows enters an
// ignored junction and empties the folder it points at, even outside the worktree.
// A file whose size cannot be read counts 0 (it never stops a delete); a folder that cannot be read does stop it,
// because the links inside would go unseen.
function walkWorktree(root) {
  let bytes = 0;
  const links = [];
  const pending = [root];
  while (pending.length) {
    const dir = pending.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (error) {
      if (error.code === "ENOENT") continue;
      throw new Error(`no se pudo recorrer ${dir}: ${error.code}`);
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        let destino;
        try { destino = fs.readlinkSync(full); } catch (error) {
          throw new Error(`no se pudo leer el enlace ${full}: ${error.code}`);
        }
        let isFolder = false;
        try { isFolder = fs.statSync(full).isDirectory(); } catch { /* a broken link is recreated as a file link */ }
        links.push({ ruta: full, destino, tipo: isFolder ? "junction" : "file" });
      } else if (entry.isDirectory()) {
        pending.push(full);
      } else if (entry.isFile()) {
        try { bytes += fs.lstatSync(full).size; } catch { /* unmeasurable: counts 0 */ }
      }
    }
  }
  return { bytes, links };
}

// Git deletes a tracked symlink as a plain file without entering it, and a tracked file that is gone makes
// `git worktree remove` refuse: only the links git does not track are taken off.
function untrackedLinks(root, links) {
  if (links.length === 0) return links;
  const listed = process.env.WORKTREES_FAIL_LSFILES === "1"
    ? { status: 1, stdout: "", stderr: "lectura simulada" }
    : git(root, ["ls-files", "-s", "-z"]);
  if (listed.status !== 0) throw new Error(`no se pudo leer el índice ${root}: ${listed.stderr || `exit ${listed.status}`}`);
  const key = (rel) => (process.platform === "win32" ? rel.toLowerCase() : rel);
  const tracked = new Set(listed.stdout.split("\0")
    .filter((line) => line.startsWith("120000 "))
    .map((line) => key(line.slice(line.indexOf("\t") + 1))));
  return links.filter((link) => !tracked.has(key(path.relative(root, link.ruta).split(path.sep).join("/"))));
}

// Takes each link off (never its target). A symlink to a folder can answer EPERM or EISDIR to unlink: rmdir without
// recursion removes the link itself. Stops at the first failure and says which links are already gone.
function unlinkLinks(links) {
  const removed = [];
  for (const link of links) {
    try {
      // Test seam: a real failure to remove a link cannot be provoked reliably on Windows.
      if (process.env.WORKTREES_FAIL_UNLINK === "1") throw Object.assign(new Error("EPERM simulado"), { code: "EPERM" });
      try { fs.unlinkSync(link.ruta); } catch (error) {
        if (error.code !== "EPERM" && error.code !== "EISDIR") throw error;
        fs.rmdirSync(link.ruta);
      }
      removed.push(link);
    } catch (error) {
      return { removed, error: `no se pudo quitar el enlace ${link.ruta}: ${error.code}` };
    }
  }
  return { removed, error: null };
}

// Puts back the links that were taken off; returns the ones that could not be. Node resolves a relative junction
// target against the process cwd, not against the link, so a junction is recreated from an absolute target.
function relinkLinks(links) {
  const notRestored = [];
  for (const link of links) {
    try {
      const target = link.tipo === "junction" ? path.resolve(path.dirname(link.ruta), link.destino) : link.destino;
      fs.symlinkSync(target, link.ruta, link.tipo);
    } catch { notRestored.push(link.ruta); }
  }
  return notRestored;
}
const notRestoredSuffix = (notRestored) => (notRestored.length ? ` (enlaces sin rehacer: ${notRestored.join(", ")})` : "");

function applyDeletions(report, ctxFor, mainNameFor) {
  const planned = report.borrables;
  delete report.borrables;
  report.aplicado = true;
  report.borrados = [];
  let freedBytes = 0;
  for (const item of planned) {
    try {
      // Fresh classification with a fresh process list: the report may be stale by now.
      const entry = listEntries(item.repo).find((e) => normalizePath(e.ruta) === normalizePath(item.ruta));
      const processes = loadProcesses();
      const ctx = ctxFor(item.repo);
      const verdict = entry
        ? classify(entry, { ...ctx, processes, self: selfPanel(processes), now: nowMs() })
        : { conservado: { ruta: item.ruta, repo: item.repo, razon: "carpeta-borrada", inactivoHoras: null } };
      if (!verdict.borrable) { report.conservados.push(verdict.conservado); continue; }
      const measured = walkWorktree(item.ruta);
      const links = untrackedLinks(item.ruta, measured.links);
      const unlinked = unlinkLinks(links);
      if (unlinked.error) {
        const notRestored = relinkLinks(unlinked.removed);
        report.errores.push({ ruta: item.ruta, error: unlinked.error + notRestoredSuffix(notRestored) });
        continue;
      }
      let failure;
      try { failure = removeWorktree(verdict.borrable, ctx, mainNameFor); } catch (error) { failure = error.message; }
      if (failure) {
        // A worktree that stays must stay as it was, links included.
        report.errores.push({ ruta: item.ruta, error: failure + notRestoredSuffix(relinkLinks(links)) });
        continue;
      }
      freedBytes += measured.bytes;
      report.borrados.push(verdict.borrable);
      // The empty group folder is a nicety: failing to remove it must not undo a delete that already happened.
      try { removeEmptyGroupFolder(item.ruta); } catch (error) {
        (report.avisos ||= []).push({ ruta: item.ruta, aviso: error.message });
      }
    } catch (error) {
      report.errores.push({ ruta: item.ruta, error: error.message });
    }
  }
  report.liberadoBytes = freedBytes;
}

function cmdLimpiar(flags, repoFlags) {
  const single = flags.worktree;
  let repos = repoFlags;
  if (!single && !repos.length) {
    const fromFile = readJson(reposFile());
    repos = Array.isArray(fromFile) ? fromFile : [];
  }
  if (!single && !repos.length) {
    throw new ExitError(2, "No hay repos: pasa --repo <ruta> o llena worktrees-repos.json.");
  }
  if (flags.into !== undefined && !single) throw new ExitError(2, "--into solo se usa junto con --worktree.");
  // The sweep knobs do nothing in single mode: it drops `reciente` and finds the repo from the worktree, so a caller
  // passing them expects a behavior it will not get.
  if (single && (repoFlags.length || flags["horas-inactivo"] !== undefined)) {
    throw new ExitError(2, "--repo y --horas-inactivo no se usan con --worktree.");
  }
  const minHours = flags["horas-inactivo"] === undefined ? DEFAULT_HOURS_IDLE : Number(flags["horas-inactivo"]);
  if (!Number.isFinite(minHours)) throw new ExitError(2, "--horas-inactivo debe ser un número.");
  if (minHours < 0) throw new ExitError(2, "--horas-inactivo no puede ser negativo.");

  const lockDir = path.join(stateDir(), "worktrees-limpieza.lock");
  // A sweep that finds the lock is simply skipped: exit 0, the lock belongs to the other run and the report is the
  // answer whoever called it reads. A single --worktree --aplicar did NOT delete anything, so it must not report
  // success: the caller would believe the worktree is gone. The return stays before the try: moving it inside
  // would run the finally and release a lock we do not own (the token check would stop it, but the intent is here).
  const lockToken = takeLock(lockDir);
  if (!lockToken) {
    return { result: { omitido: "otra limpieza en curso" }, exitCode: single && flags.aplicar ? 1 : 0 };
  }
  try {
    const processes = loadProcesses();
    const self = selfPanel(processes);
    const now = nowMs();
    const report = { fecha: new Date(now).toISOString(), aplicado: false, borrables: [], conservados: [], errores: [] };
    const targets = new Map();
    // Per-repo classification context; --worktree drops `reciente` and only yields to a foreign owner.
    const ctxFor = (repo) => ({
      repo, minHours: single ? null : minHours, onlyForeignOwner: Boolean(single),
      target: targets.get(repo)?.target, intoFolder: targets.get(repo)?.folder === true,
    });
    const classifyInto = (repo, entry) => {
      try {
        const verdict = classify(entry, { ...ctxFor(repo), processes, self, now });
        if (verdict.borrable) report.borrables.push(verdict.borrable); else report.conservados.push(verdict.conservado);
      } catch (error) {
        report.errores.push({ ruta: entry.ruta, error: error.message });
      }
    };

    if (single) {
      const singlePath = path.resolve(single);
      let repo; let entry;
      try {
        const blocks = listEntries(singlePath);
        repo = blocks[0].ruta;
        entry = blocks.slice(1).find((e) => normalizePath(e.ruta) === normalizePath(singlePath));
        if (!entry) throw new ExitError(2, `${single} no es un worktree enlazado de ${repo}.`);
        targets.set(repo, resolveTarget(repo, flags.into));
      } catch (error) {
        if (error instanceof ExitError) throw error;
        report.errores.push({ ruta: single, error: error.message });
        entry = undefined;
      }
      if (entry) classifyInto(repo, entry);
    } else {
      // The same repo can arrive several ways: another case, a trailing slash, or a path inside one of its
      // worktrees. The first porcelain block names the main checkout, which is the repo's real identity.
      const seen = new Set();
      for (const repo of repos) {
        let blocks;
        try { blocks = listEntries(repo); } catch (error) {
          report.errores.push({ ruta: repo, error: error.message });
          continue;
        }
        const identity = normalizePath(blocks[0].ruta);
        if (seen.has(identity)) continue;
        seen.add(identity);
        // The first block is the main checkout: never touched.
        for (const entry of blocks.slice(1)) classifyInto(repo, entry);
      }
    }

    if (flags.aplicar) {
      const mainNameFor = (item) => targets.get(item.repo)?.mainName || shortBranch(mainBranchRef(item.repo));
      applyDeletions(report, ctxFor, mainNameFor);
    }
    // --worktree prints only: the sweep writes the default report file so the skill and whoever reads the state
    // dir learn what happened without parsing stdout.
    if (flags.informe || !single) writeJsonAtomic(flags.informe || path.join(stateDir(), "worktrees-limpieza.json"), report);
    // Single-worktree mode answers with its exit code: 1 when --aplicar deleted nothing (errors and avisos are in
    // the report; an aviso never counts against a delete that happened).
    const failed = single && flags.aplicar && report.borrados.length === 0;
    return { result: report, exitCode: failed ? 1 : 0 };
  } finally {
    releaseLock(lockDir, lockToken);
  }
}

function main(argv) {
  const [command, ...rest] = argv;
  const { flags, repos } = parseArgs(rest);
  if (command === "limpiar") return cmdLimpiar(flags, repos);
  throw new ExitError(2, `Subcomando desconocido: ${command ?? "(ninguno)"}\n${USAGE}`);
}

try {
  const outcome = main(process.argv.slice(2));
  console.log(JSON.stringify(outcome.result, null, 2));
  process.exitCode = outcome.exitCode ?? 0;
} catch (error) {
  console.error(error instanceof ExitError ? error.message : `Error: ${error.message}`);
  process.exitCode = error instanceof ExitError ? error.code : 1;
}
