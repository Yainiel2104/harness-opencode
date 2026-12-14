// Acceptance: node --test revisor/scripts/aceptacion/check-cobertura.acept.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Dynamic import: the module under test may not exist yet, and that must fail inside each test.
const load = () => import(new URL('../check-cobertura.mjs', import.meta.url).href);
const cliPath = fileURLToPath(new URL('../check-cobertura.mjs', import.meta.url));

const codes = (result) => result.errors.map((e) => e.code);
// The plan does not say which Issue field carries the id, so look for it anywhere in the issue.
const mentions = (result, code, id) =>
  result.errors.some((e) => e.code === code && JSON.stringify(e).includes(id));

// ---- walkthrough fixture ---------------------------------------------------------------------
const walkthrough = ({ bordes = '' } = {}) =>
  [
    '# Recorrido — Vinculación',
    '',
    '## Recorridos',
    '',
    '### R1 — Vincular cuenta (trader)',
    '1. Entro a Cuentas. Se ve: "No tienes cuentas vinculadas".',
    '2. Pongo servidor y pulso Vincular. Se ve: "Verificando…".',
    '',
    '### R2 — Desvincular cuenta (trader)',
    '1. Pulso Desvincular. Se ve: "Cuenta desvinculada".',
    '',
    '## Bordes',
    '',
    bordes,
    '',
  ].join('\n');

// ---- plan fixture ----------------------------------------------------------------------------
const phase = (number, { implement = [], tests = [] } = {}) =>
  [
    `### Fase ${number} — título ${number}`,
    '',
    '**Qué hacer**',
    '',
    `Implementa ${implement.join(', ') || 'algo interno'}.`,
    '',
    '**Tests de aceptación** — `x.acept.test.mjs`',
    '',
    ...tests.map((ref) => `- ${ref} se comporta como dice el recorrido.`),
    '',
    '**NO tocar:** nada más.',
    '',
  ].join('\n');

const plan = (...phases) => `# Plan\n\n${phases.join('\n')}`;

const FULL_PLAN = plan(
  phase(1, { implement: ['R1.1', 'R1.2'], tests: ['R1.1', 'R1.2'] }),
  phase(2, { implement: ['R2.1'], tests: ['R2.1'] }),
);

const spec = '# Spec\n\n### M1 — Estado de la cuenta\n\ntabla\n\n### M2 — Estado del servidor\n\ntabla\n';

test('a step that no phase cites gives paso-sin-fase', async () => {
  const mod = await load();
  const bad = mod.checkCoverage(
    walkthrough(),
    plan(phase(1, { implement: ['R1.1'], tests: ['R1.1'] }), phase(2, { implement: ['R2.1'], tests: ['R2.1'] })),
  );
  assert.deepEqual(codes(bad), ['paso-sin-fase']);
  assert.ok(mentions(bad, 'paso-sin-fase', 'R1.2'), JSON.stringify(bad.errors));
  // control: every step cited in a phase is clean
  assert.deepEqual(mod.checkCoverage(walkthrough(), FULL_PLAN).errors, []);
});

test('a step cited only outside **Tests de aceptación** gives paso-sin-prueba', async () => {
  const mod = await load();
  const bad = mod.checkCoverage(
    walkthrough(),
    plan(
      phase(1, { implement: ['R1.1', 'R1.2'], tests: ['R1.1'] }),
      phase(2, { implement: ['R2.1'], tests: ['R2.1'] }),
    ),
  );
  assert.deepEqual(codes(bad), ['paso-sin-prueba']);
  assert.ok(mentions(bad, 'paso-sin-prueba', 'R1.2'), JSON.stringify(bad.errors));
  // control: the same step cited inside the tests block is clean
  assert.deepEqual(mod.checkCoverage(walkthrough(), FULL_PLAN).errors, []);
});

