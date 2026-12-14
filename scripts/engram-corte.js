#!/usr/bin/env node
// The cut from Engram 1.16.1 to 3.x on this machine. `revisar` only reads. `aplicar` backs the database
// up, swaps the exe, opens the database for the first time with the new version, verifies the counts and
// sets the home project. `revertir` puts the backup back. Database, WAL, exe, marker and config.json come
// back together: a half-restored house cannot be opened by either version.
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const DEFAULT_PUERTO = 7437;
const DEFAULT_PROYECTO_CASA = "tradestars";
const TIMEOUT_VERSION = 30000;
const TIMEOUT_STATS = 900000;
// The fields of the fingerprint; a change in one of them means the cut (or the restore) did not land.
const CAMPOS_HUELLA = ["observaciones", "sesiones", "prompts", "maxId", "integridad", "trigram"];

const USAGE = [
  "Uso:",
  "  engram-corte.js revisar  [--exe-nuevo <ruta>] [--sha256 <hex>] [--casa <dir>] [--bin-dir <dir>] [--data-dir <dir>]",
  "  engram-corte.js aplicar  --exe-nuevo <ruta> --sha256 <hex> [--proyecto-casa tradestars] [--casa <dir>] [--bin-dir <dir>] [--data-dir <dir>]",
  "  engram-corte.js revertir --desde <carpeta pre-v3> [--casa <dir>] [--bin-dir <dir>] [--data-dir <dir>]",
].join("\n");

class CorteError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    Object.assign(this, extra);
  }
}

const binDirPorDefecto = () =>
  path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "engram", "bin");

// Every route comes from the options so tests never touch the real home, the real bin dir or the real db.
function rutasDe(opciones = {}) {
  const casa = path.resolve(String(opciones.casa || os.homedir()));
  const binDir = path.resolve(String(opciones.binDir || binDirPorDefecto()));
  const dataDir = path.resolve(String(opciones.dataDir || path.join(casa, ".engram")));
  return { casa, binDir, dataDir };
}

function puertoDeEntorno() {
  const valor = Number(process.env.ENGRAM_CORTE_PUERTO);
  return Number.isInteger(valor) && valor > 0 && valor < 65536 ? valor : DEFAULT_PUERTO;
}

const sha256De = archivo => crypto.createHash("sha256").update(fs.readFileSync(archivo)).digest("hex");

const mismaHuella = (a, b) => Boolean(a) && Boolean(b) && CAMPOS_HUELLA.every(campo => a[campo] === b[campo]);

function selloLocal(fecha = new Date()) {
  const dos = numero => String(numero).padStart(2, "0");
  return `${fecha.getFullYear()}-${dos(fecha.getMonth() + 1)}-${dos(fecha.getDate())}-${dos(fecha.getHours())}${dos(fecha.getMinutes())}`;
}

function carpetaRespaldo(dataDir) {
  const base = `pre-v3-${selloLocal()}`;
  let nombre = base;
  for (let i = 2; fs.existsSync(path.join(dataDir, nombre)); i++) nombre = `${base}-${i}`;
  return path.join(dataDir, nombre);
}

function nombreExeViejo(binDir) {
  if (!fs.existsSync(path.join(binDir, "engram-1.16.1.exe"))) return "engram-1.16.1.exe";
  const sello = selloLocal();
  let nombre = `engram-1.16.1-${sello}.exe`;
  for (let i = 2; fs.existsSync(path.join(binDir, nombre)); i++) nombre = `engram-1.16.1-${sello}-${i}.exe`;
  return nombre;
}

