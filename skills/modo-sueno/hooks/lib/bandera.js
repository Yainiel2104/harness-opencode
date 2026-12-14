// Per-session state of modo-sueno: the flag, the authorizations, the queue for the morning and the log.
// Several Claude Code sessions run at once on the same machine; each one owns one file per folder and no
// function reads or writes another session's file.
//
//   <dir>/sesiones/<safeId>.json        flag (the file existing means the sleep mode is on)
//   <dir>/autorizaciones/<safeId>.json  authorizations the user gave to that session (array)
//   <dir>/apagadas/                     flags and authorizations archived when the mode is turned off
//
// MODO_SUENO_DIR overrides the base folder (default ~/.config/opencode/modo-sueno); the tests always set it.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const TIPOS = ["main", "push", "borrado", "deploy"];
const TTL_MS = 7 * 24 * 3600 * 1000;
const AUTH_TTL_MS = 15 * 60 * 1000;
const MAX_DETALLE = 300;

// Secrets that show up in a command line, as the shapes people really type. Replaced before the text
// is cut or written: a half-cut token would no longer match its rule.
const SECRET_RULES = [
  [/("(?:password|passwd|token|secret|api_?key|apikey|authorization|access_?token|refresh_?token|client_?secret|private_?key)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi, '$1"***"'],
  [/\b((?:proxy-)?authorization|x-api-key|api-key|x-auth-token|private-token|cookie)(\s*:\s*)[^'"\r\n]+/gi, "$1$2***"],
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s:@\/]+:)[^\s@\/]+@/gi, "$1***@"],
  [/\b([A-Za-z0-9_]*(?:pass(?:word|wd)?|pwd|secret|token|api_?key|access_?key|private_?key|credentials?|auth))(\s*=\s*)("[^"]*"|'[^']*'|[^\s;&|]+)/gi, "$1$2***"],
  [/(--?(?:pass(?:word|wd)?|token|secret|api-?key|access-key|secret-key|auth-token|client-secret))\s+("[^"]*"|'[^']*'|[^\s;&|]+)/gi, "$1 ***"],
  [/(\bmysql\w*\b[^;&|\r\n]*?\s-p)([^\s;&|]+)/gi, "$1***"],
  [/(\bcurl\b[^;&|\r\n]*?\s(?:-u|--user)[\s=]*)([^\s:;&|]+):([^\s;&|]+)/gi, "$1$2:***"],
  [/(\b(?:sshpass|docker\s+login)\b[^;&|\r\n]*?\s-p\s*)([^\s;&|]+)/gi, "$1***"],
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+\/=-]{6,}/gi, "$1 ***"],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|glpat-[A-Za-z0-9_-]{20,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/g, "***"],
];

// "-p" is redacted only behind mysql, sshpass and docker login: in "docker run -p 8080:80" and
// "ssh -p 22" it is a port. "curl -u" only when it carries user:password.
function redactSecrets(text) {
  let out = String(text === undefined || text === null ? "" : text);
  for (const [re, by] of SECRET_RULES) out = out.replace(re, by);
  return out;
}

// The secret rules are quadratic on long runs of "." and "-" (64 KB of "a-" take 2.2 s) and only the
// head of a text reaches the cola or the bitácora: redact the head alone. A word cut at the end is
// dropped whole, since half a secret matches no rule.
const REDACT_WINDOW = 4096;

function redactHead(text) {
  let s = String(text === undefined || text === null ? "" : text);
  let cut = false;
  if (s.length > REDACT_WINDOW) {
    s = s.slice(0, REDACT_WINDOW);
    const ws = s.search(/\s\S*$/);
    s = ws === -1 ? "" : s.slice(0, ws);
    cut = true;
  }
  return { text: redactSecrets(s), cut };
}

function redactForLog(text) {
  const head = redactHead(text);
  return head.cut ? `${head.text}…` : head.text;
}

// Windows refuses a rename while another process has the destination open (it reports EPERM, EACCES or
// EBUSY), and the hooks of one session run several at a time: each one reads the flag and writes it back.
const RETRYABLE_RENAME = new Set(["EPERM", "EACCES", "EBUSY"]);
const RENAME_ATTEMPTS = 50;
const RENAME_WAIT_MS = 10;

function baseDir(env = process.env) {
  return (env && env.MODO_SUENO_DIR) || path.join(os.homedir(), ".claude", "modo-sueno");
}

function safeId(sessionId) {
  return String(sessionId).replace(/[^\w-]/g, "_");
}

function pad(n) {
  return String(n).padStart(2, "0");
}

// Local "AAAA-MM-DD HH:MM", the same shape as the rest of the harness.
function stamp(date = new Date()) {
  const d = date || new Date();
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    ` ${pad(d.getHours())}:${pad(d.getMinutes())}`
  );
}

