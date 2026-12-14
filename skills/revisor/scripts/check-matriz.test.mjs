import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  checkMatrix,
  checkWalkthrough,
  splitRow,
  WALKTHROUGH_SECTIONS,
  ANNEX_FIELDS,
} from './check-matriz.mjs';

const cliPath = fileURLToPath(new URL('./check-matriz.mjs', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });

// Every issue is compared whole: code, where and detail. A test that only checks the code
// lets a mutant change the message the reader sees and survive.
const sortIssues = (issues) => [...issues]
  .sort((a, b) => `${a.code}\u0000${a.where}\u0000${a.detail}`.localeCompare(`${b.code}\u0000${b.where}\u0000${b.detail}`));
const expectErrors = (result, expected) => assert.deepEqual(sortIssues(result.errors), sortIssues(expected));
const expectWarnings = (result, expected) => assert.deepEqual(sortIssues(result.warnings), sortIssues(expected));

// ---- splitRow: s1 … s10 ----------------------------------------------------------------------
const SPLIT_CASES = [
  ['s1', '| a | b |', ['a', 'b']],
  ['s2', '| a | → b · §1 "x|y" |', ['a', '→ b · §1 "x|y"']],
  ['s3', '| a | “x|y” |', ['a', '“x|y”']],
  ['s4', '| a | `x|y` |', ['a', '`x|y`']],
  ['s5', '| a | x \\| y |', ['a', 'x | y']],
  ['s6', '| a | "sin cerrar | b |', ['a', '"sin cerrar', 'b']],
  ['s7', "| a | O'Brien | b |", ['a', "O'Brien", 'b']],
  ['s8', 'a | b', ['a', 'b']],
  ['s9', '|  |  |', ['', '']],
  ['s10', '| a | "x" | "y|z" |', ['a', '"x"', '"y|z"']],
];

for (const [name, input, expected] of SPLIT_CASES) {
  test(`${name} — splitRow(${JSON.stringify(input)})`, () => {
    assert.deepEqual(splitRow(input), expected);
  });
}

test('the row is trimmed before it is split', () => {
  assert.deepEqual(splitRow('  | a | b |  '), ['a', 'b']);
  assert.deepEqual(splitRow('\t| a | b |\t'), ['a', 'b']);
});

test('an empty row, a missing argument and null give one empty cell', () => {
  assert.deepEqual(splitRow(''), ['']);
  assert.deepEqual(splitRow(), ['']);
  assert.deepEqual(splitRow(null), ['']);
  assert.deepEqual(splitRow(undefined), ['']);
});

test('a row without the trailing pipe keeps every cell', () => {
  assert.deepEqual(splitRow('| a | b'), ['a', 'b']);
  assert.deepEqual(splitRow('| a | "x"'), ['a', '"x"']);
  assert.deepEqual(splitRow('| a | `x`'), ['a', '`x`']);
});

test('an escaped pipe at the end of the row keeps the last cell', () => {
  assert.deepEqual(splitRow('| a | x \\|'), ['a', 'x |']);
});

test('two pipes without an escape make an empty cell', () => {
  assert.deepEqual(splitRow('a || b'), ['a', '', 'b']);
});

test('an unclosed backtick or a stray quote splits without honouring quotes', () => {
  assert.deepEqual(splitRow('`x|y'), ['`x', 'y']);
  assert.deepEqual(splitRow('| a | `x|y'), ['a', '`x', 'y']);
  assert.deepEqual(splitRow("| a | 'x|y' |"), ['a', "'x", "y'"]);
});

// ---- matrix fixtures -------------------------------------------------------------------------
const pasadas = (rows) =>
  ['## Pasadas', '', '| Pasada | Perspectiva | Qué se atacó | ⚠ nuevos |', '| --- | --- | --- | --- |',
    ...rows, ''].join('\n');

const PASADAS_OK = pasadas(['| 1 | Transiciones | Tablas M1-M3 | 9 |', '| 2 | Transiciones | Adversarial | 0 |']);

const capability = (rows, id = 1) =>
  [`## C${id} — Capacidad ${id} (usuario)`, '', '| Dimensión | Estado | Evidencia |', '| --- | --- | --- |',
    ...rows, ''].join('\n');

const matrix = (cells, pas = PASADAS_OK) => `# Matriz — X\n\n${pas}\n${capability(cells)}`;

// ---- walkthrough fixtures --------------------------------------------------------------------
const annexBlock = (id, { gravedad = 'bloqueante', vaA = 'Preguntas', omit = [], over = {} } = {}) => {
  const fields = {
    'Cita del spec': '§3.2 "si la verificación falla"',
    'Por qué es un hueco real': 'no se sabe qué se ve',
    Recomendada: 'mostrar el error',
    Gravedad: gravedad,
    'Va a': vaA,
    // The cell of the matrix that holds the ⚠: the one the tests with a matrix use.
    Celdas: `C1 × CV-${id}`,
    Conceptos: 'ninguno',
    ...over,
  };
  const lines = Object.entries(fields)
    .filter(([name]) => !omit.includes(name))
    .map(([name, value]) => `- **${name}:** ${value}`);
  return [`### P${id} — título ${id}`, ...lines, ''].join('\n');
};

const ANNEX_OK = [
  annexBlock(1, { gravedad: 'bloqueante', vaA: 'Preguntas' }),
  annexBlock(2, { gravedad: 'bloqueante', vaA: 'Aplicados con la recomendada' }),
  annexBlock(3, { gravedad: 'borde', vaA: 'Bordes' }),
].join('\n');

const BASE_SECTIONS = {
  Recorridos: '### R1 — Vincular cuenta (trader)\n1. Entro a Cuentas. Se ve: "nada".\n',
  Preguntas: '**P1 — ¿qué se ve si falla?**\n- a) un error → claro\n',
  'Aplicados con la recomendada': '- **P2** — se avisa al terminar.\n',
  Bordes: '- **P3** — pasa algo raro.\n',
  Supuestos: '- **S1** — el botón se desactiva.\n',
  'No incluye': '- Varias cuentas.\n',
  'Riesgos para el plan': 'Ninguno.\n',
  'Anexo de hallazgos': ANNEX_OK,
};

const build = ({ over = {}, omit = [], order = WALKTHROUGH_SECTIONS, extra = '' } = {}) => {
  const sections = { ...BASE_SECTIONS, ...over };
  const body = order
    .filter((name) => !omit.includes(name))
    .map((name) => `## ${name}\n\n${sections[name]}`)
    .join('\n');
  return `# Recorrido — Vinculación\n\nFuente: \`spec.md\` · Ronda 1 · 2026-11-19\n\n${body}\n${extra}`;
};

const onlyBlockers = {
  'Anexo de hallazgos': [
    annexBlock(1, { gravedad: 'bloqueante', vaA: 'Preguntas' }),
    annexBlock(2, { gravedad: 'bloqueante', vaA: 'Aplicados con la recomendada' }),
  ].join('\n'),
};

// ---- exports ---------------------------------------------------------------------------------
test('WALKTHROUGH_SECTIONS and ANNEX_FIELDS are exported with the values of the format', () => {
  assert.deepEqual(WALKTHROUGH_SECTIONS, ['Recorridos', 'Preguntas', 'Aplicados con la recomendada', 'Bordes',
    'Supuestos', 'No incluye', 'Riesgos para el plan', 'Anexo de hallazgos']);
  assert.deepEqual(ANNEX_FIELDS, ['Cita del spec', 'Por qué es un hueco real', 'Recomendada', 'Gravedad', 'Va a',
    'Celdas', 'Conceptos']);
});

// ---- checkMatrix: rows 1 to 8 ---------------------------------------------------------------
test('1 — a cell with the state "pendiente" gives estado-invalido', () => {
  const result = checkMatrix(matrix(['| D-TR-1 desvincular | pendiente | falta revisar |']));
  expectErrors(result, [{ code: 'estado-invalido', where: 'C1 × D-TR-1 desvincular', detail: '«pendiente»' }]);
  // the four valid states pass
  expectErrors(checkMatrix(matrix([
    '| CV-3 cambiar | cubierto | §3.4 “editar el servidor” |',
    '| FA-1 datos | ⚠ P1 | §3.2 no dice qué se ve |',
    '| FA-4 móvil | supuesto S1 | se reintenta al volver la red |',
    '| DI-1 dinero | no aplica | no hay cobro en esta capacidad |',
  ])), []);
});

test('1b — a cell without a state says so, and the dimension falls back to a dash', () => {
  const result = checkMatrix(matrix([
    '| D-TR-1 desvincular |  | falta revisar |',
    '| D-TR-2 solo una celda |',
    '|  | pendiente | falta revisar |',
  ]));
  expectErrors(result, [
    { code: 'estado-invalido', where: 'C1 × D-TR-1 desvincular', detail: 'celda sin estado' },
    { code: 'estado-invalido', where: 'C1 × D-TR-2 solo una celda', detail: 'celda sin estado' },
    { code: 'estado-invalido', where: 'C1 × —', detail: '«pendiente»' },
  ]);
});

test('2 — "cubierto" without a quoted citation gives cubierto-sin-cita', () => {
  expectErrors(checkMatrix(matrix(['| CV-3 cambiar | cubierto | §3.4 sin comillas |'])), [
    { code: 'cubierto-sin-cita', where: 'C1 × CV-3 cambiar',
      detail: '«cubierto» sin cita entre comillas: §3.4 sin comillas' },
  ]);
  // an empty evidence says «(vacía)» instead of the text
  expectErrors(checkMatrix(matrix(['| CV-3 cambiar | cubierto |  |'])), [
    { code: 'cubierto-sin-cita', where: 'C1 × CV-3 cambiar',
      detail: '«cubierto» sin cita entre comillas: (vacía)' },
  ]);
});

test('3 — the citation accepts the three quote kinds and no space before them', () => {
  expectErrors(checkMatrix(matrix([
    '| CV-3 cambiar | cubierto | §3.4 “editar el servidor” |',
    '| CV-4 cambiar | cubierto | §3.4 «editar el servidor» |',
    '| CV-5 cambiar | cubierto | §3.4"editar el servidor" |',
  ])), []);
  // prose before the quote is not a citation, and an unclosed quote is not one either
  expectErrors(checkMatrix(matrix(['| CV-3 cambiar | cubierto | §3.4 editar "el servidor" |'])), [
    { code: 'cubierto-sin-cita', where: 'C1 × CV-3 cambiar',
      detail: '«cubierto» sin cita entre comillas: §3.4 editar "el servidor"' },
  ]);
  expectErrors(checkMatrix(matrix(['| CV-3 cambiar | cubierto | §3.4 "editar el servidor |'])), [
    { code: 'cubierto-sin-cita', where: 'C1 × CV-3 cambiar',
      detail: '«cubierto» sin cita entre comillas: §3.4 "editar el servidor' },
  ]);
});

