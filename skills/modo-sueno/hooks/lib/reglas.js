"use strict";

// Classifies a single, already-parsed shell invocation for dream mode.
// Returns null when the command may run, or { tipo, motivo } when it must be
// denied. Doubt resolves to denial: a false positive only costs a command that
// waits until morning.

const path = require("node:path");

const DEPLOY_WORD = /deploy|publish|release/i;

const ALWAYS_DEPLOY = new Set([
  "ssh",
  "scp",
  "sftp",
  "rsync",
  "mosh",
  "kubectl",
  "helm",
  "aws",
  "hcloud",
  "gcloud",
  "az",
  "doctl",
  "heroku",
  "vercel",
  "netlify",
  "netlify-cli",
  "firebase-tools",
  "eas-cli",
  "gh-pages",
  "cdk",
  "sam",
  "eb",
  "plink",
  "ansible-playbook",
]);

// Any of these words among the arguments means the command publishes.
const DEPLOY_SUBCOMMANDS = {
  terraform: ["apply", "destroy", "import"],
  tofu: ["apply", "destroy", "import"],
  pulumi: ["up", "destroy"],
  fly: ["deploy", "launch"],
  flyctl: ["deploy", "launch"],
  wrangler: ["deploy", "publish"],
  firebase: ["deploy"],
  serverless: ["deploy"],
  sls: ["deploy"],
  eas: ["build", "submit", "update"],
  npm: ["publish"],
  pnpm: ["publish"],
  yarn: ["publish"],
  bun: ["publish"],
  cargo: ["publish"],
  twine: ["upload"],
  gem: ["push"],
};

// Packages that publish with an explicit `publish` subcommand.
const PUBLISH_SUBCOMMAND = new Set(["lerna", "changeset"]);
const RCLONE_REMOTE = new Set(["sync", "copy", "move", "delete", "purge"]);

const SCRIPT_RUNNERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const RUNNER_VALUE_OPTIONS = new Set([
  "--filter",
  "-F",
  "--prefix",
  "-C",
  "--dir",
  "-w",
  "--workspace",
  "--cwd",
]);
const RUNNER_SUBCOMMANDS = new Set([
  "install",
  "i",
  "add",
  "remove",
  "test",
  "t",
  "exec",
  "dlx",
  "run",
  "build",
  "why",
  "list",
  "ls",
  "outdated",
  "update",
  "up",
  "init",
  "create",
  "link",
]);

// Commands whose own rules already judge the word `deploy`/`publish` in their
// arguments, so the generic positional rule must not look inside them.
const NO_GENERIC_DEPLOY = new Set([
  "git",
  "gh",
  "docker",
  "docker-compose",
  "echo",
  "printf",
  "cat",
  "head",
  "tail",
  "less",
  "rg",
  "grep",
  "sed",
  "awk",
  "jq",
  "wc",
  "ls",
  "find",
  "node",
  "python",
  "py",
  "code",
  "cd",
  "pushd",
  "mkdir",
  "touch",
  "cp",
  "mv",
  "ln",
  "tar",
  "zip",
  "du",
  "tree",
  "dir",
  "set-location",
  "sl",
  "push-location",
  "get-childitem",
  "gci",
  "test-path",
  "new-item",
  "vitest",
  "jest",
  "mocha",
  "pytest",
  "tsc",
]);
const SCRIPT_HOSTS = new Set([
  "bash",
  "sh",
  "zsh",
  "node",
  "python",
  "python3",
  "py",
  "deno",
  "bun",
  "ts-node",
  "tsx",
  // `source x` (Bash) and `. x` (Bash and PowerShell) run the script in this shell.
  "source",
  ".",
]);

const PS_REMOVE = new Set(["remove-item", "ri", "rm", "del", "erase", "rd", "rmdir"]);
const PS_RECURSE = /^-r(e(c(u(r(s(e)?)?)?)?)?)?$/i;
const PS_VALUE_OPTIONS = new Set([
  "-path",
  "-literalpath",
  "-filter",
  "-include",
  "-exclude",
  "-erroraction",
  "-warningaction",
  "-credential",
]);
const PS_HTTP = new Set(["invoke-webrequest", "iwr", "invoke-restmethod", "irm"]);

const DB_CLIENTS = new Set(["psql", "mysql", "mariadb", "redis-cli", "mongosh", "mongo", "sqlcmd"]);
const DB_WRITE = /\b(drop\s+(table|database|schema)|truncate)\b/i;

