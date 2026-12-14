#!/usr/bin/env node
// Tests for fix-round-rules.js — a fix dispatch must carry the fix-contract header, a
// "## Must keep working" section and a "Plan revisado: aprobado" line (in the body or
// inside a named .md brief).
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { isFixDispatch, fixRoundViolation } = require("./fix-round-rules.js");

const HEADER = (sev = "C=0 I=1 M=2") =>
  "Contrato: ~/.claude/docs/contrato-arreglo.md\nSeveridades: " + sev + "\nPlan revisado: aprobado (test)\n\n";
const MUST = "## Must keep working\n- a second batch starts at 0\n";
const agent = (description, prompt, extra = {}) =>
  ({ toolName: "Agent", input: { description, prompt, ...extra } });

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log("  PASS  " + name); }
  catch (e) { fail++; console.log("  FAIL  " + name + "\n        " + e.message); }
};

console.log("\n=== Missing contract ===");
t("1 fix without header is rejected and names the contract", () => {
  assert.match(fixRoundViolation(agent("Fix round 1 Task 3", "x")), /contrato-arreglo\.md/);
});
t("2 Spanish description without header is rejected", () => {
  assert.ok(fixRoundViolation(agent("Arreglos de la ronda 7 del bloque B", "haz esto")));
});
t("5 Contrato line without Severidades is rejected", () => {
  const p = "Contrato: ~/.claude/docs/contrato-arreglo.md\n" + MUST;
  assert.ok(fixRoundViolation(agent("Fix round 1 Task 3", p)));
});
t("6 Severidades without contrato-arreglo.md is rejected", () => {
  assert.ok(fixRoundViolation(agent("Fix round 1 Task 3", "Severidades: C=0 I=1 M=2\n" + MUST)));
});
t("7 jd-fix-agent is a fix whatever the description says", () => {
  assert.ok(fixRoundViolation(agent("Judgment round 2", "x", { subagent_type: "jd-fix-agent" })));
});

console.log("\n=== Valid fix rounds ===");
t("3 header + Must keep working in prompt passes", () => {
  assert.equal(fixRoundViolation(agent("Fix round 1 Task 3", HEADER() + MUST)), null);
});
t("4 Minor-only round passes: severity is never a reason to reject", () => {
  assert.equal(fixRoundViolation(agent("Fix round 1 Task 3", HEADER("C=0 I=0 M=3") + MUST)), null);
});

console.log("\n=== Not a fix ===");
t("8 implementer is not a fix", () => {
  assert.equal(fixRoundViolation(agent("Implement Task 3", "x")), null);
});
t("9 prefix / hotfix / fixtures are not fixes", () => {
  for (const d of ["Implement prefix parser", "Add hotfix notes", "Build fixtures"]) {
    assert.equal(isFixDispatch(agent(d, "x")), false, d);
    assert.equal(fixRoundViolation(agent(d, "x")), null, d);
  }
});

console.log("\n=== SendMessage ===");
const msg = (summary, message) => ({ toolName: "SendMessage", input: { to: "a1", summary, message } });
t("10 SendMessage fix without header is rejected", () => {
  assert.ok(fixRoundViolation(msg("Fix round 2 de A3", "hazlo")));
});
t("11 ordinary SendMessage passes", () => {
  assert.equal(fixRoundViolation(msg("continúa la fase 3", "sigue")), null);
});
t("SendMessage fix with header + scenarios in message passes", () => {
  assert.equal(fixRoundViolation(msg("Fix round 2 de A3", HEADER() + MUST)), null);
});
t("SendMessage detected by first line of message when summary is neutral", () => {
  assert.ok(fixRoundViolation(msg("seguimos", "Arreglos de la ronda 3\nresto")));
});

