#!/usr/bin/env node
// Tests for main-lock.js: the repo hook `reference-transaction` that stops Ragnar
// and the subagents from moving main. Two rules, both about who may move a ref:
// RAGNAR_AGENT always blocks, CLAUDECODE blocks unless MAIN_OK=1. Every rule has a
// case that must pass, so none of them can be satisfied by blocking everything.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { test, after } = require("node:test");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");

const SCRIPT = path.join(__dirname, "main-lock.js");
const MARK = "# main-lock: managed by ~/.claude/scripts/main-lock.js";
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "main-lock-"));
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} });

// The suite runs inside Claude Code and inherits CLAUDECODE; every git call starts
// from a clean env and then gets only what its case asks for.
function gitEnv(extra = {}) {
  const e = { ...process.env };
  delete e.CLAUDECODE;
  delete e.MAIN_OK;
  delete e.RAGNAR_AGENT;
  // A git run from a hook or a script inherits these and would act on that repo instead of the test's.
  delete e.GIT_DIR;
  delete e.GIT_WORK_TREE;
  delete e.GIT_INDEX_FILE;
  return { ...e, ...extra };
}

function git(cwd, args, extra = {}) {
  const r = spawnSync("git", args, {
    cwd, env: gitEnv(extra.env), encoding: "utf8", windowsHide: true,
  });
  if (r.error) throw r.error;
  return { status: r.status, stdout: (r.stdout || "").trim(), stderr: (r.stderr || "").trim() };
}

function gitOk(cwd, args, extra) {
  const r = git(cwd, args, extra);
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}

let repoCount = 0;
// A repo on main with two commits, so moving main back to the first one is a real
// transaction; a move to the same sha would never reach the hook.
function makeRepo(tag) {
  const repo = path.join(TMP, `${tag}-${++repoCount}`);
  fs.mkdirSync(repo, { recursive: true });
  gitOk(repo, ["init", "-b", "main"]);
  gitOk(repo, ["config", "user.name", "main-lock-test"]);
  gitOk(repo, ["config", "user.email", "main-lock@test.local"]);
  gitOk(repo, ["config", "commit.gpgsign", "false"]);
  fs.writeFileSync(path.join(repo, "a.txt"), "1\n");
  gitOk(repo, ["add", "a.txt"]);
  gitOk(repo, ["commit", "-m", "first"]);
  const first = gitOk(repo, ["rev-parse", "HEAD"]);
  fs.writeFileSync(path.join(repo, "a.txt"), "2\n");
  gitOk(repo, ["add", "a.txt"]);
  gitOk(repo, ["commit", "-m", "second"]);
  return { repo, first, second: gitOk(repo, ["rev-parse", "HEAD"]) };
}

function run(args, extraEnv = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    env: { ...process.env, ...extraEnv }, encoding: "utf8", windowsHide: true,
  });
  if (r.error) throw r.error;
  let json;
  try { json = JSON.parse(r.stdout); } catch { json = undefined; }
  return { status: r.status, json, stdout: r.stdout || "", stderr: r.stderr || "" };
}

const install = (repo) => run(["instalar", "--repo", repo]);
const hookFile = (repo) => path.join(repo, ".git", "hooks", "reference-transaction");
const headOf = (repo, ref = "HEAD") => gitOk(repo, ["rev-parse", ref]);

// --- the installer -------------------------------------------------------------

test("instalar escribe el hook con LF, sin BOM, con la marca y sale 0", () => {
  const { repo } = makeRepo("instalar");
  const r = install(repo);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json.instalado, true);
  assert.equal(r.json.ruta, hookFile(repo));
  const text = fs.readFileSync(hookFile(repo), "utf8");
  assert.ok(text.startsWith("#!/bin/sh\n"), "el hook tiene que empezar con el shebang");
  assert.ok(text.includes(MARK), "falta la marca que identifica el hook como nuestro");
  assert.ok(!text.includes("\r"), "el hook va con LF: Git for Windows no corre un script con CRLF");
  assert.notEqual(text.codePointAt(0), 0xfeff, "sin BOM");
  // Git for Windows ignores the exec bit; on Linux a hook without it never runs.
  if (process.platform !== "win32") assert.ok(fs.statSync(hookFile(repo)).mode & 0o111, "el hook tiene que ser ejecutable");
});

test("instalar dos veces deja el mismo archivo y sale 0 las dos veces", () => {
  const { repo } = makeRepo("idempotente");
  assert.equal(install(repo).status, 0);
  const first = fs.readFileSync(hookFile(repo), "utf8");
  const again = install(repo);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(again.json.instalado, true);
  assert.equal(fs.readFileSync(hookFile(repo), "utf8"), first);
});