test('4 — a state with an empty evidence gives evidencia-vacia', () => {
  expectErrors(checkMatrix(matrix(['| DI-1 dinero | no aplica |  |'])), [
    { code: 'evidencia-vacia', where: 'C1 × DI-1 dinero', detail: '«no aplica» sin evidencia' },
  ]);
  // a row with the third cell missing says the same thing
  expectErrors(checkMatrix(matrix(['| DI-1 dinero | no aplica |'])), [
    { code: 'evidencia-vacia', where: 'C1 × DI-1 dinero', detail: '«no aplica» sin evidencia' },
  ]);
  expectErrors(checkMatrix(matrix(['| FA-4 móvil | supuesto S1 | |'])), [
    { code: 'evidencia-vacia', where: 'C1 × FA-4 móvil', detail: '«supuesto S1» sin evidencia' },
  ]);
});

test('5 — a refuted cell gives no error', () => {
  expectErrors(checkMatrix(matrix(['| D-TR-1 desvincular | falso: §2 "ya lo cubre" | §2 lo cubre |'])), []);
  expectErrors(checkMatrix(matrix(['| D-TR-1 desvincular | falso:§2 "ya lo cubre" | §2 lo cubre |'])), []);
  // `falso:` needs the text of the spec right after it, and the word cannot be part of a sentence
  expectErrors(checkMatrix(matrix(['| D-TR-1 | falso: | §2 lo cubre |'])), [
    { code: 'estado-invalido', where: 'C1 × D-TR-1', detail: '«falso:»' },
  ]);
  expectErrors(checkMatrix(matrix(['| D-TR-1 | no falso: §2 "x" | §2 lo cubre |'])), [
    { code: 'estado-invalido', where: 'C1 × D-TR-1', detail: '«no falso: §2 "x"»' },
  ]);
});

test('6 — a perspective whose last pass is not 0 gives perspectiva-sin-saturar', () => {
  const cells = ['| CV-3 cambiar | cubierto | §3.4 "editar el servidor" |'];
  expectErrors(checkMatrix(matrix(cells, pasadas([
    '| 1 | Transiciones | Tablas M1-M3 | 9 |',
    '| 2 | Transiciones | Adversarial | 2 |',
  ]))), [{ code: 'perspectiva-sin-saturar', where: 'Pasadas/Transiciones',
    detail: 'la última pasada deja ⚠ nuevos: 2' }]);
  // the LAST pass decides: 0 and later 5 is not saturated either
  expectErrors(checkMatrix(matrix(cells, pasadas([
    '| 1 | Transiciones | Tablas M1 | 0 |',
    '| 2 | Transiciones | Adversarial | 5 |',
  ]))), [{ code: 'perspectiva-sin-saturar', where: 'Pasadas/Transiciones',
    detail: 'la última pasada deja ⚠ nuevos: 5' }]);
  // an empty count is not a 0
  expectErrors(checkMatrix(matrix(cells, pasadas([
    '| 1 | Transiciones | Tablas M1 | 9 |',
    '| 2 | Transiciones | Adversarial | |',
  ]))), [{ code: 'perspectiva-sin-saturar', where: 'Pasadas/Transiciones',
    detail: 'la última pasada deja ⚠ nuevos: (vacío)' }]);
  // two-digit passes count, and a first cell that merely ends in digits does not
  expectErrors(checkMatrix(matrix(cells, pasadas([
    '| 12 | Transiciones | Tablas M1 | 0 |',
    '| 2a | Refutación | ruido | 7 |',
    '| p13 | Otra | ruido | 7 |',
  ]))), []);
});

test('7 — Pasadas with only the "—" row gives sin-pasadas', () => {
  expectErrors(checkMatrix(matrix(['| CV-3 cambiar | cubierto | §3.4 "editar el servidor" |'],
    pasadas(['| — | Refutación | | −3 falsos |']))), [
    { code: 'sin-pasadas', where: 'Pasadas',
      detail: 'falta la sección ## Pasadas o ninguna fila trae número de pasada' },
  ]);
});

test('8 — a matrix without "## C<n>" gives sin-capacidades', () => {
  expectErrors(checkMatrix(`# Matriz — X\n\n${PASADAS_OK}\n`), [
    { code: 'sin-capacidades', where: '—', detail: 'la matriz no tiene ninguna tabla ## C<n>' },
  ]);
  // a paragraph that happens to mention `## C1` is not a capability heading
  const mentioned = `# Matriz — X\n\n${PASADAS_OK}\nComo se ve en ## C1 de abajo.\n\n| D-1 | pendiente | falta |\n`;
  expectErrors(checkMatrix(mentioned), [
    { code: 'sin-capacidades', where: '—', detail: 'la matriz no tiene ninguna tabla ## C<n>' },
  ]);
});

test('9 — the capability heading takes any number and any amount of spaces', () => {
  const cells = ['| CV-3 cambiar | cubierto | §3.4 "editar el servidor" |'];
  expectErrors(checkMatrix(`# Matriz — X\n\n${PASADAS_OK}\n${capability(cells, 12)}`), []);
  expectErrors(checkMatrix(`# Matriz — X\n\n${PASADAS_OK}\n##  C1 — Capacidad (usuario)\n\n| Dimensión | Estado | Evidencia |\n| --- | --- | --- |\n${cells.join('\n')}\n`), []);
  expectErrors(checkMatrix(`# Matriz — X\n\n${PASADAS_OK}\n## Capacidades\n\n${cells.join('\n')}\n`), [
    { code: 'sin-capacidades', where: '—', detail: 'la matriz no tiene ninguna tabla ## C<n>' },
  ]);
});

test('10 — rows and headings inside a fenced block are not read', () => {
  const text = `# Matriz — X\n\n${PASADAS_OK}\n${capability([
    '| CV-3 cambiar | cubierto | §3.4 "editar el servidor" |',
    '```markdown',
    '| D-9 oculta | pendiente | falta |',
    '## C2 — Otra (usuario)',
    '```',
  ])}`;
  expectErrors(checkMatrix(text), []);
});

test('11 — a numbered table outside "## Pasadas" is not a pass', () => {
  const stray = '# Matriz — X\n\n| 1 | Fuera | no es una pasada | 7 |\n| --- | --- | --- | --- |\n\n'
    + `${PASADAS_OK}\n${capability(['| CV-3 cambiar | cubierto | §3.4 "editar el servidor" |'])}`;
  expectErrors(checkMatrix(stray), []);
});

test('12 — the "## Pasadas" section is matched whole and only as a heading', () => {
  const cells = ['| CV-3 cambiar | cubierto | §3.4 "editar el servidor" |'];
  const rows = ['| 1 | Transiciones | Tablas M1 | 5 |'];
  const missing = [{ code: 'sin-pasadas', where: 'Pasadas',
    detail: 'falta la sección ## Pasadas o ninguna fila trae número de pasada' }];
  // a heading that merely starts with the word does not open the section
  expectErrors(checkMatrix(`# Matriz — X\n\n## PasadasX\n\n| Pasada | Perspectiva | Qué se atacó | ⚠ nuevos |\n| --- | --- | --- | --- |\n${rows.join('\n')}\n\n${capability(cells)}`), missing);
  // a paragraph that mentions it does not open it either
  expectErrors(checkMatrix(`# Matriz — X\n\nComo se ve en ## Pasadas:\n\n| Pasada | Perspectiva | Qué se atacó | ⚠ nuevos |\n| --- | --- | --- | --- |\n${rows.join('\n')}\n\n${capability(cells)}`), missing);
  // extra spaces before the word are still the section
  expectErrors(checkMatrix(`# Matriz — X\n\n##  Pasadas\n\n| Pasada | Perspectiva | Qué se atacó | ⚠ nuevos |\n| --- | --- | --- | --- |\n| 1 | Transiciones | Tablas M1 | 0 |\n\n${capability(cells)}`), []);
});

test('13 — the header row and the separator rows are not cells', () => {
  const cells = ['| CV-3 cambiar | cubierto | §3.4 "editar el servidor" |', '| :---: | --- | :--- |'];
  expectErrors(checkMatrix(matrix(cells)), []);
  // the table header is skipped in any case
  expectErrors(checkMatrix(matrix(['| DIMENSIÓN | Estado | Evidencia |', cells[0]])), []);
  // a row of single dashes is a cell: its state is not one of the four
  expectErrors(checkMatrix(matrix(['| D-1 | - | - |'])), [
    { code: 'estado-invalido', where: 'C1 × D-1', detail: '«-»' },
  ]);
  // a row that merely starts like the header is a cell
  expectErrors(checkMatrix(matrix(['| dimensiones varias | pendiente | falta |'])), [
    { code: 'estado-invalido', where: 'C1 × dimensiones varias', detail: '«pendiente»' },
  ]);
  expectErrors(checkMatrix(matrix(['| columna dimensión | pendiente | falta |'])), [
    { code: 'estado-invalido', where: 'C1 × columna dimensión', detail: '«pendiente»' },
  ]);
  // a separator row needs every cell to be dashes: one cell with text makes it a cell
  expectErrors(checkMatrix(matrix(['| D-1 | --- | evidencia |'])), [
    { code: 'estado-invalido', where: 'C1 × D-1', detail: '«---»' },
  ]);
});

// ---- checkWalkthrough: rows 9 to 25 ---------------------------------------------------------
test('14 — a walkthrough without "## Bordes" gives seccion-faltante', () => {
  expectErrors(checkWalkthrough(build({ over: onlyBlockers, omit: ['Bordes'] })), [
    { code: 'seccion-faltante', where: 'Bordes', detail: 'falta la sección ## Bordes' },
  ]);
  // control: the same document with the section present is clean
  expectErrors(checkWalkthrough(build({ over: { ...onlyBlockers, Bordes: 'Ninguno.\n' } })), []);
  // a walkthrough with no annex at all is missing that section and says so instead of crashing
  expectErrors(checkWalkthrough(build({
    over: { Preguntas: 'Ninguno.\n', 'Aplicados con la recomendada': 'Ninguno.\n', Bordes: 'Ninguno.\n' },
    omit: ['Anexo de hallazgos'],
  })), [
    { code: 'seccion-faltante', where: 'Anexo de hallazgos', detail: 'falta la sección ## Anexo de hallazgos' },
  ]);
});

