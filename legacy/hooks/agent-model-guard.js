#!/usr/bin/env node
// agent-model-guard.js — PreToolUse(Agent|Task|SendMessage).
//
// POLICY (set by the user, 2026-09-28):
//   Opus for a subagent ONLY when the user asked for it. When the orchestrator
//   decides on its own, it picks freely between haiku and sonnet according to
//   the task. That last choice stays the orchestrator's — this guard does not
//   touch it.
//
// WHY A HOOK AND NOT A SETTING: `CLAUDE_CODE_SUBAGENT_MODEL` is precedence 3;
// an explicit `model` on the dispatch is precedence 1 and beats it. And
// `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` wins, but pins EVERY subagent to one
// model — it would also take haiku away from the orchestrator. Neither fits the
// policy. A PreToolUse hook is precedence-independent: it sees the dispatch as
// it is and rules on it.
//
// MEASURED, September 2026, 2,013 dispatches:
//   478 (23.7%) asked for opus explicitly — including agents whose own
//   definition says sonnet (copy@opus 101, red-copy-motor@opus 78,
//   seguridad@opus 30). The orchestrator was overriding them, correctly
//   following superpowers:subagent-driven-development, which tells it to use
//   "the most capable available model" for judgment work.
//
// AUTHORIZING OPUS — two channels, both auditable:
//   1. Per dispatch: the orchestrator includes the exact marker
//      OPUS_AUTORIZADO_POR_EL_USUARIO in the prompt. It may only do that when
//      the user asked for Opus in their own words. Every use is logged.
//   2. Per session: run with CLAUDE_OPUS_SUBAGENTS=allow in the environment.
//
//   3. Judgment role (set by the user, 2026-10-20 for reviews, widened 2026-10-22
//      to plans and specs): writing a plan, a spec or a design, and reviewing an
//      implementation, run on Opus — ALWAYS. The guard does not just allow it: it
//      rewrites the dispatch's model to opus, whatever was asked. A stronger model
//      plans and reviews; sonnet and haiku only execute. Measured cause: the
//      orchestrator kept handing plan writing to sonnet subagents (memory #3689),
//      and the user had to stop them. Implementers still need channel 1 or 2.
//
// Every authorization lands in hooks/state/opus-authorizations.log so the user
// can audit whether the marker is being used honestly.
//
// Fails OPEN: any error allows the dispatch. A broken guard must never block work.

const fs = require('fs');
const os = require('os');
const path = require('path');

const MARKER = 'OPUS_AUTORIZADO_POR_EL_USUARIO';
const STATE_DIR = path.join(os.homedir(), '.claude', 'hooks', 'state');
const LOG = path.join(STATE_DIR, 'opus-authorizations.log');

// Opus- and Fable-tier ids and aliases. Sonnet and Haiku are never blocked.
const EXPENSIVE = /^(opus|fable|mythos|best|claude-(opus|fable|mythos)\b)/i;

const JUDGMENT_MODEL = 'opus';
const JUDGMENT_TYPES = new Set([
  'Plan', 'sdd-propose', 'sdd-spec', 'sdd-design', 'sdd-tasks', 'sdd-verify',
  'jd-judge-a', 'jd-judge-b', 'reviewer', 'code-reviewer', 'superpowers:code-reviewer',
]);
// Both anchored at the start, so "Implement phase 3 from plan" and "Implement the
// review endpoint" stay implementers.
const REVIEW_DESCRIPTION = /^\s*(re-?review|final\b.*\breview|review|judge|revis)/i;
const PLAN_DESCRIPTION =
  /^\s*((write|draft|create|redact\w*|escrib\w*|elabor\w*|arm\w*|crea\w*)\s+(the\s+|an?\s+|el\s+|la\s+|una?\s+)?)?(implementation\s+|phase\s+)?(plan|spec|design|diseñ)/i;
// Openings of superpowers' task-reviewer-prompt.md and re-review-prompt.md.
const REVIEWER_PROMPT = /^\s*You are (re-)?reviewing\b/;
// The two planning entry points. Searched anywhere in the prompt, so a fix brief that only
// names them (an edit to commands/plan-fases.md) must not pass for a planner.
const PLANNING_PROMPT = /\/plan-fases\b|writing-plans\b/;