test("con core.hooksPath no instala, sale 3 y no escribe nada", () => {
  const { repo } = makeRepo("hookspath");
  gitOk(repo, ["config", "core.hooksPath", ".husky"]);
  const r = install(repo);
  assert.equal(r.status, 3);
  assert.equal(r.json.instalado, false);
  assert.equal(r.json.motivo, "core.hooksPath=.husky: no instalo; pregúntale al usuario");
  assert.equal(fs.existsSync(hookFile(repo)), false);
});

test("un reference-transaction ajeno no se toca y sale 3", () => {
  const { repo } = makeRepo("ajeno");
  const relese = "#!/bin/sh\necho otro\n";
  fs.writeFileSync(hookFile(repo), relese);
  const r = install(repo);
  assert.equal(r.status, 3);
  assert.equal(r.json.instalado, false);
  assert.equal(r.json.motivo, `ya hay un reference-transaction ajeno en ${hookFile(repo)}`);
  assert.equal(fs.readFileSync(hookFile(repo), "utf8"), relese);
});

test("desinstalar borra solo el hook que tiene la marca", () => {
  const ajenoRepo = makeRepo("desinstalar-ajeno").repo;
  const ajenoTexto = "#!/bin/sh\necho otro\n";
  fs.mkdirSync(path.dirname(hookFile(ajenoRepo)), { recursive: true });
  fs.writeFileSync(hookFile(ajenoRepo), ajenoTexto);

  const ajeno = run(["desinstalar", "--repo", ajenoRepo]);
  assert.equal(ajeno.status, 0);
  assert.equal(ajeno.json.desinstalado, false);
  assert.equal(fs.readFileSync(hookFile(ajenoRepo), "utf8"), ajenoTexto);

  const nuestroRepo = makeRepo("desinstalar-nuestro").repo;
  assert.equal(install(nuestroRepo).status, 0);
  const nuestro = run(["desinstalar", "--repo", nuestroRepo]);
  assert.equal(nuestro.status, 0);
  assert.equal(nuestro.json.desinstalado, true);
  assert.equal(fs.existsSync(hookFile(nuestroRepo)), false);
});

test("estado informa si está instalado y el core.hooksPath", () => {
  const { repo } = makeRepo("estado");
  const antes = run(["estado", "--repo", repo]);
  assert.equal(antes.status, 0);
  assert.deepEqual(antes.json, { instalado: false, ruta: hookFile(repo), hooksPath: null });

  assert.equal(install(repo).status, 0);
  assert.equal(run(["estado", "--repo", repo]).json.instalado, true);

  gitOk(repo, ["config", "core.hooksPath", ".husky"]);
  assert.equal(run(["estado", "--repo", repo]).json.hooksPath, ".husky");
});

test("un --repo que no existe o no es un repo git sale 2", () => {
  const missing = path.join(TMP, "no-existe");
  for (const args of [["instalar"], ["desinstalar"], ["estado"]]) {
    const r = run([...args, "--repo", missing]);
    assert.equal(r.status, 2, `${args[0]} con una ruta inexistente tiene que salir 2`);
  }
  const plainDir = path.join(TMP, "carpeta-suelta");
  fs.mkdirSync(plainDir, { recursive: true });
  assert.equal(run(["instalar", "--repo", plainDir]).status, 2);
});

// --- the hook's verdicts -------------------------------------------------------

// Each case moves main back to the first commit, which is a transaction the hook sees.
function moveMain(tag, env, ref = "refs/heads/main") {
  const { repo, first, second } = makeRepo(tag);
  // main is already at the second commit; every other ref has to be created before it can move.
  if (git(repo, ["rev-parse", "--verify", "--quiet", ref]).status !== 0) {
    gitOk(repo, ["branch", ref.split("/").pop(), second]);
  }
  assert.equal(install(repo).status, 0, "el hook tiene que estar instalado para probar el candado");
  const r = git(repo, ["update-ref", ref, first], { env });
  return { repo, first, second, r, stayed: headOf(repo, ref) === second };
}

test("Ragnar no mueve main, ni con MAIN_OK", () => {
  const sinOk = moveMain("ragnar", { RAGNAR_AGENT: "1" });
  assert.notEqual(sinOk.r.status, 0, "RAGNAR_AGENT=1 tiene que abortar la transacción");
  assert.equal(sinOk.stayed, true, "la ref no se mueve");
  assert.match(sinOk.r.stderr, /main-lock/);

  const conOk = moveMain("ragnar-ok", { RAGNAR_AGENT: "1", MAIN_OK: "1" });
  assert.notEqual(conOk.r.status, 0, "MAIN_OK no le abre la puerta a Ragnar");
  assert.equal(conOk.stayed, true);
});

