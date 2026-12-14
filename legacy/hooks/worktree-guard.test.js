#!/usr/bin/env node
// Tests for worktree-guard.js: Ragnar is the only door to a worktree, and a
// subagent never moves main. Every rule below has a case that must be denied and
// a case that must pass, so no rule can be satisfied by denying everything.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { test, after } = require("node:test");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");

const GUARD = path.join(__dirname, "worktree-guard.js");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "worktree-guard-"));
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} });

// The two messages, copied byte for byte from the plan: the orchestrator and the
// subagent read them, so a rewording is a behaviour change, not cosmetics.
const RAGNAR_CLI = path.join(os.homedir(), "AppData", "Local", "hermes", "ragnar", "bin", "ragnar.mjs").replace(/\\/g, "/");
const WORKTREE_REASON =
  "Un solo worktree por trabajo: todas las fases corren en él y uno libre se reusa. " +
  `Los worktrees se crean solo con Ragnar: node ${RAGNAR_CLI} ` +
  "worktree-create --repo <repo> --name <slug> (o --ruta <padre>/.worktrees/<grupo>/<repo>). " +
  "Antes revisa si hay uno libre con worktree-list --repo <repo>.";
const MAIN_REASON =
  "Un subagente no mueve main: eso lo hace Opus, con el OK del usuario. " +
  "Deja tu trabajo commiteable en el worktree y repórtalo.";

// The suite runs inside Claude Code, so the parent env carries its own variables.
// Each run gets a clean copy with only the guard's own switches under control.
function env(extra = {}) {
  const e = { ...process.env };
  delete e.WORKTREE_GUARD;
  delete e.MAIN_OK;
  return { ...e, ...extra };
}

function hook(payload, extraEnv) {
  const r = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify(payload), env: env(extraEnv), encoding: "utf8",
  });
  assert.equal(r.status, 0, "el hook siempre sale 0: " + r.stderr);
  const out = (r.stdout || "").trim();
  return out ? JSON.parse(out).hookSpecificOutput : null;
}

function decide(payload, extraEnv) {
  const h = hook(payload, extraEnv);
  return h ? h.permissionDecision : "allow";
}

function denyReason(payload) {
  const h = hook(payload);
  assert.equal(h && h.permissionDecision, "deny", "esperaba deny, obtuve " + JSON.stringify(h));
  assert.ok(h.permissionDecisionReason, "una negación sin razón no le dice nada a quien la recibe");
  return h.permissionDecisionReason;
}

// A hook that cannot parse what it was given must always let the call through.
function rawStdout(input) {
  const r = spawnSync(process.execPath, [GUARD], { input, env: env(), encoding: "utf8" });
  assert.equal(r.status, 0, "el hook siempre sale 0: " + r.stderr);
  return (r.stdout || "").trim();
}

const bash = (command, extra = {}) => ({
  tool_name: "Bash", tool_input: { command }, cwd: TMP, session_id: "sesion-test", ...extra,
});
// `agent_id` is what Claude Code adds only for a subagent.
const agent = (command, extra = {}) => bash(command, { agent_id: "agente-1", agent_type: "general-purpose", ...extra });
const ps = (command, extra = {}) => ({
  tool_name: "PowerShell", tool_input: { command }, cwd: TMP, session_id: "sesion-test", ...extra,
});

// The parser rules do not depend on who asks: the same command gets the same answer with and without
// `agent_id`. Returns that answer.
const both = (make, command) => {
  const answer = decide(make(command));
  assert.equal(decide(make(command, { agent_id: "agente-1", agent_type: "general-purpose" })), answer, command);
  return answer;
};

function gitIn(dir, args) {
  const e = { ...process.env };
  delete e.CLAUDECODE;
  delete e.MAIN_OK;
  delete e.RAGNAR_AGENT;
  e.GIT_AUTHOR_NAME = "test";
  e.GIT_AUTHOR_EMAIL = "test@example.com";
  e.GIT_COMMITTER_NAME = "test";
  e.GIT_COMMITTER_EMAIL = "test@example.com";
  const r = spawnSync("git", args, { cwd: dir, encoding: "utf8", env: e });
  assert.equal(r.status, 0, `git ${args.join(" ")} falló: ${r.stderr}`);
  return r.stdout;
}

