// node --test revisor/scripts/aplicar-bloques.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  applyEdits,
  checkApplied,
  checkLetters,
  checkSuppositions,
  parseBlocks,
  parseChoices,
  parseQuestions,
  planEdits,
  probeOptions,
  questionsWithoutOutOfScope,
  sha256Lf,
} from './aplicar-bloques.mjs';

const cliPath = fileURLToPath(new URL('./aplicar-bloques.mjs', import.meta.url));
const CR = String.fromCharCode(13);
const sha = (text) => crypto.createHash('sha256').update(text.split(CR).join(''), 'utf8').digest('hex');
const codes = (result) => result.errors.map((e) => e.code);
const detailOf = (result, code) => result.errors.filter((e) => e.code === code).map((e) => e.detail);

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

// P1: a (recomendada) and b change the same sentence. The base of most of the tests.
const VENCE = blocksFile(SPEC, [
  finding(1, [
    option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
    option(1, 'b', '', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 3 días')]),
  ]),
]);

const run = (...args) => spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });

const withDir = (fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bloques-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

const recordOf = (blocksPath) =>
  path.join(path.dirname(blocksPath), `${path.basename(blocksPath).replace(/\.md$/i, '')}.aplicado.json`);

const setup = (dir, specText, blocksText) => {
  const spec = path.join(dir, 'spec.md');
  const blocks = path.join(dir, 'x.bloques.md');
  fs.writeFileSync(spec, specText);
  fs.writeFileSync(blocks, blocksText);
  return { spec, blocks, record: recordOf(blocks) };
};

// ---- 1..2: the choice and the default --------------------------------------------------------
test('row 1: without --elegir the recommended option is applied and a dry run writes nothing', () => {
  withDir((dir) => {
    const { spec, blocks, record } = setup(dir, SPEC, VENCE);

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

test('row 2: --elegir P1=b applies option b', () => {
  withDir((dir) => {
    const { spec, blocks, record } = setup(dir, SPEC, VENCE);
    const done = run(spec, blocks, '--elegir', 'P1=b', '--escribir');
    assert.equal(done.status, 0, done.stdout + done.stderr);
    assert.equal(fs.readFileSync(spec, 'utf8'), SPEC.replace('vence en 7 días', 'vence en 3 días'));
    assert.deepEqual(JSON.parse(fs.readFileSync(record, 'utf8')).choices, { P1: 'b' });
  });
});

// ---- 3..5: choices that do not resolve -------------------------------------------------------
test('row 3: --elegir with a letter that does not exist gives opcion-inexistente', () => {
  const parsed = parseBlocks(VENCE);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(codes(planEdits(SPEC, parsed, parseChoices('P1=z'))), ['opcion-inexistente']);

  withDir((dir) => {
    const { spec, blocks, record } = setup(dir, SPEC, VENCE);
    const result = run(spec, blocks, '--elegir', 'P1=z', '--escribir');
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /ERROR opcion-inexistente P1:/);
    assert.equal(fs.readFileSync(spec, 'utf8'), SPEC);
    assert.equal(fs.existsSync(record), false);
  });
});

test('row 4: --elegir over a P that the blocks do not have gives p-inexistente', () => {
  const parsed = parseBlocks(VENCE);
  assert.deepEqual(codes(planEdits(SPEC, parsed, parseChoices('P9=a'))), ['p-inexistente']);

  withDir((dir) => {
    const { spec, blocks } = setup(dir, SPEC, VENCE);
    const result = run(spec, blocks, '--elegir', 'P9=a', '--escribir');
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /ERROR p-inexistente P9:/);
    assert.equal(fs.readFileSync(spec, 'utf8'), SPEC);
  });
});

test('row 5: a P without (recomendada) and without a choice gives sin-eleccion', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
    ]),
    finding(2, [option(2, 'a', '', [edit(1, 'reemplaza', 'El pago es manual.', 'El pago es automático.')])]),
  ]);
  const parsed = parseBlocks(blocks);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(codes(planEdits(SPEC, parsed, parseChoices(undefined))), ['sin-eleccion']);
  // the explicit choice resolves it
  assert.deepEqual(planEdits(SPEC, parsed, parseChoices('P2=a')).errors, []);
});

// ---- 6..9: anchors ---------------------------------------------------------------------------
test('row 6: an anchor that is not in the spec gives ancla-no-encontrada', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 99 días', 'otra cosa')])]),
  ]);
  const parsed = parseBlocks(blocks);
  assert.deepEqual(codes(planEdits(SPEC, parsed, parseChoices(undefined))), ['ancla-no-encontrada']);

  withDir((dir) => {
    const { spec, blocks: blocksPath, record } = setup(dir, SPEC, blocks);
    const result = run(spec, blocksPath, '--escribir');
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /ERROR ancla-no-encontrada P1-a:/);
    assert.equal(fs.readFileSync(spec, 'utf8'), SPEC);
    assert.equal(fs.existsSync(record), false);
  });
});

test('row 7: an anchor that appears twice gives ancla-repetida', () => {
  const doubled = ['# Spec', '', 'igual', 'otra cosa', 'igual', ''].join('\n');
  const blocks = blocksFile(doubled, [
    finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'igual', 'distinto')])]),
  ]);
  const parsed = parseBlocks(blocks);
  assert.deepEqual(codes(planEdits(doubled, parsed, parseChoices(undefined))), ['ancla-repetida']);

  withDir((dir) => {
    const { spec, blocks: blocksPath, record } = setup(dir, doubled, blocks);
    const result = run(spec, blocksPath, '--escribir');
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(fs.readFileSync(spec, 'utf8'), doubled);
    assert.equal(fs.existsSync(record), false);
  });
});

test('row 8: two chosen reemplaza edits over the same paragraph give ediciones-solapadas', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'El pago es manual.', 'El pago es por transferencia.')])]),
    finding(2, [option(2, 'a', '(recomendada)', [edit(1, 'reemplaza', 'El pago es manual.', 'El pago es con tarjeta.')])]),
  ]);
  const parsed = parseBlocks(blocks);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(codes(planEdits(SPEC, parsed, parseChoices(undefined))), ['ediciones-solapadas']);

  withDir((dir) => {
    const { spec, blocks: blocksPath } = setup(dir, SPEC, blocks);
    const result = run(spec, blocksPath, '--escribir');
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(fs.readFileSync(spec, 'utf8'), SPEC);
  });
});

test('row 9: an agrega-despues whose anchor stops in the middle of a line is an error', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'agrega-despues', 'La invitación vence', ' y no se puede extender.')]),
    ]),
  ]);
  const parsed = parseBlocks(blocks);
  assert.deepEqual(codes(planEdits(SPEC, parsed, parseChoices(undefined))), ['agrega-sin-fin-de-linea']);
  // the same addition anchored on a whole line goes through
  const ok = parseBlocks(
    blocksFile(SPEC, [finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- nada')])])]),
  );
  assert.deepEqual(planEdits(SPEC, ok, parseChoices(undefined)).errors, []);
});

// ---- 10..12: blocks file that does not fit the spec ------------------------------------------
test('row 10: a spec whose sha256 differs from the header gives spec-cambiado', () => {
  const changed = SPEC.replace('El pago es manual.', 'El pago es otro.');
  const parsed = parseBlocks(VENCE);
  assert.equal(parsed.specSha, sha(SPEC));
  assert.deepEqual(codes(planEdits(changed, parsed, parseChoices(undefined))), ['spec-cambiado']);

  withDir((dir) => {
    const { spec, blocks, record } = setup(dir, changed, VENCE);
    const result = run(spec, blocks, '--escribir');
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /ERROR spec-cambiado/);
    assert.equal(fs.readFileSync(spec, 'utf8'), changed);
    assert.equal(fs.existsSync(record), false);
  });
});

test('row 11: a ~~~text fence that never closes is formato', () => {
  const open = [
    '# Bloques — Invitaciones',
    '',
    `Spec: \`spec.md\` · sha256: \`${sha(SPEC)}\``,
    '',
    '## P1',
    '',
    '### P1-a (recomendada)',
    '',
    '#### Edición 1',
    'Modo: reemplaza',
    'Antes:',
    '~~~text',
    'vence en 7 días',
    '',
  ].join('\n');
  const parsed = parseBlocks(open);
  assert.ok(codes(parsed).includes('formato'));
  assert.match(detailOf(parsed, 'formato').join(' '), /sin cerrar/);
});

test('row 12: two (recomendada) options in the same P give dos-recomendadas', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
      option(1, 'b', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 3 días')]),
    ]),
  ]);
  const parsed = parseBlocks(blocks);
  assert.deepEqual(codes(parsed), ['dos-recomendadas']);
  assert.equal(parsed.findings.get('P1').get('a').recommended, true);
  assert.equal(parsed.findings.get('P1').get('b').recommended, true);
});

// ---- 13..14: the pasted text ----------------------------------------------------------------
test('row 13: a spec written in CRLF is applied and stays in CRLF', () => {
  const crlf = SPEC.split('\n').join(`${CR}\n`);
  withDir((dir) => {
    // the header sha is the one of the text without CR, so the same blocks fit
    const { spec, blocks, record } = setup(dir, crlf, VENCE);
    const done = run(spec, blocks, '--escribir');
    assert.equal(done.status, 0, done.stdout + done.stderr);
    const expected = SPEC.replace('vence en 7 días', 'vence en 30 días').split('\n').join(`${CR}\n`);
    assert.equal(fs.readFileSync(spec, 'utf8'), expected);
    assert.equal(JSON.parse(fs.readFileSync(record, 'utf8')).specShaAfter, sha(expected));
    // and --check is happy with it
    assert.equal(run('--check', spec, blocks).status, 0);
  });
});

test('row 14: a Después text that brings ``` inside is pasted as is', () => {
  const after = ['```js', 'const vence = 7;', '```'].join('\n');
  const blocks = blocksFile(SPEC, [
    finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'La invitación vence en 7 días.', after)])]),
  ]);
  const parsed = parseBlocks(blocks);
  assert.deepEqual(parsed.errors, []);
  const plan = planEdits(SPEC, parsed, parseChoices(undefined));
  assert.deepEqual(plan.errors, []);
  const result = applyEdits(SPEC, plan.edits);
  assert.equal(result, SPEC.replace('La invitación vence en 7 días.', after));
  assert.ok(result.includes('```js\nconst vence = 7;\n```'));
});

// ---- 15..18: --check and --escribir ---------------------------------------------------------
test('row 15: --check right after --escribir gives 0 errors', () => {
  withDir((dir) => {
    const { spec, blocks } = setup(dir, SPEC, VENCE);
    assert.equal(run(spec, blocks, '--escribir').status, 0);
    const clean = run('--check', spec, blocks);
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
    assert.match(clean.stdout, /0 errores/);
  });
});

test('row 16: --check after a manual edit gives spec-editado-a-mano', () => {
  const mod = { findings: parseBlocks(VENCE).findings };
  withDir((dir) => {
    const { spec, blocks, record } = setup(dir, SPEC, VENCE);
    assert.equal(run(spec, blocks, '--escribir').status, 0);
    const edited = `${fs.readFileSync(spec, 'utf8')}una línea a mano\n`;
    fs.writeFileSync(spec, edited);

    const dirty = run('--check', spec, blocks);
    assert.equal(dirty.status, 1, dirty.stdout + dirty.stderr);
    assert.match(dirty.stdout, /ERROR spec-editado-a-mano/);
    assert.deepEqual(codes(checkApplied(edited, mod, JSON.parse(fs.readFileSync(record, 'utf8')))), [
      'spec-editado-a-mano',
    ]);
  });
});