test('15 — "## Supuestos" before "## Bordes" gives seccion-desordenada', () => {
  const order = ['Recorridos', 'Preguntas', 'Aplicados con la recomendada', 'Supuestos', 'Bordes',
    'No incluye', 'Riesgos para el plan', 'Anexo de hallazgos'];
  expectErrors(checkWalkthrough(build({ order })), [
    { code: 'seccion-desordenada', where: 'Bordes', detail: '«Bordes» va después de «Supuestos»' },
  ]);
});

test('16 — "## No incluye" with no line gives seccion-vacia', () => {
  expectErrors(checkWalkthrough(build({ over: { 'No incluye': '' } })), [
    { code: 'seccion-vacia', where: 'No incluye', detail: '## No incluye no tiene ninguna línea' },
  ]);
  // spaces and a fenced block with no text are not content
  expectErrors(checkWalkthrough(build({ over: { 'No incluye': '   \n\t\n' } })), [
    { code: 'seccion-vacia', where: 'No incluye', detail: '## No incluye no tiene ninguna línea' },
  ]);
  expectErrors(checkWalkthrough(build({ over: { 'Riesgos para el plan': '```text\n```\n' } })), [
    { code: 'seccion-vacia', where: 'Riesgos para el plan', detail: '## Riesgos para el plan no tiene ninguna línea' },
  ]);
});

test('17 — a P in Preguntas and in Aplicados gives p-en-dos-destinos', () => {
  expectErrors(checkWalkthrough(build({
    over: {
      'Aplicados con la recomendada': '- **P1** — se aplica.\n',
      'Anexo de hallazgos': [
        annexBlock(1, { gravedad: 'bloqueante', vaA: 'Preguntas' }),
        annexBlock(3, { gravedad: 'borde', vaA: 'Bordes' }),
      ].join('\n'),
    },
  })), [{ code: 'p-en-dos-destinos', where: 'P1', detail: 'P1 está en Preguntas y Aplicados con la recomendada' }]);
  // control: the default walkthrough, each P in exactly one destination, is clean
  expectErrors(checkWalkthrough(build()), []);
});

test('18 — a P of the annex with no destination gives p-sin-destino', () => {
  expectErrors(checkWalkthrough(build({
    over: {
      'Anexo de hallazgos': `${ANNEX_OK}\n${annexBlock(4, { gravedad: 'bloqueante', vaA: 'Preguntas' })}`,
    },
  })), [{ code: 'p-sin-destino', where: 'P4',
    detail: 'P4 no está en Preguntas, Aplicados con la recomendada ni Bordes' }]);
});

test('19 — "- **P9**" in Bordes without "### P9" gives p-sin-anexo', () => {
  expectErrors(checkWalkthrough(build({ over: { Bordes: '- **P3** — pasa algo raro.\n- **P9** — otra cosa.\n' } })), [
    { code: 'p-sin-anexo', where: 'P9', detail: 'P9 está en «Bordes» y no en el anexo' },
  ]);
});

test('20 — a P with "Va a: Bordes" listed in Preguntas gives destino-no-coincide', () => {
  expectErrors(checkWalkthrough(build({
    over: {
      Preguntas: '**P1 — ¿qué se ve si falla?**\n- a) un error → claro\n\n**P2 — algo más**\n- a) x → y\n',
      'Aplicados con la recomendada': 'Ninguno.\n',
      'Anexo de hallazgos': [
        annexBlock(1, { gravedad: 'bloqueante', vaA: 'Preguntas' }),
        annexBlock(2, { gravedad: 'borde', vaA: 'Bordes' }),
        annexBlock(3, { gravedad: 'borde', vaA: 'Bordes' }),
      ].join('\n'),
    },
  })), [{ code: 'destino-no-coincide', where: 'P2', detail: 'Va a: Bordes pero está en Preguntas' }]);
});

test('21 — "### P1" twice gives p-duplicado', () => {
  expectErrors(checkWalkthrough(build({
    over: {
      'Anexo de hallazgos': [
        annexBlock(1, { gravedad: 'bloqueante', vaA: 'Preguntas' }),
        annexBlock(1, { gravedad: 'bloqueante', vaA: 'Preguntas' }),
        annexBlock(2, { gravedad: 'bloqueante', vaA: 'Aplicados con la recomendada' }),
        annexBlock(3, { gravedad: 'borde', vaA: 'Bordes' }),
      ].join('\n'),
    },
  })), [{ code: 'p-duplicado', where: 'P1', detail: 'el anexo tiene dos entradas para P1' }]);
});

test('22 — a P without Gravedad gives campo-faltante with the field in the detail', () => {
  expectErrors(checkWalkthrough(build({
    over: {
      Preguntas: '**P1 — ¿qué se ve si falla?**\n- a) un error → claro\n\n**P5 — otra cosa**\n- a) x → y\n',
      'Anexo de hallazgos': `${ANNEX_OK}\n${annexBlock(5, { vaA: 'Preguntas', omit: ['Gravedad'] })}`,
    },
  })), [{ code: 'campo-faltante', where: 'P5', detail: 'P5: Gravedad' }]);
});

test('22b — every field of the annex is required and a missing one is named', () => {
  for (const field of ANNEX_FIELDS) {
    const result = checkWalkthrough(build({
      over: {
        Preguntas: '**P1 — ¿qué se ve si falla?**\n- a) un error → claro\n\n**P5 — otra cosa**\n- a) x → y\n',
        'Anexo de hallazgos': `${ANNEX_OK}\n${annexBlock(5, { vaA: 'Preguntas', omit: [field] })}`,
      },
    }));
    assert.ok(result.errors.some((e) => e.code === 'campo-faltante' && e.detail === `P5: ${field}`),
      `falta el error de ${field}: ${JSON.stringify(result.errors)}`);
  }
});

test('23 — "Gravedad: grave" gives gravedad-invalida', () => {
  expectErrors(checkWalkthrough(build({
    over: {
      Preguntas: '**P1 — ¿qué se ve si falla?**\n- a) un error → claro\n\n**P4 — algo**\n- a) x → y\n',
      'Anexo de hallazgos': `${ANNEX_OK}\n${annexBlock(4, { gravedad: 'grave', vaA: 'Preguntas' })}`,
    },
  })), [{ code: 'gravedad-invalida', where: 'P4', detail: 'grave' }]);
  // the severity is a word at the start, not a word inside the sentence
  expectErrors(checkWalkthrough(build({
    over: {
      Preguntas: '**P1 — ¿qué se ve si falla?**\n- a) un error → claro\n\n**P4 — algo**\n- a) x → y\n',
      'Anexo de hallazgos': `${ANNEX_OK}\n${annexBlock(4, { gravedad: 'muy bloqueante', vaA: 'Preguntas' })}`,
    },
  })), [{ code: 'gravedad-invalida', where: 'P4', detail: 'muy bloqueante' }]);
  // both severities are read in any case
  expectErrors(checkWalkthrough(build({
    over: {
      Preguntas: '**P1 — ¿qué se ve?**\n- a) x → y\n',
      'Aplicados con la recomendada': 'Ninguno.\n',
      'Anexo de hallazgos': [
        annexBlock(1, { gravedad: 'Bloqueante: cambia una decisión', vaA: 'Preguntas' }),
        annexBlock(2, { gravedad: 'Borde de estado', vaA: 'Bordes' }),
      ].join('\n'),
      Bordes: '- **P2** — borde.\n',
    },
  })), []);
});

test('24 — "⚠ P7" in the matrix without "### P7" gives p-de-matriz-sin-anexo', () => {
  const result = checkWalkthrough(build(), matrix(['| CV-2 ejecutar | ⚠ P7 | §3 falta el caso |']));
  expectErrors(result, [{ code: 'p-de-matriz-sin-anexo', where: 'P7',
    detail: 'la matriz tiene ⚠ P7 y el anexo no' }]);
  // every annex P without a cell is only a warning
  expectWarnings(result, [
    { code: 'p-sin-celda', where: 'P1', detail: 'P1 no tiene celda ⚠ en la matriz' },
    { code: 'p-sin-celda', where: 'P2', detail: 'P2 no tiene celda ⚠ en la matriz' },
    { code: 'p-sin-celda', where: 'P3', detail: 'P3 no tiene celda ⚠ en la matriz' },
  ]);
});

test('24b — the matrix scan takes ⚠ with no space, two digits, and skips fenced rows', () => {
  const withCells = build({
    over: {
      'Anexo de hallazgos': `${ANNEX_OK}\n${annexBlock(12, { gravedad: 'borde', vaA: 'Bordes' })}`,
      Bordes: '- **P3** — pasa algo raro.\n- **P12** — otra cosa.\n',
    },
  });
  const rows = ['| CV-1 | ⚠P1 | falta |', '| CV-2 | ⚠ P2 | falta |',
    '| CV-3 | ⚠ P3 | falta |', '| CV-12 | ⚠ P12 | falta |'];
  const ok = checkWalkthrough(withCells, matrix(rows));
  expectErrors(ok, []);
  expectWarnings(ok, []);
  // a ⚠ inside a fenced block of the matrix is not a cell
  const fenced = checkWalkthrough(withCells, matrix([...rows, '```text', '| X | ⚠ P99 | ruido |', '```']));
  expectErrors(fenced, []);
});

const OPEN_ROWS = ['| CV-1 | ⚠ P1 | falta |', '| CV-2 | ⚠ P2 | falta |', '| CV-3 | ⚠ P3 | falta |'];

test('24d — a refuted cell may name its old ⚠ in the evidence and needs no annex entry', () => {
  const refuted = '| LG-2 | falso: §Definiciones "vuelve a la pantalla anterior" | (refutación) era ⚠ P5: choca con §C1 |';
  const result = checkWalkthrough(build(), matrix([...OPEN_ROWS, refuted]));
  expectErrors(result, []);
  expectWarnings(result, []);
});

test('24e — a ⚠ named only in the evidence of another cell is not a finding of the matrix', () => {
  const covered = '| FA-2 | cubierto | §5.3 "la señal se descarta" antes de publicar; después ⚠ P9 |';
  const result = checkWalkthrough(build(), matrix([...OPEN_ROWS, covered]));
  expectErrors(result, []);
  expectWarnings(result, []);
});