let repoSeq = 0;
// A real repository under the temp dir: the only way to exercise "the current
// branch is main". A second repo with HEAD detached covers the allows.
function makeRepo({ detach = false } = {}) {
  const dir = path.join(TMP, "repo-" + ++repoSeq);
  fs.mkdirSync(dir, { recursive: true });
  gitIn(dir, ["init", "-q", "-b", "main"]);
  fs.writeFileSync(path.join(dir, "a.txt"), "a\n");
  gitIn(dir, ["add", "a.txt"]);
  gitIn(dir, ["commit", "-q", "-m", "inicio"]);
  if (detach) gitIn(dir, ["checkout", "-q", "--detach", "HEAD"]);
  return dir;
}

console.log("\n=== A worktree is born only through Ragnar ===");
test("git worktree add is denied", () => {
  assert.equal(decide(bash("git worktree add x")), "deny");
});
test("git -C with a quoted dir is denied", () => {
  assert.equal(decide(bash('git -C "C:/a b" worktree add --detach x main')), "deny");
});
test("git -c config and long options before the subcommand are denied", () => {
  assert.equal(decide(bash("git -c core.x=1 worktree add x")), "deny");
  assert.equal(decide(bash("git --no-pager --literal-pathspecs worktree add x")), "deny");
  assert.equal(decide(bash("git -C /tmp/r -c a.b=1 worktree add x")), "deny");
});
test("git.exe counts as git", () => {
  assert.equal(decide(bash("git.exe worktree add x")), "deny");
});
test("a chained command is denied at the command position", () => {
  assert.equal(decide(bash("cd r && git worktree add x")), "deny");
  assert.equal(decide(bash("cd r; git worktree add x")), "deny");
  assert.equal(decide(bash("true || git worktree add x")), "deny");
  assert.equal(decide(bash("echo hola | git worktree add x")), "deny");
  assert.equal(decide(bash("(git worktree add x)")), "deny");
  assert.equal(decide(bash("echo $(git worktree add x)")), "deny");
  assert.equal(decide(bash("echo uno\n  git worktree add x")), "deny");
});
test("leading assignments do not hide the command", () => {
  assert.equal(decide(bash("FOO=1 git worktree add x")), "deny");
  assert.equal(decide(bash("FOO=1 BAR=2 git worktree add x")), "deny");
});
test("PowerShell goes through the same rule", () => {
  assert.equal(decide({ tool_name: "PowerShell", tool_input: { command: "git worktree add x" }, cwd: TMP }), "deny");
});
test("a substitution is a command the shell runs, wherever it sits", () => {
  for (const command of [
    'echo "$(cd r && git worktree add x)"',
    'echo "$(true; git worktree add x)"',
    "X=$(pwd) git worktree add x",
    `echo "$(echo ')'; git worktree add x)"`,
    'echo "$( (cd r; git worktree add x) ) y"',
  ]) {
    assert.equal(both(bash, command), "deny", command);
  }
});
test("an escaped newline continues the same command", () => {
  assert.equal(both(bash, "git -C r \\\n  worktree add y"), "deny");
  assert.equal(both(bash, "git worktree \\\nadd x"), "deny");
});
test("a quoted heredoc body is text, not code", () => {
  assert.equal(both(bash, "cat > f.md <<'FIN'\ngit worktree add x\nFIN"), "allow");
  assert.equal(both(bash, "cat <<-'FIN'\n\tgit worktree add x\n\tFIN"), "allow");
  assert.equal(both(bash, 'cat <<"FIN"\ngit worktree add x\nFIN'), "allow");
  assert.equal(both(bash, "cat <<\\FIN\ngit worktree add x\nFIN"), "allow");
});
test("a separator inside single quotes is text", () => {
  assert.equal(both(bash, "echo 'a; git worktree add x'"), "allow");
});
test("an unquoted heredoc still splits its body by line", () => {
  assert.equal(both(bash, "cat <<FIN\nhola\nFIN\ngit worktree add y"), "deny");
});
test("a plain subshell inside a substitution opens and closes its own frame", () => {
  assert.equal(both(bash, 'echo "$( (true); git worktree add x)"'), "deny");
});
test("a here-string is not a heredoc: the next line is still code", () => {
  assert.equal(both(bash, "cat <<<'x'\ngit worktree add y"), "deny");
});
test("nested arithmetic is not a worktree command", () => {
  assert.equal(both(agent, 'echo "$((1+2)) && git worktree add"'), "allow");
});
test("PowerShell keeps the backslash literal and escapes with a backtick", () => {
  assert.equal(both(ps, "cd C:\\repo\\;git worktree add x"), "deny");
  assert.equal(both(ps, 'echo "C:\\"; git worktree add x'), "deny");
  assert.equal(both(ps, "git -C r `\n  worktree add y"), "deny");
});
test("a PowerShell command reading a repo on main is denied", () => {
  const repo = makeRepo();
  const path_ = path.win32.normalize(repo);
  assert.equal(decide(ps(`git -C ${path_} merge x`, { agent_id: "agente-1", agent_type: "general-purpose" })), "deny");
});
test("EnterWorktree is denied to anyone", () => {
  assert.equal(decide({ tool_name: "EnterWorktree", tool_input: { path: "C:/x" }, cwd: TMP, session_id: "s" }), "deny");
  assert.equal(decide({ tool_name: "EnterWorktree", tool_input: { path: "C:/x" }, cwd: TMP, agent_id: "a1" }), "deny");
});
test("the deny message points at worktree-create and worktree-list", () => {
  assert.equal(denyReason(bash("git worktree add x")), WORKTREE_REASON);
});
test("other worktree subcommands and mere mentions are allowed", () => {
  assert.equal(decide(bash("git worktree list")), "allow");
  assert.equal(decide(bash("git worktree remove x")), "allow");
  assert.equal(decide(bash('rg -n "git worktree add" docs')), "allow");
  assert.equal(decide(bash('git log --grep="worktree add"')), "allow");
  assert.equal(decide(bash("echo 'git worktree add'")), "allow");
  assert.equal(decide(bash("node scripts/worktrees.js limpiar --repo r")), "allow");
});
test("a quoted path is read whole and still names the checkout on main", () => {
  const spaced = path.join(TMP, "con espacio");
  fs.mkdirSync(spaced, { recursive: true });
  gitIn(spaced, ["init", "-q", "-b", "main"]);
  assert.equal(decide(agent(`git -C "${spaced}" merge x`)), "deny");
  assert.equal(decide(agent(`git -C "${path.win32.normalize(spaced)}" merge x`)), "deny");
});
test("a heredoc without quotes still runs its substitutions", () => {
  assert.equal(decide(bash("cat <<EOF\n$(git worktree add x)\nEOF")), "deny");
});
test("a substitution is not a command of its own", () => {
  assert.equal(decide(agent('echo "$(date) git worktree add"')), "allow");
  assert.equal(decide(agent("echo $(date) git worktree add")), "allow");
});
test("a multiline commit message with a quoted heredoc is allowed", () => {
  const repo = makeRepo({ detach: true });
  const command = 'git commit -m "$(cat <<\'EOF\'\nfix(x): don\'t\ngit worktree add\nEOF\n)"';
  assert.equal(decide(agent(command, { cwd: repo })), "allow");
});
test("WORKTREE_GUARD=off allows everything", () => {
  assert.equal(decide(bash("git worktree add x"), { WORKTREE_GUARD: "off" }), "allow");
  assert.equal(decide(agent("git push origin main"), { WORKTREE_GUARD: "off" }), "allow");
  assert.equal(decide({ tool_name: "EnterWorktree", tool_input: {}, cwd: TMP }, { WORKTREE_GUARD: "off" }), "allow");
});

