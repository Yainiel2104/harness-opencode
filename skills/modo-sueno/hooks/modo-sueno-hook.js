#!/usr/bin/env node
"use strict";

// Dream-mode hook: one script for every Claude Code event this skill cares about.
//
//   SessionStart      — after a compact (or any start) remind a flagged session where the night goes.
//   UserPromptSubmit  — read the user's own lines: register authorizations, turn the mode off only
//                       on "apaga el modo sueño", otherwise ask for the nightly report first. Text
//                       Claude Code writes on its own (notifications, other sessions) is ignored.
//   PreToolUse        — the guard: questions to a sleeping user, dangerous commands, scheduled tasks,
//                       edits of the state and the transcript; an authorization only counts if the
//                       transcript has the user's own line for it. Also counts activity so the Stop
//                       can tell progress from a loop.
//   PermissionRequest — a permission dialog must not wait until morning: deny and queue.
//   Stop              — keep the session going while the plan still owes phases or its closure.
//
// State lives per session in MODO_SUENO_DIR (see ./lib/bandera.js); a session without its flag
// file is left completely alone. As a hook this file always exits 0; only the CLI (`prender`,
// `estado`) exits 1 or 2.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { StringDecoder } = require("node:string_decoder");

const bandera = require("./lib/bandera");
const { splitCommands, invocations } = require("./lib/comandos");
const { classify, DEFAULT_WORKTREE_GUARD, MAX_COMMAND_CHARS } = require("./lib/guardia");
const { userLines, parseAuthLine, syntheticPrompt, commandArgsLines } = require("./lib/mensajes");
const { planPhases, pending, decideStop } = require("./lib/fases");

const {
  baseDir,
  stamp,
  flagPath,
  readFlag,
  updateFlag,
  turnOn,
  turnOff,
  addAuthorization,
  readAuthorizations,
  appendCola,
  appendBitacora,
  nextDecisionNumber,
  redactForLog,
  AUTH_TTL_MS,
} = bandera;

const PRENDER_USAGE = "usa: prender --sesion <id> --plan <ruta> --ledger <ruta> [--bitacora <ruta>] [--cola <ruta>]";
const DEFAULT_TOPE = 40;

// When this hook started: the second classify gets what is left of a 15 s budget, because Claude Code
// lets the tool run once the hook passes its 30 s timeout.
const STARTED = Date.now();
const TOTAL_BUDGET_MS = 15000;

// The second classify only starts before this age of the hook. Past it the first hit stands: it denies and
// goes to the cola, because a full second pass could carry the hook beyond its timeout and Claude Code would
// run the tool. Accepted false positive: an authorized command that classifies slowly is denied at night.
const PASS2_DEADLINE_MS = 13000;

// The environment can only shorten the deadline (deny more); the model does not control the hook's environment.
function deadlineMs() {
  const v = process.env.MODO_SUENO_PASS2_DEADLINE_MS;
  return typeof v === "string" && /^\d+$/.test(v) && Number(v) < PASS2_DEADLINE_MS ? Number(v) : PASS2_DEADLINE_MS;
}

// A `prender` call is a node invocation of this hook's CLI, checked through the command
// reader (rule a), never through a text search: mentioning the phrase in a grep, a commit
// message or a push-option is not calling it.
const HOOK_SCRIPT_RE = /modo-sueno-hook\.js$/i;
const SESION_FLAG = "--sesion";

// A command over MAX_COMMAND_CHARS is not parsed. This text search is narrower than "names the hook" so
// a commit message or a grep that mentions the file is not mistaken for a prender call.
const PRENDER_TEXT_RE = /modo-sueno-hook(?:\.js)?["']?\s+["']?prender\b/i;

// MCP tools whose last name segment publishes or destroys something.
const MCP_DENY_RE = /(submit|deploy|publish|release|delete|remove|destroy|drop|merge|push|workflow_run|build_run)/i;

// Tools that leave text to be delivered later, as if the user typed it.
const SCHEDULE_TOOLS = new Set(["CronCreate", "ScheduleWakeup", "RemoteTrigger"]);

const OFF_RE = /^((ok|ya|bueno|listo|porfa|por favor) )*apag(a|ar|alo)( el)? modo sueno( (ya|porfa|por favor|gracias))*$/;
const RECOMENDADA_RE = /recomendad|recommended/i;
const SETTINGS_RE = /\.claude\/+settings(\.local)?\.json$/;

function out(obj) {
  process.stdout.write(JSON.stringify(obj));
}

function emitContext(eventName, text) {
  out({ hookSpecificOutput: { hookEventName: eventName, additionalContext: text } });
}

function denyPreTool(reason) {
  out({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: reason,
    },
  });
}

// Sync writes: process.exit would drop buffered pipe output (same as exitWith in relevo-hook.js).
function exitWith(code, stdout, stderr) {
  if (stdout) fs.writeSync(1, stdout);
  if (stderr) fs.writeSync(2, stderr);
  process.exit(code);
}