test('row 17: --check without the .aplicado.json gives sin-registro', () => {
  withDir((dir) => {
    const { spec, blocks, record } = setup(dir, SPEC, VENCE);
    assert.equal(fs.existsSync(record), false);
    const result = run('--check', spec, blocks);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /ERROR sin-registro/);
  });
});

test('row 18: --escribir with an anchor error leaves the spec and writes no record', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'no existe esto', 'da igual')])]),
  ]);
  withDir((dir) => {
    const { spec, blocks: blocksPath, record } = setup(dir, SPEC, blocks);
    const before = fs.statSync(spec).mtimeMs;
    const result = run(spec, blocksPath, '--escribir');
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(fs.readFileSync(spec, 'utf8'), SPEC);
    assert.equal(fs.statSync(spec).mtimeMs, before);
    assert.equal(fs.existsSync(record), false);
    // no temporary file is left behind either
    assert.deepEqual(fs.readdirSync(dir).sort(), ['spec.md', 'x.bloques.md']);
  });
});

// ---- 19..23: order of the applied edits -----------------------------------------------------
test('row 19: three edits in different places are all applied', () => {
  const spec = ['# Spec', '', '## A', 'uno', '', '## B', 'dos', '', '## C', 'tres', ''].join('\n');
  const blocks = blocksFile(spec, [
    finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'uno', 'UNO con una frase bastante más larga')])]),
    finding(2, [option(2, 'a', '(recomendada)', [edit(1, 'reemplaza', 'dos', 'DOS')])]),
    finding(3, [option(3, 'a', '(recomendada)', [edit(1, 'reemplaza', 'tres', 'TRES también más largo todavía')])]),
  ]);
  const parsed = parseBlocks(blocks);
  assert.deepEqual(parsed.errors, []);
  const plan = planEdits(spec, parsed, parseChoices(undefined));
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.edits.length, 3);
  assert.equal(
    applyEdits(spec, plan.edits),
    ['# Spec', '', '## A', 'UNO con una frase bastante más larga', '', '## B', 'DOS', '', '## C', 'TRES también más largo todavía', ''].join('\n'),
  );
});

test('row 20: the chosen (fuera de alcance) option adds its line under "## No incluye"', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
      option(1, 'c', '(fuera de alcance)', [edit(1, 'agrega-despues', '## No incluye', '- extender una invitación')]),
    ]),
  ]);
  const parsed = parseBlocks(blocks);
  assert.equal(parsed.findings.get('P1').get('c').outOfScope, true);
  const plan = planEdits(SPEC, parsed, parseChoices('P1=c'));
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.chosen, { P1: 'c' });
  // only the out-of-scope line lands; the recommended change is not applied
  assert.equal(
    applyEdits(SPEC, plan.edits),
    SPEC.replace('## No incluye\n', '## No incluye\n- extender una invitación\n'),
  );
});

test('row 21: two agrega-despues on "## No incluye" both land, the one of P1 on top', () => {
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
    // chosen in reverse on purpose: the order follows the number of the P
    const done = run(spec, blocksPath, '--elegir', 'P2=c,P1=c', '--escribir');
    assert.equal(done.status, 0, done.stdout + done.stderr);
    assert.equal(
      fs.readFileSync(spec, 'utf8'),
      SPEC.replace('## No incluye\n', '## No incluye\n- fuera de P1\n- fuera de P2\n'),
    );
  });
});

test('row 22: P10 and P2 on the same table header put P2 above P10', () => {
  const spec = [
    '# Spec',
    '',
    '## Definiciones',
    '| Concepto | Definición canónica |',
    '| --- | --- |',
    '| vence | 7 días |',
    '',
  ].join('\n');
  const header = '| Concepto | Definición canónica |\n| --- | --- |';
  const blocks = blocksFile(spec, [
    finding(10, [option(10, 'a', '(recomendada)', [edit(1, 'agrega-despues', header, '| cuota | la de P10 |')])]),
    finding(2, [option(2, 'a', '(recomendada)', [edit(1, 'agrega-despues', header, '| pago | la de P2 |')])]),
  ]);
  const parsed = parseBlocks(blocks);
  assert.deepEqual(parsed.errors, []);
  const plan = planEdits(spec, parsed, parseChoices(undefined));
  assert.deepEqual(plan.errors, []);
  assert.equal(
    applyEdits(spec, plan.edits),
    spec.replace(header, `${header}\n| pago | la de P2 |\n| cuota | la de P10 |`),
  );
});

test('row 23: a reemplaza whose Antes contains the anchor of an agrega-despues is solapada', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [
        edit(1, 'reemplaza', 'La invitación vence en 7 días.\nEl pago es manual.', 'Texto nuevo.'),
      ]),
    ]),
    finding(2, [
      option(2, 'a', '(recomendada)', [edit(1, 'agrega-despues', 'El pago es manual.', 'El pago lo confirma el trader.')]),
    ]),
  ]);
  const parsed = parseBlocks(blocks);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(codes(planEdits(SPEC, parsed, parseChoices(undefined))), ['ediciones-solapadas']);
});

// ---- 24..26: write failures, unreadable files, size -----------------------------------------
test('row 24: --escribir over a read-only spec exits 2 and writes no record', () => {
  withDir((dir) => {
    const { spec, blocks, record } = setup(dir, SPEC, VENCE);
    fs.chmodSync(spec, 0o444);
    try {
      const result = run(spec, blocks, '--escribir');
      assert.equal(result.status, 2, result.stdout + result.stderr);
      assert.match(result.stderr, /no se pudo escribir/);
      assert.equal(fs.readFileSync(spec, 'utf8'), SPEC);
      assert.equal(fs.existsSync(record), false);
    } finally {
      fs.chmodSync(spec, 0o666);
    }
  });
});

// --- Fix round 1 (I-1, I-2, I-a, M-2) ---
test('T1: a failed rename of the json restores the spec and names the json', () => {
  withDir((dir) => {
    const { spec, blocks, record } = setup(dir, SPEC, VENCE);
    // a directory with the name of the record makes the second rename fail everywhere
    fs.mkdirSync(record);
    const result = run(spec, blocks, '--escribir');
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.match(result.stderr, /no se pudo escribir/);
    assert.ok(result.stderr.includes(path.basename(record)), result.stderr);
    assert.equal(fs.readFileSync(spec, 'utf8'), SPEC);
    assert.equal(fs.statSync(record).isDirectory(), true);
    assert.deepEqual(fs.readdirSync(dir).filter((file) => file.endsWith('.tmp')), []);
  });
});

test('T1b: spec and blocks on different disks: --escribir writes both (no EXDEV)', () => {
  withDir((dir) => {
    // A rename between two volumes fails with EXDEV. The preload makes any rename between two
    // different folders fail the same way, so the test does not need a second disk.
    const preload = path.join(dir, 'exdev.mjs');
    fs.writeFileSync(
      preload,
      [
        "import fs from 'node:fs';",
        "import path from 'node:path';",
        'const real = fs.renameSync;',
        'fs.renameSync = (from, to) => {',
        '  if (path.dirname(path.resolve(from)) !== path.dirname(path.resolve(to))) {',
        "    throw Object.assign(new Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' });",
        '  }',
        '  return real(from, to);',
        '};',
        '',
      ].join('\n'),
    );
    const specDir = path.join(dir, 'disco-spec');
    const blocksDir = path.join(dir, 'disco-bloques');
    fs.mkdirSync(specDir);
    fs.mkdirSync(blocksDir);
    const spec = path.join(specDir, 'spec.md');
    const blocks = path.join(blocksDir, 'x.bloques.md');
    fs.writeFileSync(spec, SPEC);
    fs.writeFileSync(blocks, VENCE);
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, cliPath, spec, blocks, '--escribir'], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(fs.readFileSync(spec, 'utf8'), SPEC.replace('vence en 7 días', 'vence en 30 días'));
    assert.deepEqual(JSON.parse(fs.readFileSync(recordOf(blocks), 'utf8')).choices, { P1: 'a' });
    for (const folder of [specDir, blocksDir]) {
      assert.deepEqual(fs.readdirSync(folder).filter((file) => file.endsWith('.tmp')), []);
    }
  });
});

test('T2: the restored spec keeps its bytes, CRLF included', () => {
  const crlf = SPEC.split('\n').join(`${CR}\n`);
  withDir((dir) => {
    // VENCE fits the CRLF spec: its sha ignores CR
    const { spec, blocks, record } = setup(dir, crlf, VENCE);
    fs.mkdirSync(record);
    const result = run(spec, blocks, '--escribir');
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.equal(fs.readFileSync(spec, 'utf8'), crlf);
  });
});

test('T3: a malformed --elegir exits 2 and writes nothing', () => {
  const cases = ['p1=b', 'P1=b P2=c', 'P1:b', 'P1=', 'P1=bb', '', 'P1=b,', 'P1=b,basura'];
  for (const arg of cases) {
    withDir((dir) => {
      const { spec, blocks, record } = setup(dir, SPEC, VENCE);
      const result = run(spec, blocks, '--elegir', arg, '--escribir');
      const label = JSON.stringify(arg);
      assert.equal(result.status, 2, label + result.stdout + result.stderr);
      assert.match(result.stderr, /--elegir mal escrito/, label);
      assert.equal(fs.readFileSync(spec, 'utf8'), SPEC, label);
      assert.equal(fs.existsSync(record), false, label);
    });
  }
});

test('T4: --elegir=P1= exits 2 and writes nothing', () => {
  withDir((dir) => {
    const { spec, blocks, record } = setup(dir, SPEC, VENCE);
    const result = run(spec, blocks, '--elegir=P1=', '--escribir');
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.match(result.stderr, /--elegir mal escrito/);
    assert.equal(fs.readFileSync(spec, 'utf8'), SPEC);
    assert.equal(fs.existsSync(record), false);
  });
});

test('T4b: an empty --elegir= exits 2 and writes nothing', () => {
  withDir((dir) => {
    const { spec, blocks, record } = setup(dir, SPEC, VENCE);
    const result = run(spec, blocks, '--elegir=', '--escribir');
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.match(result.stderr, /mal escrito/);
    assert.equal(fs.readFileSync(spec, 'utf8'), SPEC);
    assert.equal(fs.existsSync(record), false);
  });
});

test('T5: --elegir without a value does not swallow the next flag', () => {
  for (const args of [['--elegir', '--escribir'], ['--escribir', '--elegir']]) {
    withDir((dir) => {
      const { spec, blocks, record } = setup(dir, SPEC, VENCE);
      const result = run(spec, blocks, ...args);
      const label = JSON.stringify(args);
      assert.equal(result.status, 2, label + result.stdout + result.stderr);
      assert.match(result.stderr, /--elegir mal escrito/, label);
      assert.equal(fs.readFileSync(spec, 'utf8'), SPEC, label);
      assert.equal(fs.existsSync(record), false, label);
    });
  }
});

test('T6: spaces and an upper-case letter still count as a choice', () => {
  withDir((dir) => {
    const { spec, blocks } = setup(dir, SPEC, VENCE);
    const result = run(spec, blocks, '--elegir', ' P1 = B ', '--escribir');
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(fs.readFileSync(spec, 'utf8'), /vence en 3 días/);
  });
});

