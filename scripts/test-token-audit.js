#!/usr/bin/env node
// Edge-case suite for token-audit.js.
//
// The audit runs over transcripts nobody controls: sessions get killed
// mid-write, models appear that predate the price table, files land empty.
// None of that may abort a run.
//
//   node ~/.claude/scripts/test-token-audit.js

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const HOME = process.env.USERPROFILE || process.env.HOME;
// TOKEN_AUDIT_SCRIPT lets a mutation test point at a COPY of the script, so a
// botched mutation can never be left behind on the real one.
const SCRIPT =
  process.env.TOKEN_AUDIT_SCRIPT ||
  path.join(HOME, '.claude', 'scripts', 'token-audit.js');

let pass = 0;
let fail = 0;

function check(name, cond, detail) {
  if (cond) {
    console.log('PASS  ' + name);
    pass += 1;
  } else {
    console.log('FAIL  ' + name + (detail ? '  -> ' + detail : ''));
    fail += 1;
  }
}

// Build a throwaway projects tree that mirrors the real layout, including the
// subagents/ subdirectory that is the only reliable main-vs-subagent signal.
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'token-audit-test-'));
const projects = path.join(sandbox, '.claude', 'projects');
const proj = path.join(projects, 'test-project');
const subs = path.join(proj, 'session-1', 'subagents');
fs.mkdirSync(subs, { recursive: true });

const msg = (model, usage) =>
  JSON.stringify({ type: 'assistant', message: { model, usage } });

const usage = (o = {}) => ({
  input_tokens: o.i || 0,
  output_tokens: o.o || 0,
  cache_creation_input_tokens: o.cw || 0,
  cache_read_input_tokens: o.cr || 0,
});

// 1M output tokens on Opus 5 = exactly $25. One clean, hand-checkable number.
fs.writeFileSync(
  path.join(proj, 'main.jsonl'),
  msg('claude-opus-5', usage({ o: 1000000 })) + '\n'
);

// 1M output tokens on Sonnet 5 = exactly $10, in the subagent lane.
fs.writeFileSync(
  path.join(subs, 'agent-a1.jsonl'),
  msg('claude-sonnet-5', usage({ o: 1000000 })) + '\n'
);

// Pathology 1: a zero-byte transcript.
fs.writeFileSync(path.join(proj, 'empty.jsonl'), '');

// Pathology 2: a line truncated mid-write, plus a blank line and a non-JSON
// line. All three occur in real transcripts from killed sessions.
fs.writeFileSync(
  path.join(proj, 'truncated.jsonl'),
  '{"type":"assistant","message":{"model":"claude-opus-5","usage":{"output_to\n' +
    '\n' +
    'not json at all\n' +
    msg('claude-opus-5', usage({ o: 1000000 })) +
    '\n'
);

// Pathology 3: a model with no entry in the price table.
fs.writeFileSync(
  path.join(proj, 'unknown-model.jsonl'),
  msg('claude-from-the-future-9', usage({ o: 999999999 })) + '\n'
);

function run(args) {
  return execFileSync(process.execPath, [SCRIPT, ...args], {
    env: { ...process.env, USERPROFILE: sandbox, HOME: sandbox },
    encoding: 'utf8',
  });
}

let out = null;
let threw = null;
try {
  out = run(['2020-01-01', '--json']);
} catch (e) {
  threw = e;
}

check('corre hasta el final sin excepcion', threw === null, threw && threw.message);

let data = null;
if (out) {
  try {
    data = JSON.parse(out);
  } catch (e) {
    threw = e;
  }
}
check('--json emite JSON parseable', data !== null, threw && threw.message);

if (data) {
  check(
    'lane principal cuesta $25 (1M output Opus) x2 archivos = $50',
    Math.abs(data.lanes.main.cost - 50) < 0.01,
    'got ' + data.lanes.main.cost
  );
  check(
    'lane subagente cuesta $10 (1M output Sonnet)',
    Math.abs(data.lanes.subagent.cost - 10) < 0.01,
    'got ' + data.lanes.subagent.cost
  );
  check(
    'transcript de 0 bytes no rompe ni suma',
    data.total > 0 && Math.abs(data.total - 60) < 0.01,
    'total ' + data.total
  );
  check(
    'linea JSON truncada se saltea, el resto del archivo se cuenta',
    data.lanes.main.models.some(
      (m) => m.model === 'claude-opus-5' && m.msgs === 2
    ),
    JSON.stringify(data.lanes.main.models)
  );
  check(
    'modelo desconocido queda fuera del total',
    Math.abs(data.total - 60) < 0.01,
    'total ' + data.total
  );
  check(
    'modelo desconocido se REPORTA, no se oculta',
    data.unknownModels.includes('claude-from-the-future-9'),
    JSON.stringify(data.unknownModels)
  );
  check(
    'subagentes se separan por el directorio subagents/',
    data.lanes.subagent.models.length === 1 &&
      data.lanes.subagent.models[0].model === 'claude-sonnet-5',
    JSON.stringify(data.lanes.subagent.models)
  );
}