// NFD, no accents, lowercase, non-alphanumerics as spaces (same as normalize in relevo-hook.js).
function normalize(s) {
  return String(s)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function readText(p) {
  try {
    return fs.readFileSync(p, "utf8");
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- CLI

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i]);
    if (!a.startsWith("--")) continue;
    const eq = a.indexOf("=");
    if (eq !== -1) {
      flags[a.slice(2, eq)] = a.slice(eq + 1);
      continue;
    }
    const key = a.slice(2);
    const next = argv[i + 1];
    if (typeof next === "string" && !next.startsWith("--")) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = "";
    }
  }
  return flags;
}

function cliPrender(argv) {
  const flags = parseFlags(argv);
  if (!flags.sesion || !flags.plan || !flags.ledger) exitWith(2, "", `${PRENDER_USAGE}\n`);

  // Checked before turnOn: a plan without phases must not leave a flag behind.
  const planText = readText(flags.plan);
  if (planText !== null && planPhases(planText).length === 0) {
    exitWith(1, "", "el plan no tiene fases (### Fase N)\n");
  }

  let flag;
  try {
    flag = turnOn({
      sessionId: flags.sesion,
      plan: flags.plan,
      ledger: flags.ledger,
      bitacora: flags.bitacora || undefined,
      cola: flags.cola || undefined,
    });
  } catch (err) {
    exitWith(1, "", `${(err && err.message) || err}\n`);
  }
  exitWith(
    0,
    `${JSON.stringify({ activo: true, ...flag, fases: planPhases(readText(flag.plan) || "") })}\n`,
    "",
  );
}

function cliEstado(argv) {
  const flags = parseFlags(argv);
  if (!flags.sesion) exitWith(2, "", "usa: estado --sesion <id>\n");
  const flag = readFlag(flags.sesion);
  if (!flag) exitWith(0, '{"activo":false}\n', "");
  if (flag.ilegible) exitWith(0, `${JSON.stringify({ activo: true, ilegible: true, sessionId: String(flags.sesion) })}\n`, "");
  const planText = readText(flag.plan);
  const ledgerText = readText(flag.ledger);
  exitWith(
    0,
    `${JSON.stringify({
      activo: true,
      ...flag,
      pendientes: pending({ planText, ledgerText }),
      autorizaciones: readAuthorizations(flags.sesion),
    })}\n`,
    "",
  );
}

// ---------------------------------------------------------------- UserPromptSubmit

// Each addAuthorization locks and rewrites the whole list, so a prompt full of "autorizo" lines would cost
// quadratic time. A repeated pair is registered once and a prompt registers at most this many distinct pairs;
// the rest are counted so the user repeats them. Failing closed: an unregistered authorization only denies more.
const MAX_AUTHS_PER_PROMPT = 32;

