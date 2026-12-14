#!/usr/bin/env node
// full-suite-guard.js — PreToolUse(Bash): a command that runs a whole test suite (no file, no name filter) gets a
// reminder of HARD GATE 6.
//
// WHY: full-suite runs were the biggest time sink measured (Atenea F3: 1011 of them). The user rule (2026-10-28):
// while a plan is implemented only the tests of the files that changed run; the full suite runs once, before a
// deploy. The superpowers skills ask for the full suite and live in the plugin cache, where an edit does not survive
// an update, so the reminder lands where the run happens.
//
// It never blocks or asks: the run before a deploy is legitimate, and only the orchestrator knows it is that run.
// It must not throw; any error fails open (nothing printed, exit 0).

const REMINDER =
  "HARD GATE 6: this runs the whole test suite. The full suite runs once, before a deploy, on main after the " +
  "merge. If this is not that run, stop it and run only the tests of the files that changed (plus their callers' " +
  "tests), with a file path or a name filter.";

const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
// Flags that narrow a run to some tests: their presence makes the run targeted.
const FILTER_FLAG = /^(-t|-k|-g|-run|--grep|--testNamePattern|--test-name-pattern|--testPathPattern|--test-path-pattern)(=|$)/;
const REDIRECTION = /^\d*[<>]/;

// Splits on && || ; | outside quotes.
function segmentsOf(command) {
  const segments = [];
  let current = "", quote = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) { if (c === quote) quote = null; current += c; continue; }
    if (c === '"' || c === "'") { quote = c; current += c; continue; }
    if (c === ";" || c === "|" || (c === "&" && command[i + 1] === "&")) {
      segments.push(current);
      current = "";
      if (command[i + 1] === c) i++;
      continue;
    }
    current += c;
  }
  segments.push(current);
  return segments;
}

function tokensOf(segment) {
  const tokens = (segment.match(/"[^"]*"|'[^']*'|\S+/g) || []).map((tok) => tok.replace(/^["']|["']$/g, ""));
  let start = 0;
  while (start < tokens.length && /^\w+=/.test(tokens[start])) start++;
  return tokens.slice(start).filter((tok) => !REDIRECTION.test(tok));
}

const hasFilter = (args) => args.some((arg) => FILTER_FLAG.test(arg));
const positionals = (args) => args.filter((arg) => arg !== "--" && !arg.startsWith("-"));
const targeted = (args) => hasFilter(args) || positionals(args).length > 0;

// The arguments after the runner, or null when the segment does not run a test suite.
function runnerArgs(tokens) {
  const [first, second, third] = tokens;
  if (!first) return null;
  if (PACKAGE_MANAGERS.has(first)) {
    if (second === "test") return tokens.slice(2);
    if (second === "run" && third === "test") return tokens.slice(3);
    if (["exec", "x", "dlx"].includes(second)) return runnerArgs(tokens.slice(2));
    return null;
  }
  if (first === "npx") return runnerArgs(tokens.slice(1).filter((tok) => tok !== "--yes" && tok !== "-y"));
  if (first === "vitest") return tokens.slice(1).filter((tok) => tok !== "run");
  if (first === "jest" || first === "pytest") return tokens.slice(1);
  if (/^(python3?|py)$/.test(first) && second === "-m" && third === "pytest") return tokens.slice(3);
  if (first === "node" && tokens.includes("--test")) return tokens.slice(1).filter((tok) => tok !== "--test");
  if (first === "go" && second === "test") {
    const args = tokens.slice(2);
    // "./..." is the whole module; any other package path narrows the run.
    return hasFilter(args) ? args : positionals(args).filter((arg) => arg !== "./...");
  }
  return null;
}

function fullSuiteWarning(command) {
  if (typeof command !== "string") return null;
  for (const segment of segmentsOf(command)) {
    const args = runnerArgs(tokensOf(segment));
    if (args && !targeted(args)) return REMINDER;
  }
  return null;
}

if (require.main === module) {
  let input = "";
  process.stdin.on("data", (chunk) => { input += chunk; });
  process.stdin.on("end", () => {
    try {
      const event = JSON.parse(input);
      if (event.tool_name !== "Bash") return;
      const warning = fullSuiteWarning(event.tool_input && event.tool_input.command);
      if (!warning) return;
      process.stdout.write(JSON.stringify({
        hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: warning },
      }));
    } catch {
      // Fails open: a broken reminder never stands between the user and a command.
    }
  });
}

module.exports = { fullSuiteWarning };
