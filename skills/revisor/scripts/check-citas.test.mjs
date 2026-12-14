import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizeQuoted, extractCitations, checkCitations, splitNestedQuote } from './check-citas.mjs';
import { parseBlocks } from './aplicar-bloques.mjs';

const cliPath = fileURLToPath(new URL('./check-citas.mjs', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });
const codes = (result) => result.errors.map((e) => e.code);
const findings = (result) => result.errors.map((e) => [e.code, e.detail]);
const doc = (text, name = 'recorrido.md') => [{ name, text }];
// CRLF is built from its codes so no shell eats the escapes of a fixture.
const CR = String.fromCharCode(13);
const CRLF = String.fromCharCode(13, 10);

test('normalizeQuoted turns curly quotes into straight ones and drops emphasis', () => {
  assert.equal(normalizeQuoted('“comillas” y «otras»'), '"comillas" y "otras"');
  assert.equal(normalizeQuoted('  **si**   la `verificación`  '), 'si la verificación');
  assert.equal(normalizeQuoted('la estación se da\npor perdida'), 'la estación se da por perdida');
  // NFD text is composed, so the same word compares equal whichever way it was typed
  assert.equal(normalizeQuoted('cafe\u0301'), 'café');
  // typographic apostrophes close to the plain one
  assert.equal(normalizeQuoted('O’Brien'), "O'Brien");
});

