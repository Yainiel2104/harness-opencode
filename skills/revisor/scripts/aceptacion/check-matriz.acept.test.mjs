// Acceptance: node --test revisor/scripts/aceptacion/check-matriz.acept.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Dynamic import: the module under test may not exist yet, and that must fail inside each test.
const load = () => import(new URL('../check-matriz.mjs', import.meta.url).href);
const cliPath = fileURLToPath(new URL('../check-matriz.mjs', import.meta.url));

const codes = (result) => result.errors.map((e) => e.code);

// ---- matrix fixtures -------------------------------------------------------------------------
const pasadas = (rows) =>
  [
    '## Pasadas',
    '',
    '| Pasada | Perspectiva | Qué se atacó | ⚠ nuevos |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');

const PASADAS_OK = pasadas(['| 1 | Transiciones | Tablas M1 | 9 |', '| 2 | Transiciones | Adversarial | 0 |']);

const capability = (rows) =>
  [
    '## C1 — Vincular cuenta (usuario)',
    '',
    '| Dimensión | Estado | Evidencia |',
    '| --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');

const matrix = (cells, pas = PASADAS_OK) => `# Matriz — Vinculación\n\n${pas}\n${capability(cells)}`;

// ---- walkthrough fixtures --------------------------------------------------------------------
const annex = (id, { gravedad = 'bloqueante', vaA = 'Preguntas', omit = [] } = {}) => {
  const fields = {
    'Cita del spec': '§3.2 "si la verificación falla"',
    'Por qué es un hueco real': 'no se sabe qué se ve',
    Recomendada: 'mostrar el error',
    Gravedad: gravedad,
    'Va a': vaA,
    Celdas: 'C1 × FA-1',
    Conceptos: 'ninguno',
  };
  const lines = Object.entries(fields)
    .filter(([name]) => !omit.includes(name))
    .map(([name, value]) => `- **${name}:** ${value}`);
  return [`### P${id} — título ${id}`, ...lines, ''].join('\n');
};

const DEFAULT_SECTIONS = {
  Recorridos: '### R1 — Vincular cuenta (trader)\n1. Entro a Cuentas. Se ve: "nada".\n',
  Preguntas: '**P1 — ¿qué se ve si falla?**\n- a) un error → claro\n',
  'Aplicados con la recomendada': '- **P2** — se avisa al terminar.\n',
  Bordes: '- **P3** — pasa algo raro.\n',
  Supuestos: '- **S1** — el botón se desactiva.\n',
  'No incluye': '- Varias cuentas.\n',
  'Riesgos para el plan': 'Ninguno.\n',
  'Anexo de hallazgos': [
    annex(1, { gravedad: 'bloqueante', vaA: 'Preguntas' }),
    annex(2, { gravedad: 'bloqueante', vaA: 'Aplicados con la recomendada' }),
    annex(3, { gravedad: 'borde', vaA: 'Bordes' }),
  ].join('\n'),
};
const ORDER = [
  'Recorridos',
  'Preguntas',
  'Aplicados con la recomendada',
  'Bordes',
  'Supuestos',
  'No incluye',
  'Riesgos para el plan',
  'Anexo de hallazgos',
];

const walkthrough = ({ over = {}, omit = [] } = {}) => {
  const sections = { ...DEFAULT_SECTIONS, ...over };
  const body = ORDER.filter((name) => !omit.includes(name))
    .map((name) => `## ${name}\n\n${sections[name]}`)
    .join('\n');
  return `# Recorrido — Vinculación\n\nFuente: \`spec.md\` · Ronda 1 · 2026-11-19\n\n${body}`;
};

test('a cell with the state "pendiente" gives estado-invalido', async () => {
  const mod = await load();
  const bad = mod.checkMatrix(matrix(['| D-TR-1 desvincular | pendiente | falta revisar |']));
  assert.deepEqual(codes(bad), ['estado-invalido']);
  // control: the four valid states give no error
  const good = mod.checkMatrix(
    matrix([
      '| CV-3 cambiar | cubierto | §3.4 “editar el servidor” |',
      '| FA-1 datos | ⚠ P1 | §3.2 no dice qué se ve |',
      '| FA-4 móvil | supuesto S1 | se reintenta |',
      '| DI-1 dinero | no aplica | no hay cobro |',
    ]),
  );
  assert.deepEqual(good.errors, []);
});

test('"cubierto" without a quoted citation gives cubierto-sin-cita', async () => {
  const mod = await load();
  const bad = mod.checkMatrix(matrix(['| CV-3 cambiar | cubierto | §3.4 sin comillas |']));
  assert.deepEqual(codes(bad), ['cubierto-sin-cita']);
  // control: the same cell with a quoted citation is clean
  const good = mod.checkMatrix(matrix(['| CV-3 cambiar | cubierto | §3.4 "editar el servidor" |']));
  assert.deepEqual(good.errors, []);
});

