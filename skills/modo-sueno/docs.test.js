// Tests for the modo-sueno docs phase: SKILL.md, the skill README and the
// root README must agree on the CLI, the hook events and the install guide.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const skillPath = path.join(__dirname, "SKILL.md");
const readmePath = path.join(__dirname, "README.md");
const rootReadmePath = path.join(__dirname, "..", "README.md");

function read(file) {
  // Normalize line endings: the repo has core.autocrlf=true, so a checkout of main puts the
  // .md files on disk with CRLF and the checks below would report a doc that is fine as red.
  return fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
}

function lines(text) {
  return text.split(/\r?\n/);
}

// The frontmatter checks of test 1, kept in one function so the CRLF test at the end can run
// exactly the same assertions on a copy of SKILL.md written with \r\n.
function assertFrontmatter(text) {
  assert.ok(text.startsWith("---\n"), "SKILL.md must start with a '---' frontmatter line");
  const end = text.indexOf("\n---", 4);
  assert.ok(end !== -1, "the frontmatter must close with a '---' line");
  const fm = text.slice(0, end + 1);
  assert.match(fm, /^name: modo-sueno$/m, 'frontmatter must contain "name: modo-sueno"');
  const desc = fm.match(/^description: (.+)$/m);
  assert.ok(desc, 'frontmatter must contain a "description:" line');
  assert.ok(desc[1].includes("modo sueño"), "the description must contain 'modo sue\u00f1o'");
}

test("SKILL.md opens with a frontmatter naming the skill and describing modo sueno", () => {
  assertFrontmatter(read(skillPath));
});

test("SKILL.md carries the CLI, ledger and decision-process strings", () => {
  const text = read(skillPath);
  const needles = [
    "${CLAUDE_SESSION_ID}",
    "${CLAUDE_SKILL_DIR}/hooks/modo-sueno-hook.js",
    "prender --sesion",
    "estado --sesion",
    "apaga el modo sue\u00f1o",
    "- Fase <N>: pas\u00f3",
    "- Fase <N>: cola",
    "- Fase <N>: descartada",
    "- Cierre: hecho",
    "esperando",
    "escalable",
    "eficiente",
    "funcional",
    "C\u00f3mo revertir",
    "autorizo",
    "mem_context",
    "CronList",
    "info/exclude",
    "run_in_background",
  ];
  for (const needle of needles) {
    assert.ok(text.includes(needle), `SKILL.md must contain: ${needle}`);
  }
});

test("the skill README documents the five hook events, the matcher, config and install", () => {
  const text = read(readmePath);
  const needles = [
    "SessionStart",
    "UserPromptSubmit",
    "PreToolUse",
    "PermissionRequest",
    "Stop",
    "Bash|PowerShell|AskUserQuestion|Write|Edit|NotebookEdit|CronCreate|ScheduleWakeup|RemoteTrigger|mcp__.*",
    "MODO_SUENO_DIR",
    "MODO_SUENO_WORKTREE_GUARD",
    "MODO_SUENO_TOPE_STOP",
    "New-Item -ItemType Junction",
    "node --test",
    "info/exclude",
    "CronCreate",
  ];
  for (const needle of needles) {
    assert.ok(text.includes(needle), `README.md must contain: ${needle}`);
  }
});

// Every fenced ```json block of the README must parse once the placeholder of the merge
// example is replaced by an object. Returns the blocks in document order.
function jsonBlocks(text) {
  const blocks = [];
  const fence = /```json\n([\s\S]*?)\n```/g;
  let m;
  while ((m = fence.exec(text)) !== null) blocks.push(m[1]);
  return blocks;
}

function parseable(block) {
  return block.replaceAll("<tu hook existente>", "{}");
}

