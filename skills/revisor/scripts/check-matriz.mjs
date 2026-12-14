// Checks the format of the matrix (recorrido-<slug>.matriz.md) and of the walkthrough
// (recorrido-<slug>.md) without an LLM.
// The matrix has four cell states and no other, `cubierto` always carries a quoted citation
// of the spec and the last pass of every perspective ends at 0. The walkthrough has its
// sections in a fixed order, every ⚠ (`P<n>`) lands in exactly one destination and its annex
// entry has every field. The numbering is the same in the walkthrough, the annex and the
// matrix, so a ⚠ cannot be lost between them.
// Usage: node check-matriz.mjs <matriz.md> [<recorrido.md>] | --casos <matriz.md> [<recorrido.md>]
// Exit code 1 when a rule is broken, 2 on bad usage or an unreadable file.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

// `## C1 — Vincular cuenta (usuario)` opens the table of one capability.
const CAPABILITY_HEADING = /^##\s+C(\d+)\b/;
const PASADAS_HEADING = /^##\s+Pasadas\s*$/;
// The four cell states of the matrix and nothing else: no blank cell, no "pendiente".
const STATE_COVERED = /^cubierto$/i;
const STATE_OPEN = /^⚠\s*P\d+$/;
const STATE_SUPPOSITION = /^supuesto\s+S\d+$/i;
const STATE_NOT_APPLICABLE = /^no aplica$/i;
const STATE_REFUTED = /^falso:\s*\S/;
// `cubierto` carries the section and a short quote of the spec, in any of the three quotes.
const OPENING_QUOTES = new Set(['"', '“', '«']);
const CLOSING_QUOTES = new Set(['"', '”', '»']);
// A `|` inside "…", “…” or `…` is content, not a column separator; `\|` is a literal pipe.
const QUOTE_CLOSERS = { '"': '"', '“': '”', '`': '`' };
const ANNEX_HEADING = /^###\s+P(\d+)\b/;
const ANNEX_FIELD = /^-\s+\*\*([^*]+?):\*\*\s*(.*)$/;
const FENCE = /^(?:```|~~~)/;

// The sections every walkthrough carries, in this order. An empty one says `Ninguno.`
// and is never left out: the board and the main session read them by name.
export const WALKTHROUGH_SECTIONS = ['Recorridos', 'Preguntas', 'Aplicados con la recomendada', 'Bordes',
  'Supuestos', 'No incluye', 'Riesgos para el plan', 'Anexo de hallazgos'];
// Every field of one annex entry.
export const ANNEX_FIELDS = ['Cita del spec', 'Por qué es un hueco real', 'Recomendada', 'Gravedad', 'Va a',
  'Celdas', 'Conceptos'];
// The only places a ⚠ can go.
const DESTINATIONS = ['Preguntas', 'Aplicados con la recomendada', 'Bordes'];

// A `|` inside "…", “…” or `…` is content, not a column separator; `\|` is a literal pipe.
// When a quote or a backtick is left open at the end of the line we split again ignoring
// quotes, so a stray quote cannot glue two cells together.
export function splitRow(line) {
  const quoted = splitCells(line, true);
  return (quoted.unclosed ? splitCells(line, false) : quoted).cells.map((c) => c.trim());
}

function splitCells(line, honorQuotes) {
  const row = String(line ?? '').trim();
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

// Every comparison happens on LF text: a Windows checkout reads CRLF. U+2028/U+2029 read as a
// space: the `.` of a regex stops at them, so a long line with one would backtrack on every
// space before it (L1).
function lf(text) {
  return String(text ?? '').replace(/\r/g, '').replace(/[\u2028\u2029]/g, ' ');
}

// A line inside a fenced block is code, never a heading and never a table row.
function codeBlockMask(lines) {
  const mask = new Array(lines.length).fill(false);
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (FENCE.test(trimmed)) { mask[i] = true; fenced = !fenced; continue; }
    mask[i] = fenced;
  }
  return mask;
}

// `| --- | :---: |` — the row that separates the header from the body of a table.
function isSeparatorRow(cells) {
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell));
}

// `## <nombre>` opens a section: its name, without the spaces around it, or null when the line
// opens none. Read by position and not with `/^##\s+(.+?)\s*$/`, whose lazy group backtracks
// quadratically on a long run of spaces. Like that regex, `##` followed by spaces alone opens a
// section with no name only when there are two spaces or more.
function sectionHeading(line) {
  if (!line.startsWith('##')) return null;
  const rest = line.slice(2);
  const spaces = rest.length - rest.trimStart().length;
  if (spaces === 0) return null;
  const name = rest.trim();
  if (name) return name;
  return spaces >= 2 ? '' : null;
}

// `§<ancla> "<texto>"`: a § whose anchor (no spaces) and the spaces after it reach an opening
// quote, then at least one character before the first closing quote. One pass that reads
// the same as `/§\S*\s*["“«][^"”»]+["”»]/`, whose backtracking is quadratic on a long run of §.
function hasQuotedCitation(text) {
  // firstCloseAfter[i]: where the first closing quote after i is, -1 when there is none.
  const firstCloseAfter = new Array(text.length);
  let next = -1;
  for (let i = text.length - 1; i >= 0; i--) {
    firstCloseAfter[i] = next;
    if (CLOSING_QUOTES.has(text[i])) next = i;
  }
  // inAnchor: a § and only non-space characters since. afterAnchor: a §, its anchor, then spaces.
  let inAnchor = false;
  let afterAnchor = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (OPENING_QUOTES.has(ch) && (inAnchor || afterAnchor) && firstCloseAfter[i] > i + 1) return true;
    if (/\s/.test(ch)) {
      afterAnchor = afterAnchor || inAnchor;
      inAnchor = false;
    } else {
      afterAnchor = false;
      if (ch === '§') inAnchor = true;
    }
  }
  return false;
}

