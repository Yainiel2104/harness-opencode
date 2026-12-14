// Run: node --test revisor/scripts/check-estados.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkMachines, splitRow, FIXED_EVENTS } from './check-estados.mjs';

const SCRIPT = fileURLToPath(new URL('./check-estados.mjs', import.meta.url));

const machine = (body) => `# Terreno

## Máquinas de estado

### M1 — Despliegue (§8.6)
Estados: preparando, revision, desplegando, desplegado*, cortado*
Inicial: preparando
Eventos fijos que no aplican: Se corta (sin tiempo límite); Reintentos agotados (sin reintentos); Máquina perdida (una sola máquina); Pausa o cuota (sin cuota); Volver atrás (sin vuelta atrás); Vuelta atrás falla (sin vuelta atrás); Llega dos veces (eventos únicos); Fuera de orden (eventos en orden)

${body}
`;

const header = '| Estado \\ Evento | Aprobar | Falla un paso | Termina bien |\n| --- | --- | --- | --- |';

const valid = machine(`${header}
| preparando | → revision · §8.6 "pasa a revisión" | → cortado · §8.6 "se corta" | imposible: no corre ningún paso |
| revision | → desplegando · §8.6 "arranca" | imposible: en revisión no corre ningún paso | imposible: no corre ningún paso |
| desplegando | imposible: ya aprobado | → cortado · §8.6 "un paso en rojo corta" | → desplegado · §8.6 "queda desplegado" |`);

const codes = (text) => checkMachines(text).errors.map((e) => e.code);

test('a complete, deterministic table has no errors', () => {
  const result = checkMachines(valid);
  assert.deepEqual(result.errors, []);
  assert.equal(result.machines, 1);
  assert.equal(result.cells, 9);
});

test('an empty cell is an error', () => {
  const text = valid.replace('imposible: ya aprobado', ' ');
  assert.ok(codes(text).includes('celda-vacia'));
});

test('a destination that is not a declared state is an error', () => {
  const text = valid.replace('→ desplegando · §8.6 "arranca"', '→ desplegandose · §8.6 "arranca"');
  assert.ok(codes(text).includes('estado-desconocido'));
});

test('a non-final state without a row is an error', () => {
  const text = valid.replace(/\n\| desplegando \|[^\n]*/, '');
  assert.ok(codes(text).includes('fila-faltante'));
});

test('two rows for the same state are non-determinism', () => {
  const text = valid + '| revision | → cortado · §8.6 "x" | → cortado · §8.6 "y" |\n';
  assert.ok(checkMachines(text.replace(/\n\n$/, '\n')).errors.some((e) => e.code === 'fila-duplicada'));
});

test('a non-final state with no exit is a trap', () => {
  const text = valid.replace(
    '| desplegando | imposible: ya aprobado | → cortado · §8.6 "un paso en rojo corta" | → desplegado · §8.6 "queda desplegado" |',
    '| desplegando | imposible: ya aprobado | = desplegando · §8.6 "sigue" | = desplegando · §8.6 "sigue" |',
  );
  assert.ok(codes(text).includes('estado-trampa'));
});

test('a state no path reaches is unreachable', () => {
  const text = valid.replace('→ desplegando · §8.6 "arranca"', '→ cortado · §8.6 "arranca"');
  assert.ok(codes(text).includes('inalcanzable'));
});

test('imposible without a reason is an error', () => {
  const text = valid.replace('imposible: ya aprobado', 'imposible:');
  assert.ok(codes(text).includes('imposible-sin-motivo'));
});

test('an open ⚠ cell is counted, not an error', () => {
  const text = valid.replace('imposible: ya aprobado', '⚠ P7');
  const result = checkMachines(text);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.open, ['M1 desplegando × Aprobar → ⚠ P7']);
});

test('a destination cell without a citation is a warning', () => {
  const text = valid.replace('→ cortado · §8.6 "se corta"', '→ cortado');
  const result = checkMachines(text);
  assert.deepEqual(result.errors, []);
  assert.equal(result.warnings[0].code, 'sin-cita');
});

// --- Hostile inputs (one test per row of the fase 1 table) ---
const LF = String.fromCharCode(10);
const CR = String.fromCharCode(13);
const BS = String.fromCharCode(92);

// One machine whose event columns are `columns`; the first cell goes to b, the rest are impossible.
const tableWith = (columns, declaration = '') => [
  '# Terreno',
  '',
  '### M1 — Demo',
  'Estados: a, b*',
  'Inicial: a',
  ...(declaration ? [declaration] : []),
  '',
  `| Estado ${BS} Evento | Aprobar | ${columns.join(' | ')} |`,
  `| --- | ${['---', ...columns.map(() => '---')].join(' | ')} |`,
  `| a | → b · §1 "arranca" | ${columns.map(() => 'imposible: no aplica').join(' | ')} |`,
  '',
].join(LF);

// row 1
test('splitRow strips the outer pipes and keeps two cells', () => {
  assert.deepEqual(splitRow('| a | b |'), ['a', 'b']);
});

// row 2
test('splitRow keeps a pipe inside a straight-quoted citation', () => {
  assert.deepEqual(splitRow('| a | → b · §1 "x|y" |'), ['a', '→ b · §1 "x|y"']);
});

// row 3
test('splitRow keeps a pipe inside curly quotes', () => {
  assert.deepEqual(splitRow('| a | “x|y” |'), ['a', '“x|y”']);
});

