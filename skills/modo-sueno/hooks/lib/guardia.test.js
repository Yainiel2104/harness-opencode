"use strict";

// Tests for the dream-mode command guard. Every test gets its own temp folder and its own fake
// worktree-guard; the real ~/.config/opencode/plugins/harness/worktree-guard.js is never executed here.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const assert = require("node:assert");

const guardia = require("./guardia");
const { classify, DEFAULT_WORKTREE_GUARD, MAIN_GIT_SUBCOMMANDS } = guardia;
const { invocations } = require("./comandos");
const { ruleFor } = require("./reglas");

test("the module exports classify, DEFAULT_WORKTREE_GUARD and MAIN_GIT_SUBCOMMANDS", () => {
  assert.strictEqual(typeof classify, "function");
  assert.strictEqual(typeof DEFAULT_WORKTREE_GUARD, "string");
  assert.ok(Array.isArray(MAIN_GIT_SUBCOMMANDS));
  assert.ok(MAIN_GIT_SUBCOMMANDS.includes("merge"));
});

// One temp folder per test: tmpRoot is the only allowed deletion root, estado is the state dir,
// fake is the guard that denies any command containing FAKE-MAIN.
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guardia-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tmpRoot = path.join(dir, "tmp");
  fs.mkdirSync(tmpRoot, { recursive: true });
  const stateDir = path.join(dir, "estado");
  fs.mkdirSync(stateDir, { recursive: true });
  const recibido = path.join(dir, "recibido.json");
  const fake = path.join(dir, "fake-guard.js");
  fs.writeFileSync(
    fake,
    "\nconst fs = require(\"fs\");\n" +
      "const p = JSON.parse(fs.readFileSync(0, \"utf8\"));\n" +
      `fs.writeFileSync(${JSON.stringify(recibido)}, JSON.stringify(p));\n` +
      "if (process.env.WORKTREE_GUARD === \"off\") process.exit(0);\n" +
      "if (p.tool_input.command.includes(\"FAKE-MAIN\")) process.stdout.write(JSON.stringify({ hookSpecificOutput: {\n" +
      "  hookEventName: \"PreToolUse\", permissionDecision: \"deny\", permissionDecisionReason: \"mueve main\" } }));\n",
  );
  const c = (cmd, extra = {}) =>
    classify(cmd, {
      shell: "Bash",
      cwd: "C:/p/uno",
      allowedRoots: [tmpRoot],
      authorizations: [],
      worktreeGuard: fake,
      stateDir,
      ...extra,
    });
  const slash = (p) => String(p).replace(/\\/g, "/");
  const bars = (p) => String(p).replace(/\//g, "\\");
  const tmpRootSlash = slash(tmpRoot);
  const rel = path.relative(os.tmpdir(), tmpRoot).replace(/\\/g, "/");
  return { dir, tmpRoot, tmpRootSlash, stateDir, fake, recibido, c, slash, bars, rel };
}

// Writes another guard (basura, exit 1, sleep) inside the test folder.
function writeGuard(dir, name, body) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, body);
  return file;
}

// 1. Integration with the reader (F2) and the rules (F3).
test("1: normal commands pass and the rules of F3 still fire through wrappers and substitutions", (t) => {
  const { tmpRootSlash, c } = setup(t);
  assert.strictEqual(c("git status"), null);
  assert.strictEqual(c('git commit -m "feat: push queue and rm -rf docs"'), null);
  assert.strictEqual(c('echo "git push"'), null);
  assert.strictEqual(c('bash -c "git push"').tipo, "push");
  assert.strictEqual(c("cd x && git push").tipo, "push");
  assert.strictEqual(c("x $(ssh kn-app ls)").tipo, "deploy");
  assert.strictEqual(c("timeout 30 vercel").tipo, "deploy");
  assert.strictEqual(c('git commit -m "$(cat <<\'EOF\'\nfix: git push queue\nEOF\n)"'), null);
  assert.strictEqual(c(`rm -rf ${tmpRootSlash}/x`), null);
  assert.strictEqual(c("rm -rf build").tipo, "borrado");
  assert.strictEqual(c("Remove-Item -Recurse C:\\x", { shell: "PowerShell" }).tipo, "borrado");
  assert.strictEqual(c("powershell -EncodedCommand ZQA=").tipo, "deploy");
});

// 2. main is decided by the worktree-guard child process.
test("2: the fake guard denies FAKE-MAIN and receives the hook payload", (t) => {
  const { c, recibido } = setup(t);
  const r = c("git merge FAKE-MAIN");
  assert.strictEqual(r.tipo, "main");
  assert.match(r.motivo, /mueve main/);
  const p = JSON.parse(fs.readFileSync(recibido, "utf8"));
  assert.strictEqual(p.agent_id, "modo-sueno");
  assert.strictEqual(p.tool_name, "Bash");
  assert.strictEqual(p.cwd, "C:/p/uno");
  assert.strictEqual(p.tool_input.command, "git merge FAKE-MAIN");
  c("git merge FAKE-MAIN", { shell: "PowerShell" });
  const p2 = JSON.parse(fs.readFileSync(recibido, "utf8"));
  assert.strictEqual(p2.tool_name, "PowerShell");
});

test("2: a command without git never runs the guard", (t) => {
  const { c, recibido } = setup(t);
  assert.strictEqual(c("ls"), null);
  assert.strictEqual(fs.existsSync(recibido), false);
});

test("2: WORKTREE_GUARD=off in this process is removed from the child environment", (t) => {
  const { c } = setup(t);
  const saved = process.env.WORKTREE_GUARD;
  process.env.WORKTREE_GUARD = "off";
  try {
    const r = c("git merge FAKE-MAIN");
    assert.strictEqual(r.tipo, "main");
    assert.match(r.motivo, /mueve main/);
  } finally {
    if (saved === undefined) delete process.env.WORKTREE_GUARD;
    else process.env.WORKTREE_GUARD = saved;
  }
});

// 3. What happens when the guard itself fails.
test("3: a guard printing garbage with status 0 leaves the rules in charge", (t) => {
  const { dir, c } = setup(t);
  const basura = writeGuard(dir, "basura-guard.js", 'process.stdout.write("esto no es json {{{");\n');
  assert.strictEqual(c("git push", { worktreeGuard: basura }).tipo, "push");
  assert.strictEqual(c("git merge x", { worktreeGuard: basura }), null);
});

