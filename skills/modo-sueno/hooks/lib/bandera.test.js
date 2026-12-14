// Tests for the per-session state of modo-sueno: the flag, the authorizations, the queue and the log.
// Every test gets its own temp dir; nothing here reads or writes the real ~/.config/opencode/modo-sueno.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert");

const bandera = require("./bandera");

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "sueno-"));
}

// A plan that exists and a ledger inside a folder that exists but without the ledger file yet.
function layout(dir) {
  const plan = path.join(dir, "plan.md");
  fs.writeFileSync(plan, "# Plan\n");
  const ledgerDir = path.join(dir, "proyecto");
  fs.mkdirSync(ledgerDir, { recursive: true });
  return { plan, ledger: path.join(ledgerDir, "progress.md"), ledgerDir };
}

const BITACORA_HEADER = (sessionId, plan, ledger, cola, encendido) =>
  "# Bitácora del modo sueño\n\n" +
  `- Sesión: ${sessionId}\n` +
  `- Plan: ${plan}\n` +
  `- Ledger: ${ledger}\n` +
  `- Cola: ${cola}\n` +
  `- Encendido: ${encendido}\n\n` +
  "## Decisiones\n\n";

const COLA_HEADER =
  "# Cola para la mañana\n\n" +
  "Lo que el modo sueño no hizo porque necesita al usuario: qué, cuándo y por qué.\n\n";

test("1. flagPath keeps the session id safe inside sesiones", () => {
  const dir = tempDir();
  assert.strictEqual(bandera.flagPath("a/b:c", dir), path.join(dir, "sesiones", "a_b_c.json"));
  assert.strictEqual(fs.existsSync(path.join(dir, "sesiones")), false);
  assert.strictEqual(bandera.safeId("3fa9-c1"), "3fa9-c1");
  assert.strictEqual(bandera.safeId("x y"), "x_y");
});

test("2. baseDir prefers MODO_SUENO_DIR and defaults under ~/.config/opencode/modo-sueno", () => {
  assert.strictEqual(bandera.baseDir({ MODO_SUENO_DIR: "X" }), "X");
  const fallback = bandera.baseDir({});
  assert.ok(
    fallback.endsWith(path.join(".claude", "modo-sueno")),
    `baseDir({}) was ${fallback}`,
  );
});

test("3. stamp prints local time with zero padding", () => {
  assert.strictEqual(bandera.stamp(new Date(2026, 0, 5, 3, 7)), "2026-01-05 03:07");
  assert.strictEqual(bandera.stamp(new Date(2026, 11, 31, 23, 59)), "2026-12-31 23:59");
});

test("4. turnOn writes the flag, the ledger and both headers", () => {
  const dir = tempDir();
  const { plan, ledger, ledgerDir } = layout(dir);
  const now = new Date(2026, 0, 5, 3, 7);

  const flag = bandera.turnOn({ sessionId: "A", plan, ledger }, dir, now);

  const expected = {
    version: 1,
    sessionId: "A",
    plan,
    ledger,
    bitacora: path.join(ledgerDir, "bitacora-sueno.md"),
    cola: path.join(ledgerDir, "cola-manana.md"),
    encendido: "2026-01-05 03:07",
    actualizado: "2026-01-05 03:07",
    autorizacionesDesde: now.getTime() - 15 * 60 * 1000,
    actividad: 0,
    stop: { bloqueos: 0, huella: null, ledger: null },
  };
  assert.deepStrictEqual(flag, expected);

  const onDisk = JSON.parse(fs.readFileSync(bandera.flagPath("A", dir), "utf8"));
  assert.deepStrictEqual(onDisk, expected);

  assert.strictEqual(fs.readFileSync(ledger, "utf8"), "# Ledger\n\n");
  assert.strictEqual(
    fs.readFileSync(flag.bitacora, "utf8"),
    BITACORA_HEADER("A", plan, ledger, flag.cola, "2026-01-05 03:07"),
  );
  assert.strictEqual(fs.readFileSync(flag.cola, "utf8"), COLA_HEADER);
});

test("5. two sessions keep their own flag and one turnOff does not touch the other", () => {
  const dir = tempDir();
  const { plan: planA, ledger } = layout(dir);
  const planB = path.join(dir, "otro-plan.md");
  fs.writeFileSync(planB, "# Otro plan\n");

  bandera.turnOn({ sessionId: "A", plan: planA, ledger }, dir, new Date(2026, 0, 5, 3, 7));
  assert.strictEqual(bandera.isOn("A", dir), true);
  assert.strictEqual(bandera.isOn("B", dir), false);

  bandera.turnOn({ sessionId: "B", plan: planB, ledger }, dir, new Date(2026, 0, 5, 4, 0));
  assert.strictEqual(bandera.readFlag("A", dir).plan, planA);
  assert.strictEqual(bandera.readFlag("B", dir).plan, planB);

  const bBytes = fs.readFileSync(bandera.flagPath("B", dir));
  bandera.turnOff("A", dir, new Date(2026, 0, 5, 5, 0));

  assert.strictEqual(bandera.isOn("A", dir), false);
  assert.strictEqual(bandera.isOn("B", dir), true);
  assert.deepStrictEqual(fs.readFileSync(bandera.flagPath("B", dir)), bBytes);
});

