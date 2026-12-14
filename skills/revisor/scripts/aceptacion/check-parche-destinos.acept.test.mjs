// Acceptance: node --test revisor/scripts/aceptacion/check-parche-destinos.acept.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';

// Dynamic import: a load failure must fail inside each test, never the whole file.
const load = () => import(new URL('../check-parche.mjs', import.meta.url).href);
const check = async (text) => (await load()).checkPatchReport(text);
const codes = (r) => r.errors.map((e) => e.code);

const finding = (id, severity, born, extra = '', refutation = '- refutación: sobrevive\n') =>
  `### H${id} — x\n- gravedad: ${severity}\n- nacido-del-parche: ${born}\n${refutation}${extra}`;
const pass = (k, applied, body, exitLine = '') =>
  `## Vuelta ${k} de 2\nAplicados: ${applied}\n${exitLine}\n${body}`;
const ZERO = '0 bloqueantes · 0 bordes';
const ONE_EDGE = '0 bloqueantes · 1 bordes';
const report = (round1, round2, applied1 = ZERO, applied2 = ONE_EDGE, exitLine = '') =>
  `# Parche\n\n${pass(1, applied1, round1)}${pass(2, applied2, round2, exitLine)}`;

test('a live borde of round 2 without Va a gives borde-vuelta-2-sin-plan', async () => {
  const r = await check(report('', finding(3, 'borde', 'no')));
  assert.deepEqual(r.errors, [{
    code: 'borde-vuelta-2-sin-plan',
    detail: 'H3 — x: un borde vivo de la vuelta 2 va a "Riesgos para el plan"',
  }]);
  // control: with the destination it is clean
  const ok = await check(report('', finding(3, 'borde', 'no', '- Va a: Riesgos para el plan (RP2)\n')));
  assert.deepEqual(ok.errors, []);
});

test('a live borde of round 2 whose Va a is not Riesgos para el plan gives borde-vuelta-2-sin-plan', async () => {
  const r = await check(report('', finding(3, 'borde', 'no', '- Va a: Bordes\n')));
  assert.deepEqual(codes(r), ['borde-vuelta-2-sin-plan']);
});

test('the destination is read without case: "- va a: riesgos para el plan" is clean', async () => {
  const r = await check(report('', finding(3, 'borde', 'no', '- va a: riesgos para el plan\n')));
  assert.deepEqual(r.errors, []);
  // control: the same lowercase line with another destination still errors
  const bad = await check(report('', finding(3, 'borde', 'no', '- va a: bordes\n')));
  assert.deepEqual(codes(bad), ['borde-vuelta-2-sin-plan']);
});

test('a refuted borde of round 2 without Va a is not an error', async () => {
  const refuted = finding(3, 'borde', 'no', '', '- refutación: falso: §2 "ya lo dice"\n');
  const r = await check(report('', refuted, ZERO, ZERO));
  assert.deepEqual(r.errors, []);
  // control: the same borde alive does error
  const alive = await check(report('', finding(3, 'borde', 'no')));
  assert.deepEqual(codes(alive), ['borde-vuelta-2-sin-plan']);
});

test('a live borde of round 1 without Va a is not an error, nor is a blocker of round 2', async () => {
  const round1 = await check(report(finding(1, 'borde', 'no'), '', ONE_EDGE, ZERO));
  assert.deepEqual(round1.errors, []);
  const blocker = await check(report('', finding(1, 'bloqueante', 'no'), ZERO, '1 bloqueantes · 0 bordes'));
  assert.ok(!codes(blocker).includes('borde-vuelta-2-sin-plan'));
  // control: a round-2 borde in the same shape does error
  assert.deepEqual(codes(await check(report('', finding(1, 'borde', 'no')))), ['borde-vuelta-2-sin-plan']);
});

test('- Resto de: H3 with H3 in round 1 with the same nacido is clean', async () => {
  const h3 = finding(3, 'borde', 'no');
  const h5 = finding(5, 'borde', 'no', '- Resto de: H3\n- Va a: Riesgos para el plan\n');
  const r = await check(report(h3, h5, ONE_EDGE, ONE_EDGE));
  assert.deepEqual(r.errors, []);
  // control: the same line pointing at a missing H gives an error
  const bad = await check(report(h3, finding(5, 'borde', 'no', '- Resto de: H9\n- Va a: Riesgos para el plan\n'), ONE_EDGE, ONE_EDGE));
  assert.deepEqual(codes(bad), ['resto-desconocido']);
});

test('- Resto de: H9 without H9 in any round gives resto-desconocido', async () => {
  const h5 = finding(5, 'borde', 'no', '- Resto de: H9\n- Va a: Riesgos para el plan\n');
  const r = await check(report('', h5));
  assert.deepEqual(r.errors, [{ code: 'resto-desconocido', detail: 'H5 — x: Resto de H9 no está en una vuelta anterior' }]);
});

test('- Resto de: H3 with H3 in the same round 2 gives resto-desconocido', async () => {
  const body = finding(3, 'borde', 'no', '- Va a: Riesgos para el plan\n')
    + finding(5, 'borde', 'no', '- Resto de: H3\n- Va a: Riesgos para el plan\n');
  const r = await check(report('', body, ZERO, '0 bloqueantes · 2 bordes'));
  assert.deepEqual(codes(r), ['resto-desconocido']);
});

test('- Resto de: H3 with a different nacido gives resto-nacido-distinto', async () => {
  const h3 = finding(3, 'borde', 'sí');
  const h5 = finding(5, 'borde', 'no', '- Resto de: H3\n- Va a: Riesgos para el plan\n');
  const r = await check(report(h3, h5, ONE_EDGE, ONE_EDGE));
  assert.deepEqual(r.errors, [{ code: 'resto-nacido-distinto', detail: 'H5 — x: nacido-del-parche no, H3 dice sí' }]);
});

test('an empty - Resto de: gives resto-desconocido with "(vacío)"', async () => {
  const h5 = finding(5, 'borde', 'no', '- Resto de:\n- Va a: Riesgos para el plan\n');
  const r = await check(report('', h5));
  assert.deepEqual(r.errors, [{ code: 'resto-desconocido', detail: 'H5 — x: Resto de (vacío) no está en una vuelta anterior' }]);
});

test('without the Aplicados line the detail is the new sin-aplicados message', async () => {
  const text = '# Parche\n\n## Vuelta 1 de 2\n\n' + finding(1, 'borde', 'no');
  const r = await check(text);
  assert.deepEqual(r.errors, [{ code: 'sin-aplicados', detail: 'Vuelta 1: falta la línea "Aplicados: N bloqueantes · M bordes"' }]);
});

test('a cut without Salida names "Salida: plan — RP<n>" in the detail', async () => {
  const r = await check(report('', finding(1, 'bloqueante', 'sí'), ZERO, '1 bloqueantes · 0 bordes'));
  assert.deepEqual(r.errors, [{
    code: 'corte-sin-salida',
    detail: 'Vuelta 2: sigue con bloqueantes nacidos del parche; declara "Salida: rediseño — <bloque>" o "Salida: plan — RP<n>"',
  }]);
});