// The list of live engram.exe processes. `null` means "could not list": without a list there is no cut.
function procesosEngram() {
  const desdeEnv = process.env.ENGRAM_CORTE_PROCESOS;
  if (desdeEnv != null) {
    const crudo = String(desdeEnv).trim();
    if (crudo === "") return [];
    let lista;
    try {
      lista = JSON.parse(crudo);
    } catch {
      return null;
    }
    if (!Array.isArray(lista)) return null;
    const salida = [];
    for (const item of lista) {
      if (typeof item === "number" && Number.isFinite(item)) {
        salida.push({ pid: item });
        continue;
      }
      if (!item || typeof item !== "object") continue;
      const pid = Number(item.pid);
      if (Number.isFinite(pid)) {
        salida.push({ pid, nombre: String(item.imageName || item.name || "engram.exe") });
      }
    }
    return salida;
  }
  // No shell: from Git Bash the bare /FI would be turned into a path. The header and the localized
  // "no tasks" text are ignored; only lines whose first CSV field is engram.exe count.
  const resultado = spawnSync("tasklist", ["/FI", "IMAGENAME eq engram.exe", "/FO", "CSV", "/NH"],
    { encoding: "utf8", windowsHide: true, timeout: TIMEOUT_VERSION });
  if (resultado.error || resultado.status !== 0) return null;
  const salida = [];
  for (const linea of String(resultado.stdout || "").split(/\r?\n/)) {
    const coincidencia = /^"engram\.exe","(\d+)"/i.exec(linea.trim());
    if (coincidencia) salida.push({ pid: Number(coincidencia[1]), nombre: "engram.exe" });
  }
  return salida;
}

// Any connection that is accepted blocks the cut, HTTP or not.
function puertoAcepta(puerto) {
  return new Promise(resolve => {
    const socket = net.connect({ host: "127.0.0.1", port: puerto });
    let resuelto = false;
    const terminar = valor => {
      if (resuelto) return;
      resuelto = true;
      socket.destroy();
      resolve(valor);
    };
    socket.setTimeout(1000);
    socket.once("connect", () => terminar(true));
    socket.once("timeout", () => terminar(false));
    socket.once("error", () => terminar(false));
  });
}

function healthDe(puerto) {
  return new Promise(resolve => {
    let resuelto = false;
    const terminar = valor => {
      if (resuelto) return;
      resuelto = true;
      resolve(valor);
    };
    const pedido = http.get({ host: "127.0.0.1", port: puerto, path: "/health", timeout: 800 }, respuesta => {
      let cuerpo = "";
      respuesta.setEncoding("utf8");
      respuesta.on("data", trozo => { if (cuerpo.length < 4096) cuerpo += trozo; });
      respuesta.on("end", () => terminar({ status: respuesta.statusCode || 0, cuerpo: cuerpo.trim() }));
      respuesta.on("error", () => terminar(null));
    });
    pedido.on("timeout", () => { pedido.destroy(); terminar(null); });
    pedido.on("error", () => terminar(null));
  });
}

async function sinBloqueos() {
  const procesos = procesosEngram();
  if (procesos === null) {
    throw new CorteError(4, "no pude listar procesos: ni tasklist ni ENGRAM_CORTE_PROCESOS respondieron");
  }
  if (procesos.length) {
    throw new CorteError(4, `hay procesos engram vivos: ${procesos.map(proceso => proceso.pid).join(", ")}`);
  }
  const puerto = puertoDeEntorno();
  if (await puertoAcepta(puerto)) {
    throw new CorteError(4, `algo responde en 127.0.0.1:${puerto}`);
  }
}

// Every child the cut launches gets the same environment (the version check included), so no child ever
// opens another database.
function correrExe(exe, args, { cwd, dataDir, timeout = TIMEOUT_VERSION } = {}) {
  const conNode = process.env.ENGRAM_CORTE_EXE_JS === "1";
  const comando = conNode ? process.execPath : exe;
  const argv = conNode ? [exe, ...args] : args;
  const resultado = spawnSync(comando, argv, {
    cwd,
    encoding: "utf8",
    timeout,
    windowsHide: true,
    env: { ...process.env, ENGRAM_DATA_DIR: dataDir, ENGRAM_NO_UPDATE_CHECK: "1" },
  });
  const stdout = String(resultado.stdout || "");
  const stderr = String(resultado.stderr || "");
  if (resultado.error) {
    return { ok: false, status: null, stdout, stderr, detalle: `no se pudo lanzar: ${resultado.error.message}` };
  }
  if (resultado.signal) {
    return { ok: false, status: null, stdout, stderr, detalle: `lo maté por timeout (${timeout} ms)` };
  }
  if (resultado.status !== 0) {
    const detalle = (stderr || stdout).trim().split(/\r?\n/).slice(-2).join(" | ");
    return { ok: false, status: resultado.status, stdout, stderr, detalle: `salió ${resultado.status}: ${detalle}` };
  }
  return { ok: true, status: 0, stdout, stderr, detalle: "ok" };
}

