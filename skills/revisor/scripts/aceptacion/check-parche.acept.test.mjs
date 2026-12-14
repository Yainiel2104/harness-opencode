// Acceptance: node --test revisor/scripts/aceptacion/check-parche.acept.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as mod from '../check-parche.mjs';

const SCRIPT = fileURLToPath(new URL('../check-parche.mjs', import.meta.url));
const check = (text) => mod.checkPatchReport(text);
const codes = (r) => r.errors.map((e) => e.code);

const finding = (id, severity, born, refutation = '- refutación: sobrevive\n') =>
  `### H${id} — x\n- gravedad: ${severity}\n- nacido-del-parche: ${born}\n${refutation}`;
const pass = (k, applied, body, exitLine = '') =>
  `## Vuelta ${k} de 2\nAplicados: ${applied}\n${exitLine}\n${body}`;
const ZERO = '0 bloqueantes · 0 bordes a la tabla';
const ONE_BLOCKER = '1 bloqueantes · 0 bordes a la tabla';

// Round 2 still has a live blocker born from the patch.
const cutReport = (exitLine = '') =>
  `# Parche\n\n${pass(1, ZERO, '')}${pass(2, ONE_BLOCKER, finding(1, 'bloqueante', 'sí'), exitLine)}`;

const runCli = (text) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acept-'));
  try {
    const file = path.join(dir, 'parche.md');
    fs.writeFileSync(file, text);
    return spawnSync(process.execPath, [SCRIPT, file], { encoding: 'utf8' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test('a finding without a refutación line gives sin-refutacion', () => {
  const missing = pass(1, '0 bloqueantes · 1 bordes a la tabla', '### H1 — x\n- gravedad: borde\n- nacido-del-parche: no\n');
  assert.deepEqual(codes(check(missing)), ['sin-refutacion']);
  // control: same finding with the line is clean
  const present = pass(1, '0 bloqueantes · 1 bordes a la tabla', finding(1, 'borde', 'no'));
  assert.deepEqual(check(present).errors, []);
});

test('a refuted finding counts neither in Aplicados nor in stillBlocked', () => {
  const refuted = finding(1, 'bloqueante', 'sí', '- refutación: falso: §3 "ya lo dice"\n');
  const r = check(`# Parche\n\n${pass(1, ZERO, '')}${pass(2, ZERO, refuted)}`);
  assert.deepEqual(r.errors, []);
  assert.equal(r.stillBlocked, false);
  // control: the same blocker alive does count (needs Aplicados 1 and trips the cut)
  const alive = check(cutReport());
  assert.equal(alive.stillBlocked, true);
  assert.deepEqual(codes(alive), ['corte-sin-salida']);
});

test('round 2 with a live born blocker and no Salida gives corte-sin-salida and CLI exit 1', () => {
  const r = check(cutReport());
  assert.deepEqual(codes(r), ['corte-sin-salida']);
  assert.equal(r.stillBlocked, true);
  assert.equal(runCli(cutReport()).status, 1);
});

test('the same round with "Salida: plan — riesgo con test" gives 0 errors and exit plan', () => {
  const text = cutReport('Salida: plan — riesgo con test');
  const r = check(text);
  assert.deepEqual(r.errors, []);
  assert.equal(r.stillBlocked, true);
  assert.equal(r.exit, 'plan');
  assert.equal(runCli(text).status, 0);
  // control: without the Salida line the cut is an error
  assert.deepEqual(codes(check(cutReport())), ['corte-sin-salida']);
});

test('"Salida: quizás" gives salida-invalida', () => {
  const r = check(cutReport('Salida: quizás'));
  assert.ok(codes(r).includes('salida-invalida'));
  // control: a valid value does not
  assert.ok(!codes(check(cutReport('Salida: plan — riesgo con test'))).includes('salida-invalida'));
});
