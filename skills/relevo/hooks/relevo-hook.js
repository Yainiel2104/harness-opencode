#!/usr/bin/env node
// Hook for the relevo skill, registered for SessionStart, UserPromptSubmit and PostToolUse.
//   SessionStart source=compact -> count compactions per session; from the threshold on, ask for /relevo,
//                                  except in sessions flagged in modo-sueno: they keep counting but nobody
//                                  can write /clear for them, so the notice stays silent.
//   SessionStart otherwise      -> nothing. Handoffs are never claimed at session start: several can be
//                                  pending, and picking one by cwd or by age is what made sessions collide.
//   UserPromptSubmit            -> on the FIRST prompt of a session, if it starts with "sigue", claim the
//                                  one pending handoff that matches the hint, or list the pending ones and
//                                  let the user choose. Blocks such as <browser_instruction> in front of
//                                  what the user typed are ignored, and only the first line is the hint.
//   PostToolUse                 -> seal the pending handoff a session reads (Read, or a Bash command that
//                                  reads it) without having written it: reading it is resuming it, even
//                                  when the model did not go through "sigue". The session that wrote it
//                                  can reread it without sealing it.
// The model cannot run /clear itself, so this is the half of the loop that can be automated.
//
// CLI:
//   ruta --tema "<proyecto> <tema>"  prints a new, unused handoff path for the skill to write.
//   reclamar <archivo>               marks a pending handoff as consumed and prints its new path.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const DIR = process.env.RELEVO_DIR || path.join(os.homedir(), ".claude", "relevo");
const THRESHOLD = Number(process.env.RELEVO_UMBRAL) || 2;
const COUNTER_TTL_MS = 7 * 24 * 3600 * 1000;
const DREAM_DIR = process.env.MODO_SUENO_DIR || path.join(os.homedir(), ".claude", "modo-sueno");
const MAX_LISTED = 15;
const MAX_SLUG = 60;
const MAX_SUMMARY = 120;
// Words that carry no topic in a hint like "sigue con lo de la migración".
const STOP_WORDS = new Set(
  "con lo de la el los las del en y a que por para un una al mi tu".split(" "),
);
const CLAIM_FAILED = "ese relevo ya lo tomó otra sesión o no existe\n";
// Claude Code puts blocks such as <browser_instruction>...</browser_instruction> before what the user typed.
const LEADING_TAG_BLOCK = /^\s*<([a-z][\w-]*)\b[^>]*>[\s\S]*?<\/\1>/i;
const FILE_READERS = "cat|bat|head|tail|sed|less|more|type";

function normalize(s) {
  return String(s)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function emit(eventName, text) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: eventName, additionalContext: text },
  }));
}

function exitWith(code, stdout, stderr) {
  // Sync writes: process.exit would drop buffered pipe output.
  if (stdout) fs.writeSync(1, stdout);
  if (stderr) fs.writeSync(2, stderr);
  process.exit(code);
}

function pad(n) {
  return String(n).padStart(2, "0");
}

function stamp(date) {
  const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  return `${day}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

function temaSlug(tema) {
  return normalize(tema).replace(/ /g, "-").slice(0, MAX_SLUG).replace(/-+$/, "");
}

function newHandoffPath(tema) {
  const slug = temaSlug(tema);
  if (!slug) return null;
  fs.mkdirSync(DIR, { recursive: true });
  const base = `${slug}-${stamp(new Date())}`;
  let candidate = path.join(DIR, `${base}.md`);
  for (let n = 2; fs.existsSync(candidate); n++) candidate = path.join(DIR, `${base}-${n}.md`);
  return candidate;
}

function isPendingName(name) {
  return name.endsWith(".md") && !name.includes(".consumido");
}

// A rename over an existing file replaces it on Windows, so never reuse a taken consumed name.
function consumedPath(file) {
  const base = file.replace(/\.md$/, "");
  let candidate = `${base}.consumido.md`;
  for (let n = 2; fs.existsSync(candidate); n++) candidate = `${base}.consumido-${n}.md`;
  return candidate;
}

// Body of "## Tarea", up to the next "## " heading.
function tareaSection(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Tarea\b/.test(l));
  if (start === -1) return "";
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    body.push(line);
  }
  return body.join("\n");
}

function listPending() {
  let entries;
  try { entries = fs.readdirSync(DIR, { withFileTypes: true }); } catch { return []; }
  const pending = [];
  for (const entry of entries) {
    if (!entry.isFile() || !isPendingName(entry.name)) continue;
    const file = path.join(DIR, entry.name);
    let text;
    let mtimeMs;
    try { text = fs.readFileSync(file, "utf8"); mtimeMs = fs.statSync(file).mtimeMs; } catch { continue; }
    const tarea = tareaSection(text);
    const summary = tarea.split("\n").map((l) => l.trim()).find(Boolean) || "";
    pending.push({
      file,
      name: entry.name,
      mtimeMs,
      summary: summary.slice(0, MAX_SUMMARY),
      haystack: `${normalize(entry.name.replace(/\.md$/, ""))} ${normalize(tarea)}`,
    });
  }
  return pending.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function formatListing(pending) {
  if (pending.length === 0) {
    return "No hay relevos pendientes. Díselo al usuario y pregúntale qué quiere retomar. " +
      "No leas archivos .consumido.md.";
  }
  const lines = pending.slice(0, MAX_LISTED).map((p) => {
    const d = new Date(p.mtimeMs);
    const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const when = `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    return `- ${p.name} · ${when} · ${p.summary}`;
  });
  if (pending.length > MAX_LISTED) lines.push(`y ${pending.length - MAX_LISTED} más`);
  return [
    ...lines,
    "Muéstrale esta lista al usuario y pregúntale cuál retomar. No elijas tú ni leas ningún relevo hasta que responda.",
    `Cuando elija, ejecuta: node "${__filename}" reclamar "<archivo>" y lee el archivo que imprime. Nunca leas un .consumido.md.`,
  ].join("\n");
}

