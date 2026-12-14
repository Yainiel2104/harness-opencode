// Acceptance: node --test revisor/scripts/aceptacion/check-matriz-casos.acept.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Dynamic import: a load failure must fail inside each test, never the whole file.
const load = () => import(new URL('../check-matriz.mjs', import.meta.url).href);
const cliPath = fileURLToPath(new URL('../check-matriz.mjs', import.meta.url));
const USAGE = 'uso: node check-matriz.mjs <matriz.md> [<recorrido.md>] | --casos <matriz.md> [<recorrido.md>]';

const PASADAS = '## Pasadas\n\n| Pasada | Perspectiva | Qué se atacó | ⚠ nuevos |\n| --- | --- | --- | --- |\n| 1 | Transiciones | Tablas M1 | 2 |\n| 2 | Transiciones | Adversarial | 0 |\n';
const matrix = (rows) =>
  `# Matriz — Vinculación\n\n${PASADAS}\n## C1 — Vincular cuenta (usuario)\n\n| Dimensión | Estado | Evidencia |\n| --- | --- | --- |\n${rows.join('\n')}\n`;
const TWO_CELLS = ['| ME-1 · Sesión web | ⚠ P1 | no hay equivalente |', '| CO-3 estado | ⚠ P1 | dos pestañas |'];

const annex = (id, extra = [], overrides = {}) => {
  const fields = {
    'Cita del spec': '§3.2 "si la verificación falla"',
    'Por qué es un hueco real': 'no se sabe qué se ve',
    Recomendada: 'mostrar el error',
    Gravedad: 'bloqueante',
    'Va a': 'Preguntas',
    Celdas: 'C1 × ME-1, C1 × CO-3',
    Conceptos: 'ninguno',
    ...overrides,
  };
  const lines = [...Object.entries(fields), ...extra].map(([n, v]) => `- **${n}:** ${v}`);
  return [`### P${id} — título ${id}`, ...lines, ''].join('\n');
};
const walkthrough = (annexText) => [
  '# Recorrido — Vinculación', '', 'Fuente: `spec.md` · Ronda 1 · 2026-11-19', '',
  '## Recorridos', '', '### R1 — Vincular cuenta (trader)', '1. Entro a Cuentas. Se ve: "nada".', '',
  '## Preguntas', '', '**P1 — ¿qué se ve si falla?**', '- a) un error → claro', '',
  '## Aplicados con la recomendada', '', 'Ninguno.', '',
  '## Bordes', '', 'Ninguno.', '',
  '## Supuestos', '', 'Ninguno.', '',
  '## No incluye', '', '- Varias cuentas.', '',
  '## Riesgos para el plan', '', 'Ninguno.', '',
  '## Anexo de hallazgos', '', annexText,
].join('\n');