function versionDe(exe, opciones) {
  if (!fs.existsSync(exe)) return null;
  const resultado = correrExe(exe, ["version"], opciones);
  return resultado.ok ? resultado.stdout.trim() : null;
}

// A read-only open of a WAL database creates <db>-wal and <db>-shm and nobody removes them (only a writer that
// closes last does), so `cerrar` removes just the ones this very open created.
function abrirSoloLectura(dbPath) {
  const { DatabaseSync } = require("node:sqlite");
  const sufijos = ["-wal", "-shm"];
  const existian = sufijos.map(sufijo => fs.existsSync(dbPath + sufijo));
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const cerrar = () => {
    try {
      db.close();
    } finally {
      sufijos.forEach((sufijo, i) => {
        if (existian[i]) return;
        try {
          fs.rmSync(dbPath + sufijo, { force: true });
        } catch {
          // best effort: Windows refuses to delete a file another process holds open
        }
      });
    }
  };
  return { db, cerrar };
}

// Fingerprint of a database: every field is a different number in the fixtures, so a swapped field fails.
async function huella(dbPath) {
  const { db, cerrar } = abrirSoloLectura(dbPath);
  try {
    const cuenta = tabla => {
      try {
        return db.prepare(`SELECT COUNT(*) c FROM ${tabla}`).get().c;
      } catch {
        return null;
      }
    };
    let integridad;
    try {
      const fila = db.prepare("PRAGMA integrity_check").get();
      integridad = String(Object.values(fila)[0]);
    } catch (error) {
      integridad = String(error.message || error);
    }
    let maxId = null;
    try {
      const fila = db.prepare("SELECT MAX(id) m FROM observations").get();
      maxId = fila.m === undefined ? null : fila.m;
    } catch {
      maxId = null;
    }
    let trigram = false;
    try {
      const fila = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'observations_fts'").get();
      trigram = Boolean(fila && /trigram/i.test(String(fila.sql || "")));
    } catch {
      trigram = false;
    }
    return {
      observaciones: cuenta("observations"),
      sesiones: cuenta("sessions"),
      prompts: cuenta("user_prompts"),
      maxId,
      integridad,
      trigram,
    };
  } finally {
    cerrar();
  }
}

// SQLite's own backup API: a copy made with `cp` while a writer is alive can be a torn file.
async function copiarBase(origen, destino) {
  const { backup } = require("node:sqlite");
  const { db, cerrar } = abrirSoloLectura(origen);
  try {
    await backup(db, destino);
  } finally {
    cerrar();
  }
}

