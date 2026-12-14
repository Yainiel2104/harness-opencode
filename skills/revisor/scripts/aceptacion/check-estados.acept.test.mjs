// Run: node --test revisor/scripts/aceptacion/check-estados.acept.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as mod from '../check-estados.mjs';

const SCRIPT = fileURLToPath(new URL('../check-estados.mjs', import.meta.url));

const ALL_LABELS = ['Termina bien', 'Falla', 'Se corta', 'Reintentos agotados', 'Máquina perdida',
  'Pausa o cuota', 'Volver atrás', 'Vuelta atrás falla', 'Llega dos veces', 'Fuera de orden'];

// One machine: states a -> b*. `columns` are event headers (first cell of each row goes to b, the rest are impossible).
function buildMachine({ columns, declaration, cite = '§1 "arranca"' }) {
  const headers = ['Aprobar', ...columns];
  const cells = [`→ b · ${cite}`, ...columns.map(() => 'imposible: no aplica aquí')];
  return [
    '# Terreno', '', '## Máquinas de estado', '',
    '### M1 — Demo (§1)',
    'Estados: a, b*',
    'Inicial: a',
    ...(declaration ? [declaration] : []),
    '',
    `| Estado \\ Evento | ${headers.join(' | ')} |`,
    `| --- | ${headers.map(() => '---').join(' | ')} |`,
    `| a | ${cells.join(' | ')} |`,
    '',
  ].join('\n');
}

const codesOf = (text) => mod.checkMachines(text).errors.map((e) => e.code);

test('FIXED_EVENTS is the agreed list of ten labels', () => {
  assert.deepEqual(mod.FIXED_EVENTS, ALL_LABELS);
});

test('a pipe inside a quoted citation does not split the cell', () => {
  assert.deepEqual(mod.splitRow('| a | → b · §1 "usa a|b" |'), ['a', '→ b · §1 "usa a|b"']);
  const text = buildMachine({ columns: ALL_LABELS, cite: '§1 "usa a|b"' });
  assert.equal(codesOf(text).filter((c) => c === 'celda-invalida').length, 0);
  assert.deepEqual(mod.checkMachines(text).errors, []);
});

test('an escaped pipe inside a cell becomes a plain pipe', () => {
  assert.deepEqual(mod.splitRow('| a | x \\| y |'), ['a', 'x | y']);
});

test('a file with no machines and no declaration is a sin-maquinas error, and the CLI exits 1', () => {
  const text = '# Terreno\n\nNada.\n';
  const err = mod.checkMachines(text).errors.find((e) => e.code === 'sin-maquinas');
  assert.ok(err, 'expected a sin-maquinas error');
  assert.equal(err.machine, '—');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acept-'));
  const file = path.join(dir, 'terreno.md');
  fs.writeFileSync(file, text);
  const run = spawnSync(process.execPath, [SCRIPT, file]);
  assert.equal(run.status, 1);
});

test('the "Sin máquinas de estado" declaration clears the sin-maquinas error', () => {
  assert.ok(codesOf('# Terreno\n\nNada.\n').includes('sin-maquinas'), 'control: without the declaration it is an error');
  assert.deepEqual(mod.checkMachines('Sin máquinas de estado: refactor sin estado\n').errors, []);
});

test('a fixed event with neither column nor declaration is evento-fijo-faltante', () => {
  const text = buildMachine({ columns: ALL_LABELS.filter((l) => l !== 'Llega dos veces') });
  const err = mod.checkMachines(text).errors.find((e) => e.code === 'evento-fijo-faltante');
  assert.ok(err, 'expected evento-fijo-faltante');
  assert.equal(err.detail, 'Llega dos veces');
});

test('a declaration with an empty reason is evento-fijo-sin-motivo', () => {
  const text = buildMachine({
    columns: ALL_LABELS.filter((l) => l !== 'Falla'),
    declaration: 'Eventos fijos que no aplican: Falla ()',
  });
  assert.ok(codesOf(text).includes('evento-fijo-sin-motivo'));
});

test('a declaration of an unknown label is evento-fijo-desconocido', () => {
  const text = buildMachine({
    columns: ALL_LABELS,
    declaration: 'Eventos fijos que no aplican: Lluvia (no aplica)',
  });
  assert.ok(codesOf(text).includes('evento-fijo-desconocido'));
});

test('an accent-less column header covers the accented fixed label', () => {
  const columns = ALL_LABELS.map((l) => (l === 'Máquina perdida' ? 'Maquina perdida' : l));
  const without = buildMachine({ columns: ALL_LABELS.filter((l) => l !== 'Máquina perdida') });
  assert.ok(
    mod.checkMachines(without).errors.some((e) => e.code === 'evento-fijo-faltante' && e.detail === 'Máquina perdida'),
    'control: without the column the label is missing',
  );
  const result = mod.checkMachines(buildMachine({ columns }));
  assert.ok(result.machines === 1 && result.cells > 0, 'machine must be parsed');
  assert.equal(result.errors.filter((e) => e.code === 'evento-fijo-faltante' && e.detail === 'Máquina perdida').length, 0);
  assert.deepEqual(result.errors, []);
});