// A projects tree that does not exist at all must not throw either.
const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), 'token-audit-empty-'));
let emptyThrew = null;
try {
  execFileSync(process.execPath, [SCRIPT, '2020-01-01', '--json'], {
    env: { ...process.env, USERPROFILE: emptyHome, HOME: emptyHome },
    encoding: 'utf8',
  });
} catch (e) {
  emptyThrew = e;
}
check('sin directorio projects/ termina limpio', emptyThrew === null,
  emptyThrew && emptyThrew.message);

// ---------------------------------------------------------------------------
// v2: what the 2026-10-02 measurement found wrong with v1.
//   - one API response is logged once PER CONTENT BLOCK, same usage on each line
//   - claude-sonnet-5-5 had no price; claude-opus-5-5 had the wrong one
//   - Claude Code writes the cache with the 1h TTL (2x input), not 1.25x
//   - a model with no price was a one-line footnote at the bottom
//   - the window filtered by file mtime, not by message timestamp
//   - a file mixing models was priced entirely at its last model's rate
// ---------------------------------------------------------------------------

function homeWith(files) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'token-audit-v2-'));
  const dir = path.join(home, '.claude', 'projects', 'p');
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, lines] of Object.entries(files)) {
    const target = path.join(dir, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, lines.join('\n') + '\n');
  }
  return home;
}

function runHome(home, args) {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, ...args], {
      env: { ...process.env, USERPROFILE: home, HOME: home },
      encoding: 'utf8',
    });
    return { status: 0, out: stdout };
  } catch (e) {
    return { status: e.status, out: String(e.stdout || '') };
  }
}

const call = (o = {}) =>
  JSON.stringify({
    type: 'assistant',
    requestId: o.req,
    timestamp: o.ts,
    effort: o.effort,
    message: {
      id: o.id,
      model: o.model || 'claude-opus-5',
      usage: {
        input_tokens: o.i || 0,
        output_tokens: o.o || 0,
        cache_creation_input_tokens: o.cw || 0,
        cache_read_input_tokens: o.cr || 0,
        ...(o.w1 !== undefined
          ? { cache_creation: { ephemeral_1h_input_tokens: o.w1, ephemeral_5m_input_tokens: o.w5 || 0 } }
          : {}),
        ...(o.think !== undefined ? { output_tokens_details: { thinking_tokens: o.think } } : {}),
      },
    },
  });

function audit(files, args = ['2020-01-01', '--json']) {
  const home = homeWith(files);
  const r = runHome(home, args);
  fs.rmSync(home, { recursive: true, force: true });
  return r;
}
const parse = (r) => {
  try {
    return JSON.parse(r.out);
  } catch {
    return null;
  }
};
const near = (a, b) => Math.abs(a - b) < 0.01;

// -- dedupe: 3 content blocks of ONE response count once
{
  const d = parse(audit({ 'main.jsonl': [
    call({ id: 'm1', req: 'r1', o: 1000000 }),
    call({ id: 'm1', req: 'r1', o: 1000000 }),
    call({ id: 'm1', req: 'r1', o: 1000000 }),
    call({ id: 'm2', req: 'r2', o: 1000000 }),
  ] }));
  check('dedupe: 3 bloques de una misma respuesta cuentan UNA vez ($50, no $100)',
    d && near(d.lanes.main.cost, 50), d && 'got ' + d.lanes.main.cost);
  check('dedupe: reporta lineas, duplicadas y unicas (4 / 2 / 2)',
    d && d.dedupe && d.dedupe.lines === 4 && d.dedupe.duplicates === 2 && d.dedupe.unique === 2,
    d && JSON.stringify(d.dedupe));
}
// -- dedupe keeps the largest output_tokens when streaming snapshots disagree
{
  const d = parse(audit({ 'main.jsonl': [
    call({ id: 'm1', req: 'r1', o: 100 }),
    call({ id: 'm1', req: 'r1', o: 1000000 }),
  ] }));
  check('dedupe: si los duplicados difieren, gana el output mas grande ($25)',
    d && near(d.lanes.main.cost, 25), d && 'got ' + d.lanes.main.cost);
}

