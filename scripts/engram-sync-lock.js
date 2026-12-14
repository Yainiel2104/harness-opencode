#!/usr/bin/env node
// Sync lock for the Engram memory repo: one sync per repo at a time, no waiting.
// The lock is a folder inside <gitDir> (git never sees it), created with fs.mkdirSync without
// `recursive`: that is atomic on Windows and fails with EEXIST, so the mkdir decides the winner.
// Renaming a folder is NOT atomic there (measured: several processes got ok and only one folder
// survives, named by the last one), so a lock folder is never renamed: the reclaim is serialized
// by a second folder, the gate, also created with mkdir.
const fs = require("node:fs");
const path = require("node:path");

// A live owner must never look stale: one push pass with all its timeouts holds the lock 1470 s,
// and with a pending it repeats once without releasing (2940 s = 49 min). 60 min leaves margin.
const STALE_MS = 60 * 60 * 1000;
// A lock folder with no owner.json (the owner died between mkdir and write) is orphan and only
// claimable once its mtime is older than this.
const ORPHAN_DIR_MS = 30 * 1000;

const LOCK_NAME = "engram-sync.lock";
const OWNER_FILE = "owner.json";
const PENDING_NAME = "engram-sync.pending";

function pidVivo(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists and belongs to somebody else, so it counts as alive.
    return error.code === "EPERM";
  }
}

// null when the folder has no readable owner.json: that is the orphan state.
function leerDueno(lockPath) {
  try {
    const owner = JSON.parse(fs.readFileSync(path.join(lockPath, OWNER_FILE), "utf8"));
    if (!owner || typeof owner !== "object" || !Number.isInteger(owner.pid) || typeof owner.startedAt !== "number") {
      return null;
    }
    return { pid: owner.pid, startedAt: owner.startedAt, op: typeof owner.op === "string" ? owner.op : null };
  } catch {
    return null;
  }
}

function mismoDueno(a, b) {
  if (a === null || b === null) return a === b;
  return a.pid === b.pid && a.startedAt === b.startedAt;
}

function estaVencido(lockPath, dueno, { now, isAlive }) {
  if (dueno === null) {
    try {
      return now - fs.statSync(lockPath).mtimeMs > ORPHAN_DIR_MS;
    } catch {
      return false;
    }
  }
  if (!isAlive(dueno.pid)) return true;
  return now - dueno.startedAt > STALE_MS;
}

// true: created and owned. false: somebody else holds it (EEXIST). "error": any other fs failure,
// including failing to write owner.json after the mkdir (then its own folder is removed).
function crear(lockPath, owner) {
  try {
    fs.mkdirSync(lockPath);
  } catch (error) {
    return error.code === "EEXIST" ? false : "error";
  }
  try {
    fs.writeFileSync(path.join(lockPath, OWNER_FILE), JSON.stringify(owner));
    return true;
  } catch {
    try {
      fs.rmSync(lockPath, { recursive: true, force: true });
    } catch {}
    return "error";
  }
}

// Removes the folder only if owner.json still carries this pid and this startedAt; a lock somebody
// reclaimed is left alone. Calling it twice does not throw.
function soltar(lockPath, { pid, startedAt }) {
  const dueno = leerDueno(lockPath);
  if (dueno === null || dueno.pid !== pid || dueno.startedAt !== startedAt) return;
  try {
    fs.rmSync(lockPath, { recursive: true, force: true });
  } catch {}
}

// Opens the gate: the second folder that serializes reclaimers. EEXIST means another one is
// inside. A gate older than ORPHAN_DIR_MS means its reclaimer died in there: remove it and try
// once more, and a second EEXIST loses.
function abrirPuerta(gatePath, now) {
  try {
    fs.mkdirSync(gatePath);
    return true;
  } catch (error) {
    if (error.code !== "EEXIST") return false;
  }
  let edad;
  try {
    edad = now - fs.statSync(gatePath).mtimeMs;
  } catch {
    return false;
  }
  if (!(edad > ORPHAN_DIR_MS)) return false;
  try {
    fs.rmdirSync(gatePath);
  } catch {
    return false;
  }
  try {
    fs.mkdirSync(gatePath);
    return true;
  } catch {
    return false;
  }
}

// The 6 steps of the reclaim: judge (already done by the caller), open the gate, re-read the
// owner inside it, remove the stale folder, create the lock again (mkdir decides) and close the
// gate in a finally, winning or losing. No folder is ever renamed.
function reclamar(lockPath, juzgado, { pid, startedAt, now, op, isAlive }) {
  const gatePath = `${lockPath}.reclaim`;
  if (!abrirPuerta(gatePath, now)) return { ok: false, dueno: leerDueno(lockPath) };
  try {
    let borrar = false;
    if (fs.existsSync(lockPath)) {
      const actual = leerDueno(lockPath);
      // Went away while we read it: the mkdir of step 5 decides.
      if (actual !== null || fs.existsSync(lockPath)) {
        if (!mismoDueno(actual, juzgado)) return { ok: false, dueno: actual };
        if (!estaVencido(lockPath, actual, { now, isAlive })) return { ok: false, dueno: actual };
        borrar = true;
      }
    }
    if (borrar) {
      try {
        fs.rmSync(lockPath, { recursive: true, force: true });
      } catch {
        return { ok: false, dueno: leerDueno(lockPath) };
      }
    }
    const creado = crear(lockPath, { pid, startedAt, op });
    if (creado === true) return { ok: true, soltar: () => soltar(lockPath, { pid, startedAt }) };
    return { ok: false, dueno: leerDueno(lockPath) };
  } finally {
    try {
      fs.rmdirSync(gatePath);
    } catch {
      // A gate that cannot be removed does not change the result.
    }
  }
}

function tomarCandado(gitDir, { op, pid = process.pid, now = Date.now(), isAlive = pidVivo } = {}) {
  const lockPath = path.join(gitDir, LOCK_NAME);
  const creado = crear(lockPath, { pid, startedAt: now, op });
  if (creado === true) return { ok: true, soltar: () => soltar(lockPath, { pid, startedAt: now }) };
  if (creado === "error") return { ok: false, dueno: leerDueno(lockPath) };
  const dueno = leerDueno(lockPath);
  if (!estaVencido(lockPath, dueno, { now, isAlive })) return { ok: false, dueno };
  return reclamar(lockPath, dueno, { pid, startedAt: now, now, op, isAlive });
}

function verCandado(gitDir) {
  return leerDueno(path.join(gitDir, LOCK_NAME));
}

function leerPendiente(gitDir) {
  try {
    const op = fs.readFileSync(path.join(gitDir, PENDING_NAME), "utf8").trim();
    return op === "pull" || op === "push" ? op : null;
  } catch {
    return null;
  }
}

// push never gets downgraded to pull: the heavier work covers the lighter one.
function marcarPendiente(gitDir, op) {
  if (leerPendiente(gitDir) === "push" && op === "pull") return;
  try {
    fs.writeFileSync(path.join(gitDir, PENDING_NAME), op);
  } catch {}
}

function tomarPendiente(gitDir) {
  const op = leerPendiente(gitDir);
  if (op === null) return null;
  try {
    fs.rmSync(path.join(gitDir, PENDING_NAME), { force: true });
  } catch {}
  return op;
}

function verPendiente(gitDir) {
  return leerPendiente(gitDir);
}

module.exports = {
  STALE_MS,
  ORPHAN_DIR_MS,
  pidVivo,
  tomarCandado,
  verCandado,
  marcarPendiente,
  tomarPendiente,
  verPendiente,
};
