// Run: node --test revisor/scripts/check-parche.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkPatchReport } from './check-parche.mjs';

const SCRIPT = fileURLToPath(new URL('./check-parche.mjs', import.meta.url));

// Every finding records its refutation; "sobrevive" is the common case in these fixtures.
const finding = (id, severity, born, refutation = '- refutación: sobrevive') =>
  `### H${id} — x\n- gravedad: ${severity}\n- nacido-del-parche: ${born}\n${refutation}\n`;
const pass = (k, applied, body, exitLine = '') => `## Vuelta ${k} de 2\nAplicados: ${applied}\n${exitLine}\n${body}`;
const ZERO = '0 bloqueantes · 0 bordes a la tabla';
const ONE_BLOCKER = '1 bloqueantes · 0 bordes a la tabla';
const ONE_EDGE = '0 bloqueantes · 1 bordes a la tabla';
const CUT_DETAIL = 'Vuelta 2: sigue con bloqueantes nacidos del parche; declara "Salida: rediseño — <bloque>" o "Salida: plan — RP<n>"';
const codes = (text) => checkPatchReport(text).errors.map((e) => e.code);

const runCli = (text) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parche-'));
  try {
    const file = path.join(dir, 'parche.md');
    fs.writeFileSync(file, text);
    return spawnSync(process.execPath, [SCRIPT, file], { encoding: 'utf8' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test('valid report with two passes', () => {
  const text = `# Parche\n\n${pass(1, '1 bloqueantes · 1 bordes a la tabla', finding(1, 'bloqueante', 'sí') + finding(2, 'borde', 'no'))}\n${pass(2, '0 bloqueantes · 0 bordes a la tabla', '')}`;
  const r = checkPatchReport(text);
  assert.deepEqual(r.errors, []);
  assert.equal(r.stillBlocked, false);
});

test('a third pass is an error', () => {
  const z = '0 bloqueantes · 0 bordes a la tabla';
  const text = `${pass(1, z, '')}${pass(2, z, '')}## Vuelta 3 de 3\nAplicados: ${z}\n`;
  const codes = checkPatchReport(text).errors.map((e) => e.code);
  assert.ok(codes.includes('vuelta-sobre-el-corte'));
});

test('missing severity, born flag and mismatched counts are errors', () => {
  const text = pass(1, '0 bloqueantes · 0 bordes a la tabla', '### H1 — x\n- gravedad: borde\n');
  const codes = checkPatchReport(text).errors.map((e) => e.code);
  assert.ok(codes.includes('sin-nacido-del-parche'));
  assert.ok(codes.includes('aplicados-no-coincide'));
});

test('pass 2 with born blockers flags the cut', () => {
  const text = `${pass(1, '0 bloqueantes · 0 bordes a la tabla', '')}${pass(2, '1 bloqueantes · 0 bordes a la tabla', finding(1, 'bloqueante', 'sí'))}`;
  assert.equal(checkPatchReport(text).stillBlocked, true);
});

// Hostile inputs — each row of the plan's table is one test.

test('1. a finding without a refutación line is sin-refutacion', () => {
  const text = pass(1, '0 bloqueantes · 1 bordes a la tabla', '### H1 — x\n- gravedad: borde\n- nacido-del-parche: no\n');
  assert.deepEqual(checkPatchReport(text).errors, [{ code: 'sin-refutacion', detail: 'H1 — x (vuelta 1)' }]);
});

test('2. "- refutación: Sobrevive" is a valid refutation', () => {
  const text = pass(1, '1 bloqueantes · 0 bordes a la tabla', finding(1, 'bloqueante', 'no', '- refutación: Sobrevive'));
  assert.deepEqual(codes(text), []);
});

test('3. "- refutacion: sobrevive" without the accent is valid too', () => {
  const text = pass(1, '1 bloqueantes · 0 bordes a la tabla', finding(1, 'bloqueante', 'no', '- refutacion: sobrevive'));
  assert.deepEqual(codes(text), []);
});

test('3b. "nacido-del-parche: si" without the accent is valid too', () => {
  const text = pass(1, ONE_BLOCKER, finding(1, 'bloqueante', 'si'));
  assert.deepEqual(checkPatchReport(text).errors, []);
});

test('4. "- refutación: falso:" with no text is refutacion-invalida', () => {
  const text = pass(1, '0 bloqueantes · 1 bordes a la tabla', finding(1, 'borde', 'no', '- refutación: falso:'));
  assert.deepEqual(checkPatchReport(text).errors, [{ code: 'refutacion-invalida', detail: 'H1 — x: falso:' }]);
});

test('4b. an empty refutación value is refutacion-invalida and says (vacía)', () => {
  const text = pass(1, ONE_EDGE, finding(1, 'borde', 'no', '- refutación:'));
  assert.deepEqual(checkPatchReport(text).errors, [{ code: 'refutacion-invalida', detail: 'H1 — x: (vacía)' }]);
});

test('5. a refuted finding owes no severity and counts in no column', () => {
  const text = pass(1, ZERO, '### H1 — x\n- refutación: falso: §3 "ya lo dice"\n');
  const r = checkPatchReport(text);
  assert.deepEqual(r.errors, []);
  assert.equal(r.stillBlocked, false);
});

test('6. a refuted blocker is excluded from the Aplicados count', () => {
  const alive = finding(1, 'bloqueante', 'no');
  const refuted = finding(2, 'bloqueante', 'sí', '- refutación: falso: §3 "ya lo dice"');
  const text = pass(1, '1 bloqueantes · 0 bordes a la tabla', alive + refuted);
  assert.deepEqual(codes(text), []);
});

test('7. the cut with no Salida is corte-sin-salida and the CLI exits 1', () => {
  const text = `${pass(1, ZERO, '')}${pass(2, '1 bloqueantes · 0 bordes a la tabla', finding(1, 'bloqueante', 'sí'))}`;
  const r = checkPatchReport(text);
  assert.deepEqual(codes(text), ['corte-sin-salida']);
  assert.equal(r.stillBlocked, true);
  const run = runCli(text);
  assert.equal(run.status, 1);
  assert.ok(run.stdout.includes('corte-sin-salida'));
});

test('8. the cut with "Salida: plan — riesgo R1 con test" is clean and exits as plan', () => {
  const text = `${pass(1, ZERO, '')}${pass(2, '1 bloqueantes · 0 bordes a la tabla', finding(1, 'bloqueante', 'sí'), 'Salida: plan — riesgo R1 con test')}`;
  const r = checkPatchReport(text);
  assert.deepEqual(r.errors, []);
  assert.equal(r.stillBlocked, true);
  assert.equal(r.exit, 'plan');
  const run = runCli(text);
  assert.equal(run.status, 0);
  assert.ok(run.stdout.includes('salida: plan'));
});

test('9. "Salida: rediseno - bloque D21" is valid and normalizes to rediseño', () => {
  const text = `${pass(1, ZERO, '')}${pass(2, '1 bloqueantes · 0 bordes a la tabla', finding(1, 'bloqueante', 'sí'), 'Salida: rediseno - bloque D21')}`;
  const r = checkPatchReport(text);
  assert.deepEqual(r.errors, []);
  assert.equal(r.exit, 'rediseño');
});

test('10. "Salida: quizás" is salida-invalida', () => {
  const text = `${pass(1, ZERO, '')}${pass(2, '1 bloqueantes · 0 bordes a la tabla', finding(1, 'bloqueante', 'sí'), 'Salida: quizás')}`;
  const r = checkPatchReport(text);
  assert.ok(codes(text).includes('salida-invalida'));
  assert.equal(r.exit, null);
});

test('11. a born blocker not born from the patch does not open the cut', () => {
  const text = `${pass(1, ZERO, '')}${pass(2, '1 bloqueantes · 0 bordes a la tabla', finding(1, 'bloqueante', 'no'))}`;
  const r = checkPatchReport(text);
  assert.equal(r.stillBlocked, false);
  assert.equal(codes(text).includes('corte-sin-salida'), false);
});

test('12. a single pass with a born blocker is not the cut', () => {
  const text = pass(1, '1 bloqueantes · 0 bordes a la tabla', finding(1, 'bloqueante', 'sí'));
  const r = checkPatchReport(text);
  assert.equal(r.stillBlocked, false);
  assert.equal(codes(text).includes('corte-sin-salida'), false);
});

test('13. a refuted born blocker in round 2 does not open the cut', () => {
  const text = `${pass(1, ZERO, '')}${pass(2, ZERO, finding(1, 'bloqueante', 'sí', '- refutación: falso: §3 "ya lo dice"'))}`;
  const r = checkPatchReport(text);
  assert.equal(r.stillBlocked, false);
  assert.deepEqual(r.errors, []);
});

test('14. a CRLF report gives the same result as the LF one', () => {
  const lf = `${pass(1, ZERO, '')}${pass(2, '1 bloqueantes · 0 bordes a la tabla', finding(1, 'bloqueante', 'sí'), 'Salida: plan — riesgo R1 con test')}`;
  const crlf = lf.replaceAll(String.fromCharCode(10), String.fromCharCode(13, 10));
  assert.deepEqual(checkPatchReport(crlf), checkPatchReport(lf));
});

test('15. the CLI on a missing path exits 2 and says no se pudo leer', () => {
  const missing = path.join(os.tmpdir(), `no-existe-${process.pid}.md`);
  const run = spawnSync(process.execPath, [SCRIPT, missing], { encoding: 'utf8' });
  assert.equal(run.status, 2);
  assert.ok(run.stderr.includes(`no se pudo leer ${missing}`));
});

test('17. a Salida in round 1 does not close the cut of round 2', () => {
  const exit1 = 'Salida: plan — riesgo R1 con test';
  const text = `${pass(1, ZERO, '', exit1)}${pass(2, '1 bloqueantes · 0 bordes a la tabla', finding(1, 'bloqueante', 'sí'))}`;
  const r = checkPatchReport(text);
  assert.deepEqual(codes(text), ['corte-sin-salida']);
  assert.equal(r.exit, null);
});

test('16. a 5000-line report with 2000 findings parses in under a second', () => {
  const body = Array.from({ length: 1000 }, (_, i) => finding(i + 1, 'borde', 'no')).join('');
  const body2 = Array.from({ length: 1000 }, (_, i) =>
    `${finding(i + 1, 'borde', 'no')}- Va a: Riesgos para el plan\n`).join('');
  const applied = '0 bloqueantes · 1000 bordes a la tabla';
  const text = `${pass(1, applied, body)}${pass(2, applied, body2)}`;
  const started = Date.now();
  const r = checkPatchReport(text);
  const elapsed = Date.now() - started;
  assert.deepEqual(r.errors, []);
  assert.ok(elapsed < 1000, `${elapsed} ms`);
});

// Strengthened checks: every error carries the detail a reader needs to fix the report, and the
// two fields the LLM writes loosely (refutación, Salida) are pinned on their borders.

test('a "refutación" line that does not start the line is not a refutation', () => {
  const body = '### H1 — x\n- gravedad: borde\n- nacido-del-parche: no\nnota: - refutación: sobrevive\n';
  assert.deepEqual(codes(pass(1, ONE_EDGE, body)), ['sin-refutacion']);
});

test('a refutación with no space after the colon is still read', () => {
  const text = pass(1, ONE_BLOCKER, finding(1, 'bloqueante', 'no', '- refutación:sobrevive'));
  assert.deepEqual(checkPatchReport(text).errors, []);
});

test('the refutación value is trimmed and lowercased', () => {
  const text = pass(1, ONE_BLOCKER, finding(1, 'bloqueante', 'no', '- refutación:   SOBREVIVE  '));
  assert.deepEqual(checkPatchReport(text).errors, []);
});

test('"falso:" with no space before its text refutes the finding', () => {
  const body = '### H1 — x\n- refutación: falso:§3 "ya lo dice"\n';
  assert.deepEqual(checkPatchReport(pass(1, ZERO, body)).errors, []);
});

test('"falso:" in the middle of the value is refutacion-invalida with the raw value', () => {
  const text = pass(1, ONE_EDGE, finding(1, 'borde', 'no', '- refutación: no es falso: §3 "x"'));
  assert.deepEqual(checkPatchReport(text).errors,
    [{ code: 'refutacion-invalida', detail: 'H1 — x: no es falso: §3 "x"' }]);
});

test('an invalid refutation detail keeps the raw value', () => {
  const text = pass(1, ONE_EDGE, finding(1, 'borde', 'no', '- refutación: quizás'));
  assert.deepEqual(checkPatchReport(text).errors, [{ code: 'refutacion-invalida', detail: 'H1 — x: quizás' }]);
});

test('a live finding without severity says so with its title', () => {
  const body = '### H3 — x\n- refutación: sobrevive\n- nacido-del-parche: no\n';
  assert.deepEqual(checkPatchReport(pass(1, ZERO, body)).errors,
    [{ code: 'sin-gravedad', detail: 'H3 — x (vuelta 1)' }]);
});

test('a live finding without the born flag says so with its title', () => {
  const body = '### H4 — x\n- refutación: sobrevive\n- gravedad: bloqueante\n';
  assert.deepEqual(checkPatchReport(pass(1, ONE_BLOCKER, body)).errors,
    [{ code: 'sin-nacido-del-parche', detail: 'H4 — x (vuelta 1)' }]);
});

test('severity and born errors name the finding, then Aplicados reports the counts', () => {
  const body = '### H2 — x\n- refutación: sobrevive\n- gravedad: grave\n- nacido-del-parche: quizás\n';
  assert.deepEqual(checkPatchReport(pass(1, ONE_BLOCKER, body)).errors, [
    { code: 'gravedad-invalida', detail: 'H2 — x: grave' },
    { code: 'nacido-invalido', detail: 'H2 — x: quizás' },
    { code: 'aplicados-no-coincide', detail: 'Vuelta 1: dice 1/0, los hallazgos son 0/0' },
  ]);
});

test('a pass without the Aplicados line is sin-aplicados', () => {
  assert.deepEqual(checkPatchReport('## Vuelta 1 de 2\n\n').errors,
    [{ code: 'sin-aplicados', detail: 'Vuelta 1: falta la línea "Aplicados: N bloqueantes · M bordes"' }]);
});

test('a pass whose "de N" is not 2 is tope-alterado', () => {
  const r = checkPatchReport(`## Vuelta 1 de 3\nAplicados: ${ZERO}\n`);
  assert.deepEqual(r.errors, [{ code: 'tope-alterado', detail: 'Vuelta 1 de 3' }]);
  assert.equal(r.stillBlocked, false);
  assert.equal(r.exit, null);
});

test('a report with no passes is sin-vueltas and has no exit', () => {
  const r = checkPatchReport('# Parche\n\nnada\n');
  assert.deepEqual(r.errors, [{ code: 'sin-vueltas', detail: 'falta el encabezado "## Vuelta k de 2"' }]);
  assert.equal(r.stillBlocked, false);
  assert.equal(r.exit, null);
});

test('a finding written before the first pass is ignored', () => {
  const text = `# Parche\n### H9 — x\n- refutación: sobrevive\n${pass(1, ZERO, '')}`;
  assert.deepEqual(checkPatchReport(text).errors, []);
});

test('a Salida with no space after the colon is read', () => {
  const text = `${pass(1, ZERO, '')}${pass(2, ONE_BLOCKER, finding(1, 'bloqueante', 'sí'), 'Salida:plan — riesgo R1 con test')}`;
  const r = checkPatchReport(text);
  assert.deepEqual(r.errors, []);
  assert.equal(r.exit, 'plan');
});

test('the exit keyword needs no space around the dash', () => {
  const text = `${pass(1, ZERO, '')}${pass(2, ONE_BLOCKER, finding(1, 'bloqueante', 'sí'), 'Salida: plan—riesgo R1')}`;
  const r = checkPatchReport(text);
  assert.deepEqual(r.errors, []);
  assert.equal(r.exit, 'plan');
});

test('the exit keyword is matched case-insensitively', () => {
  const text = `${pass(1, ZERO, '')}${pass(2, ONE_BLOCKER, finding(1, 'bloqueante', 'sí'), 'Salida: PLAN — riesgo R1')}`;
  assert.equal(checkPatchReport(text).exit, 'plan');
});

test('a Salida that merely mentions the keyword is salida-invalida', () => {
  const text = `${pass(1, ZERO, '')}${pass(2, ONE_BLOCKER, finding(1, 'bloqueante', 'sí'), 'Salida: quizás plan — x')}`;
  const r = checkPatchReport(text);
  assert.ok(codes(text).includes('salida-invalida'));
  assert.equal(r.exit, null);
});

test('an empty Salida is salida-invalida, says (vacía) and trips the cut', () => {
  const text = `${pass(1, ZERO, '')}${pass(2, ONE_BLOCKER, finding(1, 'bloqueante', 'sí'), 'Salida:')}`;
  assert.deepEqual(checkPatchReport(text).errors, [
    { code: 'salida-invalida', detail: 'Vuelta 2: (vacía)' },
    { code: 'corte-sin-salida', detail: CUT_DETAIL },
  ]);
});

test('an invalid Salida detail is trimmed', () => {
  const text = `${pass(1, ZERO, '')}${pass(2, ONE_BLOCKER, finding(1, 'bloqueante', 'sí'), 'Salida: quizás   ')}`;
  assert.deepEqual(checkPatchReport(text).errors[0], { code: 'salida-invalida', detail: 'Vuelta 2: quizás' });
});

// Pinned borders of the four rules a mutant survived in the I1-I4 round: the cut only counts
// bloqueantes, a "Salida:" must start the line, a refutation line may have extra spaces after the
// dash, and the CLI prints the salida line only when an exit was declared.

test('a borde in the last round does not open the cut', () => {
  const edge = finding(1, 'borde', 'sí', '- refutación: sobrevive\n- Va a: Riesgos para el plan (RP1)');
  const text = `${pass(1, ZERO, '')}${pass(2, ONE_EDGE, edge)}`;
  const r = checkPatchReport(text);
  assert.deepEqual(r.errors, []);
  assert.equal(r.stillBlocked, false);
  assert.equal(r.exit, null);
});

test('a prose line that mentions Salida does not declare the exit', () => {
  const body = '### H1 — x\n- gravedad: bloqueante\n- nacido-del-parche: sí\n- refutación: sobrevive\n- Qué contradice: la Salida: plan — R1 del paso 4\n';
  const text = `${pass(1, ZERO, '')}${pass(2, ONE_BLOCKER, body)}`;
  const r = checkPatchReport(text);
  assert.deepEqual(codes(text), ['corte-sin-salida']);
  assert.equal(r.exit, null);
});

test('two spaces after the dash still read as a refutation', () => {
  const text = pass(1, ONE_EDGE, finding(1, 'borde', 'no', '-  refutación: sobrevive'));
  assert.deepEqual(checkPatchReport(text).errors, []);
});

test('the CLI prints no salida line when no exit was declared', () => {
  const text = `${pass(1, ZERO, '')}${pass(2, ZERO, '')}`;
  const run = runCli(text);
  assert.equal(run.status, 0);
  assert.equal(run.stdout, '2 vueltas · 0 errores\n');
});

// The skill runs this script through the junction ~/.config/opencode/skills/revisor: the CLI has to answer
// there too, and importing the module must not run it.
test('the CLI runs through a junction to its folder and stays quiet when imported', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'junction-'));
  try {
    const link = path.join(dir, 'scripts');
    fs.symlinkSync(path.dirname(SCRIPT), link, 'junction');
    const viaJunction = spawnSync(process.execPath, [path.join(link, path.basename(SCRIPT))], { encoding: 'utf8' });
    assert.equal(viaJunction.status, 2, viaJunction.stdout + viaJunction.stderr);
    assert.match(viaJunction.stderr, /^uso: node check-parche.mjs /);
    const preserved = spawnSync(process.execPath, ['--preserve-symlinks-main', path.join(link, path.basename(SCRIPT))], {
      encoding: 'utf8',
    });
    assert.equal(preserved.status, 2, preserved.stdout + preserved.stderr);
    const load = `await import(${JSON.stringify(pathToFileURL(SCRIPT).href)});`;
    const imported = spawnSync(process.execPath, ['--input-type=module', '-e', load], { encoding: 'utf8' });
    assert.equal(imported.status, 0, imported.stderr);
    assert.equal(imported.stdout + imported.stderr, '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- L1: a line separator reads as a space ---------------------------------------------------
// U+2028/U+2029 read as a space: the `.` of the field regexes stops at them, so a long line with
// one backtracked on every space before it and took seconds.
const HOSTILE_LENGTH = 60_000;
const elapsedMs = (fn) => {
  const start = performance.now();
  fn();
  return performance.now() - start;
};

test('L1 — a field or Salida line with a long run before a line separator is read in linear time', () => {
  const tail = `${' '.repeat(HOSTILE_LENGTH)}x\u2028y`;
  for (const prefix of ['- gravedad:', '- nacido-del-parche:', '- refutación:', 'Salida:']) {
    const line = `${prefix}${tail}`;
    const ms = elapsedMs(() => checkPatchReport(pass(1, ZERO, `### H1 — x\n${line}\n`, line)));
    assert.ok(ms < 1000, `${prefix} ${ms.toFixed(0)} ms`);
  }
});

test('L1 — U+2028 and U+2029 read as a space, in a field and in Salida', () => {
  const variants = (separator) => [
    pass(1, ONE_EDGE, finding(1, `borde${separator}x`, 'no')),
    pass(1, ONE_EDGE, finding(1, 'borde', `no${separator}x`)),
    pass(1, ONE_EDGE, finding(1, 'borde', 'no', `- refutación: sobrevive${separator}x`)),
    `${pass(1, ONE_BLOCKER, finding(1, 'bloqueante', 'sí'))}\n${pass(2, ONE_BLOCKER, finding(2, 'bloqueante', 'sí'), `Salida: plan — R1${separator}x`)}`,
  ];
  const withSpaces = variants(' ');
  for (const separator of ['\u2028', '\u2029']) {
    for (const [i, text] of variants(separator).entries()) {
      assert.deepEqual(checkPatchReport(text), checkPatchReport(withSpaces[i]), `variante ${i}`);
    }
  }
  assert.equal(checkPatchReport(variants('\u2028')[3]).exit, 'plan');
});

// ---- Fallas 7b-7d: destino de los bordes de la vuelta 2, Resto de y Aplicados ------------------
// Cada fila de la tabla de la fase es un test; las filas 14, 15 y 16 son los tests viejos 14, 7 y 16
// ya ajustados (Aplicados y el detalle del corte).

test('D1. a live borde of round 2 with "Va a: Riesgos para el plan (RP2)" is clean', () => {
  const body = finding(3, 'borde', 'no', '- refutación: sobrevive\n- Va a: Riesgos para el plan (RP2)');
  assert.deepEqual(checkPatchReport(`${pass(1, ZERO, '')}${pass(2, ONE_EDGE, body)}`).errors, []);
});

test('D2. a live borde of round 2 with no Va a is borde-vuelta-2-sin-plan', () => {
  const r = checkPatchReport(`${pass(1, ZERO, '')}${pass(2, ONE_EDGE, finding(3, 'borde', 'no'))}`);
  assert.deepEqual(r.errors, [{
    code: 'borde-vuelta-2-sin-plan',
    detail: 'H3 — x: un borde vivo de la vuelta 2 va a "Riesgos para el plan"',
  }]);
});

test('D3. a live borde of round 2 with "Va a: Bordes" is borde-vuelta-2-sin-plan', () => {
  const body = finding(3, 'borde', 'no', '- refutación: sobrevive\n- Va a: Bordes');
  assert.deepEqual(codes(`${pass(1, ZERO, '')}${pass(2, ONE_EDGE, body)}`), ['borde-vuelta-2-sin-plan']);
});

test('D4. a refuted borde of round 2 with no Va a is not an error', () => {
  const body = finding(3, 'borde', 'no', '- refutación: falso: §2 "ya lo dice"');
  assert.deepEqual(checkPatchReport(`${pass(1, ZERO, '')}${pass(2, ZERO, body)}`).errors, []);
});

test('D5. a live borde of round 1 with no Va a is not an error', () => {
  assert.deepEqual(checkPatchReport(pass(1, ONE_EDGE, finding(1, 'borde', 'no'))).errors, []);
});

test('D6. a live blocker of round 2 with no Va a is not borde-vuelta-2-sin-plan', () => {
  const text = `${pass(1, ZERO, '')}${pass(2, ONE_BLOCKER, finding(1, 'bloqueante', 'sí'), 'Salida: plan — RP1')}`;
  assert.deepEqual(checkPatchReport(text).errors, []);
});

test('D7. "Resto de: H3" with H3 in round 1 and the same nacido is clean', () => {
  const h5 = finding(5, 'borde', 'no', '- refutación: sobrevive\n- Resto de: H3\n- Va a: Riesgos para el plan');
  const text = `${pass(1, ONE_EDGE, finding(3, 'borde', 'no'))}${pass(2, ONE_EDGE, h5)}`;
  assert.deepEqual(checkPatchReport(text).errors, []);
});

test('D8. "Resto de: H9" with no H9 in any round is resto-desconocido', () => {
  const h5 = finding(5, 'borde', 'no', '- refutación: sobrevive\n- Resto de: H9\n- Va a: Riesgos para el plan');
  const r = checkPatchReport(`${pass(1, ZERO, '')}${pass(2, ONE_EDGE, h5)}`);
  assert.deepEqual(r.errors, [{ code: 'resto-desconocido', detail: 'H5 — x: Resto de H9 no está en una vuelta anterior' }]);
});

test('D9. "Resto de: H3" with H3 in the same round 2 is resto-desconocido', () => {
  const body = finding(3, 'borde', 'no', '- refutación: sobrevive\n- Va a: Riesgos para el plan')
    + finding(5, 'borde', 'no', '- refutación: sobrevive\n- Resto de: H3\n- Va a: Riesgos para el plan');
  const text = `${pass(1, ZERO, '')}${pass(2, '0 bloqueantes · 2 bordes a la tabla', body)}`;
  assert.deepEqual(codes(text), ['resto-desconocido']);
});

test('D10. "Resto de: H3" with a different nacido is resto-nacido-distinto', () => {
  const h5 = finding(5, 'borde', 'no', '- refutación: sobrevive\n- Resto de: H3\n- Va a: Riesgos para el plan');
  const text = `${pass(1, ONE_EDGE, finding(3, 'borde', 'sí'))}${pass(2, ONE_EDGE, h5)}`;
  assert.deepEqual(checkPatchReport(text).errors, [{
    code: 'resto-nacido-distinto',
    detail: 'H5 — x: nacido-del-parche no, H3 dice sí',
  }]);
});

test('D11. an empty "Resto de:" is resto-desconocido and says (vacío)', () => {
  const h5 = finding(5, 'borde', 'no', '- refutación: sobrevive\n- Resto de:\n- Va a: Riesgos para el plan');
  const r = checkPatchReport(`${pass(1, ZERO, '')}${pass(2, ONE_EDGE, h5)}`);
  assert.deepEqual(r.errors, [{ code: 'resto-desconocido', detail: 'H5 — x: Resto de (vacío) no está en una vuelta anterior' }]);
});

test('D12. "va a" and "riesgos para el plan" are read without case', () => {
  const body = finding(3, 'borde', 'no', '- refutación: sobrevive\n- va a: riesgos para el plan');
  assert.deepEqual(checkPatchReport(`${pass(1, ZERO, '')}${pass(2, ONE_EDGE, body)}`).errors, []);
});

test('D13. "Aplicados: 1 bloqueantes · 2 bordes" without "a la tabla" is valid', () => {
  const body = finding(1, 'bloqueante', 'no') + finding(2, 'borde', 'no') + finding(3, 'borde', 'no');
  assert.deepEqual(checkPatchReport(pass(1, '1 bloqueantes · 2 bordes', body)).errors, []);
});

test('D14. "resto de:" and its id are read without case and trimmed', () => {
  const rest = '- refutación: sobrevive\n- Va a: Riesgos para el plan';
  const ok = `${pass(1, ONE_EDGE, finding(3, 'borde', 'no'))}${pass(2, ONE_EDGE, finding(5, 'borde', 'no', `- resto de:   h3   \n${rest}`))}`;
  assert.deepEqual(checkPatchReport(ok).errors, []);
  // control: the same lowercase line naming a missing id is still read, and reports it
  const bad = `${pass(1, ZERO, '')}${pass(2, ONE_EDGE, finding(5, 'borde', 'no', `- resto de: h9\n${rest}`))}`;
  assert.deepEqual(codes(bad), ['resto-desconocido']);
});

// The four borders of the two field regexes: each line of the plan's table is one test, and each
// one pins a blank the engine of the I1-I4 round could drop without any test noticing.

test('D15. a "va a" or "resto de" line that does not start the line is not read', () => {
  const dest = finding(3, 'borde', 'no', '- refutación: sobrevive\n- nota: - va a: Riesgos para el plan');
  assert.deepEqual(codes(`${pass(1, ZERO, '')}${pass(2, ONE_EDGE, dest)}`), ['borde-vuelta-2-sin-plan']);
  const rest = finding(5, 'borde', 'no', '- refutación: sobrevive\nnota: - resto de: H9\n- Va a: Riesgos para el plan');
  assert.deepEqual(checkPatchReport(`${pass(1, ZERO, '')}${pass(2, ONE_EDGE, rest)}`).errors, []);
});

test('D16. extra blanks after the dash of "va a" and "resto de" are read', () => {
  const dest = finding(3, 'borde', 'no', '- refutación: sobrevive\n-   va a:   Riesgos para el plan');
  assert.deepEqual(checkPatchReport(`${pass(1, ZERO, '')}${pass(2, ONE_EDGE, dest)}`).errors, []);
  const rest = finding(5, 'borde', 'no', '- refutación: sobrevive\n-   resto de:   H9\n- Va a: Riesgos para el plan');
  assert.deepEqual(codes(`${pass(1, ZERO, '')}${pass(2, ONE_EDGE, rest)}`), ['resto-desconocido']);
});

test('D17. no blank after the colon of "va a" and "resto de" is read', () => {
  const dest = finding(3, 'borde', 'no', '- refutación: sobrevive\n- va a:Riesgos para el plan');
  assert.deepEqual(checkPatchReport(`${pass(1, ZERO, '')}${pass(2, ONE_EDGE, dest)}`).errors, []);
  const h5 = finding(5, 'borde', 'no', '- refutación: sobrevive\n- resto de:H3\n- Va a: Riesgos para el plan');
  assert.deepEqual(checkPatchReport(`${pass(1, ONE_EDGE, finding(3, 'borde', 'no'))}${pass(2, ONE_EDGE, h5)}`).errors, []);
  // control: the same shape with a missing id is read, so the value is not dropped
  const bad = finding(5, 'borde', 'no', '- refutación: sobrevive\n- resto de:H9\n- Va a: Riesgos para el plan');
  assert.deepEqual(codes(`${pass(1, ZERO, '')}${pass(2, ONE_EDGE, bad)}`), ['resto-desconocido']);
});

test('D18. an empty "va a:" names no destination', () => {
  const body = finding(3, 'borde', 'no', '- refutación: sobrevive\n- Va a:   ');
  assert.deepEqual(codes(`${pass(1, ZERO, '')}${pass(2, ONE_EDGE, body)}`), ['borde-vuelta-2-sin-plan']);
});

test('D19. a "resto de" value with text after the id names no finding', () => {
  const h5 = finding(5, 'borde', 'no', '- refutación: sobrevive\n- Resto de: H3 extra\n- Va a: Riesgos para el plan');
  assert.deepEqual(codes(`${pass(1, ONE_EDGE, finding(3, 'borde', 'no'))}${pass(2, ONE_EDGE, h5)}`), ['resto-desconocido']);
});

test('D20. a two-digit id is matched whole and never as its prefix', () => {
  const h5 = finding(5, 'borde', 'no', '- refutación: sobrevive\n- Resto de: H10\n- Va a: Riesgos para el plan');
  assert.deepEqual(checkPatchReport(`${pass(1, ONE_EDGE, finding(10, 'borde', 'no'))}${pass(2, ONE_EDGE, h5)}`).errors, []);
  // control: `Resto de: H1` with only H10 in round 1 is not a match
  const h1 = finding(1, 'borde', 'no', '- refutación: sobrevive\n- Resto de: H1\n- Va a: Riesgos para el plan');
  assert.deepEqual(codes(`${pass(1, ONE_EDGE, finding(10, 'borde', 'no'))}${pass(2, ONE_EDGE, h1)}`), ['resto-desconocido']);
  // control: the detail names the earlier finding with its whole id
  const diff = finding(5, 'borde', 'no', '- refutación: sobrevive\n- Resto de: H10\n- Va a: Riesgos para el plan');
  assert.deepEqual(checkPatchReport(`${pass(1, ONE_EDGE, finding(10, 'borde', 'sí'))}${pass(2, ONE_EDGE, diff)}`).errors,
    [{ code: 'resto-nacido-distinto', detail: 'H5 — x: nacido-del-parche no, H10 dice sí' }]);
});

test('D21. the detail names the earlier finding as its heading writes it', () => {
  // the "Resto de" value is read without case, but the message repeats the heading, not the value
  const lower = finding(5, 'borde', 'no', '- refutación: sobrevive\n- resto de: h3\n- Va a: Riesgos para el plan');
  assert.deepEqual(checkPatchReport(`${pass(1, ONE_EDGE, finding(3, 'borde', 'sí'))}${pass(2, ONE_EDGE, lower)}`).errors,
    [{ code: 'resto-nacido-distinto', detail: 'H5 — x: nacido-del-parche no, H3 dice sí' }]);
});

// ---- Fix round 1: id, nacido and heading of a finding that "Resto de" continues ----------------
// The script accepted `si` and `sí` as one value and every heading `FINDING_HEADING` accepts; the
// comparison and the id reader had to read what the parser accepts, not the raw text.

// Header with its own title, for the headings the `finding` helper cannot build.
const titled = (title, severity, born, extra = '', refutation = '- refutación: sobrevive') =>
  `### ${title}\n- gravedad: ${severity}\n- nacido-del-parche: ${born}\n${refutation}\n${extra}`;
const RESTO_H5 = '- refutación: sobrevive\n- Resto de: H3\n- Va a: Riesgos para el plan';

test('I1. "si" and "sí" are the same nacido in "Resto de"', () => {
  const h5 = finding(5, 'borde', 'si', RESTO_H5);
  assert.deepEqual(checkPatchReport(`${pass(1, ONE_EDGE, finding(3, 'borde', 'sí'))}${pass(2, ONE_EDGE, h5)}`).errors, []);
  // control: the other outcome still differs, and the detail prints the value as it was written
  assert.deepEqual(checkPatchReport(`${pass(1, ONE_EDGE, finding(3, 'borde', 'no'))}${pass(2, ONE_EDGE, h5)}`).errors,
    [{ code: 'resto-nacido-distinto', detail: 'H5 — x: nacido-del-parche si, H3 dice no' }]);
  // the other direction: H3 written `si`, the continuation `sí`
  const h5acento = finding(5, 'borde', 'sí', RESTO_H5);
  assert.deepEqual(checkPatchReport(`${pass(1, ONE_EDGE, finding(3, 'borde', 'si'))}${pass(2, ONE_EDGE, h5acento)}`).errors, []);
  const h5no = finding(5, 'borde', 'no', RESTO_H5);
  assert.deepEqual(checkPatchReport(`${pass(1, ONE_EDGE, finding(3, 'borde', 'si'))}${pass(2, ONE_EDGE, h5no)}`).errors,
    [{ code: 'resto-nacido-distinto', detail: 'H5 — x: nacido-del-parche no, H3 dice si' }]);
});

test('I2. "Resto de: H3" matches headings written "### H3: x", "### H3. x" and "### H3—x"', () => {
  for (const title of ['H3: x', 'H3. x', 'H3—x']) {
    const h3 = titled(title, 'borde', 'no');
    assert.deepEqual(checkPatchReport(`${pass(1, ONE_EDGE, h3)}${pass(2, ONE_EDGE, finding(5, 'borde', 'no', RESTO_H5))}`).errors,
      [], title);
  }
  // control: the detail names the id without the separator of the heading
  assert.deepEqual(checkPatchReport(`${pass(1, ONE_EDGE, titled('H3: x', 'borde', 'sí'))}${pass(2, ONE_EDGE, finding(5, 'borde', 'no', RESTO_H5))}`).errors,
    [{ code: 'resto-nacido-distinto', detail: 'H5 — x: nacido-del-parche no, H3 dice sí' }]);
});

test('M2. a long run of blanks inside "Va a" or "Resto de" is read in linear time', () => {
  const blanks = ' '.repeat(40_000);
  for (const line of [`- Va a: x${blanks}y`, `- Resto de: H3${blanks}y`]) {
    const body = titled('H3 — x', 'borde', 'no', line);
    const ms = elapsedMs(() => checkPatchReport(`${pass(1, ZERO, '')}${pass(2, ONE_EDGE, body)}`));
    assert.ok(ms < 1000, `${line.slice(0, 10)}… ${ms.toFixed(0)} ms`);
  }
});

test('M3. a refuted finding of an earlier pass cannot be continued by "Resto de"', () => {
  const h5 = titled('H5 — y', 'borde', 'no', '- Resto de: H3\n- Va a: Riesgos para el plan');
  const expected = [{ code: 'resto-desconocido', detail: 'H5 — y: Resto de H3 es un hallazgo refutado' }];
  // the refuted finding owes no nacido, so today its born reads `undefined`
  const noBorn = '### H3 — x\n- refutación: falso: §2 "ya lo dice"\n';
  assert.deepEqual(checkPatchReport(`${pass(1, ZERO, noBorn)}${pass(2, ONE_EDGE, h5)}`).errors, expected);
  // and the same refuted finding that does bring its nacido reads the same way
  const withBorn = '### H3 — x\n- nacido-del-parche: no\n- refutación: falso: §2 "ya lo dice"\n';
  assert.deepEqual(checkPatchReport(`${pass(1, ZERO, withBorn)}${pass(2, ONE_EDGE, h5)}`).errors, expected);
  // the id is read without case: `h3` reaches the refuted H3 and the detail repeats the value as written
  const h5lower = titled('H5 — y', 'borde', 'no', '- Resto de: h3\n- Va a: Riesgos para el plan');
  assert.deepEqual(checkPatchReport(`${pass(1, ZERO, noBorn)}${pass(2, ONE_EDGE, h5lower)}`).errors,
    [{ code: 'resto-desconocido', detail: 'H5 — y: Resto de h3 es un hallazgo refutado' }]);
});

test('M1. the extra blanks of a heading do not reach the detail of a finding', () => {
  const body = titled(' H3 — x  ', 'borde', 'no', '', '- refutación: quizás');
  assert.deepEqual(checkPatchReport(pass(1, ONE_EDGE, body)).errors,
    [{ code: 'refutacion-invalida', detail: 'H3 — x: quizás' }]);
});