// row 4
test('splitRow keeps a pipe inside backticks', () => {
  assert.deepEqual(splitRow('| a | `x|y` |'), ['a', '`x|y`']);
});

// row 5
test('splitRow turns an escaped pipe into a literal pipe', () => {
  assert.deepEqual(splitRow(`| a | x ${BS}| y |`), ['a', 'x | y']);
});

// row 6
test('splitRow splits on every pipe when a quote is left open', () => {
  assert.deepEqual(splitRow('| a | "sin cerrar | b |'), ['a', '"sin cerrar', 'b']);
});

// row 7
test('splitRow does not treat an apostrophe as a quote', () => {
  assert.deepEqual(splitRow("| a | O'Brien | b |"), ['a', "O'Brien", 'b']);
});

// row 8
test('splitRow works without the leading pipe', () => {
  assert.deepEqual(splitRow('a | b'), ['a', 'b']);
});

// row 9
test('splitRow keeps the empty cells', () => {
  assert.deepEqual(splitRow('|  |  |'), ['', '']);
});

// row 10
test('splitRow keeps several quoted cells apart', () => {
  assert.deepEqual(splitRow('| a | "x" | "y|z" |'), ['a', '"x"', '"y|z"']);
});

// row 11
test('a file with no machines and no declaration is sin-maquinas', () => {
  const result = checkMachines(['# Terreno', '', 'Nada.', ''].join(LF));
  assert.equal(result.machines, 0);
  assert.deepEqual(result.errors.map((e) => e.code), ['sin-maquinas']);
  assert.equal(result.errors[0].machine, '—');
  assert.equal(result.errors[0].detail,
    'el archivo no tiene ninguna tabla ### M<n> ni la línea "Sin máquinas de estado: <motivo>"');
});

// row 12
test('the Sin maquinas line with a reason clears the error', () => {
  assert.deepEqual(checkMachines(`Sin máquinas de estado: refactor sin estado${LF}`).errors, []);
});

// row 13
test('an empty Sin maquinas line is still sin-maquinas', () => {
  assert.ok(codes(`Sin máquinas de estado:${LF}`).includes('sin-maquinas'));
});

// row 14
test('a table with the ten fixed events has no fixed-event errors', () => {
  const result = checkMachines(tableWith(FIXED_EVENTS));
  assert.equal(result.machines, 1);
  assert.deepEqual(result.errors, []);
});

// row 15
test('a fixed event with neither column nor declaration is evento-fijo-faltante', () => {
  const columns = FIXED_EVENTS.filter((label) => label !== 'Llega dos veces');
  const err = checkMachines(tableWith(columns)).errors.find((e) => e.code === 'evento-fijo-faltante');
  assert.ok(err, 'expected evento-fijo-faltante');
  assert.equal(err.detail, 'Llega dos veces');
});

// row 16
test('a declaration with an empty reason is evento-fijo-sin-motivo', () => {
  const columns = FIXED_EVENTS.filter((label) => label !== 'Falla');
  const text = tableWith(columns, 'Eventos fijos que no aplican: Falla ()');
  assert.deepEqual(codes(text).filter((c) => c.startsWith('evento-fijo')), ['evento-fijo-sin-motivo']);
});

// row 17
test('a declared label that is not a fixed event is evento-fijo-desconocido', () => {
  const text = tableWith(FIXED_EVENTS, 'Eventos fijos que no aplican: Lluvia (no aplica)');
  assert.ok(codes(text).includes('evento-fijo-desconocido'));
});

// row 18
test('an accent-less or upper-case header covers the fixed label', () => {
  const columns = FIXED_EVENTS.map((label) => {
    if (label === 'Máquina perdida') return 'Maquina perdida';
    if (label === 'Falla') return 'FALLA';
    return label;
  });
  assert.deepEqual(checkMachines(tableWith(columns)).errors, []);
});

// row 19
test('a header that only starts with the label plus another word does not cover it', () => {
  const columns = FIXED_EVENTS.map((label) => (label === 'Falla' ? 'Fallar el pago' : label));
  const err = checkMachines(tableWith(columns)).errors.find((e) => e.code === 'evento-fijo-faltante');
  assert.ok(err, 'expected evento-fijo-faltante');
  assert.equal(err.detail, 'Falla');
});

// row 20
test('a declaration line outside any machine is ignored', () => {
  const stray = ['# Terreno', '', 'Eventos fijos que no aplican: Lluvia (nada)', ''].join(LF);
  assert.deepEqual(checkMachines([stray, tableWith(FIXED_EVENTS)].join(LF)).errors, []);
});

// row 21
test('CRLF gives the same result as LF', () => {
  const columns = FIXED_EVENTS.filter((label) => label !== 'Fuera de orden');
  const text = tableWith(columns, 'Eventos fijos que no aplican: Fuera de orden (eventos en orden)');
  const crlf = text.split(LF).join(CR + LF);
  assert.deepEqual(codes(text), []);
  assert.deepEqual(codes(crlf), codes(text));
});

// row 22
test('the reason cannot come from the next line', () => {
  assert.ok(codes(`Sin máquinas de estado:${LF}## Objetivo${LF}`).includes('sin-maquinas'));
});

// row 23
test('the CLI exits 2 and says the path could not be read', () => {
  const missing = path.join(os.tmpdir(), 'check-estados-que-no-existe.md');
  const run = spawnSync(process.execPath, [SCRIPT, missing], { encoding: 'utf8' });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /no se pudo leer /);
});