test('1 — a quote that is in the spec gives no error', () => {
  const result = checkCitations('si la verificación falla se muestra un error', doc('§3.2 "si la verificación falla"'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

test('2 — a quote that is not in the spec gives cita-inexistente', () => {
  const result = checkCitations('si la verificación falla se muestra un error', doc('§3.2 "si el pago falla"'));
  assert.deepEqual(codes(result), ['cita-inexistente']);
  assert.equal(result.errors[0].detail, 'si el pago falla');
  assert.equal(result.errors[0].doc, 'recorrido.md');
  assert.equal(result.errors[0].line, 1);
});

test('3 — curly quotes in the citation and straight quotes in the spec are ok', () => {
  const result = checkCitations('con "comillas rectas"', doc('§1 “comillas rectas”'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
  assert.deepEqual(codes(checkCitations('con "comillas rectas"', doc('§1 “comillas curvas”'))), ['cita-inexistente']);
});

test('4 — emphasis in the spec is ignored when comparing', () => {
  const result = checkCitations('**si** la verificación', doc('§1 "si la verificación"'));
  assert.deepEqual(result.errors, []);
});

test('5 — a quote that crosses a line break of the spec is ok', () => {
  const result = checkCitations('la estación se da\npor perdida', doc('§2 "se da por perdida"'));
  assert.deepEqual(result.errors, []);
  const bad = checkCitations('la estación se da\npor perdida', doc('§2 "se da por ganada"'));
  assert.deepEqual(codes(bad), ['cita-inexistente']);
  assert.equal(bad.errors[0].detail, 'se da por ganada');
  assert.equal(bad.errors[0].line, 1);
});

test('6 — an ellipsis quote needs its pieces in order', () => {
  const spec = 'a b c d';
  assert.deepEqual(checkCitations(spec, doc('§1 "a … d"')).errors, []);
  const reversed = checkCitations(spec, doc('§1 "d … a"'));
  assert.deepEqual(codes(reversed), ['cita-inexistente']);
  assert.equal(reversed.errors[0].detail, 'd … a');
  // `...` works like `…` and the order is checked the same way
  assert.deepEqual(checkCitations(spec, doc('§1 "a ... d"')).errors, []);
  assert.deepEqual(codes(checkCitations(spec, doc('§1 "d ... a"'))), ['cita-inexistente']);
});

test('7 — an empty quote gives cita-vacia', () => {
  const result = checkCitations('cualquier cosa', doc('§1 ""'));
  assert.deepEqual(codes(result), ['cita-vacia']);
  assert.equal(result.checked, 1);
  assert.deepEqual(codes(checkCitations('cualquier cosa', doc('§1 "   "'))), ['cita-vacia']);
});

test('8 — a citation by line number gives cita-por-linea', () => {
  const result = checkCitations('cualquier cosa', doc('§14.8 L2754 *Dar por perdida*'));
  assert.deepEqual(codes(result), ['cita-por-linea']);
  assert.equal(result.errors[0].line, 1);
  assert.equal(result.errors[0].detail, '§14.8 · línea 2754 (cita por número de línea)');
  // the anchor itself may be the line number
  const asAnchor = checkCitations('cualquier cosa', doc('§L2754 "cualquier cosa"'));
  assert.deepEqual(codes(asAnchor), ['cita-por-linea']);
  assert.equal(asAnchor.errors[0].detail, '§L2754 · línea 2754 (cita por número de línea)');
  // or carry it as a word inside the anchor
  const inAnchor = checkCitations('cualquier cosa', doc('§3.2-L2755 "cualquier cosa"'));
  assert.deepEqual(codes(inAnchor), ['cita-por-linea']);
  assert.equal(inAnchor.errors[0].detail, '§3.2-L2755 · línea 2755 (cita por número de línea)');
});

test('8b — a quote left open runs to the end of its line', () => {
  const result = checkCitations('cualquier cosa', doc('§1 "sin cerrar'));
  assert.deepEqual(codes(result), ['cita-inexistente']);
  assert.equal(result.errors[0].detail, 'sin cerrar');
  assert.equal(extractCitations('§1 "sin cerrar')[0].quote, 'sin cerrar');
});

test('9 — a bare § with no quote is not counted', () => {
  const result = checkCitations('ver §8.6 y ya', doc('ver §8.6'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 0);
});

test('10 — two citations on one line are both checked', () => {
  const result = checkCitations('x aquí e y allá', doc('§1 "x" y §2 "y"'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 2);
  const citations = extractCitations('§1 "x" y §2 "y"');
  assert.deepEqual(citations.map((c) => c.anchor), ['1', '2']);
});

test('11 — a pipe inside the quoted text keeps the citation whole', () => {
  const result = checkCitations('usa a|b', doc('| → b · §1 "usa a|b" |'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

test('12 — files with CRLF give the same result as LF', () => {
  const spec = 'si la verificación falla\r\nse muestra un error\r\n';
  const result = checkCitations(spec, doc('§3.2 "si la verificación falla"\r\n'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

test('13 — angular quotes are read as a citation', () => {
  const result = checkCitations('el texto va aquí', doc('§1 «texto»'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
  const bad = checkCitations('el texto va aquí', doc('§1 «otra cosa»'));
  assert.deepEqual(codes(bad), ['cita-inexistente']);
  assert.equal(bad.errors[0].detail, 'otra cosa');
});

test('14 — every citation by line number on one line is an error', () => {
  const result = checkCitations('cualquier cosa', doc('§5.2 L640, §8.6 L1310'));
  assert.deepEqual(codes(result), ['cita-por-linea', 'cita-por-linea']);
  assert.equal(result.checked, 2);
});

test('15 — the CLI without arguments exits 2', () => {
  const result = run();
  assert.equal(result.status, 2);
  assert.match(result.stderr, /uso: node check-citas\.mjs/);
});

test('16 — the CLI with a spec that does not exist exits 2', () => {
  const missing = path.join(os.tmpdir(), `no-existe-${process.pid}-${Date.now()}.md`);
  const result = run(missing, cliPath);
  assert.equal(result.status, 2);
  assert.match(result.stderr, new RegExp(`no se pudo leer ${missing.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
});

test('17 — a file cited against itself, whose quote lives only inside the citation, is an error', () => {
  const selfText = 'x §1 "y"';
  const result = checkCitations(selfText, doc(selfText, 'spec.md'));
  assert.deepEqual(codes(result), ['cita-inexistente']);
  assert.equal(result.errors[0].doc, 'spec.md');
  assert.equal(result.errors[0].detail, 'y');
});

test('17b — citations are numbered from the line they sit on', () => {
  const citations = extractCitations('primera\n§9 "dos"\n\n§8.1 "cuatro"\n');
  assert.deepEqual(citations.map((c) => [c.anchor, c.line]), [['9', 2], ['8.1', 4]]);
});

test('18 — a file cited against itself is ok when the text also lives outside the citation', () => {
  const selfText = 'C2 dice: entra al grupo\n§C2 "entra al grupo"';
  const result = checkCitations(selfText, doc(selfText, 'spec.md'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

test('19 — the template form §<id> "<texto>" is not extracted', () => {
  const result = checkCitations('cualquier cosa', doc('§<id> "<texto textual>"'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 0);
});

test('20 — a 5000-line spec with 1000 citations finishes under a second', () => {
  const specLines = [];
  for (let i = 0; i < 5000; i++) specLines.push(`línea ${i} con texto repetido`);
  const docLines = [];
  for (let i = 0; i < 1000; i++) docLines.push(`§${i} "línea ${i} con texto repetido"`);
  const started = Date.now();
  const result = checkCitations(specLines.join('\n'), doc(docLines.join('\n')));
  const elapsed = Date.now() - started;
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1000);
  assert.ok(elapsed < 1000, `tardó ${elapsed} ms`);
});

test('21 — an L number inside the quoted text is content, not a citation by line', () => {
  // only right after the anchor counts as a line number; inside the text it is text
  const result = checkCitations('usa L5 cosas', doc('§3.2 "usa L5 cosas"'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
  // and a document line that is not a § citation is never read as one
  assert.deepEqual(checkCitations('nada', doc('ver L5 en el spec')).errors, []);
});

test('22 — the anchor is a line number only when it is nothing but L<dígitos>', () => {
  const single = checkCitations('cualquier cosa', doc('§L5 "cualquier cosa"'));
  assert.deepEqual(codes(single), ['cita-por-linea']);
  assert.equal(single.errors[0].detail, '§L5 · línea 5 (cita por número de línea)');
  // a suffix after the digits and letters before them are part of a normal anchor
  assert.deepEqual(checkCitations('cualquier cosa', doc('§L5x "cualquier cosa"')).errors, []);
  assert.deepEqual(checkCitations('cualquier cosa', doc('§xL57 "cualquier cosa"')).errors, []);
});

test('23 — the anchor may be separated from its quote by any amount of space', () => {
  const spec = 'si la verificación falla';
  assert.deepEqual(checkCitations(spec, doc('§3.2"si la verificación falla"')).errors, []);
  assert.deepEqual(checkCitations(spec, doc('§3.2    "si la verificación falla"')).errors, []);
  assert.deepEqual(checkCitations(spec, doc('§\t3.2\t"si la verificación falla"')).errors, []);
  assert.equal(checkCitations(spec, doc('§3.2   "si la verificación falla"')).checked, 1);
});

test('24 — a self-citation of several words, or inside a table, is cut out of the spec', () => {
  for (const selfText of [
    '§1 "dos palabras"',
    '§1 “dos palabras”',
    '§1 «dos palabras»',
    '| §1 "usa a|b" |',
    '> §1 "una cita larga"',
  ]) {
    assert.deepEqual(codes(checkCitations(selfText, doc(selfText, 'spec.md'))), ['cita-inexistente'], selfText);
  }
  // two citations on one line are both cut out
  const two = '§1 "una frase" y §2 "otra frase"';
  assert.deepEqual(codes(checkCitations(two, doc(two, 'spec.md'))), ['cita-inexistente', 'cita-inexistente']);
});

test('25 — the text that lives outside the citation is still found', () => {
  const lines = 'antes de la cita\n§1 "cita"\ndespues de la cita';
  assert.deepEqual(checkCitations(lines, doc(lines, 'spec.md')).errors, []);
  // the cut leaves a space behind, so the words on both sides do not run together
  const joined = 'antes §1 "cita"despues';
  assert.deepEqual(checkCitations(joined, doc('§9 "antes despues"')).errors, []);
  assert.deepEqual(codes(checkCitations(joined, doc('§9 "antesdespues"'))), ['cita-inexistente']);
});

test('26 — an unterminated quote in the spec is not cut out', () => {
  const result = checkCitations('§1 "sin cerrar', doc('§1 "sin cerrar"', 'spec.md'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

test('27 — every piece of an ellipsis chain is normalized on its own', () => {
  const spec = 'si se ve el error';
  assert.deepEqual(checkCitations(spec, doc('§1 "si … **se ve** el error"')).errors, []);
  assert.deepEqual(codes(checkCitations(spec, doc('§1 "si … se ve el fallo"'))), ['cita-inexistente']);
  // the search of a piece starts after the previous piece, never before it
  assert.deepEqual(codes(checkCitations('ab', doc('§1 "b … a"'))), ['cita-inexistente']);
  assert.deepEqual(checkCitations('a b', doc('§1 "a … b"')).errors, []);
});

test('28 — a finding carries the quote without its surrounding spaces', () => {
  const missing = checkCitations('nada', doc('§1 "  no está  "'));
  assert.deepEqual(codes(missing), ['cita-inexistente']);
  assert.equal(missing.errors[0].detail, 'no está');
  const empty = checkCitations('nada', doc('§1 "   "'));
  assert.deepEqual(codes(empty), ['cita-vacia']);
  assert.equal(empty.errors[0].detail, '');
});

test('29 — a document without a name, or a missing document, does not break the check', () => {
  const unnamed = checkCitations('nada', [{ text: '§1 "falta"' }]);
  assert.equal(unnamed.errors.length, 1);
  assert.equal(unnamed.errors[0].doc, '—');
  const absent = checkCitations('nada', [null]);
  assert.deepEqual(absent.errors, []);
  assert.equal(absent.checked, 0);
});

test('30 — the exported helpers accept a missing text', () => {
  assert.equal(normalizeQuoted(null), '');
  assert.equal(normalizeQuoted(undefined), '');
  assert.deepEqual(extractCitations(undefined), []);
  assert.deepEqual(codes(checkCitations(undefined, doc('§1 "x"'))), ['cita-inexistente']);
});

test('31 — a citation keeps the four fields of its contract', () => {
  const [citation] = extractCitations('§3.2 "x"');
  assert.deepEqual(Object.keys(citation).sort(), ['anchor', 'byLine', 'line', 'quote']);
  assert.deepEqual(citation, { line: 1, anchor: '3.2', quote: 'x', byLine: false });
  assert.deepEqual(extractCitations('§3.2 L2754 "x"')[0], { line: 1, anchor: '3.2', quote: null, byLine: true });
});

test('32 — the CLI prints one ERROR line per finding and the summary', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'citas-'));
  try {
    const spec = path.join(dir, 'spec.md');
    const good = path.join(dir, 'good.md');
    const bad = path.join(dir, 'bad.md');
    fs.writeFileSync(spec, 'si la verificación falla se muestra un error\n');
    fs.writeFileSync(good, '§3.2 "si la verificación falla"\n');
    fs.writeFileSync(bad, '§3.2 "si el pago falla"\n');

    const ok = run(spec, good);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /^1 citas · 0 errores$/m);

    const failed = run(spec, bad);
    assert.equal(failed.status, 1, failed.stderr);
    assert.match(failed.stdout, /^ERROR cita-inexistente .*bad\.md:1: si el pago falla$/m);
    assert.match(failed.stdout, /^1 citas · 1 errores$/m);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The § inside the quoted text belongs to the quote, never to a new citation: the walk
// resumes after the citation and the closing quote cannot open the next one.
test('A1 — a § inside the quoted text does not open a citation of its own', () => {
  const result = checkCitations('como define §3.2 el pago', doc('§4 "como define §3.2"'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

test('A2 — the citation that follows a quoted § is still read', () => {
  const result = checkCitations('ver §3.2 y otra cosa', doc('§4 "ver §3.2" y §5 "otra cosa"'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 2);
});

// Each opening quote closes with its partner, so a straight quote written inside another
// style of quote is content.
test('B1 — a straight quote inside an angular citation does not cut it short', () => {
  const result = checkCitations('con "comillas rectas" aquí', doc('§1 «con "comillas rectas" allá»'));
  assert.deepEqual(codes(result), ['cita-inexistente']);
  assert.equal(result.errors[0].detail, 'con "comillas rectas" allá');
});

test('B2 — a curly quote closed by a straight one is still one citation', () => {
  const result = checkCitations('texto mezclado', doc('§1 “texto mezclado"'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

test('B3 — a mixed quote followed by another citation on the line gives two citations', () => {
  const line = '§1 “x" y §2 “y”';
  const result = checkCitations('x aquí e y allá', doc(line));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 2);
  assert.deepEqual(extractCitations(line).map((c) => c.quote), ['x', 'y']);
});

// Rules of the plan that only the code holds, with no red of their own.
test('C1 — `§` and the anchor may be separated by spaces', () => {
  const result = checkCitations('nada', doc('§ 3.2 "no está"'));
  assert.deepEqual(codes(result), ['cita-inexistente']);
  assert.equal(result.checked, 1);
  assert.equal(extractCitations('§ 3.2 "x"')[0].anchor, '3.2');
});

test('C2 — a bare § of the spec keeps the text that lives outside the citation', () => {
  // An unterminated citation is not cut out: cutting at it would eat the text after it.
  const result = checkCitations('ver §8.6 y ya', doc('§1 "ver §8.6 y ya"'));
  assert.deepEqual(result.errors, []);
});

test('C3 — CR of the spec is dropped before the quote is searched', () => {
  const result = checkCitations(`la estación se da${CRLF}por perdida`, doc(`§2 "se da por perdida"${CRLF}`));
  assert.deepEqual(result.errors, []);
});

test('C4 — CR of the document is dropped before the citations are read', () => {
  const result = checkCitations('x', doc(`ver §L2754${CRLF}`));
  assert.deepEqual(codes(result), ['cita-por-linea']);
  assert.equal(extractCitations(`ver §8.6${CRLF}`)[0].anchor, '8.6');
});

test('C5 — the CLI reads a spec and a document written in CRLF', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'citas-crlf-'));
  try {
    const spec = path.join(dir, 'spec.md');
    const document = path.join(dir, 'doc.md');
    fs.writeFileSync(spec, `la estación se da${CRLF}por perdida${CRLF}`);
    fs.writeFileSync(document, `§2 "se da por perdida"${CRLF}`);
    const result = run(spec, document);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, '1 citas · 0 errores\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('C6 — the CLI exits 2 with a spec and no document, and never reads a missing path', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'citas-uso-'));
  try {
    const spec = path.join(dir, 'spec.md');
    fs.writeFileSync(spec, 'texto\n');
    const noDoc = run(spec);
    assert.equal(noDoc.status, 2);
    assert.equal(noDoc.stdout, '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // Without arguments it is a usage error, not an unreadable file.
  const noArgs = run();
  assert.equal(noArgs.status, 2);
  assert.doesNotMatch(noArgs.stderr, /no se pudo leer/);
});

// A `“` citation only closes at a `”` when no other citation opens before it, and a
// citation that opens may have spaces between its § and its anchor: every shape the plan
// allows has to be recognised.
test('D1 — an anchor separated from its § by a space is a citation of its own', () => {
  const line = '§1 “x" y § 3.2 “y”';
  const result = checkCitations('x aquí e y allá', doc(line));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 2);
  assert.deepEqual(extractCitations(line).map((c) => c.quote), ['x', 'y']);
});

// The same, with the anchor running straight into its quote: `§3.2“y”` opens a citation
// and the `“` before it is not the close of the one being read.
test('D2 — an anchor that runs straight into its quote is a citation of its own', () => {
  const line = '§1 “x" y §3.2“y”';
  const result = checkCitations('x aquí e y allá', doc(line));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 2);
  assert.deepEqual(extractCitations(line).map((c) => c.quote), ['x', 'y']);
});

// A § inside the quote that opens no citation of its own is content, and the straight
// quotes that name the button come in a pair, so the citation still closes at its own `»`.
test('D3 — a § of the quoted text that opens no citation keeps the angular close', () => {
  const result = checkCitations('nada relevante', doc('§1 «el botón "Guardar" y §2 luego»'));
  assert.deepEqual(codes(result), ['cita-inexistente']);
  assert.equal(result.errors[0].detail, 'el botón "Guardar" y §2 luego');
  assert.equal(result.checked, 1);
});

// The parity of the straight quotes decides: a pair inside `«»` is a button named
// "Guardar" and the citation closes at its `»`; a single one is the close of a mixed
// citation, as the original script read it.
test('D4 — an even count of straight quotes keeps the angular close, an odd one is the close', () => {
  const [citation] = extractCitations('§1 «con "comillas rectas" allá»');
  assert.deepEqual(citation, { line: 1, anchor: '1', quote: 'con "comillas rectas" allá', byLine: false });
  // one straight quote is an odd count: it closes the citation, so the text stops there
  assert.equal(extractCitations('§«a "b»')[0].quote, 'a ');
});

test('D5 — without a quote the walk resumes right after the §, so the next one is read', () => {
  // The anchor is the whole run with no space and no quote, § included; the walk still
  // resumes one character after the § it read, never at the end of that anchor.
  assert.deepEqual(extractCitations('§C1§C2').map((c) => c.anchor), ['C1§C2', 'C2']);
});

// The close of a citation is read off the text the way the original script read it: a `"`
// that opens closes at the first closing quote of any style, and a `“`/`«` only closes at a
// `”`/`»` when the straight quotes written inside it are balanced and no other citation
// opens before it. These pin every shape of that rule, errors included: each one moves when
// the rule moves.
test('E1 — a “ citation closed by a " closes there, and the “Guardado” after it is read', () => {
  const result = checkCitations('el usuario pulsa y aparece Guardado', doc('§3.2 “el usuario pulsa" → aparece “Guardado”'));
  assert.equal(result.checked, 1);
  assert.deepEqual(result.errors, []);
});

test('E2 — a mixed citation inside a table row closes at its straight quote', () => {
  const result = checkCitations('pulsa Guardar', doc('| §1 “pulsa Guardar" | resultado “ok” |'));
  assert.equal(result.checked, 1);
  assert.deepEqual(result.errors, []);
});

test('E3 — an angular citation closed by a straight quote closes there', () => {
  const result = checkCitations('texto', doc('§1 «texto" y luego «otro»'));
  assert.equal(result.checked, 1);
  assert.deepEqual(result.errors, []);
});

test('E4 — a mixed citation does not swallow the citation by line number behind it', () => {
  const result = checkCitations('x', doc('§1 “x" y §2 L40 “y”'));
  assert.equal(result.checked, 2);
  assert.deepEqual(findings(result), [['cita-por-linea', '§2 · línea 40 (cita por número de línea)']]);
});

test('E5 — a mixed citation gives way to the citations that follow it', () => {
  const result = checkCitations('x', doc('§1 “x" ver §5.2 L640 y el botón “Guardar”'));
  assert.equal(result.checked, 2);
  assert.deepEqual(findings(result), [['cita-por-linea', '§5.2 · línea 640 (cita por número de línea)']]);
});

test('E6 — a straight quote that opens the next citation is not the close of a curly one', () => {
  const result = checkCitations('x aquí e y allá', doc('§1 "x” y §2 "y"'));
  assert.equal(result.checked, 2);
  assert.deepEqual(result.errors, []);
});

test('E7 — nor is the close of an angular one', () => {
  const result = checkCitations('x aquí e y allá', doc('§1 "x» y §2 "y"'));
  assert.equal(result.checked, 2);
  assert.deepEqual(result.errors, []);
});

test('E8 — a balanced pair of straight quotes inside a curly citation is content', () => {
  const line = '§1 “el botón "Guardar" y más”';
  const result = checkCitations('el botón "Guardar" y más', doc(line));
  assert.equal(result.checked, 1);
  assert.deepEqual(result.errors, []);
  assert.equal(extractCitations(line)[0].quote, 'el botón "Guardar" y más');
});

test('E9 — an unclosed quote resumes the walk at its own §, so the by-line one behind it is read', () => {
  const result = checkCitations('abc', doc('§1 “abc y §5.2 L640'));
  assert.equal(result.checked, 2);
  assert.deepEqual(findings(result), [
    ['cita-inexistente', 'abc y §5.2 L640'],
    ['cita-por-linea', '§5.2 · línea 640 (cita por número de línea)'],
  ]);
});

test('E10 — a straight citation closes at its own straight quote', () => {
  const result = checkCitations('a', doc('§1 "a" y "b c»'));
  assert.equal(result.checked, 1);
  assert.deepEqual(result.errors, []);
});

test('E11 — two mixed citations in one table row are both read', () => {
  const result = checkCitations(
    'pulsa Guardar y aparece Guardado. resultado ok',
    doc('| §1 “pulsa Guardar" | §2 “aparece Guardado" | resultado “ok” |'),
  );
  assert.equal(result.checked, 2);
  assert.deepEqual(result.errors, []);
});

test('E12 — a straight quote that opens a citation is not the close of a curly one, twice in a row', () => {
  const result = checkCitations('x aquí e y allá', doc('§1 “x" y §2 “y" y luego “z”'));
  assert.equal(result.checked, 2);
  assert.deepEqual(result.errors, []);
});

test('E13 — and the citation by line number after them is still read', () => {
  const result = checkCitations('x aquí e y allá', doc('§1 “x" y §2 “y" ver §5.2 L640 y “ok”'));
  assert.equal(result.checked, 3);
  assert.deepEqual(findings(result), [['cita-por-linea', '§5.2 · línea 640 (cita por número de línea)']]);
});

test('E14 — a mixed citation, then one opened by a straight quote, then a curly one', () => {
  const result = checkCitations('x aquí e y allá', doc('§1 “x" y §2 "y” y §3 “x”'));
  assert.equal(result.checked, 3);
  assert.deepEqual(result.errors, []);
});

test('E15 — two angular mixed citations and a plain one on the same line', () => {
  const result = checkCitations('a b', doc('§1 «a" y §2 «b" y «c»'));
  assert.equal(result.checked, 2);
  assert.deepEqual(result.errors, []);
});

test('E16 — a mixed citation gives way to a § separated from its anchor by a space', () => {
  const result = checkCitations('x aquí e y allá', doc('§1 “x" y § 3.2 “y" y “z”'));
  assert.equal(result.checked, 2);
  assert.deepEqual(result.errors, []);
});

test('E17 — the parity loop starts after the opening quote, so the quote just before it is not the close', () => {
  const result = checkCitations('x', doc('§1”“x”'));
  assert.equal(result.checked, 1);
  assert.deepEqual(result.errors, []);
});

test('E18 — an unclosed angular citation stops at the next citation that opens', () => {
  // The `§2 luego` inside the quote opens nothing: it has no quote of its own, so the
  // citation keeps reading until the `“ok”` it carries.
  assert.equal(
    extractCitations('§1 «el botón "Guardar" y §2 luego dice “ok” fin»')[0].quote,
    'el botón "Guardar" y §2 luego dice “ok',
  );
});

test('E19 — a closed angular citation stops at its own close', () => {
  assert.equal(extractCitations('§1 «el botón "Guardar" y §2 luego» y §3 “z”')[0].quote, 'el botón "Guardar" y §2 luego');
});

test('E20 — a citation whose quote runs into its anchor stops the scan of the curly one', () => {
  // Two straight quotes before the nested citation are a pair, so nothing but a citation
  // opening at `§2“` keeps them from closing the curly one at the `”` of `c`. The anchor
  // reaches its quote with no space in between.
  const line = '§1 “a "x" b §2“c” d”';
  const result = checkCitations('a y c aquí', doc(line));
  assert.equal(result.checked, 2);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(extractCitations(line).map((c) => c.quote), ['a ', 'c']);
  // The gap between the anchor and its quote may also be more than one space.
  assert.deepEqual(extractCitations('§1 “a "x" b §2  “c” d”').map((c) => c.quote), ['a ', 'c']);
});

test('E21 — a § of the quoted text that opens no citation does not stop the scan', () => {
  // Stopping at every § would drop the pair of straight quotes from the count and close
  // the citation at the first of them.
  const line = '§1 “a §x b "c" d”';
  const result = checkCitations('a §x b "c" d', doc(line));
  assert.equal(result.checked, 1);
  assert.deepEqual(result.errors, []);
  assert.equal(extractCitations(line)[0].quote, 'a §x b "c" d');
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
    assert.match(viaJunction.stderr, /^uso: node check-citas.mjs /);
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

// ---- L1: a line too long to read is an error ---------------------------------------------------
// Citations left open overlap, so the walk of one line grows with the square of its length:
// a line over the cap that has a § is not read, and it fails the run instead of passing as
// checked. A line without a § opens no citation, so it is read whatever its length.
const LINE_CAP = 10_000;
const elapsedMs = (fn) => {
  const start = performance.now();
  fn();
  return performance.now() - start;
};

test('L1 — a document line over the cap is linea-larga and its citations are not read', () => {
  const long = `§1 "inventada" ${'a'.repeat(LINE_CAP)}`;
  const result = checkCitations('nada', doc(`§2 "nada"\n${long}`));
  assert.equal(result.checked, 1);
  assert.deepEqual(result.errors, [
    { code: 'linea-larga', doc: 'recorrido.md', line: 2, detail: `${long.length} caracteres, el tope es ${LINE_CAP}` },
  ]);
});

test('L1 — a line exactly at the cap is still read', () => {
  const line = `§1 "inventada" ${'a'.repeat(LINE_CAP - 15)}`;
  assert.equal(line.length, LINE_CAP);
  assert.deepEqual(codes(checkCitations('nada', doc(line))), ['cita-inexistente']);
});

test('L1 — a spec line over the cap is linea-larga under the name of the spec', () => {
  const spec = `texto\n§${'b'.repeat(LINE_CAP)}`;
  const expected = (name) => [
    { code: 'linea-larga', doc: name, line: 2, detail: `${LINE_CAP + 1} caracteres, el tope es ${LINE_CAP}` },
  ];
  assert.deepEqual(checkCitations(spec, doc('§1 "texto"')).errors, expected('spec'));
  assert.deepEqual(checkCitations(spec, doc('§1 "texto"'), 'spec.md').errors, expected('spec.md'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'citas-l1-'));
  try {
    const specPath = path.join(dir, 'spec.md');
    const docPath = path.join(dir, 'recorrido.md');
    fs.writeFileSync(specPath, spec);
    fs.writeFileSync(docPath, '§1 "texto"\n');
    const cli = run(specPath, docPath);
    assert.equal(cli.status, 1, cli.stdout + cli.stderr);
    assert.equal(cli.stdout, `ERROR linea-larga ${specPath}:2: ${LINE_CAP + 1} caracteres, el tope es ${LINE_CAP}\n1 citas · 1 errores\n`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('L1 — a line over the cap without a § is read, in the spec and in a document', () => {
  const longText = 'texto '.repeat(3_000);
  assert.ok(longText.length > LINE_CAP);
  const result = checkCitations(longText, doc(`§1 "texto texto"\n${'a'.repeat(LINE_CAP * 2)}`));
  assert.equal(result.checked, 1);
  assert.deepEqual(result.errors, []);
});

test('L1 — a spec with a line over the cap still checks the citations of the other lines', () => {
  const spec = `texto\n§${'b'.repeat(LINE_CAP)}`;
  assert.deepEqual(codes(checkCitations(spec, doc('§1 "texto" §2 "falta"'))), ['linea-larga', 'cita-inexistente']);
});

test('L1 — a quote without an ellipsis is searched normalized, like each piece of a chain', () => {
  const result = checkCitations('pulsa el botón Guardar', doc('§1 "  el **botón**   Guardar "'));
  assert.equal(result.checked, 1);
  assert.deepEqual(result.errors, []);
});

test('L1 — a long line of open citations or of § over the cap is not walked, so it answers fast', () => {
  const inputs = [
    () => checkCitations('x', doc('§“'.repeat(15_000))),
    () => checkCitations('§'.repeat(60_000), doc('§1 "x"')),
  ];
  for (const [i, input] of inputs.entries()) {
    const ms = elapsedMs(input);
    assert.ok(ms < 1000, `entrada ${i}: ${ms.toFixed(0)} ms`);
  }
});

test('W1 — one word between the anchor and the quote still makes a citation that is checked', () => {
  assert.deepEqual(extractCitations('§C9 dice "el aviso"')[0], { line: 1, anchor: 'C9', quote: 'el aviso', byLine: false });
  const spec = 'el aviso dice que la sala terminó';
  assert.deepEqual(checkCitations(spec, doc('§C9 dice "el aviso"')).errors, []);
  assert.equal(checkCitations(spec, doc('§C9 dice "el aviso"')).checked, 1);
  assert.deepEqual(findings(checkCitations(spec, doc('§3 D2 “otro texto”'))), [['cita-inexistente', 'otro texto']]);
});

test('W1 — two words between the anchor and the quote are prose, not a citation', () => {
  assert.equal(extractCitations('§3 en la "x"')[0].quote, null);
  assert.equal(checkCitations('nada', doc('§3 en la "x"')).checked, 0);
});

test('W1 — a line number between the anchor and the quote is still cita-por-linea', () => {
  assert.deepEqual(codes(checkCitations('x', doc('§3.2 L2754 "x"'))), ['cita-por-linea']);
});

test('W1 — a word-separated citation inside the spec stays as spec text, only the strict form is cut', () => {
  // `a §x b "c" d` is text of the spec (E21): cutting it would hide a quote that is really there.
  assert.deepEqual(checkCitations('a §C9 dice "solo aquí" b', doc('§C9 "solo aquí"')).errors, []);
  assert.deepEqual(codes(checkCitations('a §C9 "solo aquí" b', doc('§C9 "solo aquí"'))), ['cita-inexistente']);
});

// ---- --antes: the spec as it was reviewed --------------------------------------------------------
// After applying, the terrain, the matrix and the annex still cite the spec that was reviewed, and
// the copy that holds it is the only way to check them. A step of `## Recorridos` that cites text a
// block replaced describes behaviour the spec no longer has (falla 8b, corrida 2).
const citasModule = await import('./check-citas.mjs');
const REVIEWED = 'al minimizar la sala aparece en la esquina. El encabezado puede quedar vacío.';
const APPLIED = 'al minimizar la sala aparece donde el usuario la dejó. El encabezado puede quedar vacío.';
const walkthroughDoc = (stepQuote, annexQuote) => [
  '# Recorrido — X', '', '## Recorridos', '', '### R1 — Minimizar', `1. Minimizo. Se ve: §C6 "${stepQuote}".`, '',
  '## Anexo de hallazgos', '', '### P1 — Posición', `- **Cita del spec:** §C6 "${annexQuote}"`, '',
].join('\n');
const withBefore = (docs) => citasModule.checkCitations(APPLIED, docs, 'spec.md', { before: REVIEWED });

test('antes — a quote only in the reviewed spec counts apart outside ## Recorridos', () => {
  const result = withBefore(doc(walkthroughDoc('aparece donde el usuario la dejó', 'aparece en la esquina')));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 2);
  assert.equal(result.fromReviewed, 1);
});

test('antes — a step of ## Recorridos that cites only the reviewed spec is cita-desactualizada', () => {
  const result = withBefore(doc(walkthroughDoc('aparece en la esquina', 'aparece en la esquina')));
  assert.deepEqual(result.errors.map((e) => [e.code, e.line, e.detail]),
    [['cita-desactualizada', 6, 'aparece en la esquina']]);
  // the step and the annex both cite the reviewed spec: the count takes both
  assert.equal(result.fromReviewed, 2);
});

test('antes — a quote in neither spec is still cita-inexistente', () => {
  const result = withBefore(doc(walkthroughDoc('aparece donde el usuario la dejó', 'aparece arriba')));
  assert.deepEqual(findings(result), [['cita-inexistente', 'aparece arriba']]);
});

test('antes — a quote in both specs is not counted apart, and a terrain has no ## Recorridos', () => {
  const both = withBefore(doc('§Definiciones "puede quedar vacío"'));
  assert.deepEqual(both.errors, []);
  assert.equal(both.fromReviewed, 0);
  const terrain = withBefore(doc('## Índice de conceptos\n\n| Sesión | §C6 "aparece en la esquina" |', 'terreno.md'));
  assert.deepEqual(terrain.errors, []);
  assert.equal(terrain.fromReviewed, 1);
});

test('antes — ## Recorridos ends at the next ## and a fenced ## is not a heading', () => {
  const text = ['## Recorridos', '```text', '## Anexo de hallazgos', '```', '1. Se ve: §C6 "aparece en la esquina".',
    '## Riesgos para el plan', '- **R1** — §C6 "aparece en la esquina".'].join('\n');
  assert.deepEqual(withBefore(doc(text)).errors.map((e) => [e.code, e.line]), [['cita-desactualizada', 5]]);
});

test('antes — without it everything stays as before: the reviewed text is cita-inexistente', () => {
  const result = citasModule.checkCitations(APPLIED, doc(walkthroughDoc('aparece donde el usuario la dejó', 'aparece en la esquina')));
  assert.deepEqual(findings(result), [['cita-inexistente', 'aparece en la esquina']]);
  assert.equal(result.fromReviewed, 0);
});

test('antes — the CLI takes --antes anywhere after the spec and prints the reviewed count', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'antes-'));
  try {
    const spec = path.join(dir, 'spec.md');
    const reviewed = path.join(dir, 'recorrido-x.spec-revisado.md');
    const walk = path.join(dir, 'recorrido-x.md');
    fs.writeFileSync(spec, APPLIED);
    fs.writeFileSync(reviewed, REVIEWED);
    fs.writeFileSync(walk, walkthroughDoc('aparece donde el usuario la dejó', 'aparece en la esquina'));
    const good = run(spec, walk, '--antes', reviewed);
    assert.equal(good.status, 0, good.stdout + good.stderr);
    assert.equal(good.stdout, '2 citas · 0 errores · 1 del spec revisado\n');
    fs.writeFileSync(walk, walkthroughDoc('aparece en la esquina', 'aparece en la esquina'));
    const bad = run(spec, '--antes', reviewed, walk);
    assert.equal(bad.status, 1, bad.stdout + bad.stderr);
    assert.match(bad.stdout, /^ERROR cita-desactualizada .*recorrido-x\.md:6: aparece en la esquina$/m);
    const plain = run(spec, walk);
    assert.doesNotMatch(plain.stdout, /spec revisado/);
    assert.equal(run(spec, walk, '--antes').status, 2);
    assert.equal(run(spec, '--antes', reviewed).status, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- N: a citation nested inside `«…»` or `“…”` (falla 8a, corrida 2) ---------------------------
// A state cell of the spec already carries its own citation (`= vacío · se guarda · §C5 "…"`), and
// the terrain and the matrix cite that cell. The nested one is content of the outer citation, and
// the outer citation checks out when every segment of it is in the spec: the pieces left around
// the nested citations and the text of each one.
const NESTED_SPEC = [
  '# Borrador de ejemplo', '',
  '### M3 — Borrador',
  'Estados: vacío, guardado*',
  'Inicial: vacío', '',
  '| Estado \\ Evento | Guardar |',
  '| --- | --- |',
  '| vacío | = vacío · se guarda · §C5 "se puede guardar con el encabezado vacío" |', '',
  '### C5 — Guardado',
  'El borrador se puede guardar con el encabezado vacío.',
  'El texto se puede guardar.', '',
].join('\n');
const CELL = '= vacío · se guarda · §C5 "se puede guardar con el encabezado vacío"';
const nestedIn = (line) => checkCitations(NESTED_SPEC, doc(line, 'terreno.md'));

test('N1 — a «…» citation that carries a nested §C5 "…" checks out', () => {
  const result = nestedIn(`§M3 «${CELL}»`);
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

test('N1 — the nested citation stays one citation, with its whole text', () => {
  const found = extractCitations(`§M3 «${CELL}»`);
  assert.equal(found.length, 1);
  assert.equal(found[0].anchor, 'M3');
  assert.equal(found[0].quote, CELL);
});

test('N2 — the same citation with “…” checks out', () => {
  const result = nestedIn(`§M3 “${CELL}”`);
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

test('N3 — an outer citation opened with a straight quote does not nest: it closes at the first', () => {
  assert.deepEqual(findings(nestedIn(`§M3 "${CELL}"`)), [['cita-inexistente', '= vacío · se guarda · §C5']]);
});

test('N4 — a piece that ends at the anchor of a cut citation is cita-inexistente', () => {
  assert.deepEqual(findings(nestedIn('§M3 "se guarda · §C5"')), [['cita-inexistente', 'se guarda · §C5']]);
});

test('N5 — a nested citation whose text is missing fails with the whole outer quote', () => {
  assert.deepEqual(
    findings(nestedIn('§M3 «texto que no está · §C5 "x"»')),
    [['cita-inexistente', 'texto que no está · §C5 "x"']],
  );
});

test('N6 — a mixed citation followed by a straight one gives the same two citations as before', () => {
  const line = '§A “texto" y §B "otro"';
  const result = checkCitations('texto y otro', doc(line));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 2);
  assert.deepEqual(extractCitations(line).map((c) => c.quote), ['texto', 'otro']);
});

test('N7 — a nested citation that opens with « cuts the search, as it did before', () => {
  const result = checkCitations('nada', doc('§A «x §B «y» z»'));
  assert.equal(result.checked, 1);
  assert.deepEqual(findings(result), [['cita-inexistente', 'x §B «y']]);
});

test('N8 — a nested citation with no straight close cuts the search and falls back, as before', () => {
  // The fallback takes the first closing quote of the line, and the straight one that opens
  // the nested citation is one: the text stops there, exactly as HEAD read it.
  assert.equal(extractCitations('§M3 «a · §C5 "b»')[0].quote, 'a · §C5 ');
});

test('N9 — an ellipsis piece plus a nested quote check out', () => {
  const result = nestedIn('§M3 «= vacío … §C5 "se puede guardar"»');
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

test('N10 — a citation that only lives inside itself is cita-inexistente, with a nested one too', () => {
  const selfText = '§M3 «palabra única · §C5 "otra única"»';
  const result = checkCitations(selfText, doc(selfText, 'spec.md'));
  assert.deepEqual(codes(result), ['cita-inexistente']);
  assert.equal(result.checked, 1);
});

test('N11 — a plain citation of a line under the spec is unchanged', () => {
  assert.deepEqual(nestedIn('§C5 "El texto se puede guardar."').errors, []);
});

test('N12 — a line over the cap with a § is linea-larga, as before', () => {
  const long = `§1 "x" ${'a'.repeat(LINE_CAP)}`;
  assert.deepEqual(codes(checkCitations('nada', doc(long))), ['linea-larga']);
});

test('N13 — a nested citation that is not in the spec fails with the whole outer quote', () => {
  assert.deepEqual(
    findings(nestedIn('§M3 «= vacío · se guarda · §C5 "frase que no existe"»')),
    [['cita-inexistente', '= vacío · se guarda · §C5 "frase que no existe"']],
  );
});

test('N14 — two nested citations leave two pieces, and all four present check out', () => {
  const result = checkCitations('a b c d', doc('§M3 «a §C1 "b" c §C2 "d"»'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

test('N15 — a citation made only of a nested one searches just that text', () => {
  const result = checkCitations('El texto dice solo la anidada.', doc('§M3 «§C5 "solo la anidada"»'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

// A `»` or a `”` written inside the nested `§C5 "…"` is content of that nested citation: the
// close of the outer one is searched past it, never inside it.
test('N16 — a nested citation whose text carries a » is skipped to its own close', () => {
  const spec = 'antes · después · dice » aquí';
  const result = checkCitations(spec, doc('§M3 «antes §C5 "dice » aquí" después»', 'terreno.md'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

test('N16 — a nested citation whose text carries a ” is skipped to its own close', () => {
  const spec = 'antes · después · dice ” aquí';
  const result = checkCitations(spec, doc('§M3 “antes §C5 "dice ” aquí" después”', 'terreno.md'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

// `--antes` searches the reviewed copy by segments too: a step that cites a cell carrying a
// nested `§C5 "…"` is desactualizada when only the reviewed copy has it.
const NESTED_APPLIED = '= vacío · §C5 "texto nuevo"\nEl texto nuevo.';
const NESTED_REVIEWED = '= vacío · §C5 "texto viejo"\nEl texto viejo.';
const withNestedBefore = (text) => citasModule.checkCitations(NESTED_APPLIED, doc(text), 'spec.md', { before: NESTED_REVIEWED });

test('N17 — with --antes, a step that cites a nested quote of the reviewed spec is cita-desactualizada', () => {
  const result = withNestedBefore('## Recorridos\n\n1. §x «= vacío · §C5 "texto viejo"»');
  assert.deepEqual(findings(result), [['cita-desactualizada', '= vacío · §C5 "texto viejo"']]);
  assert.equal(result.checked, 1);
  assert.equal(result.fromReviewed, 1);
});

test('N17 — the same citation outside ## Recorridos counts apart and gives no error', () => {
  const result = withNestedBefore('## Anexo de hallazgos\n\n- **Cita del spec:** §x «= vacío · §C5 "texto viejo"»');
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
  assert.equal(result.fromReviewed, 1);
});

test('N17 — with --antes, one invented segment of a nested citation is not in the reviewed spec either', () => {
  const result = withNestedBefore('## Recorridos\n\n1. §x «= vacío · §C5 "inventado"»');
  assert.deepEqual(findings(result), [['cita-inexistente', '= vacío · §C5 "inventado"']]);
  assert.equal(result.fromReviewed, 0);
});

test('N23 — a nested citation needs every segment in the spec, not just one', () => {
  assert.deepEqual(
    findings(nestedIn('§M3 «inventado … §C5 "se puede guardar"»')),
    [['cita-inexistente', 'inventado … §C5 "se puede guardar"']],
  );
  assert.deepEqual(nestedIn('§M3 «§C5 "se puede guardar"»').errors, []);
});

// A citation that leaves nothing to search is empty, not checked: the empty string is in every
// haystack, so it would pass as verified without a word of the spec.
test('N18 — a citation whose nested text is empty is cita-vacia, with its whole text', () => {
  const result = nestedIn('§M3 «§C5 ""»');
  assert.deepEqual(findings(result), [['cita-vacia', '§C5 ""']]);
  assert.equal(result.checked, 1);
});

test('N18 — a citation whose whole text is an ellipsis is cita-vacia', () => {
  const result = nestedIn('§M3 "…"');
  assert.deepEqual(findings(result), [['cita-vacia', '…']]);
  assert.equal(result.checked, 1);
});

test('N18 — a nested citation whose text is an ellipsis is cita-vacia', () => {
  const result = nestedIn('§M3 «§C5 "…"»');
  assert.deepEqual(findings(result), [['cita-vacia', '§C5 "…"']]);
  assert.equal(result.checked, 1);
});

test('N19 — a mixed citation searches only the segments that carry a word', () => {
  const spec = 'texto real y b';
  assert.deepEqual(checkCitations(spec, doc('§M3 «texto real §C5 ""»')).errors, []);
  assert.deepEqual(checkCitations(spec, doc('§M3 «§C1 "" §C2 "b"»')).errors, []);
  assert.deepEqual(checkCitations(spec, doc('§M3 «** §C5 "b"»')).errors, []);
  // When no segment is left at all, the citation is empty, never checked.
  assert.deepEqual(findings(checkCitations(spec, doc('§M3 «** §C5 ""»'))), [['cita-vacia', '** §C5 ""']]);
});

test('N20 — with --antes, an empty nested citation is one cita-vacia and adds nothing to fromReviewed', () => {
  const result = withNestedBefore('## Recorridos\n\n1. §x «§C5 ""»');
  assert.deepEqual(findings(result), [['cita-vacia', '§C5 ""']]);
  assert.equal(result.fromReviewed, 0);
});

// Every segment counts: with any one of the four missing, the citation is inexistente.
test('N14 — a missing segment fails the whole citation', () => {
  const line = '§M3 «a §C1 "b" c §C2 "d"»';
  for (const missing of ['a', 'b', 'c', 'd']) {
    const spec = ['a', 'b', 'c', 'd'].filter((segment) => segment !== missing).join(' ');
    const result = checkCitations(spec, doc(line));
    assert.deepEqual(codes(result), ['cita-inexistente'], `sin ${missing}: ${spec}`);
    assert.equal(result.errors[0].detail, 'a §C1 "b" c §C2 "d"');
    assert.equal(result.checked, 1);
  }
});

test('N — splitNestedQuote gives the pieces around the nested citations and their texts', () => {
  assert.deepEqual(splitNestedQuote('= vacío … §C5 "se puede guardar"'), {
    pieces: ['= vacío …'],
    nested: [{ anchor: 'C5', quote: 'se puede guardar' }],
  });
  assert.deepEqual(splitNestedQuote('= vacío · se guarda · §C5 '), {
    pieces: ['= vacío · se guarda · §C5'],
    nested: [],
  });
  assert.deepEqual(splitNestedQuote('a §C1 "b" c §C2 "d"'), {
    pieces: ['a', 'c'],
    nested: [{ anchor: 'C1', quote: 'b' }, { anchor: 'C2', quote: 'd' }],
  });
  // Two nested citations in a row leave no empty piece behind.
  assert.deepEqual(splitNestedQuote('§C1 "b" §C2 "d"'), {
    pieces: [],
    nested: [{ anchor: 'C1', quote: 'b' }, { anchor: 'C2', quote: 'd' }],
  });
});

// A segment left with no word of its own (`""`, only emphasis, only `…`) is dropped, never the
// citation: abbreviating the start of a state cell with `…` before the nested one is how a row
// of the terrain cites it, and only a citation with no segment at all is empty.
test('N21 — an ellipsis piece before the nested citation leaves only the nested text to search', () => {
  const result = nestedIn('§M3 «… §C5 "se puede guardar"»');
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

test('N21 — an ellipsis piece after the nested citation leaves only the nested text to search', () => {
  const result = nestedIn('§M3 «§C5 "se puede guardar" …»');
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

test('N21 — a nested text that is only an ellipsis is dropped and the piece is searched', () => {
  const result = checkCitations(`${NESTED_SPEC}\ntexto real`, doc('§M3 «texto real §C5 "…"»'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
});

test('N21 — a dropped ellipsis piece does not make a missing nested text pass', () => {
  const result = nestedIn('§M3 «… §C5 "no existe"»');
  assert.deepEqual(findings(result), [['cita-inexistente', '… §C5 "no existe"']]);
  assert.equal(result.checked, 1);
});

// The search is by substring, so these ask for words the spec does not hold anywhere: the
// citation only fails when the segment kept is the right one, and would pass on the empty one.
test('N22 — an empty nested citation is dropped and the other nested text is searched', () => {
  const result = checkCitations('nada aquí', doc('§M3 «§C1 "" §C2 "bravo"»'));
  assert.deepEqual(codes(result), ['cita-inexistente']);
  assert.equal(result.checked, 1);
});

test('N22 — a piece of only emphasis is dropped and the nested text is searched', () => {
  const result = checkCitations('nada aquí', doc('§M3 «** §C5 "xilófono"»'));
  assert.deepEqual(codes(result), ['cita-inexistente']);
  assert.equal(result.checked, 1);
});

// ---- B: the citations of the patch to the text of a block (falla 7e, corrida 2) -------------------
// The patch is written before the answers are applied, so it cites text the spec does not hold yet:
// that text is what one option of the blocks file pastes. A citation anchored `§P<n>-<letra>` is
// searched in the `Después` of that option and counted in `fromBlocks`; the `Antes` is spec text,
// so citing it is anchored to the spec, never to the block.
const BLOCKS_SHA = '0'.repeat(64);
// One option of a blocks file, with the `Antes:`/`Después:` fences the real file carries.
const blockOption = (id, after, { letter = 'a', mode = 'reemplaza', before = 'El pago es manual.' } = {}) => [
  `### ${id}-${letter}`, '', '#### Edición 1', `Modo: ${mode}`, 'Antes:', '~~~text', before, '~~~',
  'Después:', '~~~text', after, '~~~', '',
].join('\n');
// One option of a blocks file with one `#### Edición` per `Después`, in order.
const blockOptionEdits = (id, afters, { letter = 'a' } = {}) => [
  `### ${id}-${letter}`, '',
  ...afters.flatMap((after, i) => [
    `#### Edición ${i + 1}`, 'Modo: reemplaza', 'Antes:', '~~~text', 'El pago es manual.', '~~~',
    'Después:', '~~~text', after, '~~~', '',
  ]),
].join('\n');
const blocksFile = (...sections) => [
  '# Bloques — Invitaciones', '', `Spec: \`spec.md\` · sha256: \`${BLOCKS_SHA}\``, '', ...sections,
].join('\n');
// P3 with two options and nothing else: the blocks file of most rows.
const P3_BLOCKS = parseBlocks(blocksFile(
  '## P3', '',
  blockOption('P3', 'El pago es manual y el aviso llega al correo.'),
  blockOption('P3', 'El pago es automático.', { letter: 'b' }),
)).findings;
const BLOCK_SPEC = 'El pago es manual.';
const withBlocks = (line, blocks = P3_BLOCKS, specText = BLOCK_SPEC) =>
  checkCitations(specText, doc(line, 'parche.md'), 'spec.md', { blocks });

// Runs the CLI over a folder with the given files, so the exits and the summary are the real ones.
const withFiles = (files, fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bloques-'));
  try {
    const paths = {};
    for (const [name, text] of Object.entries(files)) {
      paths[name] = path.join(dir, name);
      fs.writeFileSync(paths[name], text);
    }
    return fn(paths);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test('B1 — a citation §P3-a to the text of a block is found in its Después and counted', () => {
  const result = withBlocks('§P3-a "el aviso llega al correo"');
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
  assert.equal(result.fromBlocks, 1);
});

test('B2 — a citation to an option that does not hold the text is cita-inexistente', () => {
  const result = withBlocks('§P3-b "el aviso llega al correo"');
  assert.deepEqual(findings(result), [['cita-inexistente', 'el aviso llega al correo']]);
  assert.equal(result.fromBlocks, 0);
});

test('B3 — a citation to a letter that does not exist gives opcion-inexistente', () => {
  const result = withBlocks('§P3-z "x"');
  assert.deepEqual(codes(result), ['opcion-inexistente']);
  assert.equal(result.errors[0].doc, 'parche.md');
  assert.equal(result.errors[0].line, 1);
  assert.equal(result.errors[0].detail, '§P3-z (no hay bloque P3-z)');
});

test('B4 — a citation to a P that does not exist gives opcion-inexistente', () => {
  const result = withBlocks('§P9-a "x"');
  assert.deepEqual(codes(result), ['opcion-inexistente']);
  assert.equal(result.errors[0].detail, '§P9-a (no hay bloque P9-a)');
});

test('B5 — without the blocks file the same citation is searched in the spec, as before', () => {
  const result = checkCitations(BLOCK_SPEC, doc('§P3-a "el aviso llega al correo"', 'parche.md'));
  assert.deepEqual(findings(result), [['cita-inexistente', 'el aviso llega al correo']]);
  assert.equal(result.fromBlocks, 0);
});

test('B6 — the letter of the block anchor is read whatever its case', () => {
  const result = withBlocks('§P3-A "el aviso llega al correo"');
  assert.deepEqual(result.errors, []);
  assert.equal(result.fromBlocks, 1);
});

test('B7 — an anchor with no letter is still searched in the spec', () => {
  const inSpec = withBlocks('§P3 "El pago es manual"');
  assert.deepEqual(inSpec.errors, []);
  assert.equal(inSpec.fromBlocks, 0);
  assert.deepEqual(codes(withBlocks('§P3 "el aviso llega al correo"')), ['cita-inexistente']);
});

test('B8 — the pieces of an ellipsis are searched in order inside the block', () => {
  const good = withBlocks('§P3-a "el aviso … al correo"');
  assert.deepEqual(good.errors, []);
  assert.equal(good.fromBlocks, 1);
  assert.deepEqual(codes(withBlocks('§P3-a "al correo … el aviso"')), ['cita-inexistente']);
});

test('B9 — text of the Antes is not in the block: the citation is cita-inexistente', () => {
  // The spec holds the `Antes` text, so a search that fell back to the spec, or that read
  // `before`, would pass this.
  const beforeOnly = parseBlocks(blocksFile(
    '## P4', '',
    blockOption('P4', 'El aviso llega al correo.', { before: 'El pago se hace a mano.' }),
  )).findings;
  const result = checkCitations('El pago se hace a mano.', doc('§P4-a "El pago se hace a mano"', 'parche.md'),
    'spec.md', { blocks: beforeOnly });
  assert.deepEqual(findings(result), [['cita-inexistente', 'El pago se hace a mano']]);
  assert.equal(result.fromBlocks, 0);
});

test('B10 — an unreadable blocks file is no se pudo leer and exit 2', () => {
  withFiles({ 'spec.md': BLOCK_SPEC, 'parche.md': '§P3-a "el aviso llega al correo"\n' }, (f) => {
    const missing = path.join(path.dirname(f['spec.md']), 'noexiste.md');
    const r = run(f['spec.md'], f['parche.md'], '--bloques', missing);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /^no se pudo leer /);
  });
});

test('B11 — --bloques with no path is a usage error', () => {
  withFiles({ 'spec.md': BLOCK_SPEC, 'parche.md': '§P3-a "el aviso llega al correo"\n' }, (f) => {
    const r = run(f['spec.md'], f['parche.md'], '--bloques');
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /\[--bloques <bloques\.md>\]/);
  });
});

test('B12 — a blocks file in CRLF reads the same as in LF', () => {
  const blocks = blocksFile(
    '## P3', '',
    blockOption('P3', 'El pago es manual y el aviso llega al correo.'),
    blockOption('P3', 'El pago es automático.', { letter: 'b' }),
  );
  withFiles({
    'spec.md': BLOCK_SPEC,
    'parche.md': '§P3-a "el aviso llega al correo"\n',
    'lf.bloques.md': blocks,
    'crlf.bloques.md': blocks.replace(/\n/g, CRLF),
  }, (f) => {
    const lf = run(f['spec.md'], f['parche.md'], '--bloques', f['lf.bloques.md']);
    const crlf = run(f['spec.md'], f['parche.md'], '--bloques', f['crlf.bloques.md']);
    assert.equal(lf.status, 0, lf.stdout + lf.stderr);
    assert.equal(crlf.status, 0, crlf.stdout + crlf.stderr);
    assert.equal(crlf.stdout, lf.stdout);
  });
});

test('B13 — the CLI takes --bloques and --antes in any order and prints both counts', () => {
  const blocks = blocksFile('## P3', '', blockOption('P3', 'El pago es manual y el aviso llega al correo.'));
  withFiles({
    'spec.md': BLOCK_SPEC,
    's.md': 'El texto viejo del spec.',
    'parche.md': '§C5 "texto viejo del spec"\n§P3-a "el aviso llega al correo"\n',
    'x.bloques.md': blocks,
  }, (f) => {
    const r = run(f['spec.md'], f['parche.md'], '--bloques', f['x.bloques.md'], '--antes', f['s.md']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.stdout, '2 citas · 0 errores · 1 del spec revisado · 1 de los bloques\n');
    const other = run(f['spec.md'], f['parche.md'], '--antes', f['s.md'], '--bloques', f['x.bloques.md']);
    assert.equal(other.stdout, r.stdout);
  });
});

test('B14 — a flag used as the value of --bloques is a usage error, not a path', () => {
  withFiles({ 'spec.md': BLOCK_SPEC, 's.md': BLOCK_SPEC, 'parche.md': '§P3-a "x"\n' }, (f) => {
    const r = run(f['spec.md'], f['parche.md'], '--bloques', '--antes', f['s.md']);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /\[--bloques <bloques\.md>\]/);
  });
});

test('B15 — a nested citation of the block is searched by segments, each where its text lives', () => {
  const blocks = parseBlocks(blocksFile(
    '## P3', '',
    blockOption('P3', 'el borrador se guarda · con el encabezado vacío.'),
  )).findings;
  // The nested `§C5` is not a block: its text lives in the spec, which is the only place to hold it.
  const result = withBlocks('§P3-a «el borrador se guarda · §C5 "con el encabezado vacío"»', blocks,
    '### C5\n\nEl borrador se guarda con el encabezado vacío.');
  assert.deepEqual(result.errors, []);
  assert.equal(result.checked, 1);
  assert.equal(result.fromBlocks, 1);
});

test('B16 — with Modo agrega-despues the block holds only the new text', () => {
  const blocks = parseBlocks(blocksFile(
    '## P3', '',
    blockOption('P3', 'Se agrega el aviso al correo.', { mode: 'agrega-despues' }),
  )).findings;
  const added = withBlocks('§P3-a "Se agrega el aviso al correo"', blocks);
  assert.deepEqual(added.errors, []);
  assert.equal(added.fromBlocks, 1);
  assert.deepEqual(codes(withBlocks('§P3-a "El pago es manual"', blocks)), ['cita-inexistente']);
});

test('B — with the blocks file an empty citation is cita-vacia and adds nothing to fromBlocks', () => {
  const ellipsis = withBlocks('§P3-a "…"');
  assert.deepEqual(codes(ellipsis), ['cita-vacia']);
  assert.equal(ellipsis.fromBlocks, 0);
  const nested = withBlocks('§P3-a «§C5 ""»');
  assert.deepEqual(codes(nested), ['cita-vacia']);
  assert.equal(nested.fromBlocks, 0);
});

test('B17 — 500 P with three options and a patch of 1.000 citations check in one pass', () => {
  const count = 500;
  const sections = [];
  const patch = [];
  for (let p = 1; p <= count; p++) {
    sections.push(`## P${p}`, '');
    for (const letter of ['a', 'b', 'c']) {
      sections.push(blockOption(`P${p}`, `texto de P${p} opción ${letter}`, { letter }));
    }
    patch.push(`§P${p}-a "texto de P${p} opción a"`, `§P${p}-a "P${p} opción a"`);
  }
  withFiles({ 'spec.md': BLOCK_SPEC, 'parche.md': `${patch.join('\n')}\n`, 'x.bloques.md': blocksFile(...sections) },
    (f) => {
      const r = run(f['spec.md'], f['parche.md'], '--bloques', f['x.bloques.md']);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.equal(r.stdout, '1000 citas · 0 errores · 1000 de los bloques\n');
    });
});

// ---- B18–B34: a nested citation of a block is searched where its own anchor says it lives ------
// A block citation is not one stretch of text to compare as a whole: each segment comes from
// somewhere else. The pieces of the citation live in the option it names, the text of a nested
// `§P<n>-<letra>` in that other option, and the text of any other nested citation in the spec,
// which is the only place that holds it.

const NESTED_IN_BLOCK = parseBlocks(blocksFile(
  '## P3', '',
  blockOption('P3', 'El borrador cumple §C5 "la regla" siempre.'),
)).findings;

test('B18 — the text of a nested citation of a block citation is searched in the spec', () => {
  const result = withBlocks('§P3-a «El borrador cumple §C5 "la regla" siempre.»', NESTED_IN_BLOCK,
    '### C5\n\nla regla');
  assert.deepEqual(result.errors, []);
  assert.equal(result.fromBlocks, 1);
});

test('B19 — that text is not searched in the block, so a spec without it is cita-inexistente', () => {
  // The `Después` of P3-a holds `la regla` inside a citation, which is cut: searching it there would
  // pass a citation to text the spec does not have.
  const result = withBlocks('§P3-a «El borrador cumple §C5 "la regla" siempre.»', NESTED_IN_BLOCK, 'nada');
  assert.deepEqual(codes(result), ['cita-inexistente']);
  assert.equal(result.fromBlocks, 0);
});

const PIECE_AND_NESTED = parseBlocks(blocksFile(
  '## P3', '',
  blockOption('P3', 'x ·'),
  blockOption('P3', 'y aquí.', { letter: 'b' }),
)).findings;
const PIECE_AND_NESTED_WITHOUT_Y = parseBlocks(blocksFile(
  '## P3', '',
  blockOption('P3', 'x ·'),
  blockOption('P3', 'z aquí.', { letter: 'b' }),
)).findings;

test('B20 — a nested citation anchored to another option is searched in that option', () => {
  const result = withBlocks('§P3-a «x · §P3-b "y"»', PIECE_AND_NESTED, 'nada');
  assert.deepEqual(result.errors, []);
  assert.equal(result.fromBlocks, 1);
});

test('B21 — a nested citation anchored to a block is not searched in the spec', () => {
  const result = withBlocks('§P3-a «x · §P3-b "y"»', PIECE_AND_NESTED_WITHOUT_Y, 'el spec dice y');
  assert.deepEqual(codes(result), ['cita-inexistente']);
});

const TWO_EDITS = parseBlocks(blocksFile(
  '## P3', '', blockOptionEdits('P3', ['primera parte', 'segunda parte']),
)).findings;

test('B22 — every edition of the option is pasted, not only the first or the last', () => {
  const result = withBlocks('§P3-a "segunda parte"\n§P3-a "primera parte"', TWO_EDITS);
  assert.deepEqual(result.errors, []);
  assert.equal(result.fromBlocks, 2);
});

const TWO_EDITS_GLUED = parseBlocks(blocksFile(
  '## P3', '', blockOptionEdits('P3', ['termina en uno', 'dos empieza aquí']),
)).findings;

test('B23 — the editions are pasted one per line, so two do not run together', () => {
  assert.deepEqual(codes(withBlocks('§P3-a "unodos"', TWO_EDITS_GLUED)), ['cita-inexistente']);
});

test('B24 — a citation written inside the block is cut, as it is in the spec', () => {
  const blocks = parseBlocks(blocksFile('## P3', '', blockOption('P3', 'Ver §C9 "otra cosa" aquí.'))).findings;
  assert.deepEqual(codes(withBlocks('§P3-a "otra cosa"', blocks)), ['cita-inexistente']);
});

test('B25 — emphasis and a line break of the block are normalized, as they are in the spec', () => {
  const blocks = parseBlocks(blocksFile('## P3', '', blockOption('P3', '**texto** del\nbloque'))).findings;
  const result = withBlocks('§P3-a "texto del bloque"', blocks);
  assert.deepEqual(result.errors, []);
  assert.equal(result.fromBlocks, 1);
});

test('B26 — the Antes of an edition is not pasted, even when the edition has no Después', () => {
  // Armado a mano: parseBlocks no deja una edición sin `Después`.
  const blocks = new Map([['P3', new Map([['a', { edits: [{ mode: 'reemplaza', before: 'texto viejo', after: null }] }]])]]);
  assert.deepEqual(codes(withBlocks('§P3-a "texto viejo"', blocks)), ['cita-inexistente']);
});

test('B27 — an anchor with more than one letter is not a block anchor: it is searched in the spec', () => {
  const result = withBlocks('§P3-ab "texto del spec"', P3_BLOCKS, 'el spec dice texto del spec');
  assert.deepEqual(result.errors, []);
  assert.equal(result.fromBlocks, 0);
});

test('B28 — the block anchor is the whole anchor, not a tail of it', () => {
  const result = withBlocks('§xP3-a "texto del spec"', P3_BLOCKS, 'el spec dice texto del spec');
  assert.deepEqual(result.errors, []);
  assert.equal(result.fromBlocks, 0);
});

test('B29 — the summary counts the blocks even when nothing came from them', () => {
  const blocks = blocksFile('## P3', '', blockOption('P3', 'El pago es manual y el aviso llega al correo.'));
  withFiles({ 'spec.md': 'texto del spec', 'parche.md': '§C5 "texto del spec"\n', 'x.bloques.md': blocks },
    (f) => {
      const r = run(f['spec.md'], f['parche.md'], '--bloques', f['x.bloques.md']);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.equal(r.stdout, '1 citas · 0 errores · 0 de los bloques\n');
    });
});

test('B30 — a path that starts with one dash is a path, not a flag', () => {
  // The path is literal and relative, and the folder it runs in does not hold it: the file cannot
  // be read, which is not the usage error a flag would give. An absolute path never starts with
  // `-`, so it would not tell the two apart.
  withFiles({ 'spec.md': BLOCK_SPEC, 'parche.md': '§P3-a "El pago es manual"\n' }, (f) => {
    const r = spawnSync(process.execPath, [cliPath, f['spec.md'], f['parche.md'], '--bloques', '-b.md'],
      { encoding: 'utf8', cwd: path.dirname(f['spec.md']) });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /^no se pudo leer -b\.md/);
    assert.doesNotMatch(r.stderr, /uso:/);
  });
});

test('B31 — a nested citation that is not of a block is searched in the spec only', () => {
  // The fixture of B15 with the nested text only in the block: the block cuts it, like the spec.
  const blocks = parseBlocks(blocksFile(
    '## P3', '',
    blockOption('P3', 'el borrador se guarda · con el encabezado vacío.'),
  )).findings;
  const result = withBlocks('§P3-a «el borrador se guarda · §C5 "con el encabezado vacío"»', blocks, 'nada');
  assert.deepEqual(codes(result), ['cita-inexistente']);
  assert.equal(result.fromBlocks, 0);
});

test('B32 — a nested citation anchored to an option that does not exist is not found, not even in the spec', () => {
  // P3 has one option, `a`: neither `P3-z` nor `P9-a` exist. The text `y` is in the spec, and the
  // nested citation is still not found: an anchor to a block puts the text in a block, and a block
  // that does not exist holds nothing.
  const blocks = parseBlocks(blocksFile('## P3', '', blockOption('P3', 'x ·'))).findings;
  assert.deepEqual(codes(withBlocks('§P3-a «x · §P3-z "y"»', blocks, 'el spec dice y')), ['cita-inexistente']);
  assert.deepEqual(codes(withBlocks('§P3-a «x · §P9-a "y"»', blocks, 'el spec dice y')), ['cita-inexistente']);
});

test('B33 — the text of a nested block citation is not searched in the option the citation names', () => {
  // `y` sits in the option P3-a, which the citation names, and the nested `§P3-b "y"` asks for it in
  // P3-b, which does not hold it. Both options are pasted here on purpose: the search must not fall
  // back to the outer option.
  const blocks = parseBlocks(blocksFile(
    '## P3', '',
    blockOption('P3', 'x · y'),
    blockOption('P3', 'z aquí.', { letter: 'b' }),
  )).findings;
  assert.deepEqual(codes(withBlocks('§P3-a «x · §P3-b "y"»', blocks, 'nada')), ['cita-inexistente']);
});

test('B34 — the letter of a nested block anchor is read whatever its case', () => {
  const result = withBlocks('§P3-a «x · §p3-B "y"»', PIECE_AND_NESTED, 'nada');
  assert.deepEqual(result.errors, []);
  assert.equal(result.fromBlocks, 1);
});