test("6. turnOn rejects bad input and leaves no flag behind", () => {
  const dir = tempDir();
  const { plan, ledger } = layout(dir);
  const now = new Date(2026, 0, 5, 3, 7);

  const cases = [
    [{ sessionId: "", plan, ledger }, /falta --sesion/],
    [{ sessionId: 7, plan, ledger }, /falta --sesion/],
    [{ plan, ledger }, /falta --sesion/],
    [{ sessionId: "A", plan: "plan.md", ledger }, /ruta absoluta/],
    [{ sessionId: "A", plan, ledger: "progress.md" }, /ruta absoluta/],
    [{ sessionId: "A", plan: path.join(dir, "no-existe.md"), ledger }, /no existe el plan/],
    [{ sessionId: "A", plan, ledger: path.join(dir, "nada", "progress.md") }, /no existe la carpeta del ledger/],
    [{ sessionId: "A", plan, ledger, bitacora: "b.md" }, /ruta absoluta/],
    [{ sessionId: "A", plan, ledger, cola: "c.md" }, /ruta absoluta/],
  ];

  for (const [opts, re] of cases) {
    assert.throws(() => bandera.turnOn(opts, dir, now), re);
    assert.strictEqual(fs.existsSync(bandera.flagPath("A", dir)), false);
    assert.strictEqual(bandera.isOn("A", dir), false);
  }
  assert.strictEqual(fs.existsSync(ledger), false);
});

test("7. turning on again keeps encendido, actividad and stop and leaves both files alone", () => {
  const dir = tempDir();
  const { plan: plan1, ledger } = layout(dir);
  const plan2 = path.join(dir, "plan2.md");
  fs.writeFileSync(plan2, "# Plan 2\n");

  bandera.turnOn({ sessionId: "A", plan: plan1, ledger }, dir, new Date(2026, 0, 5, 3, 7));
  bandera.updateFlag("A", (f) => { f.actividad = 5; }, dir);
  bandera.updateFlag("A", (f) => { f.stop = { bloqueos: 3, huella: "h", ledger: "l" }; }, dir);

  const before = bandera.readFlag("A", dir);
  fs.appendFileSync(before.bitacora, "una nota\n");
  fs.appendFileSync(before.cola, "una cola\n");
  const bitacoraBefore = fs.readFileSync(before.bitacora, "utf8");
  const colaBefore = fs.readFileSync(before.cola, "utf8");

  const again = bandera.turnOn({ sessionId: "A", plan: plan2, ledger }, dir, new Date(2026, 0, 5, 4, 30));

  assert.strictEqual(again.plan, plan2);
  assert.strictEqual(again.encendido, "2026-01-05 03:07");
  assert.strictEqual(again.actualizado, "2026-01-05 04:30");
  assert.strictEqual(again.actividad, 5);
  assert.deepStrictEqual(again.stop, { bloqueos: 3, huella: "h", ledger: "l" });
  assert.strictEqual(fs.readFileSync(before.bitacora, "utf8"), bitacoraBefore);
  assert.strictEqual(fs.readFileSync(before.cola, "utf8"), colaBefore);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(bandera.flagPath("A", dir), "utf8")), again);
});

test("8. turnOff archives the flag and never overwrites an archive", () => {
  const dir = tempDir();
  const { plan, ledger } = layout(dir);
  const now = new Date(2026, 0, 5, 3, 7);

  bandera.turnOn({ sessionId: "a/b:c", plan, ledger }, dir, now);
  const archived = bandera.turnOff("a/b:c", dir, now);
  const expected = path.join(dir, "apagadas", "a_b_c-20260105-0307.json");

  assert.strictEqual(archived, expected);
  assert.strictEqual(fs.existsSync(expected), true);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(expected, "utf8")), {
    version: 1,
    sessionId: "a/b:c",
    plan,
    ledger,
    bitacora: path.join(path.dirname(ledger), "bitacora-sueno.md"),
    cola: path.join(path.dirname(ledger), "cola-manana.md"),
    encendido: "2026-01-05 03:07",
    actualizado: "2026-01-05 03:07",
    autorizacionesDesde: now.getTime() - 15 * 60 * 1000,
    actividad: 0,
    stop: { bloqueos: 0, huella: null, ledger: null },
  });
  assert.strictEqual(bandera.isOn("a/b:c", dir), false);
  assert.strictEqual(bandera.readFlag("a/b:c", dir), null);
  assert.strictEqual(bandera.turnOff("a/b:c", dir, now), null);

  bandera.turnOn({ sessionId: "a/b:c", plan, ledger }, dir, now);
  assert.strictEqual(
    bandera.turnOff("a/b:c", dir, now),
    path.join(dir, "apagadas", "a_b_c-20260105-0307-2.json"),
  );
  assert.strictEqual(fs.existsSync(expected), true);
});

test("9. readFlag is null without an id or without a file, and unreadable for a broken one", () => {
  const dir = tempDir();
  const file = bandera.flagPath("rota", dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "{ esto no es json");

  assert.deepStrictEqual(bandera.readFlag("rota", dir), {
    ilegible: true,
    sessionId: "rota",
    plan: null,
    ledger: null,
    bitacora: null,
    cola: null,
  });
  assert.strictEqual(bandera.readFlag(undefined, dir), null);
  assert.strictEqual(bandera.readFlag("sin-archivo", dir), null);
  assert.strictEqual(fs.existsSync(bandera.flagPath("sin-archivo", dir)), false);
});

