// Contract of the clasico harness: /clasico-fase replaces superpowers:subagent-driven-development.
// That skill's implementer prompt told the subagent to run tests while iterating and the full
// suite before committing, which fought the run-once rule. These tests pin the replacement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const path = rel => fileURLToPath(new URL(rel, import.meta.url));
const read = rel => readFileSync(path(rel), "utf8");
const norm = s => s.replace(/\s+/g, " ");

const COMMAND = "../../commands/clasico-fase.md";
const CONTRACT = "../../docs/contrato-implementador.md";

test("the command and the implementer contract exist", () => {
  assert.ok(existsSync(path(COMMAND)), "commands/clasico-fase.md is missing");
  assert.ok(existsSync(path(CONTRACT)), "docs/contrato-implementador.md is missing");
});

test("/clasico-fase runs on opus and never loads the superpowers loop", () => {
  const raw = read(COMMAND);
  assert.match(raw, /^---[\s\S]*?\nmodel: opus\n[\s\S]*?---/);
  const text = norm(raw);
  assert.ok(text.includes("Never invoke `superpowers:subagent-driven-development`"));
  assert.ok(!/Skill\(?\s*superpowers:subagent-driven-development/.test(text));
});

test("/clasico-fase hands every implementer the contract and the phase brief", () => {
  const text = norm(read(COMMAND));
  assert.ok(text.includes("~/.claude/docs/contrato-implementador.md"));
  assert.ok(text.includes("fase-N-brief.md"));
  assert.ok(text.includes("the phase's `Modelo`"));
});

test("/clasico-fase: handoff, next phase in the same turn, review and fixes in the background", () => {
  const text = norm(read(COMMAND));
  for (const needle of [
    "acceptance file did not change after its red commit",
    "dispatch the next phase in the same turn",
    "run_in_background: true",
    "fix lane",
    "~/.claude/docs/contrato-arreglo.md",
    "section 11 of `~/.claude/commands/ragnar-fase.md`",
  ]) assert.ok(text.includes(needle), `missing: ${needle}`);
});

test("the implementer contract: tests first and red, then implement, then run once", () => {
  const text = norm(read(CONTRACT));
  for (const needle of [
    "Write the acceptance test file first",
    "test(fase-N): acceptance tests",
    "Run no test while you implement",
    "run the acceptance file once",
    "Never edit the acceptance file after its red commit",
    "Never report HECHO with a red",
    "Never the full suite",
    "Do not dispatch subagents",
    "overrides",
  ]) assert.ok(text.includes(needle), `missing: ${needle}`);
});

test("the manual, /plan-fases and /harness route clasico to /clasico-fase", () => {
  const planning = norm(read("../../docs/planning-and-execution.md"));
  assert.ok(planning.includes("**`clasico`:** `/clasico-fase"));
  assert.ok(planning.includes("`clasico` → `/clasico-fase`"));
  assert.ok(!planning.includes("`clasico` → `superpowers:subagent-driven-development`"));
  assert.ok(norm(read("../../commands/plan-fases.md")).includes("and in `clasico` `/clasico-fase <scratchpad>/plan-<slug>.md`"));
  assert.ok(norm(read("../../commands/harness.md")).includes("- `clasico` — `/clasico-fase`"));
});
