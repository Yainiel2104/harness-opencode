// Checks the state × event tables of a revisor file without an LLM.
// The file can be a terreno (recorrido-<slug>.terreno.md) or a spec written with the
// plantilla-spec template, which carries its own `### M<n>` tables.
// Usage: node check-estados.mjs <terreno.md | spec.md>
// Exit code 1 when a table has an error; open ⚠ cells and missing citations are reported, not errors.
// Exit code 2 when the file cannot be read.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const MACHINE_HEADING = /^###\s+(M\d+)\b(.*)$/;
const DESTINATION = /^(→|=)\s*([^\s·]+)(.*)$/;
const OPEN = /^⚠\s*P\d+/;
// `⚠ sin decidir: <qué falta>` is an open cell, not an error: the hole is declared and still has to
// be decided, so it opens its row like `⚠ P<n>` and only the missing reason is an error.
const UNDECIDED = /^⚠\s*sin decidir:\s*(.*)$/i;
const IMPOSSIBLE = /^imposible:(.*)$/;
const NOT_APPLICABLE = /^Eventos fijos que no aplican:/;
// `[ \t]*` and not `\s*`: `\s` would eat the line break and accept a declaration with no reason.
const NO_MACHINES = /^Sin máquinas de estado:[ \t]*\S/m;
const QUOTE_CLOSERS = { '"': '"', '“': '”', '`': '`' };

// ME-2 fixed events: every state table carries them as columns or declares why not.
export const FIXED_EVENTS = ['Termina bien', 'Falla', 'Se corta', 'Reintentos agotados', 'Máquina perdida',
  'Pausa o cuota', 'Volver atrás', 'Vuelta atrás falla', 'Llega dos veces', 'Fuera de orden'];

// A `|` inside "…", “…” or `…` is content, not a column separator; `\|` is a literal pipe.
// When a quote or a backtick is left open at the end of the line we split again ignoring
// quotes, so a stray quote cannot glue two cells together.
export function splitRow(line) {
  const quoted = splitCells(line, true);
  return (quoted.unclosed ? splitCells(line, false) : quoted).cells.map((c) => c.trim());
}

function splitCells(line, honorQuotes) {
  const row = line.trim();
  const cells = [];
  let cell = '';
  let closer = null;
  let endedWithSeparator = false;
  for (let i = 0; i < row.length; i++) {
    const ch = row[i];
    if (ch === '\\' && row[i + 1] === '|') { cell += '|'; endedWithSeparator = false; i++; continue; }
    if (honorQuotes) {
      if (closer) {
        cell += ch;
        if (ch === closer) closer = null;
        endedWithSeparator = false;
        continue;
      }
      if (QUOTE_CLOSERS[ch]) { closer = QUOTE_CLOSERS[ch]; cell += ch; endedWithSeparator = false; continue; }
    }
    if (ch === '|') { cells.push(cell); cell = ''; endedWithSeparator = true; continue; }
    cell += ch;
    endedWithSeparator = false;
  }
  cells.push(cell);
  const unclosed = closer !== null;
  if (row.startsWith('|') && cells.length) cells.shift();
  if (endedWithSeparator && cells.length) cells.pop();
  return { cells, unclosed };
}

// Labels compare without case, accents or repeated spaces.
function normalizeLabel(label) {
  return label.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim();
}

// A file reads as LF, and U+2028/U+2029 read as a space: the `.` of a regex stops at them, so a
// long line with one would backtrack on every space before it (L1).
function readableText(text) {
  return text.replace(/\r/g, '').replace(/[\u2028\u2029]/g, ' ');
}

