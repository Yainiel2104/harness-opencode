#!/usr/bin/env node
// Harness mode switch: "hermes" (Ragnar implements) or "clasico" (haiku/sonnet subagents implement).
// The choice lives in ~/.claude/harness-mode, a local file the .gitignore whitelist never commits,
// so each machine picks its own mode. Without the file the mode is detected: hermes only if Ragnar is installed.
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");

const MODES = ["hermes", "clasico"];

const modeFile = (home = os.homedir()) => path.join(home, ".claude", "harness-mode");
const ragnarBin = (home = os.homedir()) => path.join(home, "AppData", "Local", "hermes", "ragnar", "bin", "ragnar.mjs");

const detected = home => (fs.existsSync(ragnarBin(home)) ? "hermes" : "clasico");

// Never throws: a broken or absent mode file must not break the session.
function readMode(home = os.homedir()) {
  const trimmed = (() => {
    try { return fs.readFileSync(modeFile(home), "utf8").trim(); }
    catch { return null; }
  })();
  if (trimmed === null) return { mode: detected(home), source: "auto", warning: null };
  const mode = trimmed.toLowerCase();
  if (MODES.includes(mode)) return { mode, source: "file", warning: null };
  return {
    mode: detected(home),
    source: "auto",
    warning: `harness-mode inválido: "${trimmed}"; se usa el modo detectado`,
  };
}

function writeMode(mode, home = os.homedir()) {
  const requested = String(mode).trim();
  const normalized = requested.toLowerCase();
  if (!MODES.includes(normalized)) {
    throw new Error(`modo inválido: "${requested}"; usa hermes o clasico`);
  }
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
  fs.writeFileSync(modeFile(home), normalized + "\n");
  return normalized;
}

if (require.main === module) {
  const arg = process.argv[2];
  if (arg === undefined) {
    const { mode, source, warning } = readMode();
    const origin = source === "file" ? "archivo" : mode === "hermes" ? "auto: Ragnar instalado" : "auto: Ragnar no instalado";
    console.log(`modo: ${mode} (${origin})`);
    if (warning) console.log(warning);
  } else {
    try {
      const mode = writeMode(arg);
      console.log(`modo: ${mode} (archivo); aplica desde la próxima sesión`);
    } catch (e) {
      console.error(e.message);
      process.exit(2);
    }
  }
}

module.exports = { MODES, modeFile, ragnarBin, readMode, writeMode };