console.log("\n=== A subagent never moves main ===");
test("git push to main or master is denied", () => {
  assert.equal(decide(agent("git push origin main")), "deny");
  assert.equal(decide(agent("git push origin master")), "deny");
  assert.equal(decide(agent("git push origin HEAD:main")), "deny");
  assert.equal(decide(agent("git push origin x:main")), "deny");
  assert.equal(decide(agent("git push origin :main")), "deny");
  assert.equal(decide(agent("git push --delete origin main")), "deny");
  assert.equal(decide(agent("git push origin -d main")), "deny");
  assert.equal(decide(agent("git -C C:/r push --all origin")), "deny");
  assert.equal(decide(agent("git push --mirror origin")), "deny");
});
test("a refspec that names main is denied however it is spelled", () => {
  assert.equal(decide(agent("git push origin +main")), "deny");
  assert.equal(decide(agent("git push origin refs/heads/main")), "deny");
  assert.equal(decide(agent("git push origin HEAD:refs/heads/main")), "deny");
  assert.equal(decide(agent("git push origin fix-main-bug")), "allow");
});
test("git update-ref on main or master is denied", () => {
  assert.equal(decide(agent("git update-ref refs/heads/main abc")), "deny");
  assert.equal(decide(agent("git update-ref refs/heads/master abc")), "deny");
});
test("git branch that force-moves main is denied", () => {
  assert.equal(decide(agent("git branch -f main abc")), "deny");
  assert.equal(decide(agent("git branch -M master")), "deny");
  assert.equal(decide(agent("git branch --force main abc")), "deny");
});
test("a command that sets MAIN_OK is denied", () => {
  assert.equal(decide(agent("MAIN_OK=1 git merge --ff-only abc", { cwd: TMP })), "deny");
  assert.equal(decide(agent("echo MAIN_OK")), "allow");
});
test("moving main from a checkout on main is denied", () => {
  const repo = makeRepo();
  assert.equal(gitIn(repo, ["symbolic-ref", "-q", "--short", "HEAD"]).trim(), "main");
  for (const command of [
    "git merge x", "git rebase x", "git reset --hard abc", "git pull origin x",
    "git cherry-pick abc", "git revert abc", "git commit -m fix", "git am x.patch",
  ]) {
    assert.equal(decide(agent(command, { cwd: repo })), "deny", command);
  }
});
test("the -C directory decides the branch, not the payload cwd", () => {
  const repo = makeRepo();
  assert.equal(decide(agent(`git -C "${repo}" merge x`)), "deny");
});
test("the deny message names Opus and the user's OK", () => {
  assert.equal(denyReason(agent("git push origin main")), MAIN_REASON);
});
test("pushes that do not touch main are allowed", () => {
  assert.equal(decide(agent("git push origin feature")), "allow");
  assert.equal(decide(agent("git push -u origin feature/x")), "allow");
  assert.equal(decide(agent("git branch -a")), "allow");
  assert.equal(decide(agent("git update-ref refs/heads/otra abc")), "allow");
});
test("a commit in a detached checkout is allowed", () => {
  const repo = makeRepo({ detach: true });
  assert.equal(decide(agent("git add a.txt && git commit -m avance", { cwd: repo })), "allow");
});
test("a merge in a detached checkout or on another branch is allowed", () => {
  const detached = makeRepo({ detach: true });
  assert.equal(decide(agent("git merge x", { cwd: detached })), "allow");
  const branch = makeRepo();
  gitIn(branch, ["checkout", "-q", "-b", "feature/x"]);
  assert.equal(decide(agent("git merge x", { cwd: branch })), "allow");
});
test("every rewrite is judged, not only the first one", () => {
  const detached = makeRepo({ detach: true });
  const onMainRepo = makeRepo();
  assert.equal(
    decide(agent(`git -C "${detached}" commit -m x && git -C "${onMainRepo}" merge x`)),
    "deny",
  );
});
test("only a rewrite is judged by the branch it runs on", () => {
  const repo = makeRepo();
  assert.equal(decide(agent("git status", { cwd: repo })), "allow");
  assert.equal(decide(agent("git checkout -b x", { cwd: repo })), "allow");
});
test("creating a branch from main is not moving main", () => {
  const repo = makeRepo();
  assert.equal(decide(agent("git branch nueva main", { cwd: repo })), "allow");
});
test("when git cannot tell the branch, the main rule allows", () => {
  const notARepo = fs.mkdtempSync(path.join(TMP, "sin-git-"));
  assert.equal(decide(agent("git merge x", { cwd: notARepo })), "allow");
  assert.equal(decide(agent("git merge x", { cwd: path.join(TMP, "no-existe") })), "allow");
});
test("without agent_id the main rules never fire (Opus and the user move main)", () => {
  const repo = makeRepo();
  assert.equal(decide(bash("git push origin main")), "allow");
  assert.equal(decide(bash("git push origin HEAD:main")), "allow");
  assert.equal(decide(bash("git push origin x:main")), "allow");
  assert.equal(decide(bash("git push --delete origin main")), "allow");
  assert.equal(decide(bash("git update-ref refs/heads/main abc")), "allow");
  assert.equal(decide(bash("git branch -f main abc")), "allow");
  assert.equal(decide(bash("git merge x", { cwd: repo })), "allow");
  assert.equal(decide(bash("MAIN_OK=1 git merge --ff-only abc", { cwd: repo })), "allow");
});
test("worktree add is denied even with agent_id (no second door for subagents)", () => {
  assert.equal(decide(agent("git worktree add x")), "deny");
});

