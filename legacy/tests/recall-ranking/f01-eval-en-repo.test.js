"use strict";
// Aceptacion F1 (plan-recall-ranking): el eval entra al repo y reproduce la linea base del hook 668d688.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..");
const EVAL_DIR = path.join(ROOT, "tests", "recall-eval");
const EVALUAR = path.join(EVAL_DIR, "evaluar.js");
const CASOS_REPO = path.join(EVAL_DIR, "casos.json");
const BASE_JSON = path.join(EVAL_DIR, "base-668d688.json");
const HOME_EVAL = path.join(os.homedir(), "recall-eval");
const HOME_CASOS = path.join(HOME_EVAL, "casos.json");
const HOME_BASE_TXT = path.join(HOME_EVAL, "base-2026-11-25.txt");
const SNAP =
  process.env.RECALL_EVAL_SNAPSHOT || path.join(HOME_EVAL, "engram-snapshot-2026-11-25.db");

const SKIP_SNAP = fs.existsSync(SNAP) ? false : `falta el snapshot: ${SNAP}`;
const SKIP_HOME_CASOS = fs.existsSync(HOME_CASOS) ? false : `falta ${HOME_CASOS}`;
const SKIP_BASE_TXT =
  SKIP_SNAP || (fs.existsSync(HOME_BASE_TXT) ? false : `falta ${HOME_BASE_TXT}`);