function registerAuthorizations(sessionId, lines) {
  const recorded = [];
  const seen = new Set();
  let ignored = 0;
  for (const line of lines) {
    const parsed = parseAuthLine(line);
    if (!parsed) continue;
    const { tipo, patron } = parsed;
    const key = `${tipo}\0${patron || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (recorded.length >= MAX_AUTHS_PER_PROMPT) {
      ignored++;
      continue;
    }
    try {
      addAuthorization(sessionId, { tipo, patron });
      recorded.push({ tipo, patron });
    } catch {
      // A bad entry never stops the hook; the user simply has to say it again.
    }
  }
  return { recorded, ignored };
}

function shortError(err) {
  return String((err && err.message) || err).replace(/\s+/g, " ").slice(0, 120);
}

function authLine(a) {
  return `Registré la autorización del usuario: ${a.tipo}${a.patron ? ` (solo comandos con "${a.patron}")` : ""}.`;
}

function onUserPrompt(input) {
  if (syntheticPrompt(input.prompt)) return;
  const lines = userLines(input.prompt);
  // Authorizations are registered with or without the flag: they may arrive in the same message
  // that turns the mode on. The file is only a hint: onPreToolUse checks each one against the
  // transcript before it lets anything through.
  const { recorded, ignored } = registerAuthorizations(input.session_id, lines);

  const flag = readFlag(input.session_id);
  if (!flag) return;
  if (lines.length === 0) return;

  const off = lines.some((l) => OFF_RE.test(normalize(l)));
  let text;
  if (off) {
    let offError = null;
    try {
      turnOff(input.session_id);
    } catch (err) {
      offError = err;
    }
    text = offError
      ? `MODO SUEÑO: no pude apagar la bandera (${shortError(offError)}). Bórrala a mano: ${flagPath(input.session_id)}. La guardia sigue prendida.`
      : flag.ilegible
        ? "MODO SUEÑO apagado por el usuario. La bandera estaba ilegible: busca la bitácora y la cola junto al ledger del plan y muéstraselas completas."
      : `MODO SUEÑO apagado por el usuario. Muéstrale completas la bitácora (${flag.bitacora}) y la cola (${flag.cola}): ` +
        "cada decisión con cómo revertirla y lo que espera su OK, con el comando exacto.";
  } else if (flag.ilegible) {
    text =
      `MODO SUEÑO sigue activo, pero la bandera de esta sesión (${flagPath(input.session_id)}) está ilegible. La guardia sigue prendida por seguridad ` +
      'y ninguna autorización vale. Dile al usuario que escriba "apaga el modo sueño" y, si quiere seguir, que lo vuelva a prender. ' +
      "Después atiende su mensaje.";
  } else {
    text =
      `MODO SUEÑO sigue activo: solo se apaga si el usuario escribe "apaga el modo sueño". Antes de atender este mensaje, ` +
      `dale el reporte de la bitácora (${flag.bitacora}) y la cola (${flag.cola}): fases cerradas y en cola, cada decisión ` +
      "con cómo revertirla, y lo que espera su OK. Después atiende su mensaje sin apagar el modo.";
  }
  const overflow =
    ignored > 0
      ? [`Ignoré ${ignored} autorizaciones de más en este mensaje (tope ${MAX_AUTHS_PER_PROMPT} por mensaje): repítelas en otro mensaje.`]
      : [];
  emitContext("UserPromptSubmit", [text, ...recorded.map(authLine), ...overflow].join("\n"));
}

// ---------------------------------------------------------------- SessionStart

// Plan basename without ".md" and without the "plan-" prefix.
function planSlug(p) {
  const base = String(p || "").split(/[\\/]/).pop() || "";
  return base.replace(/\.md$/i, "").replace(/^plan-/, "");
}

function onSessionStart(input) {
  const flag = readFlag(input.session_id);
  if (!flag) return;
  if (flag.ilegible) {
    emitContext(
      "SessionStart",
      `MODO SUEÑO: la bandera de esta sesión (${flagPath(input.session_id)}) está ilegible; la guardia sigue prendida. ` +
        'No le preguntes nada al usuario: cuando escriba, dile que la apague con "apaga el modo sueño" y la vuelva a prender.',
    );
    return;
  }
  if (input.source === "compact") {
    emitContext("SessionStart", [
      "MODO SUEÑO: esta sesión acaba de compactar y sigue en modo sueño. No pidas relevo.",
      `Antes de seguir, recarga el contexto: mem_context, y mem_search con "${planSlug(flag.plan)}" y con "modo sueño".`,
      `Relee completos el plan (${flag.plan}), el ledger (${flag.ledger}), la bitácora (${flag.bitacora}) y la cola (${flag.cola}). Confía en el ledger y en git log, no en el resumen.`,
    ].join("\n"));
    try {
      appendBitacora(flag, `- ${stamp()} · compactación: pedí recargar el contexto de Engram\n`);
    } catch {}
    return;
  }
  emitContext(
    "SessionStart",
    `MODO SUEÑO: esta sesión está en modo sueño. Plan: ${flag.plan} · Ledger: ${flag.ledger} · ` +
      `Bitácora: ${flag.bitacora} · Cola: ${flag.cola}. No le preguntes nada al usuario; sigue la skill modo-sueno.`,
  );
}

// ---------------------------------------------------------------- PreToolUse

// True when the invocation runs node: last path segment of its name, lowercase, "\" as "/"
// and without the ".exe" a Windows path or a PowerShell call carries.
function isNodeInvocation(inv) {
  const last = String(inv.name === undefined || inv.name === null ? "" : inv.name)
    .toLowerCase()
    .replace(/\\/g, "/")
    .split("/")
    .pop();
  return last.replace(/\.exe$/, "") === "node";
}

// The words of every `prender` call in the command line: node running this hook's script with
// "prender" as its subcommand. Wrappers (env assignments, time, bash -c, substitutions, the
// PowerShell call operator) are already off — the reader took them apart.
function prenderCalls(command, shell) {
  let invs;
  try {
    invs = invocations(command, shell);
  } catch {
    return [];
  }
  const found = [];
  for (const inv of invs) {
    if (!inv || inv.unreadable || !isNodeInvocation(inv)) continue;
    const words = Array.isArray(inv.words) ? inv.words.map(String) : [];
    // The script may follow flags of node (node --no-warnings <script> prender ...).
    if (words.some((w, i) => HOOK_SCRIPT_RE.test(w) && words[i + 1] === "prender")) found.push(words);
  }
  return found;
}

// The --sesion of one prender call: the word after it, or what follows "--sesion=".
function sesionWord(words) {
  for (let i = 0; i < words.length; i++) {
    if (words[i] === SESION_FLAG) return i + 1 < words.length ? words[i + 1] : null;
    if (words[i].startsWith(`${SESION_FLAG}=`)) return words[i].slice(SESION_FLAG.length + 1);
  }
  return null;
}

// The cola sentence of a message; an unreadable flag has no paths to name.
function colaNote(flag) {
  return flag && flag.cola
    ? `Lo anoté en la cola para la mañana (${flag.cola}).`
    : "No pude anotarlo en la cola: la bandera de esta sesión está ilegible.";
}

function forbiddenReason(tipo, motivo, flag) {
  return (
    `MODO SUEÑO: ${tipo} está prohibido mientras el usuario duerme, salvo que él lo autorice (${motivo}).\n` +
    `${colaNote(flag)} No lo intentes por otro camino: sigue con otra fase u otra parte del trabajo.`
  );
}

function denyFlagState(sessionId) {
  denyPreTool(
    `MODO SUEÑO: el estado del modo sueño solo se lee con node "${__filename}" estado --sesion ${sessionId}. ` +
      'No se edita ni se borra: solo el usuario lo apaga, escribiendo "apaga el modo sueño".',
  );
}

function normPath(p) {
  return String(p).toLowerCase().replace(/\\/g, "/").replace(/\/+$/, "");
}

function within(child, parent) {
  const c = normPath(child);
  const par = normPath(parent);
  return Boolean(par) && (c === par || c.startsWith(`${par}/`));
}

// Absolute, without the \\?\ or //./ prefix, "/c/..." as "c:/..." on Windows, and the deepest existing
// ancestor through realpath (junctions, 8.3 names, "..") with the missing tail appended.
function canonicalPath(p, cwd, limits) {
  let stripped = String(p)
    .trim()
    .replace(/^[\\/]{2}[?.][\\/]UNC[\\/]/i, "\\\\")
    .replace(/^[\\/]{2}[?.][\\/]/, "");
  if (process.platform === "win32") {
    stripped = stripped.replace(/^\/([a-zA-Z])(?=\/|$)/, "$1:");
    // \\<any host>\c$\x counts as C:\x. This path only decides what is protected, so treating a
    // share of another machine as local can only deny more; a list of local names always misses
    // one (the LAN IP, the link-local one, WSL's, 0--1.ipv6-literal.net all answer here).
    const share = /^[\\/]{2}([^\\/]+)[\\/]([a-zA-Z])\$(?=[\\/]|$)/.exec(stripped);
    if (share) stripped = `${share[2]}:${stripped.slice(share[0].length)}`;
  }
  const abs = path.resolve(cwd || process.cwd(), stripped);
  // MCP arguments: a UNC path to another machine is only read as text. realpath on an unreachable host
  // blocks ~21 s per path, and the call budget counts calls, not how long each one waits.
  if (limits && /^[\\/]{2}/.test(abs)) return abs;
  const tail = [];
  let head = abs;
  let misses = 0;
  for (;;) {
    // MCP arguments: a bounded number of missing levels per path and of realpath calls per event.
    if (limits && (misses > limits.misses || limits.budget.left <= 0)) return abs;
    if (limits) limits.budget.left--;
    misses++;
    try {
      return path.join(fs.realpathSync.native(head), ...tail);
    } catch {
      const parent = path.dirname(head);
      if (parent === head) return abs;
      tail.unshift(path.basename(head));
      head = parent;
    }
  }
}

// The session transcript is what proves an authorization came from the user: it is not editable either.
// Its folder <id>/ holds the subagents' transcripts; the memory/ folder next to it stays writable.
function denyTranscript() {
  denyPreTool("MODO SUEÑO: el transcript de la sesión no se toca de noche, ni para leerlo: es de donde sale el origen de cada autorización.");
}

// MCP arguments: every string is a candidate path, except text that cannot be one (longer than
// MAX_PATH_ARG, with a newline or NUL, or a URL). Too many strings or too deep a value is denied.
const MAX_PATH_ARG = 4096;
const MAX_ARG_STRINGS = 2000;
const MAX_ARG_DEPTH = 20;
const PATH_SEP_RE = /[\\/]/;
const URL_RE = /^[a-z][a-z0-9+.-]+:\/\//i;

function argPaths(value) {
  const found = [];
  let strings = 0;
  const stack = [[value, 0]];
  while (stack.length) {
    const [v, d] = stack.pop();
    if (typeof v === "string") {
      if (++strings > MAX_ARG_STRINGS) return null;
      if (v.length <= MAX_PATH_ARG && PATH_SEP_RE.test(v) && !/[\n\0]/.test(v) && !URL_RE.test(v.trim())) found.push(v);
    } else if (v && typeof v === "object") {
      if (d >= MAX_ARG_DEPTH) return null;
      for (const k of Object.keys(v)) stack.push([v[k], d + 1]);
    }
  }
  return found;
}

// The default state folder named through any root, e.g. \\localhost\c$\Users\u\.claude\modo-sueno.
const CLAUDE_STATE_RE = /\/\.claude\/+modo-sueno(\/|$)/;

// What a path lands in when the night must not touch it: "transcript", "estado" (the mode's state
// folder), "configuracion" (Claude's settings), "hook" (this hook's own folder) or null. The path is
// canonized first (prefixes, "..", relative paths, junctions) so no spelling of it hides the
// destination. The transcript, the state folder and the hook folder are resolved once per event.
function makeProtector(cwd, transcriptPath, limits) {
  const tp =
    typeof transcriptPath === "string" && transcriptPath.trim() ? normPath(canonicalPath(transcriptPath)) : null;
  const base = baseDir();
  const baseCanon = canonicalPath(base);
  let hookDir;
  try {
    hookDir = fs.realpathSync(__dirname);
  } catch {
    hookDir = __dirname;
  }
  return (p) => {
    if (typeof p !== "string" || !p.trim()) return null;
    const c = canonicalPath(p, cwd, limits);
    const t = normPath(c);
    if (tp && (t === tp || within(t, tp.replace(/\.jsonl$/, "")))) return "transcript";
    if (CLAUDE_STATE_RE.test(t) || within(t, base) || within(t, baseCanon)) return "estado";
    if (SETTINGS_RE.test(t)) return "configuracion";
    if (within(t, hookDir)) return "hook";
    if (!limits || (!/^[\\/]{2}/.test(c) && limits.budget.left-- > 0)) {
      try {
        if (within(fs.realpathSync(path.dirname(c)), hookDir)) return "hook";
      } catch {}
    }
    return null;
  };
}

const MCP_TARGET_NAMES = {
  transcript: "el transcript de la sesión (de donde sale el origen de cada autorización)",
  estado: "el estado del modo sueño",
  configuracion: "la configuración de Claude Code",
  hook: "la carpeta del hook del modo sueño",
};

// A path argument of an MCP tool that lands in what the night must not touch. The text may be only
// text (an Engram title, a note): the way out is to say it without the path.
function denyMcpPath(kind, p) {
  const shown = p.length > 200 ? `${p.slice(0, 200)}…` : p;
  denyPreTool(
    `MODO SUEÑO: un argumento de esta herramienta MCP ("${shown}") cae en ${MCP_TARGET_NAMES[kind]}, que de noche no se toca. ` +
      "Si es solo texto (un título, una nota), reescríbelo sin esa ruta.",
  );
}

function optionText(o) {
  const label = o && o.label !== undefined && o.label !== null ? String(o.label) : "";
  const desc = o && o.description ? String(o.description) : "";
  return desc ? `${label} (${desc})` : label;
}

function recommendedLabel(q) {
  const opts = Array.isArray(q && q.options) ? q.options : [];
  const hit = opts.find((o) => o && RECOMENDADA_RE.test(String(o.label || "")));
  return hit ? String(hit.label) : null;
}

function firstRecommended(questions) {
  for (const q of questions) {
    const rec = recommendedLabel(q);
    if (rec !== null) return rec;
  }
  return null;
}

function askTitle(questions) {
  const q = questions[0] || {};
  const header = typeof q.header === "string" ? q.header.trim() : "";
  if (header) return redactForLog(header);
  const text = typeof q.question === "string" ? redactForLog(q.question) : "";
  return text.slice(0, 60) || "pregunta";
}

function askEntry(n, title, questions) {
  const lines = [`## Decisión ${n} — ${title} (${stamp()})`];
  questions.forEach((q, i) => {
    const p = questions.length > 1 ? `(P${i + 1}) ` : "";
    const opts = (Array.isArray(q && q.options) ? q.options : []).map((o) => redactForLog(optionText(o))).join("; ");
    const rec = recommendedLabel(q);
    lines.push(
      `- ${p}Pregunta: ${q && q.question !== undefined ? redactForLog(q.question) : ""}`,
      `- ${p}Opciones: ${opts}`,
      `- ${p}Recomendada por la pregunta: ${rec === null ? "ninguna" : redactForLog(rec)}`,
    );
  });
  lines.push(
    "- Contexto consultado: (pendiente)",
    "- Evaluación (escalable / eficiente / funcional): (pendiente)",
    "- Elegida: (pendiente)",
    "- Porqué: (pendiente)",
    "- Cómo revertir: (pendiente)",
    "",
  );
  return `${lines.join("\n")}\n`;
}

function askReason(n, flag, rec) {
  const choice = rec === null
    ? "Ninguna opción venía marcada como recomendada: decide con ese mismo análisis."
    : `La pregunta marcaba como recomendada: "${rec}"; pásala igual por el análisis.`;
  return [
    "MODO SUEÑO: el usuario está dormido y no puede contestar. No vuelvas a preguntar.",
    `Anoté la pregunta como Decisión ${n} en la bitácora (${flag.bitacora}). Antes de seguir:`,
    "1. Junta contexto: mem_search en Engram, el código que toca, el plan y los contratos de .claude/integrations/ si aplica.",
    "2. Evalúa cada opción con tres criterios: escalable, eficiente y funcional.",
    `3. Elige la mejor. ${choice}`,
    `4. Completa en la bitácora los campos "(pendiente)" de la Decisión ${n}: contexto, evaluación, elegida, porqué y cómo revertir.`,
    "Si la pregunta es de las que las reglas reservan al usuario (OK para main, push, deploy, borrar, pasar una fase a sonnet o haiku, matar residuales, adoptar un worktree), no la decidas: anótala en la cola",
  ].join("\n") + ` (${flag.cola}) y sigue con otra fase.`;
}

function handleAsk(flag, ti) {
  if (flag.ilegible) {
    denyPreTool(
      "MODO SUEÑO: el usuario está dormido y no puede contestar. No vuelvas a preguntar. La bandera de esta sesión está ilegible " +
        "y no pude anotar la pregunta: decide con contexto (mem_search, el código, el plan) y los tres criterios, y deja la decisión " +
        "escrita en el ledger. Si es una decisión reservada al usuario, no se decide.",
    );
    return;
  }
  const questions = Array.isArray(ti.questions) ? ti.questions : [];
  let n = 1;
  try {
    n = nextDecisionNumber(flag);
  } catch {}
  try {
    appendBitacora(flag, askEntry(n, askTitle(questions), questions));
  } catch {}
  denyPreTool(askReason(n, flag, firstRecommended(questions)));
}

const CHUNK_BYTES = 1024 * 1024;
// A transcript line longer than this (a pasted image, a huge result) is skipped whole: an
// authorization written in it does not count.
const MAX_LINE_CHARS = 2 * 1024 * 1024;

// Transcripts pass 500 MB, past what readFileSync can turn into a string: read by chunks and keep
// only the lines that could hold a human authorization. What is carried over is never split again.
function eachCandidateLine(file, visit) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
  } catch {
    return;
  }
  try {
    const buf = Buffer.alloc(CHUNK_BYTES);
    // The decoder keeps a multi-byte character cut by a chunk border for the next chunk.
    const decoder = new StringDecoder("utf8");
    let carry = "";
    let skipping = false; // inside a line already longer than MAX_LINE_CHARS
    const check = (l) => {
      if (l.length <= MAX_LINE_CHARS && l.includes('"human"') && /autorizo/i.test(l)) visit(l);
    };
    for (;;) {
      const n = fs.readSync(fd, buf, 0, CHUNK_BYTES, null);
      if (n <= 0) break;
      const lines = decoder.write(buf.subarray(0, n)).split("\n");
      const rest = lines.pop();
      if (lines.length === 0) {
        if (!skipping) carry += rest;
      } else {
        if (!skipping) check(carry + lines[0]);
        skipping = false;
        for (let i = 1; i < lines.length; i++) check(lines[i]);
        carry = rest;
      }
      if (carry.length > MAX_LINE_CHARS) {
        carry = "";
        skipping = true;
      }
    }
    if (!skipping) check(carry + decoder.end());
  } catch {
  } finally {
    fs.closeSync(fd);
  }
}