console.log("\n=== J2: every way a subagent can move main ===");
test("moves of main that are denied wherever the subagent stands", () => {
  const detached = makeRepo({ detach: true });
  for (const command of [
    "git push --branches origin", "git push origin :", "git fetch . x:main", "git fetch origin main:main",
    "git update-ref --stdin", "git update-ref refs/heads/Main abc", "git push origin Main", "git branch -f MAIN abc",
    "git branch -D main", "git branch -d master", "git branch --delete main", "git branch -m main vieja",
    "git branch --move main vieja", "git branch -C x main", "git checkout -B main", "git checkout -B main origin/main",
    "git switch -C main", "git switch --force-create main", "git push origin 'refs/heads/*:refs/heads/*'",
    "git fetch . '+refs/heads/*:refs/heads/*'", "git branch -Dq main", "git branch -fM main",
    "git checkout -Bmain feat", "git switch -Cmain", "git update-ref -d Refs/Heads/Main",
    "git push origin 'refs/heads/ma*:refs/heads/ma*'", "git fetch . '+refs/heads/m*:refs/heads/m*'",
    "git fetch . '+refs/*:refs/*'", "git push origin '+refs/*:refs/*'", "git pull . x:main", "git pull . +x:main",
  ]) {
    assert.equal(decide(agent(command, { cwd: detached })), "deny", command);
    assert.equal(decide(agent(command)), "deny", command + " (cwd outside any repo)");
  }
});
test("a push or update-ref of the current branch is judged by the branch the directory is on", () => {
  const onMainRepo = makeRepo(); const detached = makeRepo({ detach: true });
  for (const command of [
    "git push", "git push origin", "git push origin HEAD", "git push -u origin HEAD", "git push origin @",
    "git update-ref HEAD abc", "git update-ref -m motivo HEAD abc", "git branch -m nueva", "git push origin 2>&1",
    "git push origin >/dev/null", "git push origin 2>/dev/null", "git push -o ci.skip origin", "git push --repo origin",
    "git update-ref -mx HEAD abc", "git update-ref -mmotivo HEAD abc",
  ]) {
    assert.equal(decide(agent(command, { cwd: onMainRepo })), "deny", command);
    assert.equal(decide(agent(command, { cwd: detached })), "allow", command);
  }
});
test("moves that look like main but are not are allowed", () => {
  const onMainRepo = makeRepo();
  for (const command of [
    "git branch -f feature main", "git checkout -B x main", "git switch -C x main", "git fetch origin main",
    "git fetch origin", "git branch -d feature", "git branch -c main copia", "git push origin main:feature",
    "git fetch origin refs/heads/main:refs/remotes/origin/main",
    "git fetch origin '+refs/heads/*:refs/remotes/origin/*'", "git push . 'refs/heads/*:refs/heads/x/*'",
    "git push origin feature 2>&1", "git push origin feature", "git push -oci.skip origin feature",
    "git push --tags", "git push --tags origin",
  ]) {
    assert.equal(decide(agent(command, { cwd: onMainRepo })), "allow", command);
  }
});
test("a push of the current branch from a feature branch is allowed", () => {
  const branch = makeRepo();
  gitIn(branch, ["checkout", "-q", "-b", "feature/x"]);
  assert.equal(decide(agent("git push -u origin HEAD", { cwd: branch })), "allow");
  assert.equal(decide(agent("git push", { cwd: branch })), "allow");
});
test("without agent_id none of the new moves of main is denied", () => {
  const onMainRepo = makeRepo();
  assert.equal(decide(bash("git push origin 2>&1", { cwd: onMainRepo })), "allow");
  assert.equal(decide(bash("git pull . x:main", { cwd: onMainRepo })), "allow");
  assert.equal(decide(bash("git branch -D main", { cwd: onMainRepo })), "allow");
  assert.equal(decide(bash("git checkout -B main", { cwd: onMainRepo })), "allow");
});