// ---- literales de tests/rutas-portables.test.mjs:22-26 (no se importa: correria sus tests) ----
const PLACEHOLDERS = new Set(["me", "u", "x", "you", "user", "username", "usuario", "alguien", "public", "default"]);
const USER_PATH = /(?:\b[A-Za-z]:|(?<![\w./:])\/[A-Za-z])(?:\\{1,2}|\/)Users(?:\\{1,2}|\/)([A-Za-z0-9_][^\\/\s"'`<>*|:]*)/gi;
const PROJECT_SLUG = /\b[A-Za-z]--Users-([A-Za-z0-9_][A-Za-z0-9_.]*)/g;

// ---- ayudas ----
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f01-eval-"));
let seq = 0;
function tmpFile(name, content) {
  const p = path.join(TMP, `${++seq}-${name}`);
  fs.writeFileSync(p, content);
  return p;
}

function load() {
  if (!fs.existsSync(EVALUAR)) {
    throw new Error(`falta tests/recall-eval/evaluar.js (${EVALUAR})`);
  }
  return require(EVALUAR);
}

function exigir(archivo, rel) {
  assert.ok(fs.existsSync(archivo), `falta ${rel} (${archivo})`);
}

let hookBaseRuta = null;
function hookBase() {
  if (hookBaseRuta) return hookBaseRuta;
  const r = spawnSync("git", ["-C", ROOT, "show", "668d688:hooks/auto-recall.js"], {
    encoding: "utf8",
    maxBuffer: 1 << 26,
  });
  assert.equal(r.status, 0, `git show 668d688:hooks/auto-recall.js fallo: ${r.stderr}`);
  const dir = fs.mkdtempSync(path.join(TMP, "base-"));
  hookBaseRuta = path.join(dir, "hook-668d688.js");
  fs.writeFileSync(hookBaseRuta, r.stdout);
  return hookBaseRuta;
}

let medicion = null;
function medirBase() {
  if (!medicion) {
    try {
      const ev = load();
      const casos = ev.cargarCasos(CASOS_REPO);
      const hookPath = hookBase();
      const resultado = ev.evaluar({ hookPath, casos, snapshot: SNAP });
      medicion = { ok: Promise.resolve(resultado).then((r) => ({ ev, casos, hookPath, r })) };
    } catch (e) {
      medicion = { ok: Promise.reject(e) };
    }
    medicion.ok.catch(() => {});
  }
  return medicion.ok;
}

function normalizaLineas(texto) {
  const lineas = texto
    .replace(/\r/g, "")
    .split("\n")
    .filter((l) => !l.startsWith("hook:") && !l.startsWith("tiempo_medio_ms"));
  while (lineas.length && lineas[lineas.length - 1] === "") lineas.pop();
  return lineas;
}

function casoValido(extra) {
  return Object.assign({ id: "c-base", prompt: "prompt de base", fuente: "fx", esperadas: ["11"] }, extra);
}

// ---------------------------------------------------------------- cargarCasos
test("cargarCasos(tests/recall-eval/casos.json): 27 casos, 35 esperadas, ids unicos", () => {
  const { cargarCasos } = load();
  exigir(CASOS_REPO, "tests/recall-eval/casos.json");
  const casos = cargarCasos(CASOS_REPO);
  assert.equal(casos.length, 27);
  assert.equal(casos.reduce((n, c) => n + c.esperadas.length, 0), 35);
  assert.equal(new Set(casos.map((c) => c.id)).size, 27);
});

test("cargarCasos fila: archivo que no existe -> casos invalidos: no existe <ruta>", () => {
  const { cargarCasos } = load();
  const ruta = path.join(TMP, "no-existe-zeta.json");
  assert.throws(() => cargarCasos(ruta), (e) => {
    assert.ok(e instanceof Error);
    assert.match(e.message, /^casos inválidos: no existe /);
    assert.ok(e.message.includes(ruta), e.message);
    return true;
  });
});

test("cargarCasos fila: JSON roto -> casos invalidos: JSON", () => {
  const { cargarCasos } = load();
  const f = tmpFile("roto.json", "{");
  assert.throws(() => cargarCasos(f), /^Error: casos inválidos: JSON/);
});

test("cargarCasos fila: {} -> casos invalidos: no es una lista", () => {
  const { cargarCasos } = load();
  const f = tmpFile("objeto.json", "{}");
  assert.throws(() => cargarCasos(f), /^Error: casos inválidos: no es una lista/);
});

test("cargarCasos fila: [] -> casos invalidos: lista vacia", () => {
  const { cargarCasos } = load();
  const f = tmpFile("vacia.json", "[]");
  assert.throws(() => cargarCasos(f), /^Error: casos inválidos: lista vacía/);
});

for (const [rotulo, rotos] of [
  ["sin id", () => { const c = casoValido({ prompt: "otro prompt" }); delete c.id; return c; }],
  ["id vacio", () => casoValido({ id: "", prompt: "otro prompt" })],
]) {
  test(`cargarCasos fila: caso ${rotulo} -> lanza y nombra el indice`, () => {
    const { cargarCasos } = load();
    const lista = [
      casoValido({ id: "uno-ok" }),
      casoValido({ id: "dos-ok", prompt: "segundo" }),
      rotos(),
    ];
    const f = tmpFile("sin-id.json", JSON.stringify(lista));
    assert.throws(() => cargarCasos(f), (e) => {
      assert.match(e.message, /^casos inválidos: /);
      assert.match(e.message, /\b2\b/, `debe nombrar el indice 2: ${e.message}`);
      return true;
    });
  });
}

test("cargarCasos fila: dos casos con el mismo id -> lanza y nombra el id repetido", () => {
  const { cargarCasos } = load();
  const lista = [casoValido({ id: "repetido-kappa" }), casoValido({ id: "repetido-kappa", prompt: "otro" })];
  const f = tmpFile("dup.json", JSON.stringify(lista));
  assert.throws(() => cargarCasos(f), (e) => {
    assert.match(e.message, /^casos inválidos: /);
    assert.ok(e.message.includes("repetido-kappa"), e.message);
    return true;
  });
});

for (const [rotulo, mutar] of [
  ["prompt ausente", (c) => { delete c.prompt; }],
  ["prompt vacio", (c) => { c.prompt = ""; }],
  ["prompt no string", (c) => { c.prompt = 42; }],
]) {
  test(`cargarCasos fila: ${rotulo} -> lanza y nombra el id`, () => {
    const { cargarCasos } = load();
    const c = casoValido({ id: "sin-prompt-omega" });
    mutar(c);
    const f = tmpFile("prompt.json", JSON.stringify([c]));
    assert.throws(() => cargarCasos(f), (e) => {
      assert.match(e.message, /^casos inválidos: /);
      assert.ok(e.message.includes("sin-prompt-omega"), e.message);
      return true;
    });
  });
}

for (const [rotulo, esperadas] of [
  ["esperadas vacio", []],
  ["esperadas con 4 elementos", ["1", "2", "3", "4"]],
  ["esperadas con un numero en vez de string", [1342]],
  ["esperadas con un id repetido", ["1", "1"]],
]) {
  test(`cargarCasos fila: ${rotulo} -> lanza`, () => {
    const { cargarCasos } = load();
    const f = tmpFile("esperadas.json", JSON.stringify([casoValido({ id: "esp-sigma", esperadas })]));
    assert.throws(() => cargarCasos(f), /^Error: casos inválidos: /);
  });
}

test("cargarCasos fila: aceptables ausente es valido y se toma como []", () => {
  const { cargarCasos } = load();
  const f = tmpFile("sin-aceptables.json", JSON.stringify([casoValido({ id: "sin-acept" })]));
  const r = cargarCasos(f);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].aceptables, []);
});