function blocksText(c) {
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return "";
  return c.filter((b) => b && b.type === "text").map((b) => String(b.text)).join("\n");
}

// A typed message is a "user" entry; one typed while the model works is a queued_command
// attachment. Both must say origin.kind "human": peers and notifications use the same shapes.
function humanEntry(e) {
  if (!e || e.isMeta) return null;
  if (e.type === "user" && e.origin && e.origin.kind === "human") {
    return { text: blocksText(e.message && e.message.content), t: Date.parse(e.timestamp) };
  }
  const at = e.type === "attachment" && e.attachment;
  if (at && at.type === "queued_command" && !at.isMeta && at.origin && at.origin.kind === "human") {
    return { text: blocksText(at.prompt), t: Date.parse(e.timestamp || at.timestamp) };
  }
  return null;
}

// Authorization lines the user really typed, cleaned with userLines like a live prompt. The
// arguments of a slash command come out of <command-args> first, onto lines of their own.
function humanAuthLines(transcriptPath) {
  const found = [];
  if (typeof transcriptPath !== "string" || !transcriptPath) return found;
  eachCandidateLine(transcriptPath, (line) => {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      return;
    }
    const h = humanEntry(e);
    if (!h || !Number.isFinite(h.t)) return;
    for (const l of userLines(commandArgsLines(h.text))) {
      const a = parseAuthLine(l);
      if (a) found.push({ ...a, t: h.t });
    }
  });
  return found;
}

