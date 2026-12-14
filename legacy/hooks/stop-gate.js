#!/usr/bin/env node
// Stop: refuse to end a session that edited UI files without ever rendering them
// in a real browser. Deterministic — it asks one question a regex can answer
// correctly every time: did a browser tool actually run?
//
// The other half of the old gate (was the code verified at all?) is not enforced by
// any hook. Judging "python x.py counts as verification" is a semantic call a regex
// gets wrong, and the prompt-based Stop hook that judged it was removed on 2026-10-30:
// up to $148 and 4.2 h in 14 days, 0 blocks seen.
//
// Fires at most ONCE per session — it cannot loop.
//
// It also carries the context advisory (hooks/context-guard.js), required
// IN-PROCESS rather than wired as its own hook: node costs ~2100ms to start on
// this machine, so a second hook entry would double the per-turn latency for
// nothing. One Stop event, one process, two jobs.
const fs = require("fs"), os = require("os"), path = require("path");
const DIR = path.join(os.homedir(), ".claude", "hooks", "state");
let contextAdvice = () => null, subagentAdvice = () => null;
try { ({ contextAdvice, subagentAdvice } = require("./context-guard.js")); } catch { }
let raw = "";
process.stdin.on("data", c => (raw += c)).on("end", () => {
  let d = {};
  try { d = JSON.parse(raw || "{}"); } catch { return process.exit(0); }
  const sid = String(d.session_id || "nosession").replace(/[^\w.-]/g, "");
  const f = s => path.join(DIR, sid + "." + s);
  try {
    // housekeeping: drop state older than 7 days
    const cutoff = Date.now() - 7 * 864e5;
    for (const n of fs.readdirSync(DIR)) {
      const p = path.join(DIR, n);
      if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p);
    }
  } catch { }
  // Context advisory. Never blocks, never throws, fires once per threshold per
  // session. Computed first so it can ride along with a UI block if both apply.
  let ctxNote = null;
  try {
    const own = contextAdvice(d.transcript_path, f);
    const subs = subagentAdvice(d.transcript_path, f);
    ctxNote = [own, subs].filter(Boolean).join("\n\n") || null;
  } catch { }

  try {
    const uiGateApplies =
      !fs.existsSync(f("uiblocked")) && fs.existsSync(f("ui")) && !fs.existsSync(f("browser"));

    if (!uiGateApplies) {
      // Nothing to block on. Surface the context note alone, if there is one.
      if (ctxNote) process.stdout.write(JSON.stringify({ systemMessage: ctxNote }));
      return process.exit(0);
    }

    const files = fs.readFileSync(f("ui"), "utf8").split("\n").filter(Boolean);
    const uniq = [...new Set(files.map(p => path.basename(p)))];
    fs.writeFileSync(f("uiblocked"), "1");
    process.stdout.write(JSON.stringify({
      decision: "block",
      reason:
        "UI GATE: " + uniq.length + " UI file(s) were edited this session and no browser ever " +
        "rendered them:\n  " + uniq.slice(0, 8).join("\n  ") +
        (uniq.length > 8 ? "\n  ...+" + (uniq.length - 8) + " more" : "") +
        "\n\nA passing test does not close this gate — tests assert behaviour, they say nothing " +
        "about layout, contrast, overflow, or whether the component renders at all. Render the " +
        "change now (chrome-devtools / playwright / claude-in-chrome MCP; a dev server from " +
        ".claude/launch.json is the fastest route), screenshot it, and judge the pixels — both " +
        "themes, the real breakpoints.\n\nIf this change genuinely cannot be rendered (backend-only, " +
        "no dev server here, the user said stop), say so explicitly in one line and stop — do not " +
        "claim it is done. This gate fires once per session; it will not ask again.",
      systemMessage: "UI gate: archivos visuales editados y nunca renderizados en un browser."
        + (ctxNote ? "\n" + ctxNote : "")
    }));
  } catch { process.exit(0); }
});
