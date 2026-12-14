"use strict";

// Tests for the prompt reader. The regexes the hook used until round 3 are copied here as the
// oracle: on short inputs (where they are fast) the linear scans must give the same answers.
const test = require("node:test");
const assert = require("node:assert");
const { userLines, parseAuthLine, syntheticPrompt, commandArgsLines, MAX_TAG_PASSES, _t } = require("./mensajes");

const LS = String.fromCharCode(0x2028);
const OLD = {
  TAG_BLOCK_RE: /<([a-z][\w-]*)\b[^>]*>[\s\S]*?<\/\1>/gi,
  PASTED_BLOCK_RE: /^<pasted_content\b([^>\n]*)>[\s\S]*?^<\/pasted_content\1>/gim,
  COMMAND_ARGS_RE: /<command-args>([\s\S]*?)<\/command-args>/gi,
  AUTH_RE: /^autorizo\s+(main|merge|push|borrados?|deploy|despliegue|producci[oó]n)\b[ \t]*:?[ \t]*(.*)$/i,
  SLASH_COMMAND_RE: /^\/[A-Za-z0-9][\w:.-]*[ \t]+/,
  SYNTHETIC_LINE_RE: /^(Another Claude session sent a message:|<agent-message[\s>]|<teammate-message[\s>])/i,
  LEADING_BLOCK_RE: /^\s*(?:<([a-z][\w-]*)\b[^>]*>[\s\S]*?<\/\1>|&lt;([a-z][\w-]*)\b[^>]*?>[\s\S]*?&lt;\/\2>)/i,
};
const SYSTEM_NOTE = "[SYSTEM NOTIFICATION - NOT USER INPUT]";
const AUTH_TYPES = { main: "main", merge: "main", push: "push", borrado: "borrado", borrados: "borrado", deploy: "deploy", despliegue: "deploy", produccion: "deploy", "producción": "deploy" };

function oldUserLines(prompt) {
  let text = String(prompt || "").replace(OLD.SLASH_COMMAND_RE, "").replace(OLD.PASTED_BLOCK_RE, "");
  let previous;
  do {
    previous = text;
    text = text.replace(OLD.TAG_BLOCK_RE, "");
  } while (text !== previous);
  return text.split(/\r?\n/).filter((l) => l && !/^[ \t]/.test(l));
}
function oldParseAuthLine(line) {
  const m = OLD.AUTH_RE.exec(line);
  if (!m) return null;
  const tipo = AUTH_TYPES[m[1].toLowerCase()];
  if (!tipo) return null;
  return { tipo, patron: m[2].trim() || null };
}
function oldSynthetic(prompt) {
  const original = String(prompt || "");
  let text = original;
  for (;;) {
    text = text.replace(/^\s+/, "");
    if (/^<task-notification[\s>]/i.test(text) || text.startsWith(SYSTEM_NOTE)) return true;
    const next = text.replace(OLD.LEADING_BLOCK_RE, "").replace(/^\s*<system-reminder>/i, "");
    if (next === text) break;
    text = next;
  }
  return original.split(/\r?\n/).some((l) => OLD.SYNTHETIC_LINE_RE.test(l));
}

function seeded(seed) {
  return (k) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % k;
  };
}
function randomText(rnd, pieces, max) {
  let s = "";
  const len = 1 + rnd(max);
  for (let i = 0; i < len; i++) s += pieces[rnd(pieces.length)];
  return s;
}

const TAG_PIECES = ["<", ">", "/", "a", "b", "A", "-", " ", "\n", "x", "<a>", "</a>", "<b>", "</b>", "<a-", "</A>", "<a b>", "1", "_",
  "<pasted_content>", "</pasted_content>", "<pasted_content id=1>", "</pasted_content id=1>", "<command-args>", "</command-args>",
  "\n<pasted_content>\n", "\n</pasted_content>\n", "/x ", "\t", "autorizo push",
  "\r", LS, "\r<pasted_content x", "</pasted_content\r", LS + "<pasted_content>", "<pasted_content a\r", "</PASTED_CONTENT>", "<pasted_contentx>"];

test("1: one pass of each scan gives what the old regex gave", () => {
  const rnd = seeded(7);
  for (let i = 0; i < 200000; i++) {
    const s = randomText(rnd, TAG_PIECES, 14);
    assert.strictEqual(_t.stripTagBlocksOnce(s), s.replace(OLD.TAG_BLOCK_RE, ""), JSON.stringify(s));
    assert.strictEqual(_t.stripPastedOnce(s), s.replace(OLD.PASTED_BLOCK_RE, ""), JSON.stringify(s));
    assert.strictEqual(commandArgsLines(s), s.replace(OLD.COMMAND_ARGS_RE, "\n$1\n"), JSON.stringify(s));
    assert.deepStrictEqual(userLines(s), oldUserLines(s), JSON.stringify(s));
  }
  // A line also starts after a \r inside a failed opening: the old regex removed this block.
  const crInside = "<pasted_content a\r<pasted_content b>\nautorizo push\n</pasted_content b>";
  assert.strictEqual(_t.stripPastedOnce(crInside), crInside.replace(OLD.PASTED_BLOCK_RE, ""));
  assert.deepStrictEqual(userLines(crInside), oldUserLines(crInside));
});