test('a table M2 that no tests block cites gives tabla-sin-test', async () => {
  const mod = await load();
  const withM1Only = plan(
    phase(1, { implement: ['R1.1', 'R1.2'], tests: ['R1.1', 'R1.2', 'M1'] }),
    phase(2, { implement: ['R2.1'], tests: ['R2.1'] }),
  );
  const bad = mod.checkCoverage(walkthrough(), withM1Only, spec);
  assert.deepEqual(codes(bad), ['tabla-sin-test']);
  assert.ok(mentions(bad, 'tabla-sin-test', 'M2'), JSON.stringify(bad.errors));
  // control: both tables cited in tests blocks is clean
  const withBoth = plan(
    phase(1, { implement: ['R1.1', 'R1.2'], tests: ['R1.1', 'R1.2', 'M1', 'M2'] }),
    phase(2, { implement: ['R2.1'], tests: ['R2.1'] }),
  );
  assert.deepEqual(mod.checkCoverage(walkthrough(), withBoth, spec).errors, []);
});

test('--escribir twice leaves a single "## Cobertura del plan" section', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acept-'));
  try {
    const recorrido = path.join(dir, 'recorrido-vinculacion.md');
    const planFile = path.join(dir, 'plan.md');
    fs.writeFileSync(recorrido, walkthrough());
    fs.writeFileSync(planFile, FULL_PLAN);
    const run = () =>
      spawnSync(process.execPath, [cliPath, recorrido, planFile, '--escribir'], { encoding: 'utf8' });

    const first = run();
    assert.equal(first.status, 0, first.stdout + first.stderr);
    const second = run();
    assert.equal(second.status, 0, second.stdout + second.stderr);

    const written = fs.readFileSync(recorrido, 'utf8');
    const sections = written.split('\n').filter((line) => /^## Cobertura del plan\s*$/.test(line));
    assert.equal(sections.length, 1, written);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a complete, well-cited plan gives 0 errors and the CLI exits 0', async () => {
  const mod = await load();
  assert.deepEqual(mod.checkCoverage(walkthrough(), FULL_PLAN).errors, []);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acept-'));
  try {
    const recorrido = path.join(dir, 'recorrido-vinculacion.md');
    const goodPlan = path.join(dir, 'plan.md');
    const badPlan = path.join(dir, 'plan-malo.md');
    fs.writeFileSync(recorrido, walkthrough());
    fs.writeFileSync(goodPlan, FULL_PLAN);
    fs.writeFileSync(badPlan, plan(phase(1, { implement: ['R1.1'], tests: ['R1.1'] })));
    const run = (...args) => spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });

    const rGood = run(recorrido, goodPlan);
    assert.equal(rGood.status, 0, rGood.stdout + rGood.stderr);
    // control: an incomplete plan exits 1
    const rBad = run(recorrido, badPlan);
    assert.equal(rBad.status, 1, rBad.stdout + rBad.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an applied answer that no tests block cites gives p-sin-test', async () => {
  const mod = await load();
  const applied = { choices: { P1: 'b' }, outOfScope: new Set() };
  const bad = mod.checkCoverage(walkthrough(), FULL_PLAN, '', applied);
  assert.deepEqual(codes(bad), ['p-sin-test']);
  assert.ok(mentions(bad, 'p-sin-test', 'P1'), JSON.stringify(bad.errors));
  // control: the same answer cited inside a tests block is clean
  const cited = plan(
    phase(1, { implement: ['R1.1', 'R1.2'], tests: ['R1.1', 'R1.2', 'P1'] }),
    phase(2, { implement: ['R2.1'], tests: ['R2.1'] }),
  );
  assert.deepEqual(mod.checkCoverage(walkthrough(), cited, '', applied).errors, []);
});

test('a border in "## Bordes" that no tests block cites gives borde-sin-test', async () => {
  const mod = await load();
  const withBorder = walkthrough({ bordes: '- **P4** — el servidor tarda más de un minuto.' });
  const bad = mod.checkCoverage(withBorder, FULL_PLAN);
  assert.deepEqual(codes(bad), ['borde-sin-test']);
  assert.ok(mentions(bad, 'borde-sin-test', 'P4'), JSON.stringify(bad.errors));
  // control: the same border cited inside a tests block is clean
  const cited = plan(
    phase(1, { implement: ['R1.1', 'R1.2'], tests: ['R1.1', 'R1.2', 'P4'] }),
    phase(2, { implement: ['R2.1'], tests: ['R2.1'] }),
  );
  assert.deepEqual(mod.checkCoverage(withBorder, cited).errors, []);
});