// `Preguntas (dos salidas de valor parecido).`: the note runs from its first `(` to the last
// `)`, and goes only when nothing but spaces, periods or semicolons follows it. A `(` after the
// last `)` is in that tail, so it keeps the note. Read by position and not with
// `/\s*\(.*\)[\s.;]*$/`, whose backtracking is quadratic on a long run of spaces or `(`.
function withoutNote(text) {
  const open = text.indexOf('(');
  if (open === -1 || !/^[\s.;]*$/.test(text.slice(text.lastIndexOf(')') + 1))) return text;
  return text.slice(0, open).trimEnd();
}

// The periods and semicolons that close the sentence, read from the end and not with
// `/[.;]+$/`, which backtracks quadratically on a long run of periods that does not end the text.
// The walk stops at `text[-1]`, which is undefined.
function withoutClosingPunctuation(text) {
  let end = text.length;
  while (text[end - 1] === '.' || text[end - 1] === ';') end--;
  return text.slice(0, end);
}

// One matrix cell: the state has to be one of the four, and `cubierto` needs a quoted
// citation of the spec — without one it is not covered, it is a gap.
function checkCell(capability, dimension, state, evidence, errors) {
  const where = `${capability} × ${String(dimension ?? '').trim() || '—'}`;
  const value = String(state ?? '').trim();
  const text = String(evidence ?? '').trim();
  if (!value) { errors.push({ code: 'estado-invalido', where, detail: 'celda sin estado' }); return; }
  if (STATE_COVERED.test(value)) {
    if (!hasQuotedCitation(text)) {
      errors.push({ code: 'cubierto-sin-cita', where, detail: `«${value}» sin cita entre comillas: ${text || '(vacía)'}` });
    }
    return;
  }
  if (STATE_OPEN.test(value) || STATE_SUPPOSITION.test(value) || STATE_NOT_APPLICABLE.test(value)
    || STATE_REFUTED.test(value)) {
    if (!text) errors.push({ code: 'evidencia-vacia', where, detail: `«${value}» sin evidencia` });
    return;
  }
  errors.push({ code: 'estado-invalido', where, detail: `«${value}»` });
}

