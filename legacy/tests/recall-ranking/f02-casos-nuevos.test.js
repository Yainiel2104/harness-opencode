"use strict";
// Aceptacion F2 (plan-recall-ranking): 15 casos nuevos (held-out) bien etiquetados + la medida del hook 668d688 sobre ellos.
// El mismo validador (chequeos por nombre) corre sobre el archivo real (debe pasar) y sobre 13 mutaciones (cada una debe fallar).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");

const ROOT = path.resolve(__dirname, "..", "..");
const EVAL_DIR = path.join(ROOT, "tests", "recall-eval");
const EVALUAR = path.join(EVAL_DIR, "evaluar.js");
const CASOS_VIEJOS = path.join(EVAL_DIR, "casos.json");
const CASOS_NUEVOS = path.join(EVAL_DIR, "casos-nuevos.json");
const BASE_NUEVOS = path.join(EVAL_DIR, "base-668d688-nuevos.json");
const README = path.join(EVAL_DIR, "README.md");
const HOOK_TEST = path.join(ROOT, "hooks", "auto-recall.test.js");
const PROYECTOS_CLAUDE = path.join(os.homedir(), ".claude", "projects");
const SETTINGS_CLAUDE = path.join(os.homedir(), ".claude", "settings.json");
const USUARIO = path.basename(os.homedir());
const SNAP =
  process.env.RECALL_EVAL_SNAPSHOT ||
  path.join(os.homedir(), "recall-eval", "engram-snapshot-2026-11-25.db");

const SKIP_SNAP = fs.existsSync(SNAP) ? false : `falta el snapshot: ${SNAP}`;

