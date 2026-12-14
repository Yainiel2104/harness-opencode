// Reads a command line the way the shell will run it: which simple commands execute, with the
// wrappers (`sudo`, `bash -c`, `timeout 30`, `npx`) taken off. Another module decides whether one
// of them is a push, a deploy or a deletion; this one only reads. When in doubt, a part stays
// visible: a false positive costs one command the next morning, a false negative costs the night.
//
//   splitCommands  the pieces a shell runs separately (quotes and heredoc bodies are text)
//   words          the words of one piece, quotes removed; a `\` is a literal path character
//   invocations    the simple commands inside, wrappers removed (recursion capped by MAX_DEPTH)
const MAX_DEPTH = 4;

// Characters that end an unquoted word of a heredoc delimiter.
const TERM_BREAK = /[\s;|&()<>`$]/;

// Where a substitution sits in the outer part: it is not a word of that part.
const SUB = "__SUB__";

// Reads a `$( ... )` starting at the `(`: the same pass as `splitCommands`, so quotes, the Bash
// escape, comments and heredocs close it the same way. An unclosed one runs to the end.
function readSubstitution(text, open, shell) {
  const read = walk(text, shell, { from: open + 1, closer: ")" });
  return { inner: read.inner, end: read.end };
}

// Same for `` `...` ``: the pass stops at the next backtick that is not inside single quotes.
function readBacktick(text, start, shell) {
  const read = walk(text, shell, { from: start, closer: "`" });
  return { inner: read.inner, end: read.end };
}

// Registers the delimiter of a `<<` / `<<-` heredoc (quoted or not) and moves past it.
function readHeredoc(text, start) {
  let p = start + 2;
  let strip = false;
  if (text[p] === "-") {
    strip = true;
    p += 1;
  }
  while (text[p] === " " || text[p] === "\t") p += 1;
  let term = "";
  const open = text[p];
  if (open === "'" || open === '"') {
    p += 1;
    while (p < text.length && text[p] !== open) {
      term += text[p];
      p += 1;
    }
    if (p < text.length) p += 1;
  } else {
    while (p < text.length && !TERM_BREAK.test(text[p])) {
      term += text[p];
      p += 1;
    }
  }
  return { term, strip, end: p };
}

// Moves past the bodies of the open heredocs, up to and including their terminators. What the
// bodies hold is text: no quote, no paren and no comment of them is read.
function skipHeredocBodies(text, start, heredocs) {
  let p = start;
  for (const hd of heredocs) {
    let found = false;
    while (p <= text.length) {
      const nl = text.indexOf("\n", p);
      const end = nl === -1 ? text.length : nl;
      const line = text.slice(p, end);
      if ((hd.strip ? line.replace(/^\t+/, "") : line) === hd.term) {
        found = true;
        p = nl === -1 ? text.length : nl + 1;
        break;
      }
      if (nl === -1) {
        p = text.length;
        break;
      }
      p = nl + 1;
    }
    if (!found) return text.length;
  }
  return p;
}

// One linear pass over `text`, no regex over the whole text. It is the only code that knows
// what a quote, an escape, a comment and a heredoc are: `splitCommands` takes the pieces from it
// and the reader of a substitution takes the index where it closes.
//
// opts: { split, from, closer }. `closer` is ")" or "`": the pass stops there, at depth 0 and
// outside quotes, and returns the text between `from` and it.
function walk(text, shell, opts) {
  const split = opts.split === true;
  const powershell = shell === "PowerShell";
  const bash = shell === "Bash";
  const closer = opts.closer || null;
  const from = opts.from || 0;

  const parts = [];
  let current = "";
  let quote = null;
  let heredocs = [];
  let depth = closer === ")" ? 1 : 0;
  let atWordStart = true;

  const cut = () => {
    if (split) {
      const piece = current.trim();
      if (piece) parts.push(piece);
    }
    current = "";
    atWordStart = true;
  };

  const add = (str) => {
    current += str;
    atWordStart = false;
  };

  // The content of a substitution runs for real; in the outer part it keeps a mark, never its text.
  const substitution = (inner) => {
    if (!split) return;
    for (const piece of splitCommands(inner, shell)) parts.push(piece);
    if (current) {
      current += SUB;
      atWordStart = false;
    }
  };

  for (let i = from; i < text.length; i++) {
    const ch = text[i];

    // Inside single quotes everything is text: no escape, no comment, no substitution.
    if (quote === "'") {
      add(ch);
      if (ch === "'") quote = null;
      continue;
    }

    // PowerShell escapes with a backtick, so it is never a substitution there. A backtick and a
    // line break join the two lines instead of separating them.
    if (powershell && ch === "`") {
      if (text[i + 1] === "\n") {
        add(" ");
        i += 1;
        continue;
      }
      if (text[i + 1] === "\r" && text[i + 2] === "\n") {
        add(" ");
        i += 2;
        continue;
      }
      if (i + 1 < text.length) {
        add(ch + text[i + 1]);
        i += 1;
        continue;
      }
      add(ch);
      continue;
    }

    // Bash: a backslash and the next character are one unit. Outside quotes it takes any
    // character (a `\` + newline joins the lines, it does not cut); inside double quotes only the
    // four characters bash honors, and any other backslash stays literal (a Windows path).
    if (bash && ch === "\\") {
      const next = text[i + 1];
      if (next === "\n") {
        i += 1;
        continue;
      }
      if (next === "\r" && text[i + 2] === "\n") {
        i += 2;
        continue;
      }
      if (quote === '"') {
        if (next === '"' || next === "\\" || next === "`" || next === "$") {
          add(ch + next);
          i += 1;
          continue;
        }
        add(ch);
        continue;
      }
      if (next !== undefined) {
        add(ch + next);
        i += 1;
        continue;
      }
      add(ch);
      continue;
    }

    if (quote === '"') {
      if (ch === '"') {
        quote = null;
        add(ch);
        continue;
      }
      if (ch === "$" && text[i + 1] === "(") {
        const sub = readSubstitution(text, i + 1, shell);
        substitution(sub.inner);
        i = sub.end - 1;
        continue;
      }
      if (!powershell && ch === "`") {
        if (closer === "`") return { parts, inner: text.slice(from, i), end: i + 1 };
        const sub = readBacktick(text, i + 1, shell);
        substitution(sub.inner);
        i = sub.end - 1;
        continue;
      }
      add(ch);
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      add(ch);
      continue;
    }

    // PowerShell block comment: `<# ... #>`.
    if (powershell && ch === "<" && text[i + 1] === "#") {
      const closeAt = text.indexOf("#>", i + 2);
      i = closeAt === -1 ? text.length : closeAt + 1;
      continue;
    }

    // A `#` that starts a word opens a comment: the rest of the line does not run. `cmd` has none.
    if ((bash || powershell) && ch === "#" && atWordStart) {
      const nl = text.indexOf("\n", i + 1);
      i = nl === -1 ? text.length : nl - 1;
      continue;
    }

    if (ch === "$" && text[i + 1] === "(") {
      const sub = readSubstitution(text, i + 1, shell);
      substitution(sub.inner);
      i = sub.end - 1;
      continue;
    }

    if (!powershell && ch === "`") {
      if (closer === "`") return { parts, inner: text.slice(from, i), end: i + 1 };
      const sub = readBacktick(text, i + 1, shell);
      substitution(sub.inner);
      i = sub.end - 1;
      continue;
    }

    // `${...}` is one word, and its braces do not cut anything.
    if (ch === "$" && text[i + 1] === "{") {
      const close = text.indexOf("}", i + 2);
      const end = close === -1 ? text.length : close + 1;
      add(text.slice(i, end));
      i = end - 1;
      continue;
    }

    if (ch === "<" && text[i + 1] === "<") {
      // `<<<` is a here-string, not a heredoc: it stays in the part.
      if (text[i + 2] === "<") {
        add("<<<");
        i += 2;
        continue;
      }
      const hd = readHeredoc(text, i);
      if (hd.term) heredocs.push({ term: hd.term, strip: hd.strip });
      add(text.slice(i, Math.min(hd.end, text.length)));
      i = hd.end - 1;
      continue;
    }

    if (ch === "\n") {
      cut();
      if (heredocs.length) {
        i = skipHeredocBodies(text, i + 1, heredocs) - 1;
        heredocs = [];
      }
      continue;
    }

    // A subshell or a group runs in the same line: what it holds is a command of its own.
    if (ch === "(" || ch === ")" || ch === "{" || ch === "}") {
      if (closer === ")") {
        if (ch === "(") depth += 1;
        if (ch === ")") {
          depth -= 1;
          if (depth === 0) return { parts, inner: text.slice(from, i), end: i + 1 };
        }
      }
      cut();
      continue;
    }

    if (ch === ";") {
      cut();
      continue;
    }

    if (ch === "|") {
      if (text[i + 1] === "|") i += 1;
      cut();
      continue;
    }

    if (ch === "&") {
      // The `&` of a redirection is not a separator: `2>&1`, `&>`, `>&`.
      const before = text[i - 1];
      if (before === ">" || before === "<" || text[i + 1] === ">") {
        add(ch);
        continue;
      }
      if (text[i + 1] === "&") i += 1;
      cut();
      continue;
    }

    if (ch === " " || ch === "\t" || ch === "\r") {
      current += ch;
      atWordStart = true;
      continue;
    }

    add(ch);
  }

  // The last piece has no separator after it.
  cut();
  return { parts, inner: text.slice(from), end: text.length };
}

// One linear pass, no regex over the whole text: the pieces a shell runs separately.
// A substitution is a command of its own (`$(git push)` runs git), a comment is not read, and a
// heredoc body is text.
function splitCommands(command, shell = "Bash") {
  if (typeof command !== "string" || command === "") return [];
  return walk(command, shell, { split: true }).parts;
}

// The words of one piece, without quotes. A `\` is literal here: it is a path on Windows, not an
// escape, and eating it would give git a folder that does not exist. Only in Bash, and only
// inside double quotes, the four characters it escapes there come out without the backslash, and
// outside quotes `\'` and `\"` are one quote (the `'\''` idiom of a `bash -c` line).
function words(part, shell = "Bash") {
  const bash = shell === "Bash";
  const text = part === undefined || part === null ? "" : String(part);
  const out = [];
  let current = "";
  let started = false;
  let quote = null;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (bash && quote === '"' && ch === "\\") {
        const next = text[i + 1];
        if (next === '"' || next === "\\" || next === "`" || next === "$") {
          current += next;
          started = true;
          i += 1;
          continue;
        }
      }
      if (ch === quote) {
        quote = null;
        continue;
      }
      current += ch;
      continue;
    }
    // Outside quotes `\'` and `\"` are one quote each, without the backslash and without opening a
    // string: that is the `'\''` idiom a `bash -c '...'` line uses to carry a quote into the
    // command it runs. Any other backslash stays a literal path character.
    if (bash && ch === "\\") {
      const next = text[i + 1];
      if (next === "'" || next === '"') {
        current += next;
        started = true;
        i += 1;
        continue;
      }
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      started = true;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      if (started) {
        out.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    current += ch;
    started = true;
  }
  if (started) out.push(current);
  return out;
}

// Basename, lowercase, without the extension Windows and PowerShell add to a command.
function commandName(word) {
  const base = String(word === undefined || word === null ? "" : word).split(/[\\/]/).pop() || "";
  return base.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, "");
}

