#!/usr/bin/env node
// PostToolUse(Write|Edit|Bash|browser MCP): record what happened this session so the
// Stop gate can tell "edited UI" from "actually rendered it". Also fires the UI
// reminder once per session.
//
// State files, all under hooks/state/<session-id>.<kind>:
//   .edits    source files written or edited
//   .ui       UI files touched (drives the Stop gate)
//   .uiwarn   the inline UI reminder already fired once
//   .browser  a real browser render happened (screenshot/snapshot/navigate)
//   .verified a test/typecheck/build command ran (observability only: no hook
//             judges it; evidence before "done" is a hard gate, not enforced)
const fs = require("fs"), os = require("os"), path = require("path");
const DIR = path.join(os.homedir(), ".claude", "hooks", "state");

const UI_EXT = /\.(tsx|jsx|vue|svelte|css|scss|sass|less)$/i;
const SKIP_DIR = /(^|[/\\])(\.claude|node_modules|dist|build|\.next|coverage)([/\\]|$)/;
const SKIP_EXT = /\.(md|txt|json|ya?ml|lock)$/i;
const VERIFY = /\b(pytest|jest|vitest|npm (run )?test|yarn test|pnpm test|go test|mvn test|phpunit|playwright test|tsc|eslint|ruff|mypy|flake8|biome|npm run lint|npm run build|next build|vite build|expo export|cargo (test|build|clippy)|dotnet test|gradle test)\b/i;
// A bare script run is verification too — the old regex missed these. See the
// 2026-08-25 finding: `python x.py` / `node x.js` never counted as verification.
const SCRIPT_RUN = /(^|[;&|]\s*)(python3?|node|deno|bun|ts-node|tsx)\s+[\w./\\-]+\.(py|js|mjs|cjs|ts)\b/i;
// A browser call only counts when it actually rendered or looked at a page.
const BROWSER_SERVER = /(playwright|chrome-devtools|claude-in-chrome)/i;
const BROWSER_ACTION = /(screenshot|snapshot|navigate|computer|read_page|get_page_text|lighthouse)/i;

let raw = "";
process.stdin.on("data", c => (raw += c)).on("end", () => {
  let d = {};
  try { d = JSON.parse(raw || "{}"); } catch { return process.exit(0); }
  const sid = String(d.session_id || "nosession").replace(/[^\w.-]/g, "");
  const f = s => path.join(DIR, sid + "." + s);
  const out = {};
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const tool = String(d.tool_name || "");
    const ti = d.tool_input || {};

    if (BROWSER_SERVER.test(tool)) {
      if (BROWSER_ACTION.test(tool)) fs.writeFileSync(f("browser"), tool);
    } else if (tool === "Bash") {
      const cmd = String(ti.command || "");
      if (VERIFY.test(cmd) || SCRIPT_RUN.test(cmd)) fs.writeFileSync(f("verified"), cmd.slice(0, 400));
    } else {
      const p = String(ti.file_path || (d.tool_response || {}).filePath || "");
      if (!p) return process.exit(0);
      if (SKIP_DIR.test(p) || SKIP_EXT.test(p)) return process.exit(0);
      fs.appendFileSync(f("edits"), p + "\n");
      if (UI_EXT.test(p)) {
        fs.appendFileSync(f("ui"), p + "\n");
        if (!fs.existsSync(f("uiwarn"))) {
          fs.writeFileSync(f("uiwarn"), "1");
          out.hookSpecificOutput = {
            hookEventName: "PostToolUse",
            additionalContext:
              "GATE — UI file touched (" + path.basename(p) + "). Rendered evidence is the only " +
              "evidence: render it in a real browser (chrome-devtools / playwright / claude-in-chrome), " +
              "screenshot it, judge the pixels. A passing test does NOT close this gate, and the Stop " +
              "gate will block on it. See ~/.claude/rules/ui-verification.md."
          };
        }
      }
    }
  } catch { /* never break the session over a hook */ }
  process.stdout.write(JSON.stringify(Object.assign({ suppressOutput: true }, out)));
});