function parseMachines(text) {
  const lines = readableText(text).split('\n');
  const machines = [];
  let current = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const heading = line.match(MACHINE_HEADING);
    if (heading) {
      current = { id: heading[1], states: [], finals: new Set(), initial: null, events: [], rows: [],
        notApplicable: new Map() };
      machines.push(current);
      continue;
    }
    if (!current) continue;
    if (/^#{1,3}\s/.test(line)) { current = null; continue; }
    if (line.startsWith('Estados:')) {
      for (const raw of line.slice('Estados:'.length).split(',')) {
        const name = raw.trim();
        if (!name) continue;
        const isFinal = name.endsWith('*');
        const state = isFinal ? name.slice(0, -1).trim() : name;
        current.states.push(state);
        if (isFinal) current.finals.add(state);
      }
    } else if (line.startsWith('Inicial:')) {
      current.initial = line.slice('Inicial:'.length).trim();
    } else if (NOT_APPLICABLE.test(line)) {
      // `Eventos fijos que no aplican: <etiqueta> (<motivo>); <etiqueta> (<motivo>)`
      for (const piece of splitOutsideParens(line.slice(line.indexOf(':') + 1))) {
        const raw = piece.trim();
        if (!raw) continue;
        const { label, reason } = splitReason(raw);
        current.notApplicable.set(normalizeLabel(label), { label, reason });
      }
    } else if (line.trim().startsWith('|') && current.events.length === 0) {
      current.events = splitRow(line).slice(1);
      i++; // separator row
    } else if (line.trim().startsWith('|')) {
      const cells = splitRow(line);
      current.rows.push({ state: cells[0], cells: cells.slice(1) });
    }
  }
  return machines;
}

// A reason is free text and may carry `;`, so only a `;` outside the parentheses ends a piece.
function splitOutsideParens(text) {
  const pieces = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ';' && depth === 0) { pieces.push(text.slice(start, i)); start = i + 1; }
  }
  pieces.push(text.slice(start));
  return pieces;
}

// `<etiqueta> (<motivo>)`, already trimmed: the reason runs from the first `(` after the first
// character of the label to the `)` that ends the piece. Read by position and not with
// `/^(.+?)\s*\((.*)\)\s*$/`, whose backtracking is quadratic on a long run of `(`.
function splitReason(raw) {
  const open = raw.indexOf('(', 1);
  if (open === -1 || !raw.endsWith(')')) return { label: raw, reason: '' };
  return { label: raw.slice(0, open).trim(), reason: raw.slice(open + 1, -1).trim() };
}

// Every machine carries the ME-2 fixed events as columns or declares, per label, why it does not apply.
function checkFixedEvents(m, error) {
  const known = new Set(FIXED_EVENTS.map(normalizeLabel));
  const events = m.events.map(normalizeLabel);
  for (const label of FIXED_EVENTS) {
    const key = normalizeLabel(label);
    // A header covers the label when it is the label, or starts with it plus a space or "(".
    const covered = events.some((event) => event === key
      || event.startsWith(`${key} `) || event.startsWith(`${key}(`));
    if (covered) continue;
    const declared = m.notApplicable.get(key);
    if (!declared) { error('evento-fijo-faltante', m, label); continue; }
    if (!declared.reason) error('evento-fijo-sin-motivo', m, label);
  }
  for (const [key, declared] of m.notApplicable) {
    if (!known.has(key)) error('evento-fijo-desconocido', m, declared.label);
  }
}