test('T7: a repeated --elegir or a repeated P exits 2 and writes nothing', () => {
  const cases = [
    ['--elegir', 'P1=b', '--elegir', 'P1=b'],
    ['--elegir=P1=b', '--elegir=P1=b'],
    ['--elegir', 'P1=b,P1=a'],
  ];
  for (const [index, args] of cases.entries()) {
    withDir((dir) => {
      const { spec, blocks, record } = setup(dir, SPEC, VENCE);
      const result = run(spec, blocks, ...args, '--escribir');
      const label = JSON.stringify(args);
      assert.equal(result.status, 2, label + result.stdout + result.stderr);
      assert.match(result.stderr, index < 2 ? /una sola vez/ : /mal escrito/, label);
      assert.equal(fs.readFileSync(spec, 'utf8'), SPEC, label);
      assert.equal(fs.existsSync(record), false, label);
    });
  }
});

// --- Fix round 2 (I-2 repeated: arguments the CLI does not know) ---
test('T8: an argument the CLI does not know exits 2 and writes nothing', () => {
  const cases = [
    ['--elegir', 'P1=b', 'P2=c', '--escribir'],
    ['--elegri', 'P1=b', '--escribir'],
    ['—elegir', 'P1=b', '--escribir'],
    ['otro.md', '--escribir'],
  ];
  for (const extra of cases) {
    withDir((dir) => {
      const { spec, blocks, record } = setup(dir, SPEC, VENCE);
      const result = run(spec, blocks, ...extra);
      const label = JSON.stringify(extra);
      assert.equal(result.status, 2, label + result.stdout + result.stderr);
      assert.match(result.stderr, /^uso: /m, label);
      assert.equal(fs.readFileSync(spec, 'utf8'), SPEC, label);
      assert.equal(fs.existsSync(record), false, label);
    });
  }
});

test('T9: --check with a third path, and a single path, exit 2', () => {
  withDir((dir) => {
    const { spec, blocks } = setup(dir, SPEC, VENCE);
    assert.equal(run(spec, blocks, '--escribir').status, 0);
    const result = run('--check', spec, blocks, 'otro.md');
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.match(result.stderr, /^uso: /m);
    const single = run(spec);
    assert.equal(single.status, 2, single.stdout + single.stderr);
    assert.match(single.stderr, /^uso: /m);
  });
});

test('row 25: a spec or a blocks file that does not exist exits 2 with "no se pudo leer"', () => {
  withDir((dir) => {
    const { spec, blocks } = setup(dir, SPEC, VENCE);
    const missing = path.join(dir, 'no-existe.md');

    const noSpec = run(missing, blocks);
    assert.equal(noSpec.status, 2, noSpec.stdout + noSpec.stderr);
    assert.match(noSpec.stderr, new RegExp(`no se pudo leer ${missing.replace(/\\/g, '\\\\')}`));

    const noBlocks = run(spec, missing);
    assert.equal(noBlocks.status, 2, noBlocks.stdout + noBlocks.stderr);
    assert.match(noBlocks.stderr, /no se pudo leer/);

    // an unreadable directory is the same exit
    const asDir = run(dir, blocks);
    assert.equal(asDir.status, 2, asDir.stdout + asDir.stderr);
    assert.match(asDir.stderr, /no se pudo leer/);
  });
});

test('row 26: a 5000-line spec with 200 chosen edits finishes in under one second', () => {
  const lines = ['# Spec', ''];
  for (let i = 1; i <= 5000; i++) lines.push(`Línea ${i} del spec revisado.`);
  const spec = lines.join('\n');

  const findings = [];
  for (let p = 1; p <= 200; p++) {
    const anchor = `Línea ${p * 25} del spec revisado.`;
    findings.push(
      finding(p, [option(p, 'a', '(recomendada)', [edit(1, 'reemplaza', anchor, `Línea ${p * 25} cambiada.`)])]),
    );
  }

  const started = Date.now();
  const parsed = parseBlocks(blocksFile(spec, findings));
  assert.deepEqual(parsed.errors, []);
  const plan = planEdits(spec, parsed, parseChoices(undefined));
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.edits.length, 200);
  const result = applyEdits(spec, plan.edits);
  const elapsed = Date.now() - started;

  assert.ok(elapsed < 1000, `tardó ${elapsed} ms`);
  assert.ok(result.includes('Línea 5000 cambiada.'));
  assert.ok(result.includes('Línea 25 cambiada.'));
  assert.ok(!result.includes('Línea 25 del spec revisado.'));
});

// ---- the rest of the format -----------------------------------------------------------------
test('an option without edits, a missing header and an unknown mode are formato', () => {
  const empty = blocksFile(SPEC, [finding(1, [option(1, 'a', '(recomendada)', [])])]);
  assert.deepEqual(codes(parseBlocks(empty)), ['bloque-sin-ediciones']);

  const noHeader = `# Bloques\n\n## P1\n\n${option(1, 'a', '(recomendada)', [
    edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días'),
  ])}`;
  assert.ok(codes(parseBlocks(noHeader)).includes('formato'));

  const badMode = blocksFile(SPEC, [
    finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'borra', 'vence en 7 días', 'nada')])]),
  ]);
  assert.ok(codes(parseBlocks(badMode)).includes('formato'));
});

test('parseChoices reads the letters and ignores what is not a pair', () => {
  assert.deepEqual([...parseChoices('P1=b,P3=C')], [['P1', 'b'], ['P3', 'c']]);
  assert.deepEqual([...parseChoices('P1=b, basura, P2=z')], [['P1', 'b'], ['P2', 'z']]);
  assert.deepEqual([...parseChoices(' P1 = b , P2=c ')], [['P1', 'b'], ['P2', 'c']]);
  assert.deepEqual([...parseChoices('P1=bb,P2,P3=')], []);
  assert.equal(parseChoices(undefined).size, 0);
});

test('sha256Lf ignores CR and the dry run reports the mode of each edit', () => {
  assert.equal(sha256Lf('a\r\nb\r\n'), sha256Lf('a\nb\n'));
  const blocks = blocksFile(SPEC, [
    finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')])]),
    finding(2, [option(2, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- nada nuevo')])]),
  ]);
  withDir((dir) => {
    const { spec, blocks: blocksPath } = setup(dir, SPEC, blocks);
    const dry = run(spec, blocksPath);
    assert.equal(dry.status, 0, dry.stdout + dry.stderr);
    assert.deepEqual(dry.stdout.split('\n').filter((l) => /^P\d-/.test(l)), [
      'P1-a edición 1: reemplaza en la línea 4',
      'P2-a edición 1: agrega-despues en la línea 7',
    ]);
  });
});

test('the record of the application keeps the three fields and the choices used', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
      option(1, 'b', '', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 3 días')]),
    ]),
  ]);
  withDir((dir) => {
    const { spec, blocks: blocksPath, record } = setup(dir, SPEC, blocks);
    const done = run(spec, blocksPath, '--elegir', 'P1=b', '--escribir');
    assert.equal(done.status, 0, done.stdout + done.stderr);
    const after = SPEC.replace('vence en 7 días', 'vence en 3 días');
    assert.deepEqual(JSON.parse(fs.readFileSync(record, 'utf8')), {
      specShaBefore: sha(SPEC),
      specShaAfter: sha(after),
      choices: { P1: 'b' },
    });
  });
});

// ---- the tolerance and the strictness of every parser of the format --------------------------
const blocksWithHeader = (header, findings) =>
  `# Bloques — Invitaciones\n\n${header}\n\n${findings.join('\n')}`;

const ONE_EDIT = [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')])];

test('the Spec header takes irregular whitespace, an upper-case sha and a path with spaces', () => {
  const header = `Spec:\t\`docs/spec ronda 4.md\`   ·   sha256:  \`${sha(SPEC).toUpperCase()}\`   `;
  const parsed = parseBlocks(blocksWithHeader(header, ONE_EDIT));
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.specPath, 'docs/spec ronda 4.md');
  assert.equal(parsed.specSha, sha(SPEC));
  // the sha of the header is the one of this spec, so the plan does not call it changed
  assert.deepEqual(planEdits(SPEC, parsed, parseChoices(undefined)).errors, []);
});

test('a Spec header that is not one whole line with a 64-hex sha is formato', () => {
  const hex = sha(SPEC);
  const cases = {
    prefixed: `De Spec: \`spec.md\` · sha256: \`${hex}\``,
    quoted: `> Spec: \`spec.md\` · sha256: \`${hex}\``,
    trailing: `Spec: \`spec.md\` · sha256: \`${hex}\` (revisado)`,
    short: `Spec: \`spec.md\` · sha256: \`${hex.slice(1)}\``,
    long: `Spec: \`spec.md\` · sha256: \`${hex}0\``,
    notHex: `Spec: \`spec.md\` · sha256: \`${'z'.repeat(64)}\``,
  };
  for (const [name, header] of Object.entries(cases)) {
    assert.deepEqual(codes(parseBlocks(blocksWithHeader(header, ONE_EDIT))), ['formato'], name);
  }
});

test('a finding heading closes the option only when it is exactly "## P<n>" on its own line', () => {
  const inside = [
    edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días'),
    '> ## P9',
    '## P9 — Datos incorrectos',
    '  ## P8',
    '##P7',
    edit(2, 'agrega-despues', '## No incluye', '- nada nuevo'),
  ];
  const parsed = parseBlocks(blocksFile(SPEC, [finding(1, [option(1, 'a', '(recomendada)', inside)])]));
  assert.deepEqual(parsed.errors, []);
  const optionA = parsed.findings.get('P1').get('a');
  assert.deepEqual(optionA.edits.map((e) => e.number), [1, 2]);
  assert.equal(
    applyEdits(SPEC, planEdits(SPEC, parsed, parseChoices(undefined)).edits),
    SPEC.replace('vence en 7 días', 'vence en 30 días').replace('## No incluye\n', '## No incluye\n- nada nuevo\n'),
  );
});

test('a "## P2" with extra spaces, and a two-digit "## P10" with trailing spaces, both close the option', () => {
  for (const heading of ['##   P2', '## P10', '## P10   ']) {
    const inside = [
      edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días'),
      heading,
      edit(1, 'reemplaza', 'El pago es manual.', 'El pago es automático.'),
    ];
    const parsed = parseBlocks(blocksFile(SPEC, [finding(1, [option(1, 'a', '(recomendada)', inside)])]));
    assert.ok(codes(parsed).includes('formato'), heading);
    assert.match(detailOf(parsed, 'formato').join(' | '), /edición fuera de una opción/, heading);
  }
});

test('option headings take extra spaces, an upper-case letter and the tag of the option', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'A', '(Recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
      `###    P1-b\n\n${edit(1, 'reemplaza', 'vence en 7 días', 'vence en 3 días')}`,
      `### P1-c ( FUERA DE ALCANCE )\n\n${edit(1, 'agrega-despues', '## No incluye', '- extender')}`,
    ]),
  ]);
  const parsed = parseBlocks(blocks);
  assert.deepEqual(parsed.errors, []);
  const p1 = parsed.findings.get('P1');
  assert.deepEqual([...p1.keys()], ['a', 'b', 'c']);
  assert.deepEqual(
    [p1.get('a').recommended, p1.get('b').recommended, p1.get('c').recommended],
    [true, false, false],
  );
  assert.deepEqual([p1.get('a').outOfScope, p1.get('c').outOfScope], [false, true]);
  // the letter of the heading is read in lower case, the same one --elegir takes
  assert.deepEqual(planEdits(SPEC, parsed, parseChoices('P1=b')).chosen, { P1: 'b' });
});

