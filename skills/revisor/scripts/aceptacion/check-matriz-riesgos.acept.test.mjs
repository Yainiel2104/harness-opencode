// Acceptance: node --test revisor/scripts/aceptacion/check-matriz-riesgos.acept.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Dynamic import: what a phase adds may not exist yet, and that must fail inside each test.
const load = () => import(new URL('../check-matriz.mjs', import.meta.url).href);
const cliPath = fileURLToPath(new URL('../check-matriz.mjs', import.meta.url));

// ---- fixtures --------------------------------------------------------------------------------
const MATRIX = [
  '# Matriz — Vinculación',
  '',
  '## Pasadas',
  '',
  '| Pasada | Perspectiva | Qué se atacó | ⚠ nuevos |',
  '| --- | --- | --- | --- |',
  '| 1 | Transiciones | Tablas M1 | 9 |',
  '| 2 | Transiciones | Adversarial | 0 |',
  '',
  '## C1 — Vincular cuenta (usuario)',
  '',
  '| Dimensión | Estado | Evidencia |',
  '| --- | --- | --- |',
  '| CV-3 cambiar | cubierto | §3.4 "editar el servidor" |',
  '',
].join('\n');

const annex = (id, gravedad, vaA) =>
  [
    `### P${id} — título ${id}`,
    '- **Cita del spec:** §3.2 "si la verificación falla"',
    '- **Por qué es un hueco real:** no se sabe qué se ve',
    '- **Recomendada:** mostrar el error',
    `- **Gravedad:** ${gravedad}`,
    `- **Va a:** ${vaA}`,
    '- **Celdas:** C1 × FA-1',
    '- **Conceptos:** ninguno',
    '',
  ].join('\n');

const SECTIONS = {
  Recorridos: '### R1 — Vincular cuenta (trader)\n1. Entro a Cuentas. Se ve: "nada".\n',
  Preguntas: '**P1 — ¿qué se ve si falla?**\n- a) un error → claro\n',
  'Aplicados con la recomendada': '- **P2** — se avisa al terminar.\n',
  Bordes: '- **P3** — pasa algo raro.\n',
  Supuestos: '- **S1** — el botón se desactiva.\n',
  'No incluye': '- Varias cuentas.\n',
  'Riesgos para el plan': 'Ninguno.\n',
  'Anexo de hallazgos': [
    annex(1, 'bloqueante', 'Preguntas'),
    annex(2, 'bloqueante', 'Aplicados con la recomendada'),
    annex(3, 'borde', 'Bordes'),
  ].join('\n'),
};
const ORDER = Object.keys(SECTIONS);

const walkthrough = (riesgos) => {
  const sections = { ...SECTIONS, 'Riesgos para el plan': riesgos };
  const body = ORDER.map((name) => `## ${name}\n\n${sections[name]}`).join('\n');
  return `# Recorrido — Vinculación\n\nFuente: \`spec.md\` · Ronda 1 · 2026-11-19\n\n${body}`;
};

test('a risk "- **R1** — x" gives riesgo-id-viejo with where R1', async () => {
  const mod = await load();
  // control: the same walkthrough with "Ninguno." is clean
  assert.deepEqual(mod.checkWalkthrough(walkthrough('Ninguno.\n')).errors, []);
  const result = mod.checkWalkthrough(walkthrough('- **R1** — x\n'));
  assert.deepEqual(result.errors, [
    { code: 'riesgo-id-viejo', where: 'R1', detail: 'R1: el id de un riesgo es RP<n>' },
  ]);
});

test('a risk "- **R1.2** — x" gives riesgo-id-viejo with where R1.2', async () => {
  const mod = await load();
  // control: the new id RP1 gives no riesgo-id-viejo
  assert.deepEqual(
    mod.checkWalkthrough(walkthrough('- **RP1** — x\n')).errors.filter((e) => e.code === 'riesgo-id-viejo'),
    [],
  );
  const result = mod.checkWalkthrough(walkthrough('- **R1.2** — x\n'));
  assert.deepEqual(result.errors, [
    { code: 'riesgo-id-viejo', where: 'R1.2', detail: 'R1.2: el id de un riesgo es RP<n>' },
  ]);
});

test('the CLI with a walkthrough that has an old risk id exits 1 and prints the error line', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acept-'));
  try {
    const matrix = path.join(dir, 'x.matriz.md');
    const clean = path.join(dir, 'limpio.md');
    const old = path.join(dir, 'viejo.md');
    fs.writeFileSync(matrix, MATRIX);
    fs.writeFileSync(clean, walkthrough('Ninguno.\n'));
    fs.writeFileSync(old, walkthrough('- **R1** — x\n'));
    const run = (...args) => spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });

    // control: the clean walkthrough exits 0
    const rClean = run(matrix, clean);
    assert.equal(rClean.status, 0, rClean.stdout + rClean.stderr);

    const rOld = run(matrix, old);
    assert.equal(rOld.status, 1, rOld.stdout + rOld.stderr);
    assert.match(rOld.stdout, /ERROR riesgo-id-viejo R1: R1: el id de un riesgo es RP<n>/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