async function revisar(opciones = {}) {
  const { casa, binDir, dataDir } = rutasDe(opciones);
  const puerto = puertoDeEntorno();
  const procesos = procesosEngram();
  const acepta = await puertoAcepta(puerto);
  const health = acepta ? await healthDe(puerto) : null;
  const rutaExe = path.join(binDir, "engram.exe");
  const version = versionDe(rutaExe, { cwd: casa, dataDir });

  let espacioLibre = null;
  try {
    const est = fs.statfsSync(dataDir);
    espacioLibre = { libreBytes: est.bsize * est.bavail, totalBytes: est.bsize * est.blocks };
  } catch {
    espacioLibre = null;
  }

  const exeNuevo = opciones.exeNuevo ? path.resolve(String(opciones.exeNuevo)) : null;
  const shaEsperado = opciones.sha256 ? String(opciones.sha256).toLowerCase() : null;
  const shaReal = exeNuevo && fs.existsSync(exeNuevo) ? sha256De(exeNuevo) : null;

  let huellaActual = null;
  let huellaMotivo = null;
  try {
    huellaActual = await huella(path.join(dataDir, "engram.db"));
  } catch (error) {
    huellaMotivo = error.message;
  }

  return {
    ok: !(procesos || []).length && !acepta,
    casa,
    binDir,
    dataDir,
    puerto: { numero: puerto, acepta, health },
    procesos: procesos === null ? { error: "no pude listar procesos" } : procesos,
    exe: { ruta: rutaExe, existe: fs.existsSync(rutaExe), version },
    exeNuevo: {
      ruta: exeNuevo,
      sha256Esperado: shaEsperado,
      sha256Real: shaReal,
      coincide: Boolean(shaEsperado && shaReal && shaEsperado === shaReal),
    },
    binDirExiste: fs.existsSync(binDir),
    espacioLibre,
    huella: huellaActual,
    huellaMotivo,
  };
}