test('an option heading quoted, inline or with more letters after the dash creates no option', () => {
  const inside = [
    option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
    '> ### P1-b',
    'texto ### P1-c',
    '### P1-xx',
    '### P1-1 (recomendada)',
  ];
  const parsed = parseBlocks(blocksFile(SPEC, [finding(1, inside)]));
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual([...parsed.findings.get('P1').keys()], ['a']);
});

test('edition headings take the accent, any case, extra spaces and a two-digit number', () => {
  const ten = [
    '####   EDICIÓN   10   ',
    'Modo: reemplaza',
    'Antes:',
    '~~~text',
    'El pago es manual.',
    '~~~',
    'Después:',
    '~~~text',
    'El pago es automático.',
    '~~~',
    '',
  ].join('\n');
  const parsed = parseBlocks(
    blocksFile(SPEC, [
      finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días'), ten])]),
    ]),
  );
  assert.deepEqual(parsed.errors, []);
  const edits = parsed.findings.get('P1').get('a').edits;
  assert.deepEqual(edits.map((e) => e.number), [1, 10]);
  assert.deepEqual(edits.map((e) => e.mode), ['reemplaza', 'reemplaza']);
});

test('a quoted, glued or titled edition heading opens no edition', () => {
  const parsed = parseBlocks(
    blocksFile(SPEC, [
      finding(1, [
        option(1, 'a', '(recomendada)', [
          edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días'),
          '> #### Edición 2',
          '#### Edición 9 bis',
          '####Edición 5',
        ]),
      ]),
    ]),
  );
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.findings.get('P1').get('a').edits.length, 1);
});

test('the Modo line takes no space after the colon, trailing spaces, and ignores a quoted one', () => {
  const one = edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días').replace(
    'Modo: reemplaza',
    'Modo:reemplaza',
  );
  const two = edit(2, 'reemplaza', 'El pago es manual.', 'El pago es automático.')
    .replace('Modo: reemplaza', 'Modo: reemplaza   ')
    .replace('Antes:', '> Modo: agrega-despues\nAntes:');
  const parsed = parseBlocks(blocksFile(SPEC, [finding(1, [option(1, 'a', '(recomendada)', [one, two])])]));
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(
    parsed.findings.get('P1').get('a').edits.map((e) => e.mode),
    ['reemplaza', 'reemplaza'],
  );
  const plan = planEdits(SPEC, parsed, parseChoices(undefined));
  assert.deepEqual(plan.errors, []);
  assert.equal(
    applyEdits(SPEC, plan.edits),
    SPEC.replace('vence en 7 días', 'vence en 30 días').replace('El pago es manual.', 'El pago es automático.'),
  );
});

test('Antes and Después take any case and a line with text after the colon is no anchor', () => {
  const raw = [
    '#### Edición 1',
    'Modo: reemplaza',
    'ANTES: ver §C1',
    '> ANTES:',
    'ANTES:',
    '~~~text',
    'vence en 7 días',
    '~~~',
    'DESPUÉS: ver §C1',
    '> DESPUÉS:',
    'DESPUÉS:',
    '~~~text',
    'vence en 30 días',
    '~~~',
    '',
  ].join('\n');
  const parsed = parseBlocks(blocksFile(SPEC, [finding(1, [option(1, 'a', '(recomendada)', [raw])])]));
  assert.deepEqual(parsed.errors, []);
  const [only] = parsed.findings.get('P1').get('a').edits;
  assert.equal(only.before, 'vence en 7 días');
  assert.equal(only.after, 'vence en 30 días');
});

test('a fence opens only with ~~~text and closes only with a line that is exactly ~~~', () => {
  const raw = [
    '#### Edición 1',
    'Modo: reemplaza',
    'Antes:',
    '~~~text   ',
    'vence en 7 días',
    '~~~',
    'Después:',
    '~~~text',
    'antes',
    '~~~ ',
    'después',
    '~~~',
    '',
  ].join('\n');
  const parsed = parseBlocks(blocksFile(SPEC, [finding(1, [option(1, 'a', '(recomendada)', [raw])])]));
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.findings.get('P1').get('a').edits[0].after, ['antes', '~~~ ', 'después'].join('\n'));

  // ~~~js is not the fence of an anchor
  const other = ['#### Edición 1', 'Modo: reemplaza', 'Antes:', '~~~js', 'vence en 7 días', '~~~', ''].join('\n');
  const broken = parseBlocks(blocksFile(SPEC, [finding(1, [option(1, 'a', '(recomendada)', [other])])]));
  assert.match(detailOf(broken, 'formato').join(' | '), /sin la valla ~~~text/);

  // an indented ~~~text and a ~~~texto after the colon open nothing
  for (const notAFence of ['  ~~~text', '~~~texto']) {
    const bad = [
      '#### Edición 1',
      'Modo: reemplaza',
      'Antes:',
      notAFence,
      'vence en 7 días',
      '~~~',
      'Después:',
      '~~~text',
      'vence en 30 días',
      '~~~',
      '',
    ].join('\n');
    const parsed = parseBlocks(blocksFile(SPEC, [finding(1, [option(1, 'a', '(recomendada)', [bad])])]));
    assert.match(detailOf(parsed, 'formato').join(' | '), /sin la valla ~~~text/, notAFence);
  }
});

test('an edition without Modo is formato, not a silent replacement', () => {
  const raw = [
    '#### Edición 1',
    'Antes:',
    '~~~text',
    'vence en 7 días',
    '~~~',
    'Después:',
    '~~~text',
    'vence en 30 días',
    '~~~',
    '',
  ].join('\n');
  const parsed = parseBlocks(blocksFile(SPEC, [finding(1, [option(1, 'a', '(recomendada)', [raw])])]));
  assert.deepEqual(codes(parsed), ['formato']);
  assert.match(detailOf(parsed, 'formato').join(' | '), /no tiene "Modo:"/);
});

test('an anchor that is not in the spec is quoted flat and cut at 60 characters', () => {
  const long = `No existe ${'palabra '.repeat(20)}fin`;
  const flat = 'No  existe\n\nnada\tdistinto';
  const blocks = blocksFile(SPEC, [
    finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', long, 'x')])]),
    finding(2, [option(2, 'a', '(recomendada)', [edit(1, 'reemplaza', flat, 'y')])]),
  ]);
  const details = detailOf(planEdits(SPEC, parseBlocks(blocks), parseChoices(undefined)), 'ancla-no-encontrada');
  assert.equal(details.length, 2);
  const cut = /"(.*)" no está/.exec(details[0])[1];
  assert.equal(cut.length, 61);
  assert.ok(cut.endsWith('…'));
  assert.equal(/"(.*)" no está/.exec(details[1])[1], 'No existe nada distinto');
});

test('checkApplied reports no-aplicado and opcion-inexistente from the record', () => {
  const blocks = parseBlocks(VENCE);
  const base = { specShaBefore: sha(SPEC), specShaAfter: sha(SPEC) };

  assert.deepEqual(codes(checkApplied(SPEC, blocks, { ...base, choices: { P1: 'b' } })), ['no-aplicado']);
  assert.deepEqual(codes(checkApplied(SPEC, blocks, { ...base, choices: { P1: 'z' } })), ['opcion-inexistente']);
  assert.deepEqual(checkApplied(SPEC, blocks, base).errors, []);
  assert.deepEqual(codes(checkApplied(SPEC, blocks, null)), ['sin-registro']);
});

test('two additions of the same option land in the order of their editions, not of the file', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [
        edit(2, 'agrega-despues', '## No incluye', '- segundo'),
        edit(1, 'agrega-despues', '## No incluye', '- primero'),
      ]),
    ]),
  ]);
  const parsed = parseBlocks(blocks);
  assert.deepEqual(parsed.errors, []);
  const plan = planEdits(SPEC, parsed, parseChoices(undefined));
  assert.deepEqual(plan.errors, []);
  assert.equal(applyEdits(SPEC, plan.edits), SPEC.replace('## No incluye\n', '## No incluye\n- primero\n- segundo\n'));
});

test('the first Spec header of the file wins', () => {
  const text = [
    '# Bloques',
    '',
    `Spec: \`spec.md\` · sha256: \`${sha(SPEC)}\``,
    '',
    `Spec: \`otro.md\` · sha256: \`${sha(`${SPEC}otra`)}\``,
    '',
    ...ONE_EDIT,
  ].join('\n');
  const parsed = parseBlocks(text);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.specPath, 'spec.md');
  assert.equal(parsed.specSha, sha(SPEC));
});

test('two reemplaza whose anchors touch give ediciones-solapadas', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'La invitación vence en 7 días.', 'Uno')])]),
    finding(2, [option(2, 'a', '(recomendada)', [edit(1, 'reemplaza', '\nEl pago es manual.', 'Dos')])]),
  ]);
  const parsed = parseBlocks(blocks);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(codes(planEdits(SPEC, parsed, parseChoices(undefined))), ['ediciones-solapadas']);

  // the same pair with the Ps the other way round: the first of the list ends where the second starts
  const swapped = blocksFile(SPEC, [
    finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', '\nEl pago es manual.', 'Dos')])]),
    finding(2, [option(2, 'a', '(recomendada)', [edit(1, 'reemplaza', 'La invitación vence en 7 días.', 'Uno')])]),
  ]);
  assert.deepEqual(codes(planEdits(SPEC, parseBlocks(swapped), parseChoices(undefined))), ['ediciones-solapadas']);
});

test('a stray CR does not turn the whole spec into CRLF', () => {
  const stray = ['# Spec', '', '## Reglas\rLa invitación vence en 7 días.', ''].join('\n');
  const blocks = blocksFile(stray, [
    finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')])]),
  ]);
  withDir((dir) => {
    const { spec, blocks: blocksPath } = setup(dir, stray, blocks);
    const done = run(spec, blocksPath, '--escribir');
    assert.equal(done.status, 0, done.stdout + done.stderr);
    const written = fs.readFileSync(spec, 'utf8');
    assert.equal(written.includes(CR), false);
    assert.match(written, /vence en 30 días/);
  });
});

test('an addition hangs from the last line without newline and from an anchor that ends in one', () => {
  // the last line of the spec has no newline: the addition may still hang from it
  const noEol = ['# Spec', '', '## Reglas', 'vence en 7 días.'].join('\n');
  const parsed = parseBlocks(
    blocksFile(noEol, [
      finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'agrega-despues', 'vence en 7 días.', '- y no se extiende')])]),
    ]),
  );
  assert.deepEqual(parsed.errors, []);
  const plan = planEdits(noEol, parsed, parseChoices(undefined));
  assert.deepEqual(plan.errors, []);
  assert.equal(applyEdits(noEol, plan.edits), `${noEol}\n- y no se extiende`);

  // an anchor that keeps its own newline ends at a line end too, and the next line stays whole
  const withNewline = blocksFile(SPEC, [
    finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye\n', '- otra cosa')])]),
  ]);
  const plan2 = planEdits(SPEC, parseBlocks(withNewline), parseChoices(undefined));
  assert.deepEqual(plan2.errors, []);
  assert.equal(applyEdits(SPEC, plan2.edits), SPEC.replace('## No incluye\n', '## No incluye\n- otra cosa\n'));
});