test("10. updateFlag persists the change and creates nothing without a flag", () => {
  const dir = tempDir();
  const { plan, ledger } = layout(dir);
  bandera.turnOn({ sessionId: "A", plan, ledger }, dir, new Date(2026, 0, 5, 3, 7));

  bandera.updateFlag("A", (f) => { f.actividad += 1; }, dir);
  assert.strictEqual(JSON.parse(fs.readFileSync(bandera.flagPath("A", dir), "utf8")).actividad, 1);

  const replaced = bandera.updateFlag("A", (f) => Object.assign({}, f, { plan: "otro" }), dir);
  assert.strictEqual(replaced.plan, "otro");
  assert.strictEqual(JSON.parse(fs.readFileSync(bandera.flagPath("A", dir), "utf8")).plan, "otro");

  assert.strictEqual(bandera.updateFlag("B", (f) => { f.actividad += 1; }, dir), null);
  assert.strictEqual(fs.existsSync(bandera.flagPath("B", dir)), false);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, "sesiones")).filter((f) => f.includes("B")), []);
});

test("11. authorizations work before turning on and are archived on turnOff", () => {
  const dir = tempDir();
  const { plan, ledger } = layout(dir);
  const now = new Date(2026, 0, 5, 3, 7);

  const list = bandera.addAuthorization("A", { tipo: "push", patron: null }, dir, now);
  assert.deepStrictEqual(list, [{ tipo: "push", patron: null, at: "2026-01-05 03:07", ts: now.getTime() }]);
  assert.deepStrictEqual(bandera.readAuthorizations("A", dir), list);
  assert.deepStrictEqual(bandera.readAuthorizations("B", dir), []);

  assert.throws(() => bandera.addAuthorization("A", { tipo: "nose", patron: null }, dir, now), /tipo de autorización/);

  bandera.addAuthorization("A", { tipo: "push", patron: "   " }, dir, now);
  assert.strictEqual(bandera.readAuthorizations("A", dir)[1].patron, null);

  bandera.turnOn({ sessionId: "A", plan, ledger }, dir, now);
  bandera.turnOff("A", dir, now);

  assert.deepStrictEqual(bandera.readAuthorizations("A", dir), []);
  const authArchive = path.join(dir, "apagadas", "A-20260105-0307.autorizaciones.json");
  assert.strictEqual(fs.existsSync(authArchive), true);
  assert.strictEqual(JSON.parse(fs.readFileSync(authArchive, "utf8")).length, 2);

  bandera.addAuthorization("A", { tipo: "deploy", patron: null }, dir, now);
  bandera.turnOn({ sessionId: "A", plan, ledger }, dir, now);
  bandera.turnOff("A", dir, now);
  assert.strictEqual(
    fs.existsSync(path.join(dir, "apagadas", "A-20260105-0307-2.autorizaciones.json")),
    true,
  );
  assert.strictEqual(fs.existsSync(authArchive), true);
});

test("12. appendCola writes the exact line, sanitizes and creates the folder", () => {
  const dir = tempDir();
  const cola = path.join(dir, "nueva", "cola-manana.md");
  const flag = { cola };
  const now = new Date(2026, 0, 5, 3, 7);

  bandera.appendCola(flag, { tipo: "push", detalle: "git push\norigin `x`", motivo: "m" }, now);
  assert.strictEqual(
    fs.readFileSync(cola, "utf8"),
    "- 2026-01-05 03:07 · push: `git push ⏎ origin 'x'` — m\n",
  );

  bandera.appendCola(flag, { tipo: "deploy", detalle: "x".repeat(500), motivo: "m" }, now);
  const lines = fs.readFileSync(cola, "utf8").split("\n");
  assert.strictEqual(lines[1], `- 2026-01-05 03:07 · deploy: \`${"x".repeat(300)}…\` — m`);
  assert.strictEqual(lines[2], "");
});

test("13. nextDecisionNumber counts the decisions already in the log", () => {
  const dir = tempDir();
  assert.strictEqual(bandera.nextDecisionNumber({ bitacora: path.join(dir, "no-existe.md") }), 1);

  const onlyHeader = path.join(dir, "cabecera.md");
  fs.writeFileSync(onlyHeader, BITACORA_HEADER("A", "p", "l", "c", "2026-01-05 03:07"));
  assert.strictEqual(bandera.nextDecisionNumber({ bitacora: onlyHeader }), 1);

  const two = path.join(dir, "dos.md");
  fs.writeFileSync(
    two,
    "# Bitácora del modo sueño\n\n## Decisiones\n\n## Decisión 1 — x\n\n## Decisión 2 — y\n",
  );
  assert.strictEqual(bandera.nextDecisionNumber({ bitacora: two }), 3);
});