async function aplicar(opciones = {}) {
  const rutas = rutasDe(opciones);
  const { casa, binDir, dataDir } = rutas;
  const proyectoCasa = opciones.proyectoCasa ? String(opciones.proyectoCasa) : DEFAULT_PROYECTO_CASA;
  const exeNuevo = opciones.exeNuevo ? path.resolve(String(opciones.exeNuevo)) : null;
  const shaEsperado = opciones.sha256 ? String(opciones.sha256).toLowerCase() : null;

  const pasos = [];
  let D = null;
  let creada = false;
  let cambiado = false;
  let marca = null;
  let huellaOriginal = null;

  const ejecutarPaso = async (nombre, fn) => {
    const inicio = Date.now();
    try {
      const detalle = await fn();
      pasos.push({ paso: nombre, ok: true, ms: Date.now() - inicio, detalle });
      return detalle;
    } catch (error) {
      pasos.push({ paso: nombre, ok: false, ms: Date.now() - inicio, detalle: error.message });
      throw error;
    }
  };

  try {
    if (!exeNuevo) throw new CorteError(2, `falta --exe-nuevo\n${USAGE}`);
    if (!shaEsperado) throw new CorteError(2, `falta --sha256\n${USAGE}`);

    await ejecutarPaso("bloqueos", async () => {
      await sinBloqueos();
      return { procesos: [], puerto: puertoDeEntorno() };
    });

    await ejecutarPaso("binario", async () => {
      if (!fs.existsSync(exeNuevo)) throw new CorteError(1, `no existe --exe-nuevo: ${exeNuevo}`);
      const shaReal = sha256De(exeNuevo);
      if (shaReal !== shaEsperado) {
        throw new CorteError(1, `SHA256 de --exe-nuevo no coincide: ${shaReal} != ${shaEsperado}`);
      }
      const version = versionDe(exeNuevo, { cwd: casa, dataDir });
      if (!version || !version.startsWith("engram 3.")) {
        throw new CorteError(1, `--exe-nuevo no dice "engram 3.": "${version || "(sin respuesta)"}"`);
      }
      if (!fs.existsSync(binDir)) throw new CorteError(2, `no existe --bin-dir: ${binDir}`);
      const exeActual = path.join(binDir, "engram.exe");
      if (!fs.existsSync(exeActual)) throw new CorteError(2, `no existe ${exeActual}`);
      const versionActual = versionDe(exeActual, { cwd: casa, dataDir });
      if (versionActual !== "engram 1.16.1") {
        throw new CorteError(1, `la casa no está en engram 1.16.1: ${exeActual} dice "${versionActual || "(sin respuesta)"}"`);
      }
      if (fs.existsSync(path.join(dataDir, ".instance-id"))) {
        throw new CorteError(1, `la casa ya tiene .instance-id en ${dataDir}: ya fue abierta con 3.x`);
      }
      return { exeNuevo, sha256: shaReal, version };
    });

    await ejecutarPaso("respaldo", async () => {
      const exeActual = path.join(binDir, "engram.exe");
      huellaOriginal = await huella(path.join(dataDir, "engram.db"));
      if (huellaOriginal.trigram) throw new CorteError(1, "la base ya tiene observations_fts en trigram: ya fue migrada a 3.x");
      marca = { creoConfigCasa: false, exeViejo: exeActual, sha256Viejo: sha256De(exeActual) };
      D = carpetaRespaldo(dataDir);
      try {
        fs.mkdirSync(D);
        creada = true;
        await copiarBase(path.join(dataDir, "engram.db"), path.join(D, "engram.db"));
        fs.copyFileSync(exeActual, path.join(D, "engram-1.16.1.exe"));
        fs.writeFileSync(path.join(D, "huella.json"), `${JSON.stringify(huellaOriginal, null, 2)}\n`);
        fs.writeFileSync(path.join(D, "marca.json"), `${JSON.stringify(marca, null, 2)}\n`);
        const delRespaldo = await huella(path.join(D, "engram.db"));
        if (delRespaldo.integridad !== "ok" || !mismaHuella(delRespaldo, huellaOriginal)) {
          throw new Error(`la huella del respaldo no es igual a la original: ${JSON.stringify(delRespaldo)}`);
        }
      } catch (error) {
        if (creada) fs.rmSync(D, { recursive: true, force: true });
        creada = false;
        D = null;
        throw error instanceof CorteError ? error : new CorteError(1, `el respaldo falló: ${error.message}`);
      }
      return { carpeta: D, huella: huellaOriginal, sha256Viejo: marca.sha256Viejo };
    });

    await ejecutarPaso("exe", async () => {
      // From here on the house is half changed: any failure has to put it back.
      cambiado = true;
      const exeActual = path.join(binDir, "engram.exe");
      const destinoViejo = path.join(binDir, nombreExeViejo(binDir));
      try {
        fs.renameSync(exeActual, destinoViejo);
        fs.copyFileSync(exeNuevo, exeActual);
      } catch (error) {
        throw new CorteError(1, `cambiar el exe falló: ${error.message}`);
      }
      const shaCopiado = sha256De(exeActual);
      if (shaCopiado !== shaEsperado) throw new CorteError(1, `el SHA256 copiado no coincide: ${shaCopiado}`);
      return { viejo: destinoViejo, nuevo: exeActual };
    });

    await ejecutarPaso("primera-apertura", async () => {
      const resultado = correrExe(path.join(binDir, "engram.exe"), ["stats", "--all"],
        { cwd: casa, dataDir, timeout: TIMEOUT_STATS });
      if (!resultado.ok) throw new CorteError(1, `stats --all falló: ${resultado.detalle}`);
      return { salida: resultado.stdout.trim().split(/\r?\n/).slice(-2).join(" | ") };
    });

    const verificacion = await ejecutarPaso("verificacion", async () => {
      const despues = await huella(path.join(dataDir, "engram.db"));
      const problemas = [];
      for (const campo of ["observaciones", "sesiones", "prompts", "maxId"]) {
        if (despues[campo] !== huellaOriginal[campo]) {
          problemas.push(`${campo} ${huellaOriginal[campo]} -> ${despues[campo]}`);
        }
      }
      if (despues.integridad !== "ok") problemas.push(`integridad ${despues.integridad}`);
      if (!despues.trigram) problemas.push("observations_fts no quedó en trigram");
      if (!fs.existsSync(path.join(dataDir, ".instance-id"))) problemas.push("falta .instance-id");
      if (problemas.length) throw new CorteError(1, `la verificación falló: ${problemas.join("; ")}`);
      return despues;
    });

    await ejecutarPaso("proyecto-casa", async () => {
      const configCasa = path.join(casa, ".engram", "config.json");
      if (fs.existsSync(configCasa)) return { configCasa, creado: false };
      marca.creoConfigCasa = true;
      fs.writeFileSync(path.join(D, "marca.json"), `${JSON.stringify(marca, null, 2)}\n`);
      const resultado = correrExe(path.join(binDir, "engram.exe"), ["init", proyectoCasa],
        { cwd: casa, dataDir, timeout: TIMEOUT_VERSION });
      if (!resultado.ok) throw new CorteError(1, `init falló: ${resultado.detalle}`);
      return { configCasa, creado: true, proyecto: proyectoCasa };
    });

    return { ok: true, casa, carpeta: D, huella: verificacion, pasos };
  } catch (error) {
    const fallo = error instanceof CorteError ? error : new CorteError(1, error.message);
    fallo.pasos = pasos;
    if (cambiado && creada && D) {
      try {
        await revertir({ casa, binDir, dataDir, desde: D });
        fallo.message = `${fallo.message}\nSe revirtió solo desde ${D}.`;
      } catch (errorRevertir) {
        const comando = comandoRevertir(D, { casa, binDir, dataDir });
        throw new CorteError(5,
          `${fallo.message}\nEl revertir automático también falló: ${errorRevertir.message}\nCorre a mano:\n  ${comando}`,
          { pasos });
      }
    }
    throw fallo;
  }
}