// Compact stamp for archived file names: AAAAMMDD-HHMM.
function nameStamp(date = new Date()) {
  return stamp(date).replace(/[-:]/g, "").replace(" ", "-");
}

function flagPath(sessionId, dir = baseDir()) {
  return path.join(dir, "sesiones", `${safeId(sessionId)}.json`);
}

function authPath(sessionId, dir = baseDir()) {
  return path.join(dir, "autorizaciones", `${safeId(sessionId)}.json`);
}

// A flag that exists but cannot be read still counts as the mode being on: the guard stays up and
// the writers leave its bytes alone. It has no paths, so nothing can name them.
function unreadableFlag(sessionId) {
  return { ilegible: true, sessionId: String(sessionId), plan: null, ledger: null, bitacora: null, cola: null };
}

function readFlag(sessionId, dir = baseDir()) {
  if (!sessionId) return null;
  let raw;
  try {
    raw = fs.readFileSync(flagPath(sessionId, dir), "utf8");
  } catch (err) {
    // Only "there is no flag" means off. Any other error (a folder in its place, permissions) keeps the guard on.
    if (err && (err.code === "ENOENT" || err.code === "ENOTDIR")) return null;
    return unreadableFlag(sessionId);
  }
  try {
    const flag = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
    if (flag && typeof flag === "object" && !Array.isArray(flag)) return flag;
  } catch {}
  return unreadableFlag(sessionId);
}

function isOn(sessionId, dir = baseDir()) {
  return readFlag(sessionId, dir) !== null;
}

// Synchronous sleep: the hooks are short-lived processes and Node has no other way to wait in the middle
// of a synchronous write.
const RETRY_SLEEP = new Int32Array(new SharedArrayBuffer(4));

function retryWait() {
  Atomics.wait(RETRY_SLEEP, 0, 0, RENAME_WAIT_MS);
}

// One lock per session for every read-modify-write of its flag and its authorizations: a hook that
// reads the flag while another one writes it back would lose the other's change. A lock older than
// LOCK_STALE_MS was left by a killed process and is broken; after LOCK_WAIT_MS the write goes ahead
// without it, because a hook must answer before its timeout. MODO_SUENO_LOCK_WAIT_MS changes the
// wait (tests only), never past 20 s: the hook's timeout is 30 s.
const LOCK_STALE_MS = 5000;
function lockWaitMs() {
  const n = Number(process.env.MODO_SUENO_LOCK_WAIT_MS);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 20000) : 2000;
}
const heldLocks = new Set();
// Windows answers EPERM or EACCES while the previous holder's folder is still being deleted.
const LOCK_BUSY = new Set(["EEXIST", "EPERM", "EACCES"]);

function lockPath(sessionId, dir) {
  return path.join(dir, "sesiones", `${safeId(sessionId)}.lock`);
}

function withSessionLock(sessionId, dir, fn) {
  const lock = lockPath(sessionId, dir);
  if (heldLocks.has(lock)) return fn();
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const deadline = Date.now() + lockWaitMs();
  let mine = false;
  while (!mine) {
    try {
      fs.mkdirSync(lock);
      mine = true;
    } catch (err) {
      if (!err || !LOCK_BUSY.has(err.code)) break;
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) fs.rmdirSync(lock);
      } catch {}
      if (Date.now() > deadline) break;
      retryWait();
    }
  }
  if (!mine) return fn();
  heldLocks.add(lock);
  try {
    return fn();
  } finally {
    heldLocks.delete(lock);
    try {
      fs.rmdirSync(lock);
    } catch {}
  }
}

