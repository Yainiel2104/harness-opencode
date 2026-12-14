// Acceptance: node --test revisor/scripts/aceptacion/aplicar-bloques.acept.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Dynamic import: the module under test may not exist yet, and that must fail inside each test.
const load = () => import(new URL('../aplicar-bloques.mjs', import.meta.url).href);
const cliPath = fileURLToPath(new URL('../aplicar-bloques.mjs', import.meta.url));

const CR = String.fromCharCode(13);
const sha = (text) => crypto.createHash('sha256').update(text.split(CR).join(''), 'utf8').digest('hex');
const codes = (result) => result.errors.map((e) => e.code);

// ---- fixtures --------------------------------------------------------------------------------
const SPEC = [
  '# Spec',
  '',
  '## Reglas',
  'La invitación vence en 7 días.',
  'El pago es manual.',
  '',
  '## No incluye',
  '- nada más',
  '',
].join('\n');

const edit = (k, mode, before, after) =>
  [`#### Edición ${k}`, `Modo: ${mode}`, 'Antes:', '~~~text', before, '~~~', 'Después:', '~~~text', after, '~~~', ''].join('\n');

const option = (p, letter, tag, edits) => `### P${p}-${letter}${tag ? ` ${tag}` : ''}\n\n${edits.join('\n')}`;
const finding = (p, options) => `## P${p}\n\n${options.join('\n')}`;
const blocksFile = (spec, findings) =>
  `# Bloques — Invitaciones\n\nSpec: \`spec.md\` · sha256: \`${sha(spec)}\`\n\n${findings.join('\n')}`;

const run = (...args) => spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });

const withDir = (fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acept-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

// Writes spec + blocks into dir; returns the paths. The json record sits next to the blocks file.
const setup = (dir, specText, blocksText) => {
  const spec = path.join(dir, 'spec.md');
  const blocks = path.join(dir, 'x.bloques.md');
  fs.writeFileSync(spec, specText);
  fs.writeFileSync(blocks, blocksText);
  return { spec, blocks, record: path.join(dir, 'x.bloques.aplicado.json') };
};

const VENCE = blocksFile(SPEC, [
  finding(1, [
    option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
    option(1, 'b', '', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 3 días')]),
  ]),
]);

test('without --elegir the recommended option of each P is applied', async () => {
  withDir((dir) => {
    const { spec, blocks, record } = setup(dir, SPEC, VENCE);

    // dry run: prints the edit, writes nothing
    const dry = run(spec, blocks);
    assert.equal(dry.status, 0, dry.stdout + dry.stderr);
    assert.deepEqual(dry.stdout.split('\n').filter((l) => l.startsWith('P1-')), [
      'P1-a edición 1: reemplaza en la línea 4',
    ]);
    assert.equal(fs.readFileSync(spec, 'utf8'), SPEC);
    assert.equal(fs.existsSync(record), false);

    const done = run(spec, blocks, '--escribir');
    assert.equal(done.status, 0, done.stdout + done.stderr);
    assert.equal(fs.readFileSync(spec, 'utf8'), SPEC.replace('vence en 7 días', 'vence en 30 días'));
  });
});

test('--elegir P1=b applies option b', async () => {
  withDir((dir) => {
    const { spec, blocks, record } = setup(dir, SPEC, VENCE);
    const done = run(spec, blocks, '--elegir', 'P1=b', '--escribir');
    assert.equal(done.status, 0, done.stdout + done.stderr);
    const after = SPEC.replace('vence en 7 días', 'vence en 3 días');
    assert.equal(fs.readFileSync(spec, 'utf8'), after);
    assert.deepEqual(JSON.parse(fs.readFileSync(record, 'utf8')), {
      specShaBefore: sha(SPEC),
      specShaAfter: sha(after),
      choices: { P1: 'b' },
    });
  });
});

test('a repeated anchor gives ancla-repetida and nothing is written', async () => {
  const repeated = ['# Spec', '', 'igual', 'otra cosa', 'igual', ''].join('\n');
  const blocks = blocksFile(repeated, [
    finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'igual', 'distinto')])]),
  ]);
  const mod = await load();
  const parsed = mod.parseBlocks(blocks);
  assert.deepEqual(parsed.errors, []);
  const plan = mod.planEdits(repeated, parsed, mod.parseChoices(undefined));
  assert.deepEqual(codes(plan), ['ancla-repetida']);

  withDir((dir) => {
    const files = setup(dir, repeated, blocks);
    const result = run(files.spec, files.blocks, '--escribir');
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(fs.readFileSync(files.spec, 'utf8'), repeated);
    assert.equal(fs.existsSync(files.record), false);
  });
});

