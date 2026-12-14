// Pastes the option the user chose into a spec, without anybody rewriting it.
// The reviewer writes the exact text of every option of each surviving ⚠ before asking
// the user, so the spec after the answers is a mechanical paste: the patch redacted by
// hand is what created most of the late findings. `--check` proves afterwards that the
// spec is exactly what was applied, so no reviewer runs again after the answers.
// The blocks file holds, per P, one section per option with `Modo:`, `Antes:` and
// `Después:` fenced with `~~~text`, so the pasted text may bring ``` of its own.
// Usage:
//   node aplicar-bloques.mjs <spec.md> <bloques.md> [--elegir P1=b,P3=c] [--escribir]
//   node aplicar-bloques.mjs --check <spec.md> <bloques.md>
//   node aplicar-bloques.mjs --probar <spec.md> <bloques.md> [<recorrido.md>]
// Exit code 1 on findings, 2 on bad usage or an unreadable/unwritable file.
// With the walkthrough, --probar also warns on stderr, one line per question, when a question of
// ## Preguntas does not offer the "Fuera de alcance" answer; the warning never changes the exit.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { checkMachines } from './check-estados.mjs';

// Header of the blocks file: the spec they were reviewed against and its hash.
const SPEC_HEADER = /^Spec:\s*`([^`]*)`\s*·\s*sha256:\s*`([0-9a-fA-F]{64})`\s*$/;
const FINDING_HEADING = /^##\s+P(\d+)\s*$/;
const OPTION_HEADING = /^###\s+P(\d+)-([A-Za-z])\b(.*)$/;
const EDIT_HEADING = /^####\s+Edici[oó]n\s+(\d+)\s*$/i;
const MODE_LINE = /^Modo:\s*(.*)$/;
const BEFORE_LINE = /^Antes:\s*$/i;
const AFTER_LINE = /^Después:\s*$/i;
const RECOMMENDED = /\(\s*recomendada\s*\)/i;
const OUT_OF_SCOPE = /\(\s*fuera de alcance\s*\)/i;
const MODES = new Set(['reemplaza', 'agrega-despues']);
const FENCE_OPEN = /^~~~text\s*$/;
// A fence closes only with a line that is exactly this: anything else is content.
const FENCE_CLOSE = '~~~';

// CRLF checkouts are a Windows habit, not a difference: every comparison runs on LF.
function toLf(text) {
  return String(text ?? '').replace(/\r/g, '');
}

// Only what is parsed reads U+2028/U+2029 as a space: the `.` of a regex stops at them, so a long
// line with one would backtrack on every space before it (L1). Text pasted into the spec keeps them.
const withPlainSeparators = (line) => line.replace(/[\u2028\u2029]/g, ' ');

export function sha256Lf(text) {
  return crypto.createHash('sha256').update(toLf(text), 'utf8').digest('hex');
}

// An anchor is quoted back in a finding, in one line.
function describe(text) {
  const flat = toLf(text).replace(/\s+/g, ' ').trim();
  return flat.length > 60 ? `${flat.slice(0, 60)}…` : flat;
}

const pNumber = (id) => Number(String(id).replace(/^P/, '')) || 0;

// The line of an index, 1-based, for the dry run.
function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === '\n') line++;
  return line;
}

export function parseBlocks(text) {
  const lines = toLf(text).split('\n');
  const findings = new Map();
  const errors = [];
  const issue = (code, where, detail) => errors.push({ code, where, detail });

  const header = lines.find((line) => SPEC_HEADER.test(line));
  const headerMatch = header ? SPEC_HEADER.exec(header) : null;
  if (!headerMatch) {
    issue('formato', '1', 'falta la línea "Spec: `<ruta>` · sha256: `<64 hex>`"');
  }
  const specPath = headerMatch ? headerMatch[1] : '';
  const specSha = headerMatch ? headerMatch[2].toLowerCase() : '';

  let option = null;
  let edit = null;
  let target = null;
  let fenceLine = 0;
  let buffer = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const at = String(i + 1);

    // Inside a fence every line is content until the closing one.
    if (target) {
      if (line === FENCE_CLOSE) {
        if (target === 'before') edit.before = buffer.join('\n');
        else edit.after = buffer.join('\n');
        target = null;
        buffer = [];
      } else {
        buffer.push(line);
      }
      i++;
      continue;
    }

    if (FINDING_HEADING.test(line)) {
      option = null;
      edit = null;
      i++;
      continue;
    }

    const optionMatch = OPTION_HEADING.exec(withPlainSeparators(line));
    if (optionMatch) {
      const key = `P${optionMatch[1]}`;
      const letter = optionMatch[2].toLowerCase();
      const tag = optionMatch[3] ?? '';
      const recommended = RECOMMENDED.test(tag);
      const options = findings.get(key) ?? new Map();
      findings.set(key, options);
      // Two recommended options leave the default of that P undefined.
      if (recommended && [...options.values()].some((o) => o.recommended)) {
        issue('dos-recomendadas', key, 'más de una opción (recomendada) en el mismo P');
      }
      option = { recommended, outOfScope: OUT_OF_SCOPE.test(tag), edits: [] };
      options.set(letter, option);
      edit = null;
      i++;
      continue;
    }

    const editMatch = EDIT_HEADING.exec(line);
    if (editMatch) {
      if (!option) {
        issue('formato', at, 'edición fuera de una opción ### P<n>-<letra>');
        i++;
        continue;
      }
      edit = { mode: '', before: null, after: null, number: Number(editMatch[1]) };
      option.edits.push(edit);
      i++;
      continue;
    }

    const modeMatch = MODE_LINE.exec(withPlainSeparators(line));
    if (modeMatch) {
      if (!edit) {
        issue('formato', at, 'línea "Modo:" fuera de una edición');
        i++;
        continue;
      }
      const value = modeMatch[1].trim().toLowerCase();
      if (!MODES.has(value)) issue('formato', at, `modo desconocido "${modeMatch[1].trim()}"`);
      edit.mode = value;
      i++;
      continue;
    }

    const beforeLine = BEFORE_LINE.test(line);
    if (beforeLine || AFTER_LINE.test(line)) {
      const name = beforeLine ? 'Antes' : 'Después';
      if (!edit) {
        issue('formato', at, `"${name}:" fuera de una edición`);
        i++;
        continue;
      }
      const fence = lines[i + 1];
      if (fence === undefined || !FENCE_OPEN.test(fence)) {
        issue('formato', at, `"${name}:" sin la valla ~~~text`);
        i++;
        continue;
      }
      target = beforeLine ? 'before' : 'after';
      fenceLine = i + 2;
      buffer = [];
      i += 2;
      continue;
    }

    i++;
  }

  // A fence left open swallows the rest of the file: say where it opened.
  if (target) issue('formato', String(fenceLine), 'valla ~~~text sin cerrar');

  for (const [key, options] of findings) {
    for (const [letter, opt] of options) {
      if (opt.edits.length === 0) {
        issue('bloque-sin-ediciones', `${key}-${letter}`, 'la opción no tiene ninguna #### Edición');
      }
      for (const e of opt.edits) {
        if (e.before === null) issue('formato', `${key}-${letter}`, `la edición ${e.number} no tiene "Antes:"`);
        if (e.after === null) issue('formato', `${key}-${letter}`, `la edición ${e.number} no tiene "Después:"`);
        // Without a mode the edit would be applied as a replacement by accident.
        if (!e.mode) issue('formato', `${key}-${letter}`, `la edición ${e.number} no tiene "Modo:"`);
      }
    }
  }

  return { specPath, specSha, findings, errors };
}

const CHOICE_PIECE = /^\s*P(\d+)\s*=\s*([A-Za-z])\s*$/;

// A piece that is not P<n>=<letter> would be dropped by parseChoices and the recommended
// option applied in its place: the CLI refuses it instead of pasting what was not chosen.
function choicesAreWellFormed(arg) {
  const seen = new Set();
  return String(arg).split(',').every((piece) => {
    const match = CHOICE_PIECE.exec(piece);
    if (!match || seen.has(match[1])) return false;
    seen.add(match[1]);
    return true;
  });
}

export function parseChoices(arg) {
  const choices = new Map();
  for (const piece of String(arg ?? '').split(',')) {
    const match = CHOICE_PIECE.exec(piece);
    if (match) choices.set(`P${match[1]}`, match[2].toLowerCase());
  }
  return choices;
}

export function planEdits(specText, blocks, choices) {
  const spec = toLf(specText);
  const errors = [];
  const edits = [];
  const chosen = {};
  const issue = (code, where, detail) => errors.push({ code, where, detail });

  // The blocks were reviewed against one version of the spec: another one is not ours.
  if (sha256Lf(spec) !== blocks.specSha) {
    issue('spec-cambiado', blocks.specPath || '—', 'el sha256 del spec no es el del encabezado de los bloques');
    return { edits, chosen, errors };
  }

  const pick = new Map();
  for (const [key, options] of blocks.findings) {
    const explicit = choices?.get(key);
    if (explicit !== undefined) {
      if (!options.has(explicit)) {
        issue('opcion-inexistente', key, `la opción "${explicit}" no existe`);
        continue;
      }
      pick.set(key, explicit);
      continue;
    }
    const recommended = [...options.entries()].find(([, option]) => option.recommended);
    if (!recommended) {
      issue('sin-eleccion', key, 'no hay elección y la pregunta no tiene opción (recomendada)');
      continue;
    }
    pick.set(key, recommended[0]);
  }
  for (const key of choices?.keys() ?? []) {
    if (!blocks.findings.has(key)) issue('p-inexistente', key, 'los bloques no tienen esa pregunta');
  }

  // Anchors are always searched in the original spec: an edit never sees the previous one.
  const resolved = [];
  for (const [key, letter] of [...pick.entries()].sort((a, b) => pNumber(a[0]) - pNumber(b[0]))) {
    chosen[key] = letter;
    const option = blocks.findings.get(key).get(letter);
    for (const e of option.edits) {
      // parseBlocks already reported the edit without "Antes:", and indexOf(null) would look for "null".
      if (e.before === null) continue;
      const start = spec.indexOf(e.before);
      if (start === -1) {
        issue('ancla-no-encontrada', `${key}-${letter}`, `"${describe(e.before)}" no está en el spec`);
        continue;
      }
      if (spec.indexOf(e.before, start + 1) !== -1) {
        issue('ancla-repetida', `${key}-${letter}`, `"${describe(e.before)}" está más de una vez en el spec`);
        continue;
      }
      const end = start + e.before.length;
      // Adding needs a line end to hang the new line from, or the pasted text splits a line.
      const atLineEnd = end === spec.length || spec[end] === '\n' || e.before.endsWith('\n');
      if (e.mode === 'agrega-despues' && !atLineEnd) {
        issue('agrega-sin-fin-de-linea', `${key}-${letter}`, `"${describe(e.before)}" no termina en fin de línea`);
        continue;
      }
      resolved.push({
        finding: key,
        option: letter,
        index: e.number,
        mode: e.mode,
        start,
        end,
        insert: e.after,
      });
    }
  }

  // Additions never erase, so two of them on the same anchor are fine; a replacement
  // that crosses or touches any other anchor would move text it never read.
  for (let a = 0; a < resolved.length; a++) {
    for (let b = a + 1; b < resolved.length; b++) {
      const x = resolved[a];
      const y = resolved[b];
      if (x.mode !== 'reemplaza' && y.mode !== 'reemplaza') continue;
      const crosses = x.start < y.end && y.start < x.end;
      const touches = x.end === y.start || y.end === x.start;
      if (crosses || touches) {
        issue('ediciones-solapadas', `${x.finding}-${x.option}`, `se cruza con ${y.finding}-${y.option}`);
      }
    }
  }

  return { edits: resolved, chosen, errors };
}

export function applyEdits(specText, edits) {
  const spec = toLf(specText);
  const insertions = new Map();
  const ops = [];

  for (const e of edits ?? []) {
    if (e.mode !== 'agrega-despues') {
      ops.push({ start: e.start, end: e.end, text: e.insert });
      continue;
    }
    const list = insertions.get(e.end) ?? [];
    list.push(e);
    insertions.set(e.end, list);
  }

  // Additions that land on the same point go together, P1 before P2 and by edit number.
  // An anchor that keeps its own newline ends at the start of the next line: there the
  // new text owns the line and the newline goes after it, or the next line would glue.
  for (const [point, list] of insertions) {
    const ordered = [...list].sort((a, b) => pNumber(a.finding) - pNumber(b.finding) || a.index - b.index);
    const lines = ordered.map((e) => e.insert).join('\n');
    const atLineStart = point === 0 || spec[point - 1] === '\n';
    ops.push({ start: point, end: point, text: atLineStart ? `${lines}\n` : `\n${lines}` });
  }

  // From the highest point down, so the offsets of the pending ones still hold.
  ops.sort((a, b) => b.start - a.start);
  let out = spec;
  for (const op of ops) out = out.slice(0, op.start) + op.text + out.slice(op.end);
  return out;
}

export function checkApplied(specText, blocks, record) {
  const spec = toLf(specText);
  const errors = [];
  const issue = (code, where, detail) => errors.push({ code, where, detail });

  if (!record) {
    issue('sin-registro', '—', 'falta el registro de la aplicación (.aplicado.json)');
    return { errors };
  }
  // Any later hand edit moves the spec away from what was applied: the scope is frozen.
  if (sha256Lf(spec) !== record.specShaAfter) {
    issue('spec-editado-a-mano', 'spec', 'el spec no es el que quedó después de aplicar');
  }
  for (const [key, letter] of Object.entries(record.choices ?? {})) {
    const option = blocks.findings.get(key)?.get(letter);
    if (!option) {
      issue('opcion-inexistente', key, `el registro eligió "${letter}", que no está en los bloques`);
      continue;
    }
    for (const e of option.edits) {
      if (!spec.includes(toLf(e.after))) {
        issue('no-aplicado', `${key}-${letter}`, `"${describe(e.after)}" no está en el spec`);
      }
    }
  }
  return { errors };
}

// The user answers with the letters of `## Preguntas`; the script pastes the block with that
// letter. Read only to match the two, never to choose: the choice still arrives by --elegir.
const QUESTIONS_HEADING = /^##\s+Preguntas\s*$/;
const SECTION_HEADING = /^##\s/;
const FENCE_LINE = /^(`{3,}|~{3,})/;
const QUESTION_HEADING = /^\*\*P(\d+)\b/;
const QUESTION_OPTION = /^-\s+([A-Za-z])\)\s*(.*)$/;
const OUT_OF_SCOPE_OPTION = /^fuera de alcance\b/i;

// Null when the file has no `## Preguntas`: a wrong file (the terreno, say) lists no letter
// and would pass the check without matching anything.
export function parseQuestions(recorridoText) {
  const questions = new Map();
  let found = false;
  let inside = false;
  let fenced = false;
  let current = null;
  for (const raw of withPlainSeparators(toLf(recorridoText)).split('\n')) {
    const line = raw.trim();
    // A `## x` or `- a)` inside a fenced block is an example, not part of the walkthrough.
    if (FENCE_LINE.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    if (SECTION_HEADING.test(raw)) {
      // Only the first `## Preguntas` is the one the user reads.
      if (inside) break;
      inside = QUESTIONS_HEADING.test(raw);
      if (inside) found = true;
      continue;
    }
    if (!inside) continue;
    const heading = QUESTION_HEADING.exec(line);
    if (heading) {
      current = new Map();
      questions.set(`P${heading[1]}`, current);
      continue;
    }
    const listed = current ? QUESTION_OPTION.exec(line) : null;
    // `**Fuera de alcance**` is the same answer as the bare text.
    const text = listed?.[2].replace(/[*_]/g, '');
    if (listed) current.set(listed[1].toLowerCase(), { outOfScope: OUT_OF_SCOPE_OPTION.test(text) });
  }
  return found ? questions : null;
}

const letterList = (letters) => [...letters].sort().join(', ');

// A letter of `## Preguntas` that points to another block pastes what the user did not pick,
// with exit 0: the letters, the out-of-scope option and the recommended one must match.
export function checkLetters(questions, blocks) {
  const errors = [];
  const issue = (code, where, detail) => errors.push({ code, where, detail });
  if (!questions) issue('sin-preguntas', 'recorrido', 'el recorrido no tiene la sección ## Preguntas');
  for (const [key, listedOptions] of questions ?? []) {
    const options = blocks.findings.get(key);
    if (!options) {
      issue('pregunta-sin-bloques', key, 'la pregunta no tiene bloques ### P<n>-<letra>');
      continue;
    }
    const asked = letterList(listedOptions.keys());
    const written = letterList(options.keys());
    if (asked !== written) {
      issue('letras-desalineadas', key, `Preguntas: ${asked || '—'} · bloques: ${written}`);
      continue;
    }
    for (const [letter, listed] of listedOptions) {
      if (listed.outOfScope !== options.get(letter).outOfScope) {
        issue('fuera-de-alcance-desalineada', `${key}-${letter}`,
          listed.outOfScope
            ? 'en Preguntas es "Fuera de alcance" y el bloque no lleva (fuera de alcance)'
            : 'el bloque lleva (fuera de alcance) y en Preguntas no lo es');
      }
    }
  }
  for (const [key, options] of blocks.findings) {
    const recommended = [...options.entries()].find(([, option]) => option.recommended);
    if (recommended && recommended[0] !== 'a') {
      issue('recomendada-no-es-a', key, `la (recomendada) es la ${recommended[0]}, no la a`);
    }
  }
  return { errors };
}

// SKILL.md asks every question of ## Preguntas to offer the way out; formato.md keeps it optional in
// Aplicados and Bordes. A missing one is a warning for the reviewer, not an error: the letters still
// line up and the paste is right. Ordered as ## Preguntas lists them.
export function questionsWithoutOutOfScope(questions) {
  const missing = [];
  for (const [key, options] of questions ?? []) {
    if (![...options.values()].some((option) => option.outOfScope)) missing.push(key);
  }
  return missing;
}

// `- **S5** — <text>` defines a supuesto in the spec, in a block and in ## Supuestos.
const SUPPOSITION_LINE = /^\s*-\s+\*\*S(\d+)\*\*\s+—\s+(.*\S)\s*$/;
const SUPPOSITIONS_HEADING = /^##\s+Supuestos\s*$/;

// The text that says what the supuesto is: a closing note in parentheses and the final period
// do not count, so the walkthrough may say where it came from.
function suppositionCore(text) {
  let core = text.trim();
  if (core.endsWith(')') || core.endsWith(').')) {
    const open = core.lastIndexOf('(');
    if (open > 0) core = core.slice(0, open);
  }
  return core.replace(/[\s.;]+$/, '').replace(/\s+/g, ' ');
}

function suppositionsOf(text, { onlyUnder } = {}) {
  const found = new Map();
  let fenced = false;
  let inside = !onlyUnder;
  for (const line of toLf(text).split('\n')) {
    if (FENCE_LINE.test(line.trim())) { fenced = !fenced; continue; }
    if (fenced) continue;
    if (onlyUnder && SECTION_HEADING.test(line)) { inside = onlyUnder.test(line); continue; }
    if (!inside) continue;
    const match = SUPPOSITION_LINE.exec(line);
    if (match && !found.has(`S${match[1]}`)) found.set(`S${match[1]}`, match[2]);
  }
  return found;
}

// A supuesto a block pastes keeps one number from the matrix to the applied spec: the same S in
// ## Supuestos of the walkthrough, saying the same, and a number the spec does not use yet.
// Without it a block S5 lands on top of the S5 the matrix already gave to something else.
// Step 5 probes before the walkthrough exists: with no walkthrough only the spec is compared.
export function checkSuppositions(specText, blocks, recorridoText = null) {
  const errors = [];
  const inSpec = suppositionsOf(specText);
  const inWalkthrough = recorridoText === null ? null : suppositionsOf(recorridoText, { onlyUnder: SUPPOSITIONS_HEADING });
  for (const [key, options] of blocks.findings) {
    for (const [letter, opt] of options) {
      const where = `${key}-${letter}`;
      const seen = new Set();
      for (const e of opt.edits) {
        const before = suppositionsOf(e.before ?? '');
        for (const [id, text] of suppositionsOf(e.after ?? '')) {
          if (before.has(id) || seen.has(id)) continue;
          seen.add(id);
          if (inSpec.has(id)) {
            errors.push({ code: 'supuesto-del-spec', where, detail: `${id} ya está en el spec` });
            continue;
          }
          if (inWalkthrough === null) continue;
          const listed = inWalkthrough.get(id);
          if (listed === undefined) {
            errors.push({ code: 'supuesto-distinto', where, detail: `${id} no está en ## Supuestos del recorrido` });
          } else if (suppositionCore(listed) !== suppositionCore(text)) {
            errors.push({ code: 'supuesto-distinto', where,
              detail: `${id} del bloque: «${suppositionCore(text)}» · del recorrido: «${suppositionCore(listed)}»` });
          }
        }
      }
    }
  }
  return { errors };
}

// The dry run only proves the recommended options. Each other option is tried on its own, with
// the recommended of every other P, and the result goes through check-estados in memory: an
// anchor broken in option b, or a cell that only fails once pasted, shows up before asking.
export function probeOptions(specText, blocks) {
  const spec = toLf(specText);
  const errors = [];
  const seen = new Set();
  const add = (e) => {
    const key = `${e.code}\u0000${e.where}\u0000${e.detail}`;
    if (seen.has(key)) return;
    seen.add(key);
    errors.push(e);
  };
  // A classic spec keeps its tables in the terreno and fails check-estados on its own: only a
  // spec that passes without the blocks has to keep passing with each of them.
  const statesChecked = checkMachines(spec).errors.length === 0;
  const probes = [{ label: 'recomendadas', choices: new Map() }];
  for (const [key, options] of [...blocks.findings].sort((a, b) => pNumber(a[0]) - pNumber(b[0]))) {
    for (const [letter, option] of options) {
      if (!option.recommended) {
        probes.push({ label: `${key}-${letter}`, choices: new Map([[key, letter]]) });
      }
    }
  }
  // A single option carries the recommended of every other P, so what the recommended ones broke
  // comes back with it: that error is theirs, and only the option's own errors are its own.
  const brokenByRecommended = new Set();
  for (const probe of probes) {
    const plan = planEdits(spec, blocks, probe.choices);
    plan.errors.forEach(add);
    if (plan.errors.length || !statesChecked) continue;
    for (const e of checkMachines(applyEdits(spec, plan.edits)).errors) {
      const detail = `${e.code} ${e.machine}: ${e.detail}`;
      if (probe === probes[0]) brokenByRecommended.add(detail);
      else if (brokenByRecommended.has(detail)) continue;
      add({ code: 'estados-tras-aplicar', where: probe.label, detail });
    }
  }
  // The user may pick two options that are not the recommended ones, and those two can cross
  // each other: an overlap belongs to a pair, so every pair is planned together. Two options of
  // one P are never picked together, and what a single probe already said is not repeated.
  // check-estados does not run on pairs: there are too many of them.
  const others = probes.slice(1);
  let pairs = 0;
  for (let i = 0; i < others.length; i++) {
    for (let j = i + 1; j < others.length; j++) {
      const choices = new Map([...others[i].choices, ...others[j].choices]);
      if (choices.size < 2) continue;
      pairs++;
      planEdits(spec, blocks, choices).errors.forEach(add);
    }
  }
  return { probes: probes.length + pairs, statesChecked, errors };
}

// Reads a file as raw text; an unreadable file is a usage error, not a finding.
function readRaw(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    console.error(`no se pudo leer ${file}`);
    process.exit(2);
  }
}

function recordPathFor(blocksPath) {
  const base = path.basename(blocksPath).replace(/\.md$/i, '');
  return path.join(path.dirname(blocksPath), `${base}.aplicado.json`);
}

function report(errors) {
  for (const e of errors) console.log(`ERROR ${e.code} ${e.where}: ${e.detail}`);
}

// Writes the spec and its record together or not at all: a spec without the record
// could not be checked afterwards.
function writeResult(specPath, specText, originalSpec, jsonPath, record) {
  const suffix = `${process.pid}-${Date.now()}`;
  // Each temp file lives next to its target: a rename across volumes fails with EXDEV, and the
  // spec and the blocks (where the record goes) can sit on different disks.
  const specTmp = path.join(path.dirname(specPath), `.${path.basename(specPath)}.${suffix}.tmp`);
  const jsonTmp = path.join(path.dirname(jsonPath), `.${path.basename(jsonPath)}.${suffix}.tmp`);
  const cleanup = () => {
    for (const file of [specTmp, jsonTmp]) {
      try {
        fs.unlinkSync(file);
      } catch {
        /* nothing to clean */
      }
    }
  };
  let failed = specPath;
  try {
    fs.writeFileSync(specTmp, specText);
    fs.writeFileSync(jsonTmp, `${JSON.stringify(record, null, 2)}\n`);
    fs.renameSync(specTmp, specPath);
    failed = jsonPath;
    fs.renameSync(jsonTmp, jsonPath);
  } catch {
    if (failed === jsonPath) fs.writeFileSync(specPath, originalSpec);
    cleanup();
    console.error(`no se pudo escribir ${failed}`);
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

if (isRunDirectly(import.meta.url)) {
  const args = process.argv.slice(2);
  let check = false;
  let probe = false;
  let write = false;
  let chooseArg;
  let choiceFlags = 0;
  const paths = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--check') check = true;
    else if (arg === '--probar') probe = true;
    else if (arg === '--escribir') write = true;
    else if (arg === '--elegir') {
      choiceFlags++;
      chooseArg = args[++i] ?? '';
    } else if (arg.startsWith('--elegir=')) {
      choiceFlags++;
      chooseArg = arg.slice('--elegir='.length);
    } else paths.push(arg);
  }
  const [specPath, blocksPath, recorridoPath] = paths;
  // Anything the loop does not know lands in paths: an extra entry is a mistyped flag or a split
  // --elegir, and ignoring it would paste the recommended option instead of the chosen one.
  if (probe ? paths.length < 2 || paths.length > 3 : paths.length !== 2) {
    console.error('uso: node aplicar-bloques.mjs <spec.md> <bloques.md> [--elegir P1=b] [--escribir]');
    console.error('       node aplicar-bloques.mjs --check <spec.md> <bloques.md>');
    console.error('       node aplicar-bloques.mjs --probar <spec.md> <bloques.md> [<recorrido.md>]');
    process.exit(2);
  }
  // --probar never writes and tries every option: a choice or a write would mean another mode.
  if (probe && (check || write || choiceFlags > 0)) {
    console.error('--probar va solo: no se combina con --check, --elegir ni --escribir');
    process.exit(2);
  }

  // A second --elegir would silently replace the first, and the choices it held would fall back
  // to the recommended option.
  if (choiceFlags > 1) {
    console.error('--elegir va una sola vez, con todas las elecciones juntas (forma: P1=b,P3=c)');
    process.exit(2);
  }
  if (chooseArg !== undefined && !choicesAreWellFormed(chooseArg)) {
    console.error(`--elegir mal escrito: «${chooseArg}» (forma: P1=b,P3=c)`);
    process.exit(2);
  }

  const specRaw = readRaw(specPath);
  const blocks = parseBlocks(readRaw(blocksPath));
  const crlf = /\r\n/.test(specRaw);

  if (probe) {
    // Without the walkthrough (step 5) the letters and its supuestos wait for step 6.
    const recorridoRaw = recorridoPath === undefined ? null : readRaw(recorridoPath);
    const askedQuestions = recorridoRaw === null ? null : parseQuestions(recorridoRaw);
    const letters = recorridoRaw === null ? { errors: [] } : checkLetters(askedQuestions, blocks);
    const suppositions = checkSuppositions(specRaw, blocks, recorridoRaw);
    const result = probeOptions(specRaw, blocks);
    const errors = [...blocks.errors, ...letters.errors, ...suppositions.errors, ...result.errors];
    report(errors);
    // stderr, not stdout: the dry run's output is read line by line and compared whole by its callers.
    for (const key of questionsWithoutOutOfScope(askedQuestions)) {
      console.error(`aviso pregunta-sin-fuera-de-alcance ${key}: la pregunta no ofrece la opción "Fuera de alcance"`);
    }
    const states = result.statesChecked
      ? 'check-estados en cada una'
      : 'sin check-estados (el spec no sale en 0 solo)';
    const unchecked = recorridoRaw === null ? ' · sin recorrido: letras y supuestos del recorrido sin comprobar' : '';
    console.log(`${result.probes} combinaciones probadas · ${states} · ${errors.length} errores${unchecked}`);
    process.exit(errors.length ? 1 : 0);
  }

  if (check) {
    const jsonPath = recordPathFor(blocksPath);
    let record = null;
    try {
      record = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        console.error(`no se pudo leer ${jsonPath}`);
        process.exit(2);
      }
    }
    const result = checkApplied(specRaw, blocks, record);
    const errors = [...blocks.errors, ...result.errors];
    report(errors);
    console.log(`${errors.length} errores`);
    process.exit(errors.length ? 1 : 0);
  }

  const plan = planEdits(specRaw, blocks, parseChoices(chooseArg));
  const errors = [...blocks.errors, ...plan.errors];
  if (errors.length) {
    report(errors);
    process.exit(1);
  }

  const specLf = toLf(specRaw);
  for (const e of plan.edits) {
    console.log(`${e.finding}-${e.option} edición ${e.index}: ${e.mode} en la línea ${lineOf(specLf, e.start)}`);
  }
  console.log(`${plan.edits.length} ediciones`);
  if (!write) process.exit(0);

  const output = applyEdits(specRaw, plan.edits);
  const finalText = crlf ? output.replace(/\n/g, '\r\n') : output;
  const record = {
    specShaBefore: sha256Lf(specRaw),
    specShaAfter: sha256Lf(finalText),
    choices: plan.chosen,
  };
  writeResult(specPath, finalText, specRaw, recordPathFor(blocksPath), record);
  process.exit(0);
}
