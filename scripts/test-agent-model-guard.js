#!/usr/bin/env node
// Suite for hooks/agent-model-guard.js.
//
//   node ~/.claude/scripts/test-agent-model-guard.js
//
// Mutation-test it by inverting EXPENSIVE to also match sonnet: case 3 fails.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const HOME = process.env.USERPROFILE || process.env.HOME;
const HOOK = path.join(HOME, '.claude', 'hooks', 'agent-model-guard.js');
const MARKER = 'OPUS_AUTORIZADO_POR_EL_USUARIO';

let pass = 0;
let fail = 0;

function check(name, cond, detail) {
  if (cond) { console.log('PASS  ' + name); pass += 1; }
  else { console.log('FAIL  ' + name + (detail ? '  -> ' + detail : '')); fail += 1; }
}

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'modelguard-'));

function run(payload, extraEnv) {
  try {
    return execFileSync(process.execPath, [HOOK], {
      input: typeof payload === 'string' ? payload : JSON.stringify(payload),
      encoding: 'utf8',
      timeout: 20000,
      env: { ...process.env, USERPROFILE: sandbox, HOME: sandbox, ...(extraEnv || {}) },
    });
  } catch (e) {
    return '__THREW__:' + (e && e.message);
  }
}

const dispatch = (model, prompt) => ({
  session_id: 'test-guard',
  tool_name: 'Agent',
  tool_input: { subagent_type: 'kai-asistente', model, prompt: prompt || 'hacé algo' },
});

function decisionOf(out) {
  try { return JSON.parse(out).hookSpecificOutput.permissionDecision; } catch { return null; }
}

// --- lo que el orquestador SÍ puede decidir solo ---
check('sin model -> pasa (decide el orquestador)',
  run(dispatch(undefined)).trim() === '', JSON.stringify(run(dispatch(undefined)).slice(0, 120)));

check('model sonnet -> pasa', run(dispatch('sonnet')).trim() === '');
check('model haiku -> pasa (la eleccion barata es suya)', run(dispatch('haiku')).trim() === '');
check('model claude-sonnet-5 -> pasa', run(dispatch('claude-sonnet-5')).trim() === '');
check('model claude-haiku-4-5 -> pasa', run(dispatch('claude-haiku-4-5')).trim() === '');

// --- lo que requiere autorizacion del usuario ---
check('model opus -> DENIEGA', decisionOf(run(dispatch('opus'))) === 'deny',
  run(dispatch('opus')).slice(0, 120));
check('model claude-opus-5 -> DENIEGA', decisionOf(run(dispatch('claude-opus-5'))) === 'deny');
check('model claude-opus-5-5 -> DENIEGA (el caso real de hoy)',
  decisionOf(run(dispatch('claude-opus-5-5'))) === 'deny');
check('model fable -> DENIEGA', decisionOf(run(dispatch('fable'))) === 'deny');
check('model best -> DENIEGA (alias que resuelve al mas caro)',
  decisionOf(run(dispatch('best'))) === 'deny');
check('model OPUS en mayusculas -> DENIEGA (no se escapa por el case)',
  decisionOf(run(dispatch('OPUS'))) === 'deny');
check('model "  opus  " con espacios -> DENIEGA',
  decisionOf(run(dispatch('  opus  '))) === 'deny');

// --- los dos canales de autorizacion ---
check('opus + marcador en el prompt -> PASA',
  run(dispatch('opus', 'diagnostica esto. ' + MARKER)).trim() === '');
check('opus + env CLAUDE_OPUS_SUBAGENTS=allow -> PASA',
  run(dispatch('opus'), { CLAUDE_OPUS_SUBAGENTS: 'allow' }).trim() === '');
check('env con otro valor NO autoriza',
  decisionOf(run(dispatch('opus'), { CLAUDE_OPUS_SUBAGENTS: 'no' })) === 'deny');

// --- el mensaje de denegacion tiene que ser accionable ---
{
  const out = run(dispatch('opus'));
  let reason = '';
  try { reason = JSON.parse(out).hookSpecificOutput.permissionDecisionReason; } catch {}
  check('el motivo dice que re-despache con sonnet o haiku',
    reason.includes('sonnet') && reason.includes('haiku'), reason.slice(0, 120));
  check('el motivo explica como autorizar con el marcador', reason.includes(MARKER));
  check('el motivo avisa que queda registrado', /registrado|audita/.test(reason));
}