const RAGNAR_DESTRUCTIVE = ["sweep", "worktree-remove", "worktree-release"];

function deploy(motivo) {
  return { tipo: "deploy", motivo };
}

function borrado(motivo) {
  return { tipo: "borrado", motivo };
}

function push(motivo) {
  return { tipo: "push", motivo };
}

function main(motivo) {
  return { tipo: "main", motivo };
}

function normalizeName(name) {
  if (name === null || name === undefined) return "";
  const clean = String(name).trim().replace(/\\/g, "/");
  const base = clean.slice(clean.lastIndexOf("/") + 1);
  return base.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, "");
}

function isShortGroup(word) {
  return /^-[A-Za-z]+$/.test(word);
}

function hasShortFlag(words, flags) {
  for (const word of words) {
    if (!isShortGroup(word)) continue;
    const chars = word.slice(1);
    for (const ch of chars) {
      if (flags.includes(ch)) return true;
    }
  }
  return false;
}

// Basename of a script or target, with forward slashes.
function scriptBase(word) {
  const clean = str(word).replace(/\\/g, "/");
  return clean.slice(clean.lastIndexOf("/") + 1);
}

function deployWord(word) {
  const base = scriptBase(word);
  if (!base) return false;
  // `test:release`, `test-deploy` and `test-release.sh` name a test, not a deploy.
  const first = base.toLowerCase().split(/[.\-_:/]/)[0];
  if (first === "test" || first === "spec") return false;
  return DEPLOY_WORD.test(base);
}

// Words that are not options.
function plainWords(words) {
  return words.filter((word) => !word.startsWith("-"));
}

function runnerRule(name, words) {
  const args = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (RUNNER_VALUE_OPTIONS.has(word.toLowerCase())) {
      i += 1;
      continue;
    }
    if (word.startsWith("-")) continue;
    args.push(word);
  }

  const first = (args[0] || "").toLowerCase();
  if (first === "publish") return deploy(`${name} publish publica un paquete`);

  let script = "";
  if (first === "run" || first === "run-script") {
    script = args[1] || "";
  } else if (name !== "npm" && first && !RUNNER_SUBCOMMANDS.has(first)) {
    // pnpm, yarn and bun run a script without asking for `run`.
    script = args[0];
  }
  if (script && deployWord(script)) {
    return deploy(`el script ${script} despliega o publica`);
  }
  return null;
}

function genericDeployRule(words) {
  for (const word of plainWords(words).slice(0, 2)) {
    const lw = word.toLowerCase();
    if (lw === "deploy" || lw === "publish") {
      return deploy(`el comando ${lw} despliega o publica`);
    }
  }
  return null;
}

function supabaseRule(words) {
  const args = plainWords(words).map((word) => word.toLowerCase());
  if (args[0] === "deploy") return deploy("supabase deploy publica funciones o migraciones");
  if (args[0] === "db" && args[1] === "push") return deploy("supabase db push aplica migraciones");
  if (args[0] === "functions" && args[1] === "deploy") return deploy("supabase functions deploy publica");
  return null;
}

// True when a DOCKER_* value points somewhere other than this machine.
function remoteDockerValue(key, value) {
  const clean = str(value).trim().replace(/^["']|["']$/g, "");
  if (key === "DOCKER_HOST") return !/^(unix:\/\/|npipe:\/\/)/i.test(clean);
  if (key === "DOCKER_CONTEXT") return clean.toLowerCase() !== "default";
  return false;
}

function dockerEnvRule(name, words) {
  if (name === "$env:docker_host" || name === "$env:docker_context") {
    const key = name === "$env:docker_host" ? "DOCKER_HOST" : "DOCKER_CONTEXT";
    if (words[0] === "=" && words[1] !== undefined && remoteDockerValue(key, words[1])) {
      return deploy("docker contra otro host");
    }
    return null;
  }
  if (!["export", "set", "setx"].includes(name)) return null;
  for (const word of words) {
    const at = word.indexOf("=");
    if (at <= 0) continue;
    const key = word.slice(0, at).trim().toUpperCase();
    if (remoteDockerValue(key, word.slice(at + 1))) return deploy("docker contra otro host");
  }
  return null;
}

function isLocalHost(host) {
  if (host === null || host === undefined) return false;
  let value = String(host).trim().toLowerCase();
  if (!value) return false;
  if (value.startsWith("[") && value.endsWith("]")) value = value.slice(1, -1);
  if (value === "localhost" || value === "::1" || value === "::" || value === "0.0.0.0") return true;
  if (value.endsWith(".localhost")) return true;
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value)) return true;
  return false;
}