// The command printed on exit 5 always carries every route: without them it would restore a test house into the
// real one.
function comandoRevertir(desde, { casa, binDir, dataDir }) {
  const ruta = valor => `"${valor.split(path.sep).join("/")}"`;
  return `node "$HOME/.claude/scripts/engram-corte.js" revertir --desde ${ruta(desde)} --casa ${ruta(casa)} --bin-dir ${ruta(binDir)} --data-dir ${ruta(dataDir)}`;
}

async function revertir(opciones = {}) {
  const { casa, binDir, dataDir } = rutasDe(opciones);
  const desde = opciones.desde ? path.resolve(String(opciones.desde)) : null;
  if (!desde) throw new CorteError(2, `falta --desde\n${USAGE}`);

  for (const nombre of ["engram.db", "huella.json", "marca.json", "engram-1.16.1.exe"]) {
    if (!fs.existsSync(path.join(desde, nombre))) {
      throw new CorteError(2, `la carpeta de respaldo está incompleta: falta ${nombre} en ${desde}`);
    }
  }
  if (!fs.existsSync(binDir) || !fs.statSync(binDir).isDirectory()) throw new CorteError(2, `no existe --bin-dir: ${binDir}`);
  const esperada = JSON.parse(fs.readFileSync(path.join(desde, "huella.json"), "utf8"));
  const marca = JSON.parse(fs.readFileSync(path.join(desde, "marca.json"), "utf8"));
  const exeDeLaCasa = path.join(binDir, "engram.exe");
  if (typeof marca.exeViejo !== "string" || path.resolve(marca.exeViejo).toLowerCase() !== exeDeLaCasa.toLowerCase()) {
    throw new CorteError(2, `el respaldo ${desde} es de otra casa: marca.json dice ${marca.exeViejo} y --bin-dir da ${exeDeLaCasa}`);
  }

  await sinBloqueos();

  const base = path.join(dataDir, "engram.db");
  const restaurando = path.join(dataDir, "engram.db.restaurando");
  const exeRestaurando = path.join(binDir, "engram.exe.restaurando");
  const limpiarPreparados = () => {
    fs.rmSync(restaurando, { force: true });
    fs.rmSync(exeRestaurando, { force: true });
  };
  try {
    fs.copyFileSync(path.join(desde, "engram.db"), restaurando);
    const huellaRestaurada = await huella(restaurando);
    if (!mismaHuella(huellaRestaurada, esperada)) {
      throw new CorteError(1, `la base del respaldo no coincide con huella.json: ${JSON.stringify(huellaRestaurada)}`);
    }
    // Never the bin-dir's own engram-1.16.1.exe: it could predate the cut and be another binary.
    fs.copyFileSync(path.join(desde, "engram-1.16.1.exe"), exeRestaurando);
    if (sha256De(exeRestaurando) !== marca.sha256Viejo) {
      throw new CorteError(1, "el exe del respaldo no coincide con sha256Viejo de marca.json");
    }
    // From here the house changes: first the WAL and the SHM (if they survived, SQLite would replay them over
    // the restored database), then the two renames.
    for (const sufijo of ["-wal", "-shm"]) {
      const archivo = path.join(dataDir, `engram.db${sufijo}`);
      try {
        fs.rmSync(archivo, { force: true });
      } catch (error) {
        throw new CorteError(1, `no pude borrar ${archivo}: ${error.message}`);
      }
    }
  } catch (error) {
    limpiarPreparados();
    throw error instanceof CorteError ? error : new CorteError(1, `no pude preparar la restauración: ${error.message}`);
  }
  fs.renameSync(restaurando, base);
  fs.renameSync(exeRestaurando, path.join(binDir, "engram.exe"));

  for (const nombre of [".instance-id", ".instance-id.lock", ".migrate.lock"]) {
    fs.rmSync(path.join(dataDir, nombre), { force: true });
  }
  fs.rmSync(path.join(dataDir, "tmp"), { recursive: true, force: true });

  if (marca.creoConfigCasa === true) {
    fs.rmSync(path.join(casa, ".engram", "config.json"), { force: true });
  }

  const final = await huella(base);
  if (!mismaHuella(final, esperada)) {
    throw new CorteError(1, `la huella después de restaurar no es igual a huella.json: ${JSON.stringify(final)}`);
  }
  const version = versionDe(path.join(binDir, "engram.exe"), { cwd: casa, dataDir });
  if (!version || version !== "engram 1.16.1") {
    throw new CorteError(1, `el exe restaurado no dice "engram 1.16.1": "${version || "(sin respuesta)"}"`);
  }
  return { ok: true, carpeta: desde, huella: final, version };
}