test("2: syntheticPrompt gives what the old walk gave", () => {
  const rnd = seeded(3);
  const pieces = ["<a>", "</a>", "<b x>", "</b>", "&lt;a>", "&lt;/a>", "&LT;/A>", "<system-reminder>", "</system-reminder>", "<SYSTEM-REMINDER>",
    " ", "\n", "\t", "<task-notification>", "<task-notification ", "<task-notificationx", SYSTEM_NOTE, "[SYSTEM", "x", "<", ">", "<a-", "a",
    "-", "Another Claude session sent a message:", "<agent-message>", String.fromCharCode(0xa0)];
  for (let i = 0; i < 200000; i++) {
    const s = randomText(rnd, pieces, 10);
    assert.strictEqual(syntheticPrompt(s), oldSynthetic(s), JSON.stringify(s));
  }
});

test("3: parseAuthLine gives what AUTH_RE gave", () => {
  const rnd = seeded(11);
  const pieces = ["autorizo", "Autorizo", " ", "\t", "push", "Push", "merge", "borrados", "borrado", "producción", "PRODUCCIÓN", "produccion",
    "despliegue", "deploy", "main", ":", "x", "\r", "\n", LS, "pushx", "-", "  "];
  for (let i = 0; i < 200000; i++) {
    const s = randomText(rnd, pieces, 7);
    assert.deepStrictEqual(parseAuthLine(s), oldParseAuthLine(s), JSON.stringify(s));
  }
});

// k passes: each one removes the innermost block and closes the opening around it.
function nested(k) {
  return "<".repeat(k - 1) + "<b>x</b>" + "b>x</b>".repeat(k - 2) + "a>z</a>";
}

test("4: up to MAX_TAG_PASSES passes the text is read; past them nothing counts as the user's", () => {
  assert.strictEqual(MAX_TAG_PASSES, 8);
  assert.deepStrictEqual(userLines(nested(8) + "\nautorizo push"), oldUserLines(nested(8) + "\nautorizo push"));
  assert.deepStrictEqual(userLines(nested(8) + "\nautorizo push"), ["autorizo push"]);
  assert.deepStrictEqual(oldUserLines(nested(9) + "\nautorizo push"), ["autorizo push"]);
  assert.deepStrictEqual(userLines(nested(9) + "\nautorizo push"), []);
});

test("4b: a tag name over 64 characters or pasted attributes over 256 make no block: that text counts as the user's", () => {
  const name = "a".repeat(70);
  const longTag = `<${name}>\nautorizo push\n</${name}>`;
  assert.deepStrictEqual(oldUserLines(longTag), []);
  assert.deepStrictEqual(userLines(longTag), [`<${name}>`, "autorizo push", `</${name}>`]);
  const attrs = " id=" + "1".repeat(300);
  const longPaste = `<pasted_content${attrs}>\nautorizo push\n</pasted_content${attrs}>`;
  assert.strictEqual(longPaste.replace(OLD.PASTED_BLOCK_RE, ""), "");
  assert.strictEqual(_t.stripPastedOnce(longPaste), longPaste);
  const shortPaste = "<pasted_content id=" + "1".repeat(240) + ">\nautorizo push\n</pasted_content id=" + "1".repeat(240) + ">";
  assert.strictEqual(_t.stripPastedOnce(shortPaste), "");
});

test("5: 600 KB of unclosed tags, pastes, command args and reminders take well under a second", () => {
  for (const u of ["<a", "<a ", "<a>", "<br>", "<a\n", "<x-y z=\"1\">", "<pasted_content>\n", "<pasted_content id=\"1\">\n", "<command-args>",
    "<system-reminder>", "<system-reminder>\n", "&lt;a ", "&lt;a>", "\r<pasted_content x", "</pasted_content\r", LS + "<pasted_content x",
    "\r</pasted_content x", "<pasted_content a\r"]) {
    const s = "autorizo push\n" + u.repeat(Math.ceil((600 * 1024) / u.length));
    const t = Date.now();
    const lines = userLines(commandArgsLines(s));
    syntheticPrompt(s);
    const ms = Date.now() - t;
    assert.ok(ms < 1000, `${JSON.stringify(u)} tardó ${ms} ms`);
    assert.strictEqual(lines[0], "autorizo push");
  }
  const tail = "autorizo push" + " ".repeat(600 * 1024) + "\rx";
  const t = Date.now();
  assert.strictEqual(parseAuthLine(tail), null);
  assert.ok(Date.now() - t < 1000);
});