test("14. turnOn prunes other sessions older than 7 days and keeps the fresh ones", () => {
  const dir = tempDir();
  const { plan, ledger } = layout(dir);
  const eightDaysAgo = new Date(Date.now() - 8 * 24 * 3600 * 1000);
  const oneDayAgo = new Date(Date.now() - 24 * 3600 * 1000);
  const oldTime = eightDaysAgo / 1000;
  const freshTime = oneDayAgo / 1000;

  const oldFlag = bandera.flagPath("vieja", dir);
  const freshFlag = bandera.flagPath("nueva", dir);
  fs.mkdirSync(path.dirname(oldFlag), { recursive: true });
  fs.writeFileSync(oldFlag, "{}");
  fs.writeFileSync(freshFlag, "{}");
  fs.utimesSync(oldFlag, oldTime, oldTime);
  fs.utimesSync(freshFlag, freshTime, freshTime);

  const authDir = path.join(dir, "autorizaciones");
  fs.mkdirSync(authDir, { recursive: true });
  const oldAuth = path.join(authDir, "vieja.json");
  const freshAuth = path.join(authDir, "nueva.json");
  fs.writeFileSync(oldAuth, "[]");
  fs.writeFileSync(freshAuth, "[]");
  fs.utimesSync(oldAuth, oldTime, oldTime);
  fs.utimesSync(freshAuth, freshTime, freshTime);

  bandera.turnOn({ sessionId: "propia", plan, ledger }, dir, new Date(2026, 0, 5, 3, 7));
  // The session's own flag is 8 days old too: it must survive and still be the one that was read.
  const own = bandera.flagPath("propia", dir);
  fs.utimesSync(own, oldTime, oldTime);
  const revuelto = bandera.turnOn({ sessionId: "propia", plan, ledger }, dir, new Date(2026, 0, 5, 4, 0));

  assert.strictEqual(fs.existsSync(oldFlag), false);
  assert.strictEqual(fs.existsSync(freshFlag), true);
  assert.strictEqual(fs.existsSync(oldAuth), false);
  assert.strictEqual(fs.existsSync(freshAuth), true);
  assert.strictEqual(fs.existsSync(own), true);
  assert.strictEqual(revuelto.encendido, "2026-01-05 03:07");
});

test("15. no *.tmp file is left behind by any write", () => {
  const dir = tempDir();
  const { plan, ledger } = layout(dir);
  const now = new Date(2026, 0, 5, 3, 7);

  bandera.turnOn({ sessionId: "A", plan, ledger }, dir, now);
  bandera.updateFlag("A", (f) => { f.actividad += 1; }, dir);
  bandera.addAuthorization("A", { tipo: "push", patron: null }, dir, now);

  for (const sub of ["sesiones", "autorizaciones"]) {
    const files = fs.readdirSync(path.join(dir, sub));
    assert.deepStrictEqual(files.filter((f) => f.includes(".tmp")), [], `tmp left in ${sub}`);
  }
});

test("16. turnOn drops authorizations older than 15 minutes and the ones without ts", () => {
  const dir = tempDir();
  const { plan, ledger } = layout(dir);
  const t0 = new Date(2026, 0, 5, 3, 0);
  const fourteen = new Date(t0.getTime() + 14 * 60 * 1000);
  const twenty = new Date(t0.getTime() + 20 * 60 * 1000);

  bandera.addAuthorization("A", { tipo: "push", patron: null }, dir, t0);
  bandera.addAuthorization("A", { tipo: "deploy", patron: null }, dir, fourteen);
  bandera.addAuthorization("B", { tipo: "push", patron: null }, dir, t0);

  const authA = path.join(dir, "autorizaciones", "A.json");
  const stale = JSON.parse(fs.readFileSync(authA, "utf8"));
  stale.push({ tipo: "borrado", patron: null, at: "2026-01-04 03:00" });
  fs.writeFileSync(authA, JSON.stringify(stale));

  const authB = path.join(dir, "autorizaciones", "B.json");
  const bBefore = fs.readFileSync(authB, "utf8");

  bandera.turnOn({ sessionId: "A", plan, ledger }, dir, twenty);

  const left = bandera.readAuthorizations("A", dir);
  assert.deepStrictEqual(left.map((a) => a.tipo), ["deploy"]);
  assert.strictEqual(fs.readFileSync(authB, "utf8"), bBefore);
  assert.deepStrictEqual(bandera.readAuthorizations("B", dir).map((a) => a.tipo), ["push"]);
});

// ---- Windows: renameSync fails with EPERM/EACCES/EBUSY while another process holds the file open.
// Several hooks of the same session read and write the flag at once, so the writes retry.

// Replace fs.renameSync (the same object bandera.js calls) with one that throws `code` while `fails`
// returns true; `calls()` counts every attempt and `restore()` puts the original back.
function stubRename(fails, code = "EPERM") {
  const original = fs.renameSync;
  let calls = 0;
  fs.renameSync = (from, to) => {
    calls += 1;
    if (fails(from, to, calls)) {
      const err = new Error(`${code}: operation not permitted, rename '${from}' -> '${to}'`);
      err.code = code;
      throw err;
    }
    return original(from, to);
  };
  return {
    calls: () => calls,
    restore: () => {
      fs.renameSync = original;
    },
  };
}

function tmpFiles(dir, sub) {
  return fs.readdirSync(path.join(dir, sub)).filter((f) => f.endsWith(".tmp"));
}

test("17. updateFlag retries the rename while another process holds the flag", () => {
  const dir = tempDir();
  const { plan, ledger } = layout(dir);
  bandera.turnOn({ sessionId: "A", plan, ledger }, dir, new Date(2026, 0, 5, 3, 7));

  const stub = stubRename((from, to, calls) => calls <= 2);
  let flag;
  try {
    flag = bandera.updateFlag("A", (f) => { f.actividad = 7; }, dir);
  } finally {
    stub.restore();
  }

  assert.strictEqual(flag.actividad, 7);
  assert.strictEqual(JSON.parse(fs.readFileSync(bandera.flagPath("A", dir), "utf8")).actividad, 7);
  assert.strictEqual(stub.calls(), 3);
  assert.deepStrictEqual(tmpFiles(dir, "sesiones"), []);
});