test("cargarCasos fila: campo extra desconocido es valido", () => {
  const { cargarCasos } = load();
  const f = tmpFile("extra.json", JSON.stringify([casoValido({ id: "con-extra", campo_raro_xyz: "algo" })]));
  const r = cargarCasos(f);
  assert.equal(r.length, 1);
  assert.equal(r[0].id, "con-extra");
});

test("cargarCasos: 1 y 3 esperadas son validas (limites del rango 1..3)", () => {
  const { cargarCasos } = load();
  const f = tmpFile("limites.json", JSON.stringify([
    casoValido({ id: "lim-uno", esperadas: ["5"] }),
    casoValido({ id: "lim-tres", prompt: "tres", esperadas: ["5", "6", "7"] }),
  ]));
  assert.equal(cargarCasos(f).length, 2);
});

// ------------------------------------------------- casos.json del repo vs ~/recall-eval
test("casos.json del repo = ~/recall-eval/casos.json salvo fuente; ningun fuente con Users-TradeStars",
  { skip: SKIP_HOME_CASOS }, () => {
    exigir(CASOS_REPO, "tests/recall-eval/casos.json");
    const raw = fs.readFileSync(CASOS_REPO, "utf8").replace(/\r/g, "");
    const repo = JSON.parse(raw);
    const home = JSON.parse(fs.readFileSync(HOME_CASOS, "utf8"));
    assert.equal(repo.length, home.length);
    const esperado = home.map((c) =>
      Object.assign({}, c, { fuente: String(c.fuente).split("--Users-TradeStars").join("--Users-<usuario>") }));
    assert.deepEqual(repo, esperado);
    for (const c of repo) assert.ok(!c.fuente.includes("Users-TradeStars"), c.id);
    assert.equal(raw, JSON.stringify(esperado, null, 1) + "\n", "formato: 1 espacio de indentacion y \\n final");
  });

// --------------------------------------------------------------- snapshotPath
test("snapshotPath() devuelve RECALL_EVAL_SNAPSHOT cuando esta definida", () => {
  const { snapshotPath } = load();
  const previo = process.env.RECALL_EVAL_SNAPSHOT;
  try {
    process.env.RECALL_EVAL_SNAPSHOT = path.join(TMP, "otro-snapshot-lambda.db");
    assert.equal(snapshotPath(), path.join(TMP, "otro-snapshot-lambda.db"));
  } finally {
    if (previo === undefined) delete process.env.RECALL_EVAL_SNAPSHOT;
    else process.env.RECALL_EVAL_SNAPSHOT = previo;
  }
});

test("snapshotPath() sin variable devuelve SNAPSHOT_DEFAULT (~/recall-eval/engram-snapshot-2026-11-25.db)", () => {
  const { snapshotPath, SNAPSHOT_DEFAULT } = load();
  const previo = process.env.RECALL_EVAL_SNAPSHOT;
  try {
    delete process.env.RECALL_EVAL_SNAPSHOT;
    assert.equal(SNAPSHOT_DEFAULT, path.join(os.homedir(), "recall-eval", "engram-snapshot-2026-11-25.db"));
    assert.equal(snapshotPath(), SNAPSHOT_DEFAULT);
  } finally {
    if (previo !== undefined) process.env.RECALL_EVAL_SNAPSHOT = previo;
  }
});

// ----------------------------------------------------- hook falso: camino nuevo vs legacy
const NUEVAS = ["termIndex", "voterTerms", "scoreTerms", "fuse"];