test('the dry run counts lines from one', () => {
  const spec = 'vence en 7 días.\nsegunda línea\n';
  const blocks = blocksFile(spec, [
    finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')])]),
  ]);
  withDir((dir) => {
    const { spec: specPath, blocks: blocksPath } = setup(dir, spec, blocks);
    const dry = run(specPath, blocksPath);
    assert.equal(dry.status, 0, dry.stdout + dry.stderr);
    assert.deepEqual(dry.stdout.split('\n').filter((l) => l.startsWith('P1-')), [
      'P1-a edición 1: reemplaza en la línea 1',
    ]);
  });
});

test('the CLI takes --elegir=, exits 2 on a broken record and on no arguments, 1 on block errors', () => {
  withDir((dir) => {
    const { spec, blocks: blocksPath, record } = setup(dir, SPEC, VENCE);
    const eq = run(spec, blocksPath, '--elegir=P1=b', '--escribir');
    assert.equal(eq.status, 0, eq.stdout + eq.stderr);
    assert.equal(fs.readFileSync(spec, 'utf8'), SPEC.replace('vence en 7 días', 'vence en 3 días'));
    assert.deepEqual(JSON.parse(fs.readFileSync(record, 'utf8')).choices, { P1: 'b' });
  });

  // a record that is not json is a usage error, not a finding
  withDir((dir) => {
    const { spec, blocks, record } = setup(dir, SPEC, VENCE);
    fs.writeFileSync(record, '{no es json');
    const bad = run('--check', spec, blocks);
    assert.equal(bad.status, 2, bad.stdout + bad.stderr);
    assert.match(bad.stderr, /no se pudo leer/);
  });

  // the errors of the blocks file fail --check as well
  withDir((dir) => {
    const broken = blocksFile(SPEC, [finding(1, [option(1, 'a', '(recomendada)', [])])]);
    const { spec, blocks } = setup(dir, SPEC, broken);
    const result = run('--check', spec, blocks);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /ERROR bloque-sin-ediciones/);
  });

  // a blocks file with errors is not applied either
  withDir((dir) => {
    const broken = blocksFile(SPEC, [
      finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')])]),
      finding(2, [option(2, 'a', '(recomendada)', [])]),
    ]);
    const { spec, blocks, record } = setup(dir, SPEC, broken);
    const result = run(spec, blocks, '--escribir');
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /ERROR bloque-sin-ediciones P2-a/);
    assert.equal(fs.readFileSync(spec, 'utf8'), SPEC);
    assert.equal(fs.existsSync(record), false);
  });

  const usage = run();
  assert.equal(usage.status, 2, usage.stdout + usage.stderr);
  assert.match(usage.stderr, /uso: node aplicar-bloques\.mjs/);
});

// ---- --probar: every option, the letters of the walkthrough and check-estados in memory -------
// A spec with one machine that passes check-estados on its own.
const MACHINE_SPEC = [
  '# Spec',
  '',
  '## Máquinas de estado',
  '',
  '### M1 — Invitación',
  'Estados: pendiente, aceptada*',
  'Inicial: pendiente',
  'Eventos fijos que no aplican: Falla (x); Se corta (x); Reintentos agotados (x); Máquina perdida (x); '
    + 'Pausa o cuota (x); Volver atrás (x); Vuelta atrás falla (x); Llega dos veces (x); Fuera de orden (x)',
  '',
  '| Estado \\ Evento | Aceptar | Termina bien |',
  '| --- | --- | --- |',
  '| pendiente | → aceptada · entra al grupo · §C2 "entra" | imposible: no hay operación |',
  '',
  '## No incluye',
  '- nada más',
  '',
].join('\n');

const questions = (...items) => ['# Recorrido — X', '', '## Preguntas', '', ...items, '', '## Bordes', '', 'Ninguno.', ''].join('\n');
const question = (p, ...answers) => [`**P${p} — ¿Qué pasa?**`, ...answers.map((a) => `- ${a} → algo`)].join('\n');

const setupProbe = (dir, specText, blocksText, recorridoText) => {
  const files = setup(dir, specText, blocksText);
  const recorrido = path.join(dir, 'recorrido-x.md');
  fs.writeFileSync(recorrido, recorridoText);
  return { ...files, recorrido };
};

// Runs --probar and proves it wrote nothing: the spec keeps its bytes and no record appears.
const probeCli = (dir, specText, blocksText, recorridoText, ...extra) => {
  const files = setupProbe(dir, specText, blocksText, recorridoText);
  const result = run('--probar', files.spec, files.blocks, files.recorrido, ...extra);
  assert.equal(fs.readFileSync(files.spec, 'utf8'), specText);
  assert.equal(fs.existsSync(files.record), false);
  return result;
};

const errorLines = (stdout) => stdout.split('\n').filter((line) => line.startsWith('ERROR '));

test('probar (a): letters of Preguntas that do not match the blocks give letras-desalineadas, while --elegir pastes the wrong text with exit 0', () => {
  // The user reads b) = out of scope; the block b is another rule, the out-of-scope one is c.
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
      option(1, 'b', '', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 3 días')]),
      option(1, 'c', '(fuera de alcance)', [edit(1, 'agrega-despues', '## No incluye', '- el vencimiento')]),
    ]),
  ]);
  const recorrido = questions(question(1, 'a) 30 días', 'b) Fuera de alcance'));
  withDir((dir) => {
    const { spec, blocks: blocksPath } = setupProbe(dir, SPEC, blocks, recorrido);
    const wrong = run(spec, blocksPath, '--elegir', 'P1=b', '--escribir');
    assert.equal(wrong.status, 0);
    assert.match(fs.readFileSync(spec, 'utf8'), /vence en 3 días/);
  });
  withDir((dir) => {
    const result = probeCli(dir, SPEC, blocks, recorrido);
    assert.equal(result.status, 1);
    assert.deepEqual(errorLines(result.stdout), ['ERROR letras-desalineadas P1: Preguntas: a, b · bloques: a, b, c']);
  });
});

test('probar (a): same letters but the out-of-scope one on another letter gives fuera-de-alcance-desalineada both ways', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
      option(1, 'b', '', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 3 días')]),
      option(1, 'c', '(fuera de alcance)', [edit(1, 'agrega-despues', '## No incluye', '- el vencimiento')]),
    ]),
  ]);
  const recorrido = questions(question(1, 'a) 30 días', 'b) fuera de alcance', 'c) 3 días'));
  withDir((dir) => {
    const result = probeCli(dir, SPEC, blocks, recorrido);
    assert.equal(result.status, 1);
    assert.deepEqual(errorLines(result.stdout), [
      'ERROR fuera-de-alcance-desalineada P1-b: en Preguntas es "Fuera de alcance" y el bloque no lleva (fuera de alcance)',
      'ERROR fuera-de-alcance-desalineada P1-c: el bloque lleva (fuera de alcance) y en Preguntas no lo es',
    ]);
  });
});

test('probar (b): an anchor broken in an option that is not the recommended one fails, while the dry run says 0', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
      option(1, 'b', '', [edit(1, 'reemplaza', 'vence en 8 días', 'vence en 3 días')]),
    ]),
  ]);
  const recorrido = questions(question(1, 'a) 30 días', 'b) 3 días'));
  withDir((dir) => {
    const { spec, blocks: blocksPath } = setupProbe(dir, SPEC, blocks, recorrido);
    assert.equal(run(spec, blocksPath).status, 0);
  });
  withDir((dir) => {
    const result = probeCli(dir, SPEC, blocks, recorrido);
    assert.equal(result.status, 1);
    assert.deepEqual(errorLines(result.stdout), ['ERROR ancla-no-encontrada P1-b: "vence en 8 días" no está en el spec']);
    assert.match(result.stdout, /^2 combinaciones probadas · sin check-estados \(el spec no sale en 0 solo\) · 1 errores$/m);
  });
});

test('probar (c): a recommended cell that check-estados rejects only once pasted fails before asking', () => {
  const blocks = blocksFile(MACHINE_SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', '→ aceptada · entra al grupo', '→ perdida · entra al grupo')]),
      option(1, 'b', '(fuera de alcance)', [edit(1, 'agrega-despues', '## No incluye', '- aceptar')]),
    ]),
  ]);
  const recorrido = questions(question(1, 'a) Se pierde', 'b) Fuera de alcance'));
  withDir((dir) => {
    const files = setupProbe(dir, MACHINE_SPEC, blocks, recorrido);
    const estados = spawnSync(process.execPath, [fileURLToPath(new URL('./check-estados.mjs', import.meta.url)), files.spec], { encoding: 'utf8' });
    assert.equal(estados.status, 0, estados.stdout);
    assert.equal(run(files.spec, files.blocks).status, 0);
  });
  withDir((dir) => {
    const result = probeCli(dir, MACHINE_SPEC, blocks, recorrido);
    assert.equal(result.status, 1);
    assert.deepEqual(errorLines(result.stdout), [
      'ERROR estados-tras-aplicar recomendadas: estado-desconocido M1: pendiente × Aceptar → perdida',
      'ERROR estados-tras-aplicar recomendadas: estado-trampa M1: pendiente',
      'ERROR estados-tras-aplicar recomendadas: inalcanzable M1: aceptada',
    ]);
    assert.match(result.stdout, /^2 combinaciones probadas · check-estados en cada una · 3 errores$/m);
  });
});

test('probar (c): the cell of a non-recommended option is checked too, labelled with its option', () => {
  const blocks = blocksFile(MACHINE_SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- aceptar dos veces')]),
      option(1, 'b', '', [edit(1, 'reemplaza', 'imposible: no hay operación', '')]),
    ]),
  ]);
  withDir((dir) => {
    const result = probeCli(dir, MACHINE_SPEC, blocks, questions(question(1, 'a) Nada', 'b) Vaciar')));
    assert.equal(result.status, 1);
    assert.deepEqual(errorLines(result.stdout), ['ERROR estados-tras-aplicar P1-b: celda-vacia M1: pendiente × Termina bien']);
  });
});

test('probar: clean blocks exit 0, write nothing and say how many combinations ran', () => {
  const blocks = blocksFile(MACHINE_SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'entra al grupo', 'entra al grupo y lo ve')]),
      option(1, 'b', '', [edit(1, 'reemplaza', 'entra al grupo', 'entra al grupo con un clic')]),
      option(1, 'c', '(fuera de alcance)', [edit(1, 'agrega-despues', '## No incluye', '- aceptar')]),
    ]),
    finding(2, [option(2, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- invitar a varios')])]),
  ]);
  const recorrido = questions(question(1, 'a) Lo ve', 'b) Con un clic', 'c) Fuera de alcance → pasa a "No incluye"'));
  withDir((dir) => {
    const result = probeCli(dir, MACHINE_SPEC, blocks, recorrido);
    assert.equal(result.status, 0, result.stdout);
    assert.equal(result.stdout, '3 combinaciones probadas · check-estados en cada una · 0 errores\n');
  });
});

test('probar: an option that crosses the recommended one of another P gives ediciones-solapadas', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
      option(1, 'b', '', [edit(1, 'reemplaza', 'El pago es manual.', 'El pago es automático.')]),
    ]),
    finding(2, [option(2, 'a', '(recomendada)', [edit(1, 'reemplaza', 'pago es manual', 'pago es por tarjeta')])]),
  ]);
  withDir((dir) => {
    const result = probeCli(dir, SPEC, blocks, questions(question(1, 'a) 30 días', 'b) Automático')));
    assert.equal(result.status, 1);
    assert.deepEqual(errorLines(result.stdout), ['ERROR ediciones-solapadas P1-b: se cruza con P2-a']);
  });
});

