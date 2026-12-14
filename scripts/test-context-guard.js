#!/usr/bin/env node
// Suite for the Stop hook: the UI gate (pre-existing) plus the context advisory
// (hooks/context-guard.js, required in-process by stop-gate.js).
//
//   node ~/.claude/scripts/test-context-guard.js
//
// Mutation-test by raising WARN_AT in context-guard.js: cases 2, 4 and 9 fail.
// Mutation-test the UI gate by deleting the `decision: "block"` line: case 7 fails.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const HOME = process.env.USERPROFILE || process.env.HOME;
const HOOK = path.join(HOME, '.claude', 'hooks', 'stop-gate.js');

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

// Sandbox home: stop-gate writes state under os.homedir()/.claude/hooks/state,
// and on Windows os.homedir() follows USERPROFILE. Real state stays untouched.
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'stopgate-'));
const stateDir = path.join(sandbox, '.claude', 'hooks', 'state');
fs.mkdirSync(stateDir, { recursive: true });

// The guard derives WARN/CUT (60% / 80%) from autoCompactWindow in the sandbox
// home's settings.json: 200K -> WARN at 120K, CUT at 160K.
const settingsFile = path.join(sandbox, '.claude', 'settings.json');
const setWindow = (v) =>
  fs.writeFileSync(settingsFile, v === undefined ? '{}' : JSON.stringify({ autoCompactWindow: v }));
setWindow(200000);

function makeTranscript(name, contextTokens, { subagent = false } = {}) {
  const dir = subagent ? path.join(sandbox, 'sess', 'subagents') : sandbox;
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, name);
  fs.writeFileSync(
    p,
    [
      JSON.stringify({ type: 'user', message: { role: 'user', content: 'hi' } }),
      JSON.stringify({
        type: 'assistant',
        message: {
          role: 'assistant',
          model: 'claude-opus-5',
          usage: {
            input_tokens: 4,
            output_tokens: 100,
            cache_creation_input_tokens: 1000,
            cache_read_input_tokens: Math.max(0, contextTokens - 1104),
          },
        },
      }),
    ].join('\n') + '\n'
  );
  return p;
}

function run(payload, rawInput) {
  try {
    return execFileSync(process.execPath, [HOOK], {
      input: rawInput !== undefined ? rawInput : JSON.stringify(payload),
      encoding: 'utf8',
      timeout: 20000,
      env: { ...process.env, USERPROFILE: sandbox, HOME: sandbox },
    });
  } catch (e) {
    return '__THREW__:' + (e && e.message);
  }
}

let sidN = 0;
const sid = (tag) => `t-${tag}-${++sidN}`;

// 1 — under the threshold: silence.
{
  const t = makeTranscript('low.jsonl', 100000);
  const out = run({ session_id: sid('low'), transcript_path: t });
  check('contexto 100K -> no emite nada', out.trim() === '', JSON.stringify(out.slice(0, 150)));
}

// 2 — crossing WARN: the delegation advice, as a non-blocking systemMessage.
const warnSid = sid('warn');
{
  const t = makeTranscript('warn.jsonl', 130000);
  const out = run({ session_id: warnSid, transcript_path: t });
  let j = null;
  try { j = JSON.parse(out); } catch { /* handled below */ }
  check(
    'contexto 130K (60% de 200K) -> systemMessage con el consejo de delegar lecturas',
    j && j.systemMessage && j.systemMessage.includes('delegá las lecturas'),
    JSON.stringify(out.slice(0, 200))
  );
  check(
    'el aviso de contexto NO bloquea el turno',
    j && j.decision === undefined,
    j ? 'decision=' + j.decision : 'no parseo'
  );
}

// 3 — anti-loop: same session, same threshold, second time.
{
  const t = makeTranscript('warn2.jsonl', 140000);
  const out = run({ session_id: warnSid, transcript_path: t });
  check('mismo session_id de nuevo -> NO repite', out.trim() === '',
    JSON.stringify(out.slice(0, 150)));
}

// 4 — the higher threshold gives different advice.
{
  const t = makeTranscript('cut.jsonl', 170000);
  const out = run({ session_id: sid('cut'), transcript_path: t });
  check(
    'contexto 170K (80% de 200K) -> consejo de cerrar la sesion y /clear',
    out.includes('/clear') && out.includes('Cerrá la sesión'),
    JSON.stringify(out.slice(0, 200))
  );
}