test('a perspective whose last pass is not 0 gives perspectiva-sin-saturar', async () => {
  const mod = await load();
  const cells = ['| CV-3 cambiar | cubierto | §3.4 "editar el servidor" |'];
  const bad = mod.checkMatrix(
    matrix(cells, pasadas(['| 1 | Transiciones | Tablas M1 | 9 |', '| 2 | Transiciones | Adversarial | 2 |'])),
  );
  assert.deepEqual(codes(bad), ['perspectiva-sin-saturar']);
  // control: a first pass with findings is fine as long as the last pass is 0
  const good = mod.checkMatrix(matrix(cells, PASADAS_OK));
  assert.deepEqual(good.errors, []);
  // the LAST pass decides, not the first: 0 then 5 is not saturated
  const reversed = mod.checkMatrix(
    matrix(cells, pasadas(['| 1 | Transiciones | Tablas M1 | 0 |', '| 2 | Transiciones | Adversarial | 5 |'])),
  );
  assert.deepEqual(codes(reversed), ['perspectiva-sin-saturar']);
});

test('a P listed in Preguntas and in Aplicados gives p-en-dos-destinos', async () => {
  const mod = await load();
  const bad = mod.checkWalkthrough(
    walkthrough({
      over: {
        'Aplicados con la recomendada': '- **P1** — se aplica.\n',
        'Anexo de hallazgos': [
          annex(1, { gravedad: 'bloqueante', vaA: 'Preguntas' }),
          annex(3, { gravedad: 'borde', vaA: 'Bordes' }),
        ].join('\n'),
      },
    }),
  );
  assert.deepEqual(codes(bad), ['p-en-dos-destinos']);
  // control: the default walkthrough, each P in exactly one destination, is clean
  const good = mod.checkWalkthrough(walkthrough());
  assert.deepEqual(good.errors, []);
});

test('a walkthrough without "## Bordes" gives seccion-faltante', async () => {
  const mod = await load();
  const onlyBlockers = {
    'Anexo de hallazgos': [
      annex(1, { gravedad: 'bloqueante', vaA: 'Preguntas' }),
      annex(2, { gravedad: 'bloqueante', vaA: 'Aplicados con la recomendada' }),
    ].join('\n'),
  };
  const bad = mod.checkWalkthrough(walkthrough({ over: onlyBlockers, omit: ['Bordes'] }));
  assert.deepEqual(codes(bad), ['seccion-faltante']);
  // control: the same document with the section present is clean
  const good = mod.checkWalkthrough(walkthrough({ over: { ...onlyBlockers, Bordes: 'Ninguno.\n' } }));
  assert.deepEqual(good.errors, []);
});

test('a P with "Gravedad: borde" and "Va a: Preguntas" gives destino-por-gravedad', async () => {
  const mod = await load();
  const mismatched = {
    Preguntas: '**P1 — ¿qué se ve si falla?**\n- a) un error → claro\n\n**P3 — algo raro**\n- a) x → y\n',
    Bordes: 'Ninguno.\n',
    'Anexo de hallazgos': [
      annex(1, { gravedad: 'bloqueante', vaA: 'Preguntas' }),
      annex(2, { gravedad: 'bloqueante', vaA: 'Aplicados con la recomendada' }),
      annex(3, { gravedad: 'borde', vaA: 'Preguntas' }),
    ].join('\n'),
  };
  const bad = mod.checkWalkthrough(walkthrough({ over: mismatched }));
  assert.deepEqual(codes(bad), ['destino-por-gravedad']);
  // control: the same P as a borde that goes to Bordes is clean
  const good = mod.checkWalkthrough(walkthrough());
  assert.deepEqual(good.errors, []);
});

test('an annex P without Gravedad gives campo-faltante', async () => {
  const mod = await load();
  const missing = {
    'Anexo de hallazgos': [
      annex(1, { gravedad: 'bloqueante', vaA: 'Preguntas' }),
      annex(2, { gravedad: 'bloqueante', vaA: 'Aplicados con la recomendada', omit: ['Gravedad'] }),
      annex(3, { gravedad: 'borde', vaA: 'Bordes' }),
    ].join('\n'),
  };
  const bad = mod.checkWalkthrough(walkthrough({ over: missing }));
  assert.deepEqual(codes(bad), ['campo-faltante']);
  // control: with the field present it is clean
  assert.deepEqual(mod.checkWalkthrough(walkthrough()).errors, []);
});

test('the CLI exits 1 on a bad matrix, 0 on a good one and 2 without arguments', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acept-'));
  try {
    const bad = path.join(dir, 'bad.matriz.md');
    const good = path.join(dir, 'good.matriz.md');
    fs.writeFileSync(bad, matrix(['| D-TR-1 desvincular | pendiente | falta revisar |']));
    fs.writeFileSync(good, matrix(['| CV-3 cambiar | cubierto | §3.4 "editar el servidor" |']));
    const run = (...args) => spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });

    const rBad = run(bad);
    assert.equal(rBad.status, 1, rBad.stderr);
    assert.match(rBad.stdout, /ERROR estado-invalido/);

    const rGood = run(good);
    assert.equal(rGood.status, 0, rGood.stdout + rGood.stderr);

    const rNone = run();
    assert.equal(rNone.status, 2, rNone.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