// row 24
test('a machine with 2000 rows is checked in under a second', () => {
  const states = [];
  const rows = [];
  const impossible = FIXED_EVENTS.map(() => 'imposible: no aplica').join(' | ');
  for (let i = 0; i < 2000; i++) {
    states.push(`s${i}`);
    rows.push(`| s${i} | → s${i + 1} · §1 "avanza" | ${impossible} |`);
  }
  states.push('s2000*');
  const text = [
    '# Terreno', '', '### M1 — Grande', `Estados: ${states.join(', ')}`, 'Inicial: s0', '',
    `| Estado ${BS} Evento | Aprobar | ${FIXED_EVENTS.join(' | ')} |`,
    `| --- | ${['---', ...FIXED_EVENTS.map(() => '---')].join(' | ')} |`,
    ...rows, '',
  ].join(LF);
  const started = performance.now();
  const result = checkMachines(text);
  const elapsed = performance.now() - started;
  assert.deepEqual(result.errors, []);
  assert.ok(elapsed < 1000, `tardó ${Math.round(elapsed)} ms`);
});

test('a text with no machines reports zero machines', () => {
  assert.equal(checkMachines('# Terreno\n\nNada.\n').machines, 0);
});

// --- Feedback: un mutante por conducta (cada test de abajo muere con su mutación) ---

// row 25: an empty piece between `;` must not become an unknown label with an empty reason.
test('an empty piece in the declaration line is ignored', () => {
  const columns = FIXED_EVENTS.filter((label) => label !== 'Falla');
  const text = tableWith(columns, 'Eventos fijos que no aplican: Falla (sin pagos); ;');
  assert.deepEqual(checkMachines(text).errors, []);
});

// row 26: a reason of only spaces is still no reason.
test('a reason made of spaces is evento-fijo-sin-motivo', () => {
  const columns = FIXED_EVENTS.filter((label) => label !== 'Falla');
  const text = tableWith(columns, 'Eventos fijos que no aplican: Falla (   )');
  assert.deepEqual(codes(text), ['evento-fijo-sin-motivo']);
});

// row 27: sin argumentos es uso incorrecto, no un archivo ilegible.
test('the CLI with no arguments exits 2 with the usage line', () => {
  const run = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /^uso: node check-estados\.mjs <terreno\.md \| spec\.md> \[--indice <terreno\.md>\]$/m);
  assert.doesNotMatch(run.stderr, /no se pudo leer/);
});

// row 28: a readable file is read as UTF-8 text and exits 0 with the summary.
test('the CLI reads a valid file, prints the summary and exits 0', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-estados-ok-'));
  const file = path.join(dir, 'terreno.md');
  fs.writeFileSync(file, tableWith(FIXED_EVENTS));
  const run = spawnSync(process.execPath, [SCRIPT, file], { encoding: 'utf8' });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(run.status, 0);
  assert.match(run.stdout, /^1 máquinas · 11 celdas · 0 errores · 0 ⚠ abiertas · 0 sin cita$/m);
});

// --- Fix round 1 (I1): one test per mutant that survived on the lines the phase changed ---
const EIGHT_DECLARED = 'Eventos fijos que no aplican: Se corta (sin tiempo límite); Reintentos agotados (sin reintentos); '
  + 'Máquina perdida (una sola máquina); Pausa o cuota (sin cuota); Volver atrás (sin vuelta atrás); '
  + 'Vuelta atrás falla (sin vuelta atrás); Llega dos veces (eventos únicos); Fuera de orden (eventos en orden)';
const withoutFalla = FIXED_EVENTS.filter((label) => label !== 'Falla');
const COMBINING_ACUTE = String.fromCharCode(0x301);

// L14 without `^`: a line that merely mentions the declaration would declare the event.
test('a mention of the declaration inside another line does not declare the event', () => {
  const text = tableWith(withoutFalla, `${EIGHT_DECLARED}${LF}Nota: Eventos fijos que no aplican: Falla (sin pagos)`);
  assert.deepEqual(checkMachines(text).errors,
    [{ code: 'evento-fijo-faltante', machine: 'M1', detail: 'Falla' }]);
});

// L16 without `^`: the no-machines line would count anywhere in the line.
test('a quoted Sin maquinas line does not count as the declaration', () => {
  assert.deepEqual(codes(`> Sin máquinas de estado: x${LF}`), ['sin-maquinas']);
});

// L16 with `[ \t]` instead of `[ \t]*`: the reason would need exactly one space.
test('the Sin maquinas line accepts zero, one and many spaces before the reason', () => {
  assert.deepEqual(codes(`Sin máquinas de estado:refactor${LF}`), []);
  assert.deepEqual(codes(`Sin máquinas de estado:  refactor${LF}`), []);
});

// L32 without the trim of the row: the outer pipes stop being the outer ones.
test('splitRow ignores the spaces around the outer pipes', () => {
  assert.deepEqual(splitRow('  | a | b |  '), ['a', 'b']);
});

// L44 with `true`: a cell that ends on a closing quote is taken for a trailing separator.
test('splitRow keeps the last cell when it ends with a closing quote', () => {
  assert.deepEqual(splitRow('| a | "x"'), ['a', '"x"']);
});

// L55 with `endsWith`: a row without the trailing pipe keeps the leading one as an empty cell.
test('splitRow drops the leading pipe of a row that does not end with one', () => {
  assert.deepEqual(splitRow('| a | b'), ['a', 'b']);
});

