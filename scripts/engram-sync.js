#!/usr/bin/env node
// CLI of the Engram memory sync between PCs: `pull`, `push`, `instalar`, `estado` and the git
// merge driver (`merge-manifest %O %A %B`). Every external call is an async spawn without a shell
// (on Windows a timeout kills the whole tree of the child), every step has its own timeout, and the
// lock is released in a finally unless another owner took it (then nothing is written and the exit
// code is 1).
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const candado = require("./engram-sync-lock.js");
const manifest = require("./engram-sync-manifest.js");

const MS = {
  git: 30000,
  pull: 60000,
  abort: 30000,
  import: 300000,
  all: 600000,
  push: 120000,
  version: 30000,
  gh: 30000,
};
const LOG_MAX = 1024 * 1024;
// A hook push with `--motivo clear|resume` does nothing if the last good push is younger than this.
const INTERVALO_MS = 120 * 1000;
const ESPERA_MANUAL_MS = 120 * 1000;
const ESPERA_PASO_MS = 2000;
const MARCA_PUSH = "engram-sync.last-push";
const ATTRS = ["* -text", ".engram/manifest.json merge=engram-manifest"];
const RUTAS_GIT = [".engram", ".gitattributes"];
const USO = [
  "uso:",
  "  engram-sync.js pull     [--repo R] [--desde-hook]",
  "  engram-sync.js push     [--repo R] [--desde-hook] [--motivo M]",
  "  engram-sync.js instalar [--repo R]",
  "  engram-sync.js estado   [--repo R]",
  "  engram-sync.js merge-manifest <O> <A> <B>",
].join("\n");

const esperar = ms => new Promise(resolve => setTimeout(resolve, ms));
const limpiar = texto => String(texto === undefined || texto === null ? "" : texto).replace(/\s+/g, " ").trim();
const STDERR_LOG_MAX = 500;

// ---- entorno ----

function repoPorDefecto() {
  return process.env.ENGRAM_SYNC_REPO || path.join(os.homedir(), "engram-memoria");
}

function dataDirPorDefecto() {
  return process.env.ENGRAM_DATA_DIR || path.join(os.homedir(), ".engram");
}

// ENGRAM_BIN, or the installed exe, or `engram` on PATH. A `.js` path runs with this node.
function resolverBin() {
  if (process.env.ENGRAM_BIN) return process.env.ENGRAM_BIN;
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const exe = path.join(local, "engram", "bin", "engram.exe");
  return fs.existsSync(exe) ? exe : "engram";
}

function rutaLog() {
  return process.env.ENGRAM_SYNC_LOG || path.join(os.homedir(), ".config", "opencode", "state", "engram-sync.log");
}

// ---- proceso y log ----

const MAX_SALIDA = 32 * 1024 * 1024;

// On Windows the timeout of spawnSync kills only the direct child: `git` is the `cmd/git.exe`
// wrapper, so the real git and its own children (`fetch`, `rebase`, the driver) keep writing. The
// timeout therefore kills the whole tree with `taskkill /T /F` and then waits for `close`.
function matarArbol(hijo) {
  if (process.platform !== "win32") {
    hijo.kill("SIGKILL");
    return;
  }
  const taskkill = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe");
  let mato = false;
  try {
    mato = spawnSync(taskkill, ["/PID", String(hijo.pid), "/T", "/F"], { windowsHide: true, timeout: 10000 }).status === 0;
  } catch {}
  if (!mato) hijo.kill();
}

