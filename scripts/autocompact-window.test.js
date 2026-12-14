#!/usr/bin/env node
// Acceptance test for the auto-compact window in the live settings.json, and for the
// context-guard thresholds that derive from it (warn at 60 %, cut at 80 %).
//
//   node ~/.claude/scripts/autocompact-window.test.js
//
// Mutation-test by setting autoCompactWindow back to 200000: cases 1, 3 and 4 fail
// (thresholds would be { warnAt: 120000, cutAt: 160000 }).

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const EXPECTED_WINDOW = 250000;

let pass = 0;
let fail = 0;

function check(name, cond, detail) {
  if (cond) {
    console.log('PASS  ' + name);
    pass += 1;
  } else {
    console.log('FAIL  ' + name + (detail ? '  -> ' + detail : ''));
    fail += 1;
  }
}

let settings = null;
try {
  settings = JSON.parse(fs.readFileSync(path.join(ROOT, 'settings.json'), 'utf8'));
} catch (err) {
  check('settings.json parses as JSON', false, err.message);
}

if (settings) {
  check(
    '1. autoCompactWindow is the number 250000',
    settings.autoCompactWindow === EXPECTED_WINDOW,
    JSON.stringify(settings.autoCompactWindow)
  );
  const envWindow = settings.env && settings.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
  check(
    '2. env.CLAUDE_CODE_AUTO_COMPACT_WINDOW is the string "250000"',
    envWindow === String(EXPECTED_WINDOW),
    JSON.stringify(envWindow)
  );
}

const guard = require(path.join(ROOT, 'hooks', 'context-guard.js'));

const window = guard.autoCompactWindow();
check('3. context-guard autoCompactWindow() returns 250000', window === EXPECTED_WINDOW, JSON.stringify(window));

const t = guard.thresholds();
check(
  '4. context-guard thresholds() is { warnAt: 150000, cutAt: 200000 }',
  t && t.warnAt === 150000 && t.cutAt === 200000,
  JSON.stringify(t)
);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