const withFiles = (files, fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acept-casos-'));
  try {
    const paths = Object.fromEntries(Object.entries(files).map(([name, text]) => {
      const file = path.join(dir, name);
      fs.writeFileSync(file, text);
      return [name, file];
    }));
    return fn(paths, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
const cli = (...args) => spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });

test('--casos <matriz> with ⚠ P1 in two cells exits 0 and prints "1 hallazgos · 2 casos"', () => {
  withFiles({ 'm.md': matrix(TWO_CELLS) }, (p) => {
    const result = cli('--casos', p['m.md']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /^P1\b/m);
    assert.match(result.stdout, /1 hallazgos · 2 casos/);
  });
});

test('--casos <matriz> without any ⚠ prints "0 hallazgos · 0 casos" and exits 0', () => {
  withFiles({ 'm.md': matrix(['| CV-3 cambiar | cubierto | §3 "x" |']) }, (p) => {
    const result = cli('--casos', p['m.md']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /0 hallazgos · 0 casos/);
  });
});

test('--casos with a refuted ⚠ in the evidence does not list that P', () => {
  const rows = [...TWO_CELLS, '| CV-3 cambiar | cubierto | (refutación) era ⚠ P3 |'];
  withFiles({ 'm.md': matrix(rows) }, (p) => {
    const result = cli('--casos', p['m.md']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.doesNotMatch(result.stdout, /P3/);
    assert.match(result.stdout, /1 hallazgos · 2 casos/);
  });
});

test('--casos with 2000 ⚠ rows prints "2000 hallazgos · 2000 casos"', () => {
  const rows = Array.from({ length: 2000 }, (_, i) => `| ME-${i + 1} | ⚠ P${i + 1} | x |`);
  withFiles({ 'm.md': matrix(rows) }, (p) => {
    const result = cli('--casos', p['m.md']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /2000 hallazgos · 2000 casos/);
  });
});

test('--casos <matriz> <recorrido> keeps listing the state-table cells of Celdas', () => {
  const w = walkthrough(annex(1, [], { Celdas: 'C1 × ME-1, C1 × CO-3; M2 inicial × Reiniciar la app' }));
  withFiles({ 'm.md': matrix(TWO_CELLS), 'r.md': w }, (p) => {
    const result = cli('--casos', p['m.md'], p['r.md']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /M2 inicial × Reiniciar la app/);
    assert.match(result.stdout, /1 hallazgos · 3 casos/);
    // without the walkthrough the state cell is not listed
    const alone = cli('--casos', p['m.md']);
    assert.equal(alone.status, 0, alone.stdout + alone.stderr);
    assert.doesNotMatch(alone.stdout, /M2 inicial/);
  });
});

test('--casos with no paths or with three paths prints the USAGE and exits 2', () => {
  withFiles({ 'm.md': matrix(TWO_CELLS), 'r.md': walkthrough(annex(1)), 'o.md': 'x' }, (p) => {
    const none = cli('--casos');
    assert.equal(none.status, 2);
    assert.equal(none.stderr.trim(), USAGE);
    const three = cli('--casos', p['m.md'], p['r.md'], p['o.md']);
    assert.equal(three.status, 2);
    assert.equal(three.stderr.trim(), USAGE);
  });
});

test('--casos <missing file> says "no se pudo leer" and exits 2', () => {
  const result = cli('--casos', path.join(os.tmpdir(), 'noexiste-acept-casos.md'));
  assert.equal(result.status, 2);
  assert.match(result.stderr, /no se pudo leer/);
});

test('casesOfFindings(matriz) without walkthrough returns the P with title "" and its two cells', async () => {
  const mod = await load();
  const cases = mod.casesOfFindings(matrix(TWO_CELLS));
  assert.deepEqual(cases, [{ id: 'P1', title: '', cells: [
    { where: 'C1 × ME-1 · Sesión web', evidence: 'no hay equivalente' },
    { where: 'C1 × CO-3 estado', evidence: 'dos pestañas' },
  ] }]);
});

test('an annex field "Opciones" gives campo-desconocido with "P1: Opciones"', async () => {
  const mod = await load();
  const r = mod.checkWalkthrough(walkthrough(annex(1, [['Opciones', 'a, b']])));
  assert.deepEqual(r.errors.filter((e) => e.code === 'campo-desconocido'),
    [{ code: 'campo-desconocido', where: 'P1', detail: 'P1: Opciones' }]);
  // control: the same annex without the extra field has no campo-desconocido
  const clean = mod.checkWalkthrough(walkthrough(annex(1)));
  assert.deepEqual(clean.errors.filter((e) => e.code === 'campo-desconocido'), []);
});

test('a lowercase "cita del spec" gives campo-desconocido and campo-faltante of "Cita del spec"', async () => {
  const mod = await load();
  const text = annex(1, [['cita del spec', '§3 "x"']]).replace(/- \*\*Cita del spec:\*\*.*\n/, '');
  const r = mod.checkWalkthrough(walkthrough(text));
  const pairs = r.errors.map((e) => `${e.code}|${e.detail}`);
  assert.ok(pairs.includes('campo-desconocido|P1: cita del spec'), pairs.join('\n'));
  assert.ok(pairs.includes('campo-faltante|P1: Cita del spec'), pairs.join('\n'));
});

test('node check-matriz.mjs without arguments prints the new USAGE', () => {
  const result = cli();
  assert.equal(result.status, 2);
  assert.equal(result.stderr.trim(), USAGE);
});