export function checkMatrix(matrizText) {
  const lines = lf(matrizText).split('\n');
  const mask = codeBlockMask(lines);
  const errors = [];
  const warnings = [];
  const passes = [];
  let capability = null;
  let inPasadas = false;
  let sawCapability = false;

  for (let i = 0; i < lines.length; i++) {
    if (mask[i]) continue;
    const line = lines[i];
    const capMatch = line.match(CAPABILITY_HEADING);
    if (capMatch) {
      capability = `C${capMatch[1]}`;
      inPasadas = false;
      sawCapability = true;
      continue;
    }
    if (sectionHeading(line) !== null) {
      capability = null;
      inPasadas = PASADAS_HEADING.test(line);
      continue;
    }
    if (!line.trim().startsWith('|')) continue;
    const cells = splitRow(line);
    if (cells.length === 0 || isSeparatorRow(cells)) continue;
    if (capability) {
      // The header row of the table is not a cell.
      if (/^dimensi[oó]n$/i.test(cells[0] ?? '')) continue;
      checkCell(capability, cells[0], cells[1], cells[2] ?? '', errors);
    } else if (inPasadas) {
      if (/^pasada$/i.test((cells[0] ?? '').trim())) continue;
      passes.push(cells);
    }
  }

  if (!sawCapability) {
    errors.push({ code: 'sin-capacidades', where: '—', detail: 'la matriz no tiene ninguna tabla ## C<n>' });
  }

  // Only the numbered rows are passes; `—` marks the union or the refutation.
  const numbered = passes.filter((cells) => /^\d+$/.test((cells[0] ?? '').trim()));
  if (numbered.length === 0) {
    errors.push({ code: 'sin-pasadas', where: 'Pasadas',
      detail: 'falta la sección ## Pasadas o ninguna fila trae número de pasada' });
  } else {
    // A perspective saturated when its last pass gave 0 findings, so the last row decides.
    const lastByPerspective = new Map();
    for (const cells of numbered) lastByPerspective.set((cells[1] ?? '').trim() || '—', cells);
    for (const [perspective, cells] of lastByPerspective) {
      const fresh = (cells[3] ?? '').trim();
      if (fresh !== '0') {
        errors.push({ code: 'perspectiva-sin-saturar', where: `Pasadas/${perspective}`,
          detail: `la última pasada deja ⚠ nuevos: ${fresh || '(vacío)'}` });
      }
    }
  }

  return { errors, warnings };
}

// The ⚠ of the matrix are the cells whose state is `⚠ P<n>`: for each P, its cells in matrix
// order. A ⚠ named in the evidence is not one: a refuted cell keeps `(refutación) era ⚠ P<n>`
// there, and that P has no annex entry.
function openCellsOfMatrix(matrizText) {
  const lines = lf(matrizText).split('\n');
  const mask = codeBlockMask(lines);
  const open = new Map();
  let capability = null;
  for (let i = 0; i < lines.length; i++) {
    if (mask[i]) continue;
    const line = lines[i];
    const capMatch = line.match(CAPABILITY_HEADING);
    if (capMatch) { capability = `C${capMatch[1]}`; continue; }
    if (sectionHeading(line) !== null) { capability = null; continue; }
    if (!capability || !line.trim().startsWith('|')) continue;
    const cells = splitRow(line);
    if (isSeparatorRow(cells)) continue;
    const state = String(cells[1] ?? '').trim();
    if (!STATE_OPEN.test(state)) continue;
    const id = `P${state.match(/\d+/)[0]}`;
    if (!open.has(id)) open.set(id, []);
    open.get(id).push({ capability, dimension: String(cells[0] ?? '').trim(), evidence: String(cells[2] ?? '').trim() });
  }
  return open;
}