// -- prices (claude-api skill, "Current Models", cached 2026-09-25)
{
  const d = parse(audit({ 'main.jsonl': [
    call({ model: 'claude-sonnet-5-5', o: 1000000 }),
    call({ model: 'claude-opus-5-5', o: 1000000, cr: 1000000 }),
    call({ model: 'claude-fable-5-1', cr: 1000000 }),
  ] }));
  const by = (m) => d && d.lanes.main.models.find((x) => x.model === m);
  check('precio: claude-sonnet-5-5 1M output = $10 y NO queda sin precio',
    by('claude-sonnet-5-5') && near(by('claude-sonnet-5-5').cost, 10) && d.unknownModels.length === 0,
    d && JSON.stringify({ m: by('claude-sonnet-5-5'), u: d.unknownModels }));
  check('precio: claude-opus-5-5 = $4/$20, cache read $0,20 -> 1M out + 1M cacheR = $20,20',
    by('claude-opus-5-5') && near(by('claude-opus-5-5').cost, 20.2),
    by('claude-opus-5-5') && 'got ' + by('claude-opus-5-5').cost);
  check('precio: claude-fable-5-1 cache read $0,25/MTok',
    by('claude-fable-5-1') && near(by('claude-fable-5-1').cost, 0.25),
    by('claude-fable-5-1') && 'got ' + by('claude-fable-5-1').cost);
}

// -- cache writes: 1h TTL bills 2x input; with no breakdown assume 5m (1.25x)
{
  const d1 = parse(audit({ 'main.jsonl': [call({ cw: 1000000, w1: 1000000 })] }));
  const d5 = parse(audit({ 'main.jsonl': [call({ cw: 1000000 })] }));
  check('cache write 1h = 2x input (1M en Opus 5 = $10)',
    d1 && near(d1.lanes.main.cost, 10), d1 && 'got ' + d1.lanes.main.cost);
  check('cache write sin desglose = 1.25x input (1M en Opus 5 = $6,25)',
    d5 && near(d5.lanes.main.cost, 6.25), d5 && 'got ' + d5.lanes.main.cost);
}

// -- a model with no price is LOUD, and a zero-token <synthetic> is not noise
{
  const files = { 'main.jsonl': [
    call({ o: 1000000 }),
    call({ model: 'claude-from-the-future-9', o: 1000000 }),
    call({ model: '<synthetic>' }),
  ] };
  const j = parse(audit(files));
  check('sin precio: el JSON trae unpriced con modelo, llamadas y % de tokens (50%)',
    j && Array.isArray(j.unpriced) && j.unpriced.length === 1 &&
      j.unpriced[0].model === 'claude-from-the-future-9' && j.unpriced[0].msgs === 1 &&
      near(j.unpriced[0].pctOfTokens, 50),
    j && JSON.stringify(j.unpriced));
  const t = audit(files, ['2020-01-01']);
  check('sin precio: el aviso va ARRIBA, antes de la primera tabla',
    t.out.includes('SIN PRECIO') && t.out.indexOf('SIN PRECIO') < t.out.indexOf('HILO PRINCIPAL'),
    t.out.slice(0, 160));
  check('sin precio: sin --strict sale con codigo 0', t.status === 0, 'status ' + t.status);
  const s = audit(files, ['2020-01-01', '--strict']);
  check('sin precio: --strict sale con codigo 2 y sigue imprimiendo el aviso',
    s.status === 2 && s.out.includes('SIN PRECIO'), 'status ' + s.status);
}

// -- the window is per MESSAGE timestamp, not per file mtime
{
  const d = parse(audit({ 'main.jsonl': [
    call({ ts: '2025-12-31T23:59:59Z', o: 1000000 }),
    call({ ts: '2026-01-02T00:00:00Z', o: 1000000 }),
    call({ o: 1000000 }),
  ] }, ['2026-01-01', '--json']));
  check('ventana: descarta mensajes anteriores a since; sin timestamp se cuenta ($50)',
    d && near(d.lanes.main.cost, 50), d && 'got ' + d.lanes.main.cost);
}

