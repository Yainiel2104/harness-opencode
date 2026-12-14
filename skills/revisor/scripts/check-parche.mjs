// Checks the patch-review report of a revisor round without an LLM.
// Each finding has to record how it survived the refutation, and a round that still ends blocked
// at the cut has to declare where the block goes (a redesign or a plan risk), never a third pass.
// Usage: node check-parche.mjs <recorrido-<slug>.parche.md>
// Exit code 1 when the report breaks the format or goes past the 2-pass cut.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const MAX_PASSES = 2;
const PASS_HEADING = /^##\s+Vuelta\s+(\d+)\s+de\s+(\d+)\s*$/;
const FINDING_HEADING = /^###\s+H\d+\b/;
const APPLIED = /^Aplicados:\s*(\d+)\s+bloqueantes?\s*·\s*(\d+)\s+bordes?\b/;
const SEVERITY = /^-\s*gravedad:\s*(.*)$/;
const BORN = /^-\s*nacido-del-parche:\s*(.*)$/;
const REFUTATION = /^-\s*refutaci[oó]n:\s*(.*)$/i;
const EXIT_LINE = /^Salida:\s*(.*)$/;
const DESTINATION = /^-\s*va a:\s*(.*)$/i;
const REST_OF = /^-\s*resto de:\s*(.*)$/i;
const PLAN_RISKS = /riesgos para el plan/i;
// A declared exit names where the block goes, separated by a dash: "rediseño — D21" or "plan — RP1".
const EXIT_VALUE = /^(rediseño|rediseno|plan)\s*[—–-]\s*\S/i;
const CUT_DETAIL = `Vuelta ${MAX_PASSES}: sigue con bloqueantes nacidos del parche; declara "Salida: rediseño — <bloque>" o "Salida: plan — RP<n>"`;

// A file reads as LF, and U+2028/U+2029 read as a space: the `.` of a regex stops at them, so a
// long line with one would backtrack on every space before it (L1).
function readableText(text) {
  return text.replace(/\r/g, '').replace(/[\u2028\u2029]/g, ' ');
}

// A finding's id is the `H<n>` its heading opens with, as written (`H3 — x` and `H3: x` are
// both `H3`): `Resto de: H3` names it, in any case.
const idOfFinding = (finding) => finding.title.match(/^H\d+/)[0];
// `si` and `sí` are the same value: the field accepts both, so the comparison reads them alike.
const yes = (born) => (born === 'si' ? 'sí' : born);

