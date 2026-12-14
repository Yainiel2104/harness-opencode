#!/usr/bin/env node
// UserPromptSubmit: pull relevant memories out of Engram on EVERY prompt and inject
// them, so recall never depends on the model deciding to call mem_search.
//
// Why this exists: the memories were always there. Two mechanical defects hid them.
//   1. mem_search ANDs every term -> a 9-word natural-language query returns 0 rows.
//      Measured: 9 terms -> 0 hits; the 2-term subset -> 4 hits on the same corpus.
//   2. mem_search scopes to the cwd-derived project -> work stored under another
//      project key is invisible. Reading the db directly covers all projects.
// So: derive keywords, run several SHORT queries, merge, inject.
//
// State: hooks/state/<session-id>.recall — {n, seen:{obsId: promptIndex}} so the same
// observation is not re-injected on every turn (suppressed for WINDOW prompts).
const { execFile } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");

const DIR = path.join(os.homedir(), ".config", "opencode", "state");
const WINDOW = 12;        // prompts an already-injected observation stays suppressed
const MAX_RESULTS = 5;    // observations injected per prompt
const MAX_QUERIES = 6;    // queries per prompt
const MAX_TERM_REUSE = 2; // queries que puede acaparar un mismo termino (ver D3)
const PREVIEW = 200;      // chars of content per observation
const QUERY_TIMEOUT = 6000;
const SEARCH_LIMIT = 5;   // rows per query
const ENGRAM_DB = path.join(os.homedir(), ".engram", "engram.db");

const BIN = [
  process.env.ENGRAM_BIN,
  path.join(os.homedir(), "AppData", "Local", "engram", "bin", "engram.exe"),
  path.join(os.homedir(), "AppData", "Local", "engram", "bin", "engram"),
  path.join(os.homedir(), ".local", "bin", "engram"),
  "engram",
].filter(Boolean).find(p => p === "engram" || safeExists(p)) || "engram";

function safeExists(p) { try { return fs.existsSync(p); } catch { return false; } }

// Words that carry no retrieval signal. Spanish first (this user's prompts), then English.
const STOP = new Set(`
a al algo alguna algunas alguno algunos ahora ahi ante antes aqui asi aun aunque bien cada casi
como con contra cual cuales cuando cuanto dale de del desde donde dos el ella ellas ello ellos
en entre era eran eres es esa esas ese eso esos esta estaba estan estar estas este esto estos
fue fueron gracias ha habia hace hacer hacia hasta hay hola igual incluso ir junto la las le les
lo los luego mas me mejor menos mi mia mias mientras mio mios mis misma mismo mucha mucho muchos
muy nada ni ninguna ninguno no nos nosotros nuestra nuestro nunca o os otra otras otro otros
para pero poco podemos poder podes podria por porque pues puede pueden puedo que quedo quedar
queda quien quienes quiere quiero re salvo se sea segun ser si siempre sin sino sobre solo son
soy su sus tal tambien tampoco tan tanto te tema tener tengo ti tiene tienen toda todas todo
todos tras tu tus un una unas uno unos usted va vamos van vas ver vez voy y ya yo
about after all also am an and any are as at be because been before being between both but by
can cant come could did do does doing done dont down each even every few for from get give go
going got had has have having he her here hers him his how i if in into is it its just let like
make many may me might more most much must my need no nor not now of off on once one only or
other our out over own please put same see she should so some still such take than that the
their them then there these they this those through to too under until up us use very want was
way we well were what when where which while who why will with would you your
`.trim().split(/\s+/));

// Conjugated verb / gerund endings — low retrieval value, demote them.
const WEAK_END = /(amos|aron|aste|asteis|imos|ieron|ando|endo|arme|arte|arlo|arla)$/;