test('two options that each add a line under "## No incluye" are both applied, the one of P1 on top', async () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
      option(1, 'c', '(fuera de alcance)', [edit(1, 'agrega-despues', '## No incluye', '- fuera de P1')]),
    ]),
    finding(2, [
      option(2, 'a', '(recomendada)', [edit(1, 'reemplaza', 'El pago es manual.', 'El pago es automático.')]),
      option(2, 'c', '(fuera de alcance)', [edit(1, 'agrega-despues', '## No incluye', '- fuera de P2')]),
    ]),
  ]);
  withDir((dir) => {
    const { spec, blocks: blocksPath } = setup(dir, SPEC, blocks);
    // choose in reverse order on purpose: the result must follow the number of the P, not the order of --elegir
    const done = run(spec, blocksPath, '--elegir', 'P2=c,P1=c', '--escribir');
    assert.equal(done.status, 0, done.stdout + done.stderr);
    assert.equal(
      fs.readFileSync(spec, 'utf8'),
      SPEC.replace('## No incluye\n', '## No incluye\n- fuera de P1\n- fuera de P2\n'),
    );
  });
});

test('a spec whose sha256 differs from the header gives spec-cambiado', async () => {
  const changed = SPEC.replace('El pago es manual.', 'El pago es otro.');
  const mod = await load();
  const parsed = mod.parseBlocks(VENCE);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.specSha, sha(SPEC));
  assert.deepEqual(codes(mod.planEdits(changed, parsed, mod.parseChoices(undefined))), ['spec-cambiado']);
  // control: the spec the blocks were reviewed against plans without errors
  assert.deepEqual(mod.planEdits(SPEC, parsed, mod.parseChoices(undefined)).errors, []);

  withDir((dir) => {
    const { spec, blocks } = setup(dir, changed, VENCE);
    const result = run(spec, blocks, '--escribir');
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(fs.readFileSync(spec, 'utf8'), changed);
  });
});

test('--check right after --escribir gives 0 errors and after a manual edit gives spec-editado-a-mano', async () => {
  const mod = await load();
  withDir((dir) => {
    const { spec, blocks, record } = setup(dir, SPEC, VENCE);
    const written = run(spec, blocks, '--escribir');
    assert.equal(written.status, 0, written.stdout + written.stderr);

    const clean = run('--check', spec, blocks);
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);

    const edited = fs.readFileSync(spec, 'utf8') + 'una línea a mano\n';
    fs.writeFileSync(spec, edited);
    const dirty = run('--check', spec, blocks);
    assert.equal(dirty.status, 1, dirty.stdout + dirty.stderr);
    const checked = mod.checkApplied(edited, mod.parseBlocks(VENCE), JSON.parse(fs.readFileSync(record, 'utf8')));
    assert.deepEqual(codes(checked), ['spec-editado-a-mano']);
  });
});

test('a spec written in CRLF stays in CRLF', async () => {
  const crlf = SPEC.split('\n').join(CR + '\n');
  withDir((dir) => {
    // the sha in the header is the one of the text without CR, so the same blocks fit the CRLF spec
    const { spec, blocks } = setup(dir, crlf, VENCE);
    const done = run(spec, blocks, '--escribir');
    assert.equal(done.status, 0, done.stdout + done.stderr);
    const expected = SPEC.replace('vence en 7 días', 'vence en 30 días').split('\n').join(CR + '\n');
    assert.equal(fs.readFileSync(spec, 'utf8'), expected);
  });
});