// --- auditoria ---
{
  const logPath = path.join(sandbox, '.claude', 'hooks', 'state', 'opus-authorizations.log');
  const before = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean).length : 0;
  run(dispatch('opus', 'dale ' + MARKER));
  const after = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean).length : 0;
  check('cada autorizacion queda logueada para auditar', after === before + 1,
    `antes=${before} despues=${after}`);
}

// --- no se mete donde no lo llaman ---
check('otra tool (Read) -> pasa sin opinar',
  run({ session_id: 's', tool_name: 'Read', tool_input: { file_path: 'x', model: 'opus' } }).trim() === '');
check('Task tambien esta cubierto (nombre viejo del tool)',
  decisionOf(run({ session_id: 's', tool_name: 'Task', tool_input: { model: 'opus', prompt: 'x' } })) === 'deny');

// --- falla abierta ---
check('stdin corrupto -> deja pasar, no bloquea',
  run('esto no es json').trim() === '');
check('payload vacio -> deja pasar', run({}).trim() === '');
check('tool_input ausente -> deja pasar',
  run({ session_id: 's', tool_name: 'Agent' }).trim() === '');

// --- via 2: el modelo caro viene del frontmatter del agente, no del despacho ---
{
  const proj = path.join(sandbox, 'proyecto');
  const agents = path.join(proj, '.claude', 'agents');
  fs.mkdirSync(agents, { recursive: true });
  fs.writeFileSync(path.join(agents, 'jarvis.md'),
    '---\nname: jarvis\nmodel: claude-opus-4-8\neffort: medium\n---\ncuerpo\n');
  fs.writeFileSync(path.join(agents, 'copy.md'),
    '---\nname: copy\nmodel: sonnet\neffort: medium\n---\ncuerpo\n');

  const noModel = (type, cwd) => ({
    session_id: 'test-fm', tool_name: 'Agent', cwd: cwd || proj,
    tool_input: { subagent_type: type, prompt: 'hacé algo' },
  });

  check('sin model en el despacho pero frontmatter opus -> DENIEGA',
    decisionOf(run(noModel('jarvis'))) === 'deny', run(noModel('jarvis')).slice(0, 150));

  {
    const out = run(noModel('jarvis'));
    let reason = '';
    try { reason = JSON.parse(out).hookSpecificOutput.permissionDecisionReason; } catch {}
    check('el motivo dice que el opus vino del frontmatter',
      reason.includes('frontmatter del agente'), reason.slice(0, 160));
  }

  check('sin model y frontmatter sonnet -> pasa',
    run(noModel('copy')).trim() === '', run(noModel('copy')).slice(0, 150));

  check('agente inexistente -> pasa (no inventa un modelo)',
    run(noModel('no-existe')).trim() === '');

  // busca hacia arriba desde un subdirectorio, como resuelve Claude Code
  const deep = path.join(proj, 'sub', 'mas', 'profundo');
  fs.mkdirSync(deep, { recursive: true });
  check('encuentra la definicion subiendo desde un subdirectorio',
    decisionOf(run(noModel('jarvis', deep))) === 'deny');

  // el despacho explicito con sonnet gana sobre un frontmatter opus
  check('frontmatter opus + despacho pide sonnet -> pasa (gana el despacho)',
    run({ session_id: 's', tool_name: 'Agent', cwd: proj,
          tool_input: { subagent_type: 'jarvis', model: 'sonnet', prompt: 'x' } }).trim() === '');

  check('frontmatter opus + marcador -> PASA',
    run({ session_id: 's', tool_name: 'Agent', cwd: proj,
          tool_input: { subagent_type: 'jarvis', prompt: 'dale ' + MARKER } }).trim() === '');

  check('subagent_type con path traversal -> no lee nada raro, pasa',
    run({ session_id: 's', tool_name: 'Agent', cwd: proj,
          tool_input: { subagent_type: '../../../etc/passwd', prompt: 'x' } }).trim() === '');
}