// D4 (medido 2026-08-31): sustantivos de proceso. No son palabras vacias -- STOP no
// las cubre -- pero no discriminan NADA: describen la forma de la pregunta, no su
// tema. El score premiaba el largo, asi que `implementacion` (14 letras) y
// `desarrollo` (10) le ganaban a `contenedor` y a `caliente`, y se llevaban las
// queries. No alcanza con podar por frecuencia: medido, `desarrollo` aparece en 16
// observaciones y `caliente` en 14 -- la frecuencia no los distingue, el significado si.
const WEAK_NOUN = new Set(`
actual actualidad avance caso cambio cambios concepto contexto cosa cosas desarrollo detalle
enfoque estado forma funcionalidad idea implementacion implementar manera mejora modo momento
necesidad novedad opcion parte paso proceso proyecto punto resultado situacion sistema tarea
tema trabajo version creacion creando
`.trim().split(/\s+/));

function tokenize(prompt) {
  const raw = String(prompt || "").slice(0, 2000);
  const out = new Map();
  // keep dots/underscores/slashes inside identifiers, split on everything else
  for (const m of raw.split(/[^\p{L}\p{N}._/\\-]+/u)) {
    if (!m) continue;
    const clean = m.replace(/^[._/\\-]+|[._/\\-]+$/g, "");
    if (!clean) continue;
    const lower = clean.toLowerCase();
    // D5 (medido 2026-08-31): STOP guarda las palabras SIN tilde, asi que `cómo`,
    // `quedó`, `qué`, `más` y `está` no coincidian y entraban como tokens validos.
    // Con score 0 igual ocupaban lugares del top-N y le robaban las queries a los
    // terminos del dominio: medido, en "¿cómo quedó el tema del EA de sync...?"
    // empujaban a `sync` al sexto puesto y su unica query salia "cómo sync".
    const plano = lower.normalize("NFD").replace(/\p{M}+/gu, "");
    const allCaps = clean.length >= 2 && clean === clean.toUpperCase() && /\p{L}/u.test(clean);
    // D1 (medido 2026-08-31): el corte era `length < 3 && !allCaps`, y exigir
    // MAYUSCULAS descartaba `ea` escrito en minuscula -- el termino MAS
    // identificatorio del corpus para el tema del EA de sync (228 observaciones),
    // el unico que hace que la query "EA sync" traiga #1491/#1496/#1512. Lo mismo
    // le pasaba a bd, ws, pg, io. Dos letras alcanzan: las palabras vacias de dos
    // letras ya las corta STOP, que las cubre en los dos idiomas.
    if (clean.length < 2) continue;
    if (STOP.has(lower) || STOP.has(plano)) continue;

    let score = 0;
    if (/\d/.test(clean)) score += 3;                       // versions, ids, MT5
    if (allCaps) score += 3;                                // acronyms: EA, MCP, TCP
    // Una sigla de 2-3 letras es casi siempre jerga del dominio (ea, bd, ws, pg,
    // zmq, ipc). Se puntua como identificador aunque venga en minuscula: sin esto
    // entra al ranking por el piso y nunca llega al top que arma las queries.
    else if (clean.length <= 3 && /^\p{L}+$/u.test(clean)) score += 3;
    if (/[a-z][A-Z]/.test(clean)) score += 3;               // CamelCase identifiers
    if (/[._/\\-]/.test(clean)) score += 3;                 // paths, file names
    if (clean.length >= 9) score += 2;
    else if (clean.length >= 6) score += 1;
    if (WEAK_END.test(lower)) score -= 3;                   // configuramos, corriendo
    if (WEAK_NOUN.has(lower)) score -= 3;                   // implementacion, desarrollo, estado

    const prev = out.get(lower);
    if (!prev || score > prev.score) out.set(lower, { term: lower, score });
  }
  return [...out.values()].sort((a, b) => b.score - a.score || b.term.length - a.term.length);
}

// docFreq — en cuantas observaciones aparece cada termino, leido del indice FTS de
// Engram (18 MB, SQLite). Medido: 12 terminos en 15 ms, asi que sale gratis dentro
// del presupuesto del hook.
//
// Sirve para UNA cosa concreta y acotada: descartar los terminos que no existen en
// el corpus. NO se usa para reordenar por rareza -- seria contraproducente. Medido:
// `necesidad` aparece en 4 observaciones y `contenedor` en 190; la rareza pondria
// primero a `necesidad`, que es rara solo porque nadie la escribe. Y `ea` (228) y
// `sync` (223) son de los mas comunes del corpus y son justo los que encuentran la
// respuesta: lo que discrimina es el PAR, no cada termino suelto.
//
// Si el modulo sqlite o la base no estan disponibles devuelve null y todo sigue
// como antes. Un hook nunca puede romper la sesion.
function openEngramDb(file) {
  // node:sqlite es experimental y avisa por stderr en cada require. El aviso no
  // rompe nada (el hook contesta por stdout) pero ensucia los logs de la sesion.
  const emit = process.emitWarning;
  process.emitWarning = () => {};
  let DatabaseSync;
  try { ({ DatabaseSync } = require("node:sqlite")); } finally { process.emitWarning = emit; }
  if (!safeExists(file)) return null;
  return new DatabaseSync(file, { readOnly: true });
}