// `CO-3 estado en el navegador` and `CO-3` are the same dimension: its catalog id decides. A
// dimension without one compares by its text, without case, accents or the closing period.
const CATALOG_ID = /^([A-Z]+(?:-[A-Z]+)*-\d+)(?![\w-])/;
function cellKey(capability, dimension) {
  const id = dimension.match(CATALOG_ID);
  const text = id ? id[1] : dimension.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ').replace(/[.\s]+$/, '').trim();
  return `${capability}|${text}`;
}

// `Celdas:` lists `C<n> × <dimensión>` cells of the matrix and `M<n> <estado> × <evento>` cells of
// a state table, separated by `,` or `;`. Only the first kind is in the matrix.
function cellsOfAnnexField(value) {
  const capabilityCells = [];
  const stateCells = [];
  for (const raw of String(value ?? '').split(/[,;]/)) {
    const item = withoutClosingPunctuation(raw.trim()).trim();
    if (!item) continue;
    const match = item.match(/^(C\d+)\s*×\s*(.+)$/);
    if (match) capabilityCells.push({ capability: match[1], dimension: match[2].trim() });
    else stateCells.push(item);
  }
  return { capabilityCells, stateCells };
}

// The annex: one `### P<n> — <título>` per ⚠, with its fields; a repeated P is reported once.
function readAnnex(sections) {
  const findings = new Map();
  const order = [];
  const duplicated = [];
  const annex = firstSection(sections, 'Anexo de hallazgos');
  if (!annex) return { findings, order, duplicated };
  let finding = null;
  for (const line of annex.body) {
    const heading = line.match(ANNEX_HEADING);
    if (heading) {
      const dash = line.indexOf('—');
      finding = { id: `P${heading[1]}`, title: dash === -1 ? '' : line.slice(dash + 1).trim(), fields: new Map() };
      if (findings.has(finding.id)) duplicated.push(finding.id);
      else { findings.set(finding.id, finding); order.push(finding.id); }
      continue;
    }
    if (!finding) continue;
    const field = line.match(ANNEX_FIELD);
    if (field) finding.fields.set(field[1].trim(), field[2].trim());
  }
  return { findings, order, duplicated };
}

function sectionsOf(text) {
  const lines = lf(text).split('\n');
  return readSections(lines, codeBlockMask(lines));
}

// What `Review revisor bloques` checks against every option: for each P of the annex, every cell
// it joins, with the evidence that says what that cell asks. A state-table cell has its evidence
// in the table, so it comes with `evidence: null`.
// Step 5 runs it with the matrix alone: the walkthrough is written in step 6, and the cells of a
// state table live in its annex, so without it only the matrix cells are listed.
export function casesOfFindings(matrizText, recorridoText = null) {
  const open = openCellsOfMatrix(matrizText);
  if (recorridoText === null || recorridoText === undefined) {
    return [...open].map(([id, cells]) => ({
      id,
      title: '',
      cells: cells.map((c) => ({ where: `${c.capability} × ${c.dimension}`, evidence: c.evidence })),
    }));
  }
  const { findings, order } = readAnnex(sectionsOf(recorridoText));
  return order.map((id) => {
    const { title, fields } = findings.get(id);
    const cells = (open.get(id) ?? []).map((c) => ({ where: `${c.capability} × ${c.dimension}`, evidence: c.evidence }));
    for (const item of cellsOfAnnexField(fields.get('Celdas')).stateCells) cells.push({ where: item, evidence: null });
    return { id, title, cells };
  });
}

// Every `## ` heading outside a code block, with the lines under it.
function readSections(lines, mask) {
  const sections = [];
  let current = null;
  for (let i = 0; i < lines.length; i++) {
    const heading = mask[i] ? null : sectionHeading(lines[i]);
    if (heading !== null) {
      current = { name: heading, body: [], at: i + 1 };
      sections.push(current);
      continue;
    }
    if (current) current.body.push(mask[i] ? '' : lines[i]);
  }
  return sections;
}