function pruneOld(dir) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    try { if (Date.now() - fs.statSync(p).mtimeMs > COUNTER_TTL_MS) fs.unlinkSync(p); } catch {}
  }
}

function safeId(sessionId) {
  return String(sessionId).replace(/[^\w-]/g, "_");
}

// True while the session has a modo-sueno flag: that session works unattended and nobody can run /clear for it.
function dreamModeOn(sessionId) {
  return fs.existsSync(path.join(DREAM_DIR, "sesiones", `${safeId(sessionId)}.json`));
}

// True only the first time it is called for a session. Without a session id there is nothing to
// remember, so every prompt counts as a first one.
function isFirstPrompt(sessionId) {
  if (!sessionId) return true;
  const markDir = path.join(DIR, "primer-prompt");
  const mark = path.join(markDir, `${safeId(sessionId)}.json`);
  // Every later prompt of the session stops here, without touching the folder.
  if (fs.existsSync(mark)) return false;
  fs.mkdirSync(markDir, { recursive: true });
  pruneOld(markDir);
  try {
    // "wx": two hooks racing for the same session cannot both think they are first.
    fs.writeFileSync(mark, JSON.stringify({ at: new Date().toISOString() }), { flag: "wx" });
  } catch (err) {
    if (err.code === "EEXIST") return false;
    throw err;
  }
  return true;
}

// A resumed or forked session already has history, so none of its prompts is a "first" one:
// a "sigue con el deploy" there means "continue", not "claim a handoff".
function markSessionResumed(sessionId) {
  isFirstPrompt(sessionId);
}

function stripLeadingTagBlocks(prompt) {
  let text = prompt;
  while (LEADING_TAG_BLOCK.test(text)) text = text.replace(LEADING_TAG_BLOCK, "");
  return text;
}

// Only the line with "sigue" names the handoff: the rest of the message is an instruction for the session.
function hintFrom(prompt) {
  const firstLine = prompt.replace(/^\s*sigue\b/i, "").split(/\r?\n/)[0];
  return firstLine.trim().replace(/\.md$/i, "").trim();
}

function handleUserPrompt(input) {
  const raw = typeof input.prompt === "string" ? input.prompt : "";
  if (!isFirstPrompt(input.session_id)) return;
  const prompt = stripLeadingTagBlocks(raw);
  if (!/^\s*sigue\b/i.test(prompt)) return;

  const hint = hintFrom(prompt);
  const words = normalize(hint).split(" ").filter((w) => w && !STOP_WORDS.has(w));
  let pending = listPending();

  let reason = "sin pista";
  if (words.length > 0) {
    const matches = pending.filter((p) => words.every((w) => p.haystack.includes(w)));
    reason = matches.length === 0 ? `ninguno coincide con "${hint}"` : `coinciden ${matches.length} con "${hint}"`;
    if (matches.length === 1) {
      const target = consumedPath(matches[0].file);
      try {
        fs.renameSync(matches[0].file, target);
        emit("UserPromptSubmit", [
          `RELEVO: el usuario pidió retomar "${hint}". Antes de responder, lee completo ${target}.`,
          "Retoma desde su sección \"Siguiente paso\", respetando las reglas vigentes que lista.",
          "Dile al usuario en una línea qué relevo tomaste y dónde retomas. No repitas trabajo marcado como hecho.",
        ].join("\n"));
        return;
      } catch (err) {
        // Another session claimed it between the scan and the rename: treat it as no match.
        if (err.code !== "ENOENT") throw err;
        pending = pending.filter((p) => p.file !== matches[0].file);
        reason = `ninguno coincide con "${hint}"`;
      }
    }
  }

  emit("UserPromptSubmit", `RELEVO: ${reason}.\n${formatListing(pending)}`);
}

