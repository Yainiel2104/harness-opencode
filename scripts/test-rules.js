// Validates ~/.claude/rules/*.md: frontmatter parses, and globs match what they must
// (and do NOT match what they must not). Exits non-zero on any failure.
const fs = require("fs"), os = require("os"), path = require("path");
// picomatch is not installed globally; borrow it from whichever project has it.
const pm = (() => {
  const roots = path.join(os.homedir(), "Documents", "Proyectos");
  for (const d of fs.readdirSync(roots)) {
    const p = path.join(roots, d, "node_modules", "picomatch");
    if (fs.existsSync(p)) { try { return require(p); } catch { } }
  }
  console.error("FAIL: picomatch not found in any project's node_modules. Run `npm i picomatch` in any project, or `npm i -g picomatch`.");
  process.exit(1);
})();

const DIR = path.join(os.homedir(), ".claude", "rules");
const rules = {};
for (const f of fs.readdirSync(DIR).filter(n => n.endsWith(".md"))) {
  const src = fs.readFileSync(path.join(DIR, f), "utf8");
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) { console.error("FAIL: no frontmatter in " + f); process.exit(1); }
  const body = src.slice(m[0].length).trim();
  if (!body) { console.error("FAIL: empty body in " + f); process.exit(1); }
  const paths = [...m[1].matchAll(/^\s*-\s*"(.+?)"\s*$/gm)].map(x => x[1]);
  if (!paths.length) { console.error("FAIL: no paths parsed in " + f); process.exit(1); }
  rules[f] = paths;
}

const CASES = [
  // [rule, file path, must match?]
  ["ui-verification.md", "src/components/StyledComposer.jsx", true],
  ["ui-verification.md", "src/screens/create/EditPost.jsx", true],
  ["ui-verification.md", "app/(tabs)/index.tsx", true],
  ["ui-verification.md", "styles/global.scss", true],
  ["ui-verification.md", "src/App.vue", true],
  ["ui-verification.md", "server/routes/api.ts", false],
  ["ui-verification.md", "README.md", false],

  ["tests.md", "src/components/StyledComposer.test.jsx", true],
  ["tests.md", "src/copy/voseo.guard.test.js", true],
  ["tests.md", "backend/tests/test_orders.py", true],
  ["tests.md", "internal/user_test.go", true],
  ["tests.md", "src/components/StyledComposer.jsx", false],

  ["risk-bearing-code.md", "src/auth/login.ts", true],
  ["risk-bearing-code.md", "api/payments/checkout.py", true],
  ["risk-bearing-code.md", "src/services/authService.ts", true],
  ["risk-bearing-code.md", "server/webhooks/stripeWebhook.js", true],
  ["risk-bearing-code.md", "db/migrations/001_init.sql", true],
  ["risk-bearing-code.md", "src/uploads/avatar.ts", true],
  ["risk-bearing-code.md", "src/components/Button.tsx", false],
  ["risk-bearing-code.md", "src/utils/format.ts", false],

  ["orchestrator-context.md", "src/services/copyTrade.controller.js", true],
  ["orchestrator-context.md", "apps/web/src/pages/Dashboard.tsx", true],
  ["orchestrator-context.md", "backend/main.py", true],
  ["orchestrator-context.md", "internal/worker/pool.go", true],
  ["orchestrator-context.md", "sql/228_add_index.sql", true],
  ["orchestrator-context.md", "mql5/CopyTradeEA.mq5", true],
  ["orchestrator-context.md", "docs/plan-costo.md", false],
  ["orchestrator-context.md", "package.json", false],
  ["orchestrator-context.md", "styles/global.scss", false],
];

let fail = 0;
for (const [rule, file, want] of CASES) {
  const pats = rules[rule];
  if (!pats) { console.error("FAIL: rule not found " + rule); process.exit(1); }
  const got = pats.some(p => pm(p, { dot: true })(file));
  const ok = got === want;
  if (!ok) fail++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${rule.padEnd(24)} ${want ? "match  " : "NOmatch"} ${file}${ok ? "" : "   <-- got " + got}`);
}
console.log(`\n${CASES.length - fail}/${CASES.length} passed`);
process.exit(fail ? 1 : 0);