// 5 — subagents run at ~165K by design; the advice is for the orchestrator.
{
  const t = makeTranscript('sub.jsonl', 500000, { subagent: true });
  const out = run({ session_id: sid('sub'), transcript_path: t });
  check('transcript de subagente -> no emite, aunque supere el umbral',
    out.trim() === '', JSON.stringify(out.slice(0, 150)));
}

// 6 — fail-open paths.
{
  const out = run({ session_id: sid('gone'), transcript_path: path.join(sandbox, 'nope.jsonl') });
  check('transcript inexistente -> limpio', !out.startsWith('__THREW__') && out.trim() === '',
    out.slice(0, 150));
}
{
  const out = run(null, 'not json at all');
  check('stdin corrupto -> limpio', !out.startsWith('__THREW__') && out.trim() === '',
    out.slice(0, 150));
}
{
  const out = run({});
  check('payload vacio -> limpio', !out.startsWith('__THREW__') && out.trim() === '',
    out.slice(0, 150));
}

// 7 — REGRESSION: the UI gate must still block. This is the pre-existing
// behaviour the context work must not have broken.
{
  const s = sid('uigate');
  fs.writeFileSync(path.join(stateDir, s + '.ui'), 'src/components/Button.tsx\n');
  const t = makeTranscript('ui.jsonl', 50000);
  const out = run({ session_id: s, transcript_path: t });
  let j = null;
  try { j = JSON.parse(out); } catch { /* handled below */ }
  check('REGRESION: UI editada sin browser -> sigue BLOQUEANDO',
    j && j.decision === 'block' && j.reason.includes('UI GATE'),
    JSON.stringify(out.slice(0, 200)));
}

// 8 — REGRESSION: a rendered UI does not block.
{
  const s = sid('uiok');
  fs.writeFileSync(path.join(stateDir, s + '.ui'), 'src/components/Button.tsx\n');
  fs.writeFileSync(path.join(stateDir, s + '.browser'), '1');
  const t = makeTranscript('uiok.jsonl', 50000);
  const out = run({ session_id: s, transcript_path: t });
  check('REGRESION: UI renderizada -> no bloquea', out.trim() === '',
    JSON.stringify(out.slice(0, 150)));
}

// 9 — both at once: the block carries the context note too, neither is lost.
{
  const s = sid('both');
  fs.writeFileSync(path.join(stateDir, s + '.ui'), 'src/App.tsx\n');
  const t = makeTranscript('both.jsonl', 130000);
  const out = run({ session_id: s, transcript_path: t });
  let j = null;
  try { j = JSON.parse(out); } catch { /* handled below */ }
  check('UI gate + contexto alto -> bloquea Y adjunta el aviso de contexto',
    j && j.decision === 'block' && j.systemMessage.includes('CONTEXTO'),
    JSON.stringify(out.slice(0, 250)));
}

// 10 — a 10MB transcript must be read from the tail, not whole.
{
  const big = path.join(sandbox, 'big.jsonl');
  const filler =
    JSON.stringify({ type: 'user', message: { role: 'user', content: 'x'.repeat(500) } }) + '\n';
  fs.writeFileSync(big, filler.repeat(20000));
  fs.appendFileSync(
    big,
    JSON.stringify({
      type: 'assistant',
      message: {
        role: 'assistant',
        model: 'claude-opus-5',
        usage: {
          input_tokens: 4, output_tokens: 10,
          cache_creation_input_tokens: 1000, cache_read_input_tokens: 299000,
        },
      },
    }) + '\n'
  );
  const t0 = Date.now();
  const out = run({ session_id: sid('big'), transcript_path: big });
  const ms = Date.now() - t0;
  check(`transcript de 10MB: avisa igual y no lo lee entero (${ms}ms total incl. arranque de node)`,
    out.includes('CONTEXTO'), 'emitio=' + out.includes('CONTEXTO'));
}

