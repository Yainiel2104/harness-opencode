#!/usr/bin/env node
// Fake engram for scripts/engram-corte.test.js and the F8 acceptance tests: it never touches the real
// binary or the real database. The version lives in the VERSION line so the tests can write two copies
// of this file, one per version; the version travels with the file when the cut renames or copies it,
// and both copies can live in the same run.
const VERSION = "3.7.2";
const fs = require("node:fs");
const path = require("node:path");

// Without a data dir there is nothing to work on: fail before writing the registry line.
const dataDir = process.env.ENGRAM_DATA_DIR;
if (!dataDir) process.exit(1);

const args = process.argv.slice(2);
const registro = process.env.ENGRAM_CORTE_FALSO_REGISTRO;
if (registro) {
  fs.appendFileSync(registro, `${JSON.stringify({
    args,
    cwd: process.cwd(),
    dataDir,
    noUpdateCheck: process.env.ENGRAM_NO_UPDATE_CHECK,
    version: VERSION,
  })}\n`);
}

const comando = args[0];

if (comando === "version") {
  process.stdout.write(`engram ${VERSION}\n`);
  process.exit(0);
}

if (comando === "stats") {
  if (process.env.ENGRAM_CORTE_FALSO_ROMPER === "1") {
    process.stdout.write("falso: stats --all roto a propósito\n");
    process.exit(1);
  }
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(path.join(dataDir, "engram.db"));
  try {
    // The first open of 3.x: trigram FTS, a new column and the instance id.
    db.exec(`DROP TABLE IF EXISTS observations_fts;
      CREATE VIRTUAL TABLE observations_fts USING fts5(title, content, tool_name, type, project, topic_key,
        content='observations', content_rowid='id', tokenize='trigram remove_diacritics 1');
      INSERT INTO observations_fts(observations_fts) VALUES('rebuild');`);
    const columnas = db.prepare("PRAGMA table_info(observations)").all().map(columna => columna.name);
    if (!columnas.includes("org")) db.exec("ALTER TABLE observations ADD COLUMN org TEXT");
  } finally {
    db.close();
  }
  fs.writeFileSync(path.join(dataDir, ".instance-id"), "falso-instance-id\n");
  process.stdout.write("Migrated (falso)\n");
  process.exit(0);
}

if (comando === "init") {
  const proyecto = args[1];
  if (!proyecto) {
    process.stdout.write("falta el proyecto\n");
    process.exit(1);
  }
  const carpeta = path.join(process.cwd(), ".engram");
  fs.mkdirSync(carpeta, { recursive: true });
  fs.writeFileSync(path.join(carpeta, "config.json"), JSON.stringify({ project: proyecto }));
  process.stdout.write(`Project set to ${proyecto} (falso)\n`);
  process.exit(0);
}

process.stdout.write(`falso: comando desconocido: ${comando || "(ninguno)"}\n`);
process.exit(1);