console.log("\n=== Must keep working ===");
t("12 header without section and without .md paths mentions Must keep working", () => {
  assert.match(fixRoundViolation(agent("Fix round 1 Task 3", HEADER() + "haz el fix")), /Must keep working/);
});
const BS = String.fromCharCode(92); // avoids escaping noise
const slash = p => p.split(BS).join("/");
const TMP = slash(fs.mkdtempSync(path.join(os.tmpdir(), "fixrules-")));
const withSection = TMP + "/brief-ok.md", withoutSection = TMP + "/brief-no.md";
fs.writeFileSync(withSection, "# Brief\n\n" + MUST);
fs.writeFileSync(withoutSection, "# Brief\n\nsolo texto\n");
t("13 named .md brief containing the section passes", () => {
  assert.equal(fixRoundViolation(agent("Fix round 1 Task 3", HEADER() + "Lee " + withSection)), null);
});
t("14 named .md brief without the section is rejected", () => {
  assert.match(fixRoundViolation(agent("Fix round 1 Task 3", HEADER() + "Lee " + withoutSection)), /Must keep working/);
});
t("15 named .md that does not exist is rejected", () => {
  assert.match(fixRoundViolation(agent("Fix round 1 Task 3", HEADER() + "Lee " + TMP + "/nope.md")), /Must keep working/);
});
t("Windows backslash path to a brief is recognized", () => {
  const p = withSection.split("/").join(BS);
  assert.equal(fixRoundViolation(agent("Fix round 1 Task 3", HEADER() + "Lee " + p)), null);
});
t("### heading level also counts", () => {
  assert.equal(fixRoundViolation(agent("Fix round 1 Task 3", HEADER() + "### Must keep working\n- x\n")), null);
});

console.log("\n=== Fails open ===");
t("input null does not throw and allows", () => {
  assert.equal(fixRoundViolation({ toolName: "Agent", input: null }), null);
  assert.equal(isFixDispatch({ toolName: "Agent", input: null }), false);
});
t("non-string prompt does not throw", () => {
  assert.ok(fixRoundViolation({ toolName: "Agent", input: { description: "Fix round 1", prompt: 42 } }));
});

console.log("\n=== Fix round vs the word fix (item A) ===");
t("A1 reviews of a fix round to a live reviewer are not fixes", () => {
  assert.equal(fixRoundViolation(msg("Re-review fix round 2", "mira esto")), null);
});
t("A2 SendMessage fix round and first-line variants still need the header", () => {
  assert.ok(fixRoundViolation(msg("Fix round 2 de A3", "hazlo")));
  assert.ok(fixRoundViolation(msg("seguimos", "Arreglos de la ronda 3\nresto")));
});
t("A3 the word fix alone is not a fix round", () => {
  for (const d of ["Implement F2 fix-round hook", "Fix login bug (task 4 of plan)", "Arreglar el layout"]) {
    assert.equal(isFixDispatch(agent(d, "x")), false, d);
  }
  assert.equal(isFixDispatch(msg("seguimos", "Arregla el import y sigue")), false);
  assert.equal(isFixDispatch(msg("dudas sobre fix-round-rules", "x")), false);
});
t("A4 real fix-round phrasings are fixes", () => {
  for (const d of ["Fixing round 3", "fix_round 2", "Fix review findings Task 3",
    "Arreglar los hallazgos del juez", "Minor wave block B", "Ola de Minor del bloque C"]) {
    assert.equal(isFixDispatch(agent(d, "x")), true, d);
  }
});
t("A5 'Code review of fix round 2' is still a fix and the deny text offers 'Review:'", () => {
  const reason = fixRoundViolation(agent("Code review of fix round 2", "x"));
  assert.ok(reason);
  assert.ok(reason.includes("'Review:'"));
});
t("A6 both deny messages offer 'Review:'", () => {
  assert.ok(fixRoundViolation(agent("Fix round 1 Task 3", HEADER() + "x")).includes("'Review:'"));
});