test("the install README explains how to merge the blocks without erasing existing hooks", () => {
  const text = read(readmePath);

  // Point 1 of the install step: the block joins the existing array, a repeated key wins.
  assert.ok(text.includes("un elemento más"), "README.md must say the object joins the existing array as 'un elemento más'");
  assert.ok(text.includes("pisa"), "README.md must warn that a repeated JSON key 'pisa' (overwrites) the one you had");

  // Every json block must be valid json (the merge example with its marker stubbed out).
  const blocks = jsonBlocks(text);
  assert.ok(blocks.length >= 2, "the install step needs the reference block plus at least one merge example");
  for (const block of blocks) JSON.parse(parseable(block));

  // The reference block is the json block that carries PermissionRequest: exactly one.
  const reference = blocks.filter((b) => b.includes("PermissionRequest"));
  assert.strictEqual(reference.length, 1, "exactly one json block may be the five-event reference");
  const hooks = JSON.parse(parseable(reference[0])).hooks;
  assert.deepStrictEqual(Object.keys(hooks).sort(), [
    "PermissionRequest",
    "PreToolUse",
    "SessionStart",
    "Stop",
    "UserPromptSubmit",
  ]);
  assert.strictEqual(hooks.PreToolUse[0].matcher, "Bash|PowerShell|AskUserQuestion|Write|Edit|NotebookEdit|CronCreate|ScheduleWakeup|RemoteTrigger|mcp__.*");
});

test("root README links the skill and installs it in the junction loop", () => {
  const text = read(rootReadmePath);
  const row = lines(text).find((l) => l.includes("](modo-sueno/SKILL.md)"));
  assert.ok(row, "root README must have a table row linking modo-sueno/SKILL.md");
  assert.ok(row.startsWith("| [modo-sueno]"), "the row must start with '| [modo-sueno]'");
  const loop = lines(text).find((l) => l.includes("foreach ($s in"));
  assert.ok(loop && loop.includes("'modo-sueno'"), "the foreach list must include 'modo-sueno'");
  // Must keep working: the other skills keep their row and stay in the loop.
  for (const s of ["security-hardening", "pausa-segura", "relevo", "laboratorio"]) {
    assert.ok(text.includes(`](${s}/SKILL.md)`), `root README must keep the ${s} row`);
    assert.ok(loop.includes(`'${s}'`), `the foreach list must keep '${s}'`);
  }
});

test("read() normalizes CRLF so a checkout with autocrlf is not a false failure", () => {
  // The repo has core.autocrlf=true and no .gitattributes, so on a checkout of main the .md
  // files land on disk with CRLF. The doc checks must pass there too, not only here.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sueno-docs-"));
  try {
    const crlfPath = path.join(dir, "SKILL.md");
    fs.writeFileSync(crlfPath, read(skillPath).replace(/\n/g, "\r\n"));
    assert.ok(fs.readFileSync(crlfPath, "utf8").startsWith("---\r\n"), "the temp copy must really be CRLF");
    assertFrontmatter(read(crlfPath));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Phase 8, attempt 4: the limits and the rules of this attempt are written down.
test("the README and SKILL.md document the attempt 4 rules and limits", () => {
  const readme = read(readmePath);
  for (const needle of [
    "onFailure",
    "claude -p",
    "[SYSTEM NOTIFICATION - NOT USER INPUT]",
    "pasted_content",
    "último `prender`",
    "primeros 4 KB",
    "CDPATH",
  ]) {
    assert.ok(readme.includes(needle), `README.md must contain: ${needle}`);
  }
  const skill = read(skillPath);
  for (const needle of ["git -C <ruta literal>", "último `prender`", "GIT_COMMON_DIR"]) {
    assert.ok(skill.includes(needle), `SKILL.md must contain: ${needle}`);
  }
});

// Phase 8, attempt 5: the frame, the caps and the deliberate gaps are written down, and the false
// promise about the guard staying linear is gone.
test("the README documents the attempt 5 limits", () => {
  const readme = read(readmePath);
  for (const needle of [
    "256 KB",
    "2 MiB",
    "ilegible",
    "browser_run_code_unsafe",
    "GLOBALROOT",
    "CLAUDE~1",
    "ide_selection",
    "lock atascado",
    "descuidos del modelo",
    "64 caracteres",
    "se reescriba sin la ruta",
    "mensajes.test.js",
    "onFailure",
  ]) {
    assert.ok(readme.includes(needle), `README.md must contain: ${needle}`);
  }
  assert.ok(!readme.includes("la guardia se mantiene lineal"), "README.md must not promise a linear guard");
});