test('probar: the recommended option has to be a, and a question without blocks is reported', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 3 días')]),
      option(1, 'b', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
    ]),
  ]);
  withDir((dir) => {
    const result = probeCli(dir, SPEC, blocks, questions(question(1, 'a) 3 días', 'b) 30 días'), question(2, 'a) Sí', 'b) No')));
    assert.equal(result.status, 1);
    assert.deepEqual(errorLines(result.stdout), [
      'ERROR pregunta-sin-bloques P2: la pregunta no tiene bloques ### P<n>-<letra>',
      'ERROR recomendada-no-es-a P1: la (recomendada) es la b, no la a',
    ]);
  });
});

test('probar: a P that is only in the blocks (applied or border) needs no question, and Ninguno. has none', () => {
  const blocks = blocksFile(SPEC, [
    finding(3, [option(3, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- pagos')])]),
  ]);
  const recorrido = ['# Recorrido — X', '', '## Preguntas', '', 'Ninguno.', '', '## Aplicados con la recomendada', '', '- **P3** — pagos.', ''].join('\n');
  withDir((dir) => {
    const result = probeCli(dir, SPEC, blocks, recorrido);
    assert.equal(result.status, 0, result.stdout);
  });
});

test('probar: repeated findings are reported once (spec-cambiado, sin-eleccion)', () => {
  const stale = blocksFile(`${SPEC}x`, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
      option(1, 'b', '', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 3 días')]),
    ]),
  ]);
  withDir((dir) => {
    const result = probeCli(dir, SPEC, stale, questions(question(1, 'a) 30', 'b) 3')));
    assert.equal(result.status, 1);
    assert.deepEqual(errorLines(result.stdout), ['ERROR spec-cambiado spec.md: el sha256 del spec no es el del encabezado de los bloques']);
  });
  const noDefault = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
      option(1, 'b', '', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 3 días')]),
    ]),
    finding(2, [option(2, 'a', '', [edit(1, 'agrega-despues', '## No incluye', '- pagos')])]),
  ]);
  withDir((dir) => {
    const result = probeCli(dir, SPEC, noDefault, questions(question(1, 'a) 30', 'b) 3'), question(2, 'a) Pagos')));
    assert.equal(result.status, 1);
    assert.deepEqual(errorLines(result.stdout), [
      'ERROR sin-eleccion P2: no hay elección y la pregunta no tiene opción (recomendada)',
    ]);
  });
});

test('probar: a CRLF spec and walkthrough probe the same as LF', () => {
  const crlf = (text) => text.replace(/\n/g, '\r\n');
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
      option(1, 'b', '(fuera de alcance)', [edit(1, 'agrega-despues', '## No incluye', '- el vencimiento')]),
    ]),
  ]);
  withDir((dir) => {
    const result = probeCli(dir, crlf(SPEC), crlf(blocks), crlf(questions(question(1, 'a) 30 días', 'b) Fuera de alcance'))));
    assert.equal(result.status, 0, result.stdout);
  });
});

test('probar: --probar goes alone and takes two or three paths', () => {
  const recorrido = questions(question(1, 'a) 30 días', 'b) 3 días'));
  for (const extra of [['--escribir'], ['--elegir', 'P1=b'], ['--elegir=P1=b'], ['--check']]) {
    withDir((dir) => {
      const result = probeCli(dir, SPEC, VENCE, recorrido, ...extra);
      assert.equal(result.status, 2, extra.join(' '));
      assert.match(result.stderr, /--probar va solo: no se combina con --check, --elegir ni --escribir/);
    });
  }
  withDir((dir) => {
    const { spec, blocks } = setupProbe(dir, SPEC, VENCE, recorrido);
    const one = run('--probar', spec);
    assert.equal(one.status, 2);
    assert.match(one.stderr, /--probar <spec\.md> <bloques\.md> \[<recorrido\.md>\]/);
    assert.equal(run('--probar', spec, blocks, path.join(dir, 'recorrido-x.md'), 'otro.md').status, 2);
  });
  withDir((dir) => {
    const { spec, blocks } = setup(dir, SPEC, VENCE);
    const missing = run('--probar', spec, blocks, path.join(dir, 'no-existe.md'));
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /no se pudo leer .*no-existe\.md/);
  });
});

test('parseQuestions reads only the first ## Preguntas, by letter, and knows the out-of-scope answer', () => {
  const text = [
    '# Recorrido',
    '## Recorridos',
    '**P9 — fuera de la sección**',
    '- a) no cuenta',
    '## Preguntas abiertas',
    '**P8 — otra sección con nombre parecido**',
    '- a) no cuenta',
    '## Preguntas',
    '- a) antes de cualquier pregunta',
    '**P1 — ¿Qué?**',
    '- A) Mayúscula → algo',
    '  - b) Fuera de alcance → pasa a "No incluye"',
    '-c) sin espacio',
    '* d) con asterisco',
    'texto suelto',
    '**P2 — ¿Otra?**',
    '- a) fuera de alcanceX',
    '- b) Fuera de alcance',
    '- c) Nada queda fuera de alcance',
    '## Bordes',
    '- a) otra sección',
    '## Preguntas',
    '**P5 — segunda sección**',
    '- a) no cuenta',
  ].join('\n');
  const parsed = parseQuestions(text);
  assert.deepEqual([...parsed.keys()], ['P1', 'P2']);
  assert.deepEqual(Object.fromEntries(parsed.get('P1')), { a: { outOfScope: false }, b: { outOfScope: true } });
  assert.deepEqual(Object.fromEntries(parsed.get('P2')), {
    a: { outOfScope: false },
    b: { outOfScope: true },
    c: { outOfScope: false },
  });
  assert.deepEqual([...parseQuestions('## Preguntas\nNinguno.\n').keys()], []);
  assert.equal(parseQuestions(''), null);
  assert.equal(parseQuestions('## Preguntas abiertas\n**P1 — x**\n- a) y\n'), null);
});

test('parseQuestions skips fenced blocks and reads a bold Fuera de alcance as out of scope', () => {
  const text = [
    '## Preguntas',
    '**P1 — ¿Qué?**',
    '```text',
    '## Bordes',
    '- c) dentro de la valla',
    '```',
    '- a) Sí',
    '- b) **Fuera de alcance** → pasa a "No incluye"',
    '- c) _fuera de alcance_',
    '~~~',
    '- d) dentro de la otra valla',
    '~~~',
    '## Bordes',
    '**P2 — después de la sección**',
  ].join('\n');
  const parsed = parseQuestions(text);
  assert.deepEqual([...parsed.keys()], ['P1']);
  assert.deepEqual(Object.fromEntries(parsed.get('P1')), {
    a: { outOfScope: false },
    b: { outOfScope: true },
    c: { outOfScope: true },
  });
  assert.equal(parseQuestions('```\n## Preguntas\n```\n## Bordes\n'), null);
});

test('probar: a walkthrough without ## Preguntas gives sin-preguntas instead of passing', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')])]),
  ]);
  const terreno = ['# Terreno — X', '', '## Máquinas de estado', '', 'Ninguno.', ''].join('\n');
  withDir((dir) => {
    const result = probeCli(dir, SPEC, blocks, terreno);
    assert.equal(result.status, 1);
    assert.deepEqual(errorLines(result.stdout), ['ERROR sin-preguntas recorrido: el recorrido no tiene la sección ## Preguntas']);
  });
});

test('probar: two options that are not recommended and cross each other give ediciones-solapadas', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- x')]),
      option(1, 'b', '', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 3 días')]),
    ]),
    finding(2, [
      option(2, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- y')]),
      option(2, 'b', '', [edit(1, 'reemplaza', 'en 7 días', 'en una semana')]),
    ]),
    finding(3, [
      option(3, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- z')]),
      option(3, 'b', '', [edit(1, 'reemplaza', 'en 7 días', 'en diez días')]),
    ]),
  ]);
  const recorrido = questions(question(1, 'a) x', 'b) 3'), question(2, 'a) y', 'b) 1'), question(3, 'a) z', 'b) 10'));
  withDir((dir) => {
    const result = probeCli(dir, SPEC, blocks, recorrido);
    assert.equal(result.status, 1);
    assert.deepEqual(errorLines(result.stdout), [
      'ERROR ediciones-solapadas P1-b: se cruza con P2-b',
      'ERROR ediciones-solapadas P1-b: se cruza con P3-b',
      'ERROR ediciones-solapadas P2-b: se cruza con P3-b',
    ]);
    const chosen = run(path.join(dir, 'spec.md'), path.join(dir, 'x.bloques.md'), '--elegir', 'P1=b,P2=b');
    assert.equal(chosen.status, 1);
    assert.match(chosen.stdout, /ERROR ediciones-solapadas P1-b: se cruza con P2-b/);
  });
  const sameP = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- x')]),
      option(1, 'b', '', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 3 días')]),
      option(1, 'c', '', [edit(1, 'reemplaza', 'en 7 días', 'en una semana')]),
    ]),
  ]);
  withDir((dir) => {
    const result = probeCli(dir, SPEC, sameP, questions(question(1, 'a) x', 'b) 3', 'c) 1')));
    assert.equal(result.status, 0, result.stdout);
  });
});

test('probar: a spec with machines that fails check-estados on its own probes without it and exits 0', () => {
  const broken = MACHINE_SPEC.replace('Inicial: pendiente\n', '');
  assert.notEqual(broken, MACHINE_SPEC);
  const blocks = blocksFile(broken, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'entra al grupo', 'entra al grupo y lo ve')]),
      option(1, 'b', '', [edit(1, 'reemplaza', 'entra al grupo', 'entra con un clic')]),
    ]),
  ]);
  withDir((dir) => {
    const result = probeCli(dir, broken, blocks, questions(question(1, 'a) Lo ve', 'b) Un clic')));
    assert.equal(result.status, 0, result.stdout);
    assert.equal(result.stdout, '2 combinaciones probadas · sin check-estados (el spec no sale en 0 solo) · 0 errores\n');
  });
});

test('checkLetters and probeOptions as functions: errors as objects, statesChecked and the number of probes', () => {
  const blocks = parseBlocks(blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
      option(1, 'b', '', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 3 días')]),
    ]),
  ]));
  assert.deepEqual(checkLetters(parseQuestions(questions(question(1, 'a) x', 'b) y'))), blocks).errors, []);
  assert.deepEqual(checkLetters(parseQuestions(questions(question(1, 'b) y', 'a) x'))), blocks).errors, []);
  assert.deepEqual(checkLetters(parseQuestions(questions(question(1, 'a) x'))), blocks).errors, [
    { code: 'letras-desalineadas', where: 'P1', detail: 'Preguntas: a · bloques: a, b' },
  ]);
  assert.deepEqual(checkLetters(parseQuestions(questions('**P1 — ¿Qué?**')), blocks).errors, [
    { code: 'letras-desalineadas', where: 'P1', detail: 'Preguntas: — · bloques: a, b' },
  ]);
  assert.deepEqual(probeOptions(SPEC, blocks), { probes: 2, statesChecked: false, errors: [] });
  const machine = parseBlocks(blocksFile(MACHINE_SPEC, [
    finding(2, [option(2, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- x')])]),
    finding(1, [
      option(1, 'b', '', [edit(1, 'agrega-despues', '## No incluye', '- y')]),
      option(1, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- z')]),
    ]),
  ]));
  assert.deepEqual(probeOptions(MACHINE_SPEC, machine), { probes: 2, statesChecked: true, errors: [] });
});

test('probar: an option whose anchor fails is not pasted half to run check-estados', () => {
  const blocks = blocksFile(MACHINE_SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- x')]),
      option(1, 'b', '', [
        edit(1, 'reemplaza', 'no existe en el spec', 'y'),
        edit(2, 'reemplaza', 'imposible: no hay operación', ''),
      ]),
    ]),
  ]);
  withDir((dir) => {
    const result = probeCli(dir, MACHINE_SPEC, blocks, questions(question(1, 'a) x', 'b) y')));
    assert.equal(result.status, 1);
    assert.deepEqual(errorLines(result.stdout), ['ERROR ancla-no-encontrada P1-b: "no existe en el spec" no está en el spec']);
  });
});