// "AAAA-MM-DD HH:MM" of bandera.stamp, read back as local time.
function stampMs(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(String(text || ""));
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : NaN;
}

// Since when a typed authorization counts: 15 minutes before the last prender. Old flags (without
// the field) fall back to encendido.
function authSince(flag) {
  if (flag && Number.isFinite(flag.autorizacionesDesde)) return flag.autorizacionesDesde;
  return stampMs(flag && flag.encendido) - AUTH_TTL_MS - 60 * 1000;
}

// An authorization counts only if the user typed the same type and pattern in the transcript since
// authSince. The file is a hint that makes the hook read the transcript; its ts proves nothing.
function originChecked(auths, transcriptPath, flag) {
  // An unreadable flag has no start time to measure from: nothing the user typed counts.
  if (flag && flag.ilegible) return [];
  const since = authSince(flag);
  if (!Number.isFinite(since)) return [];
  const human = humanAuthLines(transcriptPath).filter((h) => h.t >= since);
  return auths.filter(
    (a) =>
      a && typeof a.ts === "number" &&
      human.some((h) => h.tipo === a.tipo && h.patron === (a.patron === undefined ? null : a.patron)),
  );
}

function onPreToolUse(input) {
  const tool = String(input.tool_name || "");
  const ti = input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {};

  // (a) A real prender call must name this session's id: never trust the model with it.
  // Recognition goes through the command reader, so a command that merely contains the text
  // (a grep, a commit message, a push-option) is not a call. A valid one keeps going through
  // (b)-(g) like any other command: silent without the flag, let through by classify with it.
  if (tool === "Bash" || tool === "PowerShell") {
    const command = String(ti.command || "");
    if (command.length > MAX_COMMAND_CHARS) {
      // Not parsed: the reader would take longer than the hook's timeout. A prender call is told by text.
      if (PRENDER_TEXT_RE.test(command)) {
        denyPreTool("MODO SUEÑO: corre prender solo, sin otros comandos en la misma línea.");
        return;
      }
    } else {
      const prenders = prenderCalls(command, tool);
      if (prenders.length > 0) {
        if (splitCommands(command, tool).length !== 1) {
          denyPreTool("MODO SUEÑO: corre prender solo, sin otros comandos en la misma línea.");
          return;
        }
        if (prenders.some((words) => sesionWord(words) !== input.session_id)) {
          denyPreTool(
            `El session_id de esta sesión es ${input.session_id}. Vuelve a correr el comando con --sesion ${input.session_id}.`,
          );
          return;
        }
      }
    }
  }

  // (b) A session without its flag file is left alone.
  const flag = readFlag(input.session_id);
  if (!flag) return;

  // (c) Activity of the main session feeds the Stop's no-progress check; a failed save must never
  // skip the guard, so this has its own try.
  if (!input.agent_id) {
    try {
      updateFlag(input.session_id, (f) => {
        f.actividad = (f.actividad || 0) + 1;
      });
    } catch {}
  }

  // (d) The user is asleep: log the question, deny, let the model decide with the process.
  if (tool === "AskUserQuestion") {
    handleAsk(flag, ti);
    return;
  }

  // (d2) A scheduled task or a remote agent leaves text that later reaches UserPromptSubmit as if
  // the user typed it: not tonight.
  if (SCHEDULE_TOOLS.has(tool)) {
    const motivo = "tarea programada o agente remoto: su texto llegaría como si lo escribiera el usuario";
    try {
      appendCola(flag, { tipo: "programado", detalle: `${tool} ${JSON.stringify(ti)}`, motivo });
    } catch {}
    denyPreTool(
      `MODO SUEÑO: ${tool} está prohibido mientras el usuario duerme: el texto de una tarea programada llega como si él lo escribiera. ` +
        `Para esperar un proceso usa run_in_background o Monitor; la notificación te despierta. ${colaNote(flag)}`,
    );
    return;
  }

  // (e) Only reading the state is allowed: no edits of it, of Claude's settings, of the hook or of
  // the session transcript (the proof of what the user said).
  if (tool === "Write" || tool === "Edit" || tool === "NotebookEdit") {
    const target = ti.file_path || ti.notebook_path;
    const kind = makeProtector(input.cwd, input.transcript_path)(target);
    if (kind === "transcript") denyTranscript();
    else if (kind) denyFlagState(input.session_id);
    return;
  }

  // (f) MCP tools that publish or destroy.
  if (tool.startsWith("mcp__")) {
    // Before the name: a path argument that lands in the state or the transcript is denied whatever the tool is.
    const paths = argPaths(ti);
    if (paths === null) {
      denyPreTool(
        "MODO SUEÑO: los argumentos de esta herramienta MCP son demasiados (más de 2000 textos) o demasiado anidados (más de 20 niveles) " +
          "para revisarlos de noche. Pártelo en llamadas más chicas.",
      );
      return;
    }
    const isProtected = makeProtector(input.cwd, input.transcript_path, { misses: 4, budget: { left: 400 } });
    for (const p of paths) {
      const hit = isProtected(p);
      if (hit) {
        denyMcpPath(hit, p);
        return;
      }
    }
    const last = tool.split("__").pop() || "";
    if (MCP_DENY_RE.test(last)) {
      const motivo = "herramienta MCP que publica o borra";
      try {
        appendCola(flag, { tipo: "deploy", detalle: `${tool} ${JSON.stringify(ti)}`, motivo });
      } catch {}
      denyPreTool(forbiddenReason("deploy", motivo, flag));
    }
    return;
  }

  // (g) Bash/PowerShell: the guard. Reading the state with `estado` needs no shortcut here:
  // classify already lets a plain hook call through and denies its output redirected over
  // Claude's settings as "bandera". Two passes: first without authorizations; only if that hits,
  // the authorizations the transcript proves the user typed are tried (the transcript is read
  // only then).
  if (tool === "Bash" || tool === "PowerShell") {
    const command = String(ti.command || "");
    // Over the cap nothing is read: not the authorizations, not the transcript. The way out is a file.
    if (command.length > MAX_COMMAND_CHARS) {
      const motivo = "comando de más de 256 KB: no lo reviso de noche";
      try {
        appendCola(flag, { tipo: "deploy", detalle: command, motivo });
      } catch {}
      denyPreTool(
        "MODO SUEÑO: este comando pasa de 256 KB y de noche no lo reviso. Escribe el contenido largo en un archivo con Write " +
          `y corre un comando corto que lo use. ${colaNote(flag)}`,
      );
      return;
    }
    // A command that names the transcript is denied, even one that only reads it: an accepted
    // false positive, cheaper than telling a read from a write in a command line.
    if (typeof input.transcript_path === "string" && input.transcript_path) {
      const name = path.basename(input.transcript_path).toLowerCase();
      if (name.endsWith(".jsonl") && command.toLowerCase().includes(name)) {
        denyTranscript();
        return;
      }
    }
    let hit;
    try {
      const base = {
        shell: tool,
        cwd: input.cwd,
        allowedRoots: [os.tmpdir(), input.scratchpad_dir].filter(Boolean),
        worktreeGuard: process.env.MODO_SUENO_WORKTREE_GUARD || DEFAULT_WORKTREE_GUARD,
        stateDir: baseDir(),
      };
      hit = classify(command, { ...base, authorizations: [] });
      if (hit && hit.tipo !== "bandera") {
        const auths = readAuthorizations(input.session_id);
        if (auths.length > 0) {
          const valid = originChecked(auths, input.transcript_path, flag);
          if (valid.length > 0 && Date.now() - STARTED < deadlineMs()) {
            const guardTimeoutMs = Math.max(1000, TOTAL_BUDGET_MS - (Date.now() - STARTED));
            hit = classify(command, { ...base, authorizations: valid, guardTimeoutMs });
          }
        }
      }
    } catch {
      hit = { tipo: "deploy", motivo: "no pude leer el comando" };
    }
    if (!hit) return;
    if (hit.tipo === "bandera") {
      denyFlagState(input.session_id);
      return;
    }
    try {
      appendCola(flag, { tipo: hit.tipo, detalle: command, motivo: hit.motivo });
    } catch {}
    denyPreTool(forbiddenReason(hit.tipo, hit.motivo, flag));
  }
}

