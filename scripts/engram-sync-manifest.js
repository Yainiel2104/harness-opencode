#!/usr/bin/env node
// `.engram/manifest.json`: read, union by chunk id, serialize, and the git merge driver for it.
// Chunks are append-only with a unique name, so the only thing two PCs can conflict on is this
// file; the union by id is the merge, and `%O` (base) adds nothing to it.
const fs = require("node:fs");

class ManifestInvalido extends Error {
  constructor(mensaje) {
    super(mensaje);
    this.name = "ManifestInvalido";
  }
}

// Accepts a BOM and CRLF (Git for Windows wrote both in the measured repo). Everything else that
// is not the measured shape throws: a chunk the union cannot key by id would be lost silently.
function leerManifest(texto) {
  if (typeof texto !== "string") throw new ManifestInvalido("el manifest no es texto");
  const limpio = texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto;
  let datos;
  try {
    datos = JSON.parse(limpio);
  } catch (error) {
    throw new ManifestInvalido(`JSON roto: ${error.message}`);
  }
  if (datos === null || typeof datos !== "object" || Array.isArray(datos)) {
    throw new ManifestInvalido("el manifest no es un objeto");
  }
  const { version, chunks } = datos;
  if (!Number.isInteger(version) || version <= 0) throw new ManifestInvalido(`version invalida: ${JSON.stringify(version)}`);
  if (!Array.isArray(chunks)) throw new ManifestInvalido("chunks no es un array");
  for (const chunk of chunks) {
    if (chunk === null || typeof chunk !== "object" || Array.isArray(chunk)) throw new ManifestInvalido("chunk invalido");
    if (typeof chunk.id !== "string" || chunk.id === "") throw new ManifestInvalido("chunk sin id");
    if (typeof chunk.created_at !== "string" || Number.isNaN(Date.parse(chunk.created_at))) {
      throw new ManifestInvalido(`created_at invalido en el chunk ${chunk.id}`);
    }
  }
  return { version, chunks };
}

// Union by id (ours wins on a shared id, the first of a repeated id inside one side wins) ordered
// by created_at and then by id. Only `version` and `chunks` come out: the measured file has no
// other top-level key, and chunk fields the parser does not know travel untouched.
function unirManifests(ours, theirs) {
  const porId = new Map();
  for (const lado of [ours, theirs]) {
    for (const chunk of lado.chunks) {
      if (!porId.has(chunk.id)) porId.set(chunk.id, chunk);
    }
  }
  const chunks = [...porId.values()].sort((a, b) => {
    const diferencia = Date.parse(a.created_at) - Date.parse(b.created_at);
    if (diferencia !== 0) return diferencia;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return { version: Math.max(ours.version, theirs.version), chunks };
}

function serializarManifest(manifest) {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

// Called by git as `merge-manifest %O %A %B`. Writes the union into %A and returns 0; returns 1
// without writing when a side cannot be read or is not a manifest, so git keeps the conflict.
function mergeDriver(basePath, oursPath, theirsPath) {
  let ours, theirs;
  try {
    ours = leerManifest(fs.readFileSync(oursPath, "utf8"));
    theirs = leerManifest(fs.readFileSync(theirsPath, "utf8"));
  } catch {
    return 1;
  }
  try {
    fs.writeFileSync(oursPath, serializarManifest(unirManifests(ours, theirs)));
  } catch {
    return 1;
  }
  return 0;
}

module.exports = { ManifestInvalido, leerManifest, unirManifests, serializarManifest, mergeDriver };
