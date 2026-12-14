import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  parseSteps,
  parseTables,
  parsePlanPhases,
  parseOutOfScope,
  checkCoverage,
  renderCoverage,
  writeAtomically,
  localDate,
} from './check-cobertura.mjs';

const cliPath = fileURLToPath(new URL('./check-cobertura.mjs', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });

const codes = (result) => result.errors.map((e) => e.code);
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cobertura-'));

// ---- fixtures ---------------------------------------------------------------------------------
const walkthrough = ({ bordes = '', extraRecorridos = '' } = {}) => [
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
  extraRecorridos,
  '',
  '## Bordes',
  '',
  bordes,
  '',
].join('\n');

const phase = (number, { implement = [], tests = [], heading = `### Fase ${number} — título ${number}` } = {}) => [
  heading,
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

// ---- the 21 rows of the phase table -----------------------------------------------------------
test('fila 1: R1 (2 pasos) y R2 (1), plan que los cita en criterio y pruebas, da 0 errores', () => {
  const result = checkCoverage(walkthrough(), FULL_PLAN);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.rows, [
    { step: 'R1.1', implements: [1], tests: [1] },
    { step: 'R1.2', implements: [1], tests: [1] },
    { step: 'R2.1', implements: [2], tests: [2] },
  ]);
  assert.deepEqual(result.phasesWithoutStep, []);
});

test('fila 2: un paso que ninguna fase cita da paso-sin-fase', () => {
  const result = checkCoverage(walkthrough(), plan(
    phase(1, { implement: ['R1.1'], tests: ['R1.1'] }),
    phase(2, { implement: ['R2.1'], tests: ['R2.1'] }),
  ));
  assert.deepEqual(result.errors, [
    { code: 'paso-sin-fase', where: 'R1.2', detail: 'R1.2 no la cita ninguna fase del plan' },
  ]);
});

test('fila 3: un paso citado solo en Qué hacer da paso-sin-prueba', () => {
  const result = checkCoverage(walkthrough(), plan(
    phase(1, { implement: ['R1.1', 'R1.2'], tests: ['R1.1'] }),
    phase(2, { implement: ['R2.1'], tests: ['R2.1'] }),
  ));
  assert.deepEqual(result.errors, [
    { code: 'paso-sin-prueba', where: 'R1.2', detail: 'R1.2 lo cita F1 pero ningún bloque **Tests de aceptación**' },
  ]);
});

test('fila 4: spec con M1 y M2 y pruebas que citan solo M1 da tabla-sin-test M2', () => {
  const result = checkCoverage(walkthrough(), plan(
    phase(1, { implement: ['R1.1', 'R1.2'], tests: ['R1.1', 'R1.2', 'M1'] }),
    phase(2, { implement: ['R2.1'], tests: ['R2.1'] }),
  ), spec);
  assert.deepEqual(result.errors, [
    { code: 'tabla-sin-test', where: 'M2', detail: 'M2 no la cita ningún bloque **Tests de aceptación**' },
  ]);
  assert.deepEqual(result.tables, [{ id: 'M1', tests: [1] }, { id: 'M2', tests: [] }]);
});

test('fila 5: una fase que cita R9.9 da paso-inexistente', () => {
  const result = checkCoverage(walkthrough(), plan(
    phase(1, { implement: ['R1.1', 'R1.2', 'R9.9'], tests: ['R1.1', 'R1.2'] }),
    phase(2, { implement: ['R2.1'], tests: ['R2.1'] }),
  ));
  assert.deepEqual(result.errors, [
    { code: 'paso-inexistente', where: 'R9.9', detail: 'F1 cita R9.9 y el recorrido no tiene ese paso' },
  ]);
});

test('fila 6: una prueba que cita M7 con un spec que solo tiene M1 da tabla-inexistente', () => {
  const onlyM1 = '### M1 — Estado\n';
  const result = checkCoverage(walkthrough(), plan(
    phase(1, { implement: ['R1.1', 'R1.2'], tests: ['R1.1', 'R1.2', 'M1', 'M7'] }),
    phase(2, { implement: ['R2.1'], tests: ['R2.1'] }),
  ), onlyM1);
  assert.deepEqual(result.errors, [
    { code: 'tabla-inexistente', where: 'M7', detail: 'F1 cita M7 y el spec no tiene esa tabla' },
  ]);
});

test('fila 7: R2 con solo un ⚠ y sin pasos numerados no aporta pasos', () => {
  const text = [
    '## Recorridos', '',
    '### R1 — Uno', '1. Entro.', '',
    '### R2 — Dos', '⚠ P1 — Datos incorrectos: el spec no dice qué veo.', '',
  ].join('\n');
  assert.deepEqual(parseSteps(text), ['R1.1']);
});

test('fila 8: un recorrido sin ningún paso da sin-pasos', () => {
  const result = checkCoverage('## Recorridos\n\n### R1 — Uno\n⚠ P1 — nada\n', FULL_PLAN);
  assert.ok(codes(result).includes('sin-pasos'), JSON.stringify(result.errors));
  assert.deepEqual(result.rows, []);
});

test('fila 9: un plan sin ### Fase da sin-fases', () => {
  const result = checkCoverage(walkthrough(), '# Plan\n\nNada que ejecutar.\n');
  assert.deepEqual(codes(result), ['sin-fases']);
});

test('fila 10: ### Fase 3 dentro de un bloque ``` del plan no es una fase', () => {
  const text = plan(phase(1, { implement: ['R1.1'], tests: ['R1.1'] })) +
    '\n```markdown\n### Fase 3 — de ejemplo\n```\n';
  assert.deepEqual(parsePlanPhases(text).map((p) => p.number), [1]);
  // the fence also hides a `##`-level heading that would otherwise end the phase
  const withHeadingInside = '### Fase 1 — a\n\n```\n## no es encabezado\n```\n\nR1.1 sigue en la fase.\n';
  const [only] = parsePlanPhases(withHeadingInside);
  assert.match(only.text, /R1\.1 sigue en la fase/);
});