test('24c — an empty matrix argument is not scanned', () => {
  const result = checkWalkthrough(build(), '   ');
  expectErrors(result, []);
  expectWarnings(result, []);
  // and the same without the second argument at all
  const noMatrix = checkWalkthrough(build());
  expectErrors(noMatrix, []);
  expectWarnings(noMatrix, []);
});

test('25 — "## Preguntas" inside a ``` block does not count as a section', () => {
  const text = [
    '# Recorrido — Vinculación',
    '',
    '## Recorridos',
    '',
    '### R1 — Vincular cuenta',
    '1. Entro a Cuentas. Se ve: "nada".',
    '',
    '```markdown',
    '## Preguntas',
    '',
    '**P1 — ¿qué se ve?**',
    '```',
    '',
    '## Aplicados con la recomendada',
    'Ninguno.',
    '',
    '## Bordes',
    'Ninguno.',
    '',
    '## Supuestos',
    'Ninguno.',
    '',
    '## No incluye',
    '- Varias cuentas.',
    '',
    '## Riesgos para el plan',
    'Ninguno.',
    '',
    '## Anexo de hallazgos',
    'Ninguno.',
    '',
  ].join('\n');
  expectErrors(checkWalkthrough(text), [
    { code: 'seccion-faltante', where: 'Preguntas', detail: 'falta la sección ## Preguntas' },
  ]);
});

test('25b — a ~~~~ fence hides the headings too', () => {
  const text = build().replace('## Supuestos\n', '~~~text\n## Supuestos\n~~~\n');
  expectErrors(checkWalkthrough(text), [
    { code: 'seccion-faltante', where: 'Supuestos', detail: 'falta la sección ## Supuestos' },
  ]);
});

test('26 — an evidence with "a|b" between quotes keeps the three cells', () => {
  const row = '| CV-1 cobrar | cubierto | §1 "a|b" |';
  assert.equal(splitRow(row).length, 3);
  expectErrors(checkMatrix(matrix([row])), []);
});

test('27 — files with CRLF give the same result as LF', () => {
  const lfMatrix = matrix(['| CV-3 cambiar | cubierto | §3.4 "editar el servidor" |']);
  expectErrors(checkMatrix(lfMatrix.replace(/\n/g, '\r\n')), []);
  const broken = build({ over: { 'No incluye': '' } });
  expectErrors(checkWalkthrough(broken.replace(/\n/g, '\r\n')), [
    { code: 'seccion-vacia', where: 'No incluye', detail: '## No incluye no tiene ninguna línea' },
  ]);
  expectErrors(checkWalkthrough(build().replace(/\n/g, '\r\n')), []);
});

test('28 — a P with "Gravedad: borde" and "Va a: Preguntas" gives destino-por-gravedad', () => {
  expectErrors(checkWalkthrough(build({
    over: {
      Preguntas: '**P1 — ¿qué se ve si falla?**\n- a) un error → claro\n\n**P4 — algo**\n- a) x → y\n',
      'Anexo de hallazgos': `${ANNEX_OK}\n${annexBlock(4, { gravedad: 'borde', vaA: 'Preguntas' })}`,
    },
  })), [{ code: 'destino-por-gravedad', where: 'P4', detail: 'borde con Va a: Preguntas' }]);
  // a borde filed under Aplicados is the wrong place too
  expectErrors(checkWalkthrough(build({
    over: {
      'Anexo de hallazgos': [
        annexBlock(1, { gravedad: 'bloqueante', vaA: 'Preguntas' }),
        annexBlock(2, { gravedad: 'borde', vaA: 'Aplicados con la recomendada' }),
        annexBlock(3, { gravedad: 'borde', vaA: 'Bordes' }),
      ].join('\n'),
    },
  })), [{ code: 'destino-por-gravedad', where: 'P2', detail: 'borde con Va a: Aplicados con la recomendada' }]);
});

test('29 — a P with "Gravedad: bloqueante" and "Va a: Bordes" gives destino-por-gravedad', () => {
  expectErrors(checkWalkthrough(build({
    over: {
      Bordes: '- **P3** — pasa algo raro.\n- **P5** — otra cosa.\n',
      'Anexo de hallazgos': `${ANNEX_OK}\n${annexBlock(5, { gravedad: 'bloqueante', vaA: 'Bordes' })}`,
    },
  })), [{ code: 'destino-por-gravedad', where: 'P5', detail: 'bloqueante con Va a: Bordes' }]);
});

test('30 — a valid walkthrough that ends with "## Cobertura del plan" after the annex is clean', () => {
  const extra = [
    '## Cobertura del plan',
    '',
    'Plan: `docs/plan.md` · 2026-11-19',
    '',
    '| Paso | Implementa | Prueba |',
    '| --- | --- | --- |',
    '| R1.1 | F1 | F1 |',
    '',
  ].join('\n');
  expectErrors(checkWalkthrough(build({ extra })), []);
  // an unknown section with no line is ignored, not reported as empty
  expectErrors(checkWalkthrough(build({ extra: '## Cobertura del plan\n\n' })), []);
});

test('31 — the destination is read without a parenthetical note, punctuation or stray spaces', () => {
  const withVa = (vaA) => build({
    over: {
      'Anexo de hallazgos': `${ANNEX_OK}\n${annexBlock(4, { gravedad: 'borde', vaA })}`,
      Bordes: '- **P3** — pasa algo raro.\n- **P4** — otra cosa.\n',
    },
  });
  expectErrors(checkWalkthrough(withVa('Bordes (borde de estado)')), []);
  expectErrors(checkWalkthrough(withVa('Bordes.')), []);
  expectErrors(checkWalkthrough(withVa('Bordes;')), []);
  expectErrors(checkWalkthrough(withVa('Bordes...')), []);
  expectErrors(checkWalkthrough(withVa('Bordes(borde de estado)')), []);
  // text after the parenthetical note is not a destination
  expectErrors(checkWalkthrough(withVa('Bordes (ver) y más')), [
    { code: 'destino-invalido', where: 'P4', detail: 'Bordes (ver) y más' },
  ]);
  expectErrors(checkWalkthrough(withVa('Bor.des')), [
    { code: 'destino-invalido', where: 'P4', detail: 'Bor.des' },
  ]);
  // an invalid destination is not compared against the place where the P is listed
  expectErrors(checkWalkthrough(withVa('Otro sitio')), [
    { code: 'destino-invalido', where: 'P4', detail: 'Otro sitio' },
  ]);
});

test('32 — the annex fields are read with extra spaces and their value is trimmed', () => {
  const over = {
    'Anexo de hallazgos': [
      'Hallazgos de la pasada 1:',
      '### P1bis — no es una entrada',
      '###  P1 — título 1',
      '-  **Cita del spec:**  §3.2 "si la verificación falla"',
      '- **Por qué es un hueco real :** no se sabe qué se ve',
      '- **Recomendada:** mostrar el error',
      '- **Gravedad:** bloqueante',
      '- **Va a:** Preguntas',
      '- **Celdas:** C1 × FA-1',
      '- **Conceptos:** ninguno',
      '',
      annexBlock(2, { gravedad: 'bloqueante', vaA: 'Aplicados con la recomendada' }),
      '### P3 — título 3',
      '- **Cita del spec:** §3.2 "si la verificación falla"',
      '- **Por qué es un hueco real:** no se sabe qué se ve',
      '- **Recomendada:** mostrar el error',
      '- **Gravedad:** borde   ',
      '- **Va a:** Bordes   ',
      '- **Celdas:** C1 × FA-1',
      '- **Conceptos:** ninguno',
      '',
      '### P12 — título 12',
      '- **Cita del spec:** §3.2 "si la verificación falla"',
      '- **Por qué es un hueco real:** no se sabe qué se ve',
      '- **Recomendada:** mostrar el error',
      '- **Gravedad:** borde',
      '- **Va a:** Bordes',
      '- **Celdas:** C1 × FA-1',
      '- **Conceptos:** ninguno',
      '',
    ].join('\n'),
    Bordes: '- **P3** — pasa algo raro.\n- **P12** — otra cosa.\n',
  };
  expectErrors(checkWalkthrough(build({ over })), []);
});

test('32b — a P with no "Va a:" is only missing that field', () => {
  expectErrors(checkWalkthrough(build({
    over: {
      Preguntas: '**P1 — ¿qué se ve si falla?**\n- a) un error → claro\n\n**P5 — otra cosa**\n- a) x → y\n',
      'Anexo de hallazgos': `${ANNEX_OK}\n${annexBlock(5, { gravedad: 'bloqueante', omit: ['Va a'] })}`,
    },
  })), [{ code: 'campo-faltante', where: 'P5', detail: 'P5: Va a' }]);
});

test('33 — a repeated section does not break the order check', () => {
  const duplicated = build().replace('## Supuestos\n', '## Bordes\n\n- **P3** — repetida.\n\n## Supuestos\n');
  const result = checkWalkthrough(duplicated);
  assert.deepEqual(result.errors.filter((e) => e.code === 'seccion-desordenada'), []);
});

test('34 — the Preguntas destination reads two digits, indented entries and nothing mid-line', () => {
  const over = {
    Preguntas: '**P1 — ¿qué se ve si falla?**\n- a) un error → claro\n\n  **P12 — otra cosa**\n- a) x → y\n\n- ver **P9** abajo\n',
    'Aplicados con la recomendada': 'Ninguno.\n',
    Bordes: '- **P3** — pasa algo raro.\n',
    'Anexo de hallazgos': [
      annexBlock(1, { gravedad: 'bloqueante', vaA: 'Preguntas' }),
      annexBlock(3, { gravedad: 'borde', vaA: 'Bordes' }),
      annexBlock(12, { gravedad: 'bloqueante', vaA: 'Preguntas' }),
    ].join('\n'),
  };
  expectErrors(checkWalkthrough(build({ over })), []);
  // the same line in the middle of a sentence is not a question
  const midLine = build({
    over: { ...over, Preguntas: '**P1 — ¿qué se ve?**\n- a) x → y\n\nnota: **P12 — otra** no es pregunta\n' },
  });
  expectErrors(checkWalkthrough(midLine), [{ code: 'p-sin-destino', where: 'P12',
    detail: 'P12 no está en Preguntas, Aplicados con la recomendada ni Bordes' }]);
});