// spawn never opens a shell. stdin is closed (a child that reads it, a credential helper or `gh`,
// would hang until the timeout with the default pipe) and the output is collected as Buffers and
// decoded once at the end (decoding per chunk breaks multibyte characters). The promise resolves
// exactly once: `error` and `close` can both arrive.
function correr(comando, argumentos, { cwd, timeout = MS.git, env = process.env } = {}) {
  return new Promise(resolve => {
    const salida = [];
    const errores = [];
    let bytes = 0;
    let terminado = false;
    let vencio = false;
    let excedido = null;
    let temporizador = null;
    let tope = null;

    const acabar = (rc, error) => {
      if (terminado) return;
      terminado = true;
      if (temporizador) clearTimeout(temporizador);
      if (tope) clearTimeout(tope);
      resolve({
        rc,
        stdout: Buffer.concat(salida).toString("utf8"),
        stderr: Buffer.concat(errores).toString("utf8"),
        enoent: Boolean(error && error.code === "ENOENT"),
        timedOut: vencio,
        error: error || null,
      });
    };

    let hijo;
    try {
      hijo = spawn(comando, argumentos, { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      acabar(-1, error);
      return;
    }

    const acumular = destino => trozo => {
      if (terminado) return;
      destino.push(trozo);
      bytes += trozo.length;
      if (!excedido && bytes > MAX_SALIDA) {
        excedido = new Error(`la salida de ${comando} pasó de ${MAX_SALIDA} bytes`);
        excedido.code = "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
        matarArbol(hijo);
      }
    };
    if (hijo.stdout) hijo.stdout.on("data", acumular(salida));
    if (hijo.stderr) hijo.stderr.on("data", acumular(errores));

    temporizador = setTimeout(() => {
      vencio = true;
      matarArbol(hijo);
      // The close may never come (a stuck process): resolve anyway after 10 s more.
      tope = setTimeout(() => acabar(-1, excedido), 10000);
      if (tope.unref) tope.unref();
    }, timeout);

    hijo.on("error", error => {
      if (vencio) return;
      acabar(-1, error);
    });
    hijo.on("close", codigo => {
      if (vencio || excedido) {
        acabar(-1, excedido);
        return;
      }
      acabar(typeof codigo === "number" ? codigo : -1, null);
    });
  });
}

function entornoGit() {
  // Never a credential prompt: an auth failure has to come back as an error, not as a hang.
  return { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" };
}

async function git(repo, argumentos, timeout = MS.git) {
  return correr("git", argumentos, { cwd: repo, timeout, env: entornoGit() });
}

async function correrEngram(bin, argumentos, timeout, cwd) {
  const esJs = /\.js$/i.test(bin);
  const comando = esJs ? process.execPath : bin;
  const argv = esJs ? [bin, ...argumentos] : argumentos;
  return correr(comando, argv, { cwd, timeout, env: process.env });
}

function escribirLog(linea) {
  const destino = rutaLog();
  try {
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    try {
      if (fs.statSync(destino).size > LOG_MAX) fs.renameSync(destino, `${destino}.1`);
    } catch {}
    fs.appendFileSync(destino, `${linea}\n`);
  } catch {}
}

function logEvento(op, evento, detalle) {
  const marca = new Date().toISOString();
  const cola = limpiar(detalle);
  escribirLog(`${marca} ${process.pid} ${op} ${evento}${cola ? ` ${cola}` : ""}`);
}

function ultimasLineas(cantidad) {
  try {
    return fs.readFileSync(rutaLog(), "utf8").split(/\r?\n/).filter(Boolean).slice(-cantidad);
  } catch {
    return [];
  }
}

function intervaloReciente(ctx) {
  try {
    const marca = Number(fs.readFileSync(path.join(ctx.gitDir, MARCA_PUSH), "utf8").trim());
    return Number.isFinite(marca) && marca > 0 && Date.now() - marca < INTERVALO_MS;
  } catch {
    return false;
  }
}

function marcarPushBueno(ctx) {
  try {
    fs.writeFileSync(path.join(ctx.gitDir, MARCA_PUSH), String(Date.now()));
  } catch {}
}

// ---- puerta ----

async function versionDeEngram(bin) {
  const salida = await correrEngram(bin, ["version"], MS.version, undefined);
  if (salida.enoent || salida.timedOut || salida.rc !== 0) return null;
  const numeros = /(\d+)\.(\d+)\.(\d+)/.exec(salida.stdout);
  return numeros ? Number(numeros[1]) : null;
}

// Only a machine that already ran Engram 3.x (it left `.instance-id`) and a repo with the merge
// driver takes part: everywhere else the hooks stay a no-op.
async function listo({ repo, bin, dataDir } = {}) {
  if (process.env.ENGRAM_SYNC_DISABLE === "1") return { ok: false, motivo: "deshabilitado" };
  const raiz = path.resolve(repo || repoPorDefecto());
  if (!fs.existsSync(path.join(raiz, ".git"))) return { ok: false, motivo: "sin-git" };
  let atributos = "";
  try {
    atributos = fs.readFileSync(path.join(raiz, ".gitattributes"), "utf8");
  } catch {
    return { ok: false, motivo: "sin-gitattributes" };
  }
  if (!/merge=engram-manifest/.test(atributos)) return { ok: false, motivo: "sin-gitattributes" };
  const driver = await git(raiz, ["config", "--get", "merge.engram-manifest.driver"]);
  if (driver.rc !== 0 || driver.stdout.trim() === "") return { ok: false, motivo: "sin-driver" };
  if (!fs.existsSync(path.join(dataDir || dataDirPorDefecto(), ".instance-id"))) {
    return { ok: false, motivo: "sin-instance-id" };
  }
  const mayor = await versionDeEngram(bin || resolverBin());
  if (mayor === null) return { ok: false, motivo: "engram" };
  if (mayor < 3) return { ok: false, motivo: "engram-viejo" };
  return { ok: true };
}

// ---- candado y pasos ----

function sigoDueno(ctx) {
  const dueno = candado.verCandado(ctx.gitDir);
  return dueno !== null && dueno.pid === process.pid && dueno.startedAt === ctx.startedAt;
}

function candadoPerdido() {
  return { ok: false, commit: null, candadoPerdido: true, detalle: "candado-perdido" };
}

function hayRebase(gitDir) {
  return fs.existsSync(path.join(gitDir, "rebase-merge")) || fs.existsSync(path.join(gitDir, "rebase-apply"));
}

async function abortarRebase(ctx) {
  if (!hayRebase(ctx.gitDir)) return;
  await git(ctx.repo, ["rebase", "--abort"], MS.abort);
}

function esCredenciales(resultado) {
  const texto = `${resultado.stderr}\n${resultado.stdout}`.toLowerCase();
  return /terminal prompts disabled|could not read username|authentication failed|permission denied|403 forbidden|repository not found/.test(texto);
}

function rutasPresentes(ctx) {
  return RUTAS_GIT.filter(ruta => fs.existsSync(path.join(ctx.repo, ruta)));
}

// A path whose only change is the line ending is the churn of `core.autocrlf=true` over the files
// checked out before the `* -text` rule of the install: it is listed by `git diff` but not by the
// same diff with `--ignore-cr-at-eol`. It is put back (staged with `reset`, unstaged with
// `checkout`) so that the rebase of step 3 and the commit of step 6 only see real changes.
// `rutas` empty means the whole tree. A new or deleted file is in both lists and is never touched.
async function restaurarSoloFinDeLinea(repo, rutas) {
  const sufijo = rutas.length > 0 ? ["--", ...rutas] : [];
  const soloFinDeLinea = async cached => {
    const marca = cached ? ["--cached"] : [];
    const todos = await git(repo, ["diff", ...marca, "--name-only", "-z", ...sufijo]);
    if (todos.rc !== 0) return null;
    const reales = await git(repo, ["diff", ...marca, "--name-only", "-z", "--ignore-cr-at-eol", ...sufijo]);
    if (reales.rc !== 0) return null;
    const distintos = new Set(reales.stdout.split("\0").filter(Boolean));
    return todos.stdout.split("\0").filter(ruta => ruta !== "" && !distintos.has(ruta));
  };
  const staged = await soloFinDeLinea(true);
  if (staged === null) return { ok: false, detalle: "git-diff" };
  if (staged.length > 0 && (await git(repo, ["reset", "-q", "--", ...staged])).rc !== 0) {
    return { ok: false, detalle: "git-diff" };
  }
  // Calculated after the reset: a file that was staged with only CRLF is not among the unstaged
  // ones before it.
  const sinStage = await soloFinDeLinea(false);
  if (sinStage === null) return { ok: false, detalle: "git-diff" };
  if (sinStage.length > 0 && (await git(repo, ["checkout", "--", ...sinStage])).rc !== 0) {
    return { ok: false, detalle: "git-diff" };
  }
  return { ok: true };
}

// Step 2: a previous run died with a dirty `.engram`; commit it before touching the remote. The
// line-ending churn is restored first, so a staged chunk of a dead run is committed and the rest
// is not.
async function commitPendiente(ctx) {
  const restaurado = await restaurarSoloFinDeLinea(ctx.repo, RUTAS_GIT);
  if (!restaurado.ok) return { ok: false, implementado: false, detalle: restaurado.detalle };
  const sucio = await git(ctx.repo, ["status", "--porcelain", "--", ...RUTAS_GIT]);
  if (sucio.rc !== 0) return { ok: false, implementado: false, detalle: "git-status" };
  if (sucio.stdout.trim() === "") return { ok: true, implementado: true };
  const rutas = rutasPresentes(ctx);
  if (rutas.length === 0) return { ok: true, implementado: true };
  const add = await git(ctx.repo, ["add", "--", ...rutas]);
  if (add.rc !== 0) return { ok: false, implementado: false, detalle: "git-add" };
  const commit = await git(ctx.repo, ["commit", "-m", `chore(engram): sync pendiente ${os.hostname()}`]);
  if (commit.rc !== 0) return { ok: false, implementado: false, detalle: "git-commit" };
  return { ok: true, implementado: true };
}

// A pull that refuses to run because the tree has a real change: it is shown instead of hidden.
function esArbolSucio(resultado) {
  return /cannot pull with rebase|You have unstaged changes|uncommitted changes/i.test(`${resultado.stderr}\n${resultado.stdout}`);
}

// Step 3: the manifest conflict is resolved by the driver installed in `.git/config`; anything
// else aborts the rebase and ends the run. No `--autostash`: a pop that collides leaves `UU` with
// markers and the repo jammed for every later run, so a real change outside `.engram` fails the
// pull in the open (`arbol-sucio`) and the user can read it in `estado` and `/engram-push`.
async function traerCambios(ctx) {
  const pull = await git(ctx.repo, ["pull", "--rebase"], MS.pull);
  if (pull.rc === 0) return { ok: true, implementado: true };
  await abortarRebase(ctx);
  if (esArbolSucio(pull)) return { ok: false, implementado: false, detalle: "arbol-sucio" };
  if (esCredenciales(pull)) return { ok: false, implementado: false, detalle: "credenciales" };
  return { ok: false, implementado: false, detalle: pull.timedOut ? "pull-timeout" : "pull-conflicto" };
}

// The final `error import` / `error all` line only names the step; the reason is what engram wrote
// on stderr (e.g. "gzip: invalid header", or the project it refuses to pick), so it goes to the log
// on a line of its own, before the final one.
function logStderrEngram(ctx, resultado) {
  const motivo = limpiar(resultado.stderr).slice(-STDERR_LOG_MAX);
  if (motivo) logEvento(ctx.op, "engram", motivo);
}

async function importar(ctx) {
  const importado = await correrEngram(ctx.bin, ["sync", "--import"], MS.import, ctx.repo);
  if (importado.rc === 0) return { ok: true, implementado: true };
  if (importado.enoent) return { ok: false, implementado: false, detalle: "engram-enoent" };
  logStderrEngram(ctx, importado);
  return { ok: false, implementado: false, detalle: importado.timedOut ? "import-timeout" : "import" };
}

async function exportar(ctx) {
  const exportado = await correrEngram(ctx.bin, ["sync", "--all"], MS.all, ctx.repo);
  if (exportado.rc === 0) return { ok: true, implementado: true };
  if (exportado.enoent) return { ok: false, implementado: false, detalle: "engram-enoent" };
  logStderrEngram(ctx, exportado);
  return { ok: false, implementado: false, detalle: exportado.timedOut ? "all-timeout" : "all" };
}

// Step 6: restores the line-ending churn, stages what the export wrote and commits it. No staged
// change means nothing new.
async function commitExport(ctx) {
  const restaurado = await restaurarSoloFinDeLinea(ctx.repo, RUTAS_GIT);
  if (!restaurado.ok) return { ok: false, implementado: false, detalle: restaurado.detalle };
  const rutas = rutasPresentes(ctx);
  if (rutas.length > 0) {
    const add = await git(ctx.repo, ["add", "--", ...rutas]);
    if (add.rc !== 0) return { ok: false, implementado: false, detalle: "git-add" };
  }
  const diferencia = await git(ctx.repo, ["diff", "--cached", "--quiet"]);
  if (diferencia.rc === 0) return { ok: true, implementado: true, commit: null };
  if (diferencia.rc !== 1) return { ok: false, implementado: false, detalle: "git-diff" };
  const commit = await git(ctx.repo, ["commit", "-m", `chore(engram): sync ${os.hostname()} ${new Date().toISOString()}`]);
  if (commit.rc !== 0) return { ok: false, implementado: false, detalle: "git-commit" };
  const sha = await git(ctx.repo, ["rev-parse", "HEAD"]);
  return { ok: true, implementado: true, commit: sha.rc === 0 ? sha.stdout.trim() : null };
}

// Step 7: a rejection is almost always a non fast-forward; one rebase and one more push.
async function publicar(ctx) {
  const push = await git(ctx.repo, ["push"], MS.push);
  if (push.rc === 0) return { ok: true, implementado: true };
  if (esCredenciales(push)) return { ok: false, implementado: false, detalle: "credenciales" };
  const pull = await git(ctx.repo, ["pull", "--rebase"], MS.pull);
  if (pull.rc !== 0) {
    await abortarRebase(ctx);
    if (esArbolSucio(pull)) return { ok: false, implementado: false, detalle: "arbol-sucio" };
    if (esCredenciales(pull)) return { ok: false, implementado: false, detalle: "credenciales" };
    return { ok: false, implementado: false, detalle: pull.timedOut ? "pull-timeout" : "pull-conflicto" };
  }
  const push2 = await git(ctx.repo, ["push"], MS.push);
  if (push2.rc === 0) return { ok: true, implementado: true };
  if (esCredenciales(push2)) return { ok: false, implementado: false, detalle: "credenciales" };
  return { ok: false, implementado: false, detalle: push2.timedOut ? "push-timeout" : "push" };
}

// Steps 2-4: the part `pull` shares with `push`.
async function pasosDePull(ctx) {
  if (!sigoDueno(ctx)) return candadoPerdido();
  const previo = await commitPendiente(ctx);
  if (!previo.ok) return { ok: false, commit: null, detalle: previo.detalle };

  if (!sigoDueno(ctx)) return candadoPerdido();
  const traido = await traerCambios(ctx);
  if (!traido.ok) return { ok: false, commit: null, detalle: traido.detalle };

  if (!sigoDueno(ctx)) return candadoPerdido();
  const importado = await importar(ctx);
  if (!importado.ok) return { ok: false, commit: null, detalle: importado.detalle };

  return { ok: true, commit: null };
}

// Steps 2-7.
async function pasosDePush(ctx) {
  if (!sigoDueno(ctx)) return candadoPerdido();
  const previo = await commitPendiente(ctx);
  if (!previo.ok) return { ok: false, commit: null, detalle: previo.detalle };

  if (!sigoDueno(ctx)) return candadoPerdido();
  const traido = await traerCambios(ctx);
  if (!traido.ok) return { ok: false, commit: null, detalle: traido.detalle };

  if (!sigoDueno(ctx)) return candadoPerdido();
  const importado = await importar(ctx);
  if (!importado.ok) return { ok: false, commit: null, detalle: importado.detalle };

  if (!sigoDueno(ctx)) return candadoPerdido();
  const exportado = await exportar(ctx);
  if (!exportado.ok) return { ok: false, commit: null, detalle: exportado.detalle };

  if (!sigoDueno(ctx)) return candadoPerdido();
  const commiteado = await commitExport(ctx);
  if (!commiteado.ok) return { ok: false, commit: null, detalle: commiteado.detalle };

  // Step 7 runs when this run committed something or when an earlier run left a commit behind (a
  // `sync pendiente` of step 2, or one whose `git push` failed): that one goes up here. Nothing
  // ahead and nothing new leaves the remote alone.
  const adelantado = await git(ctx.repo, ["rev-list", "--count", "@{u}..HEAD"]);
  const porSubir = adelantado.rc === 0 && Number(adelantado.stdout.trim()) > 0;
  if (commiteado.commit || porSubir) {
    if (!sigoDueno(ctx)) return candadoPerdido();
    const publicado = await publicar(ctx);
    if (!publicado.ok) return { ok: false, commit: null, detalle: publicado.detalle };
    // Read after the push: the retry of step 7 rebases and changes the sha of this run's commit.
    const cabeza = await git(ctx.repo, ["rev-parse", "HEAD"]);
    return { ok: true, commit: cabeza.rc === 0 ? cabeza.stdout.trim() : commiteado.commit };
  }

  return { ok: true, commit: null };
}

async function ejecutar(op, { repo, bin, desdeHook = false, motivo = null } = {}) {
  const ctx = {
    op,
    repo: path.resolve(repo || repoPorDefecto()),
    bin: bin || resolverBin(),
    desdeHook,
    motivo: motivo || null,
    startedAt: Date.now(),
  };
  ctx.gitDir = path.join(ctx.repo, ".git");
  logEvento(op, "inicio", `${desdeHook ? "hook" : "manual"}${ctx.motivo ? ` motivo=${ctx.motivo}` : ""}`);

  // The interval goes before the gate: it only reads a file, and a hook push inside it must not
  // run `engram version`.
  if (op === "push" && desdeHook && (ctx.motivo === "clear" || ctx.motivo === "resume") && intervaloReciente(ctx)) {
    logEvento(op, "omitido", "intervalo");
    return { ok: false, commit: null, omitido: "intervalo" };
  }

  const puerta = await listo({ repo: ctx.repo, bin: ctx.bin, dataDir: dataDirPorDefecto() });
  if (!puerta.ok) {
    logEvento(op, "omitido", puerta.motivo);
    return { ok: false, commit: null, omitido: puerta.motivo };
  }

  let toma = candado.tomarCandado(ctx.gitDir, { op, now: ctx.startedAt });

  if (!toma.ok) {
    if (desdeHook) {
      candado.marcarPendiente(ctx.gitDir, op);
      logEvento(op, "pendiente", toma.dueno ? `dueno ${toma.dueno.pid}` : "dueno desconocido");
      return { ok: true, commit: null, pendiente: true };
    }
    const limite = Date.now() + ESPERA_MANUAL_MS;
    while (!toma.ok && Date.now() < limite) {
      await esperar(ESPERA_PASO_MS);
      toma = candado.tomarCandado(ctx.gitDir, { op, now: ctx.startedAt });
    }
    if (!toma.ok) {
      const dueno = toma.dueno ? toma.dueno.pid : "desconocido";
      logEvento(op, "error", `candado ocupado por ${dueno}`);
      return { ok: false, commit: null, error: "candado-ocupado" };
    }
  }

  let resultado = null;
  try {
    resultado = op === "push" ? await pasosDePush(ctx) : await pasosDePull(ctx);
    // Step 8: a session that found the lock taken left its op behind; the owner repeats once,
    // without releasing the lock, and a pending that arrives during the repetition waits for the
    // next owner.
    if (resultado.ok) {
      const espera = candado.tomarPendiente(ctx.gitDir);
      if (espera === "push" || espera === "pull") {
        logEvento(op, "repite", `pendiente ${espera}`);
        resultado = espera === "push" ? await pasosDePush(ctx) : await pasosDePull(ctx);
      }
    }
  } finally {
    if (!(resultado && resultado.candadoPerdido)) toma.soltar();
  }

  if (!resultado || !resultado.ok) {
    const detalle = resultado && resultado.detalle ? resultado.detalle : "desconocido";
    logEvento(op, "error", detalle);
    return { ok: false, commit: null, error: detalle, candadoPerdido: Boolean(resultado && resultado.candadoPerdido) };
  }
  if (op === "push") marcarPushBueno(ctx);
  logEvento(op, "ok", resultado.commit ? `commit ${resultado.commit}` : "nada nuevo");
  return { ok: true, commit: resultado.commit || null };
}

async function push({ repo, bin, desdeHook = false, motivo = null } = {}) {
  return ejecutar("push", { repo, bin, desdeHook, motivo });
}

async function pull({ repo, bin, desdeHook = false } = {}) {
  return ejecutar("pull", { repo, bin, desdeHook });
}

// ---- instalar ----

async function instalar({ repo } = {}) {
  const raiz = path.resolve(repo || repoPorDefecto());
  // The visibility check goes first: nothing is written when the repo is public.
  const gh = process.env.ENGRAM_SYNC_GH || "gh";
  const esJs = /\.js$/i.test(gh);
  const argumentos = ["repo", "view", "--json", "visibility", "-q", ".visibility"];
  const visibilidad = await correr(esJs ? process.execPath : gh, esJs ? [gh, ...argumentos] : argumentos, {
    cwd: raiz,
    timeout: MS.gh,
  });
  if (visibilidad.enoent || visibilidad.rc !== 0) {
    const causa = visibilidad.enoent ? "no existe" : visibilidad.timedOut ? "no respondio" : `rc ${visibilidad.rc}`;
    process.stderr.write(`engram-sync: no pude consultar la visibilidad del repo con gh (${causa}); instalo igual\n`);
  } else if (visibilidad.stdout.trim().toUpperCase() === "PUBLIC") {
    process.stderr.write("engram-sync: el repo es PUBLIC; no instalo el driver\n");
    return { ok: false, motivo: "public" };
  }

  const rutaAtributos = path.join(raiz, ".gitattributes");
  let lineas = [];
  try {
    lineas = fs.readFileSync(rutaAtributos, "utf8").split(/\r?\n/);
  } catch {}
  const otras = lineas.map(linea => linea.replace(/\s+$/, "")).filter(linea => linea !== "" && !ATTRS.includes(linea.trim()));
  try {
    fs.writeFileSync(rutaAtributos, `${[...otras, ...ATTRS].join("\n")}\n`);
  } catch (error) {
    process.stderr.write(`engram-sync: no pude escribir .gitattributes: ${error.message}\n`);
    return { ok: false, motivo: "gitattributes" };
  }

  // The files checked out before the `* -text` rule are in CRLF (`core.autocrlf=true`) and look
  // modified: restore the ones whose only change is the line ending, in the whole tree. A failure
  // is only a warning: the driver is still installed.
  const restaurado = await restaurarSoloFinDeLinea(raiz, []);
  if (!restaurado.ok) process.stderr.write(`engram-sync: no pude restaurar los fines de línea (${restaurado.detalle}); instalo igual\n`);

  const nombre = await git(raiz, ["config", "merge.engram-manifest.name", "union de manifest de engram"]);
  const driver = await git(raiz, [
    "config",
    "merge.engram-manifest.driver",
    `node "${__filename.replace(/\\/g, "/")}" merge-manifest %O %A %B`,
  ]);
  if (nombre.rc !== 0 || driver.rc !== 0) {
    process.stderr.write("engram-sync: no pude configurar el driver de merge\n");
    return { ok: false, motivo: "config" };
  }
  return { ok: true };
}

// ---- estado ----

// Read-only: never takes the lock, never takes the pending mark.
async function estado({ repo, bin } = {}) {
  const raiz = path.resolve(repo || repoPorDefecto());
  const binario = bin || resolverBin();
  const version = await correrEngram(binario, ["version"], MS.version, raiz);
  const rama = await git(raiz, ["rev-parse", "--abbrev-ref", "HEAD"]);
  // Without --no-optional-locks, `git status` refreshes and rewrites `.git/index` and takes
  // `index.lock`: a `git add` of a sync running in parallel can fail.
  const arbol = await git(raiz, ["--no-optional-locks", "status", "--porcelain"]);
  const sincronizacion = await correrEngram(binario, ["sync", "--status"], MS.version, raiz);
  const gitDir = path.join(raiz, ".git");
  return {
    version: version.rc === 0 ? version.stdout.trim() : null,
    instanceId: fs.existsSync(path.join(dataDirPorDefecto(), ".instance-id")),
    repo: raiz,
    rama: rama.rc === 0 ? rama.stdout.trim() : null,
    limpio: arbol.rc === 0 ? arbol.stdout.trim() === "" : null,
    syncStatus: sincronizacion.rc === 0 ? sincronizacion.stdout.trim() : null,
    candado: candado.verCandado(gitDir),
    pendiente: candado.verPendiente(gitDir),
    log: ultimasLineas(10),
  };
}

// ---- línea de comandos ----

function parsear(argv) {
  const [op, ...resto] = argv;
  const OPS = ["pull", "push", "instalar", "estado", "merge-manifest"];
  if (!op) return { error: "falta la operacion" };
  if (!OPS.includes(op)) return { error: `operacion desconocida: ${op}` };
  if (op === "merge-manifest") {
    if (resto.length !== 3 || resto.some(ruta => ruta.startsWith("--"))) return { error: "merge-manifest necesita tres rutas" };
    return { op, rutas: resto };
  }
  const opciones = { op, repo: null, desdeHook: false, motivo: null };
  for (let i = 0; i < resto.length; i++) {
    const argumento = resto[i];
    if (argumento === "--desde-hook") {
      if (op !== "push" && op !== "pull") return { error: `--desde-hook no aplica a ${op}` };
      opciones.desdeHook = true;
      continue;
    }
    if (argumento === "--repo") {
      const valor = resto[i + 1];
      if (valor === undefined || valor === "" || valor.startsWith("--")) return { error: "falta el valor de --repo" };
      if (opciones.repo !== null) return { error: "--repo repetido" };
      opciones.repo = valor;
      i++;
      continue;
    }
    if (argumento === "--motivo") {
      if (op !== "push") return { error: "--motivo es solo de push" };
      const valor = resto[i + 1];
      if (valor === undefined || valor === "") return { error: "falta el valor de --motivo" };
      opciones.motivo = valor;
      i++;
      continue;
    }
    return { error: `argumento desconocido: ${argumento}` };
  }
  return opciones;
}

async function main(argv) {
  const opciones = parsear(argv);
  if (opciones.error) {
    process.stderr.write(`engram-sync: ${opciones.error}\n${USO}\n`);
    return 2;
  }
  if (opciones.op === "merge-manifest") {
    return manifest.mergeDriver(opciones.rutas[0], opciones.rutas[1], opciones.rutas[2]) === 0 ? 0 : 1;
  }
  if (opciones.op === "instalar") {
    const instalado = await instalar({ repo: opciones.repo });
    return instalado.ok ? 0 : 1;
  }
  if (opciones.op === "estado") {
    const datos = await estado({ repo: opciones.repo });
    process.stdout.write(`${JSON.stringify(datos, null, 2)}\n`);
    return 0;
  }
  const resultado =
    opciones.op === "push"
      ? await push({ repo: opciones.repo, desdeHook: opciones.desdeHook, motivo: opciones.motivo })
      : await pull({ repo: opciones.repo, desdeHook: opciones.desdeHook });
  if (resultado.ok) {
    process.stdout.write(`engram-sync: ${resultado.commit ? `commit ${resultado.commit}` : "nada nuevo"}\n`);
    return 0;
  }
  if (resultado.omitido) {
    process.stdout.write(`engram-sync: omitido ${resultado.omitido}\n`);
    if (!opciones.desdeHook) {
      process.stderr.write(`engram-sync: puerta cerrada: ${resultado.omitido}\n`);
      return 3;
    }
    return 0;
  }
  process.stderr.write(`engram-sync: error ${resultado.error}\n`);
  return 1;
}

module.exports = { listo, push, pull, instalar, estado, resolverBin, correr };

if (require.main === module) {

  main(process.argv.slice(2)).then(
    codigo => {
      process.exitCode = codigo;
    },
    error => {
      process.stderr.write(`engram-sync: ${error && error.message ? error.message : "error inesperado"}\n`);
      process.exitCode = 1;
    }
  );
}