// 11 — the work this hook adds, isolated from node's startup cost. Node takes
// ~2100ms to boot on this machine, which is why this runs in the Stop process
// instead of on PostToolUse(Read). What must stay small is OUR share.
{
  const t = makeTranscript('perf.jsonl', 300000);
  const { lastContextTokens } = require(path.join(HOME, '.claude', 'hooks', 'context-guard.js'));
  const f = (s) => path.join(stateDir, 'perf-inproc-' + Math.random() + '.' + s);
  // Este caso existe para atrapar UNA regresión: que el guard lea el transcript
  // entero en vez de los últimos 256KB. Los transcripts reales llegan a 275 MB.
  //
  // Medirlo contra un archivo chico no sirve: leerlo entero es igual de rápido y
  // el test pasa con el código roto (comprobado — un mutation que cambia el read
  // a lectura completa daba 19/19). Hay que medirlo contra un archivo GRANDE,
  // donde cola vs entero se separan por dos órdenes de magnitud.
  const gordo = path.join(sandbox, 'latencia-10mb.jsonl');
  const relleno =
    JSON.stringify({ type: 'user', message: { role: 'user', content: 'x'.repeat(500) } }) + '\n';
  fs.writeFileSync(gordo, relleno.repeat(20000)); // ~10MB
  fs.appendFileSync(gordo, JSON.stringify({
    type: 'assistant',
    message: { role: 'assistant', model: 'claude-opus-5',
      usage: { input_tokens: 4, output_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 99000 } },
  }) + '\n');

  const N = 21;
  const muestras = [];
  for (let i = 0; i < N; i++) {
    const a = process.hrtime.bigint();
    lastContextTokens(gordo);
    muestras.push(Number(process.hrtime.bigint() - a) / 1e6);
  }
  muestras.sort((a, b) => a - b);
  const med = muestras[Math.floor(N / 2)];
  // Umbral elegido midiendo LOS DOS casos sobre este mismo archivo de 10MB,
  // 21 corridas cada uno:
  //     cola de 256KB      mediana 0,52ms   p95 0,85ms   max 2,55ms
  //     archivo ENTERO     mediana 16,43ms  p95 35,07ms  max 40,73ms
  // Factor 31,8x. 8ms deja ~9x de margen sobre el ruido del scheduler en el lado
  // bueno y queda 2x por debajo de la mediana del lado roto.
  // (Un umbral de 25ms NO servía: la mediana del código roto pasaba por debajo.)
  check(`sobre un transcript de 10MB lee solo la cola (mediana ${med.toFixed(2)}ms < 8ms)`,
    med < 8, `mediana ${med.toFixed(2)}ms p95 ${muestras[Math.floor(N * 0.95)].toFixed(2)}ms`);
}

// 12 — un subagente desbocado del propio session debe detectarse al cerrar turno.
{
  const s = sid('runaway');
  // <session>.jsonl junto a <session>/subagents/
  const sessName = 'sess-runaway';
  const parent = path.join(sandbox, sessName + '.jsonl');
  fs.writeFileSync(
    parent,
    JSON.stringify({
      type: 'assistant',
      message: {
        role: 'assistant', model: 'claude-opus-5',
        usage: { input_tokens: 4, output_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 50000 },
      },
    }) + '\n'
  );
  const subDir = path.join(sandbox, sessName, 'subagents');
  fs.mkdirSync(subDir, { recursive: true });
  // uno sano (165K) y uno desbocado (530K, el caso real del 2026-09-28)
  for (const [name, ctx] of [['agent-sano.jsonl', 165000], ['agent-desbocado.jsonl', 530000]]) {
    fs.writeFileSync(
      path.join(subDir, name),
      JSON.stringify({
        type: 'assistant',
        message: {
          role: 'assistant', model: 'claude-opus-5-5',
          usage: { input_tokens: 4, output_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: ctx - 1014 },
        },
      }) + '\n'
    );
  }
  const out = run({ session_id: s, transcript_path: parent });
  let j = null;
  try { j = JSON.parse(out); } catch {}
  check('subagente a 530K -> lo denuncia al cerrar turno',
    j && j.systemMessage && j.systemMessage.includes('SUBAGENTE DESBOCADO'),
    JSON.stringify(out.slice(0, 220)));
  check('el subagente sano de 165K NO aparece en el aviso',
    j && j.systemMessage && !j.systemMessage.includes('agent-sano'),
    JSON.stringify(out.slice(0, 220)));
  const out2 = run({ session_id: s, transcript_path: parent });
  check('no repite el aviso del mismo subagente', out2.trim() === '',
    JSON.stringify(out2.slice(0, 150)));
}