export function checkMachines(text) {
  const machines = parseMachines(text);
  const errors = [];
  const warnings = [];
  const open = [];
  let cellCount = 0;
  const error = (code, machine, detail) => errors.push({ code, machine: machine.id, detail });

  for (const m of machines) {
    const declared = new Set(m.states);
    const edges = new Map(m.states.map((s) => [s, new Set()]));
    if (!declared.has(m.initial)) error('inicial-desconocido', m, `Inicial: ${m.initial}`);

    // One error per distinct name: `Estados:` may repeat a name, and the fix is the same for all of
    // them. The suggestion is the name with its white space turned into `-`.
    for (const name of new Set(m.states)) {
      if (/\s/.test(name)) {
        error('estado-con-espacio', m, `Estados: «${name}» → usa un solo token, p. ej. ${name.replace(/\s+/g, '-')}`);
      }
    }

    const seen = new Set();
    for (const row of m.rows) {
      if (!declared.has(row.state)) { error('estado-desconocido', m, `fila ${row.state}`); continue; }
      if (seen.has(row.state)) error('fila-duplicada', m, `fila ${row.state}`);
      seen.add(row.state);

      let exits = 0;
      let hasOpen = false;
      m.events.forEach((event, idx) => {
        const cell = (row.cells[idx] ?? '').trim();
        const where = `${row.state} × ${event}`;
        cellCount++;
        if (!cell) { error('celda-vacia', m, where); return; }
        const undecided = cell.match(UNDECIDED);
        if (undecided) {
          if (!undecided[1].trim()) { error('sin-decidir-sin-motivo', m, where); return; }
          hasOpen = true;
          open.push(`${m.id} ${where} → ${cell}`);
          return;
        }
        if (OPEN.test(cell)) { hasOpen = true; open.push(`${m.id} ${where} → ${cell}`); return; }
        const impossible = cell.match(IMPOSSIBLE);
        if (impossible) {
          if (!impossible[1].trim()) error('imposible-sin-motivo', m, where);
          return;
        }
        const dest = cell.match(DESTINATION);
        if (!dest) { error('celda-invalida', m, `${where}: ${cell}`); return; }
        const target = dest[2];
        if (!declared.has(target)) { error('estado-desconocido', m, `${where} → ${target}`); return; }
        if (!dest[3].includes('§')) warnings.push({ code: 'sin-cita', machine: m.id, detail: where });
        edges.get(row.state).add(target);
        if (target !== row.state) exits++;
      });
      if (!m.finals.has(row.state) && exits === 0 && !hasOpen) error('estado-trampa', m, row.state);
    }

    for (const state of m.states) {
      if (!m.finals.has(state) && !seen.has(state)) error('fila-faltante', m, state);
    }

    if (declared.has(m.initial)) {
      const reached = new Set([m.initial]);
      const queue = [m.initial];
      while (queue.length) {
        for (const next of edges.get(queue.shift()) ?? []) {
          if (!reached.has(next)) { reached.add(next); queue.push(next); }
        }
      }
      for (const state of m.states) if (!reached.has(state)) error('inalcanzable', m, state);
    }

    checkFixedEvents(m, error);
  }

  if (machines.length === 0 && !NO_MACHINES.test(readableText(text))) {
    errors.push({
      code: 'sin-maquinas',
      machine: '—',
      detail: 'el archivo no tiene ninguna tabla ### M<n> ni la línea "Sin máquinas de estado: <motivo>"',
    });
  }

  return { machines: machines.length, cells: cellCount, errors, warnings, open };
}

// The concept index of a terrain: `Concepto | Definición canónica | Lo escriben | Lo leen`.
export const INDEX_COLUMNS = ['Concepto', 'Definición canónica', 'Lo escriben', 'Lo leen'];
const INDEX_HEADING = /^##\s+Índice de conceptos\s*$/;
const DEFINITIONS_HEADING = /^##\s+Definiciones\s*$/;
const NOTHING = '—';

// The first table under a `## <heading>`, as rows of cells (header first, separator skipped).
function firstTableUnder(text, heading) {
  const lines = readableText(text).split('\n');
  const start = lines.findIndex((line) => heading.test(line));
  if (start === -1) return null;
  const rows = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^#{1,2}\s/.test(line)) break;
    if (line.trim().startsWith('|')) rows.push(splitRow(line));
    else if (rows.length) break;
  }
  return rows.length ? [rows[0], ...rows.slice(2)] : null;
}

// A concept name compares without case, accents, spaces or the `*` of emphasis.
const conceptKey = (name) => normalizeLabel(name.replace(/\*/g, ''));