// L62 without collapsing the inner spaces: a doubled space stops covering the fixed label.
test('a header with a repeated inner space still covers the fixed label', () => {
  const columns = FIXED_EVENTS.map((label) => (label === 'Llega dos veces' ? 'Llega  dos veces' : label));
  assert.deepEqual(checkMachines(tableWith(columns)).errors, []);
});

// L96 without the anchored close: a label with trailing text swallows the parenthesis.
test('a declaration with trailing text declares nothing', () => {
  const text = tableWith(withoutFalla, 'Eventos fijos que no aplican: Falla (sin pagos)x');
  assert.deepEqual(checkMachines(text).errors, [
    { code: 'evento-fijo-faltante', machine: 'M1', detail: 'Falla' },
    { code: 'evento-fijo-desconocido', machine: 'M1', detail: 'Falla (sin pagos)x' },
  ]);
});

// L96 requiring a space before `(`: a reason glued to the label stops being a reason.
test('a reason without a space before the parenthesis is a reason', () => {
  const text = tableWith(withoutFalla, 'Eventos fijos que no aplican: Falla(sin pagos)');
  assert.deepEqual(checkMachines(text).errors, []);
});

// L98 with a default reason: a label with no parenthesis hides the missing reason.
test('a declaration with no parenthesis has no reason', () => {
  assert.deepEqual(codes(tableWith(withoutFalla, 'Eventos fijos que no aplican: Falla')),
    ['evento-fijo-sin-motivo']);
});

// L120 with `endsWith`: a header `Falla(pago)` stops covering `Falla`.
test('a header that starts with the label plus a parenthesis covers it', () => {
  const columns = FIXED_EVENTS.map((label) => (label === 'Falla' ? 'Falla(pago)' : label));
  assert.deepEqual(checkMachines(tableWith(columns)).errors, []);
});

// L192 without stripping the CR: the empty reason of a CRLF file gets filled by the carriage return.
test('a CRLF file with an empty Sin maquinas line is sin-maquinas', () => {
  assert.deepEqual(codes('Sin máquinas de estado:' + CR + LF), ['sin-maquinas']);
});

// L39 escaping only in the quoted pass: the fallback split no longer keeps `\|` as a literal pipe.
test('splitRow keeps an escaped pipe when it splits again without quotes', () => {
  assert.deepEqual(splitRow('| a | "x ' + BS + '| y | b |'), ['a', '"x | y', 'b']);
});

// L62 without the final trim: a combining mark before the label stops covering it.
test('a header with a combining mark before the label still covers it', () => {
  const columns = FIXED_EVENTS.map((label) => (label === 'Falla' ? `${COMBINING_ACUTE} Falla` : label));
  assert.deepEqual(checkMachines(tableWith(columns)).errors, []);
});

// --- Fix round 2 (I1): L39 escapes only the pipe, not every next character ---

// L39 with `true`: every backslash swallows the character after it and turns it into a pipe,
// so a Windows path in a cell loses a letter and the row gains a column that does not exist.
test('splitRow keeps a backslash that is not before a pipe', () => {
  assert.deepEqual(splitRow('| C:' + BS + 'Users | b |'), ['C:' + BS + 'Users', 'b']);
});

// --- Fix round 3 (I1) ---

// L39 with true in the escape branch: an escaped pipe that ends the row stops marking a
// separator, so the trailing cell is dropped and `| a | b\|` loses its `b|`.
test('splitRow keeps the last cell when the row ends in an escaped pipe', () => {
  assert.deepEqual(splitRow('| a | b' + BS + '|'), ['a', 'b|']);
});

