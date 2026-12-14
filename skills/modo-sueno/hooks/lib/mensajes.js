"use strict";

// What the user typed in a prompt or in a transcript line: tag blocks, pasted blocks and slash
// commands are removed, authorization lines are read, and Claude Code's own envelopes are told
// apart. Every scan is linear in the text: a hook that runs past its timeout lets the tool run.

// One pass of /<([a-z][\w-]*)\b[^>]*>[\s\S]*?<\/\1>/gi, without the regex's backtracking. Tag
// names longer than MAX_TAG_NAME are not blocks.
const MAX_TAG_NAME = 64;
// Passes of the tag-block removal; a prompt still changing after them counts as not the user's.
const MAX_TAG_PASSES = 8;

const NAME_CHAR = /[\w-]/;
const ALPHA = /[a-z]/i;
const WORD = /\w/;
const WS = /\s/;

// nextGt[i]: index of the first ">" at or after i, -1 when none.
function nextGtTable(text) {
  const t = new Int32Array(text.length + 1).fill(-1);
  for (let i = text.length - 1; i >= 0; i--) t[i] = text[i] === ">" ? i : t[i + 1];
  return t;
}

// Positions of every closing tag by lowercase name, read once from left to right.
function closingIndex(text, re) {
  const byName = new Map();
  let m;
  while ((m = re.exec(text)) !== null) {
    const k = m[1].toLowerCase();
    if (!byName.has(k)) byName.set(k, { at: [], next: 0 });
    byName.get(k).at.push(m.index);
  }
  return byName;
}

function firstClose(closings, name, from) {
  const c = closings.get(name);
  if (!c) return -1;
  while (c.next < c.at.length && c.at[c.next] < from) c.next++;
  return c.next < c.at.length ? c.at[c.next] : -1;
}

// End (exclusive) of the block whose opening starts at p ("<" when lt is 1, "&lt;" when lt is 4),
// or null. Like the regex, the name backs off to every shorter prefix that still ends on a word
// boundary (a-b-c, a-b, a; longest first) and keeps the first one that has a closing tag.
function blockAt(text, p, lt, nextGt, closings) {
  if (!ALPHA.test(text[p + lt] || "")) return null;
  let e = p + lt + 1;
  while (e < text.length && NAME_CHAR.test(text[e])) e++;
  const gt = nextGt[e];
  if (gt === -1) return null;
  for (let end = Math.min(e, p + lt + MAX_TAG_NAME); end > p + lt; end--) {
    const after = end < text.length ? WORD.test(text[end]) : false;
    if (WORD.test(text[end - 1]) === after) continue;
    const name = text.slice(p + lt, end).toLowerCase();
    const close = firstClose(closings, name, gt + 1);
    if (close !== -1) return close + lt + 1 + name.length + 1;
  }
  return null;
}

function stripTagBlocksOnce(text) {
  const nextGt = nextGtTable(text);
  const closings = closingIndex(text, /<\/([\w-]+)>/g);
  let out = "";
  let last = 0;
  let p = text.indexOf("<");
  while (p !== -1 && nextGt[p] !== -1) {
    const end = blockAt(text, p, 1, nextGt, closings);
    if (end !== null) {
      out += text.slice(last, p);
      last = end;
      p = text.indexOf("<", last);
    } else {
      p = text.indexOf("<", p + 1);
    }
  }
  return out + text.slice(last);
}

// One pass of /^<pasted_content\b([^>\n]*)>[\s\S]*?^<\/pasted_content\1>/gim: the closing line
// carries the same attributes (the id) as the opening one. With the m flag a line starts at 0 and
// after \n, \r, U+2028 and U+2029; the attributes run to the first ">" and may not hold a "\n".
// Attributes longer than MAX_PASTED_ATTRS make no block (Claude Code writes a short id).
const MAX_PASTED_ATTRS = 256;
const OPEN_PASTED = "<pasted_content";
const CLOSE_PASTED = "</pasted_content";

function isLineBreak(code) {
  return code === 10 || code === 13 || code === 0x2028 || code === 0x2029;
}

function stripPastedOnce(text) {
  if (!/pasted_content/i.test(text)) return text;
  const n = text.length;
  const nextGt = nextGtTable(text);
  // nextNl[i]: first "\n" at or after i, n when none.
  const nextNl = new Int32Array(n + 1).fill(n);
  for (let i = n - 1; i >= 0; i--) nextNl[i] = text.charCodeAt(i) === 10 ? i : nextNl[i + 1];
  const starts = [0];
  for (let i = 0; i < n; i++) if (isLineBreak(text.charCodeAt(i))) starts.push(i + 1);
  // Attributes of a tag whose name ends at s: [key, index of its ">"], or null.
  const attrsAt = (s) => {
    const g = nextGt[s];
    if (g === -1 || g - s > MAX_PASTED_ATTRS || nextNl[s] < g) return null;
    return [text.slice(s, g).toLowerCase(), g];
  };
  const closes = new Map();
  for (const p of starts) {
    if (text.slice(p, p + CLOSE_PASTED.length).toLowerCase() !== CLOSE_PASTED) continue;
    const a = attrsAt(p + CLOSE_PASTED.length);
    if (!a) continue;
    if (!closes.has(a[0])) closes.set(a[0], { at: [], end: [], next: 0 });
    const c = closes.get(a[0]);
    c.at.push(p);
    c.end.push(a[1] + 1);
  }
  let out = "";
  let last = 0;
  for (const p of starts) {
    if (p < last) continue;
    if (text.slice(p, p + OPEN_PASTED.length).toLowerCase() !== OPEN_PASTED) continue;
    const s = p + OPEN_PASTED.length;
    if (s >= n || WORD.test(text[s])) continue;
    const a = attrsAt(s);
    if (!a) continue;
    const c = closes.get(a[0]);
    if (!c) continue;
    while (c.next < c.at.length && c.at[c.next] <= a[1]) c.next++;
    if (c.next >= c.at.length) continue;
    out += text.slice(last, p);
    last = c.end[c.next];
  }
  return out + text.slice(last);
}

