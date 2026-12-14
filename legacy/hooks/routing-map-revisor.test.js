#!/usr/bin/env node
// Acceptance tests: the ROUTING table of routing-map.js must route spec writing
// and plan review to /revisor, right after the brainstorming line, in both modes.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { buildMap } = require("./routing-map.js");

const SPEC_LINE =
  "- writing a spec (after brainstorming) ....... /revisor redactar, then /revisor: one pass, answers applied by script";
const PLAN_LINE =
  "- plan written from a reviewed spec .......... /revisor plan (check-cobertura.mjs) before the user approves it";
const MODES = ["hermes", "clasico"];

function linesOf(mode) {
  return buildMap({ mode, source: "file" })
    .split("\n")
    .map((l) => l.replace(/\r$/, ""));
}

test("hermes map contains the exact 'writing a spec' line", () => {
  assert.ok(linesOf("hermes").includes(SPEC_LINE));
});

test("clasico map contains the exact 'plan written from a reviewed spec' line", () => {
  assert.ok(linesOf("clasico").includes(PLAN_LINE));
});

test("tool column starts at index 47 for the new lines and brainstorming", () => {
  for (const mode of MODES) {
    const lines = linesOf(mode);
    const brainstorm = lines.find((l) => l.includes("superpowers:brainstorming"));
    assert.ok(brainstorm, `${mode}: brainstorming line missing`);
    assert.equal(brainstorm.indexOf("superpowers:brainstorming"), 47);
    for (const expected of [SPEC_LINE, PLAN_LINE]) {
      const line = lines.find((l) => l === expected);
      assert.ok(line, `${mode}: line missing: ${expected}`);
      assert.equal(line.indexOf("/revisor"), 47);
    }
  }
});

test("new lines sit right after brainstorming and before systematic-debugging", () => {
  for (const mode of MODES) {
    const lines = linesOf(mode);
    const brainstorm = lines.findIndex((l) => l.includes("superpowers:brainstorming"));
    const debugging = lines.findIndex((l) => l.includes("superpowers:systematic-debugging"));
    const spec = lines.indexOf(SPEC_LINE);
    const plan = lines.indexOf(PLAN_LINE);
    assert.ok(brainstorm >= 0 && debugging >= 0, `${mode}: anchor lines missing`);
    assert.equal(spec, brainstorm + 1);
    assert.equal(plan, brainstorm + 2);
    assert.ok(spec < debugging && plan < debugging);
  }
});
