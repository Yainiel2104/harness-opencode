#!/usr/bin/env node
// The lock on `main`. Ragnar never moves it and a Claude Code session only moves it with MAIN_OK=1,
// after the user's OK. It is a git `reference-transaction` hook per repo because ref moves do not
// all pass through one tool: commit, merge, reset, rebase and update-ref all end up moving refs.
// Git runs the hook with its own sh, so the hook is plain POSIX shell, LF and no BOM.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// The second line of the hook. It is how this script tells its own hook from somebody else's, so a
// reworded mark would make `desinstalar` refuse to remove it and `instalar` refuse to overwrite it.
const MARK = "# main-lock: managed by ~/.config/opencode/scripts/main-lock.js";

const HOOK = `#!/bin/sh
${MARK}
# Only Opus moves main, with MAIN_OK=1 after the user's OK. Ragnar never does.
[ "$1" = prepared ] || { while read -r _; do :; done; exit 0; }
block=0
if [ "$RAGNAR_AGENT" = 1 ]; then block=1
elif [ -n "$CLAUDECODE" ] && [ "$MAIN_OK" != 1 ]; then block=1
fi
status=0
while read -r old new ref; do
  # Any case, prefix included: on Windows REFS/HEADS/MAIN is the same loose file as refs/heads/main.
  case "$ref" in
    [Rr][Ee][Ff][Ss]/[Hh][Ee][Aa][Dd][Ss]/[Mm][Aa][Ii][Nn]|[Rr][Ee][Ff][Ss]/[Hh][Ee][Aa][Dd][Ss]/[Mm][Aa][Ss][Tt][Ee][Rr])
      if [ "$block" = 1 ]; then
        echo "main-lock: $ref solo lo mueve Opus con el OK del usuario (MAIN_OK=1). Ragnar y los subagentes no." >&2
        status=1
      fi ;;
  esac
done
exit $status
`;

const USAGE = [
  "Uso:",
  "  main-lock.js instalar --repo <ruta>",
  "  main-lock.js desinstalar --repo <ruta>",
  "  main-lock.js estado --repo <ruta>",
].join("\n");

class ExitError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg !== "--repo") throw new ExitError(2, `Opción desconocida: ${arg}\n${USAGE}`);
    const value = argv[++i];
    if (value === undefined) throw new ExitError(2, `Falta el valor de ${arg}\n${USAGE}`);
    flags.repo = value;
  }
  return flags;
}

function git(repo, args) {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", windowsHide: true });
  if (r.error) throw new ExitError(2, `no pude correr git: ${r.error.message}`);
  return { status: r.status, stdout: (r.stdout || "").trim(), stderr: (r.stderr || "").trim() };
}

// All worktrees of a repo share one hooks dir: the one in the common git dir, not the per-worktree
// git dir. `--git-common-dir` answers with a relative path unless the git dir lives elsewhere.
function hookFileOf(repo) {
  if (!fs.existsSync(repo)) throw new ExitError(2, `no existe el repo: ${repo}`);
  const r = git(repo, ["rev-parse", "--git-common-dir"]);
  if (r.status !== 0 || r.stdout === "") throw new ExitError(2, `no es un repo git: ${repo}`);
  const gitDir = path.isAbsolute(r.stdout) ? r.stdout : path.resolve(repo, r.stdout);
  return path.join(gitDir, "hooks", "reference-transaction");
}

// An unset core.hooksPath exits 1 with empty output; anything non-empty is a path git uses instead of
// the default hooks dir, and then our file would never run.
function readHooksPath(repo) {
  const r = git(repo, ["config", "--get", "core.hooksPath"]);
  return r.status === 0 && r.stdout !== "" ? r.stdout : null;
}

// The mark is the second line, where the HOOK template puts it; the same text further down is a foreign hook quoting us.
function isOurs(file) {
  try { return fs.readFileSync(file, "utf8").split(/\r?\n/)[1] === MARK; } catch { return false; }
}

// 3 is the "I did not touch it, ask the user" exit: the caller sees why on stdout.
function cmdInstalar(repo) {
  const hookFile = hookFileOf(repo);
  const hooksPath = readHooksPath(repo);
  if (hooksPath !== null) {
    return {
      result: { instalado: false, motivo: `core.hooksPath=${hooksPath}: no instalo; pregúntale al usuario` },
      exitCode: 3,
    };
  }
  if (fs.existsSync(hookFile) && !isOurs(hookFile)) {
    return {
      result: { instalado: false, motivo: `ya hay un reference-transaction ajeno en ${hookFile}` },
      exitCode: 3,
    };
  }
  fs.mkdirSync(path.dirname(hookFile), { recursive: true });
  fs.writeFileSync(hookFile, HOOK);
  // Git for Windows ignores the exec bit, but a repo cloned on Linux needs the hook to be executable.
  fs.chmodSync(hookFile, 0o755);
  return { result: { instalado: true, ruta: hookFile }, exitCode: 0 };
}

function cmdDesinstalar(repo) {
  const hookFile = hookFileOf(repo);
  if (!fs.existsSync(hookFile) || !isOurs(hookFile)) {
    return { result: { desinstalado: false }, exitCode: 0 };
  }
  fs.rmSync(hookFile, { force: true });
  return { result: { desinstalado: true }, exitCode: 0 };
}

function cmdEstado(repo) {
  const hookFile = hookFileOf(repo);
  return { result: { instalado: isOurs(hookFile), ruta: hookFile, hooksPath: readHooksPath(repo) }, exitCode: 0 };
}

function main(argv) {
  const [command, ...rest] = argv;
  const { repo } = parseArgs(rest);
  if (repo === undefined) throw new ExitError(2, `Falta --repo\n${USAGE}`);
  if (command === "instalar") return cmdInstalar(repo);
  if (command === "desinstalar") return cmdDesinstalar(repo);
  if (command === "estado") return cmdEstado(repo);
  throw new ExitError(2, `Subcomando desconocido: ${command ?? "(ninguno)"}\n${USAGE}`);
}

try {
  const outcome = main(process.argv.slice(2));
  console.log(JSON.stringify(outcome.result, null, 2));
  process.exitCode = outcome.exitCode;
} catch (error) {
  console.error(error instanceof ExitError ? error.message : `Error: ${error.message}`);
  process.exitCode = error instanceof ExitError ? error.code : 1;
}