test("18. updateFlag gives up after the retries, keeps the flag and leaves no *.tmp", () => {
  const dir = tempDir();
  const { plan, ledger } = layout(dir);
  bandera.turnOn({ sessionId: "A", plan, ledger }, dir, new Date(2026, 0, 5, 3, 7));
  const before = fs.readFileSync(bandera.flagPath("A", dir), "utf8");

  const stub = stubRename(() => true);
  try {
    assert.throws(() => bandera.updateFlag("A", (f) => { f.actividad = 9; }, dir), /EPERM/);
  } finally {
    stub.restore();
  }

  assert.strictEqual(fs.readFileSync(bandera.flagPath("A", dir), "utf8"), before);
  assert.strictEqual(JSON.parse(before).actividad, 0);
  assert.deepStrictEqual(tmpFiles(dir, "sesiones"), []);
});

test("19. addAuthorization and turnOff also survive a rename another process blocks", () => {
  const dir = tempDir();
  const { plan, ledger } = layout(dir);
  const on = new Date(2026, 0, 5, 3, 7);
  const off = new Date(2026, 0, 5, 4, 0);
  bandera.turnOn({ sessionId: "A", plan, ledger }, dir, on);

  const stub = stubRename((from, to, calls) => calls <= 2);
  let archived;
  try {
    bandera.addAuthorization("A", { tipo: "deploy", patron: "kn-app" }, dir, on);
    assert.deepStrictEqual(bandera.readAuthorizations("A", dir).map((a) => a.patron), ["kn-app"]);
    archived = bandera.turnOff("A", dir, off);
  } finally {
    stub.restore();
  }

  assert.strictEqual(archived, path.join(dir, "apagadas", "A-20260105-0400.json"));
  assert.strictEqual(fs.existsSync(archived), true);
  assert.strictEqual(fs.existsSync(bandera.flagPath("A", dir)), false);
  const authArchive = path.join(dir, "apagadas", "A-20260105-0400.autorizaciones.json");
  assert.strictEqual(fs.existsSync(authArchive), true);
  assert.deepStrictEqual(
    JSON.parse(fs.readFileSync(authArchive, "utf8")).map((a) => a.tipo),
    ["deploy"],
  );
  assert.strictEqual(fs.existsSync(path.join(dir, "autorizaciones", "A.json")), false);
  assert.deepStrictEqual(tmpFiles(dir, "sesiones"), []);
  assert.deepStrictEqual(tmpFiles(dir, "autorizaciones"), []);
});

test("20. updateFlag does not bring the flag back when turnOff ran meanwhile", () => {
  const dir = tempDir();
  const { plan, ledger } = layout(dir);
  bandera.turnOn({ sessionId: "A", plan, ledger }, dir, new Date(2026, 0, 5, 3, 7));

  const out = bandera.updateFlag(
    "A",
    (f) => {
      bandera.turnOff("A", dir, new Date(2026, 0, 5, 4, 0));
      f.actividad = 9;
    },
    dir,
  );

  assert.strictEqual(out, null);
  assert.strictEqual(bandera.isOn("A", dir), false);
  assert.strictEqual(fs.existsSync(bandera.flagPath("A", dir)), false);
  assert.deepStrictEqual(tmpFiles(dir, "sesiones"), []);
  assert.strictEqual(fs.existsSync(path.join(dir, "apagadas", "A-20260105-0400.json")), true);
});

test("21. turnOff archives the flag and leaves no live authorization when that rename fails", () => {
  const dir = tempDir();
  const { plan, ledger } = layout(dir);
  const now = new Date(2026, 0, 5, 3, 7);
  bandera.turnOn({ sessionId: "A", plan, ledger }, dir, now);
  bandera.addAuthorization("A", { tipo: "push", patron: null }, dir, now);

  const stub = stubRename((from, to) => String(to).endsWith(".autorizaciones.json"));
  let archived;
  try {
    archived = bandera.turnOff("A", dir, now);
  } finally {
    stub.restore();
  }

  assert.strictEqual(archived, path.join(dir, "apagadas", "A-20260105-0307.json"));
  assert.strictEqual(fs.existsSync(archived), true);
  assert.strictEqual(fs.existsSync(path.join(dir, "autorizaciones", "A.json")), false);
  assert.deepStrictEqual(bandera.readAuthorizations("A", dir), []);
});

test("22. every write renames a *.tmp file into place", () => {
  const dir = tempDir();
  const { plan, ledger } = layout(dir);
  const now = new Date(2026, 0, 5, 3, 7);
  const original = fs.renameSync;
  const seen = [];
  fs.renameSync = (from, to) => {
    seen.push({ from: String(from), to: String(to) });
    return original(from, to);
  };
  try {
    bandera.turnOn({ sessionId: "A", plan, ledger }, dir, now);
    bandera.updateFlag("A", (f) => { f.actividad += 1; }, dir);
    bandera.addAuthorization("A", { tipo: "push", patron: null }, dir, now);
  } finally {
    fs.renameSync = original;
  }

  assert.strictEqual(seen.length, 3);
  for (const r of seen) assert.ok(r.from.endsWith(".tmp"), `renamed from ${r.from}`);
  assert.deepStrictEqual(seen.map((r) => r.to), [
    bandera.flagPath("A", dir),
    bandera.flagPath("A", dir),
    path.join(dir, "autorizaciones", "A.json"),
  ]);
  assert.deepStrictEqual(tmpFiles(dir, "sesiones"), []);
  assert.deepStrictEqual(tmpFiles(dir, "autorizaciones"), []);
});

