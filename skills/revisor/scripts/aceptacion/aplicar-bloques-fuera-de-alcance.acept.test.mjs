// Acceptance: node --test revisor/scripts/aceptacion/aplicar-bloques-fuera-de-alcance.acept.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Dynamic import: questionsWithoutOutOfScope may not exist yet; that must fail inside the test only.
const load = () => import(new URL('../aplicar-bloques.mjs', import.meta.url).href);
const cliPath = fileURLToPath(new URL('../aplicar-bloques.mjs', import.meta.url));

const CR = String.fromCharCode(13);
const sha = (text) => crypto.createHash('sha256').update(text.split(CR).join(''), 'utf8').digest('hex');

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

// Blocks of P1 and P2; the letter c (fuera de alcance) exists only for the P numbers in withOutOfScope,
// so the letters of Preguntas and the blocks stay aligned in every scenario.
const blocksFor = (withOutOfScope) =>
  blocksFile(SPEC, [
    finding(1, [
      option(1, 'a', '(recomendada)', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 30 días')]),
      option(1, 'b', '', [edit(1, 'reemplaza', 'vence en 7 días', 'vence en 3 días')]),
      ...(withOutOfScope.includes(1)
        ? [option(1, 'c', '(fuera de alcance)', [edit(1, 'agrega-despues', '## No incluye', '- el vencimiento')])]
        : []),
    ]),
    finding(2, [
      option(2, 'a', '(recomendada)', [edit(1, 'reemplaza', 'El pago es manual.', 'El pago es automático.')]),
      option(2, 'b', '', [edit(1, 'reemplaza', 'El pago es manual.', 'El pago es mixto.')]),
      ...(withOutOfScope.includes(2)
        ? [option(2, 'c', '(fuera de alcance)', [edit(1, 'agrega-despues', '## No incluye', '- el pago')])]
        : []),
    ]),
  ]);

const questions = (...items) =>
  ['# Recorrido — X', '', '## Preguntas', '', ...items, '', '## Bordes', '', 'Ninguno.', ''].join('\n');
const question = (p, ...answers) => [`**P${p} — ¿Qué pasa?**`, ...answers.map((a) => `- ${a} → algo`)].join('\n');

const AVISO = (p) => `aviso pregunta-sin-fuera-de-alcance P${p}: la pregunta no ofrece la opción "Fuera de alcance"`;

const probe = (recorridoText, withOutOfScope) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acept-'));
  try {
    const spec = path.join(dir, 'spec.md');
    const blocks = path.join(dir, 'x.bloques.md');
    const recorrido = path.join(dir, 'recorrido-x.md');
    fs.writeFileSync(spec, SPEC);
    fs.writeFileSync(blocks, blocksFor(withOutOfScope));
    fs.writeFileSync(recorrido, recorridoText);
    return spawnSync(process.execPath, [cliPath, '--probar', spec, blocks, recorrido], { encoding: 'utf8' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test('questionsWithoutOutOfScope lists P1 when its options are only a) and b)', async () => {
  const mod = await load();
  assert.equal(typeof mod.questionsWithoutOutOfScope, 'function');
  const recorrido = questions(question(1, 'a) 30 días', 'b) 3 días'));
  assert.deepEqual(mod.questionsWithoutOutOfScope(mod.parseQuestions(recorrido)), ['P1']);
  // control: with the option, nothing is listed
  const withOption = questions(question(1, 'a) 30 días', 'b) 3 días', 'c) Fuera de alcance'));
  assert.deepEqual(mod.questionsWithoutOutOfScope(mod.parseQuestions(withOption)), []);
});

test('CLI --probar prints the aviso on stderr for a question without the option and keeps stdout and exit', () => {
  const result = probe(
    questions(question(1, 'a) x', 'b) y'), question(2, 'a) x', 'b) y', 'c) Fuera de alcance')),
    [2],
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /^\d+ combinaciones probadas · .* · 0 errores\n$/);
  assert.doesNotMatch(result.stdout, /aviso/);
  assert.equal(result.stderr, `${AVISO(1)}\n`);
});

test('with P1 offering the option and P2 not, stderr carries only the line of P2', () => {
  const result = probe(
    questions(question(1, 'a) x', 'b) y', 'c) Fuera de alcance'), question(2, 'a) x', 'b) y')),
    [1],
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.stderr, `${AVISO(2)}\n`, result.stdout + result.stderr);
});
