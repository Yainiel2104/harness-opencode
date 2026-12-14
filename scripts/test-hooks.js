// End-to-end test of track.js + stop-gate.js. Feeds each hook the real JSON that
// Claude Code sends on stdin and asserts on what it writes and what it returns.
// Exits non-zero on any failure.
const { execFileSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");

const HOOKS = path.join(os.homedir(), ".claude", "hooks");
const STATE = path.join(HOOKS, "state");
const SID = "TEST-" + process.pid;
const f = s => path.join(STATE, SID + "." + s);

function run(script, payload) {
  return execFileSync("node", [path.join(HOOKS, script)],
    { input: JSON.stringify({ session_id: SID, ...payload }), encoding: "utf8" });
}
function reset() {
  for (const n of fs.readdirSync(STATE)) if (n.startsWith(SID + ".")) fs.unlinkSync(path.join(STATE, n));
}
const has = s => fs.existsSync(f(s));

let fail = 0;
function check(name, cond) {
  if (!cond) fail++;
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
}

// ---------- track.js ----------
console.log("--- track.js ---");
reset();
const uiOut = run("track.js", { tool_name: "Edit", tool_input: { file_path: "C:\\p\\src\\components\\StyledComposer.jsx" } });
check("edit .jsx -> writes .ui", has("ui"));
check("edit .jsx -> writes .edits", has("edits"));
check("edit .jsx -> returns UI reminder", /GATE — UI file touched/.test(uiOut));

const uiOut2 = run("track.js", { tool_name: "Edit", tool_input: { file_path: "C:\\p\\src\\screens\\EditPost.jsx" } });
check("second .jsx -> reminder fires only once", !/GATE — UI file touched/.test(uiOut2));

reset();
run("track.js", { tool_name: "Edit", tool_input: { file_path: "C:\\p\\server\\routes\\api.ts" } });
check("edit .ts -> .edits but NOT .ui", has("edits") && !has("ui"));

reset();
run("track.js", { tool_name: "Edit", tool_input: { file_path: "C:\\p\\node_modules\\react\\index.js" } });
check("edit in node_modules -> ignored", !has("edits"));

reset();
run("track.js", { tool_name: "Bash", tool_input: { command: "npx jest src/copy/voseo.guard.test.js" } });
check("bash npx jest -> .verified", has("verified"));

reset();
run("track.js", { tool_name: "Bash", tool_input: { command: "python scripts/fix-voseo.py" } });
check("bash `python x.py` -> .verified  (the 2026-08-25 bug)", has("verified"));

reset();
run("track.js", { tool_name: "Bash", tool_input: { command: "node scripts/fix-voseo.js" } });
check("bash `node x.js` -> .verified  (the 2026-08-25 bug)", has("verified"));

reset();
run("track.js", { tool_name: "Bash", tool_input: { command: "git status" } });
check("bash `git status` -> NOT verification", !has("verified"));

reset();
run("track.js", { tool_name: "mcp__plugin_playwright_playwright__browser_take_screenshot", tool_input: {} });
check("playwright screenshot -> .browser", has("browser"));

reset();
run("track.js", { tool_name: "mcp__plugin_chrome-devtools-mcp_chrome-devtools__navigate_page", tool_input: {} });
check("chrome-devtools navigate -> .browser", has("browser"));

reset();
run("track.js", { tool_name: "mcp__claude-in-chrome__computer", tool_input: {} });
check("claude-in-chrome computer -> .browser", has("browser"));

reset();
run("track.js", { tool_name: "mcp__plugin_playwright_playwright__browser_close", tool_input: {} });
check("playwright browser_close -> NOT a render", !has("browser"));

// ---------- stop-gate.js ----------
console.log("\n--- stop-gate.js ---");
const blocked = out => { try { return JSON.parse(out || "{}").decision === "block"; } catch { return false; } };

reset();
run("track.js", { tool_name: "Edit", tool_input: { file_path: "C:\\p\\src\\components\\StyledComposer.jsx" } });
run("track.js", { tool_name: "Bash", tool_input: { command: "npx jest" } });
check("UI edited + tests passed + NO browser -> BLOCKS  (today's real hole)", blocked(run("stop-gate.js", {})));

reset();
run("track.js", { tool_name: "Edit", tool_input: { file_path: "C:\\p\\src\\components\\StyledComposer.jsx" } });
run("track.js", { tool_name: "mcp__plugin_playwright_playwright__browser_take_screenshot", tool_input: {} });
check("UI edited + browser rendered -> passes", !blocked(run("stop-gate.js", {})));

reset();
run("track.js", { tool_name: "Edit", tool_input: { file_path: "C:\\p\\server\\api.ts" } });
check("no UI touched -> passes", !blocked(run("stop-gate.js", {})));

reset();
run("track.js", { tool_name: "Edit", tool_input: { file_path: "C:\\p\\src\\a.jsx" } });
const first = blocked(run("stop-gate.js", {}));
const second = blocked(run("stop-gate.js", {}));
check("gate fires ONCE per session (cannot loop)", first && !second);

reset();
console.log(`\n${fail ? "FAILED " + fail + " check(s)" : "ALL CHECKS PASSED"}`);
process.exit(fail ? 1 : 0);
