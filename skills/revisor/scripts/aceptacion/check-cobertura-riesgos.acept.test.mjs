// Acceptance: node --test revisor/scripts/aceptacion/check-cobertura-riesgos.acept.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Dynamic import: the module under test may not expose the new behavior yet; that must fail inside each test.
const load = () => import(new URL('../check-cobertura.mjs', import.meta.url).href);
const cliPath = fileURLToPath(new URL('../check-cobertura.mjs', import.meta.url));

// ---- walkthrough fixture ---------------------------------------------------------------------
const walkthrough = (riskLines) =>
  [
    '# Recorrido — Invitaciones',
    '',
    '## Recorridos',
    '',
    '### R1 — Invitar a un miembro (admin)',
    '1. Entro a Miembros. Se ve: "Sin invitaciones".',
    '2. Pulso Invitar. Se ve: "Invitación enviada".',
    '',
    '## Bordes',
    '',
    'Ninguno.',
    '',
    '## Riesgos para el plan',
    '',
    ...riskLines,
    '',
  ].join('\n');

// ---- plan fixture ----------------------------------------------------------------------------
const phase = (number, tests) =>
  [
    `### Fase ${number} — título ${number}`,
    '',
    '**Qué hacer**',
    '',
    'Implementa R1.1, R1.2.',
    '',
    '**Tests de aceptación** — `x.acept.test.mjs`',
    '',
    ...tests.map((ref) => `- ${ref} se comporta como dice el recorrido.`),
    '',
    '**NO tocar:** nada más.',
    '',
  ].join('\n');

const planWith = (...tests) => `# Plan\n\n${phase(1, ['R1.1', 'R1.2', ...tests])}`;

const NO_APPLIED = null;
const sinTest = (result, id) =>
  result.errors.some((e) => e.code === 'riesgo-sin-test' && e.where === id);

const withDir = (fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acept-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test('a risk RP1 that no tests block cites gives riesgo-sin-test RP1', async () => {
  const mod = await load();
  const recorrido = walkthrough(['- **RP1** — el correo no llega · test: reintento']);
  const bad = mod.checkCoverage(recorrido, planWith());
  assert.ok(sinTest(bad, 'RP1'), JSON.stringify(bad.errors));
  assert.deepEqual(
    bad.errors.find((e) => e.code === 'riesgo-sin-test'),
    {
      code: 'riesgo-sin-test',
      where: 'RP1',
      detail: 'el riesgo RP1 no lo cita ningún bloque **Tests de aceptación**',
    },
  );
  // control: the same risk cited inside the tests block is clean
  assert.deepEqual(mod.checkCoverage(recorrido, planWith('RP1')).errors, []);
});

test('a conditional risk of an option that was not chosen gives 0 errors and a "no aplica" row', async () => {
  const mod = await load();
  const recorrido = walkthrough(['- **RP2** (si P3-b) — la invitación vence antes de aceptarse']);
  const applied = { choices: { P3: 'a' }, outOfScope: new Set() };
  const result = mod.checkCoverage(recorrido, planWith('P3'), '', applied);
  assert.deepEqual(result.errors, []);
  const out = mod.renderCoverage(result, 'plan.md', '2026-11-22');
  assert.ok(out.includes('| RP2 | P3-b | no aplica (se eligió P3-a) |'), out);
  assert.ok(out.includes('| Riesgo | Condición | Prueba |'), out);
});

test('the same conditional risk with applied = null and no citation gives riesgo-sin-test RP2', async () => {
  const mod = await load();
  const recorrido = walkthrough(['- **RP2** (si P3-b) — la invitación vence antes de aceptarse']);
  const bad = mod.checkCoverage(recorrido, planWith(), '', NO_APPLIED);
  assert.ok(sinTest(bad, 'RP2'), JSON.stringify(bad.errors));
});

test('an old risk id R1 gives 0 errors and the aviso riesgo-id-viejo in warnings', async () => {
  const mod = await load();
  const recorrido = walkthrough(['- **R1** — el correo no llega']);
  const result = mod.checkCoverage(recorrido, planWith());
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, [
    { code: 'riesgo-id-viejo', where: 'R1', detail: 'R1: el id de un riesgo es RP<n>' },
  ]);
  assert.deepEqual(result.risks, []);
});

test('the CLI prints the riesgo-id-viejo aviso on stderr and keeps stdout and exit', () => {
  withDir((dir) => {
    const recorrido = path.join(dir, 'recorrido-invitaciones.md');
    const planFile = path.join(dir, 'plan.md');
    fs.writeFileSync(recorrido, walkthrough(['- **R1** — el correo no llega']));
    fs.writeFileSync(planFile, planWith());
    const result = spawnSync(process.execPath, [cliPath, recorrido, planFile], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout, '0 errores\n');
    assert.equal(result.stderr, 'aviso riesgo-id-viejo R1: R1: el id de un riesgo es RP<n>\n');
  });
});

test('choices without P3 and a risk (si P3-b) gives riesgo-condicion-sin-eleccion', async () => {
  const mod = await load();
  const recorrido = walkthrough(['- **RP2** (si P3-b) — la invitación vence antes de aceptarse']);
  const applied = { choices: { P1: 'a' }, outOfScope: new Set() };
  const result = mod.checkCoverage(recorrido, planWith('P1'), '', applied);
  assert.deepEqual(result.warnings, [
    { code: 'riesgo-condicion-sin-eleccion', where: 'RP2', detail: 'RP2: P3 no está en .bloques.aplicado.json' },
  ]);
  // it applies, so without a citation it is also an error
  assert.ok(sinTest(result, 'RP2'), JSON.stringify(result.errors));
});
