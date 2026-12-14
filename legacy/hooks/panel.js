// Identity of the Claude Code panel that owns a session. CommonJS port of
// ragnar/lib/panel.js: same rules, so both harnesses agree on who the owner is.
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");

const SAME_PROCESS_TOLERANCE_MS = 2;
const CLAUDE_CODE_COMMAND = /claude-code[\\/]+cli\.[cm]?js\b/i;
const MAX_HOPS = 64;

// Best effort: without a console the assignment can throw, so it must never change the exit.
// ASCII_ESCAPE_STAGE is what actually protects the JSON from the OEM code page (ibm850).
const UTF8_OUTPUT_PREFIX = "try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch {}; ";

// Last pipeline stage: escapes each non-ASCII UTF-16 unit as a backslash-u sequence, so the output is pure ASCII
// and the console code page stops mattering; JSON.parse restores the text.
const ASCII_ESCAPE_STAGE = String.raw`ForEach-Object { [regex]::Replace($_, '[^\x00-\x7F]', { param($m) '\u{0:x4}' -f [int][char]$m.Value }) }`;

const PROCESS_LIST_SCRIPT = `${UTF8_OUTPUT_PREFIX}Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{
  pid = $_.ProcessId; ppid = $_.ParentProcessId; name = $_.Name; commandLine = $_.CommandLine
  startedAt = if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { 0 } } } |
  ConvertTo-Json -Compress | ${ASCII_ESCAPE_STAGE}`;

// escapeControls only for PowerShell output: with -Compress there is no legitimate whitespace outside strings, while
// a hand-written fixture file may be multi-line. A console code page (OEM, ibm850) can still map a character to a raw
// control byte inside a string, which would make JSON.parse throw for the whole list.
function parseProcessList(raw, { escapeControls = false } = {}) {
  // trim() also strips a leading BOM (U+FEFF).
  let text = String(raw).trim();
  if (!text) return null;
  if (escapeControls) {
    text = text.replace(/[\u0000-\u001f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  }
  const parsed = JSON.parse(text);
  if (Array.isArray(parsed)) return parsed;
  return parsed && typeof parsed === "object" ? [parsed] : null;
}

// null means "could not list": callers must not treat it as "no processes".
function listProcesses({ spawn = spawnSync } = {}) {
  try {
    if (process.env.CLAUDE_PROCESOS_JSON !== undefined) {
      return parseProcessList(fs.readFileSync(process.env.CLAUDE_PROCESOS_JSON, "utf8"));
    }
    const result = spawn(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-Command", PROCESS_LIST_SCRIPT],
      { encoding: "utf8", timeout: 20000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 },
    );
    if (result.error || result.status !== 0) return null;
    return parseProcessList(result.stdout, { escapeControls: true });
  } catch {
    return null;
  }
}

// Only a plain positive integer literal is a pid: Number(""), Number(" ") and Number("0x10") are not.
const PID_LITERAL = /^[1-9]\d*$/;

function selfPid() {
  const fromEnv = process.env.CLAUDE_PANEL_SELF_PID;
  return PID_LITERAL.test(fromEnv ?? "") ? Number(fromEnv) : process.pid;
}

function isPanelProcess(proc) {
  const name = String(proc?.name).toLowerCase();
  if (name === "claude.exe") return true;
  return name === "node.exe" && CLAUDE_CODE_COMMAND.test(String(proc.commandLine ?? ""));
}

// Windows keeps a stale ppid after the parent dies and reuses pids, so a "parent"
// that started after its child is a different process.
function isReusedPid(parent, child) {
  return (
    parent.startedAt > 0 &&
    child.startedAt > 0 &&
    parent.startedAt > child.startedAt + SAME_PROCESS_TOLERANCE_MS
  );
}

function ancestorsOf(pid, processes) {
  const byPid = new Map(processes.map((proc) => [proc.pid, proc]));
  const chain = [];
  const visited = new Set();
  let current = byPid.get(pid);
  while (current && !visited.has(current.pid) && chain.length <= MAX_HOPS) {
    chain.push(current);
    visited.add(current.pid);
    const parent = byPid.get(current.ppid);
    if (parent && isReusedPid(parent, current)) break;
    current = parent;
  }
  return chain;
}

function panelOf(processes, pid) {
  const panel = ancestorsOf(pid, processes).find(isPanelProcess);
  return panel ? { pid: panel.pid, startedAt: panel.startedAt } : null;
}

function sameStart(a, b) {
  if (!(a > 0) || !(b > 0)) return true;
  return Math.abs(a - b) <= SAME_PROCESS_TOLERANCE_MS;
}

function panelAlive(owner, processes) {
  if (!owner || typeof owner !== "object" || !Number.isInteger(owner.pid)) return false;
  return processes.some(
    (proc) => proc.pid === owner.pid && isPanelProcess(proc) && sameStart(owner.startedAt, proc.startedAt),
  );
}

function ownerVerdict({ owner, self, processes }) {
  if (!panelAlive(owner, processes)) return "huerfano";
  if (self && self.pid === owner.pid && sameStart(self.startedAt, owner.startedAt)) return "propio";
  return "ajeno";
}

function underPanel(pid, processes) {
  // The whole chain is walked: a hermes.exe at any point means Hermes launched this process,
  // even when a panel sits above it.
  let panelSeen = false;
  for (const proc of ancestorsOf(pid, processes)) {
    if (String(proc.name).toLowerCase() === "hermes.exe") return false;
    if (isPanelProcess(proc)) panelSeen = true;
  }
  return panelSeen;
}

module.exports = {
  listProcesses, selfPid, isPanelProcess, ancestorsOf, panelOf, panelAlive, ownerVerdict, sameStart, underPanel,
};