// fs.renameSync that waits and retries when Windows blocks it because someone else is reading the target.
// `guard`, when given, runs before every attempt (the first one too): returning false means "do not go on"
// and this returns false. Returns true when the rename happened. A real permission error costs ~0.5 s of
// waits (50 attempts x 10 ms), up to ~1 s here because Windows stretches each short wait. Without a
// blocking reader the first attempt succeeds and nothing is waited.
function renameWithRetry(from, to, guard) {
  let last = null;
  for (let attempt = 0; attempt < RENAME_ATTEMPTS; attempt += 1) {
    if (guard && !guard()) return false;
    try {
      fs.renameSync(from, to);
      return true;
    } catch (err) {
      if (!err || !RETRYABLE_RENAME.has(err.code)) throw err;
      last = err;
      if (attempt < RENAME_ATTEMPTS - 1) retryWait();
    }
  }
  throw last;
}

function dropTmp(tmp) {
  try {
    fs.unlinkSync(tmp);
  } catch {}
}

// Write through a temp file and rename, so a reader never sees half a JSON. Returns false when `guard`
// stopped the rename (nothing was written); throws if the rename failed, and then leaves no temp file.
function writeJson(file, value, guard) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  let renamed;
  try {
    renamed = renameWithRetry(tmp, file, guard);
  } catch (err) {
    dropTmp(tmp);
    throw err;
  }
  if (!renamed) {
    dropTmp(tmp);
    return false;
  }
  return true;
}

function pruneOld(dir, skip = []) {
  let files;
  try {
    files = fs.readdirSync(dir);
  } catch {
    return;
  }
  const skipped = new Set(skip.filter(Boolean).map((p) => path.resolve(p).toLowerCase()));
  for (const f of files) {
    const p = path.join(dir, f);
    if (skipped.has(path.resolve(p).toLowerCase())) continue;
    try {
      if (Date.now() - fs.statSync(p).mtimeMs > TTL_MS) fs.unlinkSync(p);
    } catch {}
  }
}

function normalizeStop(stop) {
  const s = stop && typeof stop === "object" ? stop : {};
  return {
    bloqueos: Number.isFinite(s.bloqueos) ? s.bloqueos : 0,
    huella: s.huella === undefined ? null : s.huella,
    ledger: s.ledger === undefined ? null : s.ledger,
  };
}

function bitacoraHeader(sessionId, flag) {
  return (
    "# Bitácora del modo sueño\n\n" +
    `- Sesión: ${sessionId}\n` +
    `- Plan: ${flag.plan}\n` +
    `- Ledger: ${flag.ledger}\n` +
    `- Cola: ${flag.cola}\n` +
    `- Encendido: ${flag.encendido}\n\n` +
    "## Decisiones\n\n"
  );
}

function colaHeader() {
  return (
    "# Cola para la mañana\n\n" +
    "Lo que el modo sueño no hizo porque necesita al usuario: qué, cuándo y por qué.\n\n"
  );
}

// Write a header only the first time: turning on again must not wipe what the night already wrote.
function createIfMissing(file, text) {
  if (fs.existsSync(file)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function gitLine(cwd, args) {
  const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: 5000, windowsHide: true });
  if (r.error || r.status !== 0) return null;
  return String(r.stdout).trim() || null;
}