function isJudgmentDispatch(input) {
  // The fix agent implements: whatever its description says, it keeps its own model and
  // the fix contract.
  if (input.subagent_type === 'jd-fix-agent') return false;
  if (JUDGMENT_TYPES.has(input.subagent_type)) return true;
  const description = String(input.description || '');
  if (REVIEW_DESCRIPTION.test(description) || PLAN_DESCRIPTION.test(description)) return true;
  const prompt = String(input.prompt || '');
  if (REVIEWER_PROMPT.test(prompt)) return true;
  return PLANNING_PROMPT.test(prompt) && !safeIsFixDispatch('Agent', input);
}

function isExpensive(model) {
  if (!model || typeof model !== 'string') return false;
  return EXPENSIVE.test(model.trim());
}

// A dispatch with no `model` is not automatically cheap: the agent's own
// definition may pin an expensive one (measured: Red Kainet's `jarvis` is
// `model: claude-opus-4-8`). Resolve the definition so the policy covers both
// routes. Project agents shadow user agents, same as Claude Code resolves them.
function frontmatterModel(subagentType, cwd) {
  if (!subagentType || !/^[\w.-]+$/.test(subagentType)) return null;
  const candidates = [];
  if (cwd) {
    let dir = cwd;
    for (let i = 0; i < 6; i++) {
      candidates.push(path.join(dir, '.claude', 'agents', subagentType + '.md'));
      const up = path.dirname(dir);
      if (up === dir) break;
      dir = up;
    }
  }
  candidates.push(path.join(os.homedir(), '.claude', 'agents', subagentType + '.md'));

  for (const file of candidates) {
    let head;
    try {
      if (!fs.existsSync(file)) continue;
      head = fs.readFileSync(file, 'utf8').slice(0, 4096);
    } catch {
      continue;
    }
    const fm = head.split('---')[1];
    if (!fm) continue;
    const m = fm.match(/^model:\s*(.+)$/m);
    return m ? m[1].trim() : null; // first definition found wins, as CC resolves it
  }
  return null;
}

// EFFORT TIERS (2026-10-05): the Agent tool has no `effort` parameter, so the
// only per-dispatch effort lever is the agent type, whose frontmatter declares
// it (task-low / task-medium / task-high in ~/.claude/agents/). An untyped or
// general-purpose dispatch would run at the session's effort; redirect it to
// the default tier. Skipped when the tier file is missing: a redirect to an
// unknown type would break the dispatch.
const DEFAULT_TIER = 'task-medium';

//
// A running session loads its agent registry once, at startup (measured live
// 2026-10-05: "Agent type 'task-medium' not found" in a session opened before
// the tier existed). So redirect only when the session's transcript was born
// after the tier file; when that cannot be told, leave the dispatch alone.
function tierRedirect(input, transcriptPath) {
  const type = input.subagent_type;
  if (type && type !== 'general-purpose') return null;
  if (!transcriptPath) return null;
  try {
    const tierFile = path.join(os.homedir(), '.claude', 'agents', DEFAULT_TIER + '.md');
    if (!fs.existsSync(tierFile)) return null;
    const transcript = fs.statSync(transcriptPath);
    const sessionBorn = transcript.birthtimeMs || transcript.ctimeMs;
    if (!(sessionBorn > fs.statSync(tierFile).mtimeMs)) return null;
  } catch {
    return null;
  }
  return { ...input, subagent_type: DEFAULT_TIER };
}

// `updatedInput` only takes effect with an explicit decision; without one
// Claude Code proceeds with the original input. Deny rules still override it.
function allowWith(updatedInput) {
  if (!updatedInput) return;
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        updatedInput,
      },
    })
  );
}

function logAuthorization(entry) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.appendFileSync(LOG, JSON.stringify(entry) + '\n');
  } catch { /* logging must never break the dispatch */ }
}

function deny(model, reason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    })
  );
}

// The rule must never block work by crashing: any error means allow. The require
// lives inside the try on purpose: a missing or broken rules file at module load
// would otherwise kill the hook and drop the model rules with it. Node caches it.
function safeFixViolation(toolName, input) {
  try {
    const { fixRoundViolation } = require('./fix-round-rules');
    return fixRoundViolation({ toolName, input });
  } catch {
    return null;
  }
}

// Same fail-open contract as safeFixViolation: a broken rules file means "not a fix".
function safeIsFixDispatch(toolName, input) {
  try {
    const { isFixDispatch } = require('./fix-round-rules');
    return isFixDispatch({ toolName, input });
  } catch {
    return false;
  }
}