console.log("\n=== Finding the brief (item B) ===");
const SPACED = TMP + "/Red Kainet x";
fs.mkdirSync(SPACED);
const spacedBrief = SPACED + "/b.md";
fs.writeFileSync(spacedBrief, MUST);
const fixAgent = body => fixRoundViolation(agent("Fix round 1 Task 3", HEADER() + body));
t("B1 path at the end of a sentence passes", () => {
  assert.equal(fixAgent("Lee el brief " + withSection + "."), null);
});
t("B2 quoted path with a space passes", () => {
  assert.equal(fixAgent('Lee "' + spacedBrief + '" ahora'), null);
});
t("B3 Git Bash style /c/ path is normalized", () => {
  const bash = withSection.replace(/^([A-Za-z]):/, (_, d) => "/" + d.toLowerCase());
  assert.ok(bash.startsWith("/"));
  assert.equal(fixAgent("Lee " + bash), null);
});
t("B4 x.mdx is never read as x.md", () => {
  fs.copyFileSync(withSection, withSection + "x");
  assert.ok(fixAgent("Lee " + withSection + "x"));
});
t("B5 heading variants count", () => {
  for (const h of ["## Must keep working:", "   ## Must keep working", "## Must Keep Working"]) {
    assert.equal(fixAgent(h + "\n- a\n"), null, h);
  }
});
t("B6 CRLF brief file counts", () => {
  const crlf = TMP + "/crlf.md";
  fs.writeFileSync(crlf, "# B\r\n\r\n## Must keep working\r\n- a\r\n");
  assert.equal(fixAgent("Lee " + crlf), null);
});
t("B7 prose mentioning the section does not count", () => {
  assert.ok(fixAgent("mira la Must keep working list below"));
  assert.ok(fixAgent("see the Must keep working list below"));
});
t("B8 180 KB of a:/a:/ returns fast", () => {
  const big = "a:/".repeat(60000);
  const start = Date.now();
  const r = fixAgent(big);
  assert.ok(r);
  assert.ok(Date.now() - start < 200, "took " + (Date.now() - start) + " ms");
});

console.log("\n=== Round 2: every shape the old regex found (item A) ===");
const P = withSection;
t("C1 path glued to markup, prefixes and punctuation passes", () => {
  const shapes = [
    "Brief: **" + P + "**", "*" + P + "*", "Brief:" + P, "brief=" + P, "~" + P,
    "(" + P + ")", "`" + P + "`", "'" + P + "'", P + ", y sigue", P + ".",
    P.split("/").join(BS), P.split("/").join(BS) + ".",
  ];
  for (const s of shapes) assert.equal(fixAgent("Lee " + s), null, s);
});
t("C2 Git Bash path also when glued (ver=/c/...)", () => {
  const bash = P.replace(/^([A-Za-z]):/, (_, d) => "/" + d.toLowerCase());
  assert.equal(fixAgent("ver=" + bash), null);
  assert.equal(fixAgent("Lee " + bash + "."), null);
});
t("C3 prose apostrophe does not break a quoted path with a space", () => {
  assert.equal(fixAgent("Here's the brief: \"" + spacedBrief + "\""), null);
  assert.equal(fixAgent("Don't skip it. Brief: `" + spacedBrief + "`"), null);
});
t("C4 the real brief after 49 other backticked .md paths still counts", () => {
  const fakes = Array.from({ length: 49 }, (_, i) => "`" + TMP + "/nope" + i + ".md`").join(" ");
  assert.equal(fixAgent(fakes + " `" + P + "`"), null);
});
t("C4b a bare real brief named first survives 50 backticked paths after it", () => {
  const fakes50 = Array.from({ length: 50 }, (_, i) => "`" + TMP + "/nope" + i + ".md`").join(" ");
  assert.equal(fixAgent("Lee " + P + " y no " + fakes50), null);
});
t("C4c the contract path never takes a cap slot, with backslashes too", () => {
  const fakes = Array.from({ length: 49 }, (_, i) => "`" + TMP + "/nope" + i + ".md`").join(" ");
  const body = "Contrato: C:\\home\\.claude\\docs\\contrato-arreglo.md\n" + fakes + " `" + P + "`";
  assert.equal(fixAgent(body), null);
});
t("C5 urls, .mdx and a drive glued to a letter are never candidates", () => {
  assert.ok(fixAgent("Lee https://a.com/x/y.md"));
  fs.copyFileSync(P, P + "x");
  assert.ok(fixAgent("Lee " + P + "x"));
  assert.ok(fixAgent("Lee x" + P));
});
t("C6 adversarial 180 KB bodies return fast", () => {
  for (const unit of ["a:/", '"', "'a"]) {
    const big = unit.repeat(Math.ceil(180000 / unit.length));
    const start = Date.now();
    fixAgent(big);
    assert.ok(Date.now() - start < 200, JSON.stringify(unit) + " took " + (Date.now() - start) + " ms");
  }
});