// text.replace(/<command-args>([\s\S]*?)<\/command-args>/gi, "\n$1\n"): the arguments of a
// typed slash command, onto lines of their own.
function commandArgsLines(text) {
  const open = /<command-args>/gi;
  const close = /<\/command-args>/gi;
  let out = "";
  let last = 0;
  let m;
  while ((m = open.exec(text)) !== null) {
    close.lastIndex = m.index + m[0].length;
    const c = close.exec(text);
    if (!c) break;
    out += text.slice(last, m.index) + "\n" + text.slice(m.index + m[0].length, c.index) + "\n";
    last = c.index + c[0].length;
    open.lastIndex = last;
  }
  return out + text.slice(last);
}

// The first line of a typed skill or command arrives as typed ("/ragnar-fase autorizo push"): its
// arguments are the user's words.
const SLASH_COMMAND_RE = /^\/[A-Za-z0-9][\w:.-]*[ \t]+/;

// The user's own lines: tag blocks removed (they can nest), then only lines that start in column 0
// count (the harness indents every line of a subagent report).
function userLines(prompt) {
  let text = stripPastedOnce(String(prompt || "").replace(SLASH_COMMAND_RE, ""));
  for (let pass = 0; pass <= MAX_TAG_PASSES; pass++) {
    const next = stripTagBlocksOnce(text);
    if (next === text) return text.split(/\r?\n/).filter((l) => l && !/^[ \t]/.test(l));
    text = next;
  }
  return [];
}

const AUTH_HEAD_RE = /^autorizo\s+(main|merge|push|borrados?|deploy|despliegue|producci[oó]n)\b[ \t]*:?[ \t]*/i;
const LINE_END_RE = new RegExp("[\n\r" + String.fromCharCode(0x2028, 0x2029) + "]");
const AUTH_TYPES = {
  main: "main",
  merge: "main",
  push: "push",
  borrado: "borrado",
  borrados: "borrado",
  deploy: "deploy",
  despliegue: "deploy",
  produccion: "deploy",
  "producción": "deploy",
};

// {tipo, patron} of one authorization line, or null when the line is not one.
function parseAuthLine(line) {
  const text = String(line);
  const m = AUTH_HEAD_RE.exec(text);
  if (!m) return null;
  const rest = text.slice(m[0].length);
  if (LINE_END_RE.test(rest)) return null;
  const tipo = AUTH_TYPES[m[1].toLowerCase()];
  if (!tipo) return null;
  return { tipo, patron: rest.trim() || null };
}

// Prompts Claude Code writes on its own: a task notification, or a message from another session or
// teammate. None of them is the user.
const SYNTHETIC_LINE_RE = /^(Another Claude session sent a message:|<agent-message[\s>]|<teammate-message[\s>])/i;
const SYSTEM_NOTE = "[SYSTEM NOTIFICATION - NOT USER INPUT]";
const OPEN_REMINDER = "<system-reminder>";

// The envelopes Claude Code writes on its own, at the start or right behind complete tag blocks
// (escaped ones too) and an opening <system-reminder>. The check runs BEFORE each block is skipped:
// a complete <task-notification>...</task-notification> is itself the envelope.
function syntheticPrompt(prompt) {
  const text = String(prompt || "");
  const nextGt = nextGtTable(text);
  const plain = closingIndex(text, /<\/([\w-]+)>/g);
  const escaped = closingIndex(text, /&lt;\/([\w-]+)>/gi);
  const skipWs = (i) => {
    while (i < text.length && WS.test(text[i])) i++;
    return i;
  };
  let pos = 0;
  for (;;) {
    pos = skipWs(pos);
    const head = text.slice(pos, pos + SYSTEM_NOTE.length);
    if (/^<task-notification[\s>]/i.test(head) || head === SYSTEM_NOTE) return true;
    let next = pos;
    let end = null;
    if (text[pos] === "<") end = blockAt(text, pos, 1, nextGt, plain);
    else if (text.slice(pos, pos + 4).toLowerCase() === "&lt;") end = blockAt(text, pos, 4, nextGt, escaped);
    if (end !== null) next = end;
    const r = skipWs(next);
    if (text.slice(r, r + OPEN_REMINDER.length).toLowerCase() === OPEN_REMINDER) next = r + OPEN_REMINDER.length;
    if (next === pos) break;
    pos = next;
  }
  return text.split(/\r?\n/).some((l) => SYNTHETIC_LINE_RE.test(l));
}

module.exports = { userLines, parseAuthLine, syntheticPrompt, commandArgsLines, AUTH_TYPES, MAX_TAG_PASSES };
module.exports._t = { stripTagBlocksOnce, stripPastedOnce };