// ---- literales de tests/rutas-portables.test.mjs:22-26 (no se importa: correria sus tests) ----
const PLACEHOLDERS = new Set(["me", "u", "x", "you", "user", "username", "usuario", "alguien", "public", "default"]);
const USER_PATH = /(?:\b[A-Za-z]:|(?<![\w./:])\/[A-Za-z])(?:\\{1,2}|\/)Users(?:\\{1,2}|\/)([A-Za-z0-9_][^\\/\s"'`<>*|:]*)/gi;
const PROJECT_SLUG = /\b[A-Za-z]--Users-([A-Za-z0-9_][A-Za-z0-9_.]*)/g;

const SECRETOS = /password|passwd|secret|token|api[_-]?key|sk-[a-z0-9]/i;
const FUENTE_RE = /^projects\/([^/]+)\/([0-9a-f-]{36})\.jsonl línea (\d+) \((\d{4}-\d{2}-\d{2})\)$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

// ---- ayudas ----
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f02-casos-nuevos-"));
let seq = 0;

function exigir(archivo, rel) {
  assert.ok(fs.existsSync(archivo), `falta ${rel} (${archivo})`);
}

function load() {
  if (!fs.existsSync(EVALUAR)) {
    throw new Error(`falta tests/recall-eval/evaluar.js (${EVALUAR})`);
  }
  return require(EVALUAR);
}

function leerJson(ruta) {
  return JSON.parse(fs.readFileSync(ruta, "utf8").replace(/^\uFEFF/, ""));
}

function normalizar(s) {
  return String(s).toLowerCase().replace(/\s+/g, " ").trim();
}

function momentoASnapshot(momento) {
  return String(momento).replace("T", " ").slice(0, 19);
}

function carpetaDe(fuente) {
  return String(fuente).split("/")[1] || "";
}

// las dos carpetas de un mismo proyecto (c--Users-<u>-Documents-Proyectos-X y e--Proyectos-X) cuentan como X
function proyectoDe(fuente) {
  const c = carpetaDe(fuente);
  const m = c.match(/proyectos-(.+)$/i);
  return (m ? m[1] : c).toLowerCase();
}

function carpetaReal(carpeta) {
  return carpeta.split("--Users-<usuario>").join(`--Users-${USUARIO}`);
}

// Regla de extraccion de texto de un prompt (seccion Contexto del plan).
const PREFIJOS_DESCARTE = [
  "<command-", "<local-command", "<task-notification>", "<browser_instruction>", "<ide_opened_file>",
  "This session is being continued", "Caveat:", "[Request interrupted",
];
function textoDePrompt(ev) {
  if (!ev || ev.type !== "user" || ev.isMeta === true) return null;
  const c = ev.message && ev.message.content;
  let texto;
  if (typeof c === "string") {
    texto = c;
  } else if (Array.isArray(c)) {
    if (c.some((b) => b && (b.type === "tool_result" || b.type === "image"))) return null;
    texto = c
      .filter((b) => b && b.type === "text" && typeof b.text === "string"
        && !b.text.startsWith("<browser_instruction>") && !b.text.startsWith("<ide_"))
      .map((b) => b.text)
      .join("\n");
  } else {
    return null;
  }
  const t = texto.trim();
  if (!t) return null;
  if (PREFIJOS_DESCARTE.some((p) => t.startsWith(p))) return null;
  if (/^<pasted_content\b[^>]*>[\s\S]*<\/pasted_content>$/.test(t) && t.split("<pasted_content").length === 2) return null;
  return texto;
}

// Ventana de limpieza de Claude Code: borra transcripciones por fecha de modificacion (cleanupPeriodDays, 30 por
// defecto). Archivo ausente, JSON roto o valor que no sea entero positivo -> 30.
function ventanaLimpieza(rutaSettings) {
  try {
    const v = JSON.parse(fs.readFileSync(rutaSettings, "utf8").replace(/^\uFEFF/, "")).cleanupPeriodDays;
    return Number.isInteger(v) && v > 0 ? v : 30;
  } catch {
    return 30;
  }
}
const VENTANA_LIMPIEZA = ventanaLimpieza(SETTINGS_CLAUDE);

// Lectura SIEMPRE en streaming: hay transcripciones de 578 MB.
async function leerLinea(ruta, n) {
  const stream = fs.createReadStream(ruta);
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let i = 0;
  let res = null;
  try {
    for await (const l of rl) {
      if (++i === n) { res = l; break; }
    }
  } finally {
    rl.close();
    stream.destroy();
  }
  return res;
}

async function primeraLineaDeTipo(ruta, tipo) {
  const stream = fs.createReadStream(ruta);
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let i = 0;
  let res = 0;
  try {
    for await (const l of rl) {
      i++;
      if (!l.includes(`"type":"${tipo}"`)) continue;
      try {
        if (JSON.parse(l).type === tipo) { res = i; break; }
      } catch { /* linea rota: se ignora */ }
    }
  } finally {
    rl.close();
    stream.destroy();
  }
  return res;
}

// El grupo snapshot lee snapEnUso; la mutacion 2 lo apunta a una copia con una esperada marcada borrada.
let snapEnUso = SNAP;
const dbsAbiertas = new Map();
function abrirDb(ruta = snapEnUso) {
  if (!dbsAbiertas.has(ruta)) {
    const { DatabaseSync } = require("node:sqlite");
    dbsAbiertas.set(ruta, new DatabaseSync(ruta, { readOnly: true }));
  }
  return dbsAbiertas.get(ruta);
}

let ctxMemo = null;
function ctx() {
  if (ctxMemo) return ctxMemo;
  exigir(CASOS_VIEJOS, "tests/recall-eval/casos.json");
  exigir(HOOK_TEST, "hooks/auto-recall.test.js");
  const viejos = leerJson(CASOS_VIEJOS);
  const fuenteHook = fs.readFileSync(HOOK_TEST, "utf8").replace(/\r/g, "");
  const promptsHook = [];
  for (const m of fuenteHook.matchAll(/\brun\(\s*("(?:[^"\\\n]|\\.)*")/g)) {
    try { promptsHook.push(JSON.parse(m[1])); } catch { /* literal no JSON: se ignora */ }
  }
  assert.ok(promptsHook.length >= 5, `se esperaban >= 5 run("...") en auto-recall.test.js, hay ${promptsHook.length}`);
  ctxMemo = {
    idsViejos: new Set(viejos.map((c) => c.id)),
    promptsViejos: new Set(viejos.map((c) => normalizar(c.prompt))),
    promptsHook: new Set(promptsHook.map(normalizar)),
    viejos,
  };
  return ctxMemo;
}

// ------------------------------------------------------------------ chequeos
// Cada grupo recibe (casos, ruta) y devuelve una lista de { tag, msg }. El mismo grupo corre sobre el archivo real y las mutaciones.
const GRUPOS = {
  estructura(casos, ruta) {
    const out = [];
    try {
      const cargados = load().cargarCasos(ruta);
      if (cargados.length !== 15) out.push({ tag: "cargar", msg: `cargarCasos dio ${cargados.length} casos, no 15` });
    } catch (e) {
      out.push({ tag: "cargar", msg: String(e.message) });
    }
    for (const c of casos) {
      if (typeof c.momento !== "string" || !ISO_RE.test(c.momento) || Number.isNaN(Date.parse(c.momento))) {
        out.push({ tag: "momento", msg: `${c.id}: momento invalido ${JSON.stringify(c.momento)}` });
      }
      if (!FUENTE_RE.test(String(c.fuente))) {
        out.push({ tag: "fuente-formato", msg: `${c.id}: fuente no matchea: ${c.fuente}` });
      }
      for (const e of c.esperadas || []) {
        if (!/^\d+$/.test(String(e))) out.push({ tag: "id-numerico", msg: `${c.id}: esperada no numerica ${JSON.stringify(e)}` });
        const p = c.por_que && c.por_que[e];
        if (typeof p !== "string" || !p.trim()) out.push({ tag: "por-que", msg: `${c.id}: falta por_que de ${e}` });
      }
    }
    return out;
  },

  disjuntos(casos) {
    const { idsViejos, promptsViejos, promptsHook } = ctx();
    const out = [];
    for (const c of casos) {
      if (idsViejos.has(c.id)) out.push({ tag: "ids-disjuntos", msg: `${c.id}: id ya esta en casos.json` });
      const n = normalizar(c.prompt);
      if (promptsViejos.has(n)) out.push({ tag: "prompts-disjuntos", msg: `${c.id}: prompt ya esta en casos.json` });
      if (promptsHook.has(n)) out.push({ tag: "prompts-disjuntos", msg: `${c.id}: prompt ya esta en auto-recall.test.js` });
    }
    return out;
  },

  cuotas(casos) {
    const out = [];
    const proyectos = new Set(casos.map((c) => proyectoDe(c.fuente)));
    if (proyectos.size < 4) out.push({ tag: "cuota-proyectos", msg: `${proyectos.size} proyectos (${[...proyectos].join(", ")}), se piden >= 4` });
    const dia = (c) => String(c.momento).slice(0, 10);
    const recientes = casos.filter((c) => dia(c) >= "2026-11-20").length;
    if (recientes > 5) out.push({ tag: "cuota-recientes", msg: `${recientes} casos con fecha >= 2026-11-20, maximo 5` });
    const viejos = casos.filter((c) => dia(c) < "2026-11-01").length;
    if (viejos < 3) out.push({ tag: "cuota-viejos", msg: `${viejos} casos con fecha < 2026-11-01, se piden >= 3` });
    const cortos = casos.filter((c) => String(c.prompt).length < 60).length;
    if (cortos < 3) out.push({ tag: "cuota-cortos", msg: `${cortos} prompts de < 60 caracteres, se piden >= 3` });
    return out;
  },

  async transcripcion(casos) {
    const out = [];
    for (const c of casos) {
      const m = String(c.fuente).match(FUENTE_RE);
      if (!m) continue; // lo caza "fuente-formato"
      const dir = path.join(PROYECTOS_CLAUDE, carpetaReal(m[1]));
      if (!fs.existsSync(dir)) continue; // carpeta entera ausente: se salta
      const archivo = path.join(dir, `${m[2]}.jsonl`);
      if (!fs.existsSync(archivo)) {
        // Claude Code borra transcripciones por antiguedad; la mtime de una transcripcion es >= el momento de sus
        // lineas (032f0749: mtime 10-26, borrada el 11-26), asi que un caso mas viejo que la ventana ya no se exige.
        if (!(Date.parse(c.momento) < Date.now() - Math.max(VENTANA_LIMPIEZA - 1, 1) * 86400000)) {
          out.push({ tag: "transcripcion-existe", msg: `${c.id}: la carpeta existe pero falta ${m[2]}.jsonl` });
        }
        continue;
      }
      const raw = await leerLinea(archivo, Number(m[3]));
      if (raw === null) {
        out.push({ tag: "linea-existe", msg: `${c.id}: la linea ${m[3]} no existe en ${m[2]}.jsonl` });
        continue;
      }
      let ev = null;
      try { ev = JSON.parse(raw); } catch { /* linea rota */ }
      const texto = textoDePrompt(ev);
      if (texto === null) {
        out.push({ tag: "linea-user", msg: `${c.id}: la linea ${m[3]} no es un prompt de usuario (type=${ev && ev.type})` });
        continue;
      }
      if (texto !== c.prompt && texto.trim() !== c.prompt) {
        out.push({ tag: "texto-igual", msg: `${c.id}: el texto de la linea no es igual al prompt` });
      }
      if (ev.timestamp !== c.momento) {
        out.push({ tag: "timestamp-igual", msg: `${c.id}: timestamp ${ev.timestamp} != momento ${c.momento}` });
      }
    }
    return out;
  },

  snapshot(casos) {
    const out = [];
    const db = abrirDb();
    const q = db.prepare("SELECT id, created_at, deleted_at FROM observations WHERE id = ?");
    for (const c of casos) {
      const limite = momentoASnapshot(c.momento);
      for (const e of c.esperadas || []) {
        const fila = /^\d+$/.test(String(e)) ? q.get(Number(e)) : undefined;
        if (!fila) { out.push({ tag: "esperada-existe", msg: `${c.id}: esperada ${e} no existe en el snapshot` }); continue; }
        if (fila.deleted_at !== null) out.push({ tag: "esperada-borrada", msg: `${c.id}: esperada ${e} esta borrada` });
        if (!(String(fila.created_at) < limite)) {
          out.push({ tag: "esperada-posterior", msg: `${c.id}: esperada ${e} creada ${fila.created_at}, no antes de ${limite}` });
        }
      }
    }
    return out;
  },
};

async function correr(ruta, grupos) {
  const casos = leerJson(ruta);
  const out = [];
  for (const g of grupos) {
    try {
      out.push(...(await GRUPOS[g](casos, ruta)));
    } catch (e) {
      out.push({ tag: `error-${g}`, msg: String(e && e.stack || e) });
    }
  }
  return out;
}

const fmt = (fallos) => fallos.map((f) => `[${f.tag}] ${f.msg}`).join("\n");

// ---------------------------------------------------------------- mutaciones
function mutar(fn) {
  exigir(CASOS_NUEVOS, "tests/recall-eval/casos-nuevos.json");
  const casos = JSON.parse(JSON.stringify(leerJson(CASOS_NUEVOS)));
  fn(casos);
  const ruta = path.join(TMP, `${++seq}-casos-nuevos.json`);
  fs.writeFileSync(ruta, JSON.stringify(casos, null, 1) + "\n");
  return ruta;
}

const baseline = {};
async function fallosReales(grupo) {
  if (!baseline[grupo]) {
    exigir(CASOS_NUEVOS, "tests/recall-eval/casos-nuevos.json");
    baseline[grupo] = correr(CASOS_NUEVOS, [grupo]);
  }
  return baseline[grupo];
}

// La mutacion se cierra con dos pruebas: el archivo real NO falla ese chequeo, la copia mutada SI.
async function rechaza(grupo, tag, mutacion) {
  const reales = await fallosReales(grupo);
  assert.ok(!reales.some((f) => f.tag === tag), `el archivo real ya falla [${tag}]:\n${fmt(reales)}`);
  const mutada = await correr(mutar(mutacion), [grupo]);
  assert.ok(
    mutada.some((f) => f.tag === tag),
    `la mutacion debia ser rechazada por [${tag}] y los fallos fueron:\n${fmt(mutada) || "(ninguno)"}`,
  );
}

// caso cuya transcripcion existe (la mas chica, para que las mutaciones de linea lean poco)
let eleccion;
function elegirCasoConTranscripcion() {
  if (eleccion !== undefined) return eleccion;
  exigir(CASOS_NUEVOS, "tests/recall-eval/casos-nuevos.json");
  let mejor = null;
  leerJson(CASOS_NUEVOS).forEach((c, idx) => {
    const m = String(c.fuente).match(FUENTE_RE);
    if (!m) return;
    const archivo = path.join(PROYECTOS_CLAUDE, carpetaReal(m[1]), `${m[2]}.jsonl`);
    if (!fs.existsSync(archivo)) return;
    const size = fs.statSync(archivo).size;
    if (!mejor || size < mejor.size) mejor = { idx, archivo, size, carpeta: m[1], uuid: m[2] };
  });
  eleccion = mejor;
  return mejor;
}
function exigirEleccion() {
  const e = elegirCasoConTranscripcion();
  assert.ok(e, "ninguna transcripcion de los casos esta disponible en este equipo (la mutacion no se puede ejercitar)");
  return e;
}
const SKIP_TRANSCRIPCION = (() => {
  try {
    if (!fs.existsSync(CASOS_NUEVOS)) return false; // que falle por casos-nuevos.json, no que se salte
    return elegirCasoConTranscripcion() ? false : "ninguna transcripcion de los casos existe en este equipo";
  } catch { return false; }
})();

// ============================================================ archivo real
test("casos-nuevos.json: cargarCasos da 15, momento ISO valido, fuente con formato, esperadas numericas con por_que", async () => {
  exigir(CASOS_NUEVOS, "tests/recall-eval/casos-nuevos.json");
  const fallos = await correr(CASOS_NUEVOS, ["estructura"]);
  assert.deepEqual(fallos, [], fmt(fallos));
  const casos = leerJson(CASOS_NUEVOS);
  assert.equal(casos.length, 15);
  assert.equal(new Set(casos.map((c) => c.id)).size, 15);
  assert.equal(
    fs.readFileSync(CASOS_NUEVOS, "utf8").replace(/\r/g, ""),
    JSON.stringify(casos, null, 1) + "\n",
    "formato: 1 espacio de indentacion y \\n final",
  );
});

test("casos-nuevos.json: ids y prompts normalizados disjuntos con casos.json y con los run(\"...\") de auto-recall.test.js", async () => {
  exigir(CASOS_NUEVOS, "tests/recall-eval/casos-nuevos.json");
  ctx();
  const fallos = await correr(CASOS_NUEVOS, ["disjuntos"]);
  assert.deepEqual(fallos, [], fmt(fallos));
});

test("casos-nuevos.json: cuotas binarias (>= 4 proyectos, <= 5 desde 2026-11-20, >= 3 antes de 2026-11-01, >= 3 prompts < 60)", async () => {
  exigir(CASOS_NUEVOS, "tests/recall-eval/casos-nuevos.json");
  const fallos = await correr(CASOS_NUEVOS, ["cuotas"]);
  assert.deepEqual(fallos, [], fmt(fallos));
});

test("casos-nuevos.json: cada fuente apunta a una linea user cuyo texto y timestamp son los del caso (streaming)",
  { skip: SKIP_TRANSCRIPCION }, async () => {
    exigir(CASOS_NUEVOS, "tests/recall-eval/casos-nuevos.json");
    const fallos = await correr(CASOS_NUEVOS, ["transcripcion"]);
    assert.deepEqual(fallos, [], fmt(fallos));
  });

test("casos-nuevos.json: cada esperada existe en el snapshot, no esta borrada y se creo antes de momento",
  { skip: SKIP_SNAP }, async () => {
    exigir(CASOS_NUEVOS, "tests/recall-eval/casos-nuevos.json");
    const fallos = await correr(CASOS_NUEVOS, ["snapshot"]);
    assert.deepEqual(fallos, [], fmt(fallos));
  });

test("base-668d688-nuevos.json: 15 casos y aciertos/alguna/encontradas recalculados desde casos = resumen", () => {
  exigir(BASE_NUEVOS, "tests/recall-eval/base-668d688-nuevos.json");
  exigir(CASOS_NUEVOS, "tests/recall-eval/casos-nuevos.json");
  const base = leerJson(BASE_NUEVOS);
  const nuevos = leerJson(CASOS_NUEVOS);
  assert.equal(Object.keys(base.casos).length, 15);
  assert.deepEqual(Object.keys(base.casos).sort(), nuevos.map((c) => c.id).sort());
  let esperadas = 0, aciertos = 0, alguna = 0, encontradas = 0;
  for (const c of nuevos) {
    const puestos = base.casos[c.id];
    assert.deepEqual(Object.keys(puestos).sort(), c.esperadas.map(String).sort(), `${c.id}: las claves deben ser sus esperadas`);
    const vals = c.esperadas.map((e) => puestos[e]);
    for (const v of vals) assert.ok(Number.isInteger(v) && v >= 0 && v <= 5, `${c.id}: puesto invalido ${v}`);
    const halladas = vals.filter((v) => v >= 1).length;
    esperadas += vals.length;
    encontradas += halladas;
    if (halladas === vals.length) aciertos++;
    if (halladas >= 1) alguna++;
  }
  assert.deepEqual(base.resumen, { casos: 15, esperadas, aciertos, alguna, encontradas });
});

test("casos-nuevos.json y README.md: sin rutas con usuario (literales de rutas-portables)", () => {
  exigir(CASOS_NUEVOS, "tests/recall-eval/casos-nuevos.json");
  exigir(README, "tests/recall-eval/README.md");
  const hallazgos = [];
  for (const f of [CASOS_NUEVOS, README]) {
    fs.readFileSync(f, "utf8").split(/\r?\n/).forEach((linea, i) => {
      for (const re of [USER_PATH, PROJECT_SLUG]) {
        for (const m of linea.matchAll(re)) {
          if (!PLACEHOLDERS.has(m[1].toLowerCase())) hallazgos.push(`${path.basename(f)}:${i + 1} ${m[0]}`);
        }
      }
    });
  }
  assert.deepEqual(hallazgos, []);
});

test("los literales copiados detectan un usuario real y la regex de secretos muerde (el guardian no es ciego)", () => {
  const vistos = [];
  for (const s of ["C:/" + "Users/Alguien2/x", "projects/c--" + "Users-Pepe-Docs/a.jsonl"]) {
    for (const re of [USER_PATH, PROJECT_SLUG]) {
      for (const m of s.matchAll(re)) if (!PLACEHOLDERS.has(m[1].toLowerCase())) vistos.push(m[0]);
    }
  }
  assert.equal(vistos.length, 2);
  assert.equal([..."projects/c--Users-<usuario>-Docs".matchAll(PROJECT_SLUG)].length, 0);
  assert.ok(SECRETOS.test("mi API_KEY es x") && SECRETOS.test("sk-abc") && SECRETOS.test("Password: 1"));
  assert.ok(!SECRETOS.test("hola que tal"));
});

test("casos-nuevos.json: ningun prompt dispara la regex de secretos (solo el campo prompt)", () => {
  exigir(CASOS_NUEVOS, "tests/recall-eval/casos-nuevos.json");
  const malos = leerJson(CASOS_NUEVOS).filter((c) => SECRETOS.test(String(c.prompt))).map((c) => c.id);
  assert.deepEqual(malos, []);
});

test("ventanaLimpieza: cleanupPeriodDays ausente, roto o no entero positivo -> 30; un entero positivo se respeta", () => {
  const filas = [
    ["archivo ausente", null, 30],
    ["json roto", "{no es json", 30],
    ["sin la clave", "{}", 30],
    ["cero", '{"cleanupPeriodDays":0}', 30],
    ["negativo", '{"cleanupPeriodDays":-1}', 30],
    ["string", '{"cleanupPeriodDays":"30"}', 30],
    ["entero positivo", '{"cleanupPeriodDays":7}', 7],
  ];
  for (const [nombre, contenido, esperado] of filas) {
    const ruta = path.join(TMP, `${++seq}-settings.json`);
    assert.ok(!fs.existsSync(ruta), "el tmp del test deberia estar limpio");
    if (contenido !== null) fs.writeFileSync(ruta, contenido);
    assert.equal(ventanaLimpieza(ruta), esperado, nombre);
  }
  assert.equal(ventanaLimpieza(SETTINGS_CLAUDE), VENTANA_LIMPIEZA, "el chequeo usa la ventana de ~/.claude/settings.json");
});

// ============================================================ mutaciones (13)
test("mutacion 1: una esperada con id 99999 -> [esperada-existe]", { skip: SKIP_SNAP }, async () => {
  await rechaza("snapshot", "esperada-existe", (casos) => {
    casos[0].esperadas[0] = "99999";
    casos[0].por_que["99999"] = "x";
  });
});

test("mutacion 2: una esperada borrada (deleted_at no nulo) -> [esperada-borrada]", { skip: SKIP_SNAP }, async () => {
  // El snapshot de 2026-11-25 no tiene ninguna fila borrada (8915 vivas), asi que la esperada borrada se fabrica:
  // se copia el snapshot y en la copia se marca borrada la primera esperada real del caso 0.
  exigir(CASOS_NUEVOS, "tests/recall-eval/casos-nuevos.json");
  const reales = await fallosReales("snapshot");
  assert.ok(!reales.some((f) => f.tag === "esperada-borrada"), `el archivo real ya falla [esperada-borrada]:\n${fmt(reales)}`);
  const id = Number(leerJson(CASOS_NUEVOS)[0].esperadas[0]);
  const copia = path.join(TMP, `${++seq}-snapshot-con-borrada.db`);
  fs.copyFileSync(SNAP, copia);
  const { DatabaseSync } = require("node:sqlite");
  const rw = new DatabaseSync(copia);
  const cambio = rw.prepare("UPDATE observations SET deleted_at = '2026-01-01 00:00:00' WHERE id = ?").run(id);
  rw.close();
  assert.equal(cambio.changes, 1, `la copia del snapshot no tiene la esperada ${id}`);
  snapEnUso = copia;
  try {
    const mutada = await correr(CASOS_NUEVOS, ["snapshot"]);
    assert.ok(
      mutada.some((f) => f.tag === "esperada-borrada"),
      `la esperada borrada debia ser rechazada por [esperada-borrada] y los fallos fueron:\n${fmt(mutada) || "(ninguno)"}`,
    );
  } finally {
    snapEnUso = SNAP;
    abrirDb(copia).close();
    dbsAbiertas.delete(copia);
  }
});

test("mutacion 3: una esperada creada despues de momento -> [esperada-posterior]", { skip: SKIP_SNAP }, async () => {
  exigir(CASOS_NUEVOS, "tests/recall-eval/casos-nuevos.json");
  const limite = momentoASnapshot(leerJson(CASOS_NUEVOS)[0].momento);
  const fila = abrirDb().prepare(
    "SELECT id FROM observations WHERE deleted_at IS NULL AND created_at > ? ORDER BY id LIMIT 1").get(limite);
  assert.ok(fila, `el snapshot no tiene una observacion viva posterior a ${limite}`);
  await rechaza("snapshot", "esperada-posterior", (casos) => {
    casos[0].esperadas[0] = String(fila.id);
    casos[0].por_que[String(fila.id)] = "x";
  });
});

test("mutacion 4: una esperada \"abc\" -> [id-numerico]", async () => {
  await rechaza("estructura", "id-numerico", (casos) => {
    casos[0].esperadas[0] = "abc";
    casos[0].por_que.abc = "x";
  });
});

test("mutacion 5: momento = \"ayer\" -> [momento]", async () => {
  await rechaza("estructura", "momento", (casos) => { casos[0].momento = "ayer"; });
});

test("mutacion 6: momento corrido 1 s -> [timestamp-igual]", { skip: SKIP_TRANSCRIPCION }, async () => {
  const { idx } = exigirEleccion();
  await rechaza("transcripcion", "timestamp-igual", (casos) => {
    casos[idx].momento = new Date(Date.parse(casos[idx].momento) + 1000).toISOString();
  });
});

test("mutacion 7: fuente con una linea mayor que el largo del archivo -> [linea-existe]", { skip: SKIP_TRANSCRIPCION }, async () => {
  const { idx } = exigirEleccion();
  await rechaza("transcripcion", "linea-existe", (casos) => {
    casos[idx].fuente = casos[idx].fuente.replace(/línea \d+/, "línea 99999999");
  });
});

test("mutacion 8: fuente apuntando a una linea assistant -> [linea-user]", { skip: SKIP_TRANSCRIPCION }, async () => {
  const { idx, archivo } = exigirEleccion();
  const n = await primeraLineaDeTipo(archivo, "assistant");
  assert.ok(n > 0, "la transcripcion elegida no tiene ninguna linea assistant");
  await rechaza("transcripcion", "linea-user", (casos) => {
    casos[idx].fuente = casos[idx].fuente.replace(/línea \d+/, `línea ${n}`);
  });
});

test("mutacion 9: uuid inventado con momento reciente -> [transcripcion-existe]; carpeta ausente o momento viejo -> se salta",
  { skip: SKIP_TRANSCRIPCION }, async () => {
    const { idx, uuid } = exigirEleccion();
    const id = leerJson(CASOS_NUEVOS)[idx].id;
    const sinArchivo = (casos, momento) => {
      casos[idx].fuente = casos[idx].fuente.replace(uuid, "00000000-0000-4000-8000-000000000000");
      casos[idx].momento = momento;
    };
    // archivo ausente con la carpeta presente y un caso reciente: sigue siendo un fallo
    await rechaza("transcripcion", "transcripcion-existe", (casos) => {
      sinArchivo(casos, new Date(Date.now() - 86400000).toISOString());
    });
    // mitad complementaria: carpeta entera ausente -> el chequeo de linea se salta (ningun fallo de transcripcion)
    const sinCarpeta = await correr(mutar((casos) => {
      casos[idx].fuente = casos[idx].fuente.replace(/^projects\/[^/]+\//, "projects/e--Proyectos-CarpetaQueNoExiste-zzz/");
    }), ["transcripcion"]);
    assert.ok(!sinCarpeta.some((f) => f.msg.startsWith(`${id}:`)), fmt(sinCarpeta));
    // archivo ausente y caso mas viejo que la ventana de limpieza de Claude Code -> se salta sin hallazgo
    const viejo = await correr(mutar((casos) => {
      sinArchivo(casos, new Date(Date.now() - 400 * 86400000).toISOString());
    }), ["transcripcion"]);
    assert.ok(!viejo.some((f) => f.msg.startsWith(`${id}:`)), fmt(viejo));
  });

test("mutacion 10: prompt con un espacio doble agregado -> [texto-igual]", { skip: SKIP_TRANSCRIPCION }, async () => {
  const { idx } = exigirEleccion();
  await rechaza("transcripcion", "texto-igual", (casos) => {
    const p = casos[idx].prompt;
    casos[idx].prompt = p.includes(" ") ? p.replace(" ", "  ") : `x  ${p}`;
  });
});

test("mutacion 11: un id repetido de casos.json -> [ids-disjuntos]", async () => {
  const { viejos } = ctx();
  await rechaza("disjuntos", "ids-disjuntos", (casos) => { casos[0].id = viejos[0].id; });
});

test("mutacion 12: un prompt de casos.json con mayusculas cambiadas -> [prompts-disjuntos]", async () => {
  const { viejos } = ctx();
  const original = viejos[0].prompt;
  const cambiado = original.toUpperCase() !== original ? original.toUpperCase() : original.toLowerCase();
  assert.notEqual(cambiado, original, "el prompt viejo no tiene letras para cambiar de caso");
  await rechaza("disjuntos", "prompts-disjuntos", (casos) => { casos[0].prompt = cambiado; });
});

test("mutacion 13: los casos de los proyectos sobrantes movidos a una sola carpeta (quedan 3 proyectos) -> [cuota-proyectos]", async () => {
  await rechaza("cuotas", "cuota-proyectos", (casos) => {
    const orden = [];
    for (const c of casos) if (!orden.includes(proyectoDe(c.fuente))) orden.push(proyectoDe(c.fuente));
    assert.ok(orden.length >= 4, `el archivo real tiene ${orden.length} proyectos`);
    const permitidos = new Set(orden.slice(0, 3));
    const destino = carpetaDe(casos[0].fuente);
    for (const c of casos) {
      if (!permitidos.has(proyectoDe(c.fuente))) c.fuente = c.fuente.replace(/^projects\/[^/]+\//, `projects/${destino}/`);
    }
    assert.equal(new Set(casos.map((c) => proyectoDe(c.fuente))).size, 3);
  });
});
