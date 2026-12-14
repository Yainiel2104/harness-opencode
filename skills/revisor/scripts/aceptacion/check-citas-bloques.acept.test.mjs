// Acceptance: node --test revisor/scripts/aceptacion/check-citas-bloques.acept.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Dynamic imports: what a phase adds may not exist yet, and that must fail inside each test.
const load = () => import(new URL('../check-citas.mjs', import.meta.url).href);
const loadBlocks = () => import(new URL('../aplicar-bloques.mjs', import.meta.url).href);
const cliPath = fileURLToPath(new URL('../check-citas.mjs', import.meta.url));

const codes = (result) => result.errors.map((e) => e.code);
const run = (...args) => spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });

const SPEC = ['# Spec', '', '## Reglas', 'La invitación vence en 7 días.', 'El pago es manual.', ''].join('\n');
const sha = crypto.createHash('sha256').update(SPEC, 'utf8').digest('hex');

const edit = (before, after) =>
  ['#### Edición 1', 'Modo: reemplaza', 'Antes:', '~~~text', before, '~~~', 'Después:', '~~~text', after, '~~~', ''].join('\n');
const BLOCKS = [
  '# Bloques — Invitaciones',
  '',
  `Spec: \`spec.md\` · sha256: \`${sha}\``,
  '',
  '## P3',
  '',
  '### P3-a (recomendada)',
  '',
  edit('El pago es manual.', 'El pago es manual y texto del bloque nuevo.'),
  '### P3-b',
  '',
  edit('El pago es manual.', 'El pago es automático.'),
].join('\n');

const withDir = (fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acept-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

const setup = (dir, patchText) => {
  const spec = path.join(dir, 'spec.md');
  const patch = path.join(dir, 'parche.md');
  const blocks = path.join(dir, 'x.bloques.md');
  const reviewed = path.join(dir, 's.md');
  fs.writeFileSync(spec, SPEC);
  fs.writeFileSync(patch, patchText);
  fs.writeFileSync(blocks, BLOCKS);
  fs.writeFileSync(reviewed, SPEC);
  return { spec, patch, blocks, reviewed };
};

test('a citation §P3-a to the text of a block passes with --bloques and counts "de los bloques"', () => {
  withDir((dir) => {
    const f = setup(dir, '§P3-a "texto del bloque"\n');
    const r = run(f.spec, f.patch, '--bloques', f.blocks);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /· 1 de los bloques/);
  });
});

test('a citation §P3-z to an option that does not exist gives opcion-inexistente', async () => {
  const mod = await load();
  const { parseBlocks } = await loadBlocks();
  const { findings } = parseBlocks(BLOCKS);
  const result = mod.checkCitations(SPEC, [{ name: 'parche.md', text: '§P3-z "x"' }], 'spec', { blocks: findings });
  assert.deepEqual(codes(result), ['opcion-inexistente']);
  assert.equal(result.errors[0].doc, 'parche.md');
  assert.equal(result.errors[0].line, 1);
  assert.equal(result.errors[0].detail, '§P3-z (no hay bloque P3-z)');
});

test('--bloques without a path exits 2 and prints the new usage', () => {
  withDir((dir) => {
    const f = setup(dir, '§P3-a "texto del bloque"\n');
    const r = run(f.spec, f.patch, '--bloques');
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.ok(
      r.stderr.includes('[--bloques <bloques.md>]'),
      `el uso no nombra --bloques: ${r.stderr}`,
    );
  });
});

test('--bloques followed by another flag exits 2 and prints the new usage', () => {
  withDir((dir) => {
    const f = setup(dir, '§P3-a "texto del bloque"\n');
    const r = run(f.spec, f.patch, '--bloques', '--antes', f.reviewed);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.ok(
      r.stderr.includes('[--bloques <bloques.md>]'),
      `el uso no nombra --bloques: ${r.stderr}`,
    );
  });
});

test('checkCitations with { blocks } returns fromBlocks: 1 for a citation found in the block', async () => {
  const mod = await load();
  const { parseBlocks } = await loadBlocks();
  const { findings } = parseBlocks(BLOCKS);
  const result = mod.checkCitations(SPEC, [{ name: 'parche.md', text: '§P3-a "texto del bloque"' }], 'spec', {
    blocks: findings,
  });
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.equal(result.fromBlocks, 1);
});