// 13 — el aviso tiene que nombrar al agente por su BRIEF, no por el hash del
// archivo: el orquestador reconoce lo que despachó, no "agent-a47451072b19".
{
  const s = sid('brief');
  const sessName = 'sess-brief';
  const parent = path.join(sandbox, sessName + '.jsonl');
  fs.writeFileSync(parent, JSON.stringify({
    type: 'assistant',
    message: { role: 'assistant', model: 'claude-opus-5',
      usage: { input_tokens: 4, output_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 50000 } },
  }) + '\n');
  const subDir = path.join(sandbox, sessName, 'subagents');
  fs.mkdirSync(subDir, { recursive: true });
  fs.writeFileSync(path.join(subDir, 'agent-a99deadbeef.jsonl'),
    JSON.stringify({ type: 'user', message: { role: 'user', content: 'Diagnóstico de causa raíz + plan de fix. SOLO LECTURA en produccion.' } }) + '\n' +
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', model: 'claude-sonnet-5',
      usage: { input_tokens: 4, output_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 500000 } } }) + '\n');
  const out = run({ session_id: s, transcript_path: parent });
  let j = null;
  try { j = JSON.parse(out); } catch {}
  check('el aviso nombra al agente por su brief, no por el hash',
    j && j.systemMessage && j.systemMessage.includes('Diagnóstico de causa raíz'),
    JSON.stringify(out.slice(0, 250)));
  check('el aviso NO se apoya en el nombre de archivo hasheado',
    j && j.systemMessage && !j.systemMessage.includes('agent-a99deadbeef'),
    JSON.stringify(out.slice(0, 250)));
}

// 14 — thresholds follow autoCompactWindow: 60% warns, 80% cuts, below is silent.
{
  const t = makeTranscript('just-below.jsonl', 119000);
  const out = run({ session_id: sid('below'), transcript_path: t });
  check('contexto 119K con ventana 200K (bajo el 60%) -> silencio', out.trim() === '',
    JSON.stringify(out.slice(0, 150)));
}
{
  const t = makeTranscript('cut-edge.jsonl', 160100);
  const out = run({ session_id: sid('cutedge'), transcript_path: t });
  check('contexto justo en el 80% de 200K (160.000 reales) -> consejo de cerrar y /clear',
    out.includes('/clear'), JSON.stringify(out.slice(0, 150)));
}

// 15 — a different window moves the thresholds with it (not hardcoded to 200K).
{
  setWindow(400000); // WARN 240K, CUT 320K
  const quiet = run({ session_id: sid('w400a'), transcript_path: makeTranscript('w400a.jsonl', 130000) });
  check('ventana 400K: 130K sigue en silencio', quiet.trim() === '', JSON.stringify(quiet.slice(0, 150)));
  const warn = run({ session_id: sid('w400b'), transcript_path: makeTranscript('w400b.jsonl', 250000) });
  check('ventana 400K: 250K (62%) avisa', warn.includes('CONTEXTO'), JSON.stringify(warn.slice(0, 150)));
}

// 16 — fail open: no usable autoCompactWindow -> fall back to 300K (WARN 180K).
for (const [label, setter] of [
  ['sin la clave', () => setWindow(undefined)],
  ['valor invalido', () => setWindow('abc')],
  ['por debajo del minimo documentado (100K)', () => setWindow(50000)],
  ['settings.json corrupto', () => fs.writeFileSync(settingsFile, '{not json')],
  ['settings.json inexistente', () => fs.rmSync(settingsFile, { force: true })],
]) {
  setter();
  const quiet = run({ session_id: sid('fb' + label), transcript_path: makeTranscript('fbq.jsonl', 130000) });
  check(`fallback 300K (${label}): 130K en silencio`, quiet.trim() === '', JSON.stringify(quiet.slice(0, 150)));
  const warn = run({ session_id: sid('fbw' + label), transcript_path: makeTranscript('fbw.jsonl', 190000) });
  check(`fallback 300K (${label}): 190K avisa`, warn.includes('CONTEXTO'), JSON.stringify(warn.slice(0, 150)));
}

fs.rmSync(sandbox, { recursive: true, force: true });

console.log('');
console.log(`${pass}/${pass + fail} passed`);
process.exit(fail === 0 ? 0 : 1);