// The cola copies refused commands and sits next to a ledger that gets committed: keep it out of
// git through info/exclude, which is local and never committed. Best effort and silent.
function ignoreInGit(file) {
  try {
    const dir = path.dirname(file);
    const top = gitLine(dir, ["rev-parse", "--show-toplevel"]);
    const excl = gitLine(dir, ["rev-parse", "--git-path", "info/exclude"]);
    if (!top || !excl) return;
    const realDir = fs.realpathSync.native(dir);
    const realTop = fs.realpathSync.native(path.resolve(top));
    const rel = path.relative(realTop, path.join(realDir, path.basename(file))).split(path.sep).join("/");
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return;
    const line = "/" + rel.replace(/[\\*?[\]!# ]/g, "\\$&");
    const exclude = path.resolve(dir, excl);
    let current = "";
    try {
      current = fs.readFileSync(exclude, "utf8");
    } catch {}
    if (current.split(/\r?\n/).includes(line)) return;
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    fs.appendFileSync(exclude, (current && !current.endsWith("\n") ? "\n" : "") + line + "\n");
  } catch {}
}

// Keep only the authorizations that are still fresh; an entry without `ts` (old format) is dropped.
function dropStaleAuthorizations(sessionId, dir, now) {
  const file = authPath(sessionId, dir);
  if (!fs.existsSync(file)) return;
  let list;
  try {
    list = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    list = [];
  }
  const arr = Array.isArray(list) ? list : [];
  const keep = arr.filter(
    (a) => a && typeof a.ts === "number" && now.getTime() - a.ts <= AUTH_TTL_MS,
  );
  writeJson(file, keep);
}

function turnOn(opts, dir = baseDir(), now = new Date()) {
  const o = opts || {};
  const when = now || new Date();
  const sessionId = o.sessionId;

  if (typeof sessionId !== "string" || !sessionId.trim()) {
    throw new Error("falta --sesion (el session_id de esta sesión)");
  }
  if (typeof o.plan !== "string" || !path.isAbsolute(o.plan)) {
    throw new Error("el plan debe ser una ruta absoluta");
  }
  if (typeof o.ledger !== "string" || !path.isAbsolute(o.ledger)) {
    throw new Error("el ledger debe ser una ruta absoluta");
  }
  if (!fs.existsSync(o.plan)) throw new Error(`no existe el plan ${o.plan}`);
  const ledgerDir = path.dirname(o.ledger);
  if (!fs.existsSync(ledgerDir)) throw new Error(`no existe la carpeta del ledger ${ledgerDir}`);
  if (o.bitacora !== undefined && (typeof o.bitacora !== "string" || !path.isAbsolute(o.bitacora))) {
    throw new Error("la bitácora debe ser una ruta absoluta");
  }
  if (o.cola !== undefined && (typeof o.cola !== "string" || !path.isAbsolute(o.cola))) {
    throw new Error("la cola debe ser una ruta absoluta");
  }

  return withSessionLock(sessionId, dir, () => turnOnLocked(o, dir, when));
}

function turnOnLocked(o, dir, when) {
  const sessionId = o.sessionId;
  const ledgerDir = path.dirname(o.ledger);
  const file = flagPath(sessionId, dir);
  // Read before pruning: turning on again continues the state of this session, it does not reset it.
  // An unreadable flag has nothing to continue from: the new one starts clean.
  const read = readFlag(sessionId, dir);
  const previous = read && read.ilegible ? null : read;

  pruneOld(path.join(dir, "sesiones"), [file, lockPath(sessionId, dir)]);
  pruneOld(path.join(dir, "autorizaciones"), [authPath(sessionId, dir)]);
  dropStaleAuthorizations(sessionId, dir, when);

  const ent = stamp(when);
  const bitacora = o.bitacora || (previous && previous.bitacora) || path.join(ledgerDir, "bitacora-sueno.md");
  const cola = o.cola || (previous && previous.cola) || path.join(ledgerDir, "cola-manana.md");

  const flag = {
    version: 1,
    sessionId,
    plan: o.plan,
    ledger: o.ledger,
    bitacora,
    cola,
    encendido: (previous && previous.encendido) || ent,
    actualizado: ent,
    autorizacionesDesde: when.getTime() - AUTH_TTL_MS,
    actividad:
      previous && Number.isFinite(previous.actividad) ? previous.actividad : 0,
    stop: normalizeStop(previous && previous.stop),
  };

  createIfMissing(o.ledger, "# Ledger\n\n");
  createIfMissing(bitacora, bitacoraHeader(sessionId, flag));
  createIfMissing(cola, colaHeader());
  ignoreInGit(cola);
  writeJson(file, flag);
  return flag;
}

function updateFlag(sessionId, mutate, dir = baseDir()) {
  if (!sessionId || !fs.existsSync(flagPath(sessionId, dir))) return null;
  return withSessionLock(sessionId, dir, () => updateFlagLocked(sessionId, mutate, dir));
}

function updateFlagLocked(sessionId, mutate, dir) {
  const file = flagPath(sessionId, dir);
  const flag = readFlag(sessionId, dir);
  // Unreadable: without plan or ledger there is nothing to rebuild it from, and rewriting it would
  // "repair" the flag without the user.
  if (!flag || flag.ilegible === true) return null;
  let next = flag;
  if (typeof mutate === "function") {
    // The mutation may turn the mode off; the flag on disk is what decides, checked before the rename.
    const out = mutate(flag);
    if (out && typeof out === "object") next = out;
  }
  next.actualizado = stamp();
  const wrote = writeJson(file, next, () => fs.existsSync(file));
  // false: another process turned the mode off before this write; writing it back would revive it.
  return wrote ? next : null;
}

// First free name in the archive folder: base, base-2, base-3...
function freeName(dir, base, ext) {
  let candidate = path.join(dir, `${base}${ext}`);
  let n = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${base}-${n}${ext}`);
    n += 1;
  }
  return candidate;
}

function turnOff(sessionId, dir = baseDir(), now = new Date()) {
  if (!sessionId || !fs.existsSync(flagPath(sessionId, dir))) return null;
  return withSessionLock(sessionId, dir, () => turnOffLocked(sessionId, dir, now));
}

function turnOffLocked(sessionId, dir, now) {
  const file = flagPath(sessionId, dir);
  if (!fs.existsSync(file)) return null;

  const apagadas = path.join(dir, "apagadas");
  fs.mkdirSync(apagadas, { recursive: true });
  const base = `${safeId(sessionId)}-${nameStamp(now || new Date())}`;

  const target = freeName(apagadas, base, ".json");
  renameWithRetry(file, target);

  const authFile = authPath(sessionId, dir);
  if (fs.existsSync(authFile)) {
    try {
      renameWithRetry(authFile, freeName(apagadas, base, ".autorizaciones.json"));
    } catch {
      // No authorization of this session may stay alive after the mode is off; if it cannot be archived,
      // the mode still turns off: the user's order wins over keeping the record.
      try {
        fs.unlinkSync(authFile);
      } catch {}
    }
  }
  return target;
}

function readAuthorizations(sessionId, dir = baseDir()) {
  if (!sessionId) return [];
  try {
    const list = JSON.parse(fs.readFileSync(authPath(sessionId, dir), "utf8"));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function addAuthorization(sessionId, auth, dir = baseDir(), now = new Date()) {
  if (typeof sessionId !== "string" || !sessionId.trim()) {
    throw new Error("falta --sesion (el session_id de esta sesión)");
  }
  const a = auth || {};
  if (!TIPOS.includes(a.tipo)) {
    throw new Error(`tipo de autorización inválido: ${a.tipo} (usa ${TIPOS.join(", ")})`);
  }
  const when = now || new Date();
  const patron = typeof a.patron === "string" && a.patron.trim() ? a.patron.trim() : null;
  const entry = { tipo: a.tipo, patron, at: stamp(when), ts: when.getTime() };
  return withSessionLock(sessionId, dir, () => {
    const list = readAuthorizations(sessionId, dir).concat([entry]);
    writeJson(authPath(sessionId, dir), list);
    return list;
  });
}

function appendCola(flag, entry, now = new Date()) {
  if (!flag || !flag.cola) return;
  const e = entry || {};
  const head = redactHead(e.detalle);
  let detalle = head.text.replace(/\r?\n/g, " ⏎ ").replace(/`/g, "'");
  if (detalle.length > MAX_DETALLE) detalle = `${detalle.slice(0, MAX_DETALLE)}…`;
  else if (head.cut) detalle = `${detalle}…`;
  fs.mkdirSync(path.dirname(flag.cola), { recursive: true });
  fs.appendFileSync(flag.cola, `- ${stamp(now)} · ${e.tipo}: \`${detalle}\` — ${e.motivo}\n`);
}

function appendBitacora(flag, text) {
  if (!flag || !flag.bitacora) return;
  fs.mkdirSync(path.dirname(flag.bitacora), { recursive: true });
  fs.appendFileSync(flag.bitacora, text === undefined || text === null ? "" : String(text));
}

function nextDecisionNumber(flag) {
  let text = "";
  try {
    if (flag && flag.bitacora) text = fs.readFileSync(flag.bitacora, "utf8").normalize("NFC");
  } catch {}
  const matches = text.match(/^## Decisión \d+/gm);
  return (matches ? matches.length : 0) + 1;
}

module.exports = {
  TIPOS,
  TTL_MS,
  AUTH_TTL_MS,
  redactSecrets,
  redactForLog,
  lockWaitMs,
  baseDir,
  safeId,
  stamp,
  flagPath,
  readFlag,
  isOn,
  turnOn,
  updateFlag,
  turnOff,
  addAuthorization,
  readAuthorizations,
  appendCola,
  appendBitacora,
  nextDecisionNumber,
};