function fuenteHookFalso(omitir) {
  return `"use strict";
const calls = [];
const rec = (fn, f) => (...args) => { calls.push({ fn, args }); return f(...args); };
const filas = () => [
  { id: "10", type: "t", title: "Titulo diez", body: ["b"], date: "2026-01-02", project: "p" },
  { id: "11", type: "t", title: "Titulo once", body: ["b"], date: "2026-01-01", project: "p" },
];
exports.calls = calls;
const todas = {
  tokenize: (p) => String(p).split(/\\s+/).filter(Boolean).map((t) => ({ term: t.toLowerCase() })),
  buildQueries: () => ['"alpha" "beta"'],
  localSearch: () => [filas()],
  docFreq: () => ({}),
  termIndex: () => ({ df: {}, rows: {} }),
  voterTerms: (tokens) => tokens.map((t) => t.term),
  scoreTerms: () => [],
  fuse: (queries, results) => results[0].map((r, i) => Object.assign({}, r, { n: 1, best: i })),
};
const omitir = ${JSON.stringify(omitir)};
for (const [k, f] of Object.entries(todas)) if (!omitir.includes(k)) exports[k] = rec(k, f);
`;
}

function hookFalso(omitir) {
  const p = tmpFile("hook-falso.js", fuenteHookFalso(omitir));
  return require(p);
}

const SNAP_FALSO = path.join(TMP, "no-se-abre.db");

test("usaRankingNuevo: true con las 4 funciones; false si falta cualquiera de ellas", () => {
  const { usaRankingNuevo } = load();
  const f = () => {};
  const completo = { termIndex: f, voterTerms: f, scoreTerms: f, fuse: f, tokenize: f };
  assert.equal(usaRankingNuevo(completo), true);
  for (const falta of NUEVAS) {
    const parcial = Object.assign({}, completo);
    delete parcial[falta];
    assert.equal(usaRankingNuevo(parcial), false, `sin ${falta}`);
  }
  assert.equal(usaRankingNuevo({ tokenize: f, docFreq: f }), false);
});

test("recall con hook que exporta las 4 funciones nuevas: camino nuevo, las llama con la ruta del snapshot", () => {
  const { recall, usaRankingNuevo } = load();
  const hook = hookFalso([]);
  assert.equal(usaRankingNuevo(hook), true);
  const r = recall(hook, "alpha beta gamma", SNAP_FALSO);
  const usadas = hook.calls.map((c) => c.fn);
  for (const fn of NUEVAS.concat(["buildQueries", "localSearch"])) {
    assert.ok(usadas.includes(fn), `debe llamar a ${fn}; llamo a: ${usadas.join(",")}`);
  }
  assert.ok(!usadas.includes("docFreq"), "el camino nuevo no usa docFreq");
  const de = (fn) => hook.calls.find((c) => c.fn === fn);
  assert.equal(de("termIndex").args[1], SNAP_FALSO);
  assert.equal(de("localSearch").args[1], SNAP_FALSO);
  assert.equal(de("scoreTerms").args[2], SNAP_FALSO);
  assert.deepEqual(r.queries, ['"alpha" "beta"']);
  assert.deepEqual(r.top.map((x) => x.id), ["10", "11"]);
});

for (const falta of NUEVAS) {
  test(`recall con hook sin ${falta}: camino legacy con docFreq y la ruta del snapshot`, () => {
    const { recall, usaRankingNuevo } = load();
    const hook = hookFalso([falta]);
    assert.equal(usaRankingNuevo(hook), false);
    const r = recall(hook, "alpha beta gamma", SNAP_FALSO);
    const usadas = hook.calls.map((c) => c.fn);
    assert.ok(usadas.includes("docFreq"), `legacy debe llamar docFreq; llamo a: ${usadas.join(",")}`);
    assert.equal(hook.calls.find((c) => c.fn === "docFreq").args[1], SNAP_FALSO);
    for (const fn of NUEVAS) assert.ok(!usadas.includes(fn), `legacy no debe llamar ${fn}`);
    assert.equal(hook.calls.find((c) => c.fn === "localSearch").args[1], SNAP_FALSO);
    assert.deepEqual(r.top.map((x) => x.id), ["10", "11"]);
    assert.deepEqual(r.top.map((x) => [x.n, x.best]), [[1, 0], [1, 1]]);
  });
}