// -- a file that mixes models is priced per message
{
  const d = parse(audit({ 'main.jsonl': [
    call({ model: 'claude-opus-5', o: 1000000 }),
    call({ model: 'claude-sonnet-5', o: 1000000 }),
  ] }));
  check('archivo con dos modelos: costo por mensaje ($25 + $10 = $35)',
    d && d.topTranscripts.length === 1 && near(d.topTranscripts[0].cost, 35),
    d && JSON.stringify(d.topTranscripts));
}

// -- context KPIs: average, compactions (a >40% drop from >100K) and where they fire
{
  const lines = [100000, 200000, 300000, 50000, 120000].map((cr, n) =>
    call({ id: 'c' + n, req: 'q' + n, ts: `2026-02-01T00:0${n}:00Z`, cr }));
  const d = parse(audit({ 'main.jsonl': lines }));
  check('contexto promedio del hilo principal = 154000',
    d && d.context && Math.round(d.context.avg) === 154000, d && JSON.stringify(d.context));
  check('compactaciones: 1 sola, a mediana 300000',
    d && d.context && d.context.compactions.count === 1 && d.context.compactions.medianBefore === 300000,
    d && JSON.stringify(d.context));
}

// -- effort actually applied, and how much of the output is thinking
{
  const d = parse(audit({ 'main.jsonl': [
    call({ id: 'e1', req: 'e1', effort: 'max', o: 1000, think: 900 }),
    call({ id: 'e2', req: 'e2', effort: 'max', o: 1000, think: 900 }),
    call({ id: 'e3', req: 'e3', effort: 'high', o: 1000, think: 900 }),
  ] }));
  check('effort aplicado: llamadas por nivel (max 2, high 1)',
    d && d.effort && d.effort.max === 2 && d.effort.high === 1, d && JSON.stringify(d.effort));
  check('thinking = 90% del output',
    d && d.thinking && near(d.thinking.pctOfOutput, 90), d && JSON.stringify(d.thinking));
}

// -- model mix of the subagent lane: how many runs went to each model
{
  const d = parse(audit({
    'main.jsonl': [call({ model: 'claude-sonnet-5-5', o: 1000000 })],
    's1/subagents/a1.jsonl': [call({ id: 'h1', req: 'h1', model: 'claude-haiku-4-5-20251001', o: 1000000 })],
    's1/subagents/a2.jsonl': [
      call({ id: 's1', req: 's1', model: 'claude-sonnet-5-5', o: 500000 }),
      call({ id: 's1b', req: 's1b', model: 'claude-sonnet-5-5', o: 500000 }),
    ],
    's1/subagents/a3.jsonl': [call({ id: 's2', req: 's2', model: 'claude-sonnet-5-5', o: 1000000 })],
  }));
  const mix = d && d.subagentMix;
  const by = (m) => Array.isArray(mix) && mix.find((x) => x.model === m);
  check('mix subagentes: 3 corridas -> sonnet 2, haiku 1 (el hilo principal no cuenta)',
    by('claude-sonnet-5-5') && by('claude-sonnet-5-5').runs === 2 && by('claude-sonnet-5-5').calls === 3 &&
      by('claude-haiku-4-5-20251001') && by('claude-haiku-4-5-20251001').runs === 1 && mix.length === 2,
    JSON.stringify(mix));
  check('mix subagentes: costo por modelo (haiku $5, sonnet $20) y % de corridas (33 / 67)',
    by('claude-haiku-4-5-20251001') && near(by('claude-haiku-4-5-20251001').cost, 5) &&
      near(by('claude-sonnet-5-5').cost, 20) &&
      Math.round(by('claude-haiku-4-5-20251001').pctOfRuns) === 33 &&
      Math.round(by('claude-sonnet-5-5').pctOfRuns) === 67,
    JSON.stringify(mix));
  const t = audit({
    's1/subagents/a1.jsonl': [call({ id: 's1', req: 's1', model: 'claude-sonnet-5-5', o: 1000 })],
  }, ['2020-01-01']);
  check('mix subagentes: el texto lo muestra y avisa cuando no hay ni una corrida en Haiku',
    t.out.includes('MIX DE MODELOS EN SUBAGENTES') && /haiku/i.test(t.out.slice(t.out.indexOf('MIX DE MODELOS'))),
    t.out.slice(-400));
}

fs.rmSync(sandbox, { recursive: true, force: true });
fs.rmSync(emptyHome, { recursive: true, force: true });

console.log('');
console.log(`${pass}/${pass + fail} passed`);
process.exit(fail === 0 ? 0 : 1);