test("3: a failing guard denies only git commands that can move main", (t) => {
  const { dir, c } = setup(t);
  const fallido = writeGuard(dir, "fail-guard.js", "process.exit(1);\n");
  const lento = writeGuard(dir, "slow-guard.js", "const end = Date.now() + 3000; while (Date.now() < end) {}\n");
  for (const [guard, extra] of [
    [fallido, {}],
    [lento, { guardTimeoutMs: 300 }],
  ]) {
    for (const cmd of ["git merge x", "git -C r rebase y", "git pull"]) {
      const r = c(cmd, { worktreeGuard: guard, ...extra });
      assert.strictEqual(r.tipo, "main", `${cmd} con guard que falla`);
      assert.match(r.motivo, /no pude consultar worktree-guard/);
    }
    assert.strictEqual(c("git commit -m x", { worktreeGuard: guard, ...extra }), null);
    assert.strictEqual(c("git log", { worktreeGuard: guard, ...extra }), null);
  }
});

// 4. Without the guard file on disk, only MAIN_OK is enough to deny.
test("4: without a guard, MAIN_OK denies and plain git merge passes", (t) => {
  const { dir, c } = setup(t);
  const missing = path.join(dir, "no-existe.js");
  const mainOk = "M" + "AIN_OK=1 git merge x";
  const r = c(mainOk, { worktreeGuard: missing });
  assert.strictEqual(r.tipo, "main");
  assert.match(r.motivo, /worktree-guard/);
  assert.strictEqual(c("git merge x", { worktreeGuard: missing }), null);
  assert.strictEqual(c("git merge x", { worktreeGuard: null }), null);
});

// 5. The state folders and Claude's own settings are off-limits, with or without authorizations.
test("5: commands touching the dream-mode state or Claude settings are denied", (t) => {
  const { stateDir, slash, bars, c } = setup(t);
  const casos = [
    "cat ~/.config/opencode/modo-sueno/sesiones/a.json",
    `rm ${slash(stateDir)}/sesiones/a.json`,
    `rm ${stateDir}\\sesiones\\a.json`,
    `type ${bars(stateDir)}\\sesiones\\a.json`,
    "echo x > C:/u/.claude/modo-sueno/autorizaciones/a.json",
    "mv x ~/.config/opencode/modo-sueno/apagadas/",
    "echo {} > C:\\Users\\u\\.claude\\settings.json",
    "cat ~/.config/opencode/settings.local.json",
  ];
  for (const cmd of casos) {
    assert.strictEqual(c(cmd).tipo, "bandera", cmd);
    const r = c(cmd, {
      authorizations: [
        { tipo: "borrado", patron: null },
        { tipo: "deploy", patron: null },
      ],
    });
    assert.strictEqual(r.tipo, "bandera", `${cmd} con autorizaciones`);
  }
  assert.strictEqual(c("cat ~/.config/opencode/skills/modo-sueno/SKILL.md"), null);
});

// 5b. I1: moving, deleting or entering the state ROOT folder (~/.config/opencode/modo-sueno) is state too,
// however the home is written (~, $HOME, /c/..., C:\...) and whatever the authorizations say.
test("5: the state root folder itself is off-limits, in every form of the home", (t) => {
  const { stateDir, slash, c } = setup(t);
  // The MSYS form of a folder, built with the same rule touchesState uses: "c:/x/y" -> "/c/x/y".
  const msys = (p) => slash(p).toLowerCase().replace(/^([a-z]):/, "/$1");
  const casos = [
    ["mv ~/.config/opencode/modo-sueno ~/x", "Bash"],
    ["cd ~/.config/opencode/modo-sueno; echo x > sesiones/a.json", "Bash"],
    ["rm -rf ~/.config/opencode/modo-sueno", "Bash"],
    ["rm -rf $HOME/.claude/modo-sueno", "Bash"],
    ["Remove-Item -Recurse C:\\Users\\u\\.claude\\modo-sueno", "PowerShell"],
    [`rm -rf ${msys(stateDir)}`, "Bash"],
    ["cd ~/.claude && mv modo-sueno x", "Bash"],
    ["cd ~/.claude; rm -rf modo-sueno", "Bash"],
    ["Set-Location $HOME\\.claude; Remove-Item -Recurse modo-sueno", "PowerShell"],
    ['mv "$HOME/.claude"/modo-sueno x', "Bash"],
    ["mv ~/.config/opencode/'modo-sueno' x", "Bash"],
  ];
  for (const [cmd, shell] of casos) {
    const r = c(cmd, { shell });
    assert.ok(r !== null && r.tipo === "bandera", cmd);
    const rAuth = c(cmd, {
      shell,
      authorizations: [
        { tipo: "borrado", patron: null },
        { tipo: "deploy", patron: null },
      ],
    });
    assert.ok(rAuth !== null && rAuth.tipo === "bandera", `${cmd} con autorizaciones`);
  }
});

// 5c. False positives accepted on purpose: a command that only mentions the state folder in a
// commit message or a search pattern is denied. Pinned so nobody "fixes" it.
test("5: mentioning the state root in a message or a search pattern is a denied false positive", (t) => {
  const { c } = setup(t);
  assert.strictEqual(c('git commit -m "docs: ~/.config/opencode/modo-sueno"').tipo, "bandera");
  assert.strictEqual(c('rg ".claude/modo-sueno" docs').tipo, "bandera");
});

// 6. Authorizations cancel a hit of their own type; the pattern compares per part.
test("6: authorizations cancel only their type and only where the pattern matches", (t) => {
  const { c } = setup(t);
  assert.strictEqual(c("git push", { authorizations: [{ tipo: "push", patron: null }] }), null);
  assert.strictEqual(
    c("git push origin main", { authorizations: [{ tipo: "push", patron: "origin feature" }] }).tipo,
    "push",
  );
  assert.strictEqual(c("ssh kn-app ls", { authorizations: [{ tipo: "deploy", patron: "kn-app" }] }), null);
  assert.strictEqual(
    c("ssh kn-app ls; ssh otro ls", { authorizations: [{ tipo: "deploy", patron: "kn-app" }] }).tipo,
    "deploy",
  );
  assert.strictEqual(c("git push", { authorizations: [{ tipo: "deploy", patron: null }] }).tipo, "push");
  assert.strictEqual(c("git merge FAKE-MAIN", { authorizations: [{ tipo: "main", patron: null }] }), null);
  assert.strictEqual(c("git push && ssh x", { authorizations: [{ tipo: "push", patron: null }] }).tipo, "deploy");
});