// ------------------------------------------------------ casos vacios que se olvidan
test("recall: <task-notification> y prompt de una palabra dan top [] sin abrir la base (hook falso)", () => {
  const { recall } = load();
  for (const prompt of ["<task-notification>x</task-notification>", "  <task-notification>\nalpha beta gamma", "dale"]) {
    for (const omitir of [[], ["fuse"]]) {
      const hook = hookFalso(omitir);
      const r = recall(hook, prompt, SNAP_FALSO);
      assert.deepEqual(r.top, [], JSON.stringify(prompt));
      assert.deepEqual(r.queries, [], JSON.stringify(prompt));
      const base = hook.calls.map((c) => c.fn).filter((fn) => fn !== "tokenize");
      assert.deepEqual(base, [], `no debe tocar la base: ${JSON.stringify(prompt)}`);
    }
  }
});

test("recall: <task-notification> y 'dale' dan top [] con el hook 668d688 y un snapshot inexistente", () => {
  const { recall } = load();
  const hook = require(hookBase());
  const inexistente = path.join(TMP, "inexistente-nunca.db");
  assert.deepEqual(recall(hook, "<task-notification>x</task-notification>", inexistente).top, []);
  assert.deepEqual(recall(hook, "dale", inexistente).top, []);
  assert.ok(!fs.existsSync(inexistente), "no debe crear ni abrir la base");
});

// ----------------------------------------------------- linea base del hook 668d688
test("evaluar(hook 668d688 de git show) -> aciertos 7, alguna 10, encontradas 11, casos 27, esperadas 35",
  { skip: SKIP_SNAP }, async () => {
    const { r } = await medirBase();
    assert.equal(r.resumen.casos, 27);
    assert.equal(r.resumen.esperadas, 35);
    assert.equal(r.resumen.aciertos, 7);
    assert.equal(r.resumen.alguna, 10);
    assert.equal(r.resumen.encontradas, 11);
    assert.equal(typeof r.resumen.msMedio, "number");
    assert.equal(r.porCaso.length, 27);
  });

test("aJson de la corrida 668d688 = tests/recall-eval/base-668d688.json (sin msMedio)",
  { skip: SKIP_SNAP }, async () => {
    exigir(BASE_JSON, "tests/recall-eval/base-668d688.json");
    const { ev, r } = await medirBase();
    const actual = ev.aJson(r);
    assert.ok(!("msMedio" in actual.resumen), "aJson no incluye msMedio");
    const base = JSON.parse(fs.readFileSync(BASE_JSON, "utf8"));
    assert.deepEqual(actual, base);
    assert.deepEqual(base.resumen, { casos: 27, esperadas: 35, aciertos: 7, alguna: 10, encontradas: 11 });
  });

test("formatear coincide linea por linea con ~/recall-eval/base-2026-11-25.txt salvo hook: y tiempo_medio_ms",
  { skip: SKIP_BASE_TXT }, async () => {
    const { ev, casos, hookPath, r } = await medirBase();
    const obtenido = normalizaLineas(ev.formatear(r, hookPath, casos));
    const esperado = normalizaLineas(fs.readFileSync(HOME_BASE_TXT, "utf8"));
    assert.ok(esperado.length > 100, "la referencia debe tener contenido");
    const n = Math.max(obtenido.length, esperado.length);
    for (let i = 0; i < n; i++) {
      assert.equal(obtenido[i], esperado[i], `linea ${i + 1}`);
    }
    const crudo = ev.formatear(r, hookPath, casos);
    assert.ok(/^hook: /m.test(crudo) && /^tiempo_medio_ms/m.test(crudo));
  });

// -------------------------------------------------------------------- CLI
const SNAP_VACIO = tmpFile("snapshot-vacio.db", "");

function cli(args, env) {
  exigir(EVALUAR, "tests/recall-eval/evaluar.js");
  return spawnSync(process.execPath, [EVALUAR, ...args], {
    encoding: "utf8",
    timeout: 180000,
    env: Object.assign({}, process.env, { RECALL_EVAL_SNAPSHOT: SNAP_VACIO }, env || {}),
  });
}

function hookValidoFalso(omitir) {
  return tmpFile("hook-cli.js", fuenteHookFalso(omitir || []));
}