export function checkPatchReport(text) {
  const lines = readableText(text).split('\n');
  const errors = [];
  const passes = [];
  let pass = null;
  let finding = null;
  const error = (code, detail) => errors.push({ code, detail });

  const closeFinding = () => {
    if (!finding) return;
    const refutation = finding.refutation;
    if (refutation === undefined) {
      error('sin-refutacion', `${finding.title} (vuelta ${pass.k})`);
    } else if (refutation === 'sobrevive') {
      // Alive: it still has to say how bad it is and whether the patch caused it.
    } else if (/^falso:\s*\S/.test(refutation)) {
      // Refuted with text of the spec: it is not a finding and owes no other line.
      finding.refuted = true;
    } else {
      error('refutacion-invalida', `${finding.title}: ${refutation || '(vacía)'}`);
    }
    if (!finding.refuted) {
      if (finding.severity === undefined) error('sin-gravedad', `${finding.title} (vuelta ${pass.k})`);
      else if (!['bloqueante', 'borde'].includes(finding.severity)) error('gravedad-invalida', `${finding.title}: ${finding.severity}`);
      if (finding.born === undefined) error('sin-nacido-del-parche', `${finding.title} (vuelta ${pass.k})`);
      else if (!['sí', 'si', 'no'].includes(finding.born)) error('nacido-invalido', `${finding.title}: ${finding.born}`);
    }
    pass.findings.push(finding);
    finding = null;
  };

  for (const line of lines) {
    const heading = line.match(PASS_HEADING);
    if (heading) {
      closeFinding();
      pass = { k: Number(heading[1]), of: Number(heading[2]), applied: null, exit: null, findings: [] };
      passes.push(pass);
      if (pass.of !== MAX_PASSES) error('tope-alterado', `Vuelta ${pass.k} de ${pass.of}`);
      if (pass.k > MAX_PASSES) error('vuelta-sobre-el-corte', `Vuelta ${pass.k}: máximo ${MAX_PASSES} por ronda`);
      continue;
    }
    if (!pass) continue;
    if (/^##\s/.test(line)) { closeFinding(); continue; }
    const applied = line.match(APPLIED);
    if (applied) { pass.applied = { blocking: Number(applied[1]), edge: Number(applied[2]) }; continue; }
    const exitLine = line.match(EXIT_LINE);
    if (exitLine) {
      const raw = exitLine[1].trim();
      const value = raw.match(EXIT_VALUE);
      if (value) pass.exit = value[1].toLowerCase() === 'plan' ? 'plan' : 'rediseño';
      else error('salida-invalida', `Vuelta ${pass.k}: ${raw || '(vacía)'}`);
      continue;
    }
    if (FINDING_HEADING.test(line)) {
      closeFinding();
      // A finding with no "Va a:" line reads as an empty destination, never as undefined.
      finding = { title: line.replace(/^###\s+/, '').trim(), destination: '' };
      continue;
    }
    if (!finding) continue;
    const severity = line.match(SEVERITY);
    if (severity) finding.severity = severity[1].trim().toLowerCase();
    const born = line.match(BORN);
    if (born) finding.born = born[1].trim().toLowerCase();
    const refutation = line.match(REFUTATION);
    if (refutation) finding.refutation = refutation[1].trim().toLowerCase();
    const destination = line.match(DESTINATION);
    if (destination) finding.destination = destination[1];
    const restOf = line.match(REST_OF);
    if (restOf) finding.restOf = restOf[1].trim();
  }
  closeFinding();

  if (passes.length === 0) error('sin-vueltas', 'falta el encabezado "## Vuelta k de 2"');
  passes.forEach((p, i) => {
    if (p.k !== i + 1) error('vueltas-desordenadas', `posición ${i + 1} dice Vuelta ${p.k}`);
    // A refuted finding is not a finding: it counts neither in the table nor at the cut.
    const live = p.findings.filter((f) => !f.refuted);
    const blocking = live.filter((f) => f.severity === 'bloqueante').length;
    const edge = live.filter((f) => f.severity === 'borde').length;
    if (!p.applied) error('sin-aplicados', `Vuelta ${p.k}: falta la línea "Aplicados: N bloqueantes · M bordes"`);
    else if (p.applied.blocking !== blocking || p.applied.edge !== edge) {
      error('aplicados-no-coincide', `Vuelta ${p.k}: dice ${p.applied.blocking}/${p.applied.edge}, los hallazgos son ${blocking}/${edge}`);
    }
    // A live borde of the last pass leaves the block only at the risk table of the walkthrough.
    if (p.k === MAX_PASSES) {
      for (const f of live) {
        if (f.severity !== 'borde') continue;
        if (PLAN_RISKS.test(f.destination)) continue;
        error('borde-vuelta-2-sin-plan', `${f.title}: un borde vivo de la vuelta 2 va a "Riesgos para el plan"`);
      }
    }
    // "Resto de: H<k>" continues a finding of an earlier pass, which keeps its nacido-del-parche.
    // A refuted finding is not a finding, so an earlier pass cannot lend one to be continued.
    const previous = passes.slice(0, i).flatMap((q) => q.findings);
    const earlier = previous.filter((q) => !q.refuted);
    for (const f of live) {
      if (f.restOf === undefined) continue;
      const from = earlier.find((q) => idOfFinding(q).toLowerCase() === f.restOf.toLowerCase());
      if (from === undefined) {
        const refuted = previous.some((q) => q.refuted && idOfFinding(q).toLowerCase() === f.restOf.toLowerCase());
        if (refuted) error('resto-desconocido', `${f.title}: Resto de ${f.restOf} es un hallazgo refutado`);
        else error('resto-desconocido', `${f.title}: Resto de ${f.restOf || '(vacío)'} no está en una vuelta anterior`);
      } else if (yes(from.born) !== yes(f.born)) {
        error('resto-nacido-distinto', `${f.title}: nacido-del-parche ${f.born}, ${idOfFinding(from)} dice ${from.born}`);
      }
    }
  });

  const last = passes[passes.length - 1];
  const stillBlocked = Boolean(last) && last.k === MAX_PASSES
    && last.findings.some((f) => !f.refuted && f.severity === 'bloqueante' && f.born !== 'no');
  const exit = last ? last.exit : null;
  // The cut is only closed by a declared exit: without it the report stops in error, not in silence.
  if (stillBlocked && exit === null) error('corte-sin-salida', CUT_DETAIL);
  return { passes: passes.length, errors, stillBlocked, exit };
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
  const file = process.argv[2];
  if (!file) { console.error('uso: node check-parche.mjs <parche.md>'); process.exit(2); }
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    console.error(`no se pudo leer ${file}`);
    process.exit(2);
  }
  const result = checkPatchReport(text);
  for (const e of result.errors) console.log(`ERROR ${e.code}: ${e.detail}`);
  if (result.stillBlocked) console.log('corte: la vuelta 2 sigue con bloqueantes nacidos del parche; no hay vuelta 3 (rediseñar el bloque o pasar el hueco al plan con test)');
  if (result.exit !== null) console.log(`salida: ${result.exit}`);
  console.log(`${result.passes} vueltas · ${result.errors.length} errores`);
  process.exit(result.errors.length ? 1 : 0);
}