test("Claude Code sin MAIN_OK no mueve main; con MAIN_OK=1 sí", () => {
  const bloqueado = moveMain("claudecode", { CLAUDECODE: "1" });
  assert.notEqual(bloqueado.r.status, 0);
  assert.equal(bloqueado.stayed, true);
  assert.match(bloqueado.r.stderr, /MAIN_OK=1/);

  const permitido = moveMain("opus", { CLAUDECODE: "1", MAIN_OK: "1" });
  assert.equal(permitido.r.status, 0, permitido.r.stderr);
  assert.equal(permitido.stayed, false, "con MAIN_OK=1 main sí se mueve");
});

test("la sesión del usuario, sin CLAUDECODE, sí mueve main", () => {
  const r = moveMain("usuario", {});
  assert.equal(r.r.status, 0, r.r.stderr);
  assert.equal(r.stayed, false);
});

test("master queda igual de protegida que main", () => {
  const r = moveMain("master", { CLAUDECODE: "1" }, "refs/heads/master");
  assert.notEqual(r.r.status, 0);
  assert.equal(r.stayed, true);
});

test("las demás refs no se ven afectadas", () => {
  const r = moveMain("otra", { CLAUDECODE: "1" }, "refs/heads/otra");
  assert.equal(r.r.status, 0, r.r.stderr);
  assert.equal(r.stayed, false);
});

test("un commit sobre main con CLAUDECODE falla y HEAD no avanza", () => {
  const { repo, second } = makeRepo("commit-main");
  assert.equal(install(repo).status, 0);
  fs.writeFileSync(path.join(repo, "b.txt"), "b\n");
  gitOk(repo, ["add", "b.txt"]);
  const r = git(repo, ["commit", "-m", "tercero"], { env: { CLAUDECODE: "1" } });
  assert.notEqual(r.status, 0, "el commit sobre main tiene que abortar");
  assert.equal(headOf(repo), second);
});

test("un commit en un worktree detached del mismo repo sigue pasando", () => {
  const { repo } = makeRepo("detached");
  assert.equal(install(repo).status, 0);
  const detached = path.join(TMP, `worktree-detached-${repoCount}`);
  gitOk(repo, ["worktree", "add", "--detach", detached, "HEAD"]);
  fs.writeFileSync(path.join(detached, "c.txt"), "c\n");
  gitOk(detached, ["add", "c.txt"]);
  const r = git(detached, ["commit", "-m", "suelto"], { env: { CLAUDECODE: "1" } });
  assert.equal(r.status, 0, `un worktree detached no toca main: ${r.stderr}`);
});

// --- judgment-day round 1 ---------------------------------------------------------

const sameFile = (a, b) => fs.realpathSync.native(a).toLowerCase() === fs.realpathSync.native(b).toLowerCase();

test("instalar --repo <worktree> escribe el hook en el git-dir común y protege main desde el worktree", () => {
  const { repo, first, second } = makeRepo("desde-worktree");
  const detached = path.join(TMP, `worktree-instalar-${repoCount}`);
  gitOk(repo, ["worktree", "add", "--detach", detached, "HEAD"]);
  const r = install(detached);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(sameFile(r.json.ruta, hookFile(repo)), `ruta ${r.json.ruta} no es el hook del git-dir común`);
  assert.ok(fs.existsSync(hookFile(repo)));
  const moved = git(detached, ["update-ref", "refs/heads/main", first], { env: { CLAUDECODE: "1" } });
  assert.notEqual(moved.status, 0, "el candado instalado desde un worktree tiene que proteger main");
  assert.equal(headOf(repo, "refs/heads/main"), second);
});

test("un hook ajeno que repite la marca fuera de la línea 2 no es nuestro", () => {
  const { repo } = makeRepo("marca-ajena");
  const foreign = `#!/bin/sh\necho uno\necho dos\necho tres\n${MARK}\necho seis\n`;
  fs.writeFileSync(hookFile(repo), foreign);
  assert.equal(run(["estado", "--repo", repo]).json.instalado, false, "la marca en la línea 5 no hace nuestro al hook");
  const again = install(repo);
  assert.equal(again.status, 3);
  assert.equal(again.json.instalado, false);
  assert.equal(fs.readFileSync(hookFile(repo), "utf8"), foreign);
  const removed = run(["desinstalar", "--repo", repo]);
  assert.equal(removed.json.desinstalado, false);
  assert.equal(fs.readFileSync(hookFile(repo), "utf8"), foreign, "desinstalar no borra un hook ajeno");
});

// --- J4: the lock does not tell main from MAIN, and pack-refs fails closed -----------

