"use strict";

// The command guard of dream mode: it joins the reader (./comandos.js), the rules (./reglas.js)
// and the shared worktree-guard child process, then runs the user's authorizations over the hit.
// It returns null when the command may run, or the first reason it may not. When in doubt it
// denies: a false positive only leaves the command for the morning.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { invocations } = require("./comandos");
const { ruleFor, assignsTemp } = require("./reglas");

const DEFAULT_WORKTREE_GUARD = path.join(os.homedir(), ".claude", "hooks", "worktree-guard.js");
const MAIN_GIT_SUBCOMMANDS = ["merge", "rebase", "reset", "push", "update-ref", "branch", "pull", "cherry-pick", "am"];

// Only commands naming git or MAIN_OK are worth a child process.
const GUARD_TRIGGER = /\bgit\b|MAIN_OK/i;

// What counts as state, once the text is lowercased, has "/" instead of "\" and has no quotes.
// STATE_ROOT is the state root folder under Claude's home, however the home is written (~, $HOME,
// /c/..., C:\...): moving it, deleting it or cd-ing into it turns the mode off. It needs ".claude/"
// right before "modo-sueno", so the installed skill (.claude/skills/modo-sueno/...) does not match.
// STATE_SUBFOLDERS is the state folders and SETTINGS_FILE Claude's own settings.
// CLAUDE_DIR is ".claude" named alone (`cd ~/.claude`): with a "modo-sueno" anywhere in the command
// it is the state root reached by a relative path, which the rules would resolve against the cwd.
// touchesState tries up to four forms of the text: as normalized, and canonicalized token by token
// ("./" and "x/.." removed, 8.3 short names mapped); in Bash both also with the escaping backslashes
// removed. Canonicalizing can also remove the state from the text (".../sesiones/../.."), so the
// raw form stays in. Globs are matched segment by segment against the state and settings names.
const STATE_SUBFOLDERS = /modo-sueno\/+(sesiones|autorizaciones|apagadas)\b/;
const STATE_ROOT = /\.claude\/+modo-sueno\b/;
const CLAUDE_DIR = /\.claude\/*(?=$|[\s;&|),+\]}])/;
const CLAUDE_NAMED = /\.claude(?![\w-])/;
const TOKEN = /[^\s;&|<>()]+/g;
const GLOB_CHARS = /[*?[{]/;
const PROTECTED_NEXT = ["modo-sueno", "settings.json", "settings.local.json"];
const SETTINGS_FILE = /\.claude\/+settings(\.local)?\.json/;

// Authorizations only lift these; "bandera" is reserved to the user's own messages.
const AUTH_TYPES = new Set(["main", "push", "borrado", "deploy"]);

function str(value) {
  if (value === null || value === undefined) return "";
  return String(value);
}

// Same normalization on both sides of the "contains": lowercase, "\" becomes "/" and quotes are
// dropped, so mv "$HOME/.claude"/modo-sueno x names the same folder as mv ~/.config/opencode/modo-sueno x.
function toSlashLower(value) {
  return str(value).toLowerCase().replace(/\\/g, "/").replace(/["'`]/g, "");
}

// "c:/x/y" -> "/c/x/y": the same absolute folder the way git-bash and MSYS write it.
function msysForm(dir) {
  return dir.replace(/^([a-z]):/, "/$1");
}

// One path token: drops a //?/ or //./ prefix, maps the 8.3 short names, drops "" and "." segments
// and lets ".." remove the segment before it.
function canonicalToken(tok) {
  const t = tok.replace(/^\/\/[?.]\//, "");
  const lead = t.startsWith("/") ? "/" : "";
  const out = [];
  for (const raw of t.split("/")) {
    let seg = raw;
    if (/^claude~\d+$/.test(seg)) seg = ".claude";
    if (/^modo-s~\d+$/.test(seg)) seg = "modo-sueno";
    if (/^settin~\d+\.jso$/.test(seg)) seg = "settings.json";
    if (seg === "" || seg === ".") continue;
    if (seg === ".." && out.length > 0 && out[out.length - 1] !== "..") {
      out.pop();
      continue;
    }
    out.push(seg);
  }
  return lead + out.join("/");
}

// Bash glob matcher for one path segment, without regular expressions: the segment is parsed into
// nodes once and simulated over the name with a bitmask of reachable positions, so the cost is
// linear in the segment whatever its stars (the old regex backtracked exponentially). Brace
// sequences are never expanded, so {1..999} costs three nodes, not 999 words.
const MAX_BRACE_DEPTH = 50;
const CLASS_TESTS = {
  alpha: (c) => /[a-z]/.test(c),
  upper: (c) => /[a-z]/.test(c),
  lower: (c) => /[a-z]/.test(c),
  alnum: (c) => /[a-z0-9]/.test(c),
  digit: (c) => /[0-9]/.test(c),
  xdigit: (c) => /[0-9a-f]/.test(c),
  space: (c) => /\s/.test(c),
  blank: (c) => c === " " || c === "\t",
  punct: (c) => /[!-\/:-@[-`{-~]/.test(c),
  graph: (c) => /[!-~]/.test(c),
  print: (c) => /[ -~]/.test(c),
  cntrl: (c) => /[\x00-\x1f\x7f]/.test(c),
  word: (c) => /\w/.test(c),
};
const ANY = { t: "any" };

// A glob segment longer than this counts as "*": it keeps the work per command bounded.
const MAX_GLOB_SEG = 4096;
// Past this many characters a command is denied unread: the hook has a 30 s timeout and a hook that
// times out lets the command run.
const MAX_COMMAND_CHARS = 256 * 1024;

// Tables for one segment, built in one pass each:
// colonClose[k]: index of the next ":]" at or after k, -1 if none.
// bracketClose[j]: where a bracket body scanned from j (past its first character) ends, the way
// parseBracket scans it (a [:class:] skips to its ":]", a range a-z takes three characters,
// the first "]" closes), -1 if it never closes. braceMatch[i]: the "}" closing the "{" at i, -1 if none.
// braceComma[i]: 1 if the "{" at i has a comma of its own level (the innermost open brace when the comma is read).
function segTables(seg) {
  const n = seg.length;
  const colonClose = new Int32Array(n + 2).fill(-1);
  for (let k = n - 2; k >= 0; k--) colonClose[k] = seg[k] === ":" && seg[k + 1] === "]" ? k : colonClose[k + 1];
  const bracketClose = new Int32Array(n + 4).fill(-1);
  for (let j = n - 1; j >= 0; j--) {
    if (seg[j] === "[" && seg[j + 1] === ":" && colonClose[j + 2] !== -1) bracketClose[j] = bracketClose[colonClose[j + 2] + 2];
    else if (seg[j] === "]") bracketClose[j] = j;
    else if (seg[j + 1] === "-" && j + 2 < n && seg[j + 2] !== "]") bracketClose[j] = bracketClose[j + 3];
    else bracketClose[j] = bracketClose[j + 1];
  }
  const braceMatch = new Int32Array(n).fill(-1);
  const braceComma = new Uint8Array(n);
  const stack = [];
  for (let j = 0; j < n; j++) {
    if (seg[j] === "{") stack.push(j);
    else if (seg[j] === "}" && stack.length) braceMatch[stack.pop()] = j;
    else if (seg[j] === "," && stack.length) braceComma[stack[stack.length - 1]] = 1;
  }
  return { colonClose, bracketClose, braceMatch, braceComma };
}

function parseBracket(seg, i, tb) {
  let j = i + 1;
  let neg = false;
  if (seg[j] === "!" || seg[j] === "^") {
    neg = true;
    j++;
  }
  if (j >= seg.length) return null;
  // The first character never closes the bracket: skip it the way the loop below does.
  let after;
  if (seg[j] === "[" && seg[j + 1] === ":" && tb.colonClose[j + 2] !== -1) after = tb.colonClose[j + 2] + 2;
  else if (seg[j + 1] === "-" && j + 2 < seg.length && seg[j + 2] !== "]") after = j + 3;
  else after = j + 1;
  const close = after >= seg.length ? -1 : tb.bracketClose[after];
  if (close === -1) return null;
  const tests = [];
  let first = true;
  while (first || j < close) {
    first = false;
    if (seg[j] === "[" && seg[j + 1] === ":" && tb.colonClose[j + 2] !== -1) {
      const end = tb.colonClose[j + 2];
      tests.push(CLASS_TESTS[seg.slice(j + 2, end)] || (() => true));
      j = end + 2;
      continue;
    }
    const lo = seg[j];
    if (seg[j + 1] === "-" && j + 2 < seg.length && seg[j + 2] !== "]") {
      const hi = seg[j + 2];
      tests.push((c) => c >= lo && c <= hi);
      j += 3;
    } else {
      tests.push((c) => c === lo);
      j += 1;
    }
  }
  return { node: { t: "set", test: (c) => tests.some((f) => f(c)) !== neg }, next: close + 1 };
}

function splitTopCommas(inner) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let j = 0; j < inner.length; j++) {
    if (inner[j] === "{") depth++;
    else if (inner[j] === "}") depth--;
    else if (inner[j] === "," && depth === 0) {
      parts.push(inner.slice(start, j));
      start = j + 1;
    }
  }
  parts.push(inner.slice(start));
  return parts;
}

function isDigit(c) {
  return c >= "0" && c <= "9";
}
const DIGIT = { t: "set", test: isDigit };

// {a..e}, {1..10..2}: the nodes standing for the sequence, or null when it is not one.
function sequence(inner) {
  const m = /^(-?\d+|[a-z])\.\.(-?\d+|[a-z])(?:\.\.(-?\d+))?$/.exec(inner);
  if (!m) return null;
  const numeric = /\d/.test(m[1]);
  if (numeric !== /\d/.test(m[2])) return null;
  // Never expanded: a numeric sequence is any -?[0-9]+ and a letter one any letter of its range.
  // Both are supersets of what bash makes, so a miss can only turn into a deny.
  if (numeric) return [{ t: "opt", c: "-" }, DIGIT, { t: "star", test: isDigit }];
  const lo = m[1] < m[2] ? m[1] : m[2];
  const hi = m[1] < m[2] ? m[2] : m[1];
  return [{ t: "set", test: (c) => c >= lo && c <= hi }];
}

function parseGlob(seg, depth) {
  if (seg.length > MAX_GLOB_SEG) return [ANY];
  const tb = segTables(seg);
  const nodes = [];
  for (let i = 0; i < seg.length; ) {
    const ch = seg[i];
    if (ch === "*") {
      if (nodes[nodes.length - 1] !== ANY) nodes.push(ANY);
      i++;
      continue;
    }
    if (ch === "?") {
      nodes.push({ t: "one" });
      i++;
      continue;
    }
    if (ch === "[") {
      const b = parseBracket(seg, i, tb);
      if (b) {
        nodes.push(b.node);
        i = b.next;
        continue;
      }
    }
    if (ch === "{" && seg[i - 1] !== "$") {
      const end = tb.braceMatch[i];
      if (end !== -1) {
        const inner = seg.slice(i + 1, end);
        const seq = sequence(inner);
        // Without a comma of its own level the brace is literal; splitting it would re-scan the inside
        // once per nested brace (quadratic on 2000 braces in a row).
        const parts = seq || !tb.braceComma[i] ? null : splitTopCommas(inner);
        if (parts && parts.length > 1 && depth >= MAX_BRACE_DEPTH) {
          nodes.push(ANY);
          i = end + 1;
          continue;
        }
        if (seq) {
          nodes.push(...seq);
          i = end + 1;
          continue;
        }
        if (parts && parts.length > 1) {
          nodes.push({ t: "alt", options: parts.map((p) => parseGlob(p, depth + 1)) });
          i = end + 1;
          continue;
        }
      }
    }
    nodes.push({ t: "lit", c: ch });
    i++;
  }
  return nodes;
}

// Bit k of the mask: the first k characters of the name are consumed. The names are the fixed
// protected ones (at most 19 characters), so the mask fits in 32 bits (a 31+ character name
// would not).
function run(nodes, name, mask) {
  const full = (1 << (name.length + 1)) - 1;
  for (const node of nodes) {
    if (!mask) return 0;
    if (node.t === "any") mask = full & ~((mask & -mask) - 1);
    else if (node.t === "opt") {
      let out = mask;
      for (let k = 0; k < name.length; k++) if (mask & (1 << k) && name[k] === node.c) out |= 1 << (k + 1);
      mask = out;
    } else if (node.t === "star") {
      for (let k = 0; k < name.length; k++) if (mask & (1 << k) && node.test(name[k])) mask |= 1 << (k + 1);
    } else if (node.t === "alt") {
      let out = 0;
      for (const opt of node.options) out |= run(opt, name, mask);
      mask = out;
    } else {
      let out = 0;
      for (let k = 0; k < name.length; k++) {
        if (!(mask & (1 << k))) continue;
        const c = name[k];
        if (node.t === "one" || (node.t === "lit" ? node.c === c : node.test(c))) out |= 1 << (k + 1);
      }
      mask = out;
    }
  }
  return mask;
}

// The same segment is tried against several names in a row: parse it once.
let lastSeg = null;
let lastNodes = null;

function segMatches(seg, name) {
  if (!GLOB_CHARS.test(seg)) return seg === name;
  if (seg !== lastSeg) {
    lastNodes = parseGlob(seg, 0);
    lastSeg = seg;
  }
  return (run(lastNodes, name, 1) & (1 << name.length)) !== 0;
}

// G1: a ".claude" segment followed by a protected name, either side a glob.
// G2: the command names .claude and some glob segment matches the state or the settings. A glob
// right after "skills/" names a skill folder, never the state.
function globTouchesState(canon, inside) {
  const tokens = canon.match(TOKEN) || [];
  let mentionsClaude = inside || CLAUDE_NAMED.test(canon);
  const globSegs = [];
  for (const tok of tokens) {
    if (!GLOB_CHARS.test(tok)) continue;
    const segs = tok.split("/");
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (GLOB_CHARS.test(s) && !(i > 0 && segs[i - 1] === "skills")) {
        globSegs.push(s);
        if (segMatches(s, ".claude") && !segMatches(s, ".cache")) mentionsClaude = true;
      }
      if (i + 1 < segs.length && segMatches(s, ".claude") && (GLOB_CHARS.test(s) || GLOB_CHARS.test(segs[i + 1]))) {
        if (PROTECTED_NEXT.some((n) => segMatches(segs[i + 1], n))) return true;
      }
    }
  }
  if (!mentionsClaude) return false;
  return globSegs.some(
    (s) =>
      (segMatches(s, "modo-sueno") && !segMatches(s, "skills")) ||
      ((segMatches(s, "settings.json") || segMatches(s, "settings.local.json")) && !segMatches(s, "package.json")),
  );
}

function textHitsState(lower, dirs) {
  for (const dir of dirs) {
    if (lower.includes(dir)) return true;
    const msys = msysForm(dir);
    if (msys !== dir && lower.includes(msys)) return true;
  }
  if (STATE_ROOT.test(lower)) return true;
  if (CLAUDE_DIR.test(lower) && lower.includes("modo-sueno")) return true;
  if (CLAUDE_DYNAMIC_CHILD.test(lower)) return true;
  return STATE_SUBFOLDERS.test(lower) || SETTINGS_FILE.test(lower);
}

// A cd into .claude (in this command, or a cwd that already is there) makes a bare "../modo-sueno"
// or "settings.json" the state; "skills/modo-sueno" is the skill, not the state.
const CD_START = /(?:^|[\s({])(?:cd|pushd|chdir|set-location|sl|push-location)\s/;
const CLAUDE_DYNAMIC_CHILD = /\.claude\/+[^\s\/;&|]*(?:\$|%|__sub__)/;
const STATE_NAME = /(?<![\w.-]|skills\/+)modo-sueno(?![\w.-])|(?<![\w.-])settings(\.local)?\.json(?![\w.-])/;
const EXTGLOB = /[?*+@!]\([^()]*\)/g;
const PS_UNICODE = /`u\{([0-9a-fA-F]{1,6})\}/g;
// Inside .claude a word that starts with a variable or a substitution can be the state itself.
const DYNAMIC_WORD = /(?:^|[\s"'=(])(?:\$|%|__sub__)/;
const ANSI_SIMPLE = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", v: "\v" };

// One pass over the pieces between ; & | and newlines: a regex that scans from every "cd" to the
// next separator is quadratic and a hook past its timeout lets the command run.
function cdIntoClaude(lower) {
  if (!lower.includes(".claude")) return false;
  return lower.split(/[;&|\n]/).some((piece) => CD_START.test(piece) && CLAUDE_NAMED.test(piece));
}

function insideClaude(lower, cwd) {
  return CLAUDE_NAMED.test(toSlashLower(cwd)) || cdIntoClaude(lower);
}

// Nested groups like @(m@(o)do|zz) close from the inside out. Past 50 levels what is left of the
// groups turns into "*", which can only widen a match.
function flattenExtglob(text) {
  for (let pass = 0; pass < MAX_BRACE_DEPTH; pass++) {
    const next = text.replace(EXTGLOB, "*");
    if (next === text) return text;
    text = next;
  }
  return text.replace(/[?*+@!]\(|[|)]/g, "*");
}

function ansiEscape(m, e) {
  if (e[0] === "x") return String.fromCharCode(parseInt(e.slice(1), 16));
  if (e[0] === "u" || e[0] === "U") return String.fromCodePoint(Math.min(parseInt(e.slice(1), 16), 0x10ffff));
  if (/^[0-7]/.test(e)) return String.fromCharCode(parseInt(e, 8) & 0xff);
  if (e[0] === "c") return String.fromCharCode(e.charCodeAt(1) & 0x1f);
  return ANSI_SIMPLE[e] !== undefined ? ANSI_SIMPLE[e] : e;
}

// $'\x6d' and $"..." the way bash reads them, before the escaping backslashes are dropped.
function decodeAnsiC(text) {
  return str(text)
    .replace(/\$'((?:[^'\\]|\\[\s\S])*)'/g, (_, body) =>
      body.replace(/\\(x[0-9a-fA-F]{1,2}|u[0-9a-fA-F]{1,4}|U[0-9a-fA-F]{1,8}|[0-7]{1,3}|c[\s\S]|[\s\S])/g, ansiEscape),
    )
    .replace(/\$"((?:[^"\\]|\\[\s\S])*)"/g, "$1");
}

function touchesState(text, stateDir, shell, cwd) {
  const dirs = [];
  if (stateDir !== null && stateDir !== undefined) {
    const raw = toSlashLower(stateDir).replace(/\/+$/, "");
    const canon = canonicalToken(raw).replace(/\/+$/, "");
    for (const d of [raw, canon]) if (d && !dirs.includes(d)) dirs.push(d);
  }
  const raws = [toSlashLower(text)];
  if (shell === "PowerShell") {
    raws.push(toSlashLower(str(text).replace(PS_UNICODE, (m, h) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff)))));
  } else {
    raws.push(toSlashLower(flattenExtglob(decodeAnsiC(text).replace(/\\(.)/g, "$1"))));
  }
  for (const raw of raws) {
    const canon = raw.replace(TOKEN, canonicalToken);
    const inside = insideClaude(raw, cwd);
    if (inside && (STATE_NAME.test(raw) || STATE_NAME.test(canon) || DYNAMIC_WORD.test(raw))) return true;
    if (textHitsState(raw, dirs) || textHitsState(canon, dirs) || globTouchesState(canon, inside)) return true;
  }
  return false;
}

// git's subcommand: the first word that is not an option, skipping -C, -c, --git-dir and
// --work-tree together with their value.
function gitSubcommand(words) {
  const consumes = ["-C", "-c", "--git-dir", "--work-tree"];
  let i = 0;
  while (i < words.length) {
    const word = str(words[i]);
    if (consumes.includes(word)) {
      i += 2;
      continue;
    }
    if (word.startsWith("-")) {
      i += 1;
      continue;
    }
    break;
  }
  return str(words[i]).toLowerCase();
}

function nameBase(name) {
  return str(name)
    .toLowerCase()
    .replace(/\\/g, "/")
    .split("/")
    .pop()
    .replace(/\.(exe|cmd|bat|ps1)$/, "");
}

// Without an answer from the guard, deny any git command that could move main.
function mayMoveMain(invs) {
  for (const inv of invs) {
    if (!inv || inv.unreadable || nameBase(inv.name) !== "git") continue;
    const words = Array.isArray(inv.words) ? inv.words : [];
    if (MAIN_GIT_SUBCOMMANDS.includes(gitSubcommand(words))) return true;
  }
  return false;
}

// The guard is a PreToolUse hook: same payload, agent_id so it also checks main for us, and
// WORKTREE_GUARD=off removed (that switch is the user's by day, not an excuse for the night).
function runGuard(guardPath, command, shell, cwd, timeoutMs) {
  const env = Object.assign({}, process.env);
  delete env.WORKTREE_GUARD;
  delete env.worktree_guard;
  const payload = { tool_name: shell, agent_id: "modo-sueno", cwd, tool_input: { command } };
  return spawnSync(process.execPath, [guardPath], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true,
    env,
  });
}

// The reason of a deny, or null when the stdout is not the deny JSON of a hook.
function denyReason(stdout) {
  if (!stdout) return null;
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return null;
  }
  const out = parsed && parsed.hookSpecificOutput;
  if (!out || out.permissionDecision !== "deny") return null;
  return str(out.permissionDecisionReason);
}

const RESUME_LONG = /^--(resume|continue|session-id|from-pr|teleport|cloud)(=|$)/;
// A cluster of one-letter options with r or c in it (-rabc, -cp); -n takes the rest as its value.
const RESUME_SHORT = /^-(?!-)[^n=]*[rc]/;
const OTHER_SESSION = new Set(["attach", "respawn", "purge", "rm", "stop", "kill"]);
const NO_SESSION = new Set([
  "agents", "auth", "auto-mode", "config", "doctor", "gateway", "import", "install", "logs", "mcp", "plugin",
  "plugins", "setup-token", "update",
]);

// The words of a claude CLI run, or null: claude, claude-code (npx @anthropic-ai/claude-code) and
// node .../@anthropic-ai/claude-code/cli.js.
function claudeWords(inv) {
  if (!inv || inv.unreadable) return null;
  const words = Array.isArray(inv.words) ? inv.words.map(str) : [];
  const base = nameBase(inv.name);
  if (base === "claude" || base === "claude-code") return words;
  if (base === "node") {
    const at = words.findIndex((w) => /claude-code\/cli\.m?js$/.test(toSlashLower(w)));
    if (at !== -1) return words.slice(at + 1);
  }
  return null;
}

function resumesSession(invs) {
  return invs.some((inv) => {
    const words = claudeWords(inv);
    if (!words) return false;
    // OTHER_SESSION after leading options (claude --verbose attach); NO_SESSION only as the very
    // first word, so a prompt word like "config" never hides a -c that follows it.
    const firstPlain = str(words.find((w) => !str(w).startsWith("-"))).toLowerCase();
    if (OTHER_SESSION.has(firstPlain)) return true;
    if (NO_SESSION.has(str(words[0]).toLowerCase())) return false;
    return words.some((w) => RESUME_LONG.test(w) || RESUME_SHORT.test(w));
  });
}

function mainDenied(motivo) {
  return { tipo: "main", motivo };
}

const CD_NAMES = new Set(["cd", "pushd", "chdir", "set-location", "sl", "push-location"]);
const POP_NAMES = new Set(["popd", "pop-location"]);
const DYNAMIC = /[$%`]|__SUB__/;
const GIT_ENV_RE = /\bgit_(dir|work_tree|common_dir|config_parameters|config_count)\b/i;
// cd -, ~-, ~+2, ~3, pushd +1 / -0: a folder from the shell's stack, never written in the command.
const STACK_DIR = /^(?:[-+]|~[-+]\S*|~\d+\S*|[-+]\d+)$/;
// CDPATH turns "cd name" into a folder the command never writes.
const CDPATH_RE = /\bcdpath\b/i;
const ENV_WORD = /\benv\b/;
const CHDIR_OPT = /\s(?:-C|--chdir)(?=[\s=]|$)/;
// "env ... -C" or "--chdir" inside one command piece. Split first, then search the piece after the
// first env: a single regex backtracked quadratically over many env words.
function envChdir(text) {
  return text.split(/[;&|\n]/).some((piece) => {
    const m = ENV_WORD.exec(piece);
    return m !== null && CHDIR_OPT.test(piece.slice(m.index + 3));
  });
}

// True when the repo a command acts on is not written in it (a variable, a substitution, cd -, popd,
// --git-dir, --work-tree, GIT_DIR, env -C): worktree-guard cannot resolve it and exits 0 without
// saying anything. GIT_ENV_RE and envChdir read the text because the reader drops them
// (export GIT_DIR=... is not an assignment of the git, and env -C is unwrapped).
function repoHiddenFromGuard(invs, text) {
  if (GIT_ENV_RE.test(text) || envChdir(text) || CDPATH_RE.test(text)) return true;
  for (const inv of invs) {
    if (!inv || inv.unreadable) continue;
    let words = Array.isArray(inv.words) ? inv.words.map(str) : [];
    let base = nameBase(inv.name);
    if (base === "builtin" && words.length > 0) {
      base = nameBase(words[0]);
      words = words.slice(1);
    }
    if (POP_NAMES.has(base)) return true;
    if (CD_NAMES.has(base)) {
      const targets = words.filter((w) => !/^-[A-Za-z]/.test(w) && w !== "--");
      if (targets.length === 0 || targets.some((w) => STACK_DIR.test(w) || DYNAMIC.test(w))) return true;
    }
    if (base !== "git") continue;
    for (let i = 0; i < words.length; i++) {
      if (words[i] === "-C" && (DYNAMIC.test(str(words[i + 1])) || STACK_DIR.test(str(words[i + 1])))) return true;
      if (/^--config-env=core\.worktree=/i.test(words[i])) return true;
      if (words[i] === "-c" && /^core\.worktree=/i.test(str(words[i + 1]))) return true;
      if (/^--(git-dir|work-tree)(=|$)/.test(words[i])) return true;
    }
  }
  return false;
}

// main. A command that can move main while the repo is hidden from the guard is denied before
// asking it, and even without it. Otherwise the guard decides when it is there and answers; the
// no-guard net is the MAIN_OK name alone.
function guardMainHit(text, shell, cwd, guard, timeoutMs, readInvs) {
  if (mayMoveMain(readInvs()) && repoHiddenFromGuard(readInvs(), text)) {
    return mainDenied(
      "worktree-guard no puede ver a qué repo apunta (variable, sustitución, --git-dir, GIT_DIR, env -C, CDPATH, cd -, ~-, pushd +N o popd) y el comando puede mover main; escribe git -C <ruta literal>",
    );
  }
  if (guard && fs.existsSync(guard)) {
    let result;
    try {
      result = runGuard(guard, text, shell, cwd, timeoutMs);
    } catch {
      result = { error: true };
    }
    const failed = Boolean(result.error) || result.signal !== null || result.status !== 0;
    if (failed) {
      if (mayMoveMain(readInvs())) {
        return mainDenied("no pude consultar worktree-guard y el comando puede mover main");
      }
      return null;
    }
    const reason = denyReason(result.stdout);
    if (reason !== null) return mainDenied("worktree-guard: " + reason);
    return null;
  }
  if (/MAIN_OK/i.test(text)) return mainDenied("fija MAIN_OK (no encontré worktree-guard.js)");
  return null;
}

// An authorization of the same type with no pattern cancels the hit; a pattern is compared
// against the text of that one part (the whole command for main).
function authorized(hit, text, authorizations) {
  if (!AUTH_TYPES.has(hit.tipo)) return false;
  return authorizations.some(
    (a) =>
      a &&
      a.tipo === hit.tipo &&
      (a.patron === null || a.patron === undefined || str(text).includes(str(a.patron))),
  );
}

// null when the command may run; otherwise the first reason that is not authorized.
function classify(command, options = {}) {
  try {
    const opts = options || {};
    const text = str(command);
    if (!text) return null;
    if (text.length > MAX_COMMAND_CHARS) {
      return { tipo: "deploy", motivo: "comando de más de 256 KB: no lo reviso de noche" };
    }

    const shell = opts.shell === "PowerShell" ? "PowerShell" : "Bash";
    const cwd = opts.cwd === undefined ? null : opts.cwd;
    const allowedRoots = Array.isArray(opts.allowedRoots) ? opts.allowedRoots : [];
    const authorizations = Array.isArray(opts.authorizations) ? opts.authorizations : [];
    const guard = opts.worktreeGuard === undefined ? DEFAULT_WORKTREE_GUARD : opts.worktreeGuard;
    const timeoutMs = typeof opts.guardTimeoutMs === "number" ? opts.guardTimeoutMs : 10000;

    let invs = null;
    const readInvs = () => (invs === null ? (invs = invocations(text, shell)) : invs);

    // 1. The state of the mode and Claude's settings: no authorization applies.
    if (touchesState(text, opts.stateDir, shell, cwd)) {
      return { tipo: "bandera", motivo: "toca el estado del modo sueño o la configuración de Claude Code" };
    }

    // A resumed claude process runs this session's hooks with this session's id.
    if (resumesSession(readInvs())) {
      return {
        tipo: "bandera",
        motivo: "reanudar, adjuntar, reiniciar, parar o purgar sesiones de Claude Code (claude -r/-c/--resume/--continue/--session-id/attach/respawn) no se hace de noche",
      };
    }

    // 2. main goes through the worktree-guard.
    if (GUARD_TRIGGER.test(text)) {
      const hit = guardMainHit(text, shell, cwd, guard, timeoutMs, readInvs);
      if (hit && !authorized(hit, text, authorizations)) return hit;
    }

    // 3. If any part reassigns TEMP, the temp folder stops counting as allowed in every part.
    const ctx = { cwd, allowedRoots, home: os.homedir(), tmp: assignsTemp(text) ? null : os.tmpdir() };
    for (const inv of readInvs()) {
      const hit = ruleFor(inv, ctx);
      if (!hit) continue;
      if (authorized(hit, str(inv.text), authorizations)) continue;
      return hit;
    }
    return null;
  } catch {
    return { tipo: "deploy", motivo: "no pude leer el comando" };
  }
}

module.exports = { classify, DEFAULT_WORKTREE_GUARD, MAIN_GIT_SUBCOMMANDS, MAX_COMMAND_CHARS };
module.exports._t = { segMatches };