test('probar: options are tried in P order whatever the order of the file', () => {
  const blocks = blocksFile(SPEC, [
    finding(2, [
      option(2, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- x')]),
      option(2, 'b', '', [edit(1, 'reemplaza', 'ancla de P2', 'y')]),
    ]),
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- z')]),
      option(1, 'b', '', [edit(1, 'reemplaza', 'ancla de P1', 'y')]),
    ]),
  ]);
  withDir((dir) => {
    const result = probeCli(dir, SPEC, blocks, questions(question(2, 'a) x', 'b) y'), question(1, 'a) z', 'b) y')));
    assert.equal(result.status, 1);
    assert.deepEqual(errorLines(result.stdout), [
      'ERROR ancla-no-encontrada P1-b: "ancla de P1" no está en el spec',
      'ERROR ancla-no-encontrada P2-b: "ancla de P2" no está en el spec',
    ]);
  });
});

test('probar: a format error of the blocks file is reported too', () => {
  const broken = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
      option(1, 'b', '', [['#### Edición 1', 'Antes:', '~~~text', 'vence en 7 días', '~~~', 'Después:', '~~~text', 'vence en 3 días', '~~~', ''].join('\n')]),
    ]),
  ]);
  withDir((dir) => {
    const result = probeCli(dir, SPEC, broken, questions(question(1, 'a) 30', 'b) 3')));
    assert.equal(result.status, 1);
    assert.deepEqual(errorLines(result.stdout), ['ERROR formato P1-b: la edición 1 no tiene "Modo:"']);
  });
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
    assert.match(viaJunction.stderr, /^uso: node aplicar-bloques.mjs /);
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

test('probar: what the recommended options break in check-estados is reported once, and a single option adds only its own', () => {
  const blocks = blocksFile(MACHINE_SPEC, [
    finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', '→ aceptada · entra al grupo', '→ perdida · entra al grupo')])]),
    finding(2, [
      option(2, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- invitar a varios')]),
      option(2, 'b', '', [edit(1, 'reemplaza', '- nada más', '- nada más por ahora')]),
      option(2, 'c', '', [edit(1, 'reemplaza', 'imposible: no hay operación', '')]),
    ]),
  ]);
  const recorrido = questions(question(1, 'a) Se pierde'), question(2, 'a) Varios', 'b) Por ahora', 'c) Vaciar'));
  withDir((dir) => {
    const result = probeCli(dir, MACHINE_SPEC, blocks, recorrido);
    assert.equal(result.status, 1);
    assert.deepEqual(errorLines(result.stdout), [
      'ERROR estados-tras-aplicar recomendadas: estado-desconocido M1: pendiente × Aceptar → perdida',
      'ERROR estados-tras-aplicar recomendadas: estado-trampa M1: pendiente',
      'ERROR estados-tras-aplicar recomendadas: inalcanzable M1: aceptada',
      'ERROR estados-tras-aplicar P2-c: celda-vacia M1: pendiente × Termina bien',
    ]);
    assert.match(result.stdout, /^3 combinaciones probadas · check-estados en cada una · 4 errores$/m);
  });
});

test('probar: an edit without "Antes:" is reported as formato, even when the spec holds the word null', () => {
  const nullSpec = SPEC.replace('El pago es manual.', 'El pago es manual y null no vale.');
  const noBefore = ['#### Edición 1', 'Modo: reemplaza', 'Después:', '~~~text', 'x', '~~~', ''].join('\n');
  const blocks = blocksFile(nullSpec, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
      `### P1-b\n\n${noBefore}`,
    ]),
  ]);
  withDir((dir) => {
    const result = probeCli(dir, nullSpec, blocks, questions(question(1, 'a) 30 días', 'b) x')));
    assert.equal(result.status, 1);
    assert.equal(result.stderr, `aviso pregunta-sin-fuera-de-alcance P1: la pregunta no ofrece la opción "Fuera de alcance"\n`);
    assert.deepEqual(errorLines(result.stdout), ['ERROR formato P1-b: la edición 1 no tiene "Antes:"']);
  });
  assert.deepEqual(planEdits(nullSpec, parseBlocks(blocks), new Map([['P1', 'b']])).errors, []);
});

test('probar: the summary counts every planned pair of options of different P, and no pair inside one P', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- x')]),
      option(1, 'b', '', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 3 días')]),
      option(1, 'c', '', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 9 días')]),
    ]),
    finding(2, [
      option(2, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- y')]),
      option(2, 'b', '', [edit(1, 'reemplaza', 'El pago es manual.', 'El pago es automático.')]),
    ]),
  ]);
  const recorrido = questions(question(1, 'a) x', 'b) 3', 'c) 9'), question(2, 'a) y', 'b) Automático'));
  withDir((dir) => {
    const result = probeCli(dir, SPEC, blocks, recorrido);
    assert.equal(result.status, 0, result.stdout);
    assert.equal(result.stdout, '6 combinaciones probadas · sin check-estados (el spec no sale en 0 solo) · 0 errores\n');
  });
  assert.equal(probeOptions(SPEC, parseBlocks(blocks)).probes, 6);
});

// ---- L1: a line separator reads as a space where the blocks are parsed -----------------------
// U+2028/U+2029 read as a space in "Modo:" and in the options of ## Preguntas: the `.` of those
// regexes stops at them, so a long line with one backtracked on every space before it. The text
// that is pasted into the spec keeps them.
const HOSTILE_LENGTH = 60_000;
const elapsedMs = (fn) => {
  const start = performance.now();
  fn();
  return performance.now() - start;
};
const QUESTIONS = (option) => `## Preguntas\n\n**P1 — ¿x?**\n${option}\n`;

test('L1 — a Modo line or a question option with a long run before a line separator is read in linear time', () => {
  const tail = `${' '.repeat(HOSTILE_LENGTH)}x\u2028y`;
  const inputs = [
    () => parseBlocks(`Modo:${tail}\n`),
    () => parseQuestions(QUESTIONS(`- a)${tail}`)),
  ];
  for (const [i, input] of inputs.entries()) {
    const ms = elapsedMs(input);
    assert.ok(ms < 1000, `entrada ${i}: ${ms.toFixed(0)} ms`);
  }
});

test('L1 — U+2028 and U+2029 read as a space in Modo and in a question option', () => {
  for (const separator of ['\u2028', '\u2029']) {
    const blocks = VENCE.replace('Modo: reemplaza', `Modo: reemplaza${separator}`);
    assert.deepEqual(parseBlocks(blocks), parseBlocks(VENCE.replace('Modo: reemplaza', 'Modo: reemplaza ')));
    assert.deepEqual(parseBlocks(blocks).errors, []);
    const questions = (gap) => QUESTIONS(`- a) Fuera de alcance${gap}x`);
    assert.deepEqual(parseQuestions(questions(separator)), parseQuestions(questions(' ')));
    assert.equal(parseQuestions(questions(separator)).get('P1').get('a').outOfScope, true);
  }
});

test('L1 — an option heading with a line separator in its tag is still an option', () => {
  const blocks = (separator) => blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
      option(1, 'b', `(fuera de${separator}alcance)`, [edit(1, 'reemplaza', 'El pago es manual.', 'El pago es automático.')]),
    ]),
  ]);
  for (const separator of ['\u2028', '\u2029']) {
    const parsed = parseBlocks(blocks(separator));
    assert.deepEqual(parsed, parseBlocks(blocks(' ')));
    // the edits of b stay in b: a heading that is not read would paste them under a
    assert.equal(parsed.findings.get('P1').get('b').outOfScope, true);
    assert.equal(parsed.findings.get('P1').get('a').edits.length, 1);
  }
  const ms = elapsedMs(() => parseBlocks(`### P1-a${' '.repeat(HOSTILE_LENGTH)}x\u2028y\n`));
  assert.ok(ms < 1000, `${ms.toFixed(0)} ms`);
});

test('L1 — the sha256, the anchors and the written spec keep their line separators', () => {
  assert.notEqual(sha256Lf('a\u2028b'), sha256Lf('a b'));
  assert.equal(sha256Lf(`a\u2028b${CR}\n`), sha(`a\u2028b${CR}\n`));
  const spec = SPEC.replace('El pago es manual.', 'El pago\u2028es manual.').replace('vence en 7 días', 'vence en\u20287 días');
  const blocks = blocksFile(spec, [
    finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en\u20287 días', 'vence en\u202930 días')])]),
  ]);
  const plan = planEdits(spec, parseBlocks(blocks), parseChoices('P1=a'));
  assert.deepEqual(plan.errors, []);
  const expected = spec.replace('vence en\u20287 días', 'vence en\u202930 días');
  assert.equal(applyEdits(spec, plan.edits), expected);
  const crlf = (text) => text.split('\n').join(`${CR}\n`);
  withDir((dir) => {
    const { spec: specPath, blocks: blocksPath, record } = setup(dir, crlf(spec), blocks);
    const done = run(specPath, blocksPath, '--escribir');
    assert.equal(done.status, 0, done.stdout + done.stderr);
    assert.equal(fs.readFileSync(specPath, 'utf8'), crlf(expected));
    const saved = JSON.parse(fs.readFileSync(record, 'utf8'));
    assert.equal(saved.specShaBefore, sha(spec));
    assert.equal(saved.specShaAfter, sha(expected));
    assert.equal(run('--check', specPath, blocksPath).status, 0);
  });
});

