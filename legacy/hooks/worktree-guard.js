#!/usr/bin/env node
// worktree-guard.js — PreToolUse(Bash|PowerShell|EnterWorktree).
//
// WHY: the user asked (2026-10-28) that every worktree be born through one door,
// Ragnar's `worktree-create`, and that `main` move only on Opus' hand, after the
// user's OK. Two rules keep that true: nobody creates worktrees by hand, and a
// subagent never touches main/master. The guard denies; it never rewrites the
// command, so a denial always comes back as a message to whoever asked.
//
// Fails OPEN: any error allows the call. A broken guard must never block work.
// It writes nothing: no logs, no state.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RAGNAR_CLI = path.join(os.homedir(), 'AppData', 'Local', 'hermes', 'ragnar', 'bin', 'ragnar.mjs').replace(/\\/g, '/');
const WORKTREE_REASON =
  'Un solo worktree por trabajo: todas las fases corren en él y uno libre se reusa. ' +
  `Los worktrees se crean solo con Ragnar: node ${RAGNAR_CLI} ` +
  'worktree-create --repo <repo> --name <slug> (o --ruta <padre>/.worktrees/<grupo>/<repo>). ' +
  'Antes revisa si hay uno libre con worktree-list --repo <repo>.';

const MAIN_REASON =
  'Un subagente no mueve main: eso lo hace Opus, con el OK del usuario. ' +
  'Deja tu trabajo commiteable en el worktree y repórtalo.';

const SHELLS = new Set(['Bash', 'PowerShell']);
const BRANCHES = new Set(['main', 'master']);
// Subcommands that rewrite the current branch when it happens to be main.
const REWRITES = new Set(['merge', 'rebase', 'reset', 'pull', 'cherry-pick', 'revert', 'commit', 'am']);
// `X=y` prefixed to a command is an environment assignment, not the command.
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
// Words that come before the real command without being it: the keywords of `if`/`while`/`try`
// blocks and the braces of a group.
const SKIPPED_WORDS = new Set([
  'if', 'then', 'elif', 'else', 'elseif', 'do', 'while', 'until', 'try', 'catch', 'trap', 'finally', '!', '{', '}',
]);
const DIRECTORY_COMMANDS = new Set(['cd', 'pushd', 'chdir', 'sl', 'set-location', 'push-location', 'popd', 'pop-location']);
// A redirection is not an argument: `git push origin 2>&1` has one refspec fewer than words.
const REDIRECTION = /^\d*(>>?|<|&>>?|>&|>\|)/;
const POWERSHELL_REDIRECTION = /^\d?\*?>/;