function isLocalUrl(url) {
  try {
    const parsed = new URL(String(url));
    return isLocalHost(parsed.hostname);
  } catch {
    return false;
  }
}

function normPath(value) {
  return String(value)
    .replace(/\\/g, "/")
    .replace(/\/{2,}/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
}

// Absolute, normalized form of a path, with ".." already resolved.
function resolvePath(value) {
  const clean = String(value).replace(/\\/g, "/");
  try {
    return normPath(path.win32.resolve(clean));
  } catch {
    return null;
  }
}

// A command that assigns TEMP/TMP/TMPDIR picks its own folder: don't guess.
// Three forms: an assignment (`TMPDIR=`, `$env:TMP += "x"`), the `Env:` drive
// (or the `Environment::` provider) with no `$` in front plus TEMP, TMP or
// TMPDIR as a word anywhere in the text — the name need not sit next to the
// drive, it can come in another word (`-Name TEMP`) or in a later command
// (`Set-Location Env:` then `Set-Item TEMP`) — and
// `[Environment]::SetEnvironmentVariable("TEMP", ...)`.
// A false positive only stops the expansion, and the deletion is then denied.
const TEMP_ASSIGNED = /(TEMP|TMPDIR|TMP)["'}]?\s*\+?=/i;
const ENV_DRIVE = /(^|[^$\w{])(env:|environment::)/i;
const TEMP_NAME = /\b(TEMP|TMPDIR|TMP)\b/i;
const TEMP_ENV_SET = /SetEnvironmentVariable\s*\(\s*['"](TEMP|TMPDIR|TMP)\b/i;

function assignsTemp(text) {
  const value = str(text);
  return TEMP_ASSIGNED.test(value)
    || (ENV_DRIVE.test(value) && TEMP_NAME.test(value))
    || TEMP_ENV_SET.test(value);
}

// `$env:TEMP`, `%TEMP%`, `$TMPDIR`... mean the temp folder of this machine.
function expandTempVars(target, inv, tmp) {
  if (!tmp) return target;
  if (assignsTemp(inv && inv.text)) return target;
  const root = String(tmp).replace(/\\/g, "/").replace(/\/+$/, "");
  return target
    .replace(/\$env:TEMP/gi, root)
    .replace(/\$env:TMP/gi, root)
    .replace(/%TEMP%/gi, root)
    .replace(/%TMP%/gi, root)
    .replace(/\$TMPDIR/gi, root)
    .replace(/\$TEMP/gi, root)
    .replace(/\$TMP\b/gi, root);
}

// True when a deletion target lives below one of the allowed roots.
function insideRoots(target, inv, ctx) {
  if (target === null || target === undefined) return false;
  const raw = String(target).trim();
  if (!raw) return false;

  const shell = (inv && inv.shell) || "Bash";
  const base = ctx || {};
  const cwd = base.cwd ? String(base.cwd) : null;
  const home = base.home ? String(base.home) : null;
  const tmp = base.tmp ? String(base.tmp) : null;
  const roots = (Array.isArray(base.allowedRoots) ? base.allowedRoots : [])
    .map(resolvePath)
    .filter(Boolean);

  const expanded = expandTempVars(raw, inv, tmp);
  if (/[$%`]/.test(expanded)) return false;

  let resolved;
  if (expanded.startsWith("~")) {
    if (!home) return false;
    resolved = resolvePath(`${home.replace(/\\/g, "/").replace(/\/+$/, "")}${expanded.slice(1)}`);
  } else if (shell === "Bash" && /^\/[A-Za-z](\/|$)/.test(expanded)) {
    resolved = resolvePath(`${expanded.slice(1, 2).toUpperCase()}:${expanded.slice(2)}`);
  } else if (shell === "Bash" && /^\/tmp(\/|$)/.test(expanded)) {
    if (!tmp) return false;
    resolved = resolvePath(`${tmp.replace(/\\/g, "/").replace(/\/+$/, "")}${expanded.slice(4)}`);
  } else if (path.win32.isAbsolute(expanded)) {
    resolved = resolvePath(expanded);
  } else {
    if (!cwd) return false;
    resolved = resolvePath(`${cwd.replace(/\\/g, "/").replace(/\/+$/, "")}/${expanded}`);
  }

  if (!resolved) return false;
  return roots.some((root) => resolved !== root && resolved.startsWith(`${root}/`));
}

const CHECKOUT_MOTIVO = "descarta cambios de archivos sin commitear; para cambiar de rama se usa git switch";

function checkoutRule(rest) {
  const lower = rest.map((w) => w.toLowerCase());
  if (lower.includes("--force") || hasShortFlag(rest, "f") || hasShortFlag(rest, "B")) {
    return borrado(CHECKOUT_MOTIVO);
  }
  const dashIndex = rest.indexOf("--");
  if (dashIndex >= 0 && rest.slice(dashIndex + 1).length > 0) return borrado(CHECKOUT_MOTIVO);

  const end = dashIndex >= 0 ? dashIndex : rest.length;
  const targets = [];
  let i = 0;
  while (i < end) {
    const word = rest[i];
    if (word === "-b" || word === "-B" || word === "-m") {
      i += 2;
      continue;
    }
    if (word.startsWith("-")) {
      i += 1;
      continue;
    }
    targets.push(word);
    i += 1;
  }

  if ((lower.includes("--ours") || lower.includes("--theirs")) && targets.length > 0) {
    return borrado(CHECKOUT_MOTIVO);
  }

  // Creating a branch or an orphan branch is the only thing a positional may
  // mean without touching tracked files.
  const createsBranch = hasShortFlag(rest, "b") || lower.includes("--orphan");
  if (!createsBranch) {
    if (targets.length >= 2) return borrado(CHECKOUT_MOTIVO);
    if (targets.some((target) => /[./\\*]/.test(target))) return borrado(CHECKOUT_MOTIVO);
  }
  return null;
}

function gitRule(words) {
  const consumesNext = ["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path"];
  let i = 0;
  while (i < words.length) {
    const word = words[i];
    if (consumesNext.includes(word)) {
      i += 2;
      continue;
    }
    if (word.startsWith("-")) {
      i += 1;
      continue;
    }
    break;
  }

  const sub = (words[i] || "").toLowerCase();
  const rest = words.slice(i + 1);
  const restLower = rest.map((w) => w.toLowerCase());

  if (sub === "push") return push("un push publica trabajo fuera de la máquina");
  if (sub === "branch") {
    if (restLower.includes("--delete") || hasShortFlag(rest, "dD")) {
      return borrado("borra una rama");
    }
  }
  if (sub === "tag" && (restLower.includes("--delete") || hasShortFlag(rest, "d"))) {
    return borrado("borra un tag");
  }
  if (sub === "worktree" && ["remove", "prune"].includes(restLower[0])) {
    return borrado("borra un worktree");
  }
  if (sub === "stash" && ["drop", "clear"].includes(restLower[0])) {
    return borrado("descarta trabajo guardado en el stash");
  }
  if (sub === "clean" && (restLower.includes("--force") || hasShortFlag(rest, "f"))) {
    return borrado("borra archivos sin commitear");
  }
  if (sub === "reset" && restLower.includes("--hard")) {
    return borrado("descarta trabajo sin commitear");
  }
  if (sub === "update-ref" && hasShortFlag(rest, "d")) {
    return borrado("borra una referencia de git");
  }
  if (sub === "checkout") return checkoutRule(rest);
  if (
    sub === "switch" &&
    (restLower.includes("--force") ||
      restLower.includes("--discard-changes") ||
      hasShortFlag(rest, "f"))
  ) {
    return borrado("descarta cambios sin commitear");
  }
  if (sub === "restore") {
    const stagedOnly =
      (restLower.includes("--staged") || hasShortFlag(rest, "S")) &&
      !restLower.includes("--worktree") &&
      !hasShortFlag(rest, "W");
    if (!stagedOnly) return borrado("descarta cambios sin commitear");
  }
  return null;
}

function ghRule(words) {
  const lower = words.map((w) => w.toLowerCase());
  const sub = lower[0] || "";
  const second = lower[1] || "";

  if (sub === "pr" && second === "merge") return main("hace merge a la rama principal");
  if (sub === "release" && ["create", "delete", "upload", "edit"].includes(second)) {
    return deploy("publica o modifica un release");
  }
  if (sub === "repo" && ["delete", "archive"].includes(second)) {
    return borrado("borra o archiva un repositorio");
  }
  if (sub === "workflow" && second === "run") return deploy("dispara un workflow");
  if (sub === "run" && second === "rerun") return deploy("relanza un workflow");

  if (sub === "api") {
    let method = null;
    for (let i = 0; i < words.length; i += 1) {
      const word = str(words[i]);
      const lw = word.toLowerCase();
      if (lw === "-x" || lw === "--method") {
        method = str(words[i + 1]).toUpperCase();
      } else if (lw.startsWith("--method=")) {
        method = word.slice(9).toUpperCase();
      } else if (/^-x./i.test(word)) {
        method = word.slice(2).toUpperCase();
      }
    }
    if (method) {
      if (method !== "GET") return deploy("llama a la API con un método que escribe");
      return null;
    }
    for (const lw of lower) {
      if (
        lw === "-f" ||
        lw === "--field" ||
        lw === "--raw-field" ||
        lw === "--input" ||
        lw.startsWith("--field=") ||
        lw.startsWith("--raw-field=") ||
        lw.startsWith("--input=")
      ) {
        return deploy("llama a la API con un campo (gh manda POST)");
      }
    }
  }
  return null;
}

function str(value) {
  if (value === null || value === undefined) return "";
  return String(value);
}

function shellRmRule(inv, words, ctx) {
  const recursive = words.some(
    (word) => word === "--recursive" || (isShortGroup(word) && /[rR]/.test(word.slice(1)))
  );
  if (!recursive) return null;
  const targets = words.filter((word) => !word.startsWith("-"));
  if (targets.length === 0) return borrado("rm recursivo sin destino");
  if (targets.every((target) => insideRoots(target, inv, ctx))) return null;
  return borrado("borrado recursivo fuera de las carpetas temporales");
}

function psRemoveRule(inv, words, ctx) {
  const recursive = words.some((word) => PS_RECURSE.test(psOptionBase(word)));
  const targets = psTargets(words);

  if (recursive) {
    if (targets.length === 0) return borrado("Remove-Item recursivo sin destino");
    if (targets.every((target) => insideRoots(target, inv, ctx))) return null;
    return borrado("borrado recursivo fuera de las carpetas temporales");
  }

  if (targets.length === 0) {
    return borrado("Remove-Item sin destino: no se sabe qué le llega por la tubería");
  }
  return null;
}

// PowerShell options may carry their value after a colon: -Recurse:$true.
function psOptionBase(word) {
  const at = word.indexOf(":");
  return at > 1 ? word.slice(0, at) : word;
}

function psTargets(words) {
  const targets = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const base = psOptionBase(word).toLowerCase();
    if (base === "-path" || base === "-literalpath") {
      if (words[i + 1] !== undefined) targets.push(...str(words[i + 1]).split(","));
      i += 1;
      continue;
    }
    if (PS_VALUE_OPTIONS.has(base)) {
      i += 1;
      continue;
    }
    if (word.startsWith("-")) continue;
    targets.push(...word.split(","));
  }
  return targets.map((target) => target.trim()).filter(Boolean);
}

const DOS_SWITCHES = /^(\/[a-z?])+$/i;

function isDosSwitch(word) {
  return DOS_SWITCHES.test(word);
}

function hasSwitchS(word) {
  if (!isDosSwitch(word)) return false;
  return word.toLowerCase().split("/").includes("s");
}

function dosDeleteRule(inv, name, words, ctx) {
  if (!["rd", "rmdir", "del", "erase"].includes(name)) return null;
  if (!words.some(hasSwitchS)) return null;
  const targets = words.filter((word) => !word.startsWith("-") && !isDosSwitch(word));
  if (targets.length === 0) return borrado("borrado recursivo sin destino");
  if (targets.every((target) => insideRoots(target, inv, ctx))) return null;
  return borrado("borrado recursivo");
}

function cliDeleteRule(inv, name, words, ctx) {
  const targets = plainWords(words);
  if (targets.length === 0) return borrado(`${name} sin destino`);
  if (targets.every((target) => insideRoots(target, inv, ctx))) return null;
  return borrado(`${name} borra archivos fuera de las carpetas temporales`);
}

function shxRule(inv, words, ctx) {
  const list = words.map(str);
  const first = (list[0] || "").toLowerCase();
  if (first === "rm") return shellRmRule(inv, list.slice(1), ctx);
  return null;
}

function findRule(words) {
  for (let i = 0; i < words.length; i += 1) {
    const lw = words[i].toLowerCase();
    if (lw === "-delete") return borrado("find borra archivos");
    if (lw === "-exec" || lw === "-execdir") {
      const next = words[i + 1];
      if (next && /(^|[\\/])rm(\.exe)?$/i.test(next)) return borrado("find ejecuta rm");
    }
  }
  return null;
}

function dockerRule(name, words, assignments) {
  if (assignments.DOCKER_HOST && !/^(unix:\/\/|npipe:\/\/)/i.test(str(assignments.DOCKER_HOST))) {
    return deploy("docker contra otro host");
  }
  if (name !== "docker" && name !== "docker-compose") return null;

  let i = 0;
  while (i < words.length) {
    const word = words[i];
    const lw = word.toLowerCase();
    if (lw === "-h" || lw === "--host" || lw === "-c" || lw === "--context") {
      return deploy("docker contra otro host");
    }
    if (/^--(host|context)=/.test(lw) || /^-h./.test(lw)) {
      return deploy("docker contra otro host");
    }
    // --config, -l and --log-level take the next word; -f/-p/--profile/--env-file
    // only appear before the subcommand of docker-compose.
    if (lw === "--config" || lw === "-l" || lw === "--log-level") {
      i += 2;
      continue;
    }
    if (name === "docker-compose" && (lw === "-f" || lw === "-p" || lw === "--profile" || lw === "--env-file")) {
      i += 2;
      continue;
    }
    if (word.startsWith("-")) {
      i += 1;
      continue;
    }
    break;
  }

  const sub = (words[i] || "").toLowerCase();
  const next = (words[i + 1] || "").toLowerCase();

  if (sub === "push") return deploy("publica una imagen");
  if (sub === "stack" && next === "deploy") return deploy("docker stack deploy publica un servicio");
  if (sub === "image" && next === "push") return deploy("publica una imagen");
  if ((sub === "buildx" || sub === "build") && words.some((w) => w.toLowerCase().startsWith("--push"))) {
    return deploy("construye y publica una imagen");
  }
  if (sub === "context" && next === "use") return deploy("cambia el contexto de docker");
  if (["system", "volume", "image", "container", "network", "builder"].includes(sub) && next === "prune") {
    return borrado("docker prune borra imágenes, volúmenes o contenedores");
  }
  if (sub === "volume" && next === "rm") return borrado("borra un volumen de docker");

  if (sub === "compose" || name === "docker-compose") {
    const composeConsumes = new Set([
      "-f",
      "-p",
      "--file",
      "--project-directory",
      "--profile",
      "--env-file",
    ]);
    let j = name === "docker-compose" ? i : i + 1;
    while (j < words.length) {
      const word = words[j];
      const lw = word.toLowerCase();
      if (composeConsumes.has(lw)) {
        j += 2;
        continue;
      }
      if (word.startsWith("-")) {
        j += 1;
        continue;
      }
      break;
    }
    const composeSub = (words[j] || "").toLowerCase();
    if (composeSub === "push") return deploy("publica las imágenes del compose");
    if (composeSub === "down") {
      const rest = words.slice(j + 1).map((w) => w.toLowerCase());
      if (rest.some((w) => w === "-v" || w === "--volumes" || w === "--rmi" || w.startsWith("--rmi="))) {
        return borrado("docker compose down borra volúmenes o imágenes");
      }
    }
  }
  return null;
}

// Short curl options that take a value: the rest of the group is that value.
const CURL_SHORT_VALUE = new Set("oHuAeKwmxbcrEUQPDtyYzCdFTX".split(""));
const CURL_MUTATING = new Set(["d", "F", "T"]);

function curlRule(words) {
  let method = null;
  let hasData = false;

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (word.startsWith("--")) {
      const at = word.indexOf("=");
      const base = (at > 0 ? word.slice(0, at) : word).toLowerCase();
      if (base === "--request") {
        const value = at > 0 ? word.slice(at + 1) : str(words[i + 1]);
        if (at < 0) i += 1;
        method = value.toUpperCase();
        continue;
      }
      if (
        base === "--data" ||
        base.startsWith("--data-") ||
        base === "--json" ||
        base === "--form" ||
        base.startsWith("--form-") ||
        base === "--upload-file"
      ) {
        hasData = true;
      }
      continue;
    }
    if (word.length > 1 && word.startsWith("-")) {
      const chars = word.slice(1);
      for (let k = 0; k < chars.length; k += 1) {
        const ch = chars[k];
        if (!/[A-Za-z]/.test(ch)) break;
        if (CURL_MUTATING.has(ch)) hasData = true;
        if (ch === "X") {
          const rest = chars.slice(k + 1);
          method = str(rest || words[i + 1]).toUpperCase();
          if (!rest) i += 1;
          break;
        }
        if (CURL_SHORT_VALUE.has(ch)) {
          if (!chars.slice(k + 1)) i += 1;
          break;
        }
      }
    }
  }

  const badMethod = Boolean(method) && method !== "GET" && method !== "HEAD";
  if (!badMethod && !hasData) return null;

  const url = words.find((word) => /^https?:\/\//i.test(word));
  if (url && isLocalUrl(url)) return null;
  return deploy("curl escribe en un servidor remoto");
}

function wgetRule(words) {
  let hasData = false;
  let method = null;
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (word.startsWith("--")) {
      const at = word.indexOf("=");
      const base = (at > 0 ? word.slice(0, at) : word).toLowerCase();
      if (base === "--method") {
        const value = at > 0 ? word.slice(at + 1) : str(words[i + 1]);
        if (at < 0) i += 1;
        method = value.toUpperCase();
        continue;
      }
      if (base === "--post-data" || base === "--post-file" || base === "--body-data") {
        hasData = true;
      }
    }
  }
  const badMethod = Boolean(method) && method !== "GET" && method !== "HEAD";
  if (!badMethod && !hasData) return null;
  const url = words.find((word) => /^https?:\/\//i.test(word));
  if (url && isLocalUrl(url)) return null;
  return deploy("wget escribe en un servidor remoto");
}

function psHttpRule(words) {
  let hasBody = false;
  let method = null;
  let url = null;

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const option = psOption(word);
    if (!option) continue;
    if (option.base === "-method") {
      if (option.value !== undefined) {
        method = option.value.toUpperCase();
      } else {
        method = str(words[i + 1]).toUpperCase();
        i += 1;
      }
      continue;
    }
    if (option.base === "-body") {
      hasBody = true;
      if (option.value === undefined) i += 1;
      continue;
    }
    if (option.base === "-uri") {
      url = option.value !== undefined ? option.value : str(words[i + 1]);
      if (option.value === undefined) i += 1;
    }
  }

  if (!url) url = words.find((word) => /^https?:\/\//i.test(word)) || null;
  const badMethod = Boolean(method) && method !== "GET" && method !== "HEAD";
  if (!badMethod && !hasBody) return null;
  if (url && isLocalUrl(url)) return null;
  return deploy("escribe en un servidor remoto");
}

// Splits a PowerShell option into its name and its glued value (-Method:Post).
function psOption(word) {
  const match = /^(-[A-Za-z]+)(?::(.*))?$/.exec(str(word));
  if (!match) return null;
  return { base: match[1].toLowerCase(), value: match[2] };
}

function ragnarRule(words) {
  for (let i = 0; i < words.length; i += 1) {
    if (!/ragnar\.mjs$/i.test(words[i].replace(/\\/g, "/"))) continue;
    const next = str(words[i + 1]).toLowerCase();
    if (RAGNAR_DESTRUCTIVE.includes(next)) {
      return borrado("ragnar borra worktrees o ramas");
    }
  }
  return null;
}

function dbHostOf(words) {
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (word === "-h" || word === "--host" || word === "-S") {
      if (words[i + 1]) return words[i + 1];
    }
    if (/^-h./.test(word)) return word.slice(2);
    if (word.startsWith("--host=")) return word.slice(7);
    if (/^-S./.test(word)) return word.slice(2);
  }
  const urlPattern = /^(postgres|postgresql|mysql|mongodb\+srv|mongodb|redis):\/\//i;
  for (const word of words) {
    const match = urlPattern.exec(word);
    if (!match) continue;
    const rest = word.slice(match[0].length);
    const afterUser = rest.includes("@") ? rest.slice(rest.lastIndexOf("@") + 1) : rest;
    const hostPort = afterUser.split("/")[0] || "";
    const host = hostPort.split(":")[0];
    if (host) return host;
  }
  return null;
}

function dbRule(words) {
  const host = dbHostOf(words);
  if (host && !isLocalHost(host)) return deploy("base de datos de otro servidor");
  if (DB_WRITE.test(words.join(" "))) return borrado("borra datos de la base");
  return null;
}

function ruleFor(inv, ctx) {
  if (!inv || typeof inv !== "object") return null;
  if (inv.unreadable) {
    return deploy(str(inv.motivo) || "no pude leer el comando");
  }

  const name = normalizeName(inv.name);
  const words = Array.isArray(inv.words) ? inv.words.map(str) : [];
  const assignments = inv.assignments || {};
  const shell = inv.shell || "Bash";
  const config = ctx || {};

  if (assignments.DOCKER_HOST && remoteDockerValue("DOCKER_HOST", assignments.DOCKER_HOST)) {
    return deploy("docker contra otro host");
  }
  if (assignments.DOCKER_CONTEXT && remoteDockerValue("DOCKER_CONTEXT", assignments.DOCKER_CONTEXT)) {
    return deploy("docker contra otro host");
  }
  if (!name) return null;

  let hit = dockerEnvRule(name, words);

  if (!hit && name === "git") hit = gitRule(words);
  if (!hit && name === "gh") hit = ghRule(words);
  if (!hit && name === "rm" && (shell === "Bash" || shell === "cmd")) {
    hit = shellRmRule(inv, words, config);
  }
  if (!hit && shell === "PowerShell" && PS_REMOVE.has(name)) {
    hit = psRemoveRule(inv, words, config);
  }
  if (!hit && ["rd", "rmdir", "del", "erase"].includes(name)) {
    hit = dosDeleteRule(inv, name, words, config);
  }
  if (!hit && (name === "rimraf" || name === "del-cli")) {
    hit = cliDeleteRule(inv, name, words, config);
  }
  if (!hit && name === "shx") hit = shxRule(inv, words, config);
  if (!hit && name === "find") hit = findRule(words);
  if (!hit && (name === "docker" || name === "docker-compose")) {
    hit = dockerRule(name, words, assignments);
  }
  if (!hit && ALWAYS_DEPLOY.has(name)) {
    hit = deploy(`${name} trabaja contra otro servidor`);
  }
  if (!hit && PUBLISH_SUBCOMMAND.has(name)) {
    const publishes = plainWords(words).some((word) => word.toLowerCase() === "publish");
    if (publishes) hit = deploy(`${name} publish publica un paquete`);
  }
  if (!hit && name === "supabase") hit = supabaseRule(words);
  if (!hit && name === "rclone") {
    const first = (plainWords(words)[0] || "").toLowerCase();
    if (RCLONE_REMOTE.has(first)) hit = deploy(`rclone ${first} mueve datos a un remoto`);
  }
  if (!hit && Object.prototype.hasOwnProperty.call(DEPLOY_SUBCOMMANDS, name)) {
    const wanted = DEPLOY_SUBCOMMANDS[name];
    const found = plainWords(words)
      .map((word) => word.toLowerCase())
      .find((word) => wanted.includes(word));
    if (found) hit = deploy(`${name} ${found} publica o despliega`);
  }
  if (!hit && SCRIPT_RUNNERS.has(name)) hit = runnerRule(name, words);
  if (!hit && ["make", "just", "task"].includes(name)) {
    const target = words.find((word) => !word.startsWith("-")) || "";
    if (deployWord(target)) hit = deploy(`el objetivo ${target} despliega o publica`);
  }
  if (!hit && !NO_GENERIC_DEPLOY.has(name)) hit = genericDeployRule(words);
  if (!hit && SCRIPT_HOSTS.has(name)) {
    // `node --test <archivos>` runs tests, whatever the file is called.
    const runsTests = name === "node" && words.includes("--test");
    if (!runsTests) {
      const script = words.find((word) => !word.startsWith("-")) || "";
      if (script && deployWord(script)) {
        hit = deploy(`el script ${script} despliega o publica`);
      }
    }
  }
  if (!hit && name === "curl") hit = curlRule(words);
  if (!hit && name === "wget") hit = wgetRule(words);
  if (!hit && PS_HTTP.has(name)) hit = psHttpRule(words);
  if (!hit && name === "node") hit = ragnarRule(words);
  if (!hit && DB_CLIENTS.has(name)) hit = dbRule(words);
  if (!hit && deployWord(name)) hit = deploy(`el comando ${name} despliega o publica`);

  return hit;
}

module.exports = { ruleFor, isLocalUrl, isLocalHost, insideRoots, assignsTemp };