test('35 — the Aplicados and Bordes lists read any bullet, two digits and indented lines', () => {
  const over = {
    'Aplicados con la recomendada': '* **P2** — se aplica.\n   - **P13** — también.\n',
    Bordes: '-  **P3** — pasa algo raro.\nnota - **P9** no es un borde\n',
    'Anexo de hallazgos': [
      annexBlock(1, { gravedad: 'bloqueante', vaA: 'Preguntas' }),
      annexBlock(2, { gravedad: 'bloqueante', vaA: 'Aplicados con la recomendada' }),
      annexBlock(3, { gravedad: 'borde', vaA: 'Bordes' }),
      annexBlock(13, { gravedad: 'bloqueante', vaA: 'Aplicados con la recomendada' }),
    ].join('\n'),
  };
  expectErrors(checkWalkthrough(build({ over })), []);
});

// ---- CLI: rows 26 and 27 ---------------------------------------------------------------------
test('36 — the CLI with a path that does not exist exits 2 and says so', () => {
  const missing = path.join(os.tmpdir(), `no-existe-${process.pid}-${Date.now()}.md`);
  const result = run(missing);
  assert.equal(result.status, 2);
  assert.equal(result.stderr.trim(), `no se pudo leer ${missing}`);
});

test('37 — a 5000-line matrix finishes under a second', () => {
  const cells = [];
  for (let c = 1; c <= 50; c++) {
    for (let d = 1; d <= 100; d++) cells.push(`| D${c}-${d} dimensión | cubierto | §3.4 "texto del spec" |`);
  }
  const big = `# Matriz — X\n\n${PASADAS_OK}\n${cells.map((row, i) => (
    i % 100 === 0 ? capability([row], i / 100 + 1) : row)).join('\n')}\n`;
  const started = Date.now();
  const result = checkMatrix(big);
  const elapsed = Date.now() - started;
  expectErrors(result, []);
  assert.ok(elapsed < 1000, `tardó ${elapsed} ms`);
});