const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;

// Words of the shell grammar: they open a block, they are not a command of their own.
const RESERVED = new Set(["if", "then", "else", "elif", "do", "while", "until", "!"]);
// A part that starts by closing a block runs nothing.
const BLOCK_END = new Set(["fi", "done", "esac"]);

// `FOO=1 cmd ...`: the assignment is environment, not the command.
function takeAssignments(list, assignments) {
  let i = 0;
  while (i < list.length) {
    const m = ASSIGNMENT.exec(list[i]);
    if (!m) break;
    assignments[m[1]] = m[2];
    i += 1;
  }
  return list.slice(i);
}

// `vercel@latest`, `@scope/tool@2`: the version is not part of the package name.
function barePackage(word) {
  const at = String(word).lastIndexOf("@");
  return at > 0 ? String(word).slice(0, at) : String(word);
}

// Wrappers that run the rest of the words themselves: their own options are skipped and the
// command they wrap keeps the same assignments.
const SKIP_WRAPPERS = new Set([
  "sudo", "env", "nohup", "time", "exec", "command", "nice", "call", "winpty", "stdbuf",
  "timeout", "xargs", "npx", "bunx", "wsl",
]);

// Options of those wrappers that take the next word as their value.
const CONSUMING = {
  sudo: new Set(["-u", "-g", "-C", "-h"]),
  env: new Set(["-u", "-C"]),
  nice: new Set(["-n"]),
  stdbuf: new Set(["-o", "-e", "-i"]),
  timeout: new Set(["-s", "-k"]),
  xargs: new Set(["-I", "-n", "-P", "-L", "-d", "-E", "-s", "-a"]),
  wsl: new Set(["-d", "-u", "--cd", "--distribution", "--user"]),
};

