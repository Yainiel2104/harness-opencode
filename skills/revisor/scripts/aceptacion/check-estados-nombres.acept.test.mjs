// Run: node --test revisor/scripts/aceptacion/check-estados-nombres.acept.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';

// Dynamic imports: a missing export must fail inside the one test that needs it, never the whole file.
const loadEstados = () => import(new URL('../check-estados.mjs', import.meta.url).href);
const loadAplicar = () => import(new URL('../aplicar-bloques.mjs', import.meta.url).href);

const NOT_APPLICABLE = 'Eventos fijos que no aplican: Se corta (inventado); Reintentos agotados (inventado); '
  + 'Máquina perdida (inventado); Pausa o cuota (inventado); Volver atrás (inventado); '
  + 'Vuelta atrás falla (inventado); Fuera de orden (inventado)';

// Two paths to the final state, so `hecho` is reachable; the cell under test is en-espera x Falla.
function twoPathMachine(fallaCell) {
  return [
    '# Terreno', '', '## Máquinas de estado', '',
    '### M1 — Pedido de ejemplo (§1)',
    'Estados: pendiente, en-espera, hecho*',
    'Inicial: pendiente',
    NOT_APPLICABLE,
    '',
    '| Estado \\ Evento | Aceptar | Esperar | Termina bien | Falla | Llega dos veces |',
    '| --- | --- | --- | --- | --- | --- |',
    '| pendiente | → hecho · §1 "acepta" | → en-espera · §1 "espera" | imposible: aun no corre | imposible: aun no corre | imposible: aun no corre |',
    `| en-espera | imposible: no se acepta dos veces | = en-espera · §1 "sigue esperando" | imposible: no ha corrido | ${fallaCell} | = en-espera · §1 "se ignora" |`,
    '',
  ].join('\n');
}

function namedStatesMachine(statesLine) {
  return [
    '# Terreno', '', '## Máquinas de estado', '',
    '### M1 — Tarea de ejemplo (§1)',
    statesLine,
    'Inicial: inicio',
    `${NOT_APPLICABLE}; Termina bien (inventado); Falla (inventado); Llega dos veces (inventado)`,
    '',
    '| Estado \\ Evento | Aceptar |',
    '| --- | --- |',
    '| inicio | imposible: no aplica |',
    '',
  ].join('\n');
}

test('"Estados: en curso, hecho*" gives estado-con-espacio with the one-token suggestion', async () => {
  const { checkMachines } = await loadEstados();
  const errors = checkMachines(namedStatesMachine('Estados: en curso, hecho*')).errors
    .filter((e) => e.code === 'estado-con-espacio');
  assert.equal(errors.length, 1);
  assert.equal(errors[0].machine, 'M1');
  assert.equal(errors[0].detail, 'Estados: «en curso» → usa un solo token, p. ej. en-curso');
});

test('a repeated state name with a space gives a single estado-con-espacio', async () => {
  const { checkMachines } = await loadEstados();
  const errors = checkMachines(namedStatesMachine('Estados: en curso, en curso, hecho*')).errors
    .filter((e) => e.code === 'estado-con-espacio');
  assert.equal(errors.length, 1);
});

test('a "⚠ sin decidir: <motivo>" cell is open: no errors and it is listed in open', async () => {
  const { checkMachines } = await loadEstados();
  const result = checkMachines(twoPathMachine('⚠ sin decidir: falta saber si reintenta'));
  assert.deepEqual(result.errors, []);
  assert.ok(
    result.open.includes('M1 en-espera × Falla → ⚠ sin decidir: falta saber si reintenta'),
    `open was ${JSON.stringify(result.open)}`,
  );
});

test('"⚠ sin decidir:" with no reason gives sin-decidir-sin-motivo', async () => {
  const { checkMachines } = await loadEstados();
  const errors = checkMachines(twoPathMachine('⚠ sin decidir:')).errors;
  const missing = errors.find((e) => e.code === 'sin-decidir-sin-motivo');
  assert.ok(missing, `expected sin-decidir-sin-motivo, got ${JSON.stringify(errors.map((e) => e.code))}`);
  assert.equal(missing.machine, 'M1');
  assert.equal(missing.detail, 'en-espera × Falla');
});

test('"⚠ Sin Decidir: x" is an open cell, matched without regard to case', async () => {
  const { checkMachines } = await loadEstados();
  const result = checkMachines(twoPathMachine('⚠ Sin Decidir: x'));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.open, ['M1 en-espera × Falla → ⚠ Sin Decidir: x']);
});

test('probeOptions reports statesChecked true for a spec whose only open cell is "⚠ sin decidir:"', async () => {
  const { probeOptions } = await loadAplicar();
  const spec = twoPathMachine('⚠ sin decidir: falta saber si reintenta');
  const result = probeOptions(spec, { findings: new Map(), errors: [] });
  assert.equal(result.statesChecked, true);
});