// ---------------------------------------------------------------- phase 8, attempt 3

const { spawnSync } = require("node:child_process");

function git(cwd, ...args) {
  const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", windowsHide: true });
  assert.strictEqual(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}

const excludeLines = (repo, line) =>
  fs
    .readFileSync(path.join(repo, ".git", "info", "exclude"), "utf8")
    .split(/\r?\n/)
    .filter((l) => l === line);

// Must keep working: a ledger outside any repo still gets its cola, with nothing else around it.
test("23. turnOn outside a git repo creates the cola and leaves nothing else behind", () => {
  const dir = tempDir();
  const { plan, ledger, ledgerDir } = layout(dir);
  const flag = bandera.turnOn({ sessionId: "A", plan, ledger }, dir, new Date(2026, 0, 5, 3, 7));
  assert.strictEqual(fs.readFileSync(flag.cola, "utf8"), COLA_HEADER);
  assert.deepStrictEqual(fs.readdirSync(ledgerDir).sort(), ["bitacora-sueno.md", "cola-manana.md", "progress.md"]);
});

test("24. turnOn keeps the cola out of git through info/exclude, once", () => {
  const dir = tempDir();
  const repo = path.join(dir, "repo");
  git(dir, "init", "-q", repo);
  fs.mkdirSync(path.join(repo, "docs"));
  const plan = path.join(dir, "plan.md");
  fs.writeFileSync(plan, "# Plan\n");
  const ledger = path.join(repo, "docs", "ledger.md");

  bandera.turnOn({ sessionId: "A", plan, ledger }, dir, new Date(2026, 0, 5, 3, 7));
  assert.strictEqual(excludeLines(repo, "/docs/cola-manana.md").length, 1);
  const status = git(repo, "status", "--porcelain", "--untracked-files=all");
  assert.ok(!status.includes("cola-manana"), status);
  assert.ok(status.includes("ledger.md"), status);

  bandera.turnOn({ sessionId: "A", plan, ledger }, dir, new Date(2026, 0, 5, 3, 9));
  assert.strictEqual(excludeLines(repo, "/docs/cola-manana.md").length, 1);
});

test("25. turnOn inside a linked worktree writes the common info/exclude with a root-relative line", () => {
  const dir = tempDir();
  const repo = path.join(dir, "repo");
  git(dir, "init", "-q", repo);
  git(repo, "-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init");
  const work = path.join(repo, ".worktrees", "w");
  git(repo, "worktree", "add", "-q", "--detach", work);
  fs.mkdirSync(path.join(work, "docs"));
  const plan = path.join(dir, "plan.md");
  fs.writeFileSync(plan, "# Plan\n");

  bandera.turnOn({ sessionId: "A", plan, ledger: path.join(work, "docs", "ledger.md") }, dir, new Date(2026, 0, 5, 3, 7));
  assert.strictEqual(excludeLines(repo, "/docs/cola-manana.md").length, 1);
  const status = git(work, "status", "--porcelain", "--untracked-files=all");
  assert.ok(!status.includes("cola-manana"), status);
  assert.ok(status.includes("ledger.md"), status);
});

// Must keep working: ordinary commands, flags that look like secrets but are not, and ports.
test("26. redactSecrets leaves ordinary commands as they are", () => {
  const redact = bandera.redactSecrets || ((text) => text);
  for (const cmd of [
    "git push origin main",
    "ssh kn-app ls",
    "rm -rf build",
    "curl https://example.com/x",
    "docker compose up -d --build",
    "MAX_TOKENS=5 node x.js",
    "echo $TOKEN_COUNT",
    "npm run build -- --mode production",
    'git commit -m "fix token parsing"',
    'mysql -h db -u root -p -e "select 1"',
    "AUTHOR=juan git log",
    "docker run -p 8080:80 nginx",
    "ssh -p 22 u@h ls",
    "git push -u origin main",
    "curl -u admin https://x.example.com",
    "docker login -u u --password-stdin reg",
  ]) {
    assert.strictEqual(redact(cmd), cmd);
  }
});

test("27. redactSecrets hides the secret and keeps a mark in its place", () => {
  assert.strictEqual(typeof bandera.redactSecrets, "function");
  const cases = [
    ['curl -H "Authorization: Bearer abcDEF123456789" https://api.x.com', "abcDEF123456789"],
    ["curl -H 'x-api-key: fake-key-0000' https://c.x/api", "fake-key-0000"],
    ["PGPASSWORD=fakepass999 psql -h db.prod -U app", "fakepass999"],
    ['$env:GITHUB_TOKEN="ghp_aaaaaaaaaaaaaaaaaaaaaaaa1234"; gh release create', "ghp_aaaaaaaaaaaaaaaaaaaaaaaa1234"],
    ['mysql -h db -u root -pFak3pass! -e "select 1"', "Fak3pass!"],
    ["docker login reg -u u --password fakepass123", "fakepass123"],
    ["git clone https://user:faketok3n@github.com/o/r.git", "faketok3n"],
    ['mcp__x__deploy {"token":"abc123","name":"app"}', "abc123"],
    ["echo sk-ant-api03-ABCDEFGHIJKLMNOPQRST", "sk-ant-api03-ABCDEFGHIJKLMNOPQRST"],
    ["API_KEY=xyz npm run deploy", "xyz"],
    ["curl -u admin:fakepw77 https://x.example.com/api", "fakepw77"],
    ["curl --user admin:fakepw78 https://x.example.com/api", "fakepw78"],
    ["sshpass -p fakepw79 ssh u@h ls", "fakepw79"],
    ["docker login reg.example.com -u u -p fakepw80", "fakepw80"],
  ];
  for (const [cmd, secret] of cases) {
    const out = bandera.redactSecrets(cmd);
    assert.ok(!out.includes(secret), `${cmd} -> ${out}`);
    assert.ok(out.includes("***"), `${cmd} -> ${out}`);
  }
});

test("28. appendCola redacts the detail before it is cut and written", () => {
  const dir = tempDir();
  const { plan, ledger } = layout(dir);
  const flag = bandera.turnOn({ sessionId: "A", plan, ledger }, dir, new Date(2026, 0, 5, 3, 7));
  bandera.appendCola(flag, { tipo: "deploy", detalle: "PGPASSWORD=fakepass999 psql -h db", motivo: "m" }, new Date(2026, 0, 5, 3, 8));
  const text = fs.readFileSync(flag.cola, "utf8");
  assert.ok(!text.includes("fakepass999"), text);
  assert.ok(text.includes("PGPASSWORD=***"), text);
});

// ---------------------------------------------------------------- phase 8, attempt 4

const { spawn } = require("node:child_process");
const BANDERA = path.join(__dirname, "bandera.js");

// appendCola on a long detail runs in a child so that a quadratic redaction fails by timeout
// instead of freezing the whole test run.
function colaMillis(detalle) {
  const dir = tempDir();
  const { plan, ledger } = layout(dir);
  const flag = bandera.turnOn({ sessionId: "A", plan, ledger }, dir, new Date(2026, 0, 5, 3, 7));
  const script =
    `const b = require(${JSON.stringify(BANDERA)});` +
    `const d = require("node:fs").readFileSync(0, "utf8");` +
    `const t0 = process.hrtime.bigint();` +
    `b.appendCola(${JSON.stringify(flag)}, { tipo: "deploy", detalle: d, motivo: "m" });` +
    `process.stdout.write(String(Number(process.hrtime.bigint() - t0) / 1e6));`;
  const r = spawnSync(process.execPath, ["-e", script], { input: detalle, encoding: "utf8", timeout: 8000, windowsHide: true });
  assert.ok(!r.error, `appendCola did not finish in 8 s: ${r.error && r.error.message}`);
  assert.strictEqual(r.status, 0, r.stderr);
  return { ms: Number(r.stdout), text: fs.readFileSync(flag.cola, "utf8") };
}

test("29. appendCola redacts only the head of a long detail, in well under a second", () => {
  for (const [name, detalle] of Object.entries({
    "a-": "a-".repeat(225000),
    "a.": "a.".repeat(225000),
    "curl -u ": "curl -u ".repeat(60000),
    "mysql ": "mysql ".repeat(80000),
    "sshpass ": "sshpass ".repeat(60000),
  })) {
    const { ms } = colaMillis(detalle);
    assert.ok(ms < 1000, `${name}: ${ms} ms`);
  }
  const head = colaMillis(`echo TOKEN=supersecret123 ${"y".repeat(5000)}`);
  assert.ok(head.text.includes("TOKEN=***"), head.text);
  assert.ok(!head.text.includes("supersecret"), head.text);

  // A secret cut by the window is dropped whole, not left half written.
  const cut = colaMillis(`${"a ".repeat(2040)}ghp_${"b".repeat(40)}`);
  assert.ok(!cut.text.includes("ghp_"), cut.text);
});

test("30. turnOn keeps the cola out of git when the ledger sits behind a junction (windows)", (t) => {
  if (process.platform !== "win32") return t.skip("junctions");
  const dir = tempDir();
  const repo = path.join(dir, "repo");
  git(dir, "init", "-q", repo);
  const link = path.join(dir, "link");
  fs.symlinkSync(repo, link, "junction");
  const plan = path.join(dir, "plan.md");
  fs.writeFileSync(plan, "# Plan\n");
  bandera.turnOn({ sessionId: "A", plan, ledger: path.join(link, "ledger.md") }, dir, new Date(2026, 0, 5, 3, 7));
  assert.strictEqual(excludeLines(repo, "/cola-manana.md").length, 1);
});

function runWorkers(dir, count, loops, env) {
  const script =
    `const b = require(${JSON.stringify(BANDERA)});` +
    `const [dir, id, loops] = [process.argv[1], process.argv[2], Number(process.argv[3])];` +
    `for (let i = 0; i < loops; i++) {` +
    `  b.updateFlag("A", (f) => { f.actividad = (f.actividad || 0) + 1; }, dir);` +
    `  b.addAuthorization("A", { tipo: "push", patron: id + "-" + i }, dir);` +
    `}`;
  return Promise.all(
    Array.from({ length: count }, (_, n) =>
      new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ["-e", script, dir, String(n), String(loops)], {
          env: { ...process.env, ...env },
          windowsHide: true,
          stdio: ["ignore", "ignore", "pipe"],
        });
        let err = "";
        child.stderr.on("data", (c) => (err += c));
        child.on("error", reject);
        child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err || `exit ${code}`))));
      }),
    ),
  );
}