function firstSection(sections, name) {
  return sections.find((section) => section.name === name);
}

// A plan risk is RP<n>; R<n> / R<n>.<m> are walkthrough ids, so an old-style risk id clashes with them.
const OLD_RISK = /^[-*]\s+\*\*(R\d+(?:\.\d+)*)\*\*/;
// The shape of a plan risk, the same literal as check-cobertura.mjs.
const RISK_LINE = /^[-*]\s+\*\*RP(\d+)\*\*(?:\s+\(si\s+(P\d+)-([a-z])\))?/i;
// A line that opens like a risk line but does not have the shape `RISK_LINE`, or that names a
// second `RP<n>` in its head, names a risk nobody reads: an error.
const RISK_LIKE = /^(?:[-*]|\d+\.)\s+\**\s*RP(\d+)\b/i;
const RISK_REF = /\bRP(\d+)\b/g;

// The head of a risk line: what comes before its first `—` or its first `:`, whichever comes
// first (no space required around them); the whole line when it has neither.
function riskHead(line) {
  const dash = line.indexOf('—');
  const colon = line.indexOf(':');
  const end = Math.min(dash === -1 ? line.length : dash, colon === -1 ? line.length : colon);
  return line.slice(0, end);
}

export function checkWalkthrough(recorridoText, matrizText = '') {
  const lines = lf(recorridoText).split('\n');
  const mask = codeBlockMask(lines);
  const sections = readSections(lines, mask);
  const errors = [];
  const warnings = [];

  let highest = -1;
  for (const section of sections) {
    if (!WALKTHROUGH_SECTIONS.includes(section.name)) continue;
    const index = WALKTHROUGH_SECTIONS.indexOf(section.name);
    if (index < highest) {
      errors.push({ code: 'seccion-desordenada', where: section.name,
        detail: `«${section.name}» va después de «${WALKTHROUGH_SECTIONS[highest]}»` });
    } else {
      highest = index;
    }
  }
  for (const name of WALKTHROUGH_SECTIONS) {
    if (!firstSection(sections, name)) {
      errors.push({ code: 'seccion-faltante', where: name, detail: `falta la sección ## ${name}` });
    }
  }
  for (const section of sections) {
    if (!WALKTHROUGH_SECTIONS.includes(section.name)) continue;
    if (!section.body.some((line) => line.trim() !== '')) {
      errors.push({ code: 'seccion-vacia', where: section.name, detail: `## ${section.name} no tiene ninguna línea` });
    }
  }

  const risks = firstSection(sections, 'Riesgos para el plan');
  for (const line of risks ? risks.body : []) {
    const old = OLD_RISK.exec(line);
    if (old) errors.push({ code: 'riesgo-id-viejo', where: old[1], detail: `${old[1]}: el id de un riesgo es RP<n>` });
    // Tested on the line without trimming: an indented sub-bullet is prose, not a risk.
    const like = RISK_LIKE.exec(line);
    if (!like) continue;
    const id = `RP${like[1]}`;
    const head = riskHead(line);
    const foreign = [...head.matchAll(RISK_REF)].some((m) => `RP${m[1]}` !== id);
    if (!RISK_LINE.test(line) || foreign) {
      errors.push({ code: 'riesgo-mal-escrito', where: id,
        detail: `${id}: la línea no tiene la forma "- **${id}** — …" o "- **${id}** (si P<k>-<letra>) — …": ${line.trim()}` });
    }
  }

  // The annex: one `### P<n> — <título>` per ⚠, with every field of the format.
  const { findings, order, duplicated } = readAnnex(sections);
  for (const id of duplicated) {
    errors.push({ code: 'p-duplicado', where: id, detail: `el anexo tiene dos entradas para ${id}` });
  }

  for (const id of order) {
    const { fields } = findings.get(id);
    for (const name of ANNEX_FIELDS) {
      if (!fields.has(name)) errors.push({ code: 'campo-faltante', where: id, detail: `${id}: ${name}` });
    }
    // The set of fields is closed: an option lives in the blocks, never in the annex.
    for (const name of fields.keys()) {
      if (!ANNEX_FIELDS.includes(name)) errors.push({ code: 'campo-desconocido', where: id, detail: `${id}: ${name}` });
    }
    // Severity is an instruction, not a description: only two values move a finding.
    // The field being present with an empty value is not the same as being absent: an empty
    // `Gravedad:` decides nothing, so it is invalid, and `campo-faltante` stays for absence.
    const rawSeverity = (fields.get('Gravedad') ?? '').trim();
    let severity = null;
    if (fields.has('Gravedad')) {
      if (/^bloqueante/i.test(rawSeverity)) severity = 'bloqueante';
      else if (/^borde/i.test(rawSeverity)) severity = 'borde';
      else errors.push({ code: 'gravedad-invalida', where: id, detail: rawSeverity });
    }
    const rawDestination = (fields.get('Va a') ?? '').trim();
    let destination = null;
    if (fields.has('Va a')) {
      // `Preguntas (dos salidas de valor parecido).` is the form of the format: the note is
      // dropped, and so is the period that closes the sentence after it.
      const normalized = withoutClosingPunctuation(withoutNote(rawDestination)).trim();
      if (DESTINATIONS.includes(normalized)) destination = normalized;
      else errors.push({ code: 'destino-invalido', where: id, detail: rawDestination });
    }
    // A borde that asks a question, or a bloqueante filed as a borde, is the wrong place.
    if (severity === 'borde' && destination && destination !== 'Bordes') {
      errors.push({ code: 'destino-por-gravedad', where: id, detail: `borde con Va a: ${destination}` });
    }
    if (severity === 'bloqueante' && destination === 'Bordes') {
      errors.push({ code: 'destino-por-gravedad', where: id, detail: 'bloqueante con Va a: Bordes' });
    }
    findings.get(id).severity = severity;
    findings.get(id).destination = destination;
  }

  // Where each ⚠ ended up.
  const destinations = new Map();
  const addDestination = (name, id) => {
    if (!destinations.has(name)) destinations.set(name, new Set());
    destinations.get(name).add(id);
  };
  const questions = firstSection(sections, 'Preguntas');
  if (questions) {
    for (const line of questions.body) {
      const match = line.trim().match(/^\*\*P(\d+)\b/);
      if (match) addDestination('Preguntas', `P${match[1]}`);
    }
  }
  for (const name of ['Aplicados con la recomendada', 'Bordes']) {
    const section = firstSection(sections, name);
    if (!section) continue;
    for (const line of section.body) {
      const match = line.trim().match(/^[-*]\s+\*\*P(\d+)\*\*/);
      if (match) addDestination(name, `P${match[1]}`);
    }
  }

  for (const [name, ids] of destinations) {
    for (const id of ids) {
      if (!findings.has(id)) {
        errors.push({ code: 'p-sin-anexo', where: id, detail: `${id} está en «${name}» y no en el anexo` });
      }
    }
  }
  for (const id of order) {
    const listed = [...destinations].filter(([, ids]) => ids.has(id)).map(([name]) => name);
    if (listed.length === 0) {
      errors.push({ code: 'p-sin-destino', where: id,
        detail: `${id} no está en Preguntas, Aplicados con la recomendada ni Bordes` });
    } else if (listed.length > 1) {
      errors.push({ code: 'p-en-dos-destinos', where: id, detail: `${id} está en ${listed.join(' y ')}` });
    } else {
      const { destination } = findings.get(id);
      if (destination && destination !== listed[0]) {
        errors.push({ code: 'destino-no-coincide', where: id,
          detail: `Va a: ${destination} pero está en ${listed[0]}` });
      }
    }
  }

  // With the matrix at hand the numbering has to match on both sides.
  if (String(matrizText ?? '').trim()) {
    const inMatrix = openCellsOfMatrix(matrizText);
    for (const id of inMatrix.keys()) {
      if (!findings.has(id)) {
        errors.push({ code: 'p-de-matriz-sin-anexo', where: id, detail: `la matriz tiene ⚠ ${id} y el anexo no` });
      }
    }
    for (const id of order) {
      if (!inMatrix.has(id)) {
        warnings.push({ code: 'p-sin-celda', where: id, detail: `${id} no tiene celda ⚠ en la matriz` });
        continue;
      }
      // `Celdas` lists exactly the matrix cells of the P: a cell left out is a case no option answers.
      const matrixCells = inMatrix.get(id);
      const { capabilityCells } = cellsOfAnnexField(findings.get(id).fields.get('Celdas'));
      const listed = new Set(capabilityCells.map((c) => cellKey(c.capability, c.dimension)));
      const inCells = new Set(matrixCells.map((c) => cellKey(c.capability, c.dimension)));
      const missing = matrixCells.filter((c) => !listed.has(cellKey(c.capability, c.dimension)));
      const extra = capabilityCells.filter((c) => !inCells.has(cellKey(c.capability, c.dimension)));
      const parts = [];
      if (missing.length) parts.push(`faltan en Celdas: ${missing.map((c) => `${c.capability} × ${c.dimension}`).join(', ')}`);
      if (extra.length) parts.push(`sobran en Celdas: ${extra.map((c) => `${c.capability} × ${c.dimension}`).join(', ')}`);
      if (parts.length) errors.push({ code: 'celdas-distintas', where: id, detail: parts.join('; ') });
    }
  }

  return { errors, warnings };
}