// The hook byte for byte as docs/plan-worktrees-un-solo-tipo.md ("Texto exacto del hook") prints it.
const EXPECTED_HOOK = [
  "#!/bin/sh",
  "# main-lock: managed by ~/.claude/scripts/main-lock.js",
  "# Only Opus moves main, with MAIN_OK=1 after the user's OK. Ragnar never does.",
  '[ "$1" = prepared ] || { while read -r _; do :; done; exit 0; }',
  "block=0",
  'if [ "$RAGNAR_AGENT" = 1 ]; then block=1',
  'elif [ -n "$CLAUDECODE" ] && [ "$MAIN_OK" != 1 ]; then block=1',
  "fi",
  "status=0",
  "while read -r old new ref; do",
  "  # Any case, prefix included: on Windows REFS/HEADS/MAIN is the same loose file as refs/heads/main.",
  '  case "$ref" in',
  "    [Rr][Ee][Ff][Ss]/[Hh][Ee][Aa][Dd][Ss]/[Mm][Aa][Ii][Nn]|[Rr][Ee][Ff][Ss]/[Hh][Ee][Aa][Dd][Ss]/[Mm][Aa][Ss][Tt][Ee][Rr])",
  '      if [ "$block" = 1 ]; then',
  '        echo "main-lock: $ref solo lo mueve Opus con el OK del usuario (MAIN_OK=1). Ragnar y los subagentes no." >&2',
  "        status=1",
  "      fi ;;",
  "  esac",
  "done",
  "exit $status",
  "",
].join("\n");

test("el hook instalado es, byte a byte, el texto del plan", () => {
  const { repo } = makeRepo("dorado");
  assert.equal(install(repo).status, 0);
  assert.equal(fs.readFileSync(hookFile(repo), "utf8"), EXPECTED_HOOK);
});

// A repo per case: a case that moves main leaves it broken for the next one. `trunk` is the protected
// branch the case tries to move.
function updateRefWithLock(tag, ref, trunk = "main") {
  const { repo, first, second } = makeRepo(tag);
  if (trunk === "master") gitOk(repo, ["branch", "master", second]);
  assert.equal(install(repo).status, 0);
  const r = git(repo, ["update-ref", ref, first], { env: { CLAUDECODE: "1" } });
  return { r, stayed: headOf(repo, `refs/heads/${trunk}`) === second };
}

test("main y master protegidas en cualquier grafía del prefijo y del nombre", () => {
  const cases = [
    ["refs/heads/Main", "main"], ["REFS/HEADS/MAIN", "main"], ["Refs/heads/main", "main"],
    ["refs/HEADS/main", "main"], ["refs/Heads/main", "main"],
    ["refs/heads/MASTER", "master"], ["Refs/Heads/MASTER", "master"],
  ];
  cases.forEach(([ref, trunk], index) => {
    const { r, stayed } = updateRefWithLock(`mayusculas-${index}`, ref, trunk);
    assert.notEqual(r.status, 0, `${ref} tiene que abortar la transacción`);
    assert.equal(stayed, true, `${ref} no puede mover ${trunk}`);
  });
});

test("mainline, feature/main, las ramas remotas y otras refs en otra grafía siguen pasando", () => {
  ["refs/heads/mainline", "refs/heads/feature/main", "refs/remotes/origin/main", "Refs/heads/otra"].forEach((ref, index) => {
    const { repo, first, second } = makeRepo(`control-${index}`);
    assert.equal(install(repo).status, 0);
    const r = git(repo, ["update-ref", ref, first], { env: { CLAUDECODE: "1" } });
    assert.equal(r.status, 0, `${ref} no es main: ${r.stderr}`);
    assert.equal(headOf(repo, "refs/heads/main"), second);
  });
});

test("git pack-refs con CLAUDECODE falla cerrado y main queda intacto; con MAIN_OK=1 pasa", () => {
  const closed = makeRepo("pack-refs");
  assert.equal(install(closed.repo).status, 0);
  const blocked = git(closed.repo, ["pack-refs", "--all"], { env: { CLAUDECODE: "1" } });
  assert.notEqual(blocked.status, 0, "pack-refs manda refs/heads/main en la transacción: cierra el candado a propósito");
  assert.match(blocked.stderr, /main-lock/);
  assert.equal(headOf(closed.repo, "refs/heads/main"), closed.second);

  const open = makeRepo("pack-refs-ok");
  assert.equal(install(open.repo).status, 0);
  const allowed = git(open.repo, ["pack-refs", "--all"], { env: { CLAUDECODE: "1", MAIN_OK: "1" } });
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.equal(headOf(open.repo, "refs/heads/main"), open.second);
});