test("31. eight processes updating one session lose no update", async () => {
  const dir = tempDir();
  const { plan, ledger } = layout(dir);
  bandera.turnOn({ sessionId: "A", plan, ledger }, dir, new Date());
  await runWorkers(dir, 8, 25, { MODO_SUENO_LOCK_WAIT_MS: "20000" });
  assert.strictEqual(bandera.readFlag("A", dir).actividad, 200);
  const auths = bandera.readAuthorizations("A", dir);
  assert.strictEqual(auths.length, 200);
  assert.strictEqual(new Set(auths.map((a) => a.patron)).size, 200);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, "sesiones")), ["A.json"]);

  // A lock left by a killed process (older than 5 s) is broken, not waited for.
  const lock = path.join(dir, "sesiones", "A.lock");
  fs.mkdirSync(lock);
  const old = new Date(Date.now() - 10000);
  fs.utimesSync(lock, old, old);
  const t0 = Date.now();
  bandera.updateFlag("A", (f) => { f.actividad += 1; }, dir);
  assert.ok(Date.now() - t0 < 1000, `took ${Date.now() - t0} ms`);
  assert.strictEqual(bandera.readFlag("A", dir).actividad, 201);
  assert.strictEqual(fs.existsSync(lock), false);
});

test("32. a fresh lock of somebody else delays the write by the wait and then goes ahead without it", () => {
  assert.strictEqual(typeof bandera.lockWaitMs, "function");
  const saved = process.env.MODO_SUENO_LOCK_WAIT_MS;
  const dir = tempDir();
  const { plan, ledger } = layout(dir);
  bandera.turnOn({ sessionId: "A", plan, ledger }, dir, new Date());
  const lock = path.join(dir, "sesiones", "A.lock");
  fs.mkdirSync(lock);
  try {
    process.env.MODO_SUENO_LOCK_WAIT_MS = "200";
    assert.strictEqual(bandera.lockWaitMs(), 200);
    let t0 = Date.now();
    bandera.updateFlag("A", (f) => { f.actividad += 1; }, dir);
    assert.ok(Date.now() - t0 < 1000, `took ${Date.now() - t0} ms`);
    assert.strictEqual(bandera.readFlag("A", dir).actividad, 1);

    process.env.MODO_SUENO_LOCK_WAIT_MS = "abc";
    assert.strictEqual(bandera.lockWaitMs(), 2000);
    t0 = Date.now();
    bandera.updateFlag("A", (f) => { f.actividad += 1; }, dir);
    const took = Date.now() - t0;
    assert.ok(took >= 1500 && took <= 3000, `took ${took} ms`);
    assert.strictEqual(bandera.readFlag("A", dir).actividad, 2);

    process.env.MODO_SUENO_LOCK_WAIT_MS = "999999";
    assert.strictEqual(bandera.lockWaitMs(), 20000);
    delete process.env.MODO_SUENO_LOCK_WAIT_MS;
    assert.strictEqual(bandera.lockWaitMs(), 2000);
  } finally {
    if (saved === undefined) delete process.env.MODO_SUENO_LOCK_WAIT_MS;
    else process.env.MODO_SUENO_LOCK_WAIT_MS = saved;
  }
});