console.log("\n=== Round 2: fix-round phrasings (item B) ===");
t("D1 more real phrasings are fixes", () => {
  for (const d of ["Corrige los hallazgos del revisor", "Fix the 3 Important findings Task 3",
    "Apply review fixes Task 3", "Segunda ronda de arreglos", "Ronda de arreglos 2",
    "Arreglos ronda 2 bloque B", "Round 2: fixes for Task 3"]) {
    assert.equal(isFixDispatch(agent(d, "x")), true, d);
  }
});
t("F9-1 FIX_ROUND table", () => {
  const yes = ["Fix confirmed issues round 2", "JD fix agent", "Apply judgment-day fixes",
    "Judgment-day fix agent round 1", "Fix the 3 Important findings Task 3", "Apply review fixes Task 3",
    "Round 2: fixes for Task 3", "Segunda ronda de arreglos", "Ronda de arreglos 2", "Ronda 2 de correcciones",
    "Arreglos ronda 2 bloque B", "Corrige los hallazgos del revisor", "Fix round 1 Task 3",
    "Address the critical findings", "Fix critical issues from the review", "Minor wave part H",
    "Ola de minor del bloque", "Segunda ronda de correcciones", "Tercera ronda de correcciones",
    "Ronda de correcciones 2", "Ronda 2: correcciones F5", "Ronda 2 arreglos F5"];
  const no = ["Apply findings filter", "Apply findings filters", "Implement ronda de correcciones del examen",
    "Round 3: fix-round-rules docs", "Fix issues with login", "Fix critical issues in payment flow",
    "Fix minor issues in the navbar", "Implement F2 fix-round hook", "Fix login bug (task 4 of plan)",
    "Apply theme to findings page", "Round 2 of review", "Arreglar el layout", "Add findings table component",
    "Judgment day round 2: judge the JD fix agent diff", "Update jd-fix-agent.md report format"];
  const red = [];
  for (const d of yes) if (isFixDispatch(agent(d, "x")) !== true) red.push("should be fix: " + d);
  for (const d of no) if (isFixDispatch(agent(d, "x")) !== false) red.push("should not be fix: " + d);
  assert.equal(red.length, 0, red.join(" | "));
});
t("D2 lookalikes are not fixes", () => {
  for (const d of ["Apply theme to findings page", "Round 2 of review"]) {
    assert.equal(isFixDispatch(agent(d, "x")), false, d);
  }
});

console.log("\n=== Round 2: SendMessage (item C) ===");
t("E1 deny text of a SendMessage fix mentions summary", () => {
  assert.ok(fixRoundViolation(msg("Fix round 2 de A3", "hazlo")).includes("summary"));
});
t("E2 M4 ruling: a review summary exempts the message even if line 1 names the round", () => {
  assert.equal(fixRoundViolation(msg("Re-review fix round 1 de Fase 2",
    "Re-revisión acotada a la ronda 1 de arreglos de la Fase 2.")), null);
});

