// Run: node --test revisor/scripts/aceptacion/check-citas-anidadas.acept.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';

// Dynamic import: a missing export (splitNestedQuote) must fail inside its own test only.
const load = () => import(new URL('../check-citas.mjs', import.meta.url).href);

const SPEC = [
  '# Borrador de ejemplo', '',
  '### M3 — Borrador (§C5)',
  'Estados: vacío, guardado*',
  'Inicial: vacío',
  '',
  '| Estado \\ Evento | Guardar |',
  '| --- | --- |',
  '| vacío | = vacío · se guarda · §C5 "se puede guardar con el encabezado vacío" |',
  '',
  '### C5 — Guardado',
  'El borrador se puede guardar con el encabezado vacío.',
  'El texto se puede guardar.',
  '',
].join('\n');

const NESTED = '= vacío · se guarda · §C5 "se puede guardar con el encabezado vacío"';
const check = (mod, citationLine) => mod.checkCitations(SPEC, [{ name: 'terreno.md', text: citationLine }]);

test('a «…» citation that carries a nested §C5 "…" is found in the spec', async () => {
  const mod = await load();
  const result = check(mod, `§M3 «${NESTED}»`);
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

test('the same citation with “…” is found in the spec', async () => {
  const mod = await load();
  const result = check(mod, `§M3 “${NESTED}”`);
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

test('a «…» citation with an ellipsis piece and a nested quote is found in the spec', async () => {
  const mod = await load();
  const result = check(mod, '§M3 «= vacío … §C5 "se puede guardar"»');
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

test('a nested citation with text that is not in the spec gives cita-inexistente with the whole quote', async () => {
  const mod = await load();
  const result = check(mod, '§M3 «texto que no está · §C5 "x"»');
  assert.deepEqual(result.errors.map((e) => e.code), ['cita-inexistente']);
  assert.ok(result.errors[0].detail.includes('§C5 "x"'), `detail was ${JSON.stringify(result.errors[0].detail)}`);
});

test('extractCitations returns one citation with the whole nested quote', async () => {
  const mod = await load();
  const found = mod.extractCitations(`§M3 «${NESTED}»`);
  assert.equal(found.length, 1);
  assert.equal(found[0].anchor, 'M3');
  assert.equal(found[0].quote, NESTED);
});

test('splitNestedQuote separates the outer pieces from the nested quotes', async () => {
  const mod = await load();
  assert.deepEqual(mod.splitNestedQuote('= vacío … §C5 "se puede guardar"'), {
    pieces: ['= vacío …'],
    nested: [{ anchor: 'C5', quote: 'se puede guardar' }],
  });
});