console.log("\n=== J1: which command runs, and in which directory ===");
const AS_AGENT = { agent_id: "agente-1", agent_type: "general-purpose" };
// `/c/Users/...` as Git Bash spells a Windows path.
const msys = (p) => "/" + p[0].toLowerCase() + p.slice(2).replace(/\\/g, "/");
test("a git behind a control word, a wrapper or an assignment is still a git", () => {
  for (const command of [
    "if git worktree add x; then :; fi", "! git worktree add x", "time git worktree add x",
    "command git worktree add x", "env FOO=1 git worktree add x", "{ git worktree add x; }",
    "while true; do git worktree add x; done",
  ]) {
    assert.equal(both(bash, command), "deny", command);
  }
});
test("in PowerShell a git inside a block or behind an assignment is still a git", () => {
  for (const command of [
    "if ($true) { git worktree add x }", "try { git worktree add x } finally { }",
    "if ($a) { } else { git worktree add x }", "if($x){git worktree add x}", "$r = git worktree add x",
    "$r=git worktree add x", "$null = git worktree add x 2>&1", "try {git worktree add x} catch {}",
    "try { } catch { git worktree add x }", "} else {git worktree add x}",
  ]) {
    assert.equal(both(ps, command), "deny", command);
  }
});
test("a variable brace in PowerShell does not split the command", () => {
  assert.equal(both(ps, "git -C ${env:R} worktree add x"), "deny");
});
test("commands that only look at git, or mention it, are allowed", () => {
  for (const command of ["command -v git", "command -pv git", "echo if git worktree add x", 'rg -n "time git worktree add" docs']) {
    assert.equal(both(bash, command), "allow", command);
  }
});
test("PowerShell blocks around a push on main are judged by the branch", () => {
  const repo = makeRepo();
  assert.equal(decide(ps("if ($a) { git push origin }", { cwd: repo, ...AS_AGENT })), "deny");
  assert.equal(decide(ps("try { git push } finally { }", { cwd: repo, ...AS_AGENT })), "deny");
});
test("a cd earlier in the command decides the directory of the git that follows", () => {
  const onMainRepo = makeRepo(); const detached = makeRepo({ detach: true });
  assert.equal(decide(agent(`cd "${onMainRepo}" && git commit -m x`, { cwd: detached })), "deny");
  assert.equal(decide(agent(`cd "${detached}" && git commit -m x`, { cwd: onMainRepo })), "allow");
  assert.equal(decide(agent(`cd ${msys(detached)} && git commit -m x`, { cwd: onMainRepo })), "allow");
  assert.equal(decide(agent(`cd ${msys(onMainRepo)} && git merge x`, { cwd: detached })), "deny");
  assert.equal(decide(ps(`Set-Location -Path "${onMainRepo}"; git merge x`, { cwd: detached, ...AS_AGENT })), "deny");
  assert.equal(decide(ps(`cd "${detached}"; git commit -m x`, { cwd: onMainRepo, ...AS_AGENT })), "allow");
});
test("a relative -C is resolved against the directory the earlier cd left", () => {
  const onMainRepo = makeRepo(); const detached = makeRepo({ detach: true });
  assert.equal(decide(agent(`cd "${TMP}" && git -C ${path.basename(onMainRepo)} merge x`, { cwd: detached })), "deny");
  assert.equal(decide(agent(`cd "${onMainRepo}" && git -C "${detached}" commit -m x`)), "allow");
});
test("cd ~/x resolves against the home directory", () => {
  const onMainRepo = makeRepo(); const detached = makeRepo({ detach: true });
  const home = { HOME: TMP, USERPROFILE: TMP };
  assert.equal(decide(agent(`cd ~/${path.basename(onMainRepo)} && git merge x`, { cwd: detached }), home), "deny");
  assert.equal(decide(agent(`cd ~/${path.basename(detached)} && git merge x`, { cwd: onMainRepo }), home), "allow");
});
test("a cd inside a subshell does not leave it; a cd in the same scope does", () => {
  const onMainRepo = makeRepo(); const detached = makeRepo({ detach: true });
  assert.equal(decide(agent(`(cd "${detached}" && git commit -m x)`, { cwd: onMainRepo })), "allow");
  assert.equal(decide(agent(`(cd "${detached}"); git commit -m x`, { cwd: onMainRepo })), "deny");
  assert.equal(decide(ps(`(Set-Location "${detached}"); git commit -m x`, { cwd: onMainRepo, ...AS_AGENT })), "allow");
});
test("a cd whose target is not known leaves the directory unknown, and an unknown directory is allowed", () => {
  const onMainRepo = makeRepo(); const detached = makeRepo({ detach: true });
  assert.equal(decide(agent("cd $X && git merge x", { cwd: onMainRepo })), "allow");
  assert.equal(decide(agent("(cd $X && git merge x)", { cwd: onMainRepo })), "allow");
  assert.equal(decide(agent(`cd $X && cd "${onMainRepo}" && git merge x`, { cwd: detached })), "deny");
  assert.equal(decide(ps("git -C ${env:REPO} merge x", { cwd: onMainRepo, ...AS_AGENT })), "allow");
  // The user decided: a target that does not resolve allows. Today this is denied, by accident (the
  // substitution leaves `_` as the folder, which is not a repository, and the cwd on main answers).
  assert.equal(decide(agent('cd "$(git rev-parse --show-toplevel)" && git commit -m x', { cwd: onMainRepo })), "allow");
});
test("a git inside an if is judged like any other", () => {
  const onMainRepo = makeRepo();
  assert.equal(decide(agent("if git merge x; then :; fi", { cwd: onMainRepo })), "deny");
});
test("after `cd X || ...` the commands judged are those of both outcomes, until the next ; or newline", () => {
  const onMainRepo = makeRepo(); const detached = makeRepo({ detach: true });
  assert.equal(decide(agent(`cd "${detached}" || exit 1; git commit -m x`, { cwd: onMainRepo })), "allow");
  assert.equal(decide(agent(`cd "${path.join(TMP, "no-existe")}" || git commit -m x`, { cwd: onMainRepo })), "deny");
});
test("a cd that runs in a pipeline or in the background changes nothing", () => {
  const onMainRepo = makeRepo(); const detached = makeRepo({ detach: true });
  assert.equal(decide(agent(`cd "${detached}" | cat; git commit -m x`, { cwd: onMainRepo })), "deny");
  assert.equal(decide(agent(`cd "${detached}" | git commit -m x`, { cwd: onMainRepo })), "deny");
  assert.equal(decide(agent(`cd "${detached}" & git commit -m x`, { cwd: onMainRepo })), "deny");
});
test("an & that belongs to a redirection is not the background operator", () => {
  const onMainRepo = makeRepo(); const detached = makeRepo({ detach: true });
  assert.equal(decide(agent(`cd "${onMainRepo}" >/dev/null 2>&1 && git merge x`, { cwd: detached })), "deny");
  assert.equal(decide(agent(`cd "${onMainRepo}" &>/dev/null && git merge x`, { cwd: detached })), "deny");
  assert.equal(decide(agent(`cd "${detached}" >/dev/null 2>&1 && git commit -m x`, { cwd: onMainRepo })), "allow");
  assert.equal(decide(agent(`cd "${detached}" 2>&1 && git commit -m x`, { cwd: onMainRepo })), "allow");
});
test("J1 x J2: the directory a cd chose also decides a push of the current branch", () => {
  const onMainRepo = makeRepo(); const detached = makeRepo({ detach: true });
  assert.equal(decide(agent(`cd "${onMainRepo}" && git push`, { cwd: detached })), "deny");
  assert.equal(decide(agent(`cd "${detached}" && git push origin HEAD`, { cwd: onMainRepo })), "allow");
  assert.equal(decide(agent("if git push; then :; fi", { cwd: onMainRepo })), "deny");
  assert.equal(decide(agent(`cd "${onMainRepo}" && git update-ref HEAD abc`, { cwd: detached })), "deny");
});
test("without agent_id a cd into main and a commit there are allowed", () => {
  const onMainRepo = makeRepo(); const detached = makeRepo({ detach: true });
  assert.equal(decide(bash(`cd "${onMainRepo}" && git commit -m x`, { cwd: detached })), "allow");
});