test("33. unreadable flags: what counts, and the writers keep their bytes", () => {
  const dir = tempDir();
  const { plan, ledger } = layout(dir);
  const put = (id, content) => {
    const file = bandera.flagPath(id, dir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  };
  for (const [id, content] of [["vacia", ""], ["binaria", Buffer.from([0, 255, 1])], ["nula", "null"], ["lista", "[]"]]) {
    put(id, content);
    const flag = bandera.readFlag(id, dir);
    assert.ok(flag && flag.ilegible === true, id);
    assert.strictEqual(bandera.isOn(id, dir), true, id);
  }
  fs.mkdirSync(bandera.flagPath("carpeta", dir), { recursive: true });
  assert.strictEqual(bandera.readFlag("carpeta", dir).ilegible, true);

  // A byte order mark in front of valid JSON is still a flag. Written by code, never as a literal.
  put("bom", String.fromCharCode(0xfeff) + JSON.stringify({ version: 1, sessionId: "bom", plan: "p", ledger: "l" }));
  const bom = bandera.readFlag("bom", dir);
  assert.strictEqual(bom.ilegible, undefined);
  assert.strictEqual(bom.plan, "p");

  // updateFlag on an unreadable flag writes nothing.
  const file = put("rota", "{ roto");
  const before = fs.readFileSync(file);
  assert.strictEqual(bandera.updateFlag("rota", (f) => { f.actividad = 9; }, dir), null);
  assert.ok(before.equals(fs.readFileSync(file)));

  // turnOn over a broken one gives a new flag; turnOff archives it.
  const now = new Date();
  const fresh = bandera.turnOn({ sessionId: "rota", plan, ledger }, dir, now);
  assert.strictEqual(fresh.actividad, 0);
  assert.strictEqual(fresh.encendido, bandera.stamp(now));
  assert.strictEqual(bandera.readFlag("rota", dir).ilegible, undefined);
  put("rota2", "{ roto");
  const archived = bandera.turnOff("rota2", dir, now);
  assert.ok(archived && fs.existsSync(archived));
  assert.strictEqual(fs.existsSync(bandera.flagPath("rota2", dir)), false);

  // sesiones as a FILE: there is no flag (ENOTDIR on Linux, ENOENT on Windows).
  const dir2 = tempDir();
  fs.writeFileSync(path.join(dir2, "sesiones"), "x");
  assert.strictEqual(bandera.readFlag("A", dir2), null);
});