// Split a command line into the pieces a shell would run, so "cd r && git worktree
// add x" is judged by its second half. Separators inside quotes are text, not
// separators: `echo 'git worktree add'` must survive. A substitution is code the
// shell runs, so `$(…)` and `(…)` open a command of their own wherever they sit, and
// what `;` or `&&` separates inside them separates for real. Only Bash has heredocs
// and `\`: in PowerShell the escape is a backtick and a `\` is one more character of
// the path, so reading it as an escape would eat the directory git was given.
//
// Each piece is { text, frames, sub, sep }:
//   frames  the ids of the subshells open around it, outermost first. Bash only: in PowerShell
//           `( … )`, `$( … )` and `{ … }` run in the same scope, so a `Set-Location` inside leaves.
//   sub     it holds a closed substitution (the `_` below), so a word of it may not be a folder.
//   sep     the operator that closes it: && || | & ; newline ( ) or end. `&&` and `||` are ONE
//           operator. The `&` of a redirection (`2>&1`, `&>`) is not an operator: the piece it
//           cuts takes the separator of the next real one.
// In PowerShell `{` and `}` also cut, except the braces of `${…}`.
function splitCommands(command, shell) {
  const powershell = shell === 'PowerShell';
  const esc = powershell ? '`' : '\\';
  // Bash: terminators of the quoted heredocs whose bodies follow the next newline.
  const heredocs = [];
  const parts = [];
  let current = '';
  let currentSub = false;
  let quote = null;
  // Frames still open: `{ plain: true }` for `(`, `{ quote, outer }` for `$(`.
  const stack = [];
  let frameSeq = 0;
  const cut = (sep) => {
    parts.push({
      text: current, frames: powershell ? [] : stack.map((frame) => frame.id), sub: currentSub, sep: sep || null,
    });
    if (sep) {
      for (let k = parts.length - 1; k >= 0 && parts[k].sep === null; k--) parts[k].sep = sep;
    }
    current = '';
    currentSub = false;
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote === "'") {
      current += ch;
      if (ch === "'") quote = null;
      continue;
    }
    // An escaped newline continues the same line, so `git worktree \` + newline +
    // `add x` is one word and one command.
    if (ch === esc && command[i + 1] === '\n') { i++; continue; }
    if (ch === esc) { current += ch + (command[i + 1] || ''); i++; continue; }
    if (quote === '"') {
      if (ch === '"') { quote = null; current += ch; continue; }
      if (ch === '$' && command[i + 1] === '(') {
        stack.push({ id: ++frameSeq, quote: '"', outer: current });
        current = '';
        currentSub = false;
        quote = null;
        i++;
        continue;
      }
      current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; current += ch; continue; }
    if (ch === '$' && command[i + 1] === '(') {
      stack.push({ id: ++frameSeq, quote: null, outer: current });
      current = '';
      currentSub = false;
      i++;
      continue;
    }
    if (powershell && ch === '$' && command[i + 1] === '{') {
      const close = command.indexOf('}', i + 2);
      if (close !== -1) { current += command.slice(i, close + 1); i = close; continue; }
    }
    if (ch === '(') { cut('('); stack.push({ id: ++frameSeq, plain: true }); continue; }
    if (ch === ')') {
      const top = stack[stack.length - 1];
      if (top && top.plain) { cut(')'); stack.pop(); continue; }
      if (top) {
        cut(')');
        stack.pop();
        // The text outside is still the same part; `_` keeps its words apart, so
        // `echo "$(date) git worktree add"` never reads as a git command.
        current = top.outer + '_';
        currentSub = true;
        quote = top.quote;
        continue;
      }
      current += ch;
      continue;
    }
    if (shell === 'Bash' && ch === '<' && command[i + 1] === '<') {
      if (command[i + 2] === '<') { current += '<<<'; i += 2; continue; }
      let p = i + 2;
      let strip = false;
      if (command[p] === '-') { strip = true; p++; }
      while (command[p] === ' ' || command[p] === '\t') p++;
      let term = '';
      let quoted = false;
      const open = command[p];
      if (open === "'" || open === '"') {
        quoted = true;
        p++;
        while (p < command.length && command[p] !== open) { term += command[p]; p++; }
        p++;
      } else {
        while (p < command.length) {
          const c = command[p];
          if (c === '\\' && p + 1 < command.length) { quoted = true; term += command[p + 1]; p += 2; continue; }
          if (/[\s;|&()<>`$]/.test(c)) break;
          term += c;
          p++;
        }
      }
      // Only a quoted terminator stops Bash from running `$(…)` inside the body, so
      // only then is the body text and not code. The operator and its word are never
      // a command, and never part of the one before.
      if (quoted && term) heredocs.push({ term, strip });
      i = p - 1;
      continue;
    }
    if (ch === '\n') {
      cut('\n');
      if (heredocs.length) {
        // Skip the bodies. They are text: they touch neither the stack nor the quote.
        let p = i + 1;
        for (const hd of heredocs) {
          let found = false;
          while (p < command.length) {
            const nl = command.indexOf('\n', p);
            const end = nl === -1 ? command.length : nl;
            const line = command.slice(p, end);
            p = nl === -1 ? command.length : nl + 1;
            if ((hd.strip ? line.replace(/^\t+/, '') : line) === hd.term) { found = true; break; }
          }
          if (!found) { p = command.length; break; }
        }
        heredocs.length = 0;
        i = p - 1;
      }
      continue;
    }
    if (powershell && (ch === '{' || ch === '}')) { cut(ch); continue; }
    if (ch === ';') { cut(';'); continue; }
    if (ch === '|') {
      if (command[i + 1] === '|') { cut('||'); i++; continue; }
      cut('|');
      continue;
    }
    if (ch === '&') {
      if (command[i + 1] === '&') { cut('&&'); i++; continue; }
      const redirection = command[i - 1] === '>' || command[i - 1] === '<' || command[i + 1] === '>';
      cut(redirection ? null : '&');
      continue;
    }
    current += ch;
  }
  cut('end');
  return parts;
}

// Words of one command, with quotes removed: `git -C "C:/a b"` gives the path as
// a single word, which is what git receives. In PowerShell a `\` is literal
// everywhere and a backtick takes the next character with it, outside quotes and
// inside `"`; inside `'` nothing escapes. Line continuations are already gone: `splitCommands`
// dropped them (its escaped-newline check).
function words(segment, shell) {
  const esc = shell === 'PowerShell' ? '`' : '\\';
  const out = [];
  let current = '';
  let quote = null;
  let started = false;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (quote === "'") {
      if (ch === "'") { quote = null; continue; }
      current += ch;
      continue;
    }
    if (quote === '"') {
      if (shell === 'PowerShell') {
        if (ch === '`') { current += segment[i + 1] || ''; i++; continue; }
        if (ch === '"') { quote = null; continue; }
        current += ch;
        continue;
      }
      // Inside double quotes a backslash only escapes these; elsewhere it is a
      // literal separator, as in sh. A Windows path survives `git -C "C:/a b"`.
      if (ch === '\\') {
        const next = segment[i + 1];
        if (next === '"' || next === '$' || next === '\\' || next === '`') {
          current += next;
          i++;
          continue;
        }
        current += ch;
        continue;
      }
      if (ch === '"') { quote = null; continue; }
      current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; started = true; continue; }
    if (ch === esc) { current += segment[i + 1] || ''; i++; started = true; continue; }
    if (/\s/.test(ch)) {
      if (started) out.push(current);
      current = '';
      started = false;
      continue;
    }
    current += ch;
    started = true;
  }
  if (started) out.push(current);
  return out;
}

// Drops the redirections from a word list: the word itself, and the next one when the operator comes
// alone (`2> err.log`).
function withoutRedirections(list, shell) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const word = list[i];
    const match = REDIRECTION.exec(word) || (shell === 'PowerShell' ? POWERSHELL_REDIRECTION.exec(word) : null);
    if (!match) { out.push(word); continue; }
    if (match[0].length === word.length) i++;
  }
  return out;
}

// The words from the real command on. Skips what comes before it without being it: assignments (and
// `$x =` / `$x=cmd` in PowerShell), the keywords of `if`/`while`/`try` blocks, `!`, braces, `exec`,
// `time`, `command` and `env` with their options. `command -v git` only looks the command up: no words.
// `env -C <dir>` runs the command somewhere else: `unknownDir`.
function commandWords(list, shell) {
  const w = list.slice();
  const powershell = shell === 'PowerShell';
  let unknownDir = false;
  let i = 0;
  while (i < w.length) {
    const word = w[i];
    const lower = word.toLowerCase();
    if (ASSIGNMENT.test(word)) { i++; continue; }
    if (powershell && /^\$[A-Za-z_][\w:]*$/.test(word) && w[i + 1] === '=') { i += 2; continue; }
    if (powershell && /^\$[A-Za-z_][\w:]*=/.test(word)) {
      const rest = word.slice(word.indexOf('=') + 1);
      if (rest === '') { i++; continue; }
      w[i] = rest;
      continue;
    }
    if (SKIPPED_WORDS.has(lower)) { i++; continue; }
    if (lower === 'exec') {
      i++;
      while (i < w.length && w[i].startsWith('-')) i += w[i] === '-a' ? 2 : 1;
      continue;
    }
    if (lower === 'time') {
      i++;
      while (i < w.length && w[i].startsWith('-')) i++;
      continue;
    }
    if (lower === 'command') {
      i++;
      while (i < w.length && w[i].startsWith('-')) {
        if (/[vV]/.test(w[i])) return { words: [], unknownDir };
        i++;
      }
      continue;
    }
    if (lower === 'env') {
      i++;
      while (i < w.length) {
        if (w[i] === '-u') { i += 2; continue; }
        if (w[i] === '-C' || w[i] === '--chdir') { unknownDir = true; i += 2; continue; }
        if (w[i].startsWith('--chdir=')) { unknownDir = true; i++; continue; }
        if (w[i].startsWith('-') || ASSIGNMENT.test(w[i])) { i++; continue; }
        break;
      }
      continue;
    }
    break;
  }
  return { words: w.slice(i), unknownDir };
}

function parseCommand(text, shell) {
  return commandWords(withoutRedirections(words(text, shell), shell), shell);
}

// The git invocation of a command, or null when it is not git. Reads the global options
// between `git` and the subcommand so `-C <dir>`, `-c k=v` and `--x=y` cannot hide which
// subcommand runs or where.
function gitCallOf(info) {
  const all = info.words;
  if (all.length === 0) return null;
  const head = all[0].toLowerCase();
  if (head !== 'git' && head !== 'git.exe') return null;
  let i = 1;
  let dir = null;
  while (i < all.length && all[i].startsWith('-')) {
    if (all[i] === '-C') { dir = all[i + 1] === undefined ? null : all[i + 1]; i += 2; continue; }
    if (all[i] === '-c') { i += 2; continue; }
    i++;
  }
  if (i >= all.length) return null;
  return { sub: all[i].toLowerCase(), args: all.slice(i + 1), dir, unknownDir: info.unknownDir };
}

function createsWorktree(command, shell) {
  return splitCommands(command, shell).some((part) => {
    const call = gitCallOf(parseCommand(part.text, shell));
    return call !== null && call.sub === 'worktree' && String(call.args[0] || '').toLowerCase() === 'add';
  });
}

function onMain(dir) {
  if (!dir) return false;
  const r = spawnSync('git', ['-C', dir, 'symbolic-ref', '-q', '--short', 'HEAD'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 5000,
  });
  if (r.status !== 0) return false; // detached or not a repo: no branch to protect
  return BRANCHES.has(String(r.stdout || '').trim().toLowerCase());
}

// Where a directory word points, given the directory it is read from. null = unknown, and an
// unknown directory is never asked about: that call is allowed (the guard fails open). A word with a
// variable (`$X`, `%X%`, a backtick), `-` (the previous directory) or, for `cd`, a part with a
// substitution (its `_` is never a folder) has no known answer.
function resolveDirectory(target, base, shell, unknownBecauseOfSubstitution) {
  if (/[$%`]/.test(target) || target === '-' || unknownBecauseOfSubstitution) return null;
  let t = target;
  if (t === '~' || t.startsWith('~/') || t.startsWith('~\\')) return path.join(os.homedir(), t.slice(1));
  if (shell === 'Bash') t = t.replace(/^\/([a-zA-Z])(\/|$)/, (_, drive) => drive.toUpperCase() + ':/');
  if (path.isAbsolute(t)) return t;
  return base ? path.resolve(base, t) : null;
}

// What a `cd` leaves behind: the directory word, or undefined when it names none.
function directoryTarget(list) {
  for (let i = 1; i < list.length; i++) {
    const word = list[i];
    if (word === '--') continue;
    const lower = word.toLowerCase();
    if (lower === '-path' || lower === '-literalpath') return list[i + 1];
    if (word === '-') return word;
    if (word.startsWith('-')) continue;
    return word;
  }
  return undefined;
}

// Walks the pieces in order following the directory each one runs in, and returns the git calls with
// the directories they may run in (`dirs`, null = unknown). A `cd` fixes the directory of the scope it
// sits in: the root (the payload's cwd) or the innermost subshell. `cd X || cmd` runs cmd only if the
// cd failed, so until the next `;` or newline cmd is judged both where it started and in X.
function gitCalls(command, cwd, shell) {
  const bash = shell === 'Bash';
  const frameDirs = new Map(); // subshell id -> directory (null = unknown)
  let rootDir = cwd || null;
  const lookup = (frames) => {
    for (let k = frames.length - 1; k >= 0; k--) if (frameDirs.has(frames[k])) return frameDirs.get(frames[k]);
    return rootDir;
  };
  const calls = [];
  let previousSep = null;
  let failureWindow = null; // { before } while the parts after `cd X ||` still depend on the cd failing
  for (const part of splitCommands(command, shell)) {
    const info = parseCommand(part.text, shell);
    const here = info.unknownDir ? null : lookup(part.frames);
    const head = info.words.length ? info.words[0].toLowerCase() : '';
    if (DIRECTORY_COMMANDS.has(head)) {
      const ignored = bash && (part.sep === '|' || part.sep === '&' || previousSep === '|');
      if (!ignored) {
        let target;
        if (head === 'popd' || head === 'pop-location') target = null;
        else {
          const word = directoryTarget(info.words);
          if (word === undefined) target = bash ? os.homedir() : null;
          else target = resolveDirectory(word, here, shell, part.sub);
        }
        if (part.frames.length) frameDirs.set(part.frames[part.frames.length - 1], target);
        else rootDir = target;
        if (part.sep === '||') failureWindow = { before: here };
        else if (part.sep === ';' || part.sep === '\n') failureWindow = null;
        previousSep = part.sep;
        continue;
      }
    }
    const call = gitCallOf(info);
    if (call) {
      const bases = [here];
      if (failureWindow && failureWindow.before !== undefined) bases.push(failureWindow.before);
      call.dirs = bases.map((base) => {
        if (call.unknownDir) return null;
        if (call.dir === null) return base;
        // A word that came out of a substitution is `_`: only then does the part's substitution matter.
        return resolveDirectory(call.dir, base, shell, part.sub && call.dir.includes('_'));
      });
      calls.push(call);
    }
    if (failureWindow && (part.sep === ';' || part.sep === '\n')) failureWindow = null;
    previousSep = part.sep;
  }
  return calls;
}

// Windows answers `refs/heads/Main` and `refs/heads/main` with the same file: main in any spelling is main.
const isMain = (name) => BRANCHES.has(String(name).toLowerCase());

// The destination of a refspec is what follows its last colon, without the + (force) in front.
const refspecDestination = (spec) => spec.replace(/^\+/, '').split(':').pop();
const withoutHeadsPrefix = (ref) => ref.replace(/^refs\/heads\//i, '');

// Whether a destination with a `*` can cover main or master: read as a pattern (`*` is any text, `/`
// included), it matches `refs/heads/main` or `refs/heads/master`, and when it does not start with
// `refs/` also plain `main` or `master`.
function globHitsMain(destination) {
  const dest = destination.replace(/^\+/, '');
  if (!dest.includes('*')) return false;
  const pattern = new RegExp('^' + dest.split('*').map((piece) => piece.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', 'i');
  const candidates = ['refs/heads/main', 'refs/heads/master'];
  if (!dest.startsWith('refs/')) candidates.push('main', 'master');
  return candidates.some((candidate) => pattern.test(candidate));
}

// Reads the arguments of a subcommand like getopt does. Positionals are the words that do not start
// with `-`. A grouped short option is read letter by letter: the letters in `shortValue` take a
// value, which is the rest of their word (`-mmotivo`) or, if nothing is left, the next word. Long
// options in `longValue` take the next word unless they come with `=`.
function scanArgs(args, { shortValue = '', longValue = [] } = {}) {
  const positionals = []; const short = new Set(); const long = new Set(); const values = {};
  const take = (name, value) => { (values[name] ||= []).push(value); };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') { positionals.push(...args.slice(i + 1)); break; }
    if (arg.startsWith('--')) {
      const equals = arg.indexOf('=');
      const name = equals < 0 ? arg : arg.slice(0, equals);
      long.add(name);
      if (equals >= 0) take(name, arg.slice(equals + 1));
      else if (longValue.includes(name)) take(name, args[++i]);
      continue;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      for (let k = 1; k < arg.length; k++) {
        const letter = arg[k];
        short.add(letter);
        if (shortValue.includes(letter)) {
          const rest = arg.slice(k + 1);
          take(letter, rest !== '' ? rest : args[++i]);
          break;
        }
      }
      continue;
    }
    positionals.push(arg);
  }
  return { positionals, short, long, values };
}

// Whether one git call moves main by itself, whatever branch is checked out. `current()` is called
// when the call acts on the branch of its directory instead: the caller then asks git about it.
function movesMainByItself(call, current) {
  const hasShort = (scan, letters) => [...letters].some((letter) => scan.short.has(letter));
  switch (call.sub) {
    case 'push': {
      const scan = scanArgs(call.args, {
        shortValue: 'o', longValue: ['--push-option', '--repo', '--receive-pack', '--exec'],
      });
      if (scan.long.has('--all') || scan.long.has('--branches') || scan.long.has('--mirror')) return true;
      const refspecs = scan.positionals.slice(1);
      if (refspecs.length === 0) {
        if (!scan.long.has('--tags')) current();
        return false;
      }
      for (const spec of refspecs) {
        if (spec.replace(/^\+/, '') === ':') return true;
        const destination = refspecDestination(spec);
        if (isMain(withoutHeadsPrefix(destination)) || globHitsMain(destination)) return true;
        if (destination === 'HEAD' || destination === '@') current();
      }
      return false;
    }
    case 'fetch':
    case 'pull': {
      // The first positional is the remote: `user@host:main` is a URL there, not a refspec.
      for (const spec of scanArgs(call.args).positionals.slice(1)) {
        if (!spec.includes(':')) continue;
        const destination = refspecDestination(spec);
        if (isMain(withoutHeadsPrefix(destination)) || globHitsMain(destination)) return true;
      }
      return false;
    }
    case 'update-ref': {
      if (call.args.some((arg) => /^refs\/heads\/(main|master)$/i.test(arg))) return true;
      const scan = scanArgs(call.args, { shortValue: 'm' });
      if (scan.long.has('--stdin')) return true;
      if (String(scan.positionals[0] || '').toUpperCase() === 'HEAD') current();
      return false;
    }
    case 'branch': {
      const scan = scanArgs(call.args);
      const positionals = scan.positionals;
      const deleting = hasShort(scan, 'dD') || scan.long.has('--delete');
      const moving = hasShort(scan, 'mM') || scan.long.has('--move');
      const copying = hasShort(scan, 'cC') || scan.long.has('--copy');
      if (deleting && positionals.some(isMain)) return true;
      if (moving) {
        if (positionals.some(isMain)) return true;
        if (positionals.length === 1) current();
      }
      if (copying && positionals.length && isMain(positionals[positionals.length - 1])) return true;
      if (!deleting && !moving && !copying && (hasShort(scan, 'fF') || scan.long.has('--force'))
          && positionals.length && isMain(positionals[0])) return true;
      return false;
    }
    case 'checkout':
      return (scanArgs(call.args, { shortValue: 'Bb' }).values.B || []).some(isMain);
    case 'switch': {
      const scan = scanArgs(call.args, { shortValue: 'Cc', longValue: ['--force-create', '--create'] });
      return [...(scan.values.C || []), ...(scan.values['--force-create'] || [])].some(isMain);
    }
    default:
      return false;
  }
}

function movesMain(command, cwd, shell) {
  const calls = gitCalls(command, cwd, shell);
  // Only the branch of a directory needs git, and git runs once per distinct directory, so each
  // directory is asked only once: a `commit` here and a `merge` there are two runs.
  const dirs = new Set();
  for (const call of calls) {
    const addDirectories = () => { for (const dir of call.dirs) if (dir) dirs.add(dir); };
    if (movesMainByItself(call, addDirectories)) return true;
    if (REWRITES.has(call.sub)) addDirectories();
  }
  const asked = new Map();
  for (const dir of dirs) {
    if (!asked.has(dir)) asked.set(dir, onMain(dir));
    if (asked.get(dir)) return true;
  }
  return false;
}

// `export MAIN_OK`, `declare -x MAIN_OK`... in the position of a command (start, after a separator,
// `then`/`do`/`else`, or a `(` that opens a subshell).
const EXPORTS_MAIN_OK =
  /(^|[;&|{\n]|\b(then|do|else)\b|(^|[\s;&|{$])\()\s*(export|declare|typeset|local|readonly)\b[^;&|\n]*\bMAIN_OK\b/gi;

// Whether the command SETS MAIN_OK (the variable that lets a hook let main move): reading it, grepping for
// it or writing about it is not setting it. The whole command is read, heredoc bodies included, because
// `bash <<'EOF'` runs its body. Quotes and `\` come out first: `MAIN""_OK=1` and `MAIN\_OK=1` assign too.
// Known false positives, denied today as well: a text that spells `MAIN_OK=1` (`rg "MAIN_OK=1"`) and
// `docs (local): ... MAIN_OK` (the space before `(` makes it look like a subshell).
function setsMainOk(command) {
  const text = command.replace(/["'`\\]/g, '');
  if (/(^|[^A-Za-z0-9_])MAIN_OK\+?=/i.test(text)) return true;
  if (/env:\\?MAIN_OK\}?\s*\+?=/i.test(text)) return true;
  if (/\b(Set-Item|si|New-Item|ni|Set-Content|sc|Add-Content|ac|Copy-Item|cpi|Move-Item|mi|Rename-Item|rni)\b[^;|\n]*\benv:\\?MAIN_OK\b/i.test(text)) return true;
  if (/SetEnvironmentVariable\s*\(\s*MAIN_OK\b/i.test(text)) return true;
  for (const match of text.matchAll(EXPORTS_MAIN_OK)) {
    const run = /\b(export|declare|typeset|local|readonly)\b([^;&|\n]*)$/i.exec(match[0]);
    if (!run) return true;
    // `declare -p MAIN_OK` only shows it; `export -p MAIN_OK` and `declare -x MAIN_OK -p` still export it.
    let onlyShows = false;
    if (run[1].toLowerCase() !== 'export') {
      for (const word of run[2].trim().split(/\s+/)) {
        if (word === '-p') onlyShows = true;
        else if (!word.startsWith('-')) break;
      }
    }
    if (!onlyShows) return true;
  }
  return false;
}

function decision(payload) {
  const tool = payload.tool_name;
  if (tool === 'EnterWorktree') return WORKTREE_REASON;
  if (!SHELLS.has(tool)) return null;
  const input = payload.tool_input;
  if (!input || typeof input !== 'object') return null;
  if (typeof input.command !== 'string' || !input.command) return null;

  const command = input.command;
  if (createsWorktree(command, tool)) return WORKTREE_REASON;
  if (!payload.agent_id) return null; // Opus and the user keep the main rules in their hands

  if (setsMainOk(command)) return MAIN_REASON;
  const cwd = typeof payload.cwd === 'string' ? payload.cwd : null;
  if (movesMain(command, cwd, tool)) return MAIN_REASON;
  return null;
}

function main() {
  if (String(process.env.WORKTREE_GUARD || '').toLowerCase() === 'off') return;
  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(0, 'utf8'));
  } catch {
    return;
  }
  if (!payload || typeof payload !== 'object') return;
  const reason = decision(payload);
  if (!reason) return;
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  }));
}

try {
  main();
} catch {
  // fail open
}
process.exit(0);