console.log("\n=== J3: MAIN_OK is denied when the command sets it, not when it mentions it ===");
// cwd is TMP (not a repo on main), so a denial can only come from the MAIN_OK rule.
test("a subagent command that sets MAIN_OK is denied, in any of the ways Bash has", () => {
  for (const command of [
    "MAIN_OK=1 git merge --ff-only abc", "export MAIN_OK=1", "export MAIN_OK", "env MAIN_OK=1 git merge x",
    "Main_Ok=1 git merge x", 'MAIN""_OK=1 git merge x', "export MAIN\\_OK=1", "env MAIN\\_OK=1 git merge x",
    "env $'MAIN_OK=1' git merge x", "bash -c 'MAIN_OK=1 git merge x'", "bash <<'EOF'\nMAIN_OK=1 git merge x\nEOF",
    "read MAIN_OK <<< 1; export MAIN_OK; git merge x", "if true; then export MAIN_OK=1; fi",
    "read MAIN_OK <<< 1; export -p MAIN_OK; git merge x", "read MAIN_OK <<< 1; (export MAIN_OK; git merge x)",
    "read MAIN_OK <<< 1; declare -x MAIN_OK -p; git merge x",
    "declare -p MAIN_OK; read MAIN_OK <<< 1; export MAIN_OK; git merge x",
  ]) {
    assert.equal(decide(agent(command, { cwd: TMP })), "deny", command);
  }
});
test("a subagent PowerShell command that sets MAIN_OK is denied", () => {
  for (const command of [
    '$env:MAIN_OK = "1"; git merge x', '$env:main_ok="1"', '${env:MAIN_OK}="1"', "Set-Item env:MAIN_OK 1",
    "New-Item -Path Env:\\MAIN_OK -Value 1", "[Environment]::SetEnvironmentVariable('MAIN_OK','1')",
  ]) {
    assert.equal(decide(ps(command, { cwd: TMP, ...AS_AGENT })), "deny", command);
  }
});
test("reading or mentioning MAIN_OK is allowed", () => {
  for (const command of [
    "rg MAIN_OK docs/", 'rg -n "MAIN_OK" docs', "echo $MAIN_OK", "git log --grep MAIN_OK", '[ "$MAIN_OK" = 1 ] && echo si',
    "[[ $MAIN_OK == 1 ]]", 'test "${MAIN_OK}" == 1', "declare -p MAIN_OK", 'git commit -m "docs(local): explica MAIN_OK"',
  ]) {
    assert.equal(decide(agent(command, { cwd: TMP })), "allow", command);
  }
  for (const command of ["echo $env:MAIN_OK", "Get-ChildItem env:MAIN_OK", "Get-Item env:MAIN_OK", "Test-Path env:MAIN_OK"]) {
    assert.equal(decide(ps(command, { cwd: TMP, ...AS_AGENT })), "allow", command);
  }
});
test("accepted false positives: a text that spells the assignment, or `(` after a space, is still denied", () => {
  // They are denied today too. Telling a quoted MAIN_OK=1 from a real assignment would mean parsing the
  // whole shell; a denied subagent writes the sentence another way, and nobody loses work.
  for (const command of [
    'rg "MAIN_OK=1" docs', 'git commit -m "docs: corre con MAIN_OK=1"', "cat > x.md <<'EOF'\nMAIN_OK=1\nEOF",
    'git commit -m "docs (local): explica MAIN_OK"',
  ]) {
    assert.equal(decide(agent(command, { cwd: TMP })), "deny", command);
  }
});
test("without agent_id MAIN_OK is never denied; WORKTREE_GUARD=off allows it too", () => {
  assert.equal(decide(bash("MAIN_OK=1 git merge x", { cwd: TMP })), "allow");
  assert.equal(decide(agent("MAIN_OK=1 git merge x", { cwd: TMP }), { WORKTREE_GUARD: "off" }), "allow");
});

console.log("\n=== Broken input never blocks work ===");
test("stdin that is not JSON is allowed", () => {
  assert.equal(rawStdout("no soy json"), "");
});
test("empty stdin is allowed", () => {
  assert.equal(rawStdout(""), "");
});
test("a tool without a command is allowed", () => {
  assert.equal(decide({ tool_name: "Bash", tool_input: null, cwd: TMP }), "allow");
  assert.equal(decide({ tool_name: "Bash", cwd: TMP }), "allow");
  assert.equal(decide({ tool_name: "Read", tool_input: { file_path: "a" }, cwd: TMP }), "allow");
  assert.equal(decide({ tool_name: "Bash", tool_input: { command: 42 }, cwd: TMP }), "allow");
});
