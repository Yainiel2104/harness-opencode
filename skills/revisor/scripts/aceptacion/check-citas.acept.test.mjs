import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Dynamic import: the module under test may not exist yet, and that must fail inside each test.
const load = () => import(new URL('../check-citas.mjs', import.meta.url).href);
const cliPath = fileURLToPath(new URL('../check-citas.mjs', import.meta.url));

const codes = (result) => result.errors.map((e) => e.code);

test('a citation whose text is not in the spec gives cita-inexistente', async () => {
  const mod = await load();
  const spec = 'si la verificación falla se muestra un error';
  const good = mod.checkCitations(spec, [{ name: 'recorrido.md', text: '§3.2 "si la verificación falla"' }]);
  assert.equal(good.errors.length, 0);
  const bad = mod.checkCitations(spec, [{ name: 'recorrido.md', text: '§3.2 "si el pago falla"' }]);
  assert.deepEqual(codes(bad), ['cita-inexistente']);
  assert.equal(bad.errors[0].doc, 'recorrido.md');
  assert.equal(bad.errors[0].line, 1);
});

test('a file cited against itself, whose quoted text only exists inside the citation, gives cita-inexistente', async () => {
  const mod = await load();
  const selfBad = 'x §1 "y"';
  const bad = mod.checkCitations(selfBad, [{ name: 'spec.md', text: selfBad }]);
  assert.deepEqual(codes(bad), ['cita-inexistente']);
  // control: the quoted text also exists outside the citation, so it is ok
  const selfGood = 'C2 dice: entra al grupo\n§C2 "entra al grupo"';
  const good = mod.checkCitations(selfGood, [{ name: 'spec.md', text: selfGood }]);
  assert.equal(good.errors.length, 0);
});

test('curly quotes in the citation and straight quotes in the spec are ok', async () => {
  const mod = await load();
  const spec = 'con "comillas rectas"';
  const good = mod.checkCitations(spec, [{ name: 'doc.md', text: '§1 “comillas rectas”' }]);
  assert.equal(good.errors.length, 0);
  assert.equal(good.checked, 1);
  const bad = mod.checkCitations(spec, [{ name: 'doc.md', text: '§1 “comillas curvas”' }]);
  assert.deepEqual(codes(bad), ['cita-inexistente']);
});

test('a citation that crosses a line break of the spec is ok', async () => {
  const mod = await load();
  const spec = 'la estación se da\npor perdida';
  const good = mod.checkCitations(spec, [{ name: 'doc.md', text: '§2 "se da por perdida"' }]);
  assert.equal(good.errors.length, 0);
  const bad = mod.checkCitations(spec, [{ name: 'doc.md', text: '§2 "se da por ganada"' }]);
  assert.deepEqual(codes(bad), ['cita-inexistente']);
});

test('a citation by line number gives cita-por-linea', async () => {
  const mod = await load();
  const result = mod.checkCitations('cualquier cosa', [{ name: 'doc.md', text: '§14.8 L2754 *Dar por perdida*' }]);
  assert.deepEqual(codes(result), ['cita-por-linea']);
  assert.equal(result.errors[0].doc, 'doc.md');
  assert.equal(result.errors[0].line, 1);
  // control: a quoted citation without line number is not flagged as by-line
  const ok = mod.checkCitations('cualquier cosa', [{ name: 'doc.md', text: '§14.8 "cualquier cosa"' }]);
  assert.equal(ok.errors.length, 0);
});

test('an ellipsis citation with the pieces in reverse order gives cita-inexistente', async () => {
  const mod = await load();
  const spec = 'a b c d';
  const good = mod.checkCitations(spec, [{ name: 'doc.md', text: '§1 "a … d"' }]);
  assert.equal(good.errors.length, 0);
  const bad = mod.checkCitations(spec, [{ name: 'doc.md', text: '§1 "d … a"' }]);
  assert.deepEqual(codes(bad), ['cita-inexistente']);
});

test('the CLI exits 1 with an error and 2 without arguments', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acept-'));
  try {
    const spec = path.join(dir, 'spec.md');
    const docBad = path.join(dir, 'doc-bad.md');
    const docGood = path.join(dir, 'doc-good.md');
    fs.writeFileSync(spec, 'si la verificación falla se muestra un error\n');
    fs.writeFileSync(docBad, '§3.2 "si el pago falla"\n');
    fs.writeFileSync(docGood, '§3.2 "si la verificación falla"\n');

    const run = (...args) => spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });

    const bad = run(spec, docBad);
    assert.equal(bad.status, 1, bad.stderr);
    assert.match(bad.stdout, /ERROR cita-inexistente/);

    const noArgs = run();
    assert.equal(noArgs.status, 2, noArgs.stderr);

    // control: a clean document exits 0
    const good = run(spec, docGood);
    assert.equal(good.status, 0, good.stdout + good.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