function unCaso() {
  return tmpFile("un-caso.json", JSON.stringify([{
    id: "fx-uno-pi",
    prompt: "sync contenedor archivo transporte",
    fuente: "fixture",
    esperadas: ["1342"],
  }]));
}

function rutaIgual(a, b) {
  const n = (s) => path.resolve(s).replace(/\\/g, "/").toLowerCase();
  return n(a) === n(b);
}

function lineaHook(stdout) {
  const m = stdout.match(/^hook: (.*)$/m);
  assert.ok(m, `no hay linea hook: en\n${stdout}`);
  return m[1].replace(/\r/, "");
}

function afirmaSale2(r, mensaje) {
  assert.equal(r.status, 2, `status ${r.status}; stderr: ${r.stderr}; stdout: ${r.stdout.slice(0, 300)}`);
  assert.ok(r.stderr.includes(mensaje), `stderr debe incluir "${mensaje}": ${r.stderr}`);
}

test("CLI fila: sin snapshot -> sale 2 y 'missing snapshot: <ruta>' (corre siempre)", () => {
  const ruta = path.join(TMP, "no-existe.db");
  const r = cli([], { RECALL_EVAL_SNAPSHOT: ruta });
  afirmaSale2(r, "missing snapshot: ");
  assert.ok(r.stderr.includes(ruta), r.stderr);
  assert.ok(!fs.existsSync(ruta));
});

test("CLI fila: --casos sin valor -> sale 2, '--casos necesita un archivo'", () => {
  afirmaSale2(cli(["--casos"]), "--casos necesita un archivo");
});

test("CLI fila: --foo -> sale 2, 'opción desconocida: --foo'", () => {
  afirmaSale2(cli(["--foo"]), "opción desconocida: --foo");
});

test("CLI fila: <hook1> <hook2> -> sale 2, 'sobra un argumento: <hook2>'", () => {
  const h1 = hookValidoFalso();
  const h2 = hookValidoFalso();
  afirmaSale2(cli([h1, h2]), `sobra un argumento: ${h2}`);
});

test("CLI fila: <hook> que no existe -> sale 2, 'no existe el hook: <ruta>'", () => {
  const ruta = path.join(TMP, "hook-que-no-existe.js");
  afirmaSale2(cli([ruta]), `no existe el hook: ${ruta}`);
});

for (const falta of ["tokenize", "buildQueries", "localSearch"]) {
  test(`CLI fila: hook sin ${falta} -> sale 2, 'hook does not export ${falta}: <ruta>'`, () => {
    const h = hookValidoFalso([falta]);
    afirmaSale2(cli([h]), `hook does not export ${falta}: ${h}`);
  });
}

test("CLI fila: hook legacy sin docFreq -> sale 2, 'hook does not export docFreq: <ruta>'", () => {
  const h = hookValidoFalso(["docFreq", ...NUEVAS]);
  afirmaSale2(cli([h]), `hook does not export docFreq: ${h}`);
});

test("CLI fila: --casos con un archivo invalido -> sale 2 con el mensaje de cargarCasos", () => {
  const malo = tmpFile("casos-malos.json", "{}");
  const r = cli(["--casos", malo]);
  afirmaSale2(r, "casos inválidos: no es una lista");
});

test("CLI fila: (ninguno) -> hook por defecto, casos.json por defecto, texto", { skip: SKIP_SNAP }, () => {
  const r = cli([], { RECALL_EVAL_SNAPSHOT: SNAP });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(rutaIgual(lineaHook(r.stdout), path.join(ROOT, "hooks", "auto-recall.js")), r.stdout.slice(0, 200));
  assert.match(r.stdout, /^casos: 27 {2}esperadas: 35/m);
  assert.match(r.stdout, /=+ RESUMEN =+/);
  assert.match(r.stdout, /^ {2}queries: /m);
});

test("CLI fila: <hook> -> mide ese hook", { skip: SKIP_SNAP }, () => {
  const h = hookBase();
  const r = cli([h], { RECALL_EVAL_SNAPSHOT: SNAP });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(rutaIgual(lineaHook(r.stdout), h), r.stdout.slice(0, 200));
  assert.match(r.stdout, /^aciertos@5: 7\/27/m);
});