const FLAGS_CON_VALOR = new Set(["exe-nuevo", "sha256", "proyecto-casa", "desde", "casa", "bin-dir", "data-dir"]);

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw new CorteError(2, `Argumento inesperado: ${arg}\n${USAGE}`);
    const nombre = arg.slice(2);
    if (!FLAGS_CON_VALOR.has(nombre)) throw new CorteError(2, `Opción desconocida: ${arg}\n${USAGE}`);
    if (Object.prototype.hasOwnProperty.call(flags, nombre)) {
      throw new CorteError(2, `Opción repetida: ${arg}\n${USAGE}`);
    }
    const valor = argv[++i];
    if (valor === undefined || valor === "") throw new CorteError(2, `Falta el valor de ${arg}\n${USAGE}`);
    flags[nombre] = valor;
  }
  return flags;
}

async function main(argv) {
  const [op, ...resto] = argv;
  if (!op) throw new CorteError(2, `Falta el comando\n${USAGE}`);
  const flags = parseArgs(resto);
  const comunes = { casa: flags.casa, binDir: flags["bin-dir"], dataDir: flags["data-dir"] };
  if (op === "revisar") {
    return revisar({ ...comunes, exeNuevo: flags["exe-nuevo"], sha256: flags.sha256 });
  }
  if (op === "aplicar") {
    return aplicar({ ...comunes, exeNuevo: flags["exe-nuevo"], sha256: flags.sha256, proyectoCasa: flags["proyecto-casa"] });
  }
  if (op === "revertir") {
    return revertir({ ...comunes, desde: flags.desde });
  }
  throw new CorteError(2, `Comando desconocido: ${op}\n${USAGE}`);
}

module.exports = { revisar, aplicar, revertir, huella, procesosEngram };

if (require.main === module) {
  main(process.argv.slice(2))
    .then(resultado => {
      console.log(JSON.stringify(resultado, null, 2));
      process.exitCode = 0;
    })
    .catch(error => {
      const codigo = error instanceof CorteError ? error.code : 1;
      console.log(JSON.stringify({ ok: false, error: error.message, pasos: error.pasos }, null, 2));
      console.error(`engram-corte: ${error.message}`);
      process.exitCode = codigo;
    });
}