test('fila 11: R12-1 (con guion) no es una ref de paso', () => {
  const result = checkCoverage(walkthrough(), plan(
    phase(1, { implement: ['R1.1', 'R1.2', 'R12-1'], tests: ['R1.1', 'R1.2'] }),
    phase(2, { implement: ['R2.1'], tests: ['R2.1'] }),
  ));
  assert.deepEqual(result.errors, []);
});

test('fila 12: una fase que no cita ningún paso va a phasesWithoutStep', () => {
  const result = checkCoverage(walkthrough(), plan(
    phase(1),
    phase(2, { implement: ['R1.1', 'R1.2', 'R2.1'], tests: ['R1.1', 'R1.2', 'R2.1'] }),
  ));
  assert.deepEqual(result.phasesWithoutStep, [1]);
  assert.deepEqual(result.errors, []);
});

test('fila 13: --escribir sobre un recorrido con ## Cobertura del plan la reemplaza, no la duplica', () => {
  const dir = tmpDir();
  try {
    const recorrido = path.join(dir, 'recorrido-x.md');
    const planFile = path.join(dir, 'plan.md');
    fs.writeFileSync(recorrido, `${walkthrough()}\n## Cobertura del plan\n\nviejo contenido\n`);
    fs.writeFileSync(planFile, FULL_PLAN);
    const first = run(recorrido, planFile, '--escribir');
    assert.equal(first.status, 0, first.stdout + first.stderr);
    const afterFirst = fs.readFileSync(recorrido, 'utf8');
    assert.equal(run(recorrido, planFile, '--escribir').status, 0);
    const afterSecond = fs.readFileSync(recorrido, 'utf8');
    assert.equal(afterSecond, afterFirst);
    assert.equal(afterSecond.split('\n').filter((l) => /^## Cobertura del plan\s*$/.test(l)).length, 1);
    assert.ok(!afterSecond.includes('viejo contenido'));
    assert.ok(afterSecond.includes('## Bordes'), 'the sections before the coverage stay');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('fila 14: archivos con CRLF dan el mismo resultado', () => {
  const crlf = (s) => s.replace(/\n/g, '\r\n');
  assert.deepEqual(
    checkCoverage(crlf(walkthrough()), crlf(FULL_PLAN), crlf(spec)),
    checkCoverage(walkthrough(), FULL_PLAN, spec),
  );
  assert.deepEqual(parseSteps(crlf(walkthrough())), parseSteps(walkthrough()));
  assert.deepEqual(parseTables(crlf(spec)), ['M1', 'M2']);
  assert.deepEqual(parsePlanPhases(crlf(FULL_PLAN)), parsePlanPhases(FULL_PLAN));
});

test('fila 15: M1 citado fuera del bloque de pruebas no cuenta como test de la tabla', () => {
  const result = checkCoverage(walkthrough(), plan(
    phase(1, { implement: ['R1.1', 'R1.2', 'M1', 'M2'], tests: ['R1.1', 'R1.2'] }),
    phase(2, { implement: ['R2.1'], tests: ['R2.1'] }),
  ), spec);
  assert.deepEqual(codes(result), ['tabla-sin-test', 'tabla-sin-test']);
  assert.deepEqual(result.tables, [{ id: 'M1', tests: [] }, { id: 'M2', tests: [] }]);
});

test('fila 16: P1 elegida (P1-b no está fuera de alcance) y sin prueba que cite P1 da p-sin-test', () => {
  const applied = { choices: { P1: 'b' }, outOfScope: new Set() };
  const result = checkCoverage(walkthrough(), FULL_PLAN, '', applied);
  assert.deepEqual(result.errors, [
    { code: 'p-sin-test', where: 'P1', detail: 'la respuesta aplicada P1-b no la cita ningún bloque **Tests de aceptación**' },
  ]);
  assert.deepEqual(result.findings, [{ id: 'P1', kind: 'respuesta', tests: [] }]);
});

test('fila 17: P2-c fuera de alcance y sin prueba da 0 errores', () => {
  const applied = { choices: { P2: 'c' }, outOfScope: new Set(['P2-c']) };
  const result = checkCoverage(walkthrough(), FULL_PLAN, '', applied);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.findings, []);
});

test('fila 18: un borde de ## Bordes que ninguna prueba cita da borde-sin-test', () => {
  const withBorder = walkthrough({ bordes: '- **P4** — el servidor tarda más de un minuto.' });
  const result = checkCoverage(withBorder, FULL_PLAN);
  assert.deepEqual(result.errors, [
    { code: 'borde-sin-test', where: 'P4', detail: 'el borde P4 no lo cita ningún bloque **Tests de aceptación**' },
  ]);
  assert.deepEqual(result.findings, [{ id: 'P4', kind: 'borde', tests: [] }]);
});

test('fila 19: un bloque escrito #### Tests de aceptación cuenta igual que **Tests de aceptación**', () => {
  const headingStyle = [
    '### Fase 1 — a', '', 'Implementa R1.1.', '',
    '#### Tests de aceptación', '', '- R1.1 funciona.', '',
    '#### Otra cosa', '', 'R1.2 va aquí y no es prueba.',
  ].join('\n');
  const [only] = parsePlanPhases(headingStyle);
  assert.match(only.acceptance, /R1\.1 funciona/);
  assert.doesNotMatch(only.acceptance, /R1\.2/);
  // the bulleted form that plan-check also accepts
  const bulleted = '### Fase 1 — a\n\n- **Tests de aceptación**\n\n- R1.1 funciona.\n\n- **Otro:** R1.2\n';
  assert.match(parsePlanPhases(bulleted)[0].acceptance, /R1\.1 funciona/);
  assert.doesNotMatch(parsePlanPhases(bulleted)[0].acceptance, /R1\.2/);
});

test('fila 20: la CLI con un plan que no existe sale en 2 con no se pudo leer <ruta>', () => {
  const dir = tmpDir();
  try {
    const recorrido = path.join(dir, 'recorrido-x.md');
    fs.writeFileSync(recorrido, walkthrough());
    const missing = path.join(dir, 'no-existe.md');
    const result = run(recorrido, missing);
    assert.equal(result.status, 2);
    assert.ok(result.stderr.includes(`no se pudo leer ${missing}`), result.stderr);
    assert.equal(run().status, 2, 'sin argumentos es uso incorrecto');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('fila 21: un plan de 5000 líneas con 100 fases y 500 pasos termina en menos de 1 s', () => {
  const steps = [];
  for (let r = 1; r <= 100; r++) {
    steps.push(`### R${r} — recorrido ${r}`);
    for (let k = 1; k <= 5; k++) steps.push(`${k}. paso ${k}`);
    steps.push('');
  }
  const recorrido = `## Recorridos\n\n${steps.join('\n')}\n`;
  const phases = [];
  for (let n = 1; n <= 100; n++) {
    const refs = [1, 2, 3, 4, 5].map((k) => `R${n}.${k}`);
    const filler = Array.from({ length: 40 }, (_, i) => `línea de relleno ${i}`).join('\n');
    phases.push(`${phase(n, { implement: refs, tests: refs })}\n${filler}\n`);
  }
  const bigPlan = plan(...phases);
  assert.ok(bigPlan.split('\n').length >= 5000);
  const started = performance.now();
  const result = checkCoverage(recorrido, bigPlan);
  const elapsed = performance.now() - started;
  assert.deepEqual(result.errors, []);
  assert.equal(result.rows.length, 500);
  assert.ok(elapsed < 1000, `tardó ${elapsed} ms`);
});

// --- Fix round 1 (C01 P<n>, fecha, CRLF) ---
const PLAN_CITING_OUTSIDE = (ref) => plan(
  phase(1, { implement: ['R1.1', 'R1.2', ref], tests: ['R1.1', 'R1.2'] }),
  phase(2, { implement: ['R2.1'], tests: ['R2.1'] }),
);

test('T1: P1 cited only in Qué hacer does not prove the applied answer', () => {
  const applied = { choices: { P1: 'b' }, outOfScope: new Set() };
  const result = checkCoverage(walkthrough(), PLAN_CITING_OUTSIDE('P1'), '', applied);
  assert.deepEqual(codes(result), ['p-sin-test']);
  assert.deepEqual(result.findings, [{ id: 'P1', kind: 'respuesta', tests: [] }]);
});

test('T2: P4 cited only in Qué hacer does not prove the border', () => {
  const withBorder = walkthrough({ bordes: '- **P4** — el servidor tarda más de un minuto.' });
  const result = checkCoverage(withBorder, PLAN_CITING_OUTSIDE('P4'));
  assert.deepEqual(codes(result), ['borde-sin-test']);
  assert.deepEqual(result.findings, [{ id: 'P4', kind: 'borde', tests: [] }]);
});

test('T3: localDate gives the local calendar day, padded', () => {
  assert.equal(localDate(new Date(2026, 10, 20, 0, 30)), '2026-11-20');
  assert.equal(localDate(new Date(2026, 10, 20, 23, 30)), '2026-11-20');
  assert.equal(localDate(new Date(2026, 0, 5, 12, 0)), '2026-01-05');
});

// Both runs use the same folder, because the written section names the plan's path.
const writeAndRun = (dir, recorridoText) => {
  const recorrido = path.join(dir, 'recorrido-x.md');
  const planFile = path.join(dir, 'plan.md');
  fs.writeFileSync(recorrido, recorridoText);
  fs.writeFileSync(planFile, FULL_PLAN);
  const result = run(recorrido, planFile, '--escribir');
  return { status: result.status, out: result.stdout + result.stderr, text: fs.readFileSync(recorrido, 'utf8') };
};

test('T4: --escribir keeps a CRLF walkthrough in CRLF', () => {
  const dir = tmpDir();
  try {
    const crlf = writeAndRun(dir, walkthrough().replace(/\n/g, '\r\n'));
    const lf = writeAndRun(dir, walkthrough());
    assert.equal(crlf.status, 0, crlf.out);
    assert.ok(crlf.text.includes('## Cobertura del plan'));
    assert.equal(/(^|[^\r])\n/.test(crlf.text), false, 'a bare LF was written');
    assert.equal(crlf.text.replace(/\r/g, ''), lf.text);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('T5: --escribir keeps an LF walkthrough in LF', () => {
  const dir = tmpDir();
  try {
    const lf = writeAndRun(dir, walkthrough());
    assert.equal(lf.status, 0, lf.out);
    assert.equal(lf.text.includes('\r'), false);
    // Without this, writing the section with a collapsed EOL would still pass the check above.
    assert.ok(lf.text.startsWith(walkthrough().trimEnd()), 'el cuerpo del recorrido se colapsó');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Kills the CLI going back to toISOString: at any instant, one of UTC-12 and UTC+14 is on another day than UTC.
test('T6: the CLI stamps the local day of the zone it runs in', () => {
  const dir = tmpDir();
  try {
    const recorrido = path.join(dir, 'recorrido-x.md');
    const planFile = path.join(dir, 'plan.md');
    fs.writeFileSync(planFile, FULL_PLAN);
    for (const timeZone of ['Etc/GMT+12', 'Pacific/Kiritimati']) {
      const dayIn = () => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
      fs.writeFileSync(recorrido, walkthrough());
      const before = dayIn();
      const r = spawnSync(process.execPath, [cliPath, recorrido, planFile, '--escribir'], { encoding: 'utf8', env: { ...process.env, TZ: timeZone } });
      const after = dayIn();
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const stamped = fs.readFileSync(recorrido, 'utf8').match(/· (\d{4}-\d{2}-\d{2})/)[1];
      assert.ok(stamped === before || stamped === after, `${timeZone}: ${stamped} vs ${before}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- the parsers on their own -----------------------------------------------------------------
test('parseSteps: solo dentro de ## Recorridos, ignora bloques de código y usa el número escrito', () => {
  const text = [
    '## Antes', '', '### R9 — fuera', '1. no cuenta', '',
    '## Recorridos', '',
    '### R1 — Uno', '1. a', '3. salto', '```', '2. dentro de código', '```', '',
    '### R2 — Dos', '1. b', '',
    '## Bordes', '', '### R3 — tampoco', '1. no cuenta', '',
  ].join('\n');
  assert.deepEqual(parseSteps(text), ['R1.1', 'R1.3', 'R2.1']);
});

test('parseTables: cada ### M<n> fuera de bloques de código', () => {
  const text = '### M1 — a\n\n```\n### M2 — dentro\n```\n\n### M3 — b\n\n### Mx — no\n';
  assert.deepEqual(parseTables(text), ['M1', 'M3']);
});

test('parseOutOfScope: solo las opciones que terminan en (fuera de alcance)', () => {
  const blocks = [
    '## P1', '', '### P1-a', 'x', '### P1-b (recomendada)', 'x', '### P1-c (fuera de alcance)', 'x',
    '### P2-A (Fuera de alcance)', '',
  ].join('\n');
  assert.deepEqual(parseOutOfScope(blocks), new Set(['P1-c', 'P2-a']));
  assert.deepEqual(parseOutOfScope(''), new Set());
});

test('parsePlanPhases: una fase termina en el siguiente encabezado de nivel 1 a 3 y no en uno de nivel 4', () => {
  const text = '### Fase 1 — a\n\ncuerpo\n\n#### sub\n\nmás\n\n## Otro\n\nfuera\n\n### Fase 2 — b\n\ncuerpo 2\n';
  const phases = parsePlanPhases(text);
  assert.deepEqual(phases.map((p) => p.number), [1, 2]);
  assert.match(phases[0].text, /más/);
  assert.doesNotMatch(phases[0].text, /fuera/);
});

// ---- renderCoverage ---------------------------------------------------------------------------
test('renderCoverage produce exactamente el formato de references/formato.md', () => {
  const result = {
    rows: [
      { step: 'R1.1', implements: [2], tests: [2] },
      { step: 'R1.3', implements: [3], tests: [] },
      { step: 'R2.1', implements: [], tests: [] },
    ],
    tables: [{ id: 'M1', tests: [4] }],
    findings: [],
    phasesWithoutStep: [1],
    errors: [],
  };
  const expected = [
    '## Cobertura del plan',
    '',
    'Plan: `docs/plan.md` · 2026-11-20',
    '',
    '| Paso | Implementa | Prueba |',
    '| --- | --- | --- |',
    '| R1.1 | F2 | F2 |',
    '| R1.3 | F3 | ⚠ sin prueba |',
    '| R2.1 | ⚠ sin fase | — |',
    '',
    '| Tabla | Prueba |',
    '| --- | --- |',
    '| M1 | F4 |',
    '',
    'Fases sin paso: F1.',
    '',
  ].join('\n');
  assert.equal(renderCoverage(result, 'docs/plan.md', '2026-11-20'), expected);
});

test('renderCoverage: sin tablas, sin fases sueltas y con hallazgos', () => {
  const result = {
    rows: [{ step: 'R1.1', implements: [1, 2], tests: [1] }],
    tables: [],
    findings: [
      { id: 'P1', kind: 'respuesta', tests: [1] },
      { id: 'P4', kind: 'borde', tests: [] },
    ],
    phasesWithoutStep: [],
    errors: [],
  };
  const expected = [
    '## Cobertura del plan',
    '',
    'Plan: `p.md` · 2026-11-20',
    '',
    '| Paso | Implementa | Prueba |',
    '| --- | --- | --- |',
    '| R1.1 | F1, F2 | F1 |',
    '',
    'Sin tablas de estado.',
    '',
    '| Hallazgo | Tipo | Prueba |',
    '| --- | --- | --- |',
    '| P1 | respuesta | F1 |',
    '| P4 | borde | ⚠ sin prueba |',
    '',
    'Fases sin paso: ninguna.',
    '',
  ].join('\n');
  assert.equal(renderCoverage(result, 'p.md', '2026-11-20'), expected);
});

// ---- riesgos del recorrido `RP<n>` (fase 5) ----------------------------------------------------
const risksWalk = (riskLines = []) => [
  '# Recorrido — Vinculación', '',
  '## Recorridos', '',
  '### R1 — Vincular cuenta (trader)',
  '1. Entro a Cuentas.',
  '2. Pongo servidor y pulso Vincular.', '',
  '## Bordes', '', 'Ninguno.', '',
  '## Riesgos para el plan', '', ...riskLines, '',
].join('\n');

const PLAN_ONE = plan(phase(1, { implement: ['R1.1', 'R1.2'], tests: ['R1.1', 'R1.2'] }));

test('riesgo fila 1: `- **RP1** — x · test: y` citado en Tests de aceptación da 0 errores', () => {
  const result = checkCoverage(risksWalk(['- **RP1** — el correo no llega · test: reintento']),
    plan(phase(1, { implement: ['R1.1', 'R1.2', 'RP1'], tests: ['R1.1', 'R1.2', 'RP1'] })));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.risks, [{ id: 'RP1', condition: null, applies: true, chosen: null, tests: [1] }]);
  assert.deepEqual(result.warnings, []);
});

test('riesgo fila 2: un RP1 que ninguna prueba cita da riesgo-sin-test', () => {
  const result = checkCoverage(risksWalk(['- **RP1** — x']), PLAN_ONE);
  assert.deepEqual(result.errors, [{
    code: 'riesgo-sin-test', where: 'RP1', detail: 'el riesgo RP1 no lo cita ningún bloque **Tests de aceptación**',
  }]);
});

test('riesgo fila 3: RP1 citado solo en el texto de la fase da riesgo-sin-test', () => {
  const result = checkCoverage(risksWalk(['- **RP1** — x']),
    plan(phase(1, { implement: ['R1.1', 'R1.2', 'RP1'], tests: ['R1.1', 'R1.2'] })));
  assert.deepEqual(codes(result), ['riesgo-sin-test']);
});

test('riesgo fila 4: un RP2 (si P3-b) con choices P3=a no aplica y su fila dice qué se eligió', () => {
  const applied = { choices: { P3: 'a' }, outOfScope: new Set() };
  const result = checkCoverage(risksWalk(['- **RP2** (si P3-b) — x']),
    plan(phase(1, { implement: ['R1.1', 'R1.2', 'P3'], tests: ['R1.1', 'R1.2', 'P3'] })), '', applied);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.risks, [{ id: 'RP2', condition: 'P3-b', applies: false, chosen: 'P3-a', tests: [] }]);
  assert.ok(renderCoverage(result, 'plan.md', '2026-11-22').includes('| RP2 | P3-b | no aplica (se eligió P3-a) |'));
});

test('riesgo fila 5: el mismo RP2 con choices P3=b y sin cita da riesgo-sin-test', () => {
  const applied = { choices: { P3: 'b' }, outOfScope: new Set() };
  const result = checkCoverage(risksWalk(['- **RP2** (si P3-b) — x']),
    plan(phase(1, { implement: ['R1.1', 'R1.2', 'P3'], tests: ['R1.1', 'R1.2', 'P3'] })), '', applied);
  assert.deepEqual(codes(result), ['riesgo-sin-test']);
  assert.equal(result.risks[0].applies, true);
});

test('riesgo fila 6: el mismo RP2 con applied = null y sin cita da riesgo-sin-test', () => {
  const result = checkCoverage(risksWalk(['- **RP2** (si P3-b) — x']), PLAN_ONE, '', null);
  assert.deepEqual(codes(result), ['riesgo-sin-test']);
  assert.equal(result.risks[0].applies, true);
  assert.deepEqual(result.warnings, []);
});

test('riesgo fila 7: `- **R1** — x` da 0 errores y el aviso riesgo-id-viejo', () => {
  const result = checkCoverage(risksWalk(['- **R1** — x']), PLAN_ONE);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, [{ code: 'riesgo-id-viejo', where: 'R1', detail: 'R1: el id de un riesgo es RP<n>' }]);
  assert.deepEqual(result.risks, []);
});

test('riesgo fila 8: `Ninguno.` deja risks y warnings vacíos y renderCoverage idéntico', () => {
  const result = checkCoverage(risksWalk(['Ninguno.']), PLAN_ONE);
  assert.deepEqual(result.risks, []);
  assert.deepEqual(result.warnings, []);
  const withoutRisks = { ...result };
  delete withoutRisks.risks;
  delete withoutRisks.warnings;
  const out = renderCoverage(result, 'plan.md', '2026-11-22');
  assert.equal(out, renderCoverage(withoutRisks, 'plan.md', '2026-11-22'));
  assert.ok(!out.includes('| Riesgo |'), out);
});

test('riesgo fila 9: `- **RP1** — x` dentro de un bloque cercado no es riesgo', () => {
  const result = checkCoverage(risksWalk(['```', '- **RP1** — x', '```']), PLAN_ONE);
  assert.deepEqual(result.risks, []);
  assert.deepEqual(result.errors, []);
});

test('riesgo fila 10: un bloque que cita RP10 no prueba RP1', () => {
  const result = checkCoverage(risksWalk(['- **RP1** — x']),
    plan(phase(1, { implement: ['R1.1', 'R1.2', 'RP10'], tests: ['R1.1', 'R1.2', 'RP10'] })));
  assert.deepEqual(codes(result), ['riesgo-sin-test']);
  assert.equal(result.errors[0].where, 'RP1');
});

test('riesgo fila 11: dos líneas `- **RP1** —` dan un solo riesgo', () => {
  const result = checkCoverage(risksWalk(['- **RP1** — a', '- **RP1** — b']), PLAN_ONE);
  assert.equal(result.risks.length, 1);
});

test('riesgo fila 12: `- **RP1** (si P3-B) —` da la condición P3-b', () => {
  const result = checkCoverage(risksWalk(['- **RP1** (si P3-B) — x']),
    plan(phase(1, { implement: ['R1.1', 'R1.2', 'RP1'], tests: ['R1.1', 'R1.2', 'RP1'] })));
  assert.equal(result.risks[0].condition, 'P3-b');
  assert.deepEqual(result.errors, []);
});

test('riesgo fila 13: `- **RP1** — x` bajo ## Bordes no es riesgo', () => {
  const text = ['# Recorrido', '', '## Recorridos', '', '### R1 — Uno', '1. Entro.', '2. Salgo.', '',
    '## Bordes', '', '- **RP1** — x', '', '## Riesgos para el plan', '', 'Ninguno.', ''].join('\n');
  const result = checkCoverage(text, PLAN_ONE);
  assert.deepEqual(result.risks, []);
  assert.deepEqual(result.errors, []);
});

test('riesgo fila 14: choices P3=B con la condición P3-b aplica', () => {
  const applied = { choices: { P3: 'B' }, outOfScope: new Set() };
  const result = checkCoverage(risksWalk(['- **RP2** (si P3-b) — x']),
    plan(phase(1, { implement: ['R1.1', 'R1.2', 'P3', 'RP2'], tests: ['R1.1', 'R1.2', 'P3', 'RP2'] })), '', applied);
  assert.deepEqual(result.errors, []);
  assert.equal(result.risks[0].applies, true);
  assert.equal(result.risks[0].chosen, null);
});

test('riesgo fila 15: `- **R1.2** — x` da el aviso con where R1.2', () => {
  const result = checkCoverage(risksWalk(['- **R1.2** — x']), PLAN_ONE);
  assert.deepEqual(result.warnings, [
    { code: 'riesgo-id-viejo', where: 'R1.2', detail: 'R1.2: el id de un riesgo es RP<n>' },
  ]);
});

test('riesgo fila 16: sin elección para P3 el riesgo aplica y avisa', () => {
  const applied = { choices: { P1: 'a' }, outOfScope: new Set() };
  const result = checkCoverage(risksWalk(['- **RP2** (si P3-b) — x']),
    plan(phase(1, { implement: ['R1.1', 'R1.2', 'P1'], tests: ['R1.1', 'R1.2', 'P1'] })), '', applied);
  assert.deepEqual(codes(result), ['riesgo-sin-test']);
  assert.deepEqual(result.warnings, [
    { code: 'riesgo-condicion-sin-eleccion', where: 'RP2', detail: 'RP2: P3 no está en .bloques.aplicado.json' },
  ]);
});

test('riesgo fila 17: la CLI con R1–R3 deja stdout y exit igual y avisa por stderr', () => {
  const dir = tmpDir();
  try {
    const recorrido = path.join(dir, 'recorrido-x.md');
    const planFile = path.join(dir, 'plan.md');
    fs.writeFileSync(recorrido, risksWalk(['- **R1** — a', '- **R2** — b', '- **R3** — c']));
    fs.writeFileSync(planFile, PLAN_ONE);
    const result = run(recorrido, planFile);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout, '0 errores\n');
    assert.equal(result.stderr, ['R1', 'R2', 'R3']
      .map((id) => `aviso riesgo-id-viejo ${id}: ${id}: el id de un riesgo es RP<n>\n`).join(''));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('riesgo fila 18: 1.000 riesgos citados en Tests de aceptación dan 0 errores y 1.000 filas', () => {
  const ids = Array.from({ length: 1000 }, (_, i) => `RP${i + 1}`);
  const result = checkCoverage(risksWalk(ids.map((id) => `- **${id}** — riesgo ${id}`)),
    plan(phase(1, { implement: ['R1.1', 'R1.2'], tests: ['R1.1', 'R1.2', ...ids] })));
  assert.deepEqual(result.errors, []);
  assert.equal(result.risks.length, 1000);
  const out = renderCoverage(result, 'plan.md', '2026-11-22');
  assert.equal(out.split('\n').filter((line) => /^\| RP\d+ \|/.test(line)).length, 1000);
});

// ---- la tabla de riesgos, fila por fila (arreglo de la Fase 5, intento 2) ----------------------
test('riesgo tabla 1: las filas de la tabla y la línea vacía que la cierra', () => {
  const planTwo = plan(
    phase(1, { implement: ['R1.1', 'R1.2'], tests: ['R1.1', 'R1.2'] }),
    phase(2, { tests: ['RP1'] }),
  );
  const result = checkCoverage(risksWalk(['- **RP1** — x', '- **RP3** — y']), planTwo);
  assert.deepEqual(result.errors, [
    { code: 'riesgo-sin-test', where: 'RP3', detail: 'el riesgo RP3 no lo cita ningún bloque **Tests de aceptación**' },
  ]);
  const lines = renderCoverage(result, 'plan.md', '2026-11-22').split('\n');
  const first = lines.indexOf('| RP1 | — | F2 |');
  assert.notEqual(first, -1, lines.join('\n'));
  assert.equal(lines[first + 1], '| RP3 | — | ⚠ sin prueba |');
  assert.equal(lines[first + 2], '');
  assert.ok(lines[first + 3].startsWith('Fases sin paso:'), lines[first + 3]);
  // Un riesgo que prueban dos fases nombra las dos, con `phaseList` y no `join`.
  const bothPhases = checkCoverage(risksWalk(['- **RP1** — x']),
    plan(phase(1, { implement: ['R1.1', 'R1.2'], tests: ['R1.1', 'RP1'] }),
      phase(2, { tests: ['R1.2', 'RP1'] })));
  assert.ok(renderCoverage(bothPhases, 'plan.md', '2026-11-22').includes('\n| RP1 | — | F1, F2 |\n'));
});

// ---- riesgo-mal-escrito: una línea de riesgo con otra forma (arreglo de la Fase 5, intento 2) ---
const malformedError = (id, line) => ({
  code: 'riesgo-mal-escrito', where: id,
  detail: `${id}: la línea no tiene la forma "- **${id}** — …" o "- **${id}** (si P<k>-<letra>) — …": ${line}`,
});
const malformedErrors = (result) => result.errors.filter((e) => e.code === 'riesgo-mal-escrito');

test('riesgo-mal-escrito 1: las seis formas que nadie lee dan un error cada una', () => {
  const lines = [
    '- **RP1 (si P3-b)** — x',
    '- **RP1.** — x',
    '- **RP1:** x',
    '1. **RP1** — x',
    '- RP1 — x',
    '- **RP1**, **RP2** — x',
  ];
  for (const line of lines) {
    const result = checkCoverage(risksWalk([line]), PLAN_ONE);
    assert.deepEqual(result.errors, [malformedError('RP1', line)], line);
    assert.deepEqual(result.risks, [], line);
  }
});

test('riesgo-mal-escrito 2: prosa, sangría y un RP después del guion o los dos puntos no son error', () => {
  const bodies = [
    ['- **RP1** — x', '- depende de RP2'],
    ['- **RP1** — x', '  - RP2 se cierra con el test X'],
    ['- **RP1** — x', '- **RP1** — depende de RP2'],
    ['- **RP1** — x', '- **RP1**— depende de RP2'],
    ['- **RP1** — x', '- **RP1**: depende de RP2'],
    ['- **RP1** — x', '- **RP1** —depende de RP2'],
    ['- **RP1** — x', '- **RP1**\u00a0— ver RP2'],
    ['- **RP1**: x'],
    ['- **RP1**— x'],
    ['- **RP1** (si P19-a o P19-b) — x'],
    ['- **R1** — x'],
  ];
  for (const body of bodies) {
    assert.deepEqual(malformedErrors(checkCoverage(risksWalk(body), PLAN_ONE)), [], body.join(' / '));
  }
  // `- **R1** — x` sigue dando el aviso viejo y no el error nuevo
  assert.deepEqual(checkCoverage(risksWalk(['- **R1** — x']), PLAN_ONE).warnings, [
    { code: 'riesgo-id-viejo', where: 'R1', detail: 'R1: el id de un riesgo es RP<n>' },
  ]);
  // sin espacios alrededor del guion, el segundo id de la cabeza también es error
  assert.deepEqual(malformedErrors(checkCoverage(risksWalk(['- **RP1**,**RP2**— x']), PLAN_ONE)),
    [malformedError('RP1', '- **RP1**,**RP2**— x')]);
});

test('riesgo-mal-escrito 3: dentro de un bloque cercado no da error', () => {
  const result = checkCoverage(risksWalk(['```', '- **RP1:** x', '```']), PLAN_ONE);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.risks, []);
});

test('riesgo-mal-escrito 4: el bien escrito es el riesgo y el mal escrito da su error, en los dos órdenes', () => {
  for (const lines of [['- **RP1** — x', '- **RP1:** y'], ['- **RP1:** y', '- **RP1** — x']]) {
    const result = checkCoverage(risksWalk(lines), PLAN_ONE);
    assert.deepEqual(result.risks, [{ id: 'RP1', condition: null, applies: true, chosen: null, tests: [] }], lines.join(' / '));
    assert.deepEqual(malformedErrors(result), [malformedError('RP1', '- **RP1:** y')], lines.join(' / '));
  }
});

test('riesgo-mal-escrito 5: la CLI imprime el error, cuenta 1 y sale en 1', () => {
  const dir = tmpDir();
  try {
    const recorrido = path.join(dir, 'recorrido-x.md');
    const planFile = path.join(dir, 'plan.md');
    fs.writeFileSync(recorrido, risksWalk(['- **RP1:** x']));
    fs.writeFileSync(planFile, PLAN_ONE);
    const result = run(recorrido, planFile);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, `ERROR riesgo-mal-escrito RP1: RP1: la línea no tiene la forma "- **RP1** — …"`
      + ` o "- **RP1** (si P<k>-<letra>) — …": - **RP1:** x\n1 errores\n`);
    assert.equal(result.stderr, '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- riesgo-mal-escrito: la cabeza de una línea de riesgo (arreglo de la Fase 5, intento 3) ---
const RISK_SIN_TEST = { code: 'riesgo-sin-test', where: 'RP1', detail: 'el riesgo RP1 no lo cita ningún bloque **Tests de aceptación**' };

test('riesgo-mal-escrito cabeza 1: un segundo id después del primer guion largo no es error', () => {
  assert.deepEqual(checkCoverage(risksWalk(['- **RP1** — depende de RP2 — x']), PLAN_ONE).errors, [RISK_SIN_TEST]);
});

test('riesgo-mal-escrito cabeza 2: un segundo id después de los primeros dos puntos no es error', () => {
  assert.deepEqual(checkCoverage(risksWalk(['- **RP1**: ver RP2: x']), PLAN_ONE).errors, [RISK_SIN_TEST]);
});

test('riesgo-mal-escrito cabeza 3: sin guion ni dos puntos la cabeza es la línea entera', () => {
  assert.deepEqual(checkCoverage(risksWalk(['- **RP1** y **RP2** x']), PLAN_ONE).errors,
    [malformedError('RP1', '- **RP1** y **RP2** x')]);
});

test('riesgo-mal-escrito cabeza 4: el id en minúscula también se reconoce', () => {
  assert.deepEqual(checkCoverage(risksWalk(['- **rp1:** x']), PLAN_ONE).errors, [malformedError('RP1', '- **rp1:** x')]);
});

test('riesgo-mal-escrito cabeza 5: el detalle sale sin los espacios del final', () => {
  assert.deepEqual(checkCoverage(risksWalk(['- **RP1:** x   ']), PLAN_ONE).errors, [malformedError('RP1', '- **RP1:** x')]);
});

// ---- CLI --------------------------------------------------------------------------------------
test('CLI: con los bloques aplicados junto al recorrido arma applied y respeta (fuera de alcance)', () => {
  const dir = tmpDir();
  try {
    const recorrido = path.join(dir, 'recorrido-x.md');
    const planFile = path.join(dir, 'plan.md');
    fs.writeFileSync(recorrido, walkthrough());
    fs.writeFileSync(planFile, FULL_PLAN);
    fs.writeFileSync(path.join(dir, 'recorrido-x.bloques.md'), '### P1-b (recomendada)\n\n### P2-c (fuera de alcance)\n');
    const appliedPath = path.join(dir, 'recorrido-x.bloques.aplicado.json');
    fs.writeFileSync(appliedPath, JSON.stringify({ specShaBefore: 'a', specShaAfter: 'b', choices: { P1: 'b', P2: 'c' } }));
    const result = run(recorrido, planFile);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.ok(result.stdout.includes('p-sin-test P1'), result.stdout);
    assert.ok(!result.stdout.includes('P2:'), 'P2-c is out of scope: no error for it');

    // a json that cannot be parsed is an unreadable file, not a finding
    fs.writeFileSync(appliedPath, '{ no es json');
    const broken = run(recorrido, planFile);
    assert.equal(broken.status, 2);
    assert.ok(broken.stderr.includes(`no se pudo leer ${appliedPath}`), broken.stderr);

    // with only one of the two files, applied is null and the answers are not checked
    fs.rmSync(path.join(dir, 'recorrido-x.bloques.md'));
    assert.equal(run(recorrido, planFile).status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('writeAtomically: si el renombrado falla lanza el error, deja el archivo como estaba y borra el temporal', () => {
  const dir = tmpDir();
  try {
    const target = path.join(dir, 'recorrido-x.md');
    fs.writeFileSync(target, 'original');
    const failingRename = { ...fs, renameSync: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); } };
    assert.throws(() => writeAtomically(target, 'nuevo', failingRename), /EACCES/);
    assert.equal(fs.readFileSync(target, 'utf8'), 'original');
    assert.deepEqual(fs.readdirSync(dir), ['recorrido-x.md']);
    writeAtomically(target, 'nuevo');
    assert.equal(fs.readFileSync(target, 'utf8'), 'nuevo');
    assert.deepEqual(fs.readdirSync(dir), ['recorrido-x.md']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Must keep working: same phases as ragnar plan-check ---------------------------------------
const RAGNAR_PLANCHECK = path.join(os.homedir(), 'AppData', 'Local', 'hermes', 'ragnar', 'lib', 'plancheck.js');

test('una fase es lo mismo que para ragnar plan-check: mismo regex y mismo conteo de fases', async (t) => {
  if (!fs.existsSync(RAGNAR_PLANCHECK)) { t.skip('plancheck.js no está en esta máquina'); return; }
  const source = fs.readFileSync(RAGNAR_PLANCHECK, 'utf8').replace(/\r/g, '');
  assert.ok(source.includes('const PHASE_RE = /^###\\s+Fase\\s+(\\d+)/;'), 'la regla de fase de plan-check cambió');

  const { checkPlan } = await import(pathToFileURL(RAGNAR_PLANCHECK).href);
  const fenced = '\n```md\n### Fase 9 — ejemplo\n```\n';
  const sample = [
    '# Plan', '', '### Fase 1 — a', '', 'cuerpo', '', '## Aparte', '', '### Fase 2 — b', '', '#### Fase 3 — no',
    '', '### Fase 4 — c', fenced, '### Fase 2 — repetida', '',
  ].join('\n');
  // plan-check reports "falta el campo Grupo" once per phase it reads
  const readByPlanCheck = checkPlan(sample).errors.filter((e) => /^Fase \d+: falta el campo Grupo$/.test(e)).length;
  assert.equal(parsePlanPhases(sample).length, readByPlanCheck);
  assert.deepEqual(parsePlanPhases(sample).map((p) => p.number), [1, 2, 4]);
});

// The skill runs this script through the junction ~/.config/opencode/skills/revisor: the CLI has to answer
// there too, and importing the module must not run it.
test('the CLI runs through a junction to its folder and stays quiet when imported', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'junction-'));
  try {
    const link = path.join(dir, 'scripts');
    fs.symlinkSync(path.dirname(cliPath), link, 'junction');
    const viaJunction = spawnSync(process.execPath, [path.join(link, path.basename(cliPath))], { encoding: 'utf8' });
    assert.equal(viaJunction.status, 2, viaJunction.stdout + viaJunction.stderr);
    assert.match(viaJunction.stderr, /^uso: node check-cobertura.mjs /);
    const preserved = spawnSync(process.execPath, ['--preserve-symlinks-main', path.join(link, path.basename(cliPath))], {
      encoding: 'utf8',
    });
    assert.equal(preserved.status, 2, preserved.stdout + preserved.stderr);
    const load = `await import(${JSON.stringify(pathToFileURL(cliPath).href)});`;
    const imported = spawnSync(process.execPath, ['--input-type=module', '-e', load], { encoding: 'utf8' });
    assert.equal(imported.status, 0, imported.stderr);
    assert.equal(imported.stdout + imported.stderr, '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('riesgo sangría: una sub-viñeta sangrada con forma de riesgo es prosa, igual que en check-matriz', () => {
  const result = checkCoverage(risksWalk([
    '- **RP1** — riesgo principal · test: x',
    '  - **RP2** — sub-viñeta con forma de riesgo · test: y',
    '  - **R3** — sub-viñeta vieja',
  ]), plan(phase(1, { implement: ['R1.1', 'R1.2', 'RP1'], tests: ['R1.1', 'R1.2', 'RP1'] })));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.risks.map((r) => r.id), ['RP1']);
});