test("CLI fila: <hook> --casos x.json -> ese hook y esos casos", { skip: SKIP_SNAP }, () => {
  const h = hookBase();
  const r = cli([h, "--casos", unCaso()], { RECALL_EVAL_SNAPSHOT: SNAP });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(rutaIgual(lineaHook(r.stdout), h));
  assert.match(r.stdout, /^casos: 1 {2}esperadas: 1/m);
  assert.match(r.stdout, /\[fx-uno-pi\]/);
});

test("CLI fila: --casos x.json (sin hook) -> hook por defecto, el valor de --casos nunca es hook",
  { skip: SKIP_SNAP }, () => {
    const x = unCaso();
    const r = cli(["--casos", x], { RECALL_EVAL_SNAPSHOT: SNAP });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(rutaIgual(lineaHook(r.stdout), path.join(ROOT, "hooks", "auto-recall.js")), r.stdout.slice(0, 200));
    assert.ok(!r.stdout.includes(`hook: ${x}`));
    assert.match(r.stdout, /^casos: 1 {2}esperadas: 1/m);
  });

test("CLI fila: --json --quiet -> solo el JSON", { skip: SKIP_SNAP }, () => {
  const r = cli([hookBase(), "--casos", unCaso(), "--json", "--quiet"], { RECALL_EVAL_SNAPSHOT: SNAP });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.resumen.casos, 1);
  assert.equal(j.resumen.esperadas, 1);
  assert.deepEqual(Object.keys(j.casos), ["fx-uno-pi"]);
  assert.deepEqual(Object.keys(j.casos["fx-uno-pi"]), ["1342"]);
  assert.ok(!("msMedio" in j.resumen));
});

test("CLI: --json sin --quiet imprime JSON.stringify(aJson, null, 1) y nada mas", { skip: SKIP_SNAP }, () => {
  const r = cli([hookBase(), "--casos", unCaso(), "--json"], { RECALL_EVAL_SNAPSHOT: SNAP });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(r.stdout.trim(), JSON.stringify(j, null, 1));
});

test("CLI fila: --quiet -> solo el bloque RESUMEN", { skip: SKIP_SNAP }, () => {
  const r = cli([hookBase(), "--casos", unCaso(), "--quiet"], { RECALL_EVAL_SNAPSHOT: SNAP });
  assert.equal(r.status, 0, r.stderr);
  const lineas = r.stdout.replace(/\r/g, "").split("\n").filter((l) => l.trim() !== "");
  assert.match(lineas[0], /^=+ RESUMEN =+$/);
  assert.ok(!/^\[fx-uno-pi\]/m.test(r.stdout), "no debe listar casos");
  assert.ok(!/^ {2}queries:/m.test(r.stdout), "no debe listar queries");
  assert.match(r.stdout, /^casos: 1 {2}esperadas: 1/m);
  assert.match(r.stdout, /^tiempo_medio_ms: /m);
});

// ------------------------------------------------------------ rutas portables
test("los 4 archivos nuevos de F1 no llevan rutas con usuario (literales de rutas-portables)", () => {
  const archivos = ["evaluar.js", "casos.json", "base-668d688.json", "README.md"];
  const hallazgos = [];
  for (const nombre of archivos) {
    const f = path.join(EVAL_DIR, nombre);
    exigir(f, `tests/recall-eval/${nombre}`);
    fs.readFileSync(f, "utf8").split(/\r?\n/).forEach((linea, i) => {
      for (const re of [USER_PATH, PROJECT_SLUG]) {
        for (const m of linea.matchAll(re)) {
          if (!PLACEHOLDERS.has(m[1].toLowerCase())) hallazgos.push(`${nombre}:${i + 1} ${m[0]}`);
        }
      }
    });
  }
  assert.deepEqual(hallazgos, []);
});

// ------------------------------------------- mutantes vivos de tests/recall-eval/evaluar.js
// Un test por mutante: cada uno tiene que caer si la linea indicada cambia. Ninguno usa el
// snapshot real ni `git show`; todo pasa por los hooks falsos y os.tmpdir().

test("mutante 107: recall (camino nuevo) con localSearch null lanza 'localSearch returned null'", () => {
  const { recall } = load();
  const hook = Object.assign({}, hookFalso([]), { localSearch: () => null });
  // Con el mutante el fuse falso tambien lanza (TypeError con results[0]): por eso se exige
  // el mensaje y no solo que lance.
  assert.throws(() => recall(hook, "alpha beta gamma", SNAP_FALSO), /localSearch returned null/);
});