function main() {
  let raw = '';
  try {
    raw = fs.readFileSync(0, 'utf8');
  } catch {
    return;
  }

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return;
  }

  const tool = payload.tool_name;
  if (tool !== 'Agent' && tool !== 'Task' && tool !== 'SendMessage') return;

  const input = payload.tool_input;
  if (!input || typeof input !== 'object') return;

  // A message to a running agent can carry a fix round too, but it has no model to
  // police: it only goes through the fix-contract rule, never the model rules below.
  if (tool === 'SendMessage') {
    const reason = safeFixViolation(tool, input);
    if (reason) deny(null, reason);
    return;
  }

  const subagentType = input.subagent_type || '(sin tipo)';
  const redirected = tierRedirect(input, payload.transcript_path);

  // Channel 3: plans, specs and reviews run on Opus whatever the dispatch asked.
  if (isJudgmentDispatch(input)) {
    logAuthorization({
      at: new Date().toISOString(),
      via: 'judgment role, forced ' + JUDGMENT_MODEL,
      requested: input.model || '(frontmatter/default)',
      subagentType,
      session: payload.session_id,
      description: String(input.description || '').slice(0, 120),
    });
    return allowWith({ ...(redirected || input), model: JUDGMENT_MODEL });
  }

  // Fix rounds: after the judgment return, so reviews and re-reviews are never
  // held to the fix contract, and before the model check so a bad fix brief is
  // rejected whatever model it asked for.
  const fixReason = safeFixViolation(tool, input);
  if (fixReason) return deny(input.model, fixReason);

  // Two routes to an expensive model: the dispatch asks for one, or the agent's
  // own definition pins one. The policy covers both.
  let model = input.model;
  let via = 'despacho';
  if (!isExpensive(model) && !model) {
    const fm = frontmatterModel(input.subagent_type, payload.cwd);
    if (isExpensive(fm)) {
      model = fm;
      via = 'frontmatter del agente';
    }
  }

  // Cheap, or the orchestrator's call to make. Pass.
  if (!isExpensive(model)) return allowWith(redirected);

  const prompt = String(input.prompt || '');

  // Channel 2: the whole session is authorized.
  if (String(process.env.CLAUDE_OPUS_SUBAGENTS || '').toLowerCase() === 'allow') {
    logAuthorization({
      at: new Date().toISOString(),
      via: 'env CLAUDE_OPUS_SUBAGENTS=allow (' + via + ')',
      model,
      subagentType,
      session: payload.session_id,
    });
    return allowWith(redirected);
  }

  // Channel 1: the dispatch carries the marker.
  if (prompt.includes(MARKER)) {
    logAuthorization({
      at: new Date().toISOString(),
      via: 'marker in prompt (' + via + ')',
      model,
      subagentType,
      session: payload.session_id,
      promptHead: prompt.slice(0, 300),
    });
    return allowWith(redirected);
  }

  deny(
    model,
    `POLÍTICA DE MODELO: los subagentes en Opus/Fable los autoriza el usuario, no tú.\n\n` +
      `Despacho bloqueado: subagent_type "${subagentType}" con model "${model}" (via: ${via}).\n\n` +
      `Qué hacer AHORA, sin preguntar:\n` +
      `  Vuelve a despachar el mismo trabajo con "sonnet", o con "haiku" si la tarea es mecánica ` +
      `y el brief ya trae todo resuelto. Esa elección es tuya y no está restringida.\n\n` +
      `Cuándo SÍ puedes usar Opus:\n` +
      `  Planes, specs, diseños y revisiones van SIEMPRE en Opus y este guard los fuerza solo ` +
      `(descripción que empiece con "Plan"/"Spec"/"Design"/"Write ... plan"/"Review"/"Judge", ` +
      `agentes Plan/sdd-propose/sdd-spec/sdd-design/sdd-tasks/sdd-verify, o un prompt con ` +
      `/plan-fases). Este despacho no es uno de esos.\n` +
      `  Para un implementador, solo si el usuario lo pidió con sus propias palabras en esta conversación. En ese ` +
      `caso vuelve a despacharlo incluyendo el texto ${MARKER} dentro del prompt del subagente.\n` +
      `  No inventes esa autorización: cada uso queda registrado y el usuario lo audita.\n\n` +
      `Contexto medido de esta instalación: en septiembre, 478 de 2.013 despachos (23,7%) ` +
      `pidieron Opus explícito, muchos sobre agentes cuya propia definición dice sonnet. ` +
      `El costo de un subagente lo domina su CONTEXTO, no su modelo: acota el encargo y ` +
      `pídele que escriba hallazgos a un archivo en vez de acumularlos en contexto.`
  );
}

try {
  main();
} catch {
  // fail open
}
process.exit(0);