// Index of the first word after the wrapper and its options.
function skipOptions(list, consuming) {
  let i = 1;
  while (i < list.length) {
    const word = list[i];
    if (word === "--") {
      i += 1;
      break;
    }
    if (!word.startsWith("-")) break;
    i += consuming && consuming.has(word) ? 2 : 1;
  }
  return i;
}

// PowerShell options that take the next word as their value, so it is not the command.
const PS_OPTION_VALUE = new Set([
  "-executionpolicy", "-ep", "-ex", "-exec", "-windowstyle", "-w",
  "-workingdirectory", "-wd", "-configurationname", "-outputformat", "-of",
  "-inputformat", "-if", "-version", "-v",
]);

// Shells whose `-c` makes the next word a command line of its own.
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh"]);

function hasCommandFlag(word) {
  return /^-[A-Za-z]*c[A-Za-z]*$/.test(word);
}

function unreadable(shell, motivo, part) {
  return [{ shell, unreadable: true, motivo, text: part }];
}

// PowerShell: `[string]$env:DOCKER_HOST="ssh://x"`, `${env:X}="a"`, `$x[0] = 1`, `$a=$b=1`.
// Anchored at the start and linear: the casts, the variable, its indexes, then the operator
// (`=`, `+=`... or `??=`), which is not part of a `==` comparison.
const PS_ASSIGN =
  /^(?:\[(?:[^\[\]]|\[[^\[\]]*\])*\]\s*)*\$(?:\{([^}]*)\}|([A-Za-z0-9_:.]+))(?:\[[^\]]*\])*\s*([-+*\/%]?=|\?\?=)(?!=)/;