// Reads a file as LF text; an unreadable file is a usage error, not a finding.
function readText(file) {
  try {
    return lf(fs.readFileSync(file, 'utf8'));
  } catch {
    console.error(`no se pudo leer ${file}`);
    process.exit(2);
  }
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

const USAGE = 'uso: node check-matriz.mjs <matriz.md> [<recorrido.md>] | --casos <matriz.md> [<recorrido.md>]';

if (isRunDirectly(import.meta.url) && process.argv[2] === '--casos') {
  const paths = process.argv.slice(3);
  if (paths.length < 1 || paths.length > 2) { console.error(USAGE); process.exit(2); }
  const [matrixPath, walkthroughPath] = paths;
  const cases = walkthroughPath === undefined
    ? casesOfFindings(readText(matrixPath))
    : casesOfFindings(readText(matrixPath), readText(walkthroughPath));
  for (const finding of cases) {
    console.log(finding.title ? `${finding.id} — ${finding.title}` : finding.id);
    for (const cell of finding.cells) {
      console.log(`  ${cell.where}: ${cell.evidence ?? '(celda de una tabla de estado)'}`);
    }
  }
  console.log(`${cases.length} hallazgos · ${cases.reduce((sum, f) => sum + f.cells.length, 0)} casos`);
  process.exit(0);
}

if (isRunDirectly(import.meta.url)) {
  const [matrixPath, walkthroughPath] = process.argv.slice(2);
  if (!matrixPath) { console.error(USAGE); process.exit(2); }
  const matrixText = readText(matrixPath);
  const result = checkMatrix(matrixText);
  if (walkthroughPath) {
    const walk = checkWalkthrough(readText(walkthroughPath), matrixText);
    result.errors.push(...walk.errors);
    result.warnings.push(...walk.warnings);
  }
  for (const e of result.errors) console.log(`ERROR ${e.code} ${e.where}: ${e.detail}`);
  for (const w of result.warnings) console.log(`aviso ${w.code} ${w.where}: ${w.detail}`);
  console.log(`${result.errors.length} errores · ${result.warnings.length} avisos`);
  process.exit(result.errors.length ? 1 : 0);
}
