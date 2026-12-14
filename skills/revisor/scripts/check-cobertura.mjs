// Checks that a plan covers an approved walkthrough (recorrido-<slug>.md) without an LLM.
// Every step of the walkthrough (`R1.2`) has to be cited by a phase of the plan and proved by a
// `**Tests de aceptación**` block; every state table (`M1`) of the spec, every applied answer
// and every border (`P4`) has to be proved by one too, and every plan risk (`RP1`) that applies.
// Usage: node check-cobertura.mjs <recorrido.md> <plan.md> [<spec-o-terreno.md>] [--escribir]
// Exit code 1 when a rule is broken, 2 on bad usage or an unreadable file.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Same rule as ragnar/lib/plancheck.js (PHASE_RE): a phase starts at `### Fase <N>` and ends at
// the next heading of level 1 to 3, so both tools read the same plan with the same phases.
const PHASE_HEADING = /^###\s+Fase\s+(\d+)/;
const LEVEL_1_TO_3_HEADING = /^#{1,3}\s/;
const ACCEPTANCE_START = [/^(?:[-*]\s+)?\*\*Tests de aceptación\*\*/, /^####\s+Tests de aceptación/];
// The tests block ends where the next field, bullet field or heading begins.
const ACCEPTANCE_END = /^(?:\*\*|- \*\*|#)/;
const WALKTHROUGH_HEADING = /^##\s+Recorridos\s*$/;
const BORDERS_HEADING = /^##\s+Bordes\s*$/;
const ANY_LEVEL_2_HEADING = /^##\s/;
const SINGLE_WALKTHROUGH_HEADING = /^###\s+R(\d+)\b/;
const NUMBERED_STEP = /^(\d+)\.\s/;
const TABLE_HEADING = /^###\s+(M\d+)\b/;
const BORDER_LINE = /^[-*]\s+\*\*(P\d+)\*\*/;
const RISKS_HEADING = /^##\s+Riesgos para el plan\s*$/;
const RISK_LINE = /^[-*]\s+\*\*RP(\d+)\*\*(?:\s+\(si\s+(P\d+)-([a-z])\))?/i;
// An old risk id (`- **R1** —`) instead of `RP<n>`: a warning here, an error in check-matriz.
const OLD_RISK = /^[-*]\s+\*\*(R\d+(?:\.\d+)*)\*\*/;
// A line that opens like a risk line but does not have the shape `RISK_LINE` names an `RP<n>`
// that nobody reads, so its risk stops demanding a test in silence: an error.
const RISK_LIKE = /^(?:[-*]|\d+\.)\s+\**\s*RP(\d+)\b/i;
const BLOCK_OPTION_HEADING = /^###\s+(P\d+)-([a-z])\b(.*)$/i;
const OUT_OF_SCOPE_SUFFIX = /\(fuera de alcance\)\s*$/i;
const COVERAGE_HEADING = /^## Cobertura del plan\s*$/;
// `R12-1` is a decision id, not a step: the digit after the dot is what makes it a step.
const STEP_REF = /\bR(\d+)\.(\d+)\b/g;
const TABLE_REF = /\bM(\d+)\b/g;
const FINDING_REF = /\bP(\d+)\b/g;
const RISK_REF = /\bRP(\d+)\b/g;

// Every comparison happens on LF text: a Windows checkout reads CRLF.
function lf(text) {
  return String(text ?? '').replace(/\r/g, '');
}

// A line inside a fenced block is code, never a heading. Fences close with the same character
// and at least the same length, like plancheck's stripFences.
function codeBlockMask(lines) {
  const mask = new Array(lines.length).fill(false);
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const opening = lines[i].match(/^\s*(`{3,}|~{3,})/);
    if (opening) {
      mask[i] = true;
      if (!fence) fence = opening[1];
      else if (opening[1][0] === fence[0] && opening[1].length >= fence.length) fence = null;
      continue;
    }
    mask[i] = fence !== null;
  }
  return mask;
}

function uniqueRefs(text, pattern, format) {
  const found = new Set();
  for (const match of text.matchAll(pattern)) found.add(format(match));
  return found;
}

export function parseSteps(recorridoText) {
  const lines = lf(recorridoText).split('\n');
  const mask = codeBlockMask(lines);
  const steps = [];
  const seen = new Set();
  let insideWalkthroughs = false;
  let walkthrough = null;
  for (let i = 0; i < lines.length; i++) {
    if (mask[i]) continue;
    const line = lines[i];
    if (ANY_LEVEL_2_HEADING.test(line) && !line.startsWith('###')) {
      insideWalkthroughs = WALKTHROUGH_HEADING.test(line);
      walkthrough = null;
      continue;
    }
    if (!insideWalkthroughs) continue;
    if (line.startsWith('###')) {
      const heading = line.match(SINGLE_WALKTHROUGH_HEADING);
      walkthrough = heading ? heading[1] : null;
      continue;
    }
    const step = walkthrough && line.match(NUMBERED_STEP);
    if (step) {
      const id = `R${walkthrough}.${step[1]}`;
      if (!seen.has(id)) { seen.add(id); steps.push(id); }
    }
  }
  return steps;
}

export function parseTables(specOrTerrenoText) {
  const lines = lf(specOrTerrenoText).split('\n');
  const mask = codeBlockMask(lines);
  const tables = [];
  for (let i = 0; i < lines.length; i++) {
    if (mask[i]) continue;
    const heading = lines[i].match(TABLE_HEADING);
    if (heading && !tables.includes(heading[1])) tables.push(heading[1]);
  }
  return tables;
}

// The lines of one phase that belong to its `**Tests de aceptación**` blocks, start line included.
function extractAcceptance(lines, mask) {
  const collected = [];
  let inside = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (inside && !mask[i] && ACCEPTANCE_END.test(line)) inside = false;
    if (!inside && !mask[i] && ACCEPTANCE_START.some((start) => start.test(line))) inside = true;
    if (inside) collected.push(line);
  }
  return collected.join('\n');
}

export function parsePlanPhases(planText) {
  const lines = lf(planText).split('\n');
  const mask = codeBlockMask(lines);
  const raw = [];
  const seen = new Set();
  let current = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!mask[i]) {
      const heading = line.match(PHASE_HEADING);
      if (heading) {
        const number = Number(heading[1]);
        // plancheck drops a repeated number together with its body; so do we.
        current = seen.has(number) ? null : { number, lines: [line], mask: [false] };
        if (current) { seen.add(number); raw.push(current); }
        continue;
      }
      if (LEVEL_1_TO_3_HEADING.test(line)) { current = null; continue; }
    }
    if (current) { current.lines.push(line); current.mask.push(mask[i]); }
  }
  return raw.map((phase) => ({
    number: phase.number,
    text: phase.lines.join('\n'),
    acceptance: extractAcceptance(phase.lines, phase.mask),
  }));
}

export function parseOutOfScope(blocksText) {
  const lines = lf(blocksText).split('\n');
  const mask = codeBlockMask(lines);
  const outOfScope = new Set();
  for (let i = 0; i < lines.length; i++) {
    if (mask[i]) continue;
    const option = lines[i].match(BLOCK_OPTION_HEADING);
    if (option && OUT_OF_SCOPE_SUFFIX.test(option[3])) outOfScope.add(`${option[1]}-${option[2].toLowerCase()}`);
  }
  return outOfScope;
}

// The `- **P<n>** — …` lines of `## Bordes`.
function parseBorders(recorridoText) {
  const lines = lf(recorridoText).split('\n');
  const mask = codeBlockMask(lines);
  const borders = [];
  let inside = false;
  for (let i = 0; i < lines.length; i++) {
    if (mask[i]) continue;
    if (ANY_LEVEL_2_HEADING.test(lines[i]) && !lines[i].startsWith('###')) {
      inside = BORDERS_HEADING.test(lines[i]);
      continue;
    }
    const border = inside && lines[i].trim().match(BORDER_LINE);
    if (border && !borders.includes(border[1])) borders.push(border[1]);
  }
  return borders;
}

// The head of a risk line: what comes before its first `—` or its first `:`, whichever comes
// first (no space required around them); the whole line when it has neither.
function riskHead(line) {
  const dash = line.indexOf('—');
  const colon = line.indexOf(':');
  const end = Math.min(dash === -1 ? line.length : dash, colon === -1 ? line.length : colon);
  return line.slice(0, end);
}

// The `- **RP<n>** — …` lines of `## Riesgos para el plan` (with their optional `(si P<k>-<letra>)`
// condition), the old `- **R<n>** —` ids that still name a risk, and the lines that name an `RP<n>`
// in another shape (`{ malformed: 'RP1', line }`), which are an error.
function parseRisks(recorridoText) {
  const lines = lf(recorridoText).split('\n');
  const mask = codeBlockMask(lines);
  const risks = [];
  const seen = new Set();
  let inside = false;
  for (let i = 0; i < lines.length; i++) {
    if (mask[i]) continue;
    const raw = lines[i];
    if (ANY_LEVEL_2_HEADING.test(raw) && !raw.startsWith('###')) {
      inside = RISKS_HEADING.test(raw);
      continue;
    }
    if (!inside) continue;
    const line = raw.trim();
    // Tested on the line without trimming: an indented sub-bullet is prose, not a risk.
    const like = raw.match(RISK_LIKE);
    if (like) {
      const id = `RP${like[1]}`;
      const head = riskHead(raw);
      const foreign = [...head.matchAll(RISK_REF)].some((m) => `RP${m[1]}` !== id);
      if (!RISK_LINE.test(raw) || foreign) {
        risks.push({ malformed: id, line });
        continue;
      }
    }
    const risk = raw.match(RISK_LINE);
    if (risk) {
      const id = `RP${risk[1]}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const condition = risk[2] ? `${risk[2].toUpperCase()}-${risk[3].toLowerCase()}` : null;
      risks.push({ id, condition });
      continue;
    }
    const old = raw.match(OLD_RISK);
    if (old && !seen.has(old[1])) {
      seen.add(old[1]);
      risks.push({ old: old[1] });
    }
  }
  return risks;
}

const numeric = (a, b) => a - b;

export function checkCoverage(recorridoText, planText, specText = '', applied = null) {
  const steps = parseSteps(recorridoText);
  const phases = parsePlanPhases(planText);
  const hasSpec = lf(specText).trim() !== '';
  const tableIds = hasSpec ? parseTables(specText) : [];
  const errors = [];

  // ref -> phases, built once so the cost is linear in the size of the plan.
  const implementing = new Map();
  const proving = new Map();
  const tableProving = new Map();
  const findingProving = new Map();
  const riskProving = new Map();
  const phasesWithoutStep = [];
  const add = (map, key, number) => {
    if (!map.has(key)) map.set(key, []);
    const list = map.get(key);
    if (!list.includes(number)) list.push(number);
  };
  for (const phase of phases) {
    const stepRefs = uniqueRefs(phase.text, STEP_REF, (m) => `R${m[1]}.${m[2]}`);
    if (stepRefs.size === 0) phasesWithoutStep.push(phase.number);
    for (const ref of stepRefs) add(implementing, ref, phase.number);
    for (const ref of uniqueRefs(phase.acceptance, STEP_REF, (m) => `R${m[1]}.${m[2]}`)) add(proving, ref, phase.number);
    for (const ref of uniqueRefs(phase.acceptance, TABLE_REF, (m) => `M${m[1]}`)) add(tableProving, ref, phase.number);
    for (const ref of uniqueRefs(phase.acceptance, FINDING_REF, (m) => `P${m[1]}`)) add(findingProving, ref, phase.number);
    for (const ref of uniqueRefs(phase.acceptance, RISK_REF, (m) => `RP${m[1]}`)) add(riskProving, ref, phase.number);
  }
  const sorted = (list) => [...(list ?? [])].sort(numeric);

  if (steps.length === 0) {
    errors.push({ code: 'sin-pasos', where: 'Recorridos', detail: 'el recorrido no tiene ningún paso numerado bajo ## Recorridos' });
  }
  if (phases.length === 0) {
    errors.push({ code: 'sin-fases', where: 'plan', detail: 'el plan no tiene ninguna ### Fase <N>' });
  }

  const rows = steps.map((step) => ({ step, implements: sorted(implementing.get(step)), tests: sorted(proving.get(step)) }));
  if (phases.length > 0) {
    for (const row of rows) {
      if (row.implements.length === 0) {
        errors.push({ code: 'paso-sin-fase', where: row.step, detail: `${row.step} no la cita ninguna fase del plan` });
      } else if (row.tests.length === 0) {
        errors.push({ code: 'paso-sin-prueba', where: row.step,
          detail: `${row.step} lo cita ${row.implements.map((n) => `F${n}`).join(', ')} pero ningún bloque **Tests de aceptación**` });
      }
    }
  }

  const knownSteps = new Set(steps);
  for (const [ref, numbers] of implementing) {
    if (!knownSteps.has(ref)) {
      errors.push({ code: 'paso-inexistente', where: ref,
        detail: `${sorted(numbers).map((n) => `F${n}`).join(', ')} cita ${ref} y el recorrido no tiene ese paso` });
    }
  }

  const tables = tableIds.map((id) => ({ id, tests: sorted(tableProving.get(id)) }));
  if (hasSpec) {
    for (const table of tables) {
      if (table.tests.length === 0) {
        errors.push({ code: 'tabla-sin-test', where: table.id, detail: `${table.id} no la cita ningún bloque **Tests de aceptación**` });
      }
    }
    const knownTables = new Set(tableIds);
    for (const [ref, numbers] of tableProving) {
      if (!knownTables.has(ref)) {
        errors.push({ code: 'tabla-inexistente', where: ref,
          detail: `${sorted(numbers).map((n) => `F${n}`).join(', ')} cita ${ref} y el spec no tiene esa tabla` });
      }
    }
  }

  const findings = [];
  if (applied) {
    const chosen = Object.entries(applied.choices ?? {})
      .map(([id, letter]) => ({ id, option: `${id}-${String(letter).toLowerCase()}` }))
      .filter(({ option }) => !(applied.outOfScope ?? new Set()).has(option))
      .sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
    for (const { id, option } of chosen) {
      const tests = sorted(findingProving.get(id));
      findings.push({ id, kind: 'respuesta', tests });
      if (tests.length === 0) {
        errors.push({ code: 'p-sin-test', where: id,
          detail: `la respuesta aplicada ${option} no la cita ningún bloque **Tests de aceptación**` });
      }
    }
  }
  for (const id of parseBorders(recorridoText)) {
    const tests = sorted(findingProving.get(id));
    findings.push({ id, kind: 'borde', tests });
    if (tests.length === 0) {
      errors.push({ code: 'borde-sin-test', where: id,
        detail: `el borde ${id} no lo cita ningún bloque **Tests de aceptación**` });
    }
  }

  // A risk that depends on an option no longer applies when the user chose another one; a
  // conditional risk with no recorded choice applies, and the missing choice is a warning.
  const risks = [];
  const warnings = [];
  for (const risk of parseRisks(recorridoText)) {
    if (risk.malformed) {
      errors.push({ code: 'riesgo-mal-escrito', where: risk.malformed,
        detail: `${risk.malformed}: la línea no tiene la forma "- **${risk.malformed}** — …" o "- **${risk.malformed}** (si P<k>-<letra>) — …": ${risk.line}` });
      continue;
    }
    if (risk.old) {
      warnings.push({ code: 'riesgo-id-viejo', where: risk.old, detail: `${risk.old}: el id de un riesgo es RP<n>` });
      continue;
    }
    const [choiceId, letter] = risk.condition ? risk.condition.split('-') : [null, null];
    const chosen = applied && choiceId ? (applied.choices ?? {})[choiceId] : undefined;
    const applies = !risk.condition || applied === null || chosen === undefined
      || String(chosen).toLowerCase() === letter;
    if (applied !== null && risk.condition && chosen === undefined) {
      warnings.push({ code: 'riesgo-condicion-sin-eleccion', where: risk.id,
        detail: `${risk.id}: ${choiceId} no está en .bloques.aplicado.json` });
    }
    const tests = sorted(riskProving.get(risk.id));
    risks.push({
      id: risk.id,
      condition: risk.condition,
      applies,
      chosen: applies ? null : `${choiceId}-${String(chosen).toLowerCase()}`,
      tests,
    });
    if (applies && tests.length === 0) {
      errors.push({ code: 'riesgo-sin-test', where: risk.id,
        detail: `el riesgo ${risk.id} no lo cita ningún bloque **Tests de aceptación**` });
    }
  }

  return { rows, tables, findings, risks, phasesWithoutStep, errors, warnings };
}

const phaseList = (numbers) => numbers.map((n) => `F${n}`).join(', ');

// The coverage section is stamped with the user's calendar day: toISOString gives the UTC day,
// which is already tomorrow from 21:00 in UTC-3..UTC-6.
export function localDate(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function renderCoverage(result, planPath, date) {
  const out = ['## Cobertura del plan', '', `Plan: \`${planPath}\` · ${date}`, '',
    '| Paso | Implementa | Prueba |', '| --- | --- | --- |'];
  for (const row of result.rows) {
    const implemented = row.implements.length ? phaseList(row.implements) : '⚠ sin fase';
    let proved = '—';
    if (row.implements.length) proved = row.tests.length ? phaseList(row.tests) : '⚠ sin prueba';
    out.push(`| ${row.step} | ${implemented} | ${proved} |`);
  }
  out.push('');
  if (result.tables.length === 0) {
    out.push('Sin tablas de estado.');
  } else {
    out.push('| Tabla | Prueba |', '| --- | --- |');
    for (const table of result.tables) {
      out.push(`| ${table.id} | ${table.tests.length ? phaseList(table.tests) : '⚠ sin prueba'} |`);
    }
  }
  out.push('');
  if (result.findings.length > 0) {
    out.push('| Hallazgo | Tipo | Prueba |', '| --- | --- | --- |');
    for (const finding of result.findings) {
      out.push(`| ${finding.id} | ${finding.kind} | ${finding.tests.length ? phaseList(finding.tests) : '⚠ sin prueba'} |`);
    }
    out.push('');
  }
  const risks = result.risks ?? [];
  if (risks.length > 0) {
    out.push('| Riesgo | Condición | Prueba |', '| --- | --- | --- |');
    for (const risk of risks) {
      let proved;
      if (!risk.applies) proved = `no aplica (se eligió ${risk.chosen})`;
      else proved = risk.tests.length ? phaseList(risk.tests) : '⚠ sin prueba';
      out.push(`| ${risk.id} | ${risk.condition ?? '—'} | ${proved} |`);
    }
    out.push('');
  }
  out.push(`Fases sin paso: ${result.phasesWithoutStep.length ? `${phaseList(result.phasesWithoutStep)}.` : 'ninguna.'}`, '');
  return out.join('\n');
}

// Replaces the coverage section (from its heading to the end of the file) or appends it.
export function replaceCoverageSection(recorridoText, section) {
  const lines = lf(recorridoText).split('\n');
  const mask = codeBlockMask(lines);
  const at = lines.findIndex((line, i) => !mask[i] && COVERAGE_HEADING.test(line));
  const before = (at === -1 ? lines : lines.slice(0, at)).join('\n').trimEnd();
  return `${before}\n\n${section}`;
}

// Writes next to the target and renames, so a failed write never leaves a half-written walkthrough.
export function writeAtomically(file, text, fileSystem = fs) {
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  try {
    fileSystem.writeFileSync(temporary, text);
    fileSystem.renameSync(temporary, file);
  } catch (error) {
    try { fileSystem.rmSync(temporary, { force: true }); } catch { /* nothing left to clean */ }
    throw error;
  }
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

// The applied answers live next to the walkthrough; with only one of the two files there is
// nothing consistent to check, so the answers are skipped.
function readApplied(recorridoPath) {
  const base = recorridoPath.replace(/\.md$/, '');
  const blocksPath = `${base}.bloques.md`;
  const appliedPath = `${base}.bloques.aplicado.json`;
  if (!fs.existsSync(blocksPath) || !fs.existsSync(appliedPath)) return null;
  const blocksText = readText(blocksPath);
  let choices;
  try {
    const parsed = JSON.parse(readText(appliedPath));
    choices = parsed?.choices ?? {};
    if (typeof choices !== 'object' || Array.isArray(choices)) throw new Error('choices is not an object');
  } catch {
    console.error(`no se pudo leer ${appliedPath}`);
    process.exit(2);
  }
  return { choices, outOfScope: parseOutOfScope(blocksText) };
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
  const write = args.includes('--escribir');
  const [recorridoPath, planPath, specPath] = args.filter((arg) => arg !== '--escribir');
  if (!recorridoPath || !planPath) {
    console.error('uso: node check-cobertura.mjs <recorrido.md> <plan.md> [<spec-o-terreno.md>] [--escribir]');
    process.exit(2);
  }
  const recorridoText = readText(recorridoPath);
  // The section is computed on LF text; the raw bytes are sniffed on their own (readText has
  // already normalised its copy) so a CRLF walkthrough is written back as CRLF.
  const recorridoEol = /\r\n/.test(fs.readFileSync(recorridoPath)) ? '\r\n' : '\n';
  const planText = readText(planPath);
  const specText = specPath ? readText(specPath) : '';
  const result = checkCoverage(recorridoText, planText, specText, readApplied(recorridoPath));

  for (const e of result.errors) console.log(`ERROR ${e.code} ${e.where}: ${e.detail}`);
  for (const w of result.warnings) console.error(`aviso ${w.code} ${w.where}: ${w.detail}`);
  console.log(`${result.errors.length} errores`);
  if (write) {
    const section = renderCoverage(result, planPath, localDate(new Date()));
    try {
      writeAtomically(recorridoPath, replaceCoverageSection(recorridoText, section).replace(/\n/g, recorridoEol));
    } catch (error) {
      console.error(`no se pudo escribir ${recorridoPath}: ${error.message}`);
      process.exit(2);
    }
  }
  process.exit(result.errors.length ? 1 : 0);
}