// `source` is the file that holds `## Definiciones` and the `M<n>` tables (the spec, or the terrain
// of a classic spec); `terrainText` holds the index. Every concept of `## Definiciones` has a row,
// every machine is cited as `§M<n>` in the Definición canónica of some row, and only Lo leen may be `—`.
export function checkIndex(source, terrainText) {
  const errors = [];
  const error = (code, detail) => errors.push({ code, machine: 'índice', detail });
  const table = firstTableUnder(terrainText, INDEX_HEADING);
  const header = table?.[0].map(normalizeLabel) ?? [];
  if (!table || header.join('|') !== INDEX_COLUMNS.map(normalizeLabel).join('|')) {
    error('indice-columnas', table
      ? `columnas «${table[0].join(' | ')}»; se esperan «${INDEX_COLUMNS.join(' | ')}»`
      : 'no hay tabla bajo "## Índice de conceptos"');
    return { concepts: 0, errors };
  }
  const rows = table.slice(1).map(([concept = '', definition = '', writers = '', readers = '']) =>
    ({ concept, definition, writers, readers }));
  for (const row of rows) {
    if (!row.definition || row.definition === NOTHING) error('indice-celda-vacia', `${row.concept} · Definición canónica`);
    if (!row.writers || row.writers === NOTHING) error('indice-celda-vacia', `${row.concept} · Lo escriben`);
    if (!row.readers) error('indice-celda-vacia', `${row.concept} · Lo leen`);
  }
  const listed = new Set(rows.map((row) => conceptKey(row.concept)));
  for (const [concept] of (firstTableUnder(source, DEFINITIONS_HEADING) ?? []).slice(1)) {
    if (concept && !listed.has(conceptKey(concept))) error('indice-falta-concepto', concept.replace(/\*/g, ''));
  }
  for (const m of parseMachines(source)) {
    const cited = new RegExp(`§${m.id}(?!\\d)`);
    if (!rows.some((row) => cited.test(row.definition))) error('indice-falta-maquina', m.id);
  }
  return { concepts: rows.length, errors };
}

// The skill calls its scripts through a junction: Node loads the real path of the module while
// argv[1] keeps the junction (and --preserve-symlinks-main loads the junction one), so both are
// accepted, or the CLI exits 0 having done nothing.
function isRunDirectly(moduleUrl) {
  try {
    const invoked = process.argv[1];
    return [invoked, fs.realpathSync(invoked)].some((file) => moduleUrl === pathToFileURL(file).href);
  } catch {
    return false;
  }
}

function readOrExit(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    console.error(`no se pudo leer ${file}`);
    process.exit(2);
  }
}

if (isRunDirectly(import.meta.url)) {
  const usage = 'uso: node check-estados.mjs <terreno.md | spec.md> [--indice <terreno.md>]';
  const args = process.argv.slice(2);
  const flag = args.indexOf('--indice');
  const terrainFile = flag === -1 ? null : args[flag + 1];
  const [file] = flag === -1 ? args : [...args.slice(0, flag), ...args.slice(flag + 2)];
  if (!file || (flag !== -1 && !terrainFile)) { console.error(usage); process.exit(2); }
  const text = readOrExit(file);
  const result = checkMachines(text);
  const index = terrainFile ? checkIndex(text, readOrExit(terrainFile)) : null;
  for (const e of result.errors) console.log(`ERROR ${e.code} ${e.machine}: ${e.detail}`);
  for (const e of index?.errors ?? []) console.log(`ERROR ${e.code} ${e.machine}: ${e.detail}`);
  for (const w of result.warnings) console.log(`aviso ${w.code} ${w.machine}: ${w.detail}`);
  for (const o of result.open) console.log(`abierta ${o}`);
  console.log(`${result.machines} máquinas · ${result.cells} celdas · ${result.errors.length} errores · ${result.open.length} ⚠ abiertas · ${result.warnings.length} sin cita`
    + (index ? ` · índice: ${index.concepts} conceptos · ${index.errors.length} errores` : ''));
  process.exit(result.errors.length || index?.errors.length ? 1 : 0);
}