test('38 — the CLI prints one ERROR line per finding, the avisos and the summary', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matriz-'));
  try {
    const good = path.join(dir, 'good.matriz.md');
    const bad = path.join(dir, 'bad.matriz.md');
    const recorrido = path.join(dir, 'recorrido.md');
    const brokenWalk = path.join(dir, 'roto.md');
    fs.writeFileSync(good, matrix(['| CV-3 cambiar | cubierto | §3.4 "editar el servidor" |']));
    fs.writeFileSync(bad, matrix(['| D-TR-1 desvincular | pendiente | falta revisar |']));
    fs.writeFileSync(recorrido, build());
    fs.writeFileSync(brokenWalk, build({ over: onlyBlockers, omit: ['Bordes'] }));

    const ok = run(good);
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.equal(ok.stdout.trim(), '0 errores · 0 avisos');

    const failed = run(bad);
    assert.equal(failed.status, 1, failed.stderr);
    assert.equal(failed.stdout.trim(),
      'ERROR estado-invalido C1 × D-TR-1 desvincular: «pendiente»\n1 errores · 0 avisos');

    const walk = run(good, recorrido);
    assert.equal(walk.status, 0, walk.stdout + walk.stderr);
    assert.equal(walk.stdout.trim(),
      'aviso p-sin-celda P1: P1 no tiene celda ⚠ en la matriz\n'
      + 'aviso p-sin-celda P2: P2 no tiene celda ⚠ en la matriz\n'
      + 'aviso p-sin-celda P3: P3 no tiene celda ⚠ en la matriz\n'
      + '0 errores · 3 avisos');

    // the errors of the walkthrough count for the exit code and are printed
    const broken = run(good, brokenWalk);
    assert.equal(broken.status, 1, broken.stdout + broken.stderr);
    assert.match(broken.stdout, /^ERROR seccion-faltante Bordes: falta la sección ## Bordes$/m);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('39 — the CLI without arguments prints the usage and exits 2', () => {
  const result = run();
  assert.equal(result.status, 2);
  assert.equal(result.stderr.trim(), 'uso: node check-matriz.mjs <matriz.md> [<recorrido.md>] | --casos <matriz.md> [<recorrido.md>]');
});

// ---- I-1, I-2 and I-3: empty fields, the parenthetical note of the format and the mutants -----
// Fixtures of their own: these cases were measured with these exact strings, and every test
// asserts the whole issue (code, where and detail) so no mutant can change the message unseen.
const PAS = '## Pasadas\n\n| Pasada | Perspectiva | Qué se atacó | ⚠ nuevos |\n| --- | --- | --- | --- |\n| 1 | Transiciones | Tablas | 3 |\n| 2 | Transiciones | Adversarial | 0 |\n';
const CAP = (rows) => `## C1 — Vincular (usuario)\n\n| Dimensión | Estado | Evidencia |\n| --- | --- | --- |\n${rows.join('\n')}\n`;
const mat = (rows) => `# Matriz — X\n\n${PAS}\n${CAP(rows)}`;
const annex = (id, g, v) => `### P${id} — t\n- **Cita del spec:** §3 "x"\n- **Por qué es un hueco real:** y\n- **Recomendada:** z\n- **Gravedad:** ${g}\n- **Va a:** ${v}\n- **Celdas:** C1 × FA-1\n- **Conceptos:** c\n`;
const walk = ({ preguntas = '**P1 — ¿x?**\n- a) y\n', aplicados = 'Ninguno.\n', bordes = 'Ninguno.\n', anexo = annex(1, 'bloqueante', 'Preguntas'), recorridos = '### R1 — x\n1. a. Se ve: b.\n' } = {}) =>
  `# Recorrido — X\n\n## Recorridos\n\n${recorridos}\n## Preguntas\n\n${preguntas}\n## Aplicados con la recomendada\n\n${aplicados}\n## Bordes\n\n${bordes}\n## Supuestos\n\nNinguno.\n\n## No incluye\n\nNinguno.\n\n## Riesgos para el plan\n\nNinguno.\n\n## Anexo de hallazgos\n\n${anexo}\n`;
const lines = (r) => r.errors.map((e) => `${e.code} ${e.where}: ${e.detail}`);
const BORDE = { preguntas: 'Ninguno.\n', bordes: '- **P1** — x\n' };

test('I1a — an empty "Gravedad:" is invalid, not missing', () => {
  assert.deepEqual(lines(checkWalkthrough(walk({ anexo: annex(1, '', 'Preguntas') }))), ['gravedad-invalida P1: ']);
});

test('I1b — an empty "Va a:" is invalid, not missing', () => {
  assert.deepEqual(lines(checkWalkthrough(walk({ anexo: annex(1, 'bloqueante', '') }))), ['destino-invalido P1: ']);
});

test('I2a — a destination with its parenthetical note and a closing period is read', () => {
  assert.deepEqual(lines(checkWalkthrough(walk({
    anexo: annex(1, 'bloqueante', 'Preguntas (dos salidas de valor parecido).'),
  }))), []);
});

test('I2b — the same form for "Bordes" is read', () => {
  assert.deepEqual(lines(checkWalkthrough(walk({ ...BORDE, anexo: annex(1, 'borde', 'Bordes (borde de estado).') }))), []);
});

test('I2c — a borde filed as a question is flagged after the note is dropped', () => {
  assert.deepEqual(lines(checkWalkthrough(walk({ anexo: annex(1, 'borde', 'Preguntas (x).') }))),
    ['destino-por-gravedad P1: borde con Va a: Preguntas']);
});

test('I2d — a note before the destination is not a destination', () => {
  assert.deepEqual(lines(checkWalkthrough(walk({ ...BORDE, anexo: annex(1, 'borde', '(nota) Bordes') }))),
    ['destino-invalido P1: (nota) Bordes']);
});

test('I2e — text after the closing parenthesis is not a destination', () => {
  assert.deepEqual(lines(checkWalkthrough(walk({ anexo: annex(1, 'bloqueante', 'Preguntas (x)x') }))),
    ['destino-invalido P1: Preguntas (x)x']);
});

test('I2f — a semicolon after the note is dropped like the period', () => {
  assert.deepEqual(lines(checkWalkthrough(walk({ anexo: annex(1, 'bloqueante', 'Preguntas (x);') }))), []);
});

test('I2g — spaces after the note are dropped before the period', () => {
  assert.deepEqual(lines(checkWalkthrough(walk({ anexo: annex(1, 'bloqueante', 'Preguntas (x) .') }))), []);
});

test('I2h — a destination with a closing period and no note is still read', () => {
  assert.deepEqual(lines(checkWalkthrough(walk({ anexo: annex(1, 'bloqueante', 'Preguntas.') }))), []);
});

test('I2i — a destination with a note and no punctuation is still read', () => {
  assert.deepEqual(lines(checkWalkthrough(walk({ anexo: annex(1, 'bloqueante', 'Preguntas (dos salidas)') }))), []);
});

test('C9 — "cubierto" is the whole cell, not the end of it', () => {
  assert.deepEqual(lines(checkMatrix(mat(['| CV-3 | parcialmente cubierto | §3.4 "x" |']))),
    ['estado-invalido C1 × CV-3: «parcialmente cubierto»']);
});

test('C10 — "cubierto" is the whole cell, not the start of it', () => {
  assert.deepEqual(lines(checkMatrix(mat(['| CV-3 | cubierto parcialmente | §3.4 "x" |']))),
    ['estado-invalido C1 × CV-3: «cubierto parcialmente»']);
});

test('C11 — an open cell is the whole value, not a word inside it', () => {
  assert.deepEqual(lines(checkMatrix(mat(['| D-1 | revisar ⚠ P1 | falta |']))),
    ['estado-invalido C1 × D-1: «revisar ⚠ P1»']);
});

test('C12 — an open cell does not accept trailing text', () => {
  assert.deepEqual(lines(checkMatrix(mat(['| D-1 | ⚠ P1, P2 | falta |']))),
    ['estado-invalido C1 × D-1: «⚠ P1, P2»']);
});

test('C13 — an open cell accepts no space after the ⚠', () => {
  assert.deepEqual(lines(checkMatrix(mat(['| D-1 | ⚠P1 | falta |']))), []);
});

test('C14 — an open cell reads a two-digit P', () => {
  assert.deepEqual(lines(checkMatrix(mat(['| D-1 | ⚠ P12 | falta |']))), []);
});

test('C15 — a supposition cell is the whole value, not a word inside it', () => {
  assert.deepEqual(lines(checkMatrix(mat(['| D-1 | ver supuesto S1 | x |']))),
    ['estado-invalido C1 × D-1: «ver supuesto S1»']);
});

test('C16 — a supposition cell reads a two-digit S', () => {
  assert.deepEqual(lines(checkMatrix(mat(['| D-1 | supuesto S12 | x |']))), []);
});

test('C28 — an annex field needs no space after ":**"', () => {
  assert.deepEqual(lines(checkWalkthrough(walk({
    anexo: annex(1, 'bloqueante', 'Preguntas').replace('**Gravedad:** ', '**Gravedad:**'),
  }))), []);
});

test('C29 — an annex field written without a space keeps its whole value', () => {
  assert.deepEqual(lines(checkWalkthrough(walk({
    anexo: annex(1, 'grave', 'Preguntas').replace('**Gravedad:** ', '**Gravedad:**'),
  }))), ['gravedad-invalida P1: grave']);
});

test('C30 — a fence in the middle of a line does not open a code block', () => {
  assert.deepEqual(lines(checkMatrix(`# M\n\nVer \`\`\`x\`\`\` aquí.\n\n${PAS}\n${CAP(['| D | cubierto | §3 "x" |'])}`)), []);
});

test('C40 — an indented fence still opens a code block', () => {
  assert.deepEqual(lines(checkMatrix(mat(['| D | cubierto | §3 "x" |', '', '  ```text',
    '| D-9 | pendiente | x |', '  ```']))), []);
});

test('C63 — a row without the trailing pipe is still a row', () => {
  assert.deepEqual(lines(checkMatrix(mat(['| D-1 | pendiente | falta']))),
    ['estado-invalido C1 × D-1: «pendiente»']);
});

test('C64 — an indented row is still a row', () => {
  assert.deepEqual(lines(checkMatrix(mat(['  | D-1 | pendiente | falta |']))),
    ['estado-invalido C1 × D-1: «pendiente»']);
});

test('C88 — a pass row with no "⚠ nuevos" cell says it is empty', () => {
  assert.deepEqual(lines(checkMatrix(mat(['| D | cubierto | §3 "x" |'])
    .replace('| 2 | Transiciones | Adversarial | 0 |', '| 2 | Transiciones | Adversarial |'))),
  ['perspectiva-sin-saturar Pasadas/Transiciones: la última pasada deja ⚠ nuevos: (vacío)']);
});

test('C107 — text before the first annex entry is not a field of it', () => {
  assert.deepEqual(lines(checkWalkthrough(walk({
    anexo: `- **Nota:** lista completa\n${annex(1, 'bloqueante', 'Preguntas')}`,
  }))), []);
});

test('C112 — the severity is a word at the start, not one inside it', () => {
  assert.deepEqual(lines(checkWalkthrough(walk({ ...BORDE, anexo: annex(1, 'es borde', 'Bordes') }))),
    ['gravedad-invalida P1: es borde']);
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
    assert.match(viaJunction.stderr, /^uso: node check-matriz.mjs /);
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

// ---- L1: long hostile lines are read in linear time ------------------------------------------
// The citation of a `cubierto` cell and the note of `Va a` are read by position: the regexes
// they replaced backtracked quadratically and took seconds on these lines.
const HOSTILE_LENGTH = 60_000;
const elapsedMs = (fn) => {
  const start = performance.now();
  fn();
  return performance.now() - start;
};
const coveredCell = (evidence) => !checkMatrix(mat([`| FA-1 | cubierto | ${evidence} |`])).errors
  .some((e) => e.code === 'cubierto-sin-cita');
const validDestination = (value) => !checkWalkthrough(walk({ anexo: annex(1, 'bloqueante', value) })).errors
  .some((e) => e.code === 'destino-invalido');

test('L1 — a cubierto cell and a Va a field with long hostile runs are read in linear time', () => {
  const inputs = [
    () => checkMatrix(mat([`| FA-1 | cubierto | ${'§'.repeat(HOSTILE_LENGTH)} |`])),
    () => checkWalkthrough(walk({ anexo: annex(1, 'bloqueante', '('.repeat(HOSTILE_LENGTH)) })),
    () => checkWalkthrough(walk({ anexo: annex(1, 'bloqueante', `Preguntas${' '.repeat(HOSTILE_LENGTH)}x`) })),
    () => checkWalkthrough(walk({ anexo: annex(1, 'bloqueante', `Preguntas${'.'.repeat(HOSTILE_LENGTH)}x`) })),
    () => checkWalkthrough(`## a${' '.repeat(HOSTILE_LENGTH)}b\n`),
    () => checkMatrix(`## a${' '.repeat(HOSTILE_LENGTH)}b\n`),
    () => checkWalkthrough(walk({ anexo: annex(1, 'bloqueante', `${' '.repeat(HOSTILE_LENGTH)}x\u2028y`) })),
  ];
  for (const [i, input] of inputs.entries()) {
    const ms = elapsedMs(input);
    assert.ok(ms < 1000, `entrada ${i}: ${ms.toFixed(0)} ms`);
  }
});

test('L1 — cubierto needs a § whose anchor and spaces reach a quote with text before its close', () => {
  const cases = [
    ['§3.2 "x"', true], ['§3.2   “x”', true], ['§ «x»', true], ['§a"b"', true], ['x§3.2"y"', true],
    ['§3.2 “x"', true], ['§1 «» §2 “y”', true], ['§1§2 "y"', true],
    ['§3.2 ""', false], ['§3.2 "x', false], ['"x" §3.2', false], ['§3.2 a "x"', false], ['§3.2 “', false],
  ];
  assert.deepEqual(cases.map(([evidence]) => [evidence, coveredCell(evidence)]), cases);
});

test('L1 — ## opens a section after spaces and a name, or after two spaces or more alone', () => {
  // A heading that opens a section ends the capability, so the bad row after it is not read.
  const opens = (heading) => !checkMatrix(`## C1\n| d | cubierto | §1 "x" |\n${heading}\n| d | nada | y |\n${PAS}`)
    .errors.some((e) => e.code === 'estado-invalido');
  const cases = [
    ['## Notas', true], ['##\t Notas \t', true], ['##  ', true], ['##\t\t', true], ['## \t  ', true],
    ['## ', false], ['##', false], ['##Notas', false], ['###  Notas', false], ['#a Notas', false],
  ];
  assert.deepEqual(cases.map(([heading]) => [heading, opens(heading)]), cases);
  // the name is read without the spaces around it, and a section with no name still ends the one before
  const emptyBordes = [{ code: 'seccion-vacia', where: 'Bordes', detail: '## Bordes no tiene ninguna línea' }];
  const emptySections = (text) => checkWalkthrough(text).errors.filter((e) => e.code === 'seccion-vacia');
  assert.deepEqual(emptySections('## Bordes  \n'), emptyBordes);
  assert.deepEqual(emptySections('## Bordes\n##  \n'), emptyBordes);
});

test('L1 — U+2028 and U+2029 read as a space, in a field, a heading and a cubierto cell', () => {
  const variants = (separator) => [
    walk({ anexo: annex(1, 'bloqueante', `Preguntas${separator}(nota)`) }),
    walk({ anexo: annex(1, `bloqueante${separator}x`, 'Preguntas') }),
    walk().replace('## Bordes', `## Bordes${separator}`),
    mat([`| FA-1 | cubierto | §3.2${separator}"x" |`]),
  ];
  const withSpaces = variants(' ');
  for (const separator of ['\u2028', '\u2029']) {
    for (const [i, text] of variants(separator).entries()) {
      assert.deepEqual(checkWalkthrough(text), checkWalkthrough(withSpaces[i]), `recorrido, variante ${i}`);
      assert.deepEqual(checkMatrix(text), checkMatrix(withSpaces[i]), `matriz, variante ${i}`);
    }
  }
  assert.ok(validDestination('Preguntas\u2028(nota)'));
});

test('L1 — the note of Va a runs from its first ( to the last ), and only spaces, . or ; may follow', () => {
  const cases = [
    ['Preguntas (nota).', true], ['Preguntas (a) (b).', true], ['Preguntas(nota)', true],
    ['Preguntas (nota) ;. ', true], ['Preguntas.;.', true], ['Preguntas. (nota)', true],
    ['Preguntas (nota) x', false], ['Preguntas ( nota', false], ['Preguntas ) (', false], ['Preguntas )(nota)', false],
    ['Preguntas )', false],
  ];
  assert.deepEqual(cases.map(([value]) => [value, validDestination(value)]), cases);
});

// ---- Celdas del anexo contra la matriz, y --casos ----------------------------------------------
// A ⚠ that joins several cells keeps all of them in `Celdas`, and every cell reaches the options:
// corrida 2 lost "pestaña duplicada" (C6 × CO-3) on the way from the cell to P19 (falla 16, la 9).
const matrixModule = await import('./check-matriz.mjs');
const twoCapabilities = (first, second) =>
  `# Matriz — X\n\n${PASADAS_OK}\n${capability(first, 1)}\n${capability(second, 2)}`;
const walkWithCells = (celdas) => build({
  over: { 'Anexo de hallazgos': [annexBlock(1, { over: { Celdas: celdas } }),
    annexBlock(2, { gravedad: 'bloqueante', vaA: 'Aplicados con la recomendada' }),
    annexBlock(3, { gravedad: 'borde', vaA: 'Bordes' })].join('\n') },
});
const P19_ROWS = ['| ME-1 · Sesión en la web | ⚠ P1 | "Reiniciar la app" no tiene equivalente en la web |',
  '| CO-3 estado en el navegador | ⚠ P1 | dos pestañas o una pestaña duplicada |'];
const OTHER_ROWS = ['| CV-2 | ⚠ P2 | falta |', '| CV-3 | ⚠ P3 | falta |'];

test('celdas — every ⚠ P<n> cell of the matrix listed in Celdas gives no error', () => {
  const result = checkWalkthrough(walkWithCells('C1 × ME-1 · Sesión en la web, C1 × CO-3'),
    matrix([...P19_ROWS, ...OTHER_ROWS]));
  expectErrors(result, []);
  expectWarnings(result, []);
});

test('celdas — a ⚠ cell of the matrix missing from Celdas is celdas-distintas', () => {
  const result = checkWalkthrough(walkWithCells('C1 × ME-1 · Sesión en la web'), matrix([...P19_ROWS, ...OTHER_ROWS]));
  expectErrors(result, [{ code: 'celdas-distintas', where: 'P1',
    detail: 'faltan en Celdas: C1 × CO-3 estado en el navegador' }]);
});

test('celdas — a cell of Celdas that is not ⚠ P<n> in the matrix is celdas-distintas too', () => {
  const result = checkWalkthrough(walkWithCells('C1 × ME-1, C1 × CO-3; C2 × FA-9'), twoCapabilities(
    [...P19_ROWS, ...OTHER_ROWS], ['| FA-9 | cubierto | §3 "se ve el error" |']));
  expectErrors(result, [{ code: 'celdas-distintas', where: 'P1', detail: 'sobran en Celdas: C2 × FA-9' }]);
  const both = checkWalkthrough(walkWithCells('C1 × ME-1, C2 × FA-9'), twoCapabilities(
    [...P19_ROWS, ...OTHER_ROWS], ['| FA-9 | cubierto | §3 "se ve el error" |']));
  expectErrors(both, [{ code: 'celdas-distintas', where: 'P1',
    detail: 'faltan en Celdas: C1 × CO-3 estado en el navegador; sobran en Celdas: C2 × FA-9' }]);
});

test('celdas — the same dimension in another capability is another cell', () => {
  const result = checkWalkthrough(walkWithCells('C1 × ME-1, C1 × CO-3'),
    twoCapabilities([...P19_ROWS, ...OTHER_ROWS], ['| CO-3 estado | ⚠ P1 | dos pestañas en la misma sala |']));
  expectErrors(result, [{ code: 'celdas-distintas', where: 'P1', detail: 'faltan en Celdas: C2 × CO-3 estado' }]);
});

test('celdas — cells of a state table and a dimension without catalog id are read too', () => {
  const rows = ['| Sesión en la web | ⚠ P1 | no se define |', ...OTHER_ROWS];
  const result = checkWalkthrough(walkWithCells('M2 inicial × Reiniciar la app, M3 prendido × Reiniciar la app; C1 × sesión en la web.'),
    matrix(rows));
  expectErrors(result, []);
});

test('celdas — a P that is only in the annex or only in the matrix is not compared', () => {
  const result = checkWalkthrough(walkWithCells('C1 × FA-1'), matrix(OTHER_ROWS));
  expectErrors(result, []);
});

test('casos — casesOfFindings lists each P with every cell of the matrix and of Celdas', () => {
  const cases = matrixModule.casesOfFindings(matrix([...P19_ROWS, ...OTHER_ROWS]),
    walkWithCells('M2 inicial × Reiniciar la app; C1 × ME-1, C1 × CO-3'));
  assert.deepEqual(cases[0], { id: 'P1', title: 'título 1', cells: [
    { where: 'C1 × ME-1 · Sesión en la web', evidence: '"Reiniciar la app" no tiene equivalente en la web' },
    { where: 'C1 × CO-3 estado en el navegador', evidence: 'dos pestañas o una pestaña duplicada' },
    { where: 'M2 inicial × Reiniciar la app', evidence: null },
  ] });
  assert.deepEqual(cases.map((c) => c.id), ['P1', 'P2', 'P3']);
});

test('casos — the CLI --casos prints every case of every P and exits 0', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'casos-'));
  try {
    const m = path.join(dir, 'matriz.md');
    const w = path.join(dir, 'recorrido.md');
    fs.writeFileSync(m, matrix([...P19_ROWS, ...OTHER_ROWS]));
    fs.writeFileSync(w, walkWithCells('C1 × ME-1, C1 × CO-3; M2 inicial × Reiniciar la app'));
    const result = run('--casos', m, w);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout, [
      'P1 — título 1',
      '  C1 × ME-1 · Sesión en la web: "Reiniciar la app" no tiene equivalente en la web',
      '  C1 × CO-3 estado en el navegador: dos pestañas o una pestaña duplicada',
      '  M2 inicial × Reiniciar la app: (celda de una tabla de estado)',
      'P2 — título 2',
      '  C1 × CV-2: falta',
      'P3 — título 3',
      '  C1 × CV-3: falta',
      '3 hallazgos · 5 casos',
      '',
    ].join('\n'));
    assert.equal(run('--casos', m).status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- --casos sin recorrido y los campos del anexo (fallas 4c y 4d) ---------------------------
// El paso 5 corre `--casos` con la matriz sola: el recorrido se escribe en el paso 6, y las celdas
// de una tabla de estado viven en su anexo, así que sin recorrido no se listan.
const USAGE = 'uso: node check-matriz.mjs <matriz.md> [<recorrido.md>] | --casos <matriz.md> [<recorrido.md>]';
const CASOS_ROWS = ['| ME-1 · Sesión web | ⚠ P1 | no hay equivalente |',
  '| CO-3 estado | ⚠ P1 | dos pestañas |'];
const withTempFiles = (files, fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'casos-sin-recorrido-'));
  try {
    const paths = {};
    for (const [name, text] of Object.entries(files)) {
      paths[name] = path.join(dir, name);
      fs.writeFileSync(paths[name], text);
    }
    return fn(paths, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test('casos 1 — --casos <matriz> lists every cell of the P and exits 0', () => {
  withTempFiles({ 'm.md': matrix(CASOS_ROWS) }, (p) => {
    const result = run('--casos', p['m.md']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, [
      'P1',
      '  C1 × ME-1 · Sesión web: no hay equivalente',
      '  C1 × CO-3 estado: dos pestañas',
      '1 hallazgos · 2 casos',
      '',
    ].join('\n'));
  });
});

test('casos 1b — casesOfFindings sin recorrido da título vacío y solo las celdas de la matriz', () => {
  assert.deepEqual(matrixModule.casesOfFindings(matrix(CASOS_ROWS)), [{ id: 'P1', title: '', cells: [
    { where: 'C1 × ME-1 · Sesión web', evidence: 'no hay equivalente' },
    { where: 'C1 × CO-3 estado', evidence: 'dos pestañas' },
  ] }]);
});

test('casos 2 y 11 — con recorrido sale lo de hoy, y la celda de tabla de estado solo con él', () => {
  withTempFiles({
    'm.md': matrix([...P19_ROWS, ...OTHER_ROWS]),
    'r.md': walkWithCells('M2 inicial × Reiniciar la app; C1 × ME-1, C1 × CO-3'),
  }, (p) => {
    const both = run('--casos', p['m.md'], p['r.md']);
    assert.equal(both.status, 0, both.stderr);
    assert.equal(both.stdout, [
      'P1 — título 1',
      '  C1 × ME-1 · Sesión en la web: "Reiniciar la app" no tiene equivalente en la web',
      '  C1 × CO-3 estado en el navegador: dos pestañas o una pestaña duplicada',
      '  M2 inicial × Reiniciar la app: (celda de una tabla de estado)',
      'P2 — título 2',
      '  C1 × CV-2: falta',
      'P3 — título 3',
      '  C1 × CV-3: falta',
      '3 hallazgos · 5 casos',
      '',
    ].join('\n'));
    const alone = run('--casos', p['m.md']);
    assert.equal(alone.status, 0, alone.stderr);
    assert.equal(alone.stdout, [
      'P1',
      '  C1 × ME-1 · Sesión en la web: "Reiniciar la app" no tiene equivalente en la web',
      '  C1 × CO-3 estado en el navegador: dos pestañas o una pestaña duplicada',
      'P2',
      '  C1 × CV-2: falta',
      'P3',
      '  C1 × CV-3: falta',
      '3 hallazgos · 4 casos',
      '',
    ].join('\n'));
    assert.doesNotMatch(alone.stdout, /M2 inicial/);
  });
});

test('casos 3 y 4 — --casos sin caminos o con tres imprime el uso y sale en 2', () => {
  withTempFiles({ 'm.md': matrix(CASOS_ROWS), 'r.md': build(), 'o.md': 'x' }, (p) => {
    const none = run('--casos');
    assert.equal(none.status, 2);
    assert.equal(none.stderr.trim(), USAGE);
    const three = run('--casos', p['m.md'], p['r.md'], p['o.md']);
    assert.equal(three.status, 2);
    assert.equal(three.stderr.trim(), USAGE);
  });
});

test('casos 5 — una matriz sin ningún ⚠ da "0 hallazgos · 0 casos" y sale en 0', () => {
  withTempFiles({ 'm.md': matrix(['| CV-3 cambiar | cubierto | §3 "x" |']) }, (p) => {
    const result = run('--casos', p['m.md']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, '0 hallazgos · 0 casos\n');
  });
});

test('casos 6 — un ⚠ nombrado en la evidencia no es un caso', () => {
  const rows = [...CASOS_ROWS, '| CV-3 cambiar | cubierto | (refutación) era ⚠ P3 |'];
  withTempFiles({ 'm.md': matrix(rows) }, (p) => {
    const result = run('--casos', p['m.md']);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /P3/);
    assert.match(result.stdout, /^1 hallazgos · 2 casos$/m);
  });
});

test('casos 7 — una matriz que no existe dice "no se pudo leer" y sale en 2', () => {
  withTempFiles({}, (p, dir) => {
    const result = run('--casos', path.join(dir, 'noexiste.md'));
    assert.equal(result.status, 2);
    assert.match(result.stderr, /no se pudo leer/);
  });
});

test('casos 12 — 2000 filas ⚠ dan "2000 hallazgos · 2000 casos"', () => {
  const rows = Array.from({ length: 2000 }, (_, i) => `| ME-${i + 1} | ⚠ P${i + 1} | x |`);
  withTempFiles({ 'm.md': matrix(rows) }, (p) => {
    const result = run('--casos', p['m.md']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^2000 hallazgos · 2000 casos$/m);
  });
});

test('campo-desconocido 8 — un campo "Opciones" del anexo se nombra con su P y nada más cambia', () => {
  const withField = [annexBlock(1, { over: { Opciones: 'a, b' } }),
    annexBlock(2, { gravedad: 'bloqueante', vaA: 'Aplicados con la recomendada' }),
    annexBlock(3, { gravedad: 'borde', vaA: 'Bordes' })].join('\n');
  expectErrors(checkWalkthrough(build({ over: { 'Anexo de hallazgos': withField } })),
    [{ code: 'campo-desconocido', where: 'P1', detail: 'P1: Opciones' }]);
  // control: el mismo recorrido sin el campo de más
  expectErrors(checkWalkthrough(build()), []);
});

test('campo-desconocido 9 — "cita del spec" en minúsculas es desconocido y deja faltante el bueno', () => {
  const lower = annexBlock(1, { omit: ['Cita del spec'], over: { 'cita del spec': '§3 "x"' } });
  expectErrors(checkWalkthrough(build({ over: {
    'Anexo de hallazgos': [lower,
      annexBlock(2, { gravedad: 'bloqueante', vaA: 'Aplicados con la recomendada' }),
      annexBlock(3, { gravedad: 'borde', vaA: 'Bordes' })].join('\n'),
  } })), [
    { code: 'campo-desconocido', where: 'P1', detail: 'P1: cita del spec' },
    { code: 'campo-faltante', where: 'P1', detail: 'P1: Cita del spec' },
  ]);
});

test('celdas 10 — filas partidas "ME-2 · <aspecto>" con P distintos no dan celdas-distintas', () => {
  const rows = ['| ME-2 · Falla | ⚠ P1 | no se dice qué se ve |', '| ME-2 · Se corta | ⚠ P2 | tampoco |'];
  const walkWithSplitRows = build({ over: {
    Bordes: 'Ninguno.\n',
    'Anexo de hallazgos': [
      annexBlock(1, { over: { Celdas: 'C1 × ME-2 · Falla' } }),
      annexBlock(2, { vaA: 'Aplicados con la recomendada', over: { Celdas: 'C1 × ME-2 · Se corta' } }),
    ].join('\n'),
  } });
  const result = checkWalkthrough(walkWithSplitRows, matrix(rows));
  expectErrors(result, []);
  expectWarnings(result, []);
});

// ---- riesgo-id-viejo: filas 1 … 12 de la Fase 11 -----------------------------------------------
const oldRisk = (id) => ({ code: 'riesgo-id-viejo', where: id, detail: `${id}: el id de un riesgo es RP<n>` });
const withRisks = (body, section = 'Riesgos para el plan') => build({ over: { [section]: body } });
const oldRiskErrors = (text) => checkWalkthrough(text).errors.filter((e) => e.code === 'riesgo-id-viejo');

test('riesgo-id-viejo 1 — `- **R1** — x` da el error con where R1', () => {
  expectErrors(checkWalkthrough(withRisks('- **R1** — x\n')), [oldRisk('R1')]);
});
test('riesgo-id-viejo 2 — `- **RP1** — x` no da error', () => {
  expectErrors(checkWalkthrough(withRisks('- **RP1** — x\n')), []);
});
test('riesgo-id-viejo 3 — `- **RP2** (si P3-b) — y` no da error', () => {
  assert.deepEqual(oldRiskErrors(withRisks('- **RP2** (si P3-b) — y\n')), []);
});
test('riesgo-id-viejo 4 — un R1 dentro de un bloque cercado no es riesgo', () => {
  expectErrors(checkWalkthrough(withRisks('```\n- **R1** — x\n```\n')), [
    { code: 'seccion-vacia', where: 'Riesgos para el plan', detail: '## Riesgos para el plan no tiene ninguna línea' },
  ]);
});
test('riesgo-id-viejo 5 — `- **R1.2** — x` da el error con where R1.2', () => {
  expectErrors(checkWalkthrough(withRisks('- **R1.2** — x\n')), [oldRisk('R1.2')]);
});
test('riesgo-id-viejo 6 — viñeta con asterisco `* **R3** — x`', () => {
  expectErrors(checkWalkthrough(withRisks('* **R3** — x\n')), [oldRisk('R3')]);
});
test('riesgo-id-viejo 7 — `- **R1** — x` bajo ## Bordes no da error', () => {
  assert.deepEqual(oldRiskErrors(withRisks('- **R1** — x\n', 'Bordes')), []);
});
test('riesgo-id-viejo 8 — `Ninguno.` da 0 errores', () => {
  expectErrors(checkWalkthrough(withRisks('Ninguno.\n')), []);
});
test('riesgo-id-viejo 9 — `- R1 — x` sin negrita no da error', () => {
  assert.deepEqual(oldRiskErrors(withRisks('- R1 — x\n')), []);
});
test('riesgo-id-viejo 10 — R1 y RP2 en la misma sección dan un solo error', () => {
  expectErrors(checkWalkthrough(withRisks('- **R1** —\n- **RP2** —\n')), [oldRisk('R1')]);
});
test('riesgo-id-viejo 11 — CRLF da lo mismo que LF', () => {
  const lf = withRisks('- **R1** — x\n- **R1.2** — y\n');
  const crlf = lf.replace(/\n/g, '\r\n');
  assert.deepEqual(checkWalkthrough(crlf).errors, checkWalkthrough(lf).errors);
  expectErrors(checkWalkthrough(crlf), [oldRisk('R1'), oldRisk('R1.2')]);
});
test('riesgo-id-viejo 12 — 1.000 líneas dan 1.000 errores, en orden', () => {
  const body = Array.from({ length: 1000 }, (_, i) => `- **R${i + 1}** —`).join('\n') + '\n';
  const found = oldRiskErrors(withRisks(body));
  assert.equal(found.length, 1000);
  assert.deepEqual(found.map((e) => e.where), Array.from({ length: 1000 }, (_, i) => `R${i + 1}`));
});
test('riesgo-id-viejo 13 — un `- **R1**` a mitad de línea no es riesgo; el de inicio de línea sí', () => {
  const prose = 'el riesgo - **R1** — x quedó en el anexo\n';
  assert.deepEqual(oldRiskErrors(withRisks(prose)), []);
  assert.deepEqual(oldRiskErrors(withRisks(`${prose}- **R2** — y\n`)), [oldRisk('R2')]);
});

// ---- riesgo-mal-escrito: una línea de riesgo con otra forma (arreglo de la Fase 5, intento 2) ---
const malformedRisk = (id, line) => ({
  code: 'riesgo-mal-escrito', where: id,
  detail: `${id}: la línea no tiene la forma "- **${id}** — …" o "- **${id}** (si P<k>-<letra>) — …": ${line}`,
});
const malformedErrors = (text) => checkWalkthrough(text).errors.filter((e) => e.code === 'riesgo-mal-escrito');

test('riesgo-mal-escrito 1 — las seis formas que nadie lee dan un error cada una', () => {
  const lines = [
    '- **RP1 (si P3-b)** — x',
    '- **RP1.** — x',
    '- **RP1:** x',
    '1. **RP1** — x',
    '- RP1 — x',
    '- **RP1**, **RP2** — x',
  ];
  for (const line of lines) {
    expectErrors(checkWalkthrough(withRisks(`${line}\n`)), [malformedRisk('RP1', line)]);
  }
});

test('riesgo-mal-escrito 2 — prosa, sangría y un RP después del guion o los dos puntos no son error', () => {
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
  ];
  for (const body of bodies) {
    assert.deepEqual(malformedErrors(withRisks(`${body.join('\n')}\n`)), [], body.join(' / '));
  }
  // `- **R1** — x` sigue dando el error viejo y no el nuevo
  expectErrors(checkWalkthrough(withRisks('- **R1** — x\n')), [oldRisk('R1')]);
  // sin espacios alrededor del guion, el segundo id de la cabeza también es error
  expectErrors(checkWalkthrough(withRisks('- **RP1**,**RP2**— x\n')),
    [malformedRisk('RP1', '- **RP1**,**RP2**— x')]);
});

test('riesgo-mal-escrito 3 — dentro de un bloque cercado no da error', () => {
  assert.deepEqual(malformedErrors(withRisks('```\n- **RP1:** x\n```\n')), []);
});

test('riesgo-mal-escrito 4 — la CLI imprime el error junto a los avisos y sale en 1', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matriz-'));
  try {
    const good = path.join(dir, 'good.matriz.md');
    const recorrido = path.join(dir, 'recorrido.md');
    fs.writeFileSync(good, matrix(['| CV-3 cambiar | cubierto | §3.4 "editar el servidor" |']));
    fs.writeFileSync(recorrido, withRisks('- **RP1:** x\n'));
    const result = run(good, recorrido);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stdout.trim(),
      'ERROR riesgo-mal-escrito RP1: RP1: la línea no tiene la forma "- **RP1** — …"'
      + ' o "- **RP1** (si P<k>-<letra>) — …": - **RP1:** x\n'
      + 'aviso p-sin-celda P1: P1 no tiene celda ⚠ en la matriz\n'
      + 'aviso p-sin-celda P2: P2 no tiene celda ⚠ en la matriz\n'
      + 'aviso p-sin-celda P3: P3 no tiene celda ⚠ en la matriz\n'
      + '1 errores · 3 avisos');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- riesgo-mal-escrito: la cabeza de una línea de riesgo (arreglo de la Fase 5, intento 3) ---
test('riesgo-mal-escrito cabeza 1 — un segundo id después del primer `—` no es error', () => {
  expectErrors(checkWalkthrough(withRisks('- **RP1** — depende de RP2 — x\n')), []);
});

test('riesgo-mal-escrito cabeza 2 — un segundo id después del primer `:` no es error', () => {
  expectErrors(checkWalkthrough(withRisks('- **RP1**: ver RP2: x\n')), []);
});

test('riesgo-mal-escrito cabeza 3 — sin `—` ni `:` la cabeza es la línea entera', () => {
  expectErrors(checkWalkthrough(withRisks('- **RP1** y **RP2** x\n')),
    [malformedRisk('RP1', '- **RP1** y **RP2** x')]);
});

test('riesgo-mal-escrito cabeza 4 — el id en minúscula también se reconoce', () => {
  expectErrors(checkWalkthrough(withRisks('- **rp1:** x\n')), [malformedRisk('RP1', '- **rp1:** x')]);
});

test('riesgo-mal-escrito cabeza 5 — el detalle sale sin los espacios del final', () => {
  expectErrors(checkWalkthrough(withRisks('- **RP1:** x   \n')), [malformedRisk('RP1', '- **RP1:** x')]);
});

test('riesgo sangría — las sub-viñetas sangradas no dan riesgo-id-viejo ni riesgo-mal-escrito', () => {
  const text = withRisks(['- **RP1** — x', '  - **RP2** — sub-viñeta', '  - **R3** — sub-viñeta vieja'].join('\n') + '\n');
  assert.deepEqual(oldRiskErrors(text), []);
  assert.deepEqual(malformedErrors(text), []);
});