// First character of a right side that is a value, not a command.
const PS_VALUE_START = new Set(['"', "'", "@", "[", "$", "-"]);

// The right side of a PowerShell assignment is a pipeline that runs (`$out = git push`), except
// when it starts with something that is only a value: a quote, `@`, `[`, a variable, a number or
// an option. A nested assignment is the exception among the exceptions: `$a = $b = git push`
// runs what the last one names.
function psRunsRightSide(rest) {
  const lead = rest[0];
  if (lead === "$") return PS_ASSIGN.test(rest);
  return !PS_VALUE_START.has(lead) && !(lead >= "0" && lead <= "9");
}

// One piece, wrappers removed. Returns the invocations it runs (a shell wrapper runs the ones of
// its own line) or an empty list when only an assignment is left.
function unwrap(part, shell, depth) {
  // PowerShell: `$env:DOCKER_HOST="ssh://x"` assigns a variable, so the command of that piece is
  // not the last folder of the value. The words are the operator and the right side, and the
  // right side, when it is a pipeline, runs as its own invocation.
  if (shell === "PowerShell") {
    const head = PS_ASSIGN.exec(part);
    if (head) {
      const variable = (head[1] !== undefined ? head[1] : head[2]).toLowerCase();
      const rest = part.slice(head[0].length).trim();
      const out = [
        {
          shell: "PowerShell",
          name: "$" + variable,
          words: [head[3]].concat(words(rest, "PowerShell")),
          assignments: {},
          text: part,
        },
      ];
      if (rest && psRunsRightSide(rest)) {
        if (depth + 1 > MAX_DEPTH) {
          out.push(...unreadable("PowerShell", "demasiados niveles de envoltorio", part));
        } else {
          out.push(...invocations(rest, "PowerShell", depth + 1));
        }
      }
      return out;
    }
  }

  const assignments = {};
  let list = takeAssignments(words(part, shell), assignments);

  for (let step = 0; step < 64; step++) {
    // PowerShell: `& git push` is the call operator, not a command.
    if (shell === "PowerShell" && list[0] === "&") {
      list = list.slice(1);
      continue;
    }
    // `if`, `then`, `do`, `!` are the grammar that opens a block, not the command that runs.
    while (list.length && RESERVED.has(list[0])) list = list.slice(1);
    // `fi`, `done`, `esac` only close a block: the part runs nothing (`done < list` neither).
    if (list.length && BLOCK_END.has(list[0])) return [];
    if (!list.length) return [];

    const name = commandName(list[0]);
    const deep = depth + 1;

    // `npm exec` and `pnpm dlx` run the package they name.
    const second = (list[1] || "").toLowerCase();
    if ((name === "npm" || name === "pnpm" || name === "yarn" || name === "bun") && (second === "exec" || second === "dlx")) {
      list = takeAssignments(list.slice(2), assignments);
      while (list.length && list[0].startsWith("-")) list = list.slice(1);
      if (list.length) list[0] = barePackage(list[0]);
      continue;
    }

    // sudo takes the value of its short grouped options too: `-iu root` (-u is the last letter).
    if (name === "sudo") {
      let i = 1;
      while (i < list.length) {
        const word = list[i];
        if (word === "--") {
          i += 1;
          break;
        }
        if (!word.startsWith("-")) break;
        const grouped = /^-[A-Za-z]+$/.test(word) && "ugCh".includes(word[word.length - 1]);
        i += grouped || CONSUMING.sudo.has(word) ? 2 : 1;
      }
      list = takeAssignments(list.slice(i), assignments);
      continue;
    }

    if (SKIP_WRAPPERS.has(name)) {
      if (name === "env") {
        // Its options and its assignments both belong to the command it runs.
        let i = 1;
        while (i < list.length) {
          const word = list[i];
          if (word === "--") {
            i += 1;
            break;
          }
          const m = ASSIGNMENT.exec(word);
          if (m) {
            assignments[m[1]] = m[2];
            i += 1;
            continue;
          }
          if (word.startsWith("-")) {
            i += CONSUMING.env.has(word) ? 2 : 1;
            continue;
          }
          break;
        }
        list = takeAssignments(list.slice(i), assignments);
        continue;
      }
      let i = skipOptions(list, CONSUMING[name]);
      if (name === "timeout") i += 1; // the duration comes after the options
      list = takeAssignments(list.slice(i), assignments);
      // `npx` and `bunx` run the package they name, version included.
      if ((name === "npx" || name === "bunx") && list.length) list[0] = barePackage(list[0]);
      continue;
    }

    if (SHELLS.has(name)) {
      const at = list.findIndex((word, idx) => idx > 0 && hasCommandFlag(word));
      if (at !== -1) {
        if (deep > MAX_DEPTH) return unreadable(shell, "demasiados niveles de envoltorio", part);
        return invocations(list.slice(at + 1).join(" "), "Bash", deep);
      }
    }

    if (name === "powershell" || name === "pwsh") {
      for (let i = 1; i < list.length; i++) {
        const opt = list[i].toLowerCase();
        if (opt === "-command" || opt === "-c") {
          if (deep > MAX_DEPTH) return unreadable("PowerShell", "demasiados niveles de envoltorio", part);
          return invocations(list.slice(i + 1).join(" "), "PowerShell", deep);
        }
        if (opt === "-encodedcommand" || opt === "-enc" || opt === "-ec" || opt === "-e") {
          return unreadable("PowerShell", "comando codificado que no puedo leer", part);
        }
        if (opt === "-file" || opt === "-f") {
          const script = list[i + 1];
          if (!script) return [];
          return [
            { shell: "PowerShell", name: commandName(script), words: list.slice(i + 2), assignments, text: part },
          ];
        }
        if (list[i].startsWith("-")) {
          // Its value is the next word, not the command.
          if (PS_OPTION_VALUE.has(opt)) i += 1;
          continue;
        }
        // No -Command, no -File: the first word that is not an option is what runs.
        if (/\.ps1$/i.test(list[i])) {
          return [
            { shell: "PowerShell", name: commandName(list[i]), words: list.slice(i + 1), assignments, text: part },
          ];
        }
        if (deep > MAX_DEPTH) return unreadable("PowerShell", "demasiados niveles de envoltorio", part);
        return invocations(list.slice(i).join(" "), "PowerShell", deep);
      }
    }

    if (name === "cmd") {
      // Git Bash writes `cmd //c`: both spellings mean the same.
      const at = list.findIndex(
        (word, idx) => idx > 0 && ["/c", "/k", "//c", "//k"].includes(word.toLowerCase()),
      );
      if (at !== -1) {
        if (deep > MAX_DEPTH) return unreadable("cmd", "demasiados niveles de envoltorio", part);
        return invocations(list.slice(at + 1).join(" "), "cmd", deep);
      }
    }

    if (name === "eval" || (shell === "PowerShell" && (name === "iex" || name === "invoke-expression"))) {
      if (deep > MAX_DEPTH) return unreadable(shell, "demasiados niveles de envoltorio", part);
      return invocations(list.slice(1).join(" "), shell, deep);
    }

    if (shell === "PowerShell" && (name === "start-process" || name === "saps" || name === "start")) {
      let file = null;
      const argumentList = [];
      const rest = [];
      for (let i = 1; i < list.length; i++) {
        const opt = list[i].toLowerCase();
        if (opt === "-filepath" || opt === "-path") {
          if (list[i + 1]) {
            file = list[i + 1];
            i += 1;
          }
          continue;
        }
        if (opt === "-argumentlist" || opt === "-args") {
          if (list[i + 1]) {
            // `-ArgumentList` takes a list: `'push','origin'` is two arguments, not one word.
            for (const chunk of list[i + 1].split(",")) {
              if (chunk === "") continue;
              for (const w of words(chunk, shell)) argumentList.push(w);
            }
            i += 1;
          }
          continue;
        }
        if (list[i].startsWith("-")) continue;
        rest.push(list[i]);
      }
      const target = file || rest.shift();
      if (!target) return [];
      return [{ shell, name: commandName(target), words: argumentList.concat(rest), assignments, text: part }];
    }

    return [{ shell, name, words: list.slice(1), assignments, text: part }];
  }

  return unreadable(shell, "demasiados niveles de envoltorio", part);
}

// The simple commands a command line runs, in the order the reader finds them.
function invocations(command, shell = "Bash", depth = 0) {
  const out = [];
  for (const part of splitCommands(command, shell)) {
    for (const inv of unwrap(part, shell, depth)) out.push(inv);
  }
  return out;
}

module.exports = { splitCommands, words, invocations, MAX_DEPTH };
