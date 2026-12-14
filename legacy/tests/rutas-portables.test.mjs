// Guardian: no live file of this repo may carry an absolute path with a Windows user name.
// WHY: the harness is pulled on two PCs with different Windows users (2026-11-23); a written
// C:/Users/<name> breaks the other one. Code builds the path from os.homedir(), settings.json and
// commands use $HOME, documents Claude reads use ~. Historical documents keep the path they had.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Not executed and never rewritten: plans, specs, patches, cost snapshots, files Claude Code generates.
const EXCLUDED = [
  /^docs\/plan-/,
  /^docs\/superpowers\//,
  /^docs\/pending\//,
  /^docs\/costo-[^/]*\.json$/,
  /^plugins\//,
];
// Example names used by fixtures and docs, never a real user.
const PLACEHOLDERS = new Set(["me", "u", "x", "you", "user", "username", "usuario", "alguien", "public", "default"]);
// C:/Users/<n>, C:\Users\<n>, C:\\Users\\<n> (escaped in JSON or JS) and /c/Users/<n> (Git Bash).
const USER_PATH = /(?:\b[A-Za-z]:|(?<![\w./:])\/[A-Za-z])(?:\\{1,2}|\/)Users(?:\\{1,2}|\/)([A-Za-z0-9_][^\\/\s"'`<>*|:]*)/gi;
// The folder name Claude Code derives for a project under the home: ~/.claude/projects/C--Users-<n>-...
const PROJECT_SLUG = /\b[A-Za-z]--Users-([A-Za-z0-9_][A-Za-z0-9_.]*)/g;

export function userPaths(text) {
  const found = [];
  text.split(/\r?\n/).forEach((line, i) => {
    for (const re of [USER_PATH, PROJECT_SLUG]) {
      for (const m of line.matchAll(re)) {
        if (!PLACEHOLDERS.has(m[1].toLowerCase())) found.push({ line: i + 1, text: m[0] });
      }
    }
  });
  return found;
}

function liveFiles() {
  return execFileSync("git", ["-C", ROOT, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 1 << 26 })
    .split("\0")
    .filter((rel) => rel && !EXCLUDED.some((re) => re.test(rel)));
}

const U = "Users";
test("the detector sees every spelling of a user path and lets placeholders through", () => {
  const caught = [
    `node "C:/${U}/Ana/.claude/x.js"`,
    `C:\\${U}\\Ana\\x`,
    `"C:\\\\${U}\\\\Ana\\\\x"`,
    `cd /c/${U}/Ana/x`,
    `~/.claude/projects/C--${U}-Ana-x`,
  ];
  for (const s of caught) assert.equal(userPaths(s).length, 1, s);
  const allowed = [
    `C:/${U}/<tú>/x`, `/c/${U}/.../x`, `C:/${U}/me/x`, `C:\\\\${U}\\\\x\\\\y`,
    `https://example.com/x/${U}/Ana`, `$HOME/.claude/x.js`, `~/AppData/Local/hermes`, `%USERPROFILE%\\x`,
  ];
  for (const s of allowed) assert.deepEqual(userPaths(s), [], s);
});

test("no live file carries a Windows user name in a path", () => {
  const offenders = [];
  for (const rel of liveFiles()) {
    let buf;
    try { buf = fs.readFileSync(path.join(ROOT, rel)); } catch { continue; } // deleted in the working tree
    if (buf.subarray(0, 8000).includes(0)) continue; // binary
    for (const hit of userPaths(buf.toString("utf8"))) offenders.push(`${rel}:${hit.line}: ${hit.text}`);
  }
  assert.deepEqual(offenders, [],
    "Ruta con usuario de Windows. Usa os.homedir() en código, $HOME en comandos y ~ en documentos:\n" + offenders.join("\n"));
});