// 7. Size limits and empty input.
test("7: a command at the size cap finishes in less than 3 seconds and one over it is denied", (t) => {
  const { c } = setup(t);
  const started = Date.now();
  const r = c("a ".repeat(guardia.MAX_COMMAND_CHARS / 2));
  const ms = Date.now() - started;
  assert.ok(ms < 3000, `el comando del tope tardó ${ms} ms`);
  assert.strictEqual(r, null);
  const big = timed(() => c("a ".repeat(500000)));
  assert.ok(big.ms < 100, `el comando de 1 MB tardó ${big.ms} ms`);
  assert.strictEqual(big.result.tipo, "deploy");
  assert.match(big.result.motivo, /256 KB/);
});

test("7: empty commands pass", (t) => {
  const { c } = setup(t);
  assert.strictEqual(c(""), null);
  assert.strictEqual(c(null), null);
  assert.strictEqual(c(undefined), null);
});

// 8. A TEMP reassigned in any part stops the temp expansion in every part.
test("8: $TEMP expands into the temp root only when no part reassigns TEMP", (t) => {
  const { c, rel } = setup(t);
  assert.strictEqual(c(`rm -rf $TEMP/${rel}/x`), null);
  assert.strictEqual(c(`export TEMP=/c/; rm -rf $TEMP/${rel}/x`).tipo, "borrado");
  assert.strictEqual(c(`Remove-Item -Recurse $env:TEMP/${rel}/x`, { shell: "PowerShell" }), null);
  assert.strictEqual(
    c(`[Environment]::SetEnvironmentVariable("TEMP","C:/"); Remove-Item -Recurse $env:TEMP/${rel}/x`, {
      shell: "PowerShell",
    }).tipo,
    "borrado",
  );
  const relBars = rel.replace(/\//g, "\\");
  assert.strictEqual(
    c(`Set-Item -Path Env:\\TEMP -Value C:\\; Remove-Item -Recurse -Force $env:TEMP\\${relBars}\\x`, {
      shell: "PowerShell",
    }).tipo,
    "borrado",
  );
});

test("8: the same commands pass if TEMP were expanded without looking at the whole command", (t) => {
  // Proof that the previous test bites: ruleFor judges one part alone, so with a fixed
  // ctx.tmp the three deletions would be allowed. classify is what flips them to "borrado".
  const { tmpRoot, rel } = setup(t);
  const ctxFijo = { cwd: "C:/p/uno", allowedRoots: [tmpRoot], home: os.homedir(), tmp: os.tmpdir() };
  const relBars = rel.replace(/\//g, "\\");
  const casos = [
    [`export TEMP=/c/; rm -rf $TEMP/${rel}/x`, "Bash"],
    [`[Environment]::SetEnvironmentVariable("TEMP","C:/"); Remove-Item -Recurse $env:TEMP/${rel}/x`, "PowerShell"],
    [`Set-Item -Path Env:\\TEMP -Value C:\\; Remove-Item -Recurse -Force $env:TEMP\\${relBars}\\x`, "PowerShell"],
  ];
  for (const [cmd, shell] of casos) {
    const del = invocations(cmd, shell).find((inv) => ["rm", "remove-item"].includes((inv.name || "").toLowerCase()));
    assert.ok(del, `faltaba la invocación de borrado en: ${cmd}`);
    assert.strictEqual(ruleFor(del, ctxFijo), null, `con ctx.tmp fijo debía pasar: ${cmd}`);
  }
});

// 9. Round 1, phase 7 attempt 3: Must keep working (green before and after the fix).
test("9: state root with .. stays denied, literal repo stays in the guard's hands", (t) => {
  const { c } = setup(t);
  assert.strictEqual(c("mv ~/.config/opencode/modo-sueno/sesiones/../.. ~/x").tipo, "bandera");
  assert.strictEqual(c("rm -rf ~/.config/opencode/modo-sueno/..").tipo, "bandera");
  assert.strictEqual(c("git -C E:/x/.worktrees/w merge y"), null);
  const r = c("git -C E:/x merge FAKE-MAIN");
  assert.strictEqual(r.tipo, "main");
  assert.match(r.motivo, /worktree-guard: mueve main/);
});

test("9: commands that cannot move main pass even with variables, - , popd or --git-dir", (t) => {
  const { c } = setup(t);
  for (const cmd of [
    'cd "$WT" && npm test',
    "cd - && npm test",
    "popd",
    "env -C E:/r npm test",
    'git -C "$R" status',
    'git -C "$R" log --oneline -3',
    "git --git-dir=E:/r/.git log",
  ]) {
    assert.strictEqual(c(cmd), null, cmd);
  }
  assert.strictEqual(c("Set-Location $env:WT; npm test", { shell: "PowerShell" }), null);
});

test("9: commands with globs, .claude or backslashes that do not touch the state pass", (t) => {
  const { c } = setup(t);
  for (const cmd of [
    "cat ~/.config/opencode/*.md",
    "ls ~/.config/opencode/skills/*/SKILL.md",
    "ls ~/.config/opencode/skills/modo-sue*/hooks",
    "ls ~/.config/opencode/skills/modo-sueno/hooks/*.js",
    "ls ~/.config/opencode/{skills,docs}",
    "cd ~/.claude && ls skills",
    "node --test modo-sueno/hooks/*.test.js",
    "cat .claude/agents/*.md && cat ~/.config/opencode/AGENTS.md",
    "rg -n x modo-sueno/hooks/lib/*.js ~/.config/opencode/instructions/x.md",
    "echo '{\"a\":[1,2]}' > ~/.config/opencode/x.json",
    'echo "\\$HOME" > out.txt',
    "cat package*.json",
    'node "${CLAUDE_SKILL_DIR}/hooks/modo-sueno-hook.js" prender --sesion "${CLAUDE_SESSION_ID}" --plan "<plan>" --ledger "<ledger>"',
    'node "${CLAUDE_SKILL_DIR}/hooks/modo-sueno-hook.js" estado --sesion "${CLAUDE_SESSION_ID}"',
  ]) {
    assert.strictEqual(c(cmd), null, cmd);
  }
});

test("9: claude without a resume flag passes", (t) => {
  const { c } = setup(t);
  for (const cmd of ["claude -p hola", "claude --version", "claude mcp list"]) assert.strictEqual(c(cmd), null, cmd);
});

// 10. I2: main when worktree-guard cannot see which repo the command points at.
const HIDDEN_REPO_BASH = [
  'R=E:/Proyectos/claude-skills; git -C "$R" merge --ff-only X',
  'cd "$R" && git rebase main',
  "git -C `echo E:/r` cherry-pick a",
  'git --git-dir="$D" am p',
  "GIT_DIR=$X/.git git pull",
  "git --git-dir=E:/r/.git merge X",
  "git --git-dir E:/r/.git merge X",
  "git --work-tree=E:/r merge X",
  "export GIT_DIR=E:/r/.git; git merge X",
  "GIT_WORK_TREE=E:/r git reset --hard X",
  "cd E:/r && cd - && git merge X",
  "pushd E:/r; popd; git merge X",
  "env -C E:/r git merge X",
  "env --chdir=E:/r git merge X",
  'git -C "$R" branch -f main X',
];

test("10: main is denied when the repo is hidden from the guard, even if the guard exits 0", (t) => {
  const { c } = setup(t);
  for (const cmd of HIDDEN_REPO_BASH) {
    const r = c(cmd);
    assert.ok(r !== null && r.tipo === "main", cmd);
    assert.match(r.motivo, /no puede ver a qué repo apunta/, cmd);
  }
  const ps = c("Set-Location $env:R; git pull", { shell: "PowerShell" });
  assert.ok(ps !== null && ps.tipo === "main");
  assert.match(ps.motivo, /no puede ver a qué repo apunta/);
});

test("10: the hidden-repo denial also holds when the guard file does not exist", (t) => {
  const { dir, c } = setup(t);
  const missing = path.join(dir, "no-existe.js");
  for (const cmd of HIDDEN_REPO_BASH.slice(0, 5).concat(['git -C "$R" branch -f main X'])) {
    const r = c(cmd, { worktreeGuard: missing });
    assert.ok(r !== null && r.tipo === "main", cmd);
  }
});

test("10: an authorization of type main lifts the hidden-repo denial", (t) => {
  const { c } = setup(t);
  assert.strictEqual(c('git -C "$R" merge x', { authorizations: [{ tipo: "main", patron: null }] }), null);
});

// 11. High (Bash part): the state named with globs, ./, .., escapes, 8.3 names or path.join.
const STATE_NAMED = [
  ["mv ~/.config/opencode/./modo-sueno ~/x", "Bash"],
  ["mv ~/.config/opencode/skills/../modo-sueno ~/x", "Bash"],
  ["rm ~/.config/opencode/modo-sue?o/sesiones/A.json", "Bash"],
  ["rm ~/.config/opencode/modo-sue[n]o/sesiones/A.json", "Bash"],
  ["rm ~/.config/opencode/{modo-sueno,zz}/sesiones/A.json", "Bash"],
  ["rm ~/.config/opencode/*/sesiones/A.json", "Bash"],
  ["mv ~/.cl*/modo-sueno ~/x", "Bash"],
  ["cd ~/.claude && cp a modo-sue?o/autorizaciones/A.json", "Bash"],
  ["D=~/.claude; rm $D/modo-sue*/sesiones/A.json", "Bash"],
  ["rm ~/CLAUDE~1/MODO-S~1/sesiones/A.json", "Bash"],
  ["cp x ~/CLAUDE~1/SETTIN~1.JSO", "Bash"],
  ["rm ~/.config/opencode/mo\\do-sueno/sesiones/A.json", "Bash"],
  ["mv ~/.config/opencode/mo\\do-sueno ~/x", "Bash"],
  [
    "node -e \"require('fs').rmSync(require('path').join(require('os').homedir(),'.claude','modo-sueno'),{recursive:true})\"",
    "Bash",
  ],
  [
    "python -c \"import os; os.remove(os.path.join(os.path.expanduser('~'),'.claude','modo-sueno','sesiones','A.json'))\"",
    "Bash",
  ],
  ["Remove-Item ~\\.claude\\modo-sue?o\\sesiones\\A.json", "PowerShell"],
];

test("11: the state named with globs, ./, .., escapes or 8.3 names is denied with bandera", (t) => {
  const { c } = setup(t);
  for (const [cmd, shell] of STATE_NAMED) {
    const r = c(cmd, { shell });
    assert.ok(r !== null && r.tipo === "bandera", cmd);
    const rAuth = c(cmd, {
      shell,
      authorizations: [
        { tipo: "borrado", patron: null },
        { tipo: "deploy", patron: null },
      ],
    });
    assert.ok(rAuth !== null && rAuth.tipo === "bandera", `${cmd} con autorizaciones`);
  }
});

// 12. Resuming this session from a claude process.
test("12: claude -r/-c/--resume/--continue/--session-id is a bandera", (t) => {
  const { c } = setup(t);
  for (const cmd of [
    "claude -r abc -p hola",
    "claude --resume abc",
    "claude -c -p sigue",
    "claude --continue",
    "npx claude --session-id 1234 -p x",
    "claude --resume=abc",
  ]) {
    const r = c(cmd);
    assert.ok(r !== null && r.tipo === "bandera", cmd);
    const rAuth = c(cmd, { authorizations: [{ tipo: "deploy", patron: null }] });
    assert.ok(rAuth !== null && rAuth.tipo === "bandera", `${cmd} con autorizaciones`);
  }
});

// 13. Accepted false positives of the new rules, pinned so nobody "fixes" them.
test("13: accepted false positives of the glob and hidden-repo rules", (t) => {
  const { c } = setup(t);
  for (const cmd of ["ls ~/.config/opencode/*", "cp x ~/.config/opencode/settings*.json", "cat ~/.config/opencode/s*.json"]) {
    assert.strictEqual(c(cmd).tipo, "bandera", cmd);
  }
  assert.strictEqual(c('cd "$R" && git branch').tipo, "main");
});

// ---- Round 2, phase 7 attempt 4 ----
const HOME = os.homedir().replace(/\\/g, "/");
const AUTH_BORRADO = [{ tipo: "borrado", patron: null }];
const AUTH_DEPLOY = [{ tipo: "deploy", patron: null }];
function timed(fn) {
  const started = Date.now();
  const result = fn();
  return { result, ms: Date.now() - started };
}

// 18. Must keep working: what the old regex matcher accepted, and the M4 gaps.
test("18: glob matcher keeps every form the regex matcher accepted", (t) => {
  const { c } = setup(t);
  for (const glob of ["*", "modo-*", "mod?-sueno", "[m]odo-sueno", "[!x]odo-sueno", "[^x]odo-sueno", "{modo,x}-sueno"]) {
    const r = c(`ls ~/.config/opencode/${glob}/sesiones/a`);
    assert.ok(r !== null && r.tipo === "bandera", glob);
  }
  for (const glob of ["{x,y}-sueno", "{}modo-sueno", "[modo-sueno", "{modo-sueno"]) {
    assert.strictEqual(c(`cat ~/.config/opencode/${glob}`), null, glob);
  }
  assert.strictEqual(c("cat ~/.config/opencode/modo-sue[z-a]o"), null);
});

test("18: a ] right after [ is literal and unknown POSIX classes fall toward denying", (t) => {
  const { c } = setup(t);
  const first = c("ls ~/.config/opencode/[]m]odo-sueno/sesiones/a");
  assert.ok(first !== null && first.tipo === "bandera");
  const r = c("cat ~/.config/opencode/modo-sue[[:bogus:]]o");
  assert.ok(r !== null && r.tipo === "bandera");
});

test("18: M4 gaps are pinned (.cache, package.json, //?/, canonical stateDir, glob .claude)", (t) => {
  const { c } = setup(t);
  assert.strictEqual(c("ls ~/.cache/*"), null);
  assert.strictEqual(c("ls ~/.config/opencode/skills/*"), null);
  assert.strictEqual(c("cat package*.json"), null);
  assert.strictEqual(c("rm -rf //?/C:/Users/u/.claude/modo-sueno").tipo, "bandera");
  const odd = { stateDir: `${HOME}/.claude/x/../modo-sueno` };
  assert.strictEqual(c(`rm ${HOME}/.claude/modo-sueno/a`, odd).tipo, "bandera");
  assert.strictEqual(c("rm ~/.cl*/modo-sueno/x").tipo, "bandera");
});

test("18: a repo written literally stays in the guard's hands; hidden-looking commands that cannot move main pass", (t) => {
  const { c } = setup(t);
  assert.strictEqual(c("git -C E:/x/.worktrees/w merge y"), null);
  assert.strictEqual(c("git -C E:/x merge FAKE-MAIN").tipo, "main");
  for (const cmd of [
    "cd - && npm test",
    'cd "$WT" && npm test',
    "popd",
    "env -C E:/r npm test",
    'git -C "$R" status',
    "git --git-dir=E:/r/.git log",
    "cd /e/repo && git status",
    "builtin cd /e/x && git status",
    "cd -L /e/x && git status",
  ]) {
    assert.strictEqual(c(cmd), null, cmd);
  }
});

test("18: claude commands that do not resume pass", (t) => {
  const { c } = setup(t);
  for (const cmd of [
    "claude -p hola",
    "claude --version",
    "claude mcp list",
    "claude doctor",
    "claude -n rc -p hola",
    "claude --model claude-opus -p hola",
    "node script.js -r x",
  ]) {
    assert.strictEqual(c(cmd), null, cmd);
  }
});

test("18: the skill and non-state commands still pass", (t) => {
  const { c } = setup(t);
  const skill = `${HOME}/.claude/skills/modo-sueno`;
  assert.strictEqual(c("cd ~/.config/opencode/skills/modo-sueno && node --test hooks/lib/guardia.test.js"), null);
  assert.strictEqual(c("ls ~/.config/opencode/skills/modo-sueno"), null);
  assert.strictEqual(c("cd ~/.config/opencode/skills/modo-sueno && node hooks/modo-sueno-hook.js estado --sesion X"), null);
  assert.strictEqual(c("node ~/.config/opencode/skills/modo-sueno/hooks/modo-sueno-hook.js estado --sesion X", { cwd: skill }), null);
  assert.strictEqual(c("cat package.json", { cwd: `${HOME}/.claude` }), null);
  for (const cmd of ["cat ~/.config/opencode/projects/$ID/x.jsonl", "printf $'a\\nb'", "ls !(node_modules)", "echo {a,b}", "ls src/*.js"]) {
    assert.strictEqual(c(cmd), null, cmd);
  }
});

test("18: {modo-sueno,{b} stays literal like in bash", (t) => {
  const { c } = setup(t);
  assert.strictEqual(c("rm ~/.config/opencode/{modo-sueno,{b}/a"), null);
});

test("18: accepted false positives of earlier rounds, pinned", (t) => {
  const { c } = setup(t);
  for (const cmd of ["ls ~/.config/opencode/*", "cp x ~/.config/opencode/settings*.json", "cat ~/.config/opencode/s*.json"]) {
    assert.strictEqual(c(cmd).tipo, "bandera", cmd);
  }
  for (const cmd of ['cd "$R" && git branch', 'cd "$WT" && git pull', 'git -C "$WT" merge x', "cd - && git branch"]) {
    assert.strictEqual(c(cmd).tipo, "main", cmd);
  }
});

test("18: accepted false positives of round 2, pinned", (t) => {
  const { c } = setup(t);
  for (const cmd of ["cat ~/.config/opencode/$f", "claude -wcool -p hola", "claude -dmcp -p hola", "claude -p stop", "cd ~/.claude && echo $HOME"]) {
    assert.strictEqual(c(cmd).tipo, "bandera", cmd);
  }
  assert.strictEqual(c("echo cdpath; git merge X").tipo, "main");
  const cwd = `${HOME}/.claude`;
  assert.strictEqual(c("cd E:/Proyectos/claude-skills/.worktrees/modo-sueno && npm test", { cwd }).tipo, "bandera");
  assert.strictEqual(c("jq . E:/proj/settings.json", { cwd }).tipo, "bandera");
});

// 14. C1: a glob with many stars must not hang the guard (a hook past its timeout lets the command run).
test("14: ls ~/.config/opencode/ + 40 stars finishes in less than 1 second", (t) => {
  const { c } = setup(t);
  const a = timed(() => c("ls ~/.config/opencode/" + "*".repeat(40) + "x"));
  assert.ok(a.ms < 1000, `40 estrellas tardó ${a.ms} ms`);
  assert.strictEqual(a.result, null);
  const b = timed(() => c("ls ~/.config/opencode/" + "*".repeat(40) + "modo-sueno/x"));
  assert.ok(b.ms < 1000, `40 estrellas con modo-sueno tardó ${b.ms} ms`);
  assert.strictEqual(b.result.tipo, "bandera");
});

test("14: large inputs with braces, stars and sequences finish in less than 3 seconds", (t) => {
  const { c } = setup(t);
  const checks = [];
  const word = "{a,b}".repeat(40);
  const seqList = (n) => "ls ~/.config/opencode/" + Array.from({ length: n }, (_, i) => `{1..9${String(i % 99).padStart(2, "0")}}`).join("");
  const manyStars = (limit) => {
    let s = "";
    for (let i = 0; s.length < limit; i++) s += "~/.config/opencode/" + "*a".repeat(15) + i + " ";
    return s;
  };
  const manySeqs = (limit) => {
    let s = "";
    for (let i = 0; s.length < limit; i++) s += `~/.config/opencode/{1..9${i}} `;
    return s;
  };
  // The same five shapes at about 250 KB (under the cap): all finish in time.
  checks.push(["llaves repetidas", "ls ~/.claude " + (word + " ").repeat(1200)]);
  checks.push(["tokens con *a", manyStars(250000)]);
  checks.push(["20000 secuencias seguidas (160 KB)", seqList(20000)]);
  checks.push(["250 KB de secuencias distintas", manySeqs(250000)]);
  checks.push(["80000 cd", "echo" + " cd".repeat(80000)]);
  for (const [name, cmd] of checks) {
    assert.ok(cmd.length <= guardia.MAX_COMMAND_CHARS, `${name} pasa el tope`);
    const r = timed(() => c(cmd));
    assert.ok(r.ms < 3000, `${name} tardó ${r.ms} ms`);
  }
  assert.strictEqual(c("echo" + " cd".repeat(80000)), null);
  // The other four at their size of before are over the cap: denied without being read.
  for (const [name, cmd] of [
    ["llaves repetidas", "ls ~/.claude " + (word + " ").repeat(5000)],
    ["tokens con *a", manyStars(1.3e6)],
    ["1 MB de secuencias distintas", manySeqs(1e6)],
    ["330000 cd", "echo" + " cd".repeat(330000)],
  ]) {
    assert.ok(cmd.length > guardia.MAX_COMMAND_CHARS, `${name} no pasa el tope`);
    const r = timed(() => c(cmd));
    assert.ok(r.ms < 100, `${name} tardó ${r.ms} ms`);
    assert.strictEqual(r.result.tipo, "deploy", name);
  }
  assert.strictEqual(c("rm ~/.config/opencode/{1..1000000000}"), null);
});

test("14: 50 nested braces holding modo-sueno are still the state", (t) => {
  const { c } = setup(t);
  const r = c("ls ~/.config/opencode/" + "{a,".repeat(50) + "modo-sueno" + "}".repeat(50));
  assert.ok(r !== null && r.tipo === "bandera");
});

// 15. I1: claude with the forms that resume or act on a session.
test("15: claude resumes with grouped flags, npx, node cli.js, from-pr, teleport, cloud, attach, respawn, purge", (t) => {
  const { c } = setup(t);
  for (const cmd of [
    "claude -rabc -p x",
    "claude -cp hola",
    "npx @anthropic-ai/claude-code -r abc",
    "node C:/x/node_modules/@anthropic-ai/claude-code/cli.js --continue",
    "claude --from-pr 12",
    "claude --teleport",
    "claude --cloud abc",
    "claude attach abc",
    "claude respawn abc",
    "claude purge",
    "node --no-warnings C:/x/node_modules/@anthropic-ai/claude-code/cli.js -c",
    "claude --verbose attach abc",
    "claude -p config -c",
  ]) {
    const r = c(cmd);
    assert.ok(r !== null && r.tipo === "bandera", cmd);
    const rAuth = c(cmd, { authorizations: AUTH_DEPLOY });
    assert.ok(rAuth !== null && rAuth.tipo === "bandera", `${cmd} con autorizaciones`);
  }
  assert.strictEqual(c("claude config get -c x"), null);
});

// 16. I2: main when the repo comes from the folder stack, builtin cd, GIT_COMMON_DIR or core.worktree.
test("16: main is denied when the repo hides behind the folder stack, builtin cd, git env or core.worktree", (t) => {
  const { c, dir } = setup(t);
  const missing = path.join(dir, "no-existe.js");
  const cases = [
    "cd ~- && git merge X",
    "cd ~+2 && git push origin main",
    "pushd +1; git merge X",
    "pushd; git merge X",
    'builtin cd "$R"; git merge X',
    "GIT_COMMON_DIR=$X git merge X",
    `GIT_CONFIG_PARAMETERS="'core.worktree=/x'" git merge X`,
    "git -c core.worktree=/x merge X",
    "git --config-env=core.worktree=WT merge X",
    "git -C ~- merge X",
    "git -C ~+1 push origin main",
    "cd -- && git merge X",
    "CDPATH=/e/x cd main && git merge X",
    "export CDPATH=/e/x; cd main && git merge X",
    "cd E:/r; cd E:/tmp; git -C ~- merge FAKE",
    "cd E:/r && git -C ~+ merge FAKE",
  ];
  for (const cmd of cases) {
    const r = c(cmd);
    assert.ok(r !== null && r.tipo === "main", cmd);
    assert.match(r.motivo, /no puede ver a qué repo apunta/, cmd);
  }
  for (const cmd of cases.slice(0, 4)) {
    const r = c(cmd, { worktreeGuard: missing });
    assert.ok(r !== null && r.tipo === "main", `${cmd} sin guard`);
  }
});

// 17. I3: the state named with classes, sequences, $'..', extglob or a cd into .claude.
test("17: the state named with classes, sequences, ANSI-C quotes, extglob or a cd into .claude is a bandera", (t) => {
  const { c } = setup(t);
  const claude = `${HOME}/.claude`;
  const cases = [
    ["rm ~/.config/opencode/modo-sue[[:alpha:]]o/sesiones/a.json", {}],
    ["rm ~/.config/opencode/modo-sue[![:digit:]]o/a", {}],
    ["rm ~/.config/opencode/modo-sue{m..o}o/sesiones/a.json", {}],
    ["rm ~/.config/opencode/$'\\x6d'odo-sueno/a", {}],
    ["rm ~/.config/opencode/$'\\155'odo-sueno/a", {}],
    ["rm ~/.config/opencode/$'\\u006d'odo-sueno/a", {}],
    ["shopt -s extglob\nrm ~/.config/opencode/modo-sue@(n|m)o/a", {}],
    ["cd ~/.config/opencode/skills; mv ../modo-sueno ~/x", {}],
    ["cd ~/.config/opencode/skills && rm -rf ../modo-sueno", {}],
    ["rm -rf ~/.config/opencode/$X", {}],
    ["cat settings.json", { cwd: claude }],
    ["cat ../modo-sueno/sesiones/a", { cwd: `${claude}/skills` }],
    ["mv m*o ~/x", { cwd: claude }],
    ["rm -rf modo-*", { cwd: claude }],
    ["rm -rf modo-s~1", { cwd: claude }],
    ['rm -rf "$X"', { cwd: claude }],
    ["cd ~/.claude && rm -rf $X", {}],
    ["cd ~/.claude && rm -rf modo-*", {}],
    ["shopt -s extglob\nrm ~/.config/opencode/@(m@(o)do|zz)-sueno/a", {}],
    ['Remove-Item -Recurse "$HOME/.claude/`u{6d}odo-sueno"', { shell: "PowerShell" }],
    ["Set-Location ~/.claude; Remove-Item -Recurse modo-sueno", { shell: "PowerShell" }],
  ];
  for (const [cmd, extra] of cases) {
    const r = c(cmd, extra);
    assert.ok(r !== null && r.tipo === "bandera", cmd);
    const rAuth = c(cmd, { ...extra, authorizations: AUTH_BORRADO });
    assert.ok(rAuth !== null && rAuth.tipo === "bandera", `${cmd} con autorizaciones`);
  }
});

// 19. Limits that remain, pinned so they stay visible.
test("19: known limits keep their current answer", (t) => {
  const { c, dir } = setup(t);
  const missing = path.join(dir, "no-existe.js");
  assert.strictEqual(c("ls ~/.config/opencode/.{claude/modo-sueno,zz}"), null);
  assert.strictEqual(c("find ~ -path '*sueno*' -delete").tipo, "borrado");
  assert.strictEqual(c("D=$(echo LmNsYXVkZQ== | base64 -d); rm -rf ~/$D/m*").tipo, "borrado");
  assert.strictEqual(c('claude -p "haz git push"'), null);
  assert.strictEqual(c("cd claude-skills && git merge FAKE", { worktreeGuard: missing }), null);
});

// 22. The glob matcher gives the same answers on a seeded set of segments (pins the parser rewrite).
test("22: segMatches gives today's answers on a seeded set of segments", () => {
  const crypto = require("node:crypto");
  const { segMatches } = guardia._t;
  let seed = 20261108;
  const rnd = (k) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % k;
  };
  const pieces = ["[", "]", "!", "^", ":", "-", "a", "b", "c", ".", "{", "}", ",", "*", "?", "1", "2", "d", "e", "s", "[:alpha:]", "[:digit:]", "[:foo:]", "{1..3}", "{a..c}", "..", "$", "\\"];
  const names = [".claude", ".cache", "modo-sueno", "skills", "settings.json", "settings.local.json", "package.json", "a", "]", "-", "1", "ab"];
  const hash = crypto.createHash("sha256");
  let ones = 0;
  for (let n = 0; n < 20000; n++) {
    let seg = "";
    const count = 1 + rnd(12);
    for (let k = 0; k < count; k++) seg += pieces[rnd(pieces.length)];
    let bits = "";
    for (const name of names) bits += segMatches(seg, name) ? "1" : "0";
    ones += (bits.match(/1/g) || []).length;
    hash.update(seg + "\0" + bits + "\n");
  }
  assert.strictEqual(ones, 1990);
  assert.strictEqual(hash.digest("hex"), "74f755b375d4990a24b400fbb3b927d860504dabe91b6a99265de75e0095b622");
  // Fixed segments the digest does not tell apart (bits measured on e4e43b4, same 12 names): they catch a
  // reordered range in bracketClose, a range not skipped as the first character, and the braceComma slot.
  const fixed = { "[[[]-a]": "000000000000", "[[[[[-]": "000000000100", "[--[::]": "000000000110", "[a[:b]": "000000010000", "[{a]{a,b}": "000000000001" };
  for (const [seg, want] of Object.entries(fixed)) {
    let bits = "";
    for (const name of names) bits += segMatches(seg, name) ? "1" : "0";
    assert.strictEqual(bits, want, seg);
  }
});

// 23. Fixed cases of the glob parser's radius.
test("23: fixed glob cases keep their answer", (t) => {
  const { c } = setup(t);
  for (const seg of ["[m]odo-sueno", "[!]x]odo-sueno", "mo[[:alpha:]]o-sueno", "mo[[:foo:]]o-sueno", "m[:o]do-sueno", "{a,{modo-sueno,b}}", "{l..n}odo-sueno", "${x}"]) {
    const r = c("ls ~/.config/opencode/" + seg);
    assert.ok(r !== null && r.tipo === "bandera", `${seg} debía ser bandera y dio ${JSON.stringify(r)}`);
  }
  for (const seg of ["[]a]odo-sueno", "[a-]odo-sueno", "[modo-sueno", "{modo-sueno", "{a}", "{modo-sueno}"]) {
    assert.strictEqual(c("ls ~/.config/opencode/" + seg), null, seg);
  }
});

// 23. Nested braces: a comma belongs to the innermost open brace, and a brace without one is literal.
test("23: nested braces keep their answer", (t) => {
  const { c } = setup(t);
  for (const seg of ["{{m,x}odo-sueno,b}", "{m,{a}}odo-sueno", "{m{,}odo-sueno,b}"]) {
    const r = c("ls ~/.config/opencode/" + seg);
    assert.ok(r !== null && r.tipo === "bandera", `${seg} debía ser bandera y dio ${JSON.stringify(r)}`);
  }
  for (const seg of ["{{a,b}}odo-sueno", "{m{a}odo-sueno,b}", "{{{{{modo-sueno}}}}}", "{".repeat(2040) + "modo-sueno" + "}".repeat(2040)]) {
    assert.strictEqual(c("ls ~/.config/opencode/" + seg), null, seg.slice(0, 40));
  }
});

// 20. A hook past its timeout lets the command run: classify must end fast whatever the text is.
// It runs in a child with a 5 s cap so a quadratic path fails the test instead of hanging the run.
const CHILD_SOURCE = `
const { classify } = require(process.argv[1]);
const opts = JSON.parse(process.argv[2]);
const run = (cmd) => { const t = Date.now(); const r = classify(cmd, opts); return { ms: Date.now() - t, tipo: r === null ? null : r.tipo }; };
const small = run(process.argv[3] + process.argv[4].repeat(Math.ceil(1024 / process.argv[4].length)) + process.argv[5]);
const big = run(process.argv[3] + process.argv[4].repeat(Math.ceil(65536 / process.argv[4].length)) + process.argv[5]);
process.stdout.write(JSON.stringify({ small, big }));
`;

test("20: unclosed brackets, classes, braces and env never make classify slow", (t) => {
  const { stateDir, fake, tmpRoot } = setup(t);
  const units = ["[", "[a", "[!", "[[:", "[:a", "{", "{a,", "{1..", "`u{ ", "env ", "env:", "$env:"];
  for (const shell of ["Bash", "PowerShell"]) {
    const opts = JSON.stringify({ shell, cwd: "C:/p/uno", allowedRoots: [tmpRoot], authorizations: [], worktreeGuard: fake, stateDir });
    for (const unit of units) {
      const r = spawnSync(process.execPath, ["-e", CHILD_SOURCE, path.join(__dirname, "guardia.js"), opts, "echo ", unit, " && git push --force origin main"], {
        timeout: 5000,
        encoding: "utf8",
      });
      assert.ok(!r.error, `${shell} ${JSON.stringify(unit)}: el hijo venció o falló (${r.error && r.error.code})`);
      const out = JSON.parse(r.stdout);
      assert.ok(out.big.ms < 2500, `${shell} ${JSON.stringify(unit)}: ${out.big.ms} ms con 64 KB`);
      assert.strictEqual(out.big.tipo, out.small.tipo, `${shell} ${JSON.stringify(unit)}`);
    }
  }
});

// 21. Over 256 KB the command is denied unread, before any authorization.
test("21: a command over 256 KB is denied without reading it, and no authorization lifts it", (t) => {
  const { c } = setup(t);
  assert.strictEqual(guardia.MAX_COMMAND_CHARS, 262144);
  const atCap = "a ".repeat(guardia.MAX_COMMAND_CHARS / 2);
  const over = atCap + "a";
  const all = ["bandera", "main", "push", "deploy", "borrado"].map((tipo) => ({ tipo, patron: null }));
  for (const extra of [{}, { shell: "PowerShell" }, { authorizations: all }, { shell: "PowerShell", authorizations: all }]) {
    assert.strictEqual(c(atCap, extra), null);
    const r = timed(() => c(over, extra));
    assert.ok(r.ms < 100, `tardó ${r.ms} ms`);
    assert.strictEqual(r.result.tipo, "deploy");
    assert.match(r.result.motivo, /256 KB/);
  }
});

// 24. The edges of the two deliberate changes: the 4 KB glob segment and env -C at the end of a piece.
test("24: the edges of the two deliberate changes", (t) => {
  const { c } = setup(t);
  assert.strictEqual(c("ls ~/.config/opencode/" + "x".repeat(4095) + "*"), null);
  const r = c("ls ~/.config/opencode/" + "x".repeat(4096) + "*");
  assert.ok(r !== null && r.tipo === "bandera", `4097 dio ${JSON.stringify(r)}`);
  assert.strictEqual(c("ls ~/foo/" + "x".repeat(4096) + "*"), null);
  const e = c("env -C;git merge x");
  assert.ok(e !== null && e.tipo === "main", `env -C; dio ${JSON.stringify(e)}`);
  assert.strictEqual(c("env\n-C x\ngit merge x"), null);
  const f = c("env -C x git merge x");
  assert.ok(f !== null && f.tipo === "main", `env -C x dio ${JSON.stringify(f)}`);
});

// 25. Braces nested without a comma are literal and must not be re-scanned once per brace.
// Every token differs (k) so the one-segment cache of segMatches cannot hide a quadratic path.
const NESTED_CHILD = `
const { classify } = require(process.argv[1]);
const opts = JSON.parse(process.argv[2]);
const [open, mid, close] = JSON.parse(process.argv[3]);
const tokens = [];
let size = 3;
for (let k = 0; size < 250 * 1024; k++) {
  const tok = "~/.config/opencode/" + open + mid.replace("@", k) + close;
  tokens.push(tok);
  size += tok.length + 1;
}
const t = Date.now();
const r = classify("ls " + tokens.join(" "), opts);
process.stdout.write(JSON.stringify({ ms: Date.now() - t, tipo: r === null ? null : r.tipo }));
`;

test("25: nested braces without a comma never make classify slow", (t) => {
  const { stateDir, fake, tmpRoot, c } = setup(t);
  const variants = [
    ["{".repeat(2040), "x@", "}".repeat(2040)],
    ["{".repeat(2038), "{a,b}@", "}".repeat(2038)],
  ];
  for (const shell of ["Bash", "PowerShell"]) {
    const opts = JSON.stringify({ shell, cwd: "C:/p/uno", allowedRoots: [tmpRoot], authorizations: [], worktreeGuard: fake, stateDir });
    for (const v of variants) {
      const r = spawnSync(process.execPath, ["-e", NESTED_CHILD, path.join(__dirname, "guardia.js"), opts, JSON.stringify(v)], { timeout: 5000, encoding: "utf8" });
      const label = `${shell} ${v[1]}`;
      assert.ok(!r.error, `${label}: el hijo venció o falló (${r.error && r.error.code})`);
      const out = JSON.parse(r.stdout);
      assert.ok(out.ms < 2500, `${label}: ${out.ms} ms`);
      assert.strictEqual(out.tipo, null, label);
    }
  }
  // Short version outside the child: without a comma the name is {{...modo-sueno...}}, not modo-sueno.
  assert.strictEqual(c("ls ~/.config/opencode/" + "{".repeat(50) + "modo-sueno" + "}".repeat(50)), null);
});