// The skill runs this script through the junction ~/.config/opencode/skills/revisor: the CLI has to answer
// there too, and importing the module must not run it.
test('the CLI runs through a junction to its folder and stays quiet when imported', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'junction-'));
  try {
    const link = path.join(dir, 'scripts');
    fs.symlinkSync(path.dirname(SCRIPT), link, 'junction');
    const viaJunction = spawnSync(process.execPath, [path.join(link, path.basename(SCRIPT))], { encoding: 'utf8' });
    assert.equal(viaJunction.status, 2, viaJunction.stdout + viaJunction.stderr);
    assert.match(viaJunction.stderr, /^uso: node check-estados.mjs /);
    const preserved = spawnSync(process.execPath, ['--preserve-symlinks-main', path.join(link, path.basename(SCRIPT))], {
      encoding: 'utf8',
    });
    assert.equal(preserved.status, 2, preserved.stdout + preserved.stderr);
    const load = `await import(${JSON.stringify(pathToFileURL(SCRIPT).href)});`;
    const imported = spawnSync(process.execPath, ['--input-type=module', '-e', load], { encoding: 'utf8' });
    assert.equal(imported.status, 0, imported.stderr);
    assert.equal(imported.stdout + imported.stderr, '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- L1: long hostile lines are read in linear time ------------------------------------------
// The reason of a declaration is read by position: the lazy regex it replaced backtracked
// quadratically and took seconds on these lines.
const HOSTILE_LENGTH = 60_000;
const elapsedMs = (fn) => {
  const start = performance.now();
  fn();
  return performance.now() - start;
};
const fixedEventIssues = (text) => checkMachines(text).errors
  .filter((e) => e.code.startsWith('evento-fijo'))
  .map((e) => [e.code, e.detail]);

test('L1 — a declaration with a long run of ( or of " (" is read in linear time', () => {
  for (const tail of ['('.repeat(HOSTILE_LENGTH), ' ('.repeat(HOSTILE_LENGTH / 2)]) {
    const ms = elapsedMs(() => checkMachines(tableWith(FIXED_EVENTS, `Eventos fijos que no aplican: Lluvia ${tail}`)));
    assert.ok(ms < 1000, `${ms.toFixed(0)} ms`);
  }
});

test('L1 — a destination cell with a long run before a line separator is read in linear time', () => {
  const cell = `→ ${'b'.repeat(HOSTILE_LENGTH)}\u2028x`;
  const ms = elapsedMs(() => checkMachines(valid.replace('→ desplegando · §8.6 "arranca"', cell)));
  assert.ok(ms < 1000, `${ms.toFixed(0)} ms`);
});

test('L1 — U+2028 and U+2029 read as a space, in a cell and in a declaration', () => {
  const variants = (separator) => [
    valid.replace('→ desplegando · §8.6 "arranca"', `→ desplegando${separator}· §8.6 "arranca"`),
    valid.replace('Se corta (sin tiempo límite)', `Se corta${separator}(sin tiempo límite)`),
  ];
  const withSpaces = variants(' ');
  for (const separator of ['\u2028', '\u2029']) {
    for (const [i, text] of variants(separator).entries()) {
      assert.deepEqual(checkMachines(text), checkMachines(withSpaces[i]), `variante ${i}`);
    }
  }
  assert.deepEqual(checkMachines(variants('\u2028')[0]).errors, []);
  // the line that declares no machines reads the same way: a separator neither ends a line nor starts one
  for (const separator of ['\u2028', '\u2029']) {
    assert.deepEqual(codes(`# Terreno\n\nSin m\u00e1quinas de estado:${separator}una sola pantalla\n`), []);
    assert.deepEqual(codes(`# Terreno\n\nx${separator}Sin m\u00e1quinas de estado: una sola pantalla\n`), ['sin-maquinas']);
  }
});

test('L1 — the reason runs from the first ( after the label to the ) that ends the declaration', () => {
  const withoutFalla = FIXED_EVENTS.filter((label) => label !== 'Falla');
  const declare = (piece) => tableWith(withoutFalla, `Eventos fijos que no aplican: ${piece}`);
  // nested and repeated parentheses stay inside the reason, and the space before it is optional
  assert.deepEqual(fixedEventIssues(declare('Falla (uno (dos) tres) (cuatro)')), []);
  assert.deepEqual(fixedEventIssues(declare('Falla(sin espacio)')), []);
  // text after the last ) leaves the whole piece as the label
  assert.deepEqual(fixedEventIssues(declare('Falla (motivo) y más')), [
    ['evento-fijo-faltante', 'Falla'],
    ['evento-fijo-desconocido', 'Falla (motivo) y más'],
  ]);
  // the label and the reason are read without the spaces around them
  assert.deepEqual(fixedEventIssues(declare('Falla (   )')), [['evento-fijo-sin-motivo', 'Falla']]);
  assert.deepEqual(fixedEventIssues(tableWith(FIXED_EVENTS, 'Eventos fijos que no aplican: Lluvia   (nada)')), [
    ['evento-fijo-desconocido', 'Lluvia'],
  ]);
  // a ) with no ( before it is part of the label
  assert.deepEqual(fixedEventIssues(declare('Falla)')), [
    ['evento-fijo-faltante', 'Falla'],
    ['evento-fijo-desconocido', 'Falla)'],
  ]);
  // a ( that opens the label is part of it
  assert.deepEqual(fixedEventIssues(declare('(Falla) (motivo)')), [
    ['evento-fijo-faltante', 'Falla'],
    ['evento-fijo-desconocido', '(Falla)'],
  ]);
});

// Corrida 1 (tribu, ronda 4): a reason that carries `;` was split into two broken labels.
test('a ; inside a reason does not split the declaration', () => {
  const text = tableWith(withoutFalla, 'Eventos fijos que no aplican: Falla (sin pagos; solo lecturas)');
  assert.deepEqual(checkMachines(text).errors, []);
});

test('a ; inside one reason still leaves the next label declared', () => {
  const columns = withoutFalla.filter((label) => label !== 'Se corta');
  const text = tableWith(columns, 'Eventos fijos que no aplican: Falla (sin pagos; solo lecturas); Se corta (sin tiempo límite)');
  assert.deepEqual(checkMachines(text).errors, []);
});

// ---- Índice de conceptos (--indice) ------------------------------------------------------------
// The index lists every concept of `## Definiciones` and every `M<n>`, and separates who writes a
// value from who only reads it: `cubierto` cites the writers (falla 16, reaparición de la 3.4).
const indexModule = await import('./check-estados.mjs');
const checkIndex = (...args) => indexModule.checkIndex(...args);

const specWithDefinitions = `# Spec

## Definiciones

| Concepto | Definición canónica |
| --- | --- |
| Sesión | El tiempo que la app sigue abierta. |
| *Invitación vigente* | Una invitación pendiente con menos de 7 días. |

${machine(`${header}
| preparando | → revision · §8.6 "pasa a revisión" | → cortado · §8.6 "se corta" | imposible: no corre ningún paso |
| revision | → desplegando · §8.6 "arranca" | imposible: en revisión no corre ningún paso | imposible: no corre ningún paso |
| desplegando | imposible: ya aprobado | → cortado · §8.6 "un paso en rojo corta" | → desplegado · §8.6 "queda desplegado" |`).replace('# Terreno\n\n', '')}`;

const terrain = (rows, head = '| Concepto | Definición canónica | Lo escriben | Lo leen |') => `# Terreno

## Índice de conceptos

${head}
| --- | --- | --- | --- |
${rows.join('\n')}

## Componentes externos
`;

const fullRows = [
  '| Sesión | §Definiciones "El tiempo que la app sigue abierta." | §C6 "se recuerda durante la Sesión" | §M2 "Reiniciar la app" |',
  '| Invitación vigente | §Definiciones "menos de 7 días" | §C1 "envía la invitación" | — |',
  '| Despliegue | §M1 "Estados: preparando" | §8.6 "pasa a revisión" | §8.6 "se ve En revisión" |',
];
const indexCodes = (source, terrainText) => checkIndex(source, terrainText).errors.map((e) => e.code);

test('índice — a complete index with four columns has no errors', () => {
  assert.deepEqual(checkIndex(specWithDefinitions, terrain(fullRows)).errors, []);
});

test('índice — the old single column "Lo leen o lo escriben" is indice-columnas', () => {
  const old = terrain(fullRows.map((r) => r.replace(/ \| [^|]+ \|$/, ' |')),
    '| Concepto | Definición canónica | Lo leen o lo escriben |');
  assert.deepEqual(indexCodes(specWithDefinitions, old), ['indice-columnas']);
});

test('índice — a terrain without the index table is indice-columnas', () => {
  assert.deepEqual(indexCodes(specWithDefinitions, '# Terreno\n\n## Componentes externos\n'), ['indice-columnas']);
});

test('índice — a concept of ## Definiciones without a row is indice-falta-concepto', () => {
  const result = checkIndex(specWithDefinitions, terrain(fullRows.filter((r) => !r.startsWith('| Sesión'))));
  assert.deepEqual(result.errors.map((e) => [e.code, e.detail]), [['indice-falta-concepto', 'Sesión']]);
});

test('índice — the concept name matches without case, accents or the * of emphasis', () => {
  const rows = fullRows.map((r) => r.replace('| Sesión |', '| *sesion* |'));
  assert.deepEqual(checkIndex(specWithDefinitions, terrain(rows)).errors, []);
});

test('índice — a machine whose state no row cites as §M<n> is indice-falta-maquina', () => {
  const result = checkIndex(specWithDefinitions, terrain(fullRows.filter((r) => !r.startsWith('| Despliegue'))));
  assert.deepEqual(result.errors.map((e) => [e.code, e.detail]), [['indice-falta-maquina', 'M1']]);
});

test('índice — §M1 counts only in the Definición canónica column, and §M10 is not §M1', () => {
  const inReaders = fullRows.map((r) => r.replace('§M1 "Estados: preparando"', '§8.6 "el despliegue"'));
  assert.deepEqual(indexCodes(specWithDefinitions, terrain(inReaders)), ['indice-falta-maquina']);
  const ten = fullRows.map((r) => r.replace('§M1 ', '§M10 '));
  assert.deepEqual(indexCodes(specWithDefinitions, terrain(ten)), ['indice-falta-maquina']);
});

test('índice — an empty Definición or Lo escriben is indice-celda-vacia, and only Lo leen takes —', () => {
  const noWriters = fullRows.map((r) => r.replace('§C6 "se recuerda durante la Sesión"', ' '));
  assert.deepEqual(checkIndex(specWithDefinitions, terrain(noWriters)).errors.map((e) => [e.code, e.detail]),
    [['indice-celda-vacia', 'Sesión · Lo escriben']]);
  const dashWriters = fullRows.map((r) => r.replace('§C6 "se recuerda durante la Sesión"', '—'));
  assert.deepEqual(indexCodes(specWithDefinitions, terrain(dashWriters)), ['indice-celda-vacia']);
  const emptyReaders = fullRows.map((r) => r.replace('| — |', '|  |'));
  assert.deepEqual(indexCodes(specWithDefinitions, terrain(emptyReaders)), ['indice-celda-vacia']);
});

test('índice — a classic terrain is its own source: its machines count, and there is no ## Definiciones', () => {
  const classic = terrain(fullRows.slice(2)) + '\n' + valid.replace('# Terreno\n\n', '');
  assert.deepEqual(checkIndex(classic, classic).errors, []);
  assert.deepEqual(indexCodes(classic, terrain([])), ['indice-falta-maquina']);
});

test('índice — the CLI takes --indice, prints the index errors and exits 1', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'indice-'));
  try {
    const spec = path.join(dir, 'spec.md');
    const ter = path.join(dir, 'terreno.md');
    fs.writeFileSync(spec, specWithDefinitions);
    fs.writeFileSync(ter, terrain(fullRows.filter((r) => !r.startsWith('| Sesión'))));
    const bad = spawnSync(process.execPath, [SCRIPT, spec, '--indice', ter], { encoding: 'utf8' });
    assert.equal(bad.status, 1, bad.stdout + bad.stderr);
    assert.match(bad.stdout, /^ERROR indice-falta-concepto índice: Sesión$/m);
    assert.match(bad.stdout, /· índice: 2 conceptos · 1 errores$/m);
    fs.writeFileSync(ter, terrain(fullRows));
    const good = spawnSync(process.execPath, [SCRIPT, spec, '--indice', ter], { encoding: 'utf8' });
    assert.equal(good.status, 0, good.stdout + good.stderr);
    const plain = spawnSync(process.execPath, [SCRIPT, spec], { encoding: 'utf8' });
    assert.equal(plain.status, 0, plain.stdout + plain.stderr);
    assert.doesNotMatch(plain.stdout, /índice/);
    const missing = spawnSync(process.execPath, [SCRIPT, spec, '--indice'], { encoding: 'utf8' });
    assert.equal(missing.status, 2, missing.stdout + missing.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Nombres de estado con espacio y celdas `⚠ sin decidir:` (fallas 2a y 2b) ------------------
// A state is one token: `en curso` splits in the destination and cascades into `estado-desconocido`.
// And what is not decided is written `⚠ sin decidir: <qué falta>`, never an empty cell and never an
// error: it is an open cell that opens its row.

const ALL_FIXED_DECLARED = 'Eventos fijos que no aplican: Termina bien (inventado); Falla (inventado); '
  + 'Se corta (inventado); Reintentos agotados (inventado); Máquina perdida (inventado); '
  + 'Pausa o cuota (inventado); Volver atrás (inventado); Vuelta atrás falla (inventado); '
  + 'Llega dos veces (inventado); Fuera de orden (inventado)';

// The `Estados:` line under test inside a machine that is otherwise valid: `first` reaches `last`
// through the only column.
const statesMachine = (estados, first, last) => [
  '# Terreno',
  '',
  '### M1 — Tarea de ejemplo',
  estados,
  `Inicial: ${first}`,
  ALL_FIXED_DECLARED,
  '',
  `| Estado ${BS} Evento | Aceptar |`,
  '| --- | --- |',
  `| ${first} | → ${last} · §1 "avanza" |`,
  '',
].join(LF);

const spaceErrors = (text) => checkMachines(text).errors.filter((e) => e.code === 'estado-con-espacio');
const inline = (name) => `Estados: «${name}» → usa un solo token, p. ej. ${name.replace(/\s+/g, '-')}`;

// Estados row 1: a one-token state stays clean.
test('Estados 1 — "pendiente, aceptada*" has no estado-con-espacio and no errors', () => {
  assert.deepEqual(checkMachines(statesMachine('Estados: pendiente, aceptada*', 'pendiente', 'aceptada')).errors, []);
});

// Estados row 2: a name with a space is one error with the one-token suggestion.
test('Estados 2 — "en curso, hecho*" gives one estado-con-espacio with its suggestion', () => {
  const errors = spaceErrors(statesMachine('Estados: en curso, hecho*', 'en curso', 'hecho'));
  assert.equal(errors.length, 1);
  assert.equal(errors[0].machine, 'M1');
  assert.equal(errors[0].detail, inline('en curso'));
});

// Estados row 3: the fixed form is accepted.
test('Estados 3 — "en-curso, hecho*" has no estado-con-espacio', () => {
  assert.deepEqual(spaceErrors(statesMachine('Estados: en-curso, hecho*', 'en-curso', 'hecho')), []);
});

// Estados row 4: the trim around a name and before the final `*` does not count as a space.
test('Estados 4 — "pendiente , aceptada *" has no estado-con-espacio', () => {
  assert.deepEqual(spaceErrors(statesMachine('Estados: pendiente , aceptada *', 'pendiente', 'aceptada')), []);
});

// Estados row 5: a tab is white space too.
test('Estados 5 — a tab inside a name is estado-con-espacio', () => {
  const errors = spaceErrors(statesMachine('Estados: en\tcurso, hecho*', 'en\tcurso', 'hecho'));
  assert.equal(errors.length, 1);
  assert.equal(errors[0].detail, inline('en\tcurso'));
});

// Estados row 6: every run of white space turns into a single `-` in the suggestion.
test('Estados 6 — "a  b*, c" suggests a-b', () => {
  const errors = spaceErrors(statesMachine('Estados: a  b*, c', 'a  b', 'c'));
  assert.equal(errors.length, 1);
  assert.equal(errors[0].detail, 'Estados: «a  b» → usa un solo token, p. ej. a-b');
});

// Estados row 7: the empty pieces of a doubled comma are not names.
test('Estados 7 — ",,pendiente, aceptada*" has no estado-con-espacio', () => {
  assert.deepEqual(spaceErrors(statesMachine('Estados: ,,pendiente, aceptada*', 'pendiente', 'aceptada')), []);
});

// Estados row 8: an empty line declares nothing and keeps the errors of today.
test('Estados 8 — an empty "Estados:" has no estado-con-espacio and is still inicial-desconocido', () => {
  const text = statesMachine('Estados:', 'pendiente', 'aceptada');
  assert.deepEqual(spaceErrors(text), []);
  assert.ok(codes(text).includes('inicial-desconocido'));
});

// Estados row 9: a repeated name gives a single error.
test('Estados 9 — a repeated name with a space gives one estado-con-espacio', () => {
  const errors = spaceErrors(statesMachine('Estados: en curso, en curso, hecho*', 'en curso', 'hecho'));
  assert.equal(errors.length, 1);
});

// Estados row 10: U+00A0 is white space.
test('Estados 10 — a non-breaking space inside a name is estado-con-espacio', () => {
  const errors = spaceErrors(statesMachine('Estados: en\u00a0curso, hecho*', 'en\u00a0curso', 'hecho'));
  assert.equal(errors.length, 1);
  assert.equal(errors[0].detail, inline('en\u00a0curso'));
});

// Estados row 11: the `*` of a final state is stripped before looking at its name.
test('Estados 11 — a final state with a space gives estado-con-espacio', () => {
  const errors = spaceErrors(statesMachine('Estados: pendiente, en curso*', 'pendiente', 'en curso'));
  assert.equal(errors.length, 1);
  assert.equal(errors[0].detail, inline('en curso'));
});

// Estados row 12: one error per name, in the order of the line, also on a huge entry.
test('Estados 12 — 10.000 names with a space give 10.000 errors, in order', () => {
  const names = Array.from({ length: 10_000 }, (_, i) => `e ${i + 1}`);
  const estados = `Estados: ${names.slice(0, -1).join(', ')}, ${names[names.length - 1]}*`;
  const errors = spaceErrors(statesMachine(estados, 'e 1', 'e 10000'));
  assert.equal(errors.length, 10_000);
  assert.equal(errors[0].detail, 'Estados: «e 1» → usa un solo token, p. ej. e-1');
  assert.equal(errors[9_999].detail, 'Estados: «e 10000» → usa un solo token, p. ej. e-10000');
});

// Two paths to the final state, so `hecho` is reachable; the cell under test is en-espera x Falla.
const SEVEN_DECLARED = 'Eventos fijos que no aplican: Se corta (inventado); Reintentos agotados (inventado); '
  + 'Máquina perdida (inventado); Pausa o cuota (inventado); Volver atrás (inventado); '
  + 'Vuelta atrás falla (inventado); Fuera de orden (inventado)';

const twoPathMachine = (fallaCell) => [
  '# Terreno',
  '',
  '### M1 — Pedido de ejemplo',
  'Estados: pendiente, en-espera, hecho*',
  'Inicial: pendiente',
  SEVEN_DECLARED,
  '',
  `| Estado ${BS} Evento | Aceptar | Esperar | Termina bien | Falla | Llega dos veces |`,
  '| --- | --- | --- | --- | --- | --- |',
  '| pendiente | → hecho · §1 "acepta" | → en-espera · §1 "espera" | imposible: aun no corre | imposible: aun no corre | imposible: aun no corre |',
  `| en-espera | imposible: no se acepta dos veces | = en-espera · §1 "sigue esperando" | imposible: no ha corrido | ${fallaCell} | = en-espera · §1 "se ignora" |`,
  '',
].join(LF);

// Cell row 1: a declared hole with its reason opens the row and is not an error.
test('cell 1 — "⚠ sin decidir: falta saber si reintenta" is open and gives no errors', () => {
  const result = checkMachines(twoPathMachine('⚠ sin decidir: falta saber si reintenta'));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.open, ['M1 en-espera × Falla → ⚠ sin decidir: falta saber si reintenta']);
});

// Cell row 2: without a reason the cell does not open the row, which is then a trap.
test('cell 2 — "⚠ sin decidir:" with no reason is sin-decidir-sin-motivo and the row is a trap', () => {
  const result = checkMachines(twoPathMachine('⚠ sin decidir:'));
  const missing = result.errors.find((e) => e.code === 'sin-decidir-sin-motivo');
  assert.ok(missing, `expected sin-decidir-sin-motivo, got ${JSON.stringify(result.errors.map((e) => e.code))}`);
  assert.equal(missing.machine, 'M1');
  assert.equal(missing.detail, 'en-espera × Falla');
  assert.ok(result.errors.some((e) => e.code === 'estado-trampa' && e.detail === 'en-espera'));
});

// Cell row 3: spaces only are not a reason.
test('cell 3 — "⚠ sin decidir:    " is sin-decidir-sin-motivo', () => {
  assert.deepEqual(codes(twoPathMachine('⚠ sin decidir:    ')), ['sin-decidir-sin-motivo', 'estado-trampa']);
});

// Cell row 4: the space after `⚠` is optional.
test('cell 4 — "⚠sin decidir: x" is open', () => {
  const result = checkMachines(twoPathMachine('⚠sin decidir: x'));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.open, ['M1 en-espera × Falla → ⚠sin decidir: x']);
});

// Cell row 5: the match ignores case.
test('cell 5 — "⚠ Sin Decidir: x" is open', () => {
  const result = checkMachines(twoPathMachine('⚠ Sin Decidir: x'));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.open, ['M1 en-espera × Falla → ⚠ Sin Decidir: x']);
});

// Cell row 6: `⚠ P<n>` keeps being an open cell.
test('cell 6 — "⚠ P3" is open as today', () => {
  const result = checkMachines(twoPathMachine('⚠ P3'));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.open, ['M1 en-espera × Falla → ⚠ P3']);
});

// Cell rows 7 to 9: without `:` or without `⚠` it is not the undecided form.
test('cell 7 — "⚠ sin decidir x" without ":" is celda-invalida', () => {
  assert.ok(codes(twoPathMachine('⚠ sin decidir x')).includes('celda-invalida'));
});

test('cell 8 — "sin decidir: x" without "⚠" is celda-invalida', () => {
  assert.ok(codes(twoPathMachine('sin decidir: x')).includes('celda-invalida'));
});

test('cell 9 — "⚠ P" is celda-invalida as today', () => {
  assert.ok(codes(twoPathMachine('⚠ P')).includes('celda-invalida'));
});

// Cell row 10: a cell that starts with a destination keeps being a destination.
test('cell 10 — a destination that mentions "⚠ sin decidir" is not open', () => {
  const result = checkMachines(twoPathMachine('→ hecho · ⚠ sin decidir: x · §C1 "y"'));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.open, []);
});
