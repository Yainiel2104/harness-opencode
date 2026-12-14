#!/usr/bin/env node
// Tests unitarios de tokenize/buildQueries — los tres defectos medidos el 2026-08-31
// sobre el prompt real que hizo que el hook devolviera Hermes sizing y FIFA MT5
// en vez del cluster de EA-sync que existia y respondia la pregunta.
const assert = require("node:assert/strict");
const { tokenize, buildQueries } = require("./auto-recall.js");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log("  PASS  " + name); }
  catch (e) { fail++; console.log("  FAIL  " + name + "\n        " + e.message); }
};

// El prompt exacto del 2026-08-31 que fallo.
const PROMPT_REAL = "Buenos dias claude.Vamos a continuar con el desarrollo, quiero que me digas " +
  "cual es el estado actual de la implementacion de la creacion del contenedor al vincular la cuenta " +
  "y la creacion del copy y demas en caliente, y la sinconizacion sin necesidad de q el cliente tenga " +
  "que instalar el ea?";

const terms = toks => toks.map(x => x.term);

console.log("\n=== D1: una sigla de 2 letras en minuscula no se puede descartar ===");
// `ea` es el termino MAS identificatorio del corpus para este tema (228 docs) y el
// unico que hace que "EA sync" encuentre #1491/#1496/#1512. El corte
// `length < 3 && !allCaps` lo tiraba porque el jefe lo escribe en minuscula.
t("tokenize conserva 'ea' escrito en minuscula", () => {
  assert.ok(terms(tokenize(PROMPT_REAL)).includes("ea"), "'ea' fue descartado");
});
t("tokenize conserva otras siglas cortas en minuscula", () => {
  const got = terms(tokenize("revisar el bd y el ws del pg"));
  for (const k of ["bd", "ws", "pg"]) assert.ok(got.includes(k), `falta '${k}'`);
});
t("pero sigue descartando palabras vacias de 2 letras", () => {
  const got = terms(tokenize("de la en el es un mi tu su no"));
  assert.equal(got.length, 0, "colo ruido: " + got.join(","));
});

console.log("\n=== D2: un termino que no existe en el corpus no puede envenenar las queries ===");
// `sinconizacion` (typo, falta la R) tiene df=0 y quedaba SEGUNDO por score, con lo
// que contaminaba 5 de las 6 queries. Medido.
// The df is injected: read from the live index it stopped being 0 once memory
// #1552, which documents this very fix, quoted the typo.
t("un termino con df=0 no aparece en ninguna query", () => {
  const qs = buildQueries(tokenize(PROMPT_REAL), new Map([["sinconizacion", 0]]));
  const sucias = qs.filter(q => q.includes("sinconizacion"));
  assert.equal(sucias.length, 0, "queries envenenadas: " + JSON.stringify(sucias));
});

console.log("\n=== D3: ningun termino puede acaparar el presupuesto de queries ===");
// Con 6 queries armadas del top-5, un solo token malo se llevaba 5. El tope hace
// que un token equivocado cueste como maximo 2.
t("ningun termino aparece en mas de 2 queries", () => {
  const qs = buildQueries(tokenize(PROMPT_REAL));
  const cuenta = new Map();
  for (const q of qs) for (const w of q.split(" ")) cuenta.set(w, (cuenta.get(w) || 0) + 1);
  const abusan = [...cuenta.entries()].filter(([, n]) => n > 2);
  assert.equal(abusan.length, 0, "acaparan: " + JSON.stringify(abusan));
});

console.log("\n=== D4: el prompt real tiene que producir la query que encuentra la respuesta ===");
t("alguna query combina 'ea' con un termino del tema", () => {
  const qs = buildQueries(tokenize(PROMPT_REAL));
  const buena = qs.some(q => /\bea\b/.test(q) && /contenedor|sync|copy|cliente|vincular|caliente/.test(q));
  assert.ok(buena, "ninguna query util. Queries: " + JSON.stringify(qs));
});

console.log("\n=== Guardas: no romper lo que ya andaba ===");
t("sigue priorizando identificadores con digitos y puntos", () => {
  const got = terms(tokenize("revisar file_bridge.py y la imagen mt5-headless:v39"));
  assert.ok(got.includes("file_bridge.py"), "perdio el path");
  assert.ok(got.some(x => x.includes("mt5")), "perdio mt5");
});
t("un prompt trivial no produce queries", () => {
  assert.equal(buildQueries(tokenize("dale")).length, 0);
});

console.log(`\n----------------------------------------\n  ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