// El hook falso del camino nuevo tarda 1 ms por prompt: sin eso el tiempo medido podria dar 0
// y `ms +=` con `ms -=` serian indistinguibles.
function hookFalsoQueEspera(ms) {
  const espera = `
const _tokenizeFalso = exports.tokenize;
exports.tokenize = (p) => {
  const fin = process.hrtime.bigint() + BigInt(${ms}) * 1000000n;
  while (process.hrtime.bigint() < fin) {}
  return _tokenizeFalso(p);
};
`;
  return tmpFile("hook-espera.js", fuenteHookFalso([]) + espera);
}

test("mutante 151: evaluar acumula el tiempo (msMedio mayor que 0)", () => {
  const { evaluar } = load();
  const r = evaluar({
    hookPath: hookFalsoQueEspera(1),
    casos: [casoValido({ id: "ms-uno" })],
    snapshot: SNAP_FALSO,
  });
  assert.equal(r.resumen.casos, 1);
  assert.ok(r.resumen.msMedio > 0, `msMedio debe ser mayor que 0: ${r.resumen.msMedio}`);
});

function resultadoSimple(id, queries, top) {
  return {
    resumen: { casos: 1, esperadas: 1, aciertos: 0, alguna: 0, encontradas: 0, msMedio: 0 },
    porCaso: [{ id, queries, esperadas: { "11": 0 }, top }],
  };
}

test("mutante 202: el prompt con salto de linea y dos espacios seguidos sale en una linea con un solo espacio", () => {
  const { formatear } = load();
  const prompt = "uno\ndos  tres";
  const texto = formatear(resultadoSimple("ws-uno", [], []), "h.js", [casoValido({ id: "ws-uno", prompt })]);
  const lineas = texto.replace(/\r/g, "").split("\n");
  const linea = lineas.find((l) => l.startsWith("[ws-uno]"));
  assert.ok(linea, texto);
  assert.match(linea, /^\[ws-uno\] FALLA {2}uno dos tres$/);
});

test("mutante 233: un caso con queries vacias imprime 'queries: (none)'", () => {
  const { formatear } = load();
  const texto = formatear(resultadoSimple("q-uno", [], []), "h.js", [casoValido({ id: "q-uno" })]);
  assert.match(texto, /^ {2}queries: \(none\)$/m);
});

test("mutante 239: un caso con top vacio imprime la linea '   (vacio)'", () => {
  const { formatear } = load();
  const texto = formatear(resultadoSimple("v-uno", ['"alpha"'], []), "h.js", [casoValido({ id: "v-uno" })]);
  assert.match(texto, /^ {3}\(vacio\)$/m);
});

test("mutante 258: --casos --json -> sale 2 con '--casos necesita un archivo'", () => {
  const r = cli(["--casos", "--json"]);
  afirmaSale2(r, "--casos necesita un archivo");
  assert.ok(!r.stderr.includes("casos inválidos"), `no debe llegar a cargar "--json" como archivo: ${r.stderr}`);
});

test("mutante 308: --json termina con un salto de linea", () => {
  const r = cli([hookValidoFalso(), "--casos", unCaso(), "--json"]);
  assert.equal(r.status, 0, `stderr: ${r.stderr}`);
  assert.ok(r.stdout.endsWith("\n"), `stdout debe terminar en \\n: ${JSON.stringify(r.stdout.slice(-30))}`);
});

test("los literales copiados detectan un usuario real (el guardian no es ciego)", () => {
  const muestras = ["C:/" + "Users/Alguien2/x", "projects/c--" + "Users-Pepe-Docs/a.jsonl"];
  const vistos = [];
  for (const s of muestras) {
    for (const re of [USER_PATH, PROJECT_SLUG]) {
      for (const m of s.matchAll(re)) if (!PLACEHOLDERS.has(m[1].toLowerCase())) vistos.push(m[0]);
    }
  }
  assert.equal(vistos.length, 2);
  assert.equal([..."projects/c--Users-<usuario>-Docs".matchAll(PROJECT_SLUG)].length, 0);
});