function countCompaction(sessionId) {
  if (!sessionId) return;
  const counterDir = path.join(DIR, "contador");
  fs.mkdirSync(counterDir, { recursive: true });
  pruneOld(counterDir);

  const file = path.join(counterDir, `${safeId(sessionId)}.json`);
  let count = 0;
  try { count = JSON.parse(fs.readFileSync(file, "utf8")).count || 0; } catch {}
  count += 1;
  fs.writeFileSync(file, JSON.stringify({ count, at: new Date().toISOString() }));

  if (count < THRESHOLD || dreamModeOn(sessionId)) return;
  emit("SessionStart", [
    `RELEVO: esta es la compactación ${count} de esta sesión (umbral ${THRESHOLD}).`,
    "Cada compactación resume un resumen y pierde detalle. Antes de seguir con la tarea, ejecuta la",
    "skill /relevo: espera a los agentes en curso, guarda el estado y pídele al usuario que escriba /clear.",
    "Si estás en medio de un paso que no se puede cortar, termínalo primero y después ejecuta /relevo.",
  ].join("\n"));
}

function sameFolder(a, b) {
  const norm = (p) => path.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return norm(a) === norm(b);
}

function claim(arg) {
  // Resolve against DIR: the list prints bare file names, and "../x" must land outside DIR to be refused.
  const file = arg ? path.resolve(DIR, arg) : "";
  // Only a pending handoff directly inside DIR: never .consumido files, never other folders.
  if (!file || !sameFolder(path.dirname(file), DIR) || !isPendingName(path.basename(file))) {
    exitWith(1, "", CLAIM_FAILED);
  }
  const target = consumedPath(file);
  try { fs.renameSync(file, target); } catch { exitWith(1, "", CLAIM_FAILED); }
  exitWith(0, target + "\n");
}

function authorMark(name) {
  return path.join(DIR, "autor", `${name}.json`);
}

function recordAuthor(name, sessionId) {
  const markDir = path.dirname(authorMark(name));
  fs.mkdirSync(markDir, { recursive: true });
  pruneOld(markDir);
  fs.writeFileSync(authorMark(name), JSON.stringify({ session: sessionId, at: new Date().toISOString() }));
}

// The session that wrote a handoff rereads it to verify it, and that is not resuming it.
function isAuthor(name, sessionId) {
  try { return JSON.parse(fs.readFileSync(authorMark(name), "utf8")).session === sessionId; } catch { return false; }
}

function pendingNameIn(filePath) {
  if (typeof filePath !== "string" || !filePath) return null;
  const name = path.basename(filePath);
  return sameFolder(path.dirname(filePath), DIR) && isPendingName(name) ? name : null;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ">" is excluded so that "cat >> handoff.md" counts as writing it, not as reading it.
function commandReads(command, name) {
  return new RegExp(`(?:^|[|;&\\n(])\\s*(?:${FILE_READERS})\\s[^|;&\\n>]*(?<![\\w.-])${escapeRegExp(name)}(?![\\w.-])`).test(command);
}

function pendingNamesReadBy(command) {
  if (typeof command !== "string" || !command.includes(".md")) return [];
  let names;
  try { names = fs.readdirSync(DIR); } catch { return []; }
  return names.filter((name) => isPendingName(name) && commandReads(command, name));
}

function sealIfRead(name, sessionId) {
  if (isAuthor(name, sessionId)) return null;
  const file = path.join(DIR, name);
  const target = consumedPath(file);
  try {
    fs.renameSync(file, target);
  } catch (err) {
    // Another session sealed it first.
    if (err.code === "ENOENT") return null;
    throw err;
  }
  return { name, target };
}

function handleToolUse(input) {
  const sessionId = input.session_id;
  if (!sessionId) return;
  const toolInput = input.tool_input || {};
  if (input.tool_name === "Write") {
    const written = pendingNameIn(toolInput.file_path);
    if (written) recordAuthor(written, sessionId);
    return;
  }
  let names = [];
  if (input.tool_name === "Read") names = [pendingNameIn(toolInput.file_path)].filter(Boolean);
  else if (input.tool_name === "Bash") names = pendingNamesReadBy(toolInput.command);

  const sealed = names.map((name) => sealIfRead(name, sessionId)).filter(Boolean);
  if (sealed.length === 0) return;
  emit("PostToolUse", sealed
    .map((s) => `RELEVO: esta sesión leyó ${s.name}, así que quedó sellado en ${s.target}. Si no lo leíste completo, sigue en esa ruta.`)
    .join("\n"));
}

function main() {
  const [command, ...rest] = process.argv.slice(2);

  if (command === "ruta") {
    const i = rest.indexOf("--tema");
    let target = null;
    try {
      target = i === -1 ? null : newHandoffPath(rest[i + 1] || "");
    } catch (err) {
      exitWith(1, "", `no pude preparar la carpeta de relevos: ${err.message}\n`);
    }
    if (!target) exitWith(2, "", "usa: ruta --tema \"<proyecto> <tema>\"\n");
    exitWith(0, target + "\n");
  }
  if (command === "reclamar") claim(rest[0]);

  let input;
  try { input = JSON.parse(fs.readFileSync(0, "utf8")); } catch { return; }

  if (input.hook_event_name === "UserPromptSubmit") handleUserPrompt(input);
  else if (input.hook_event_name === "PostToolUse") handleToolUse(input);
  else if (input.source === "compact") countCompaction(input.session_id);
  else if (input.source === "resume" || input.source === "fork") markSessionResumed(input.session_id);
}

// A hook must never break the session it serves.
try { main(); } catch {}
