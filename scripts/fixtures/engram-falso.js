#!/usr/bin/env node
// Fake `engram` for the sync tests: no database, no network, one call per process.
//   version        -> `engram <ENGRAM_FALSO_VERSION || 3.7.2>`
//   sync --import  -> `Imported 0 new chunk(s)`
//   sync --status  -> fake counts
//   sync --all     -> writes `.engram/chunks/<8 hex>.jsonl.gz` and appends it to the manifest
//                     (`Nothing new` with ENGRAM_FALSO_NADA=1), only after ENGRAM_FALSO_DEMORA_MS
// With ENGRAM_FALSO_ESPERA_ARCHIVO=<path>, `sync --all` writes `<path>.esperando` and waits (25 ms
// poll, up to 60 s) for `<path>` before writing the chunk: a test then knows the CLI is at step 5
// and releases it when it wants, with no timing race.
// Every call appends one `{ args, cwd, inicio, fin }` line to ENGRAM_FALSO_REGISTRO.
// ENGRAM_FALSO_FALLA_IMPORT / ENGRAM_FALSO_FALLA_ALL make that call exit 1 with a message on
// stderr, so the CLI failure paths can be tested.
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const args = process.argv.slice(2);
const cwd = process.cwd();
const inicio = Date.now();

function dormir(ms) {
  if (!(ms > 0)) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function registrar() {
  const destino = process.env.ENGRAM_FALSO_REGISTRO;
  if (!destino) return;
  try {
    fs.appendFileSync(destino, `${JSON.stringify({ args, cwd, inicio, fin: Date.now() })}\n`);
  } catch {}
}

function falla(mensaje) {
  process.stderr.write(`${mensaje}\n`);
  registrar();
  return 1;
}

function esperarPuerta() {
  const puerta = process.env.ENGRAM_FALSO_ESPERA_ARCHIVO;
  if (!puerta) return;
  fs.writeFileSync(`${puerta}.esperando`, "");
  const limite = Date.now() + 60000;
  while (!fs.existsSync(puerta) && Date.now() < limite) dormir(25);
}

function exportar() {
  dormir(Number(process.env.ENGRAM_FALSO_DEMORA_MS || 0));
  esperarPuerta();
  if (process.env.ENGRAM_FALSO_FALLA_ALL === "1") return falla("engram: sync --all failed");

  if (process.env.ENGRAM_FALSO_NADA === "1") {
    process.stdout.write("Nothing new to sync — all memories already exported.\n");
    registrar();
    return 0;
  }
  const carpeta = path.join(cwd, ".engram", "chunks");
  fs.mkdirSync(carpeta, { recursive: true });
  let id;
  do {
    id = crypto.randomBytes(4).toString("hex");
  } while (fs.existsSync(path.join(carpeta, `${id}.jsonl.gz`)));
  fs.writeFileSync(path.join(carpeta, `${id}.jsonl.gz`), `${JSON.stringify({ fake: true, id })}\n`);
  const rutaManifest = path.join(cwd, ".engram", "manifest.json");
  let manifiesto = { version: 2, chunks: [] };
  try {
    manifiesto = JSON.parse(fs.readFileSync(rutaManifest, "utf8"));
  } catch {}
  if (!Array.isArray(manifiesto.chunks)) manifiesto.chunks = [];
  manifiesto.version = Number.isInteger(manifiesto.version) && manifiesto.version > 0 ? Math.max(manifiesto.version, 2) : 2;
  manifiesto.chunks.push({
    id,
    created_by: os.hostname(),
    created_at: new Date().toISOString(),
    sessions: 0,
    memories: 1,
    prompts: 0,
  });
  fs.writeFileSync(rutaManifest, `${JSON.stringify(manifiesto, null, 2)}\n`);
  process.stdout.write(`Exported memory chunk ${id}\n`);
  registrar();
  return 0;
}

function principal() {
  if (args[0] === "version") {
    process.stdout.write(`engram ${process.env.ENGRAM_FALSO_VERSION || "3.7.2"}\n`);
    registrar();
    return 0;
  }
  if (args[0] === "sync") {
    if (args.includes("--all")) return exportar();
    if (args.includes("--import")) {
      if (process.env.ENGRAM_FALSO_FALLA_IMPORT === "1") return falla("engram: sync --import failed");
      process.stdout.write("Imported 0 new chunk(s)\n");
      registrar();
      return 0;
    }
    if (args.includes("--status")) {
      process.stdout.write("Local: 0\nRemote: 0\nPending: 0\n");
      registrar();
      return 0;
    }
  }
  return falla(`engram-falso: argumentos desconocidos: ${args.join(" ")}`);
}

process.exitCode = principal();
