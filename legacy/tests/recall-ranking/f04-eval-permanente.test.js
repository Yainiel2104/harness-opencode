"use strict";
// Aceptacion F4 (plan-recall-ranking): el eval queda como test permanente (tests/recall-eval/eval.test.js).
//
// Contrato que exige este test a la fase: eval.test.js debe leer la variable de entorno
// RECALL_EVAL_BASE_VIEJOS (ruta del json de linea base de los 27 casos viejos). Por defecto usa
// tests/recall-eval/base-668d688.json. Sin ella no se puede probar que "ninguna se pierde" muerde.
// Tambien debe respetar RECALL_EVAL_HOOK y RECALL_EVAL_SNAPSHOT.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..");
const EVAL_TEST = path.join("tests", "recall-eval", "eval.test.js");
const { snapshotPath } = require(path.join(ROOT, "tests", "recall-eval", "evaluar.js"));
const CASOS = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "recall-eval", "casos.json"), "utf8"));

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f04-eval-"));
const HAY_SNAPSHOT = fs.existsSync(snapshotPath());
const SIN_SNAPSHOT = HAY_SNAPSHOT ? false : `sin snapshot: ${snapshotPath()}`;

function correrEval(envExtra = {}) {
  const env = { ...process.env, ...envExtra };
  // Heredada del `node --test` de afuera: con ella puesta, el runner hijo se salta todos los archivos y sale con 0.
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ["--test", "--test-reporter=spec", EVAL_TEST], {
    cwd: ROOT,
    env,
    encoding: "utf8",
    timeout: 300000,
  });
  return { status: r.status, salida: `${r.stdout || ""}\n${r.stderr || ""}` };
}

function conteo(salida, etiqueta) {
  const m = salida.match(new RegExp(`ℹ ${etiqueta} (\\d+)`));
  return m ? Number(m[1]) : null;
}

test("con snapshot: eval.test.js sale con codigo 0 y 5 tests pasados", { skip: SIN_SNAPSHOT }, () => {
  const { status, salida } = correrEval();
  assert.equal(status, 0, salida);
  assert.equal(conteo(salida, "pass"), 5, salida);
  assert.equal(conteo(salida, "fail"), 0, salida);
});

test("sin snapshot: eval.test.js sale con codigo 0 y 5 tests skipped", () => {
  const { status, salida } = correrEval({ RECALL_EVAL_SNAPSHOT: path.join(TMP, "no-existe.db") });
  assert.equal(status, 0, salida);
  assert.equal(conteo(salida, "skipped"), 5, salida);
  assert.equal(conteo(salida, "pass"), 0, salida);
});

test("con el hook 668d688 (sin F3): sale con codigo distinto de 0 y nombra los dos tests que muerden", { skip: SIN_SNAPSHOT }, () => {
  const g = spawnSync("git", ["show", "668d688:hooks/auto-recall.js"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  assert.equal(g.status, 0, g.stderr);
  const copia = path.join(TMP, "auto-recall-668d688.js");
  fs.writeFileSync(copia, g.stdout);
  const { status, salida } = correrEval({ RECALL_EVAL_HOOK: copia });
  assert.notEqual(status, 0, salida);
  assert.match(salida, /viejos: umbrales/, salida);
  assert.match(salida, /el hook se mide por el camino nuevo/, salida);
});

test("linea base falsa con una esperada que el hook no trae: 'ninguna se pierde' falla y nombra casoId#memId", { skip: SIN_SNAPSHOT }, () => {
  const casoId = CASOS[0].id;
  const memId = "999999";
  const base = {
    resumen: { casos: 1, esperadas: 1, aciertos: 1, alguna: 1, encontradas: 1 },
    casos: { [casoId]: { [memId]: 1 } },
  };
  const fake = path.join(TMP, "base-falsa.json");
  fs.writeFileSync(fake, JSON.stringify(base));
  const { status, salida } = correrEval({ RECALL_EVAL_BASE_VIEJOS: fake });
  assert.notEqual(status, 0, salida);
  assert.match(salida, /ninguna esperada se pierde/, salida);
  assert.ok(salida.includes(`${casoId}#${memId}`), salida);
});