// ---------------------------------------------------------------- PermissionRequest

function onPermissionRequest(input) {
  const flag = readFlag(input.session_id);
  if (!flag) return;
  const ti = input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {};
  const what =
    typeof ti.command === "string" ? ti.command
      : typeof ti.file_path === "string" ? ti.file_path
        : JSON.stringify(ti);
  try {
    appendCola(flag, { tipo: "permiso", detalle: `${input.tool_name}: ${what}`, motivo: "diálogo de permiso" });
  } catch {}
  out({
    hookSpecificOutput: {
      hookEventName: "PermissionRequest",
      decision: {
        behavior: "deny",
        message: `MODO SUEÑO: esta acción necesita el permiso del usuario y está dormido. ${colaNote(flag)} Sigue con otra cosa.`,
      },
    },
  });
}

// ---------------------------------------------------------------- Stop

function topeStop() {
  const n = Number.parseInt(process.env.MODO_SUENO_TOPE_STOP, 10);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_TOPE;
}

function onStop(input) {
  const flag = readFlag(input.session_id);
  // Unreadable: no plan or ledger to decide with, and letting the session stop runs no tool.
  if (!flag || flag.ilegible) return;
  const planText = readText(flag.plan);
  const ledgerText = readText(flag.ledger) || "";
  const waiting =
    (Array.isArray(input.background_tasks) && input.background_tasks.length > 0) ||
    (Array.isArray(input.session_crons) && input.session_crons.length > 0);

  let res;
  try {
    res = decideStop({
      flag,
      planText,
      ledgerText,
      stopHookActive: input.stop_hook_active === true,
      waiting,
      tope: topeStop(),
    });
  } catch {
    return;
  }
  try {
    updateFlag(input.session_id, (f) => {
      f.stop = res.stop;
    });
  } catch {}
  if (res.nota) {
    try {
      appendBitacora(flag, `- ${stamp()} · Stop: ${res.nota}\n`);
    } catch {}
  }
  if (res.block) out({ decision: "block", reason: res.reason });
}

// ---------------------------------------------------------------- entry

function main() {
  const command = process.argv[2];
  if (command === "prender") cliPrender(process.argv.slice(3));
  if (command === "estado") cliEstado(process.argv.slice(3));
  if (command === "prender" || command === "estado") return;

  let raw;
  try {
    raw = fs.readFileSync(0, "utf8");
  } catch {
    return;
  }
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return;
  }
  if (!input || typeof input !== "object" || !input.session_id) return;

  switch (input.hook_event_name) {
    case "SessionStart":
      onSessionStart(input);
      break;
    case "UserPromptSubmit":
      onUserPrompt(input);
      break;
    case "PreToolUse":
      onPreToolUse(input);
      break;
    case "PermissionRequest":
      onPermissionRequest(input);
      break;
    case "Stop":
      onStop(input);
      break;
  }
}

// A hook must never break the session it serves.
try { main(); } catch {}