console.log("\n=== F7: Plan revisado ===");
const BASE_HDR = "Contrato: ~/.claude/docs/contrato-arreglo.md\nSeveridades: C=0 I=1 M=2\n\n";
const PLAN = "Plan revisado: aprobado (x)\n";
const fixP = (body, extra) => fixRoundViolation(agent("Fix round 1 Task 3", BASE_HDR + body, extra));
t("F7-1 header + Must keep without Plan revisado is denied and names it", () => {
  assert.match(fixP(MUST), /Plan revisado/);
});
t("F7-2 line in the prompt passes", () => {
  assert.equal(fixP(PLAN + MUST), null);
});
t("F7-3 line only in the named brief is denied, also with CRLF", () => {
  const ok = TMP + "/plan-ok.md", crlf = TMP + "/plan-crlf.md";
  fs.writeFileSync(ok, "# B\n\n" + MUST + PLAN);
  fs.writeFileSync(crlf, "# B\r\n\r\n## Must keep working\r\n- a\r\nPlan revisado: aprobado (x)\r\n");
  assert.match(fixP("Lee " + ok), /Plan revisado/);
  assert.match(fixP("Lee " + crlf), /Plan revisado/);
  assert.equal(fixP(PLAN + "Lee " + crlf), null);
});
t("F7-4 lines that do not approve are denied", () => {
  for (const l of ["Plan revisado: no aprobado", "Plan revisado: pendiente", "Plan revisado: aprobadoX"]) {
    assert.match(fixP(MUST + l + "\n"), /Plan revisado/, l);
  }
});
t("F7-5 up to 3 spaces of indent pass; 4 do not", () => {
  assert.equal(fixP(MUST + "   Plan revisado: aprobado (x)\n"), null);
  assert.ok(fixP(MUST + "    Plan revisado: aprobado (x)\n"));
});
t("F7-6 SendMessage fix: with the three marks passes, without the line is denied", () => {
  assert.equal(fixRoundViolation(msg("Fix round 2 de A3", BASE_HDR + PLAN + MUST)), null);
  assert.match(fixRoundViolation(msg("Fix round 2 de A3", BASE_HDR + MUST)), /Plan revisado/);
});
t("F7-7 jd-fix-agent without the line is denied", () => {
  assert.match(fixP(MUST, { subagent_type: "jd-fix-agent" }), /Plan revisado/);
});
t("F7-8 denial order: NO_CONTRACT first, then NO_MUST_KEEP, then plan review", () => {
  const noContract = fixRoundViolation(agent("Fix round 1 Task 3", PLAN + MUST.replace("Must keep working", "x")));
  assert.match(noContract, /contrato/i);
  assert.ok(!/Plan revisado/.test(noContract));
  const r = fixP("haz el fix");
  assert.match(r, /Must keep working/);
  assert.ok(!r.includes("'Plan revisado: aprobado'"));
});
t("F7-9 reviewing the plan is not a fix", () => {
  assert.equal(fixRoundViolation(agent("Review: plan de arreglo ronda 2", "x")), null);
  assert.equal(fixRoundViolation(msg("Review: plan de la ronda 1", "Arreglos de la ronda 1\nmira")), null);
});
t("F7-10 normal implementation passes", () => {
  assert.equal(fixRoundViolation(agent("Implement F2 fix-round hook", "x")), null);
});
t("F7-11 180 KB with the line stays fast", () => {
  const start = Date.now();
  fixP(PLAN + "a:/".repeat(60000));
  assert.ok(Date.now() - start < 200, "took " + (Date.now() - start) + " ms");
});
t("F9-2 Must keep must have a real line", () => {
  const F = "```";
  const deny = [
    "## Must keep working\n{one line per scenario the fix must not break}\n",
    "## Must keep working\n- <scenario>\n",
    "## Must keep working\n\n## Verification\n- a\n",
    "## Must keep working\n",
    "## Must keep working\n{one line per scenario the fix must not break}\n" + F + "\n",
    "## Must keep working\n" + F + "\n" + F + "\n",
    "## Must keep working\nPlan revisado: aprobado (x)\n",
    "## Must keep working\nSeveridades: C=0 I=1 M=0\n",
    "## Must keep working\n" + F + "bash\n# run the suite\nnode t.js\n" + F + "\n",
  ];
  const allow = [
    "## Must keep working\n- a second batch starts at 0\n",
    "## Must keep working\r\n\r\n- a\r\n",
    "## Must keep working\n- `<p>` with a space still resolves\n",
    "## Must keep working\n- {a} still parses\n",
    "## Must keep working\n- suite green:\n" + F + "bash\n# run the suite\nnode t.js\n" + F + "\n",
    "## Must keep working\n" + F + "\n- run x\n" + F + "\n",
    "## Must keep working\n{x}\n## Item 2\n## Must keep working\n- a still works\n",
  ];
  for (const s of deny) assert.match(fixP(PLAN + s), /Must keep working/, JSON.stringify(s));
  for (const s of allow) assert.equal(fixP(PLAN + s), null, JSON.stringify(s));
  const named = TMP + "/placeholder-fence.md";
  fs.writeFileSync(named, "# B\n\n## Must keep working\n{one line per scenario the fix must not break}\n" + F + "\n" + PLAN);
  assert.match(fixP("Lee " + named), /Must keep working/);
});
t("F9-3 naming the judgment-day reference file does not satisfy Must keep", () => {
  assert.match(fixP(PLAN + "Format: " + path.join(os.homedir(), ".claude", "skills", "judgment-day", "references", "prompts-and-formats.md").replace(/\\/g, "/")),
    /Must keep working/);
});
t("F9-4 many sections stay fast", () => {
  for (const body of ["## Must keep working\n".repeat(9000), "## Must keep working\n{x}\n".repeat(7000)]) {
    const start = Date.now();
    fixP(PLAN + body);
    assert.ok(Date.now() - start < 200, "took " + (Date.now() - start) + " ms");
  }
});
t("F7-12 NO_PLAN_REVIEW is in Spanish with tu, no voseo, and offers 'Review:'", () => {
  const r = fixP(MUST);
  assert.ok(r.includes("'Review:'"));
  assert.ok(!/(?<!\p{L})(mandá|agregá|poné|hacé|revisá|tenés|despachá)(?!\p{L})/iu.test(r));
  assert.match(r, /manda el brief/);
});