test('L1 — a line separator inside an edit reaches the spec unchanged', () => {
  const after = 'vence en\u202830 días';
  const blocks = blocksFile(SPEC, [finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', after)])])]);
  const plan = planEdits(SPEC, parseBlocks(blocks), parseChoices('P1=a'));
  assert.deepEqual(plan.errors, []);
  assert.equal(applyEdits(SPEC, plan.edits), SPEC.replace('vence en 7 días', after));
});

// ---- supuestos: the id a block pastes is the one the walkthrough shows -----------------------
const SPEC_S = `${SPEC}\n## Supuestos\n- **S1** — El pago lo confirma una persona.\n`;
const WALK_S = (lines) => ['# Recorrido — X', '', '## Supuestos', '', ...lines, '', '## No incluye', '', 'Ninguno.', ''].join('\n');
const blocksAdding = (supposition) => parseBlocks(blocksFile(SPEC_S, [
  finding(1, [option(1, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## Supuestos', supposition)])]),
]));

test('supuestos: a block that pastes S2 with another text than the walkthrough S2 gives supuesto-distinto', () => {
  const result = checkSuppositions(SPEC_S, blocksAdding('- **S2** — No está contado cuántas invitaciones vencieron.'),
    WALK_S(['- **S2** — Mientras la red se corta, el pago queda pendiente.']));
  assert.deepEqual(result.errors, [{ code: 'supuesto-distinto', where: 'P1-a',
    detail: 'S2 del bloque: «No está contado cuántas invitaciones vencieron» · del recorrido: «Mientras la red se corta, el pago queda pendiente»' }]);
});

test('supuestos: a block S that the walkthrough does not list gives supuesto-distinto', () => {
  const result = checkSuppositions(SPEC_S, blocksAdding('- **S2** — No está contado cuántas invitaciones vencieron.'),
    WALK_S(['Ninguno.']));
  assert.deepEqual(result.errors, [{ code: 'supuesto-distinto', where: 'P1-a',
    detail: 'S2 no está en ## Supuestos del recorrido' }]);
});

test('supuestos: a block that pastes an S the spec already has gives supuesto-del-spec', () => {
  const result = checkSuppositions(SPEC_S, blocksAdding('- **S1** — No está contado cuántas invitaciones vencieron.'),
    WALK_S(['- **S1** — No está contado cuántas invitaciones vencieron.']));
  assert.deepEqual(result.errors, [{ code: 'supuesto-del-spec', where: 'P1-a', detail: 'S1 ya está en el spec' }]);
});

test('supuestos: the same text with another closing note, an S edited in place and a fenced S pass', () => {
  const same = checkSuppositions(SPEC_S, blocksAdding('- **S2** — No está contado cuántas invitaciones vencieron (C5).'),
    WALK_S(['- **S2** — No está contado cuántas invitaciones vencieron (entra con P1 a).']));
  assert.deepEqual(same.errors, []);
  const inPlace = parseBlocks(blocksFile(SPEC_S, [finding(1, [option(1, 'a', '(recomendada)', [
    edit(1, 'reemplaza', '- **S1** — El pago lo confirma una persona.', '- **S1** — El pago lo confirman dos personas.')])])]));
  assert.deepEqual(checkSuppositions(SPEC_S, inPlace, WALK_S(['Ninguno.'])).errors, []);
  const fenced = WALK_S(['```text', '- **S2** — Otra cosa.', '```', '- **S2** — No está contado cuántas invitaciones vencieron.']);
  assert.deepEqual(checkSuppositions(SPEC_S, blocksAdding('- **S2** — No está contado cuántas invitaciones vencieron.'), fenced).errors, []);
});

test('supuestos: without a walkthrough only the spec is compared, so S2 passes and S1 gives supuesto-del-spec', () => {
  assert.deepEqual(checkSuppositions(SPEC_S, blocksAdding('- **S2** — No está contado cuántas invitaciones vencieron.'), null).errors, []);
  assert.deepEqual(checkSuppositions(SPEC_S, blocksAdding('- **S1** — No está contado cuántas invitaciones vencieron.'), null).errors,
    [{ code: 'supuesto-del-spec', where: 'P1-a', detail: 'S1 ya está en el spec' }]);
});

// Step 5 reviews the blocks before the walkthrough exists: --probar runs on the spec alone.
const probeAlone = (dir, specText, blocksText) => {
  const files = setup(dir, specText, blocksText);
  const result = run('--probar', files.spec, files.blocks);
  assert.equal(fs.readFileSync(files.spec, 'utf8'), specText);
  assert.equal(fs.existsSync(files.record), false);
  return result;
};
const WITHOUT_WALK = '· sin recorrido: letras y supuestos del recorrido sin comprobar';

test('probar without a walkthrough: clean blocks give exit 0 and the summary says what was not checked', () => {
  withDir((dir) => {
    const result = probeAlone(dir, SPEC, VENCE);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(errorLines(result.stdout), []);
    assert.ok(result.stdout.trimEnd().endsWith(`0 errores ${WITHOUT_WALK}`), result.stdout);
  });
});

test('probar without a walkthrough: a broken anchor in a non-recommended option still fails', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
      option(1, 'b', '', [edit(1, 'reemplaza', 'vence en 8 días', 'vence en 3 días')]),
      option(1, 'c', '(fuera de alcance)', [edit(1, 'agrega-despues', '## No incluye', '- el vencimiento')]),
    ]),
  ]);
  withDir((dir) => {
    const result = probeAlone(dir, SPEC, blocks);
    assert.equal(result.status, 1);
    assert.deepEqual(errorLines(result.stdout), ['ERROR ancla-no-encontrada P1-b: "vence en 8 días" no está en el spec']);
    assert.match(result.stdout, new RegExp(`· 1 errores ${WITHOUT_WALK}$`, 'm'));
  });
});

test('probar without a walkthrough: an S the spec already has fails, a new S does not', () => {
  const adding = (supposition) => blocksFile(SPEC_S, [finding(1, [option(1, 'a', '(recomendada)', [
    edit(1, 'agrega-despues', '## Supuestos', supposition)])])]);
  withDir((dir) => {
    const taken = probeAlone(dir, SPEC_S, adding('- **S1** — No está contado cuántas invitaciones vencieron.'));
    assert.equal(taken.status, 1);
    assert.deepEqual(errorLines(taken.stdout), ['ERROR supuesto-del-spec P1-a: S1 ya está en el spec']);
  });
  withDir((dir) => {
    const fresh = probeAlone(dir, SPEC_S, adding('- **S2** — No está contado cuántas invitaciones vencieron.'));
    assert.deepEqual(errorLines(fresh.stdout), []);
    assert.equal(fresh.status, 0, fresh.stdout);
  });
});

test('probar: a block S that collides with the walkthrough fails the dry run', () => {
  const blocks = blocksFile(SPEC_S, [finding(1, [option(1, 'a', '(recomendada)', [
    edit(1, 'agrega-despues', '- **S1** — El pago lo confirma una persona.', '- **S2** — No está contado cuántas invitaciones vencieron.')])])]);
  const walk = ['# Recorrido — X', '', '## Preguntas', '', 'Ninguno.', '', '## Supuestos', '',
    '- **S2** — Mientras la red se corta, el pago queda pendiente.', ''].join('\n');
  withDir((dir) => {
    const result = probeCli(dir, SPEC_S, blocks, walk);
    assert.equal(result.status, 1);
    assert.deepEqual(errorLines(result.stdout), ['ERROR supuesto-distinto P1-a: S2 del bloque: «No está contado cuántas invitaciones vencieron» · del recorrido: «Mientras la red se corta, el pago queda pendiente»']);
  });
});

// ---- 4g: a question without "Fuera de alcance" is a warning on stderr -------------------------
// One test per row of the hostile table: the function is pure, and the CLI is compared whole.
const OUT_OF_SCOPE_AVISO = (p) =>
  `aviso pregunta-sin-fuera-de-alcance ${p}: la pregunta no ofrece la opción "Fuera de alcance"`;
const withoutOutOfScope = (recorridoText) => questionsWithoutOutOfScope(parseQuestions(recorridoText));

test('probar: the CLI warns once per question without "Fuera de alcance", in order, not only the first', () => {
  const blocks = blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- x')]),
      option(1, 'b', '', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 3 días')]),
      option(1, 'c', '', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 9 días')]),
    ]),
    finding(2, [
      option(2, 'a', '(recomendada)', [edit(1, 'agrega-despues', '## No incluye', '- y')]),
      option(2, 'b', '', [edit(1, 'reemplaza', 'El pago es manual.', 'El pago es automático.')]),
    ]),
  ]);
  const recorrido = questions(question(1, 'a) x', 'b) 3', 'c) 9'), question(2, 'a) y', 'b) Automático'));
  withDir((dir) => {
    const result = probeCli(dir, SPEC, blocks, recorrido);
    assert.equal(result.status, 0, result.stdout);
    assert.equal(result.stdout, '6 combinaciones probadas · sin check-estados (el spec no sale en 0 solo) · 0 errores\n');
    assert.equal(result.stderr, `${OUT_OF_SCOPE_AVISO('P1')}\n${OUT_OF_SCOPE_AVISO('P2')}\n`);
  });
});

test('aviso row 1: - c) Fuera de alcance is the way out', () => {
  assert.deepEqual(withoutOutOfScope(questions(question(1, 'a) x', 'b) y', 'c) Fuera de alcance'))), []);
});

test('aviso row 2: - c) **Fuera de alcance** is the same answer', () => {
  assert.deepEqual(withoutOutOfScope(questions(question(1, 'a) x', 'b) y', 'c) **Fuera de alcance**'))), []);
});

test('aviso row 3: - c) Fuera de alcance → pasa a "No incluye" is the way out too', () => {
  const walk = ['**P1 — ¿Qué pasa?**', '- a) x → algo', '- b) y → algo',
    '- c) Fuera de alcance → pasa a "No incluye"'].join('\n');
  assert.deepEqual(withoutOutOfScope(questions(walk)), []);
});

test('aviso row 4: only a) and b) lists P1', () => {
  assert.deepEqual(withoutOutOfScope(questions(question(1, 'a) x', 'b) y'))), ['P1']);
});

test('aviso row 5: P1 with the option and P2 without lists only P2', () => {
  const walk = questions(question(1, 'a) x', 'b) y', 'c) Fuera de alcance'), question(2, 'a) x', 'b) y'));
  assert.deepEqual(withoutOutOfScope(walk), ['P2']);
});

test('aviso row 6: ## Preguntas with Ninguno. lists nothing', () => {
  assert.deepEqual(withoutOutOfScope(questions('Ninguno.')), []);
});

test('aviso row 7: --probar without a walkthrough prints no aviso', () => {
  withDir((dir) => {
    const result = probeAlone(dir, SPEC, VENCE);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stderr, '');
    assert.doesNotMatch(result.stdout, /aviso/);
  });
});

test('aviso row 8: b) Queda fuera de alcance does not start with the option, so P1 is listed', () => {
  assert.deepEqual(withoutOutOfScope(questions(question(1, 'a) x', 'b) Queda fuera de alcance'))), ['P1']);
});

test('aviso row 9: a walkthrough in CRLF lists the same questions as in LF', () => {
  const lf = questions(question(1, 'a) x', 'b) y'), question(2, 'a) x'));
  const crlf = lf.split('\n').join(`${CR}\n`);
  assert.deepEqual(withoutOutOfScope(lf), ['P1', 'P2']);
  assert.deepEqual(withoutOutOfScope(crlf), ['P1', 'P2']);
});

test('aviso row 10: an example fenced inside Preguntas is not the answer of the real question', () => {
  const fenced = ['**P1 — ¿Qué pasa?**', '- a) x → algo', '- b) y → algo', '```text',
    '- c) Fuera de alcance', '```'].join('\n');
  assert.deepEqual(withoutOutOfScope(questions(fenced)), ['P1']);
  const real = ['**P1 — ¿Qué pasa?**', '- a) x → algo', '- b) y → algo', '- c) Fuera de alcance'].join('\n');
  assert.deepEqual(withoutOutOfScope(questions(real)), []);
});

test('aviso row 11: no questions (null) lists nothing', () => {
  assert.deepEqual(questionsWithoutOutOfScope(null), []);
});

test('aviso row 12: a thousand questions without the option come back in order', () => {
  const many = Array.from({ length: 1000 }, (_, i) => question(i + 1, 'a) x', 'b) y'));
  const listed = withoutOutOfScope(questions(...many));
  assert.deepEqual(listed, Array.from({ length: 1000 }, (_, i) => `P${i + 1}`));
});

test('aviso row 13: --probar keeps its whole stdout and exit and warns on stderr', () => {
  withDir((dir) => {
    const result = probeCli(dir, SPEC, VENCE, questions(question(1, 'a) 30 días', 'b) 3 días')));
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout, '2 combinaciones probadas · sin check-estados (el spec no sale en 0 solo) · 0 errores\n');
    assert.equal(result.stderr, `${OUT_OF_SCOPE_AVISO('P1')}\n`);
  });
});