// isTrigram — el indice de 3.x usa `tokenize='trigram remove_diacritics 1'`. Con
// trigram un termino de menos de 3 caracteres no indexa nada y dentro de un AND no
// filtra: se detecta leyendo la sentencia del indice, que es lo unico que cambia.
function isTrigram(db) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'observations_fts'").get();
  return !!(row && row.sql && /trigram/i.test(row.sql));
}

// splitTerms — parte una query (ya dividida en palabras) en largos y cortos por
// puntos de codigo. Los cortos no van al MATCH con trigram: se filtran aparte.
// Las comillas dobles se quitan antes, como hace hoy la query del MATCH.
function splitTerms(words) {
  const long = [], short = [];
  for (const raw of words || []) {
    const w = String(raw).replace(/"/g, "");
    if (!w) continue;
    ([...w].length < 3 ? short : long).push(w);
  }
  return { long, short };
}

// Palabra completa: un termino corto no puede entrar como subcadena (`ea` en `idea`).
function wordRegex(w) {
  const escapado = String(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("(?<![\\p{L}\\p{N}])" + escapado + "(?![\\p{L}\\p{N}])", "iu");
}

// (El filtro de palabra completa se arma en JS: ver la rama trigram de localSearch.)

function docFreq(terms, file = ENGRAM_DB) {
  let db = null;
  try {
    db = openEngramDb(file);
    if (!db) return null;
    const trigram = isTrigram(db);
    const st = db.prepare("SELECT COUNT(*) c FROM observations_fts WHERE observations_fts MATCH ?");
    const out = new Map();
    for (const t of terms) {
      const clean = String(t).replace(/"/g, "");
      // Con trigram un corto no indexa nada: desconocido, y desconocido no se poda.
      if (trigram && [...clean].length < 3) { out.set(t, null); continue; }
      // Comilla doble = literal FTS5: sin esto un termino con guion o punto se
      // parsea como operador y tira una excepcion por cada token de path.
      try { out.set(t, st.get('"' + clean + '"').c); }
      catch { out.set(t, null); }                 // null = desconocido, no se poda
    }
    return out;
  } catch { return null; }
  finally { try { db && db.close(); } catch {} }
}

// termIndex — lo mismo que docFreq, pero guarda tambien QUE observaciones tiene cada
// termino. buildQueries necesita el df (poda los que no existen) y scoreTerms necesita las
// filas de cada termino: sacarlas juntas recorre el indice una vez, no dos (el recorrido
// del indice trigram es lo que cuesta, no el conteo). Devuelve { df, ids, total } o null si
// no hay base. `ids` solo se llena con trigram; sin el, scoreTerms no opina.
function termIndex(terms, file = ENGRAM_DB) {
  let db = null;
  try {
    db = openEngramDb(file);
    if (!db) return null;
    const trigram = isTrigram(db);
    const st = db.prepare("SELECT rowid id FROM observations_fts WHERE observations_fts MATCH ?");
    const df = new Map(), ids = new Map();
    for (const term of terms) {
      const clean = String(term).replace(/"/g, "");
      if (trigram && [...clean].length < 3) { df.set(term, null); continue; }
      try {
        const rows = st.all('"' + clean + '"');
        df.set(term, rows.length);
        if (trigram) ids.set(term, rows.map(r => r.id));
      } catch { df.set(term, null); }
    }
    // observations es AUTOINCREMENT: sqlite_sequence da el mayor id sin recorrer la tabla.
    let total = 0;
    try { const seq = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'observations'").get(); total = (seq && seq.seq) || 0; } catch {}
    return { df, ids, total: total || 1, trigram };
  } catch { return null; }
  finally { try { db && db.close(); } catch {} }
}

function buildQueries(tokens, df) {
  if (!tokens.length) return [];
  // Se mira un top mas ancho que antes (5 -> 8): con el tope por termino de abajo,
  // hacen falta mas candidatos para llenar las 6 queries sin repetir.
  let top = tokens.slice(0, 8);

  // D2 (medido 2026-08-31): `sinconizacion` -- el typo del jefe, sin la R -- tiene
  // df=0 y quedaba SEGUNDO por score, con lo que contaminaba 5 de las 6 queries.
  // Un termino que no existe en el corpus solo puede devolver vacio: se poda. Los
  // que quedan en `null` (desconocidos, o el indice no se pudo leer) NO se podan.
  const freq = df === undefined ? docFreq(top.map(t => t.term)) : df;
  if (freq) {
    const vivos = top.filter(t => freq.get(t.term) !== 0);
    if (vivos.length >= 2) top = vivos;           // nunca dejar el prompt sin queries
  }

  const qs = [];
  const usos = new Map();
  const cabe = w => (usos.get(w) || 0) < MAX_TERM_REUSE;
  const anotar = w => usos.set(w, (usos.get(w) || 0) + 1);

  // Un termino fuertemente identificatorio vale una query por si solo.
  const ident = top.find(t => t.score >= 3 && (t.term.length >= 4 || /\d/.test(t.term)));
  if (ident) { qs.push(ident.term); anotar(ident.term); }

  // D3 (medido 2026-08-31): antes eran todos los pares del top-5, asi que el primer
  // termino entraba en 4 queries y el segundo en 3 -- un solo token equivocado se
  // llevaba 5 de 6. Con el tope, un token malo cuesta como maximo MAX_TERM_REUSE.
  // Los pares se recorren por suma de puestos para que los mejores entren primero.
  const pares = [];
  for (let i = 0; i < top.length; i++)
    for (let j = i + 1; j < top.length; j++) pares.push([i, j]);
  pares.sort((a, b) => (a[0] + a[1]) - (b[0] + b[1]));

  for (const [i, j] of pares) {
    if (qs.length >= MAX_QUERIES) break;
    const a = top[i].term, b = top[j].term;
    if (!cabe(a) || !cabe(b)) continue;
    qs.push(`${a} ${b}`); anotar(a); anotar(b);
  }
  return [...new Set(qs)].slice(0, MAX_QUERIES);
}

const HEADER = /^\[\d+\]\s+#(\d+)\s+\(([^)]*)\)\s*[—-]\s*(.*)$/;
const META = /^\s+(\d{4}-\d{2}-\d{2}[^|]*?)\s*\|\s*project:\s*([^|]+?)\s*\|/;

function parse(stdout) {
  const rows = [];
  let cur = null;
  for (const line of String(stdout || "").split(/\r?\n/)) {
    const h = HEADER.exec(line.trim());
    if (h) {
      if (cur) rows.push(cur);
      cur = { id: h[1], type: h[2].trim(), title: h[3].trim(), body: [], date: "", project: "" };
      continue;
    }
    if (!cur) continue;
    const m = META.exec(line);
    if (m) { cur.date = m[1].trim().slice(0, 10); cur.project = m[2].trim(); rows.push(cur); cur = null; continue; }
    if (/^\s{2,}\S/.test(line)) cur.body.push(line.trim());
  }
  if (cur) rows.push(cur);
  return rows;
}

// Medido 2026-10-30: `engram search` tarda 3-5 s en abrir la base (`engram version`,
// que no la abre, 250 ms), asi que 6 en paralelo chocaban con QUERY_TIMEOUT y morian
// vacias: el recall salia en blanco al azar y cada prompt esperaba 6 s o mas. La misma
// consulta directa tarda 4-11 ms y devuelve los mismos ids. Replica Store.Search de
// engram: filtro de borrados, topic_key exacto cuando la query trae "/", y 5 filas.
// Devuelve null si la base no se puede leer, y el llamador cae al CLI.
function localSearch(queries, file = ENGRAM_DB) {
  let db = null;
  try {
    db = openEngramDb(file);
    if (!db) return null;
    const cols = "o.id, o.type, o.title, o.content, o.project, o.created_at";
    const byKey = db.prepare(`SELECT ${cols} FROM observations o
      WHERE o.topic_key = ? AND o.deleted_at IS NULL ORDER BY o.updated_at DESC LIMIT ${SEARCH_LIMIT}`);
    const toRow = o => ({
      id: String(o.id),
      type: o.type || "",
      title: o.title || "",
      body: String(o.content || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean),
      date: String(o.created_at || "").slice(0, 10),
      project: o.project || "",
    });
    const juntar = (keyRows, textRows) => [...new Map([...keyRows, ...textRows].map(o => [o.id, o])).values()]
      .slice(0, SEARCH_LIMIT).map(toRow);

    if (!isTrigram(db)) {
      const byText = db.prepare(`SELECT ${cols} FROM observations_fts fts JOIN observations o ON o.id = fts.rowid
        WHERE observations_fts MATCH ? AND o.deleted_at IS NULL ORDER BY fts.rank LIMIT ${SEARCH_LIMIT}`);
      return queries.map(q => {
        const fts = q.split(/\s+/).map(w => `"${w.replace(/"/g, "")}"`).join(" ");
        return juntar(q.includes("/") ? byKey.all(q) : [], byText.all(fts));
      });
    }

    // Trigram (3.x): el MATCH va solo con los terminos largos y los cortos se
    // filtran como palabra completa. Las queries de solo cortos no pueden usar el
    // MATCH (con trigram un termino de < 3 caracteres no indexa nada) y antes
    // costaban un recorrido completo de `observations` cada una: medido sobre 8534
    // filas, 3 queries 915-982 ms y 6 queries 1724-1789 ms, y buildQueries arma
    // hasta 6 por prompt. Ahora comparten un solo recorrido, que corta apenas se
    // llenan: el costo es el recorrido, no las regex.
    const byRanked = db.prepare(`SELECT ${cols} FROM observations_fts fts JOIN observations o ON o.id = fts.rowid
      WHERE observations_fts MATCH ? AND o.deleted_at IS NULL ORDER BY fts.rank LIMIT 50`);
    const porQuery = [];            // filas de cada query, en el orden de `queries`
    const porCortos = [];           // { regs, rows }: queries de solo cortos, llenadas abajo
    for (const q of queries) {
      const { long, short } = splitTerms(q.split(/\s+/));
      if (!long.length && !short.length) { porQuery.push([]); continue; }
      if (long.length) {
        let textRows = byRanked.all(long.map(w => `"${w.replace(/"/g, "")}"`).join(" "));
        if (short.length) {
          const regs = short.map(wordRegex);
          textRows = textRows.filter(o => {
            const hay = String(o.title || "") + "\n" + String(o.content || "");
            return regs.every(re => re.test(hay));
          });
        }
        porQuery.push(textRows.slice(0, SEARCH_LIMIT));
        continue;
      }
      const slot = { regs: short.map(wordRegex), rows: [] };
      porCortos.push(slot);
      porQuery.push(slot.rows);     // la misma referencia: se llena en el recorrido
    }

    if (porCortos.length) {
      // El texto se arma en JS: `o.title || char(10) || o.content` daba NULL cuando
      // el titulo era NULL (SQLite propaga NULL en ||) y esa fila nunca aparecia.
      const cur = db.prepare(`SELECT ${cols} FROM observations o
        WHERE o.deleted_at IS NULL ORDER BY o.updated_at DESC, o.id DESC`).iterate();
      try {
        for (const o of cur) {
          const texto = String(o.title ?? "") + "\n" + String(o.content ?? "");
          for (const slot of porCortos) {
            if (slot.rows.length >= SEARCH_LIMIT) continue;
            if (slot.regs.every(re => re.test(texto))) slot.rows.push(o);
          }
          if (porCortos.every(slot => slot.rows.length >= SEARCH_LIMIT)) break;
        }
      } finally { try { cur.return(); } catch {} }
    }

    return porQuery.map((rows, i) => juntar(queries[i].includes("/") ? byKey.all(queries[i]) : [], rows));
  } catch { return null; }
  finally { try { db && db.close(); } catch {} }
}

// scoreTerms — segunda opinion sobre el MISMO prompt, sin AND. Las queries de pares de
// arriba exigen que dos terminos esten en la misma observacion y se quedan con 5 filas
// por query: con pares genericos (miles de filas) el top 5 de bm25 es azar, y un solo
// termino de mas (o un typo) deja la query en 0 filas. Aca cada termino aporta su
// peso idf a TODAS las observaciones donde aparece (OR), asi gana la que reune mas
// terminos distintivos aunque ninguna query de pares la haya traido.
//   - idf = log(1 + (N - df + .5) / (df + .5)): un termino que esta en media base
//     (`plan`, `sigue`) pesa casi nada y uno raro (`riesgo_sin_datos`) pesa mucho.
//     Sale solo del df que ya se calculo: no hay lista de palabras ni umbral por caso.
//   - Un termino en el TITULO vale TITLE_BOOST veces mas: el titulo es lo que el
//     autor eligio para resumir la observacion.
//   - Las siglas de 1-2 letras (`ea`, `f6`, `b2`) no indexan con trigram: no generan
//     candidatas (devolverian media base), solo suman SHORT_WEIGHT a las que otros
//     terminos ya trajeron y que las contienen como palabra completa.
// Vota el mismo top-8 de tokenize que usa buildQueries. Devuelve filas en el formato de
// localSearch, mejor primero. [] si no puede opinar (base sin trigram, sin terminos con
// indice, error): el hook sigue solo con las queries.
const SCORE_TERMS = 8;        // terminos del prompt que votan (los mejores por tokenize)
const voterTerms = tokens => tokens.slice(0, SCORE_TERMS).map(t => t.term);
const SCORE_POOL = 300;       // candidatas que se re-puntuan con titulo y siglas
const SCORE_DEPTH = 30;       // filas que se devuelven
const TITLE_BOOST = 2;
const VOTE_MAX_SHARE = 0.25;  // un termino en mas de esta fraccion de la base no discrimina: no vota
const SHORT_WEIGHT = 2;
// Sin tilde ni mayusculas, como indexa FTS (`remove_diacritics 1`): `sueño` y `Sueno` son el mismo termino.
const plainText = s => String(s || "").toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "");

function scoreTerms(tokens, index, file = ENGRAM_DB) {
  if (!index || !index.trigram) return [];
  let db = null;
  try {
    const { df, ids, total } = index;
    const idf = n => Math.log(1 + (total - n + 0.5) / (n + 0.5));
    const voters = tokens.slice(0, SCORE_TERMS).filter(t => df.get(t.term) !== 0);
    const short = voters.filter(t => df.get(t.term) == null && [...t.term].length < 3);
    const votes = voters.filter(t => df.get(t.term) > 0 && df.get(t.term) <= VOTE_MAX_SHARE * total);
    if (!votes.length) return [];

    const score = new Map();
    const weight = new Map();
    for (const t of votes) {
      const w = idf(df.get(t.term));
      weight.set(t.term, w);
      for (const id of ids.get(t.term)) score.set(id, (score.get(id) || 0) + w);
    }

    db = openEngramDb(file);
    if (!db) return [];
    const pool = [...score.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]).slice(0, SCORE_POOL);
    // Primero solo el titulo (barato); el contenido solo se baja si hay siglas que buscar
    // y, para el resto, unicamente de las filas que quedan arriba.
    const regs = short.map(t => wordRegex(t.term));
    const cols = regs.length ? "o.id, o.title, o.content" : "o.id, o.title";
    const base = new Map(pool);
    const ranked = db.prepare(`SELECT ${cols} FROM observations o
      WHERE o.deleted_at IS NULL AND o.id IN (${pool.map(([id]) => Number(id)).join(",")})`).all().map(o => {
      const title = plainText(o.title);
      let s = base.get(o.id);
      for (const t of votes) if (title.includes(plainText(t.term))) s += TITLE_BOOST * weight.get(t.term);
      if (regs.length) {
        const text = String(o.title ?? "") + "\n" + String(o.content ?? "");
        for (const re of regs) if (re.test(text)) s += SHORT_WEIGHT;
      }
      return [o.id, s];
    }).sort((a, b) => b[1] - a[1] || b[0] - a[0]).slice(0, SCORE_DEPTH);

    const top = new Map(db.prepare(`SELECT o.id, o.type, o.title, o.content, o.project, o.created_at FROM observations o
      WHERE o.id IN (${ranked.map(([id]) => Number(id)).join(",")})`).all().map(o => [o.id, o]));
    return ranked.map(([id]) => top.get(id)).filter(Boolean).map(o => ({
      id: String(o.id),
      type: o.type || "",
      title: o.title || "",
      body: String(o.content || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean),
      date: String(o.created_at || "").slice(0, 10),
      project: o.project || "",
    }));
  } catch { return []; }
  finally { try { db && db.close(); } catch {} }
}

// fuse — junta las listas de las queries (cada una, 5 filas) y la de scoreTerms en UNA
// lista con reciprocal rank fusion: cada fila suma peso / (RRF_K + puesto + 1) por cada
// lista que la trae. Con RRF_K chico el primer puesto de cada lista pesa mucho, asi que
// lo que una query de pares puso primero no se pierde (el AND es una señal fuerte cuando
// acierta) y lo que scoreTerms puso arriba entra aunque ninguna query lo haya traido.
//   - Una fila que una query trajo y que lleva los terminos de ESA query en el titulo
//     pesa hasta (1 + QUERY_TITLE) veces: por el mismo motivo que TITLE_BOOST.
//   - scoreTerms pesa un poco mas que una query suelta (SCORE_WEIGHT): es la unica lista
//     que mira todos los terminos a la vez, mientras que cada query ve dos.
// Sin lista de scoreTerms (CLI, base vieja) conserva el orden de siempre: n, best, fecha.
// Devuelve TODAS las filas ordenadas; quien llama corta y descarta las ya inyectadas.
const RRF_K = 1.5;
const QUERY_WEIGHT = 1;
const QUERY_TITLE = 1;
const SCORE_WEIGHT = 1.5;

function fuse(queries, results, scored) {
  const hits = new Map();                          // id -> row + n (listas que la trajeron) + best + score
  const add = (rows, weight, titleShare) => rows.forEach((r, pos) => {
    const prev = hits.get(r.id);
    const gain = weight * (1 + QUERY_TITLE * titleShare(r)) / (RRF_K + pos + 1);
    if (prev) { prev.n++; prev.best = Math.min(prev.best, pos); prev.score += gain; }
    else hits.set(r.id, Object.assign({ n: 1, best: pos, score: gain }, r));
  });
  results.forEach((rows, i) => {
    const words = String(queries[i] || "").split(/\s+/).filter(Boolean).map(plainText);
    add(rows, QUERY_WEIGHT, r => {
      if (!words.length) return 0;
      const title = plainText(r.title);
      return words.filter(w => title.includes(w)).length / words.length;
    });
  });
  const useScore = scored && scored.length > 0;
  if (useScore) add(scored, SCORE_WEIGHT, () => 0);
  const byDate = (a, b) => String(b.date).localeCompare(String(a.date));
  return [...hits.values()].sort(useScore
    ? (a, b) => b.score - a.score || b.n - a.n || a.best - b.best || byDate(a, b)
    : (a, b) => b.n - a.n || a.best - b.best || byDate(a, b));
}

// searchArgs — 3.x sin `--all` busca solo en el proyecto del cwd. 1.16.1 acepta el
// flag pero devuelve otro resultado, asi que solo se pasa cuando la base es de 3.x,
// que deja `<dataDir>/.instance-id` al abrirse.
function searchArgs(query, dataDir = path.join(os.homedir(), ".engram")) {
  const args = ["search", query, "--limit", String(SEARCH_LIMIT)];
  try { if (fs.existsSync(path.join(dataDir, ".instance-id"))) args.push("--all"); } catch {}
  return args;
}

function search(query) {
  return new Promise(resolve => {
    execFile(BIN, searchArgs(query), { timeout: QUERY_TIMEOUT, maxBuffer: 4 << 20, windowsHide: true },
      (err, stdout) => resolve(err && !stdout ? [] : parse(stdout)));
  });
}

function loadState(file) {
  try { const s = JSON.parse(fs.readFileSync(file, "utf8")); if (s && typeof s === "object") return { n: s.n || 0, seen: s.seen || {} }; } catch {}
  return { n: 0, seen: {} };
}

function render(rows) {
  const lines = [
    "## Relevant memory (auto-recalled from Engram — no search was requested)",
    "",
    "Prior sessions across ALL projects. These are 200-char previews, and memory can be",
    "STALE: verify against the real state before asserting anything as current fact.",
    "",
  ];
  for (const r of rows) {
    const title = r.title || (r.body[0] || "").slice(0, 80);
    const body = r.body.join(" ").replace(/\s+/g, " ").slice(0, PREVIEW);
    lines.push(`- #${r.id} [${r.type}] ${r.project} · ${r.date} — ${title}`);
    if (body) lines.push(`  ${body}…`);
  }
  lines.push(
    "",
    "Full text: mem_get_observation(id: N). Need more? mem_search with 2-4 SHORT terms and",
    "all_projects: true — long natural-language queries are ANDed and return zero rows."
  );
  return lines.join("\n");
}

// Exportadas para el test unitario. El bloque de stdin de abajo solo corre cuando
// el hook se ejecuta de verdad, no cuando el test lo requiere como modulo.
module.exports = { tokenize, buildQueries, localSearch, scoreTerms, fuse, voterTerms, parse, docFreq, termIndex,
  isTrigram, splitTerms, searchArgs };

// A background task finishing also fires UserPromptSubmit, with the notification as the
// prompt. Measured 2026-10: 4.329 of them in 14 days. Nobody typed it, so nothing to recall.
const isNotification = prompt => /^\s*<task-notification>/.test(String(prompt || ""));

if (require.main === module) main();

function main() {
let raw = "";
process.stdin.on("data", c => (raw += c)).on("end", async () => {
  const done = ctx => {
    const out = { suppressOutput: true };
    if (ctx) out.hookSpecificOutput = { hookEventName: "UserPromptSubmit", additionalContext: ctx };
    process.stdout.write(JSON.stringify(out));
    process.exit(0);
  };
  try {
    let d = {};
    try { d = JSON.parse(raw || "{}"); } catch { return done(""); }

    if (isNotification(d.prompt)) return done("");

    const tokens = tokenize(d.prompt);
    if (tokens.length < 2) return done("");          // "dale", "ok", "si" — nothing to recall

    // AUTO_RECALL_LEGACY=1 vuelve al ranking de antes sin revertir el commit: mismas queries, sin
    // scoreTerms, y fuse() con la lista vacia ordena como siempre (n, best, fecha).
    const legacy = process.env.AUTO_RECALL_LEGACY === "1";
    // df de los terminos que votan: lo comparten buildQueries (poda los que no existen) y scoreTerms (idf).
    const index = legacy ? null : termIndex(voterTerms(tokens));
    const queries = legacy ? buildQueries(tokens) : buildQueries(tokens, index ? index.df : null);
    if (!queries.length) return done("");

    const results = localSearch(queries) || await Promise.all(queries.map(search));
    const ranked = fuse(queries, results, legacy ? [] : scoreTerms(tokens, index));
    if (!ranked.length) return done("");

    const sid = String(d.session_id || "nosession").replace(/[^\w.-]/g, "");
    const file = path.join(DIR, sid + ".recall");
    const st = loadState(file);
    st.n += 1;

    // El orden lo pone fuse(); aca solo se descartan las ya inyectadas en esta sesion.
    const fresh = ranked
      .filter(r => !(r.id in st.seen) || st.n - st.seen[r.id] >= WINDOW)
      .slice(0, MAX_RESULTS);

    for (const r of fresh) st.seen[r.id] = st.n;
    // drop entries that fell out of the window so the file cannot grow without bound
    for (const k of Object.keys(st.seen)) if (st.n - st.seen[k] > WINDOW * 4) delete st.seen[k];
    try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(file, JSON.stringify(st)); } catch {}

    return done(fresh.length ? render(fresh) : "");
  } catch {
    return done("");                                 // never break the session over a hook
  }
});
}