// --- effort tiers: general-purpose / untyped dispatches go to task-medium ---
// The Agent tool has no `effort` parameter; effort comes from the agent's
// frontmatter. Untyped work is redirected to the default tier so it never
// runs at the session's effort.
{
  const userAgents = path.join(sandbox, '.claude', 'agents');
  const tierFile = path.join(userAgents, 'task-medium.md');
  let gp = (extra) => ({
    session_id: 'test-tier', tool_name: 'Agent', cwd: sandbox,
    tool_input: { subagent_type: 'general-purpose', description: 'd', prompt: 'hacé algo',
                  run_in_background: true, ...(extra || {}) },
  });
  const updatedOf = (out) => {
    try { return JSON.parse(out).hookSpecificOutput.updatedInput || null; } catch { return null; }
  };

  // tier agent absent: redirecting would break the dispatch, so leave it alone
  check('tier: task-medium no existe -> general-purpose pasa intacto',
    run(gp()).trim() === '', run(gp()).slice(0, 150));

  fs.mkdirSync(userAgents, { recursive: true });
  fs.writeFileSync(tierFile, '---\nname: task-medium\neffort: medium\n---\ncuerpo\n');

  // A running session loads its agent registry at startup and never sees an
  // agent created later (measured live: "Agent type 'task-medium' not found").
  // Redirect only when the session's transcript was born after the tier file.
  const oldTranscript = path.join(sandbox, 'old-session.jsonl');
  fs.writeFileSync(oldTranscript, '{}\n');
  const past = new Date(Date.now() - 3600 * 1000);
  fs.utimesSync(tierFile, new Date(), new Date());
  const tierBorn = fs.statSync(tierFile).mtimeMs;
  const newTranscript = path.join(sandbox, 'new-session.jsonl');
  fs.writeFileSync(newTranscript, '{}\n');
  const withTranscript = (p, t) => ({ ...p, transcript_path: t });

  {
    const p = withTranscript(gp(), oldTranscript);
    fs.utimesSync(tierFile, new Date(tierBorn + 3600 * 1000), new Date(tierBorn + 3600 * 1000));
    check('tier: sesion que arranco ANTES del tier -> no redirige (no lo tiene cargado)',
      run(p).trim() === '', run(p).slice(0, 150));
    fs.utimesSync(tierFile, past, past);
  }
  check('tier: sin transcript_path -> no redirige (no se puede saber)',
    run(gp()).trim() === '');

  const _gp = gp;
  // the remaining tier cases come from a session born after the tier file
  // eslint-disable-next-line no-func-assign
  gp = (extra) => withTranscript(_gp(extra), newTranscript);

  {
    const out = run(gp());
    const upd = updatedOf(out);
    check('tier: general-purpose -> redirige a task-medium',
      upd && upd.subagent_type === 'task-medium', out.slice(0, 200));
    check('tier: la redireccion va con allow (si no, CC usa el input original)',
      decisionOf(out) === 'allow', out.slice(0, 200));
    check('tier: conserva prompt, description y run_in_background',
      upd && upd.prompt === 'hacé algo' && upd.description === 'd' && upd.run_in_background === true);
  }

  {
    const out = run({ session_id: 's', tool_name: 'Agent', cwd: sandbox,
                      transcript_path: newTranscript,
                      tool_input: { prompt: 'sin tipo', model: 'haiku' } });
    const upd = updatedOf(out);
    check('tier: despacho sin subagent_type -> task-medium, conserva model',
      upd && upd.subagent_type === 'task-medium' && upd.model === 'haiku', out.slice(0, 200));
  }

  for (const t of ['task-low', 'task-high', 'Explore', 'copy']) {
    check(`tier: ${t} explicito -> no se toca`,
      run({ session_id: 's', tool_name: 'Agent', cwd: sandbox,
            tool_input: { subagent_type: t, prompt: 'x' } }).trim() === '');
  }

  check('tier: general-purpose + opus sin autorizar -> DENIEGA (gana la politica de modelo)',
    decisionOf(run(gp({ model: 'opus' }))) === 'deny');

  {
    const out = run(gp({ model: 'opus', prompt: 'dale ' + MARKER }));
    const upd = updatedOf(out);
    check('tier: general-purpose + opus autorizado -> redirige y conserva opus',
      decisionOf(out) === 'allow' && upd && upd.subagent_type === 'task-medium' && upd.model === 'opus',
      out.slice(0, 200));
  }

  check('tier: tool_input ausente -> sigue pasando',
    run({ session_id: 's', tool_name: 'Agent' }).trim() === '');
}

fs.rmSync(sandbox, { recursive: true, force: true });

console.log('');
console.log(`${pass}/${pass + fail} passed`);
process.exit(fail === 0 ? 0 : 1);