t("F7-4b PLAN_REVIEWED accepts only 'aprobado' followed by '(' or the end of the line", () => {
  const allow = ["Plan revisado: aprobado (x)", "Plan revisado: aprobado", "Plan revisado: aprobado\r\nmas texto",
    "   Plan revisado: aprobado (Judge A, Judge B)", "Plan revisado:aprobado (x)", "Plan revisado: aprobado  \n",
    "PLAN REVISADO: APROBADO (x)", "Plan revisado: aprobado(x)"];
  for (const l of allow) assert.equal(fixP(MUST + l), null, JSON.stringify(l));
  const deny = ["Plan revisado: no aprobado", "Plan revisado: pendiente", "Plan revisado: aprobadoX",
    "Plan revisado: aprobado?", "Plan revisado: aprobado-ish", "Plan revisado: aprobado.",
    "Plan revisado: aprobado, con notas", "    Plan revisado: aprobado (x)"];
  for (const l of deny) assert.match(fixP(MUST + l + "\n"), /Plan revisado/, JSON.stringify(l));
});
t("F7-13 the hook file is strict UTF-8 and the deny text has its accents", () => {
  new TextDecoder("utf-8", { fatal: true }).decode(fs.readFileSync(path.join(__dirname, "fix-round-rules.js")));
  const r = fixP(MUST);
  assert.ok(!r.includes("\uFFFD"));
  assert.match(r, /encontró los hallazgos/);
  assert.match(r, /cada ítem/);
  assert.match(r, /agrega la línea/);
});

console.log("\n=== F10: final block review ===");
t("F10-1 an older approved brief named for context does not approve this round", () => {
  const old = TMP + "/round1-approved.md", fresh = TMP + "/round2-new.md";
  fs.writeFileSync(old, "# R1\n\n" + MUST + PLAN);
  fs.writeFileSync(fresh, "# R2\n\n" + MUST);
  assert.match(fixP("Previous round: " + old + "\nThis round: " + fresh), /Plan revisado/);
  assert.equal(fixP(PLAN + "This round: " + fresh), null);
});
t("F10-2 SendMessage without summary: a 'Review:' first line is a review, a fix first line is a fix", () => {
  assert.equal(fixRoundViolation(msg("", "Review: plan de arreglo ronda 2\nmira el brief")), null);
  assert.equal(fixRoundViolation(msg(undefined, "Review: plan de arreglo ronda 2\nmira el brief")), null);
  assert.match(fixRoundViolation(msg("", "Fix round 2 de A3\nhazlo")), /contrato/i);
  assert.match(fixRoundViolation(msg("Fix round 2 de A3", "Review: x\nhazlo")), /contrato/i);
});
t("F10-3 NO_PLAN_REVIEW asks for the line in the prompt, not in the brief", () => {
  const r = fixP(MUST);
  assert.ok(!r.includes("o al brief"));
  assert.match(r, /prompt del despacho/);
});

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
