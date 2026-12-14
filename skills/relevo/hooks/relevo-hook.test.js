const { test } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const HOOK = path.join(__dirname, "relevo-hook.js");

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "relevo-"));
}

function runHook(dir, input, extraEnv = {}) {
  const res = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify(input),
    // No test may read the real ~/.config/opencode/modo-sueno: dream mode defaults to an empty folder.
    env: { ...process.env, RELEVO_DIR: dir, MODO_SUENO_DIR: path.join(dir, "sin-modo-sueno"), ...extraEnv },
    encoding: "utf8",
  });
  assert.strictEqual(res.status, 0, res.stderr);
  return res.stdout.trim() ? JSON.parse(res.stdout) : null;
}

function runCli(dir, args, cwd) {
  return spawnSync(process.execPath, [HOOK, ...args], {
    env: { ...process.env, RELEVO_DIR: dir },
    encoding: "utf8",
    cwd,
  });
}

function context(out) {
  return out?.hookSpecificOutput?.additionalContext ?? "";
}

function writeRelevo(dir, name, tarea, ageMs = 0) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, `# Relevo — 2026-10-27 10:00\n\n## Tarea\n${tarea}\n\n## Siguiente paso\nX\n`);
  if (ageMs) {
    const t = new Date(Date.now() - ageMs);
    fs.utimesSync(file, t, t);
  }
  return file;
}

function firstPrompt(dir, prompt, sessionId = "s-new") {
  return runHook(dir, { hook_event_name: "UserPromptSubmit", session_id: sessionId, prompt, cwd: "C:/p/uno" });
}

function toolUse(dir, toolName, toolInput, sessionId = "s-lectora") {
  return runHook(dir, { hook_event_name: "PostToolUse", session_id: sessionId, tool_name: toolName, tool_input: toolInput });
}

function consumedOf(file) {
  return file.replace(/\.md$/, ".consumido.md");
}

// ---- ruta --tema ----

test("ruta --tema builds <slug>-<date>-<time>.md and two calls in a row differ", () => {
  const dir = tempDir();
  const first = runCli(dir, ["ruta", "--tema", "Sell Brain pagos"]);
  assert.strictEqual(first.status, 0, first.stderr);
  const firstPath = first.stdout.trim();
  assert.strictEqual(path.dirname(firstPath), dir);
  assert.match(path.basename(firstPath), /^sell-brain-pagos-\d{8}-\d{4}\.md$/);
  assert.ok(!fs.existsSync(firstPath), "ruta must not create the handoff itself");

  fs.writeFileSync(firstPath, "x");
  const secondPath = runCli(dir, ["ruta", "--tema", "Sell Brain pagos"]).stdout.trim();
  assert.notStrictEqual(secondPath, firstPath);
  assert.match(path.basename(secondPath), /^sell-brain-pagos-\d{8}-\d{4}(-2)?\.md$/);

  fs.writeFileSync(secondPath, "x");
  const thirdPath = runCli(dir, ["ruta", "--tema", "Sell Brain pagos"]).stdout.trim();
  assert.ok(![firstPath, secondPath].includes(thirdPath), "a third call must not reuse an existing name");
});

test("ruta --tema strips accents and punctuation and caps the slug at 60 chars", () => {
  const dir = tempDir();
  const accented = runCli(dir, ["ruta", "--tema", "  Atenea: Migración (ñandú!) "]).stdout.trim();
  assert.match(path.basename(accented), /^atenea-migracion-nandu-\d{8}-\d{4}\.md$/);

  const long = runCli(dir, ["ruta", "--tema", "palabra ".repeat(20)]).stdout.trim();
  const slug = path.basename(long).replace(/-\d{8}-\d{4}(-\d+)?\.md$/, "");
  assert.ok(slug.length <= 60, slug);
  assert.ok(!slug.endsWith("-"), slug);
  assert.ok(slug.startsWith("palabra-palabra"), slug);

  // The 60-char cut lands right on the separator: it must not leave a trailing dash.
  const edge = runCli(dir, ["ruta", "--tema", `${"a".repeat(59)} bbb`]).stdout.trim();
  assert.match(path.basename(edge), /^a{59}-\d{8}-\d{4}\.md$/);
});

test("ruta without --tema, or with an empty one, exits 2 and creates nothing", () => {
  const dir = tempDir();
  for (const args of [["ruta", "C:\\x"], ["ruta"], ["ruta", "--tema", ""], ["ruta", "--tema", "!!!"]]) {
    const res = runCli(dir, args);
    assert.strictEqual(res.status, 2, args.join(" "));
    assert.match(res.stderr, /usa: ruta --tema/);
    assert.strictEqual(res.stdout.trim(), "");
  }
});

// ---- SessionStart no longer claims anything ----

test("SessionStart clear/startup with a fresh pending handoff emits nothing and renames nothing", () => {
  const dir = tempDir();
  const file = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos de Sell Brain");

  for (const source of ["clear", "startup"]) {
    assert.strictEqual(runHook(dir, { source, cwd: "C:/p/uno", session_id: "s2" }), null);
  }
  assert.ok(fs.existsSync(file));
  assert.ok(!fs.existsSync(consumedOf(file)));
});

// ---- first prompt "sigue" ----

test("'sigue sell brain' as first prompt claims only the matching handoff", () => {
  const dir = tempDir();
  const sell = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Arreglar pagos de Hotmart");
  const other = writeRelevo(dir, "aprendizaje-hermes-20261027-0900.md", "Cerrar el aprendizaje");
  // Shares only one of the two hint words: every word must match, not any.
  const partial = writeRelevo(dir, "sell-otro-20261027-0800.md", "Cosa distinta");

  const out = firstPrompt(dir, "sigue sell brain");

  assert.strictEqual(out.hookSpecificOutput.hookEventName, "UserPromptSubmit");
  const ctx = context(out);
  assert.match(ctx, /RELEVO: el usuario pidió retomar "sell brain"/);
  assert.ok(ctx.includes(consumedOf(sell)), ctx);
  assert.ok(fs.existsSync(consumedOf(sell)));
  assert.ok(!fs.existsSync(sell));
  assert.ok(fs.existsSync(other), "the other handoff stays pending");
  assert.ok(fs.existsSync(partial), "a partial match stays pending");
  assert.ok(!ctx.includes("aprendizaje-hermes"));
});

test("stop words in the hint are ignored when matching", () => {
  const dir = tempDir();
  const sell = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");
  writeRelevo(dir, "atenea-20261027-0900.md", "Otra cosa");

  const ctx = context(firstPrompt(dir, "sigue con lo de la sell brain"));
  assert.ok(ctx.includes(consumedOf(sell)), ctx);
});

test("matching ignores accents and case in the hint and in ## Tarea", () => {
  const dir = tempDir();
  const file = writeRelevo(dir, "x-20261027-1000.md", "Migración de ÁTENEA a Expo");
  writeRelevo(dir, "y-20261027-0900.md", "Nada que ver");

  const ctx = context(firstPrompt(dir, "Sigue atenéa"));
  assert.ok(ctx.includes(consumedOf(file)), ctx);
});

test("bare 'sigue' lists every pending handoff, claims nothing and says not to choose", () => {
  const dir = tempDir();
  const a = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Arreglar pagos de Hotmart");
  const b = writeRelevo(dir, "aprendizaje-hermes-20261027-0900.md", "Cerrar el aprendizaje");

  const ctx = context(firstPrompt(dir, "sigue"));

  assert.match(ctx, /sin pista/);
  assert.ok(ctx.includes("- sell-brain-pagos-20261027-1000.md · "), ctx);
  assert.ok(ctx.includes("- aprendizaje-hermes-20261027-0900.md · "), ctx);
  assert.match(ctx, /\d{4}-\d{2}-\d{2} \d{2}:\d{2} · Arreglar pagos de Hotmart/);
  assert.match(ctx, /No elijas tú/);
  assert.match(ctx, /reclamar "<archivo>"/);
  assert.match(ctx, /Nunca leas un \.consumido\.md/);
  assert.ok(fs.existsSync(a) && fs.existsSync(b));
  assert.ok(!fs.existsSync(consumedOf(a)) && !fs.existsSync(consumedOf(b)));
});

test("a hint matching two handoffs lists them with 'coinciden 2' and claims none", () => {
  const dir = tempDir();
  const a = writeRelevo(dir, "uno-20261027-1000.md", "Trabajo sobre Hermes y Ragnar");
  const b = writeRelevo(dir, "dos-20261027-0900.md", "Revisar Hermes");
  writeRelevo(dir, "tres-20261027-0800.md", "Sell Brain");

  const ctx = context(firstPrompt(dir, "sigue hermes"));

  assert.match(ctx, /coinciden 2 con "hermes"/);
  assert.ok(fs.existsSync(a) && fs.existsSync(b));
  assert.ok(ctx.includes("- tres-20261027-0800.md"), "the list shows every pending one, not just the matches");
  assert.match(ctx, /No elijas tú/);
});

test("a hint with no match says 'ninguno coincide' and lists the pending ones", () => {
  const dir = tempDir();
  const a = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");

  const ctx = context(firstPrompt(dir, "sigue kainet"));

  assert.match(ctx, /ninguno coincide con "kainet"/);
  assert.ok(ctx.includes("- sell-brain-pagos-20261027-1000.md"));
  assert.ok(fs.existsSync(a));
});

test("a hint of only stop words counts as no hint", () => {
  const dir = tempDir();
  writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");

  const ctx = context(firstPrompt(dir, "sigue con lo de la"));
  assert.match(ctx, /sin pista/);
});

test("with zero pending handoffs it says so and does not list anything", () => {
  const dir = tempDir();
  writeRelevo(dir, "viejo.consumido.md", "Ya usado");

  const ctx = context(firstPrompt(dir, "sigue"));

  assert.match(ctx, /No hay relevos pendientes/);
  assert.doesNotMatch(ctx, /No elijas tú/);
  assert.doesNotMatch(ctx, /viejo/);
});

test("the word 'sigue' must be the start of the prompt and a whole word", () => {
  const dir = tempDir();
  writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");

  assert.strictEqual(firstPrompt(dir, "hola, sigue sell brain", "a"), null);
  assert.strictEqual(firstPrompt(dir, "siguemos con eso", "b"), null);
  assert.strictEqual(firstPrompt(dir, "", "c"), null);
  assert.match(context(firstPrompt(dir, "  SIGUE sell brain", "d")), /RELEVO: el usuario pidió/);
});

test("a second prompt of the same session does nothing, even if it says 'sigue'", () => {
  const dir = tempDir();
  const sell = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");

  assert.strictEqual(firstPrompt(dir, "hola", "same"), null);
  assert.strictEqual(firstPrompt(dir, "sigue sell brain", "same"), null);
  assert.ok(fs.existsSync(sell));
  assert.ok(!fs.existsSync(consumedOf(sell)));
});

test("the first prompt is marked even when it is not a 'sigue'", () => {
  const dir = tempDir();
  firstPrompt(dir, "hola", "marcada");
  const marks = fs.readdirSync(path.join(dir, "primer-prompt"));
  assert.deepStrictEqual(marks, ["marcada.json"]);
});

test("a different session still gets its own first prompt", () => {
  const dir = tempDir();
  writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");

  assert.strictEqual(firstPrompt(dir, "hola", "uno"), null);
  assert.match(context(firstPrompt(dir, "sigue sell", "dos")), /RELEVO: el usuario pidió/);
});

test("without session_id it always acts and leaves no mark", () => {
  const dir = tempDir();
  writeRelevo(dir, "a-20261027-1000.md", "Uno");
  writeRelevo(dir, "b-20261027-0900.md", "Dos");
  const input = { hook_event_name: "UserPromptSubmit", prompt: "sigue", cwd: "C:/p/uno" };

  assert.match(context(runHook(dir, input)), /sin pista/);
  assert.match(context(runHook(dir, input)), /sin pista/);
  assert.ok(!fs.existsSync(path.join(dir, "primer-prompt")));
});

test("first-prompt marks older than 7 days are pruned, newer ones kept", () => {
  const dir = tempDir();
  const markDir = path.join(dir, "primer-prompt");
  fs.mkdirSync(markDir, { recursive: true });
  const stale = path.join(markDir, "vieja.json");
  const recent = path.join(markDir, "reciente.json");
  fs.writeFileSync(stale, "{}");
  fs.writeFileSync(recent, "{}");
  const old = new Date(Date.now() - 8 * 24 * 3600 * 1000);
  fs.utimesSync(stale, old, old);

  firstPrompt(dir, "hola", "nueva");

  assert.ok(!fs.existsSync(stale));
  assert.ok(fs.existsSync(recent));
  assert.ok(fs.existsSync(path.join(markDir, "nueva.json")));
});

test("an existing mark short-circuits: no pruning on that prompt, pruning when a new mark is created", () => {
  const dir = tempDir();
  const markDir = path.join(dir, "primer-prompt");
  fs.mkdirSync(markDir, { recursive: true });
  fs.writeFileSync(path.join(markDir, "X.json"), "{}");
  const stale = path.join(markDir, "vieja.json");
  fs.writeFileSync(stale, "{}");
  const old = new Date(Date.now() - 8 * 24 * 3600 * 1000);
  fs.utimesSync(stale, old, old);

  assert.strictEqual(firstPrompt(dir, "hola", "X"), null);
  assert.ok(fs.existsSync(stale), "a prompt of an already-marked session must not scan the folder");

  firstPrompt(dir, "hola", "Y");
  assert.ok(!fs.existsSync(stale), "creating a new mark prunes the old ones");
});

test("if the mark appears between the check and the write (EEXIST), it is not a first prompt", () => {
  const dir = tempDir();
  writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");
  fs.mkdirSync(path.join(dir, "primer-prompt"));
  fs.writeFileSync(path.join(dir, "primer-prompt", "R.json"), "{}");
  // The preload makes the existence check lie, as if a sibling hook wrote the mark right after it.
  const preload = path.join(tempDir(), "blind.js");
  fs.writeFileSync(preload, [
    'const fs = require("node:fs");',
    "const real = fs.existsSync;",
    "fs.existsSync = (p) => (String(p).includes('primer-prompt') ? false : real(p));",
  ].join("\n"));

  const res = spawnSync(process.execPath, ["--require", preload, HOOK], {
    input: JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "R", prompt: "sigue", cwd: "C:/p" }),
    env: { ...process.env, RELEVO_DIR: dir },
    encoding: "utf8",
  });

  assert.strictEqual(res.status, 0, res.stderr);
  assert.strictEqual(res.stdout.trim(), "");
});

test("claiming never overwrites an existing .consumido.md: it takes the next free -N suffix", () => {
  const dir = tempDir();
  const taken = path.join(dir, "sell-brain-pagos-20261027-1000.consumido.md");
  fs.writeFileSync(taken, "VIEJO");
  fs.writeFileSync(path.join(dir, "sell-brain-pagos-20261027-1000.consumido-2.md"), "VIEJO2");
  const file = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");

  const ctx = context(firstPrompt(dir, "sigue sell brain"));

  const expected = path.join(dir, "sell-brain-pagos-20261027-1000.consumido-3.md");
  assert.ok(ctx.includes(expected), ctx);
  assert.ok(fs.existsSync(expected));
  assert.ok(!fs.existsSync(file));
  assert.strictEqual(fs.readFileSync(taken, "utf8"), "VIEJO");
  assert.strictEqual(fs.readFileSync(path.join(dir, "sell-brain-pagos-20261027-1000.consumido-2.md"), "utf8"), "VIEJO2");
});

test("reclamar never overwrites an existing .consumido.md and prints the real path", () => {
  const dir = tempDir();
  const taken = path.join(dir, "atenea-2c191b6d.consumido.md");
  fs.writeFileSync(taken, "VIEJO");
  const file = writeRelevo(dir, "atenea-2c191b6d.md", "App");

  const res = runCli(dir, ["reclamar", "atenea-2c191b6d.md"]);

  const expected = path.join(dir, "atenea-2c191b6d.consumido-2.md");
  assert.strictEqual(res.status, 0, res.stderr);
  assert.strictEqual(res.stdout.trim(), expected);
  assert.ok(fs.existsSync(expected));
  assert.ok(!fs.existsSync(file));
  assert.strictEqual(fs.readFileSync(taken, "utf8"), "VIEJO");
});

test("ruta fails loudly when RELEVO_DIR cannot be created", () => {
  const holder = tempDir();
  const notADir = path.join(holder, "archivo");
  fs.writeFileSync(notADir, "x");

  const res = runCli(notADir, ["ruta", "--tema", "algo"]);

  assert.notStrictEqual(res.status, 0);
  assert.notStrictEqual(res.status, 2, "2 means 'bad usage'");
  assert.strictEqual(res.stdout.trim(), "");
  assert.ok(res.stderr.trim().length > 0);
});

test(".consumido files and subfolders are never candidates", () => {
  const dir = tempDir();
  writeRelevo(dir, "x.consumido.md", "Tema compartido");
  writeRelevo(dir, "x.consumido-0901.md", "Tema compartido");
  writeRelevo(dir, "real-20261027-1000.md", "Tema compartido");
  fs.mkdirSync(path.join(dir, "contador"));
  fs.writeFileSync(path.join(dir, "contador", "s1.md"), "# Relevo\n## Tarea\nTema compartido\n");
  fs.mkdirSync(path.join(dir, "otra.md"));
  writeRelevo(dir, "nota.txt", "Tema compartido");

  const listed = context(firstPrompt(dir, "sigue", "a"));
  assert.ok(listed.includes("- real-20261027-1000.md"));
  const items = listed.split("\n").filter((l) => l.startsWith("- "));
  assert.strictEqual(items.length, 1, items.join("\n"));
  assert.doesNotMatch(listed, /s1\.md|otra\.md|nota\.txt/);

  const claimed = context(firstPrompt(dir, "sigue tema compartido", "b"));
  assert.ok(claimed.includes("real-20261027-1000.consumido.md"), claimed);
  assert.ok(fs.existsSync(path.join(dir, "x.consumido.md")));
  assert.ok(fs.existsSync(path.join(dir, "x.consumido-0901.md")));
});

test("a legacy handoff (<carpeta>-<hash>.md) is listed and claimed with 'sigue red copy'", () => {
  const dir = tempDir();
  const legacy = writeRelevo(dir, "red-copy-trade-d941aaa5.md", "Motor de copy trading");
  writeRelevo(dir, "atenea-2c191b6d.md", "App de trading");
  writeRelevo(dir, "plan-vinculo-clave-verificada-iter3-266d6988.md", "Vínculo de clave");

  const listed = context(firstPrompt(dir, "sigue", "a"));
  assert.ok(listed.includes("- red-copy-trade-d941aaa5.md"), listed);
  assert.ok(listed.includes("- atenea-2c191b6d.md"));
  assert.ok(listed.includes("- plan-vinculo-clave-verificada-iter3-266d6988.md"));

  const claimed = context(firstPrompt(dir, "sigue red copy", "b"));
  assert.ok(claimed.includes(consumedOf(legacy)), claimed);
  assert.ok(fs.existsSync(consumedOf(legacy)));
});

test("the list is newest first, capped at 15 with 'y N más', first line of ## Tarea cut at 120", () => {
  const dir = tempDir();
  for (let i = 0; i < 17; i++) {
    // i = 0 is the newest; the larger i, the older. The names sort the opposite way on purpose,
    // so a plain directory listing cannot pass for "newest first".
    writeRelevo(dir, `tema-${String(99 - i)}-20261027-1000.md`, `Tarea ${i}`, (i + 1) * 3600 * 1000);
  }
  const longLine = "L".repeat(200);
  const dirLong = tempDir();
  writeRelevo(dirLong, "largo-20261027-1000.md", `\n${longLine}\nsegunda línea`);
  const dirTwoLines = tempDir();
  writeRelevo(dirTwoLines, "dos-20261027-1000.md", "Primera línea\nsegunda línea");

  const ctx = context(firstPrompt(dir, "sigue"));
  const lines = ctx.split("\n").filter((l) => l.startsWith("- "));
  assert.strictEqual(lines.length, 15);
  assert.ok(lines[0].startsWith("- tema-99-"), lines[0]);
  assert.ok(lines[14].startsWith("- tema-85-"), lines[14]);
  assert.ok(!ctx.includes("tema-84-") && !ctx.includes("tema-83-"));
  assert.match(ctx, /y 2 más/);

  const longCtx = context(firstPrompt(dirLong, "sigue"));
  assert.ok(longCtx.includes(" · " + "L".repeat(120)), longCtx);
  assert.ok(!longCtx.includes("L".repeat(121)));
  assert.doesNotMatch(longCtx, /segunda línea/);

  const twoCtx = context(firstPrompt(dirTwoLines, "sigue"));
  assert.match(twoCtx, / · Primera línea\n/);
});

test("the claim message tells the model to read the consumed file", () => {
  const dir = tempDir();
  const file = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");
  const ctx = context(firstPrompt(dir, "sigue sell brain"));
  assert.match(ctx, /Antes de responder, lee completo /);
  assert.match(ctx, /"Siguiente paso"/);
  assert.ok(ctx.includes(consumedOf(file)));
});

// ---- resumed sessions have no "first prompt" ----

test("a resumed or forked session does not claim a handoff with 'sigue ...'", () => {
  for (const source of ["resume", "fork"]) {
    const dir = tempDir();
    const file = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");

    assert.strictEqual(runHook(dir, { source, cwd: "C:/p/uno", session_id: "X" }), null);
    assert.strictEqual(firstPrompt(dir, "sigue sell brain", "X"), null, source);
    assert.ok(fs.existsSync(file), source);
    assert.ok(!fs.existsSync(consumedOf(file)), source);
  }
});

test("resume/fork without a session_id writes no mark, and clear/startup never do", () => {
  const dir = tempDir();
  runHook(dir, { source: "resume", cwd: "C:/p/uno" });
  runHook(dir, { source: "clear", cwd: "C:/p/uno", session_id: "c" });
  runHook(dir, { source: "startup", cwd: "C:/p/uno", session_id: "s" });
  assert.ok(!fs.existsSync(path.join(dir, "primer-prompt")));
});

// ---- other hook paths ----

test("SessionStart clear/startup never touch the compaction counter, even at threshold 1", () => {
  const dir = tempDir();
  for (const source of ["clear", "startup"]) {
    assert.strictEqual(
      runHook(dir, { source, cwd: "C:/p/uno", session_id: "s" }, { RELEVO_UMBRAL: "1" }),
      null,
      source,
    );
  }
  assert.ok(!fs.existsSync(path.join(dir, "contador")));
});

test("only ## Tarea is searched: a word that lives in another section does not match", () => {
  const dir = tempDir();
  const file = path.join(dir, "uno-20261027-1000.md");
  fs.writeFileSync(file, "# Relevo\n\n## Tarea\nCosa simple\n\n## Siguiente paso\nunicornio\n");

  const ctx = context(firstPrompt(dir, "sigue unicornio"));

  assert.match(ctx, /ninguno coincide con "unicornio"/);
  assert.ok(fs.existsSync(file));
});

test("the list output also names UserPromptSubmit as its hook event", () => {
  const dir = tempDir();
  writeRelevo(dir, "uno-20261027-1000.md", "Uno");
  const out = firstPrompt(dir, "sigue");
  assert.strictEqual(out.hookSpecificOutput.hookEventName, "UserPromptSubmit");
});

test("if another session claims the matched file mid-way, it falls back to 'ninguno coincide' + list", () => {
  const dir = tempDir();
  const gone = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");
  const kept = writeRelevo(dir, "otro-20261027-0900.md", "Otra cosa");
  // The preload deletes the source right before the real rename, as a competing session would.
  const preload = path.join(tempDir(), "steal.js");
  fs.writeFileSync(preload, [
    'const fs = require("node:fs");',
    "const real = fs.renameSync;",
    "fs.renameSync = function (from, to) {",
    "  try { fs.unlinkSync(from); } catch {}",
    "  return real.call(this, from, to);",
    "};",
  ].join("\n"));

  const res = spawnSync(process.execPath, ["--require", preload, HOOK], {
    input: JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "r", prompt: "sigue sell brain", cwd: "C:/p" }),
    env: { ...process.env, RELEVO_DIR: dir },
    encoding: "utf8",
  });

  assert.strictEqual(res.status, 0, res.stderr);
  const ctx = context(JSON.parse(res.stdout));
  assert.match(ctx, /ninguno coincide con "sell brain"/);
  assert.ok(ctx.includes("- otro-20261027-0900.md"), ctx);
  assert.ok(!ctx.includes("sell-brain-pagos-20261027-1000.md"), ctx);
  assert.ok(!fs.existsSync(gone) && fs.existsSync(kept));
});

// ---- reclamar ----

test("reclamar renames a pending handoff and prints the new path", () => {
  const dir = tempDir();
  const file = writeRelevo(dir, "atenea-2c191b6d.md", "App");

  const res = runCli(dir, ["reclamar", file]);

  assert.strictEqual(res.status, 0, res.stderr);
  assert.strictEqual(res.stdout.trim(), consumedOf(file));
  assert.ok(fs.existsSync(consumedOf(file)));
  assert.ok(!fs.existsSync(file));
});

test("reclamar on an already-claimed handoff exits 1", () => {
  const dir = tempDir();
  const file = writeRelevo(dir, "atenea-2c191b6d.md", "App");
  assert.strictEqual(runCli(dir, ["reclamar", file]).status, 0);

  const again = runCli(dir, ["reclamar", file]);
  assert.strictEqual(again.status, 1);
  assert.match(again.stderr, /ese relevo ya lo tomó otra sesión o no existe/);
  assert.strictEqual(again.stdout.trim(), "");
});

test("reclamar refuses files outside DIR and leaves them untouched", () => {
  const dir = tempDir();
  const outsideDir = tempDir();
  const outside = path.join(outsideDir, "otro.md");
  fs.writeFileSync(outside, "# fuera");

  const absolute = runCli(dir, ["reclamar", outside]);
  assert.strictEqual(absolute.status, 1);
  assert.ok(fs.existsSync(outside));
  assert.ok(!fs.existsSync(consumedOf(outside)));

  // Relative escape: ../<name> resolved against DIR lands in the parent folder, where the sibling
  // really exists, so the refusal must come from the folder check and not from a missing file.
  const parent = path.dirname(dir);
  const sibling = path.join(parent, `escape-${path.basename(dir)}.md`);
  fs.writeFileSync(sibling, "# fuera");
  try {
    const rel = runCli(dir, ["reclamar", `../${path.basename(sibling)}`], dir);
    assert.strictEqual(rel.status, 1);
    assert.ok(fs.existsSync(sibling));
    assert.ok(!fs.existsSync(consumedOf(sibling)));
  } finally {
    fs.rmSync(sibling, { force: true });
    fs.rmSync(consumedOf(sibling), { force: true });
  }
});

test("reclamar accepts the bare file name printed in the list, from any cwd", () => {
  const dir = tempDir();
  const file = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");

  const res = runCli(dir, ["reclamar", "sell-brain-pagos-20261027-1000.md"], os.tmpdir());

  assert.strictEqual(res.status, 0, res.stderr);
  assert.strictEqual(res.stdout.trim(), consumedOf(file));
  assert.ok(fs.existsSync(consumedOf(file)));
  assert.ok(!fs.existsSync(file));
});

test("reclamar refuses .consumido files, non-.md files and nested paths", () => {
  const dir = tempDir();
  const consumed = writeRelevo(dir, "x.consumido.md", "Ya usado");
  const suffixed = writeRelevo(dir, "x.consumido-0901.md", "Ya usado");
  const txt = writeRelevo(dir, "nota.txt", "No es md");
  fs.mkdirSync(path.join(dir, "contador"));
  const nested = path.join(dir, "contador", "s1.md");
  fs.writeFileSync(nested, "# anidado");

  for (const f of [consumed, suffixed, txt, nested]) {
    assert.strictEqual(runCli(dir, ["reclamar", f]).status, 1, f);
    assert.ok(fs.existsSync(f), f);
  }
  assert.strictEqual(runCli(dir, ["reclamar"]).status, 1);
});

// ---- compaction counter (unchanged behavior) ----

test("compaction 1 stays silent, the 2nd asks for /relevo", () => {
  const dir = tempDir();
  const input = { source: "compact", cwd: "C:/p/uno", session_id: "s1" };

  assert.strictEqual(runHook(dir, input), null);
  const second = context(runHook(dir, input));
  assert.match(second, /compactación 2/);
  assert.match(second, /\/relevo/);
});

test("the compaction count is per session", () => {
  const dir = tempDir();
  runHook(dir, { source: "compact", cwd: "C:/p", session_id: "a" });

  assert.strictEqual(runHook(dir, { source: "compact", cwd: "C:/p", session_id: "b" }), null);
  assert.match(context(runHook(dir, { source: "compact", cwd: "C:/p", session_id: "a" })), /compactación 2/);
});

test("RELEVO_UMBRAL overrides the threshold", () => {
  const dir = tempDir();
  const out = runHook(dir, { source: "compact", cwd: "C:/p", session_id: "s" }, { RELEVO_UMBRAL: "1" });
  assert.match(context(out), /compactación 1/);
});

test("garbage on stdin never breaks the session", () => {
  const dir = tempDir();
  const res = spawnSync(process.execPath, [HOOK], {
    input: "not json",
    env: { ...process.env, RELEVO_DIR: dir },
    encoding: "utf8",
  });
  assert.strictEqual(res.status, 0);
  assert.strictEqual(res.stdout.trim(), "");
});

// ---- prefixed prompts still claim ----

test("a first message with the real <browser_instruction> prefix claims the matching handoff", () => {
  const dir = tempDir();
  const sell = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");
  const prompt =
    "<browser_instruction>[Browser disconnected: The browser connection has been closed. " +
    "Browser tools are no longer available.]</browser_instruction>\nsigue sell brain";

  const out = firstPrompt(dir, prompt);

  assert.strictEqual(out.hookSpecificOutput.hookEventName, "UserPromptSubmit");
  assert.match(context(out), /RELEVO: el usuario pidió retomar "sell brain"/);
  assert.ok(fs.existsSync(consumedOf(sell)));
  assert.ok(!fs.existsSync(sell));
});

test("two tag blocks in a row, without a newline between them, still let the claim through", () => {
  const dir = tempDir();
  const sell = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");

  const ctx = context(firstPrompt(dir, "<a>x</a><b>y</b>sigue sell brain"));

  assert.match(ctx, /RELEVO: el usuario pidió retomar "sell brain"/);
  assert.ok(fs.existsSync(consumedOf(sell)));
  assert.ok(!fs.existsSync(sell));
});

test("an unclosed tag at the start is not stripped: nothing is claimed", () => {
  const dir = tempDir();
  const sell = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");

  assert.strictEqual(firstPrompt(dir, "<browser_instruction>sigue sell brain"), null);
  assert.ok(fs.existsSync(sell));
  assert.ok(!fs.existsSync(consumedOf(sell)));
});

test("text between the tag block and 'sigue' keeps it from being the start of the message", () => {
  const dir = tempDir();
  const sell = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");

  assert.strictEqual(firstPrompt(dir, "<b>x</b>\nhola\nsigue sell brain"), null);
  assert.ok(fs.existsSync(sell));
  assert.ok(!fs.existsSync(consumedOf(sell)));
});

// ---- only the first line carries the hint ----

test("a second line of instructions does not break the claim", () => {
  const dir = tempDir();
  const sell = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");

  const ctx = context(firstPrompt(dir, "sigue sell brain\nSi puedes leer prod sin problemas"));

  assert.match(ctx, /RELEVO: el usuario pidió retomar "sell brain"/);
  assert.ok(fs.existsSync(consumedOf(sell)));
  assert.ok(!fs.existsSync(sell));
});

test("a hint that is the file name, with its .md, claims that handoff", () => {
  const dir = tempDir();
  const sell = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");

  const ctx = context(firstPrompt(dir, "sigue sell-brain-pagos-20261027-1000.md"));

  assert.match(ctx, /RELEVO: el usuario pidió retomar/);
  assert.ok(fs.existsSync(consumedOf(sell)));
  assert.ok(!fs.existsSync(sell));
});

// ---- sealing on read (PostToolUse) ----

test("a Read of a pending handoff by another session seals it and names the new path", () => {
  const dir = tempDir();
  const file = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");

  const out = toolUse(dir, "Read", { file_path: file }, "otra");

  assert.strictEqual(out.hookSpecificOutput.hookEventName, "PostToolUse");
  const ctx = context(out);
  assert.ok(ctx.includes("esta sesión leyó sell-brain-pagos-20261027-1000.md"), ctx);
  assert.ok(ctx.includes(consumedOf(file)), ctx);
  assert.ok(fs.existsSync(consumedOf(file)));
  assert.ok(!fs.existsSync(file));
});

test("the session that wrote a handoff rereads it with Read and Bash without sealing it; another session seals it", () => {
  const dir = tempDir();
  const file = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");
  const mark = path.join(dir, "autor", "sell-brain-pagos-20261027-1000.md.json");

  assert.strictEqual(toolUse(dir, "Write", { file_path: file }, "autora"), null);
  assert.strictEqual(fs.readFileSync(mark, "utf8").includes("autora"), true, "the write records who wrote it");

  assert.strictEqual(toolUse(dir, "Read", { file_path: file }, "autora"), null);
  assert.strictEqual(toolUse(dir, "Bash", { command: `cat "${file}"` }, "autora"), null);
  assert.ok(fs.existsSync(file));
  assert.ok(!fs.existsSync(consumedOf(file)));

  const ctx = context(toolUse(dir, "Read", { file_path: file }, "otra"));
  assert.ok(ctx.includes(consumedOf(file)), ctx);
  assert.ok(fs.existsSync(consumedOf(file)));
  assert.ok(!fs.existsSync(file));
});

test("Bash cat, sed and head each seal their own pending handoff", () => {
  const dir = tempDir();
  const one = writeRelevo(dir, "uno-20261027-1000.md", "Uno");
  const two = writeRelevo(dir, "dos-20261027-1000.md", "Dos");
  const three = writeRelevo(dir, "tres-20261027-1000.md", "Tres");

  const commands = [
    [one, `cat "${one}"`],
    [two, `sed -n 1,5p "${two}"`],
    [three, `head "${three}"`],
  ];
  for (const [file, command] of commands) {
    const ctx = context(toolUse(dir, "Bash", { command }, "otra"));
    assert.ok(ctx.includes(consumedOf(file)), command);
    assert.ok(fs.existsSync(consumedOf(file)), command);
    assert.ok(!fs.existsSync(file), command);
  }
});

test("one Bash command reading two handoffs seals both and names both", () => {
  const dir = tempDir();
  const one = writeRelevo(dir, "uno-20261027-1000.md", "Uno");
  const two = writeRelevo(dir, "dos-20261027-1000.md", "Dos");

  const ctx = context(toolUse(dir, "Bash", { command: `cat "${one}" "${two}"` }, "otra"));

  const lines = ctx.split("\n");
  assert.strictEqual(lines.length, 2, ctx);
  assert.ok(lines.every((l) => l.startsWith("RELEVO: esta sesión leyó")), ctx);
  assert.ok(ctx.includes(consumedOf(one)), ctx);
  assert.ok(ctx.includes(consumedOf(two)), ctx);
  assert.ok(fs.existsSync(consumedOf(one)));
  assert.ok(fs.existsSync(consumedOf(two)));
  assert.ok(!fs.existsSync(one));
  assert.ok(!fs.existsSync(two));
});

test("Bash ls, rg, echo and 'cat >>' do not count as reading a handoff", () => {
  const dir = tempDir();
  const file = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");

  for (const command of [`ls "${file}"`, `rg x "${file}"`, `echo "${file}"`, `cat >> "${file}"`]) {
    assert.strictEqual(toolUse(dir, "Bash", { command }, "otra"), null, command);
    assert.ok(fs.existsSync(file), command);
    assert.ok(!fs.existsSync(consumedOf(file)), command);
  }
});

test("a Read of a .consumido.md renames nothing and emits nothing", () => {
  const dir = tempDir();
  const consumed = writeRelevo(dir, "sell-brain-pagos-20261027-1000.consumido.md", "Pagos");

  assert.strictEqual(toolUse(dir, "Read", { file_path: consumed }, "otra"), null);
  assert.strictEqual(fs.readFileSync(consumed, "utf8").includes("Pagos"), true);
  assert.ok(!fs.existsSync(consumed.replace(/\.consumido\.md$/, ".consumido.consumido.md")));
});

test("a Read of the same name in another folder seals nothing", () => {
  const dir = tempDir();
  const elsewhere = tempDir();
  const outside = writeRelevo(elsewhere, "sell-brain-pagos-20261027-1000.md", "Pagos");

  assert.strictEqual(toolUse(dir, "Read", { file_path: outside }, "otra"), null);
  assert.ok(fs.existsSync(outside));
  assert.ok(!fs.existsSync(consumedOf(outside)));
});

test("a Read of a handoff another session already sealed does not fail and emits nothing", () => {
  const dir = tempDir();
  const file = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");
  fs.renameSync(file, consumedOf(file));

  assert.strictEqual(toolUse(dir, "Read", { file_path: file }, "otra"), null);
  assert.ok(fs.existsSync(consumedOf(file)));
  assert.ok(!fs.existsSync(file));
});

test("a PostToolUse without session_id seals nothing and does not fail", () => {
  const dir = tempDir();
  const file = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");

  const out = runHook(dir, { hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: file } });

  assert.strictEqual(out, null);
  assert.ok(fs.existsSync(file));
  assert.ok(!fs.existsSync(consumedOf(file)));
});

test("a Write outside RELEVO_DIR does not create the autor folder", () => {
  const dir = tempDir();
  const elsewhere = tempDir();
  const outside = writeRelevo(elsewhere, "sell-brain-pagos-20261027-1000.md", "Pagos");

  assert.strictEqual(toolUse(dir, "Write", { file_path: outside }, "autora"), null);
  assert.ok(!fs.existsSync(path.join(dir, "autor")));
});

test("an author mark older than 7 days is pruned when another one is registered, a recent one is kept", () => {
  const dir = tempDir();
  const markDir = path.join(dir, "autor");
  fs.mkdirSync(markDir, { recursive: true });
  const stale = path.join(markDir, "vieja-20261001-1000.md.json");
  const recent = path.join(markDir, "reciente-20261027-0900.md.json");
  fs.writeFileSync(stale, "{}");
  fs.writeFileSync(recent, "{}");
  const old = new Date(Date.now() - 8 * 24 * 3600 * 1000);
  fs.utimesSync(stale, old, old);
  const file = writeRelevo(dir, "nueva-20261027-1000.md", "Nueva");

  toolUse(dir, "Write", { file_path: file }, "autora");

  assert.ok(!fs.existsSync(stale));
  assert.ok(fs.existsSync(recent));
  assert.ok(fs.existsSync(path.join(markDir, "nueva-20261027-1000.md.json")));
});

test("after a Write of a handoff, a bare 'sigue' lists neither the autor folder nor its files", () => {
  const dir = tempDir();
  const file = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");
  toolUse(dir, "Write", { file_path: file }, "autora");
  const mark = path.join(dir, "autor", "sell-brain-pagos-20261027-1000.md.json");
  assert.ok(fs.existsSync(mark), "the author mark is on disk");

  const ctx = context(firstPrompt(dir, "sigue", "lectora"));

  assert.match(ctx, /sin pista/);
  assert.ok(ctx.includes("- sell-brain-pagos-20261027-1000.md"), ctx);
  assert.doesNotMatch(ctx, /autor/);
  const items = ctx.split("\n").filter((l) => l.startsWith("- "));
  assert.strictEqual(items.length, 1, items.join("\n"));
});

test("a Read before the first message does not spend it: the later 'sigue' of that session still claims", () => {
  const dir = tempDir();
  const nota = path.join(dir, "nota.txt");
  fs.writeFileSync(nota, "no es un relevo");
  const sell = writeRelevo(dir, "sell-brain-pagos-20261027-1000.md", "Pagos");

  assert.strictEqual(toolUse(dir, "Read", { file_path: nota }, "lectora"), null);
  assert.ok(!fs.existsSync(path.join(dir, "primer-prompt")), "a tool use must not count as the first prompt");

  const ctx = context(firstPrompt(dir, "sigue sell brain", "lectora"));
  assert.match(ctx, /RELEVO: el usuario pidió retomar "sell brain"/);
  assert.ok(fs.existsSync(consumedOf(sell)));
  assert.ok(!fs.existsSync(sell));
});

// ---- behavior that must stay the same while commandReads changes ----

const PENDIENTE = "sell-brain-pagos-20261027-1000.md";

function sealWithBash(buildCommand) {
  const dir = tempDir();
  const file = writeRelevo(dir, PENDIENTE, "Pagos");
  const command = buildCommand(file);
  return { dir, file, command, out: toolUse(dir, "Bash", { command }, "otra") };
}

test("each file reader seals the handoff it reads", () => {
  for (const reader of ["cat", "bat", "head", "tail", "sed", "less", "more", "type"]) {
    const { file, command, out } = sealWithBash((f) => `${reader} "${f}"`);

    assert.ok(out, `${command} must seal`);
    assert.ok(context(out).includes(consumedOf(file)), command);
    assert.ok(fs.existsSync(consumedOf(file)), command);
    assert.ok(!fs.existsSync(file), command);
  }
});

test("a read inside cd, parentheses, a pipe, a substitution, ||, a redirect or after a newline still seals", () => {
  const builds = [
    (f) => `cd d && cat "${f}"`,
    (f) => `(cat "${f}")`,
    (f) => `cat "${f}" | wc -l`,
    (f) => `head -5 "${f}"`,
    (f) => `ls\ncat "${f}"`,
    (f) => `x=$(cat "${f}")`,
    (f) => `cat a || cat "${f}"`,
    (f) => `cat "${f}" 2>/dev/null`,
    (f) => `cat "${f}" > /tmp/copia`,
  ];
  for (const build of builds) {
    const { file, command, out } = sealWithBash(build);

    assert.ok(out, JSON.stringify(command));
    assert.ok(fs.existsSync(consumedOf(file)), JSON.stringify(command));
    assert.ok(!fs.existsSync(file), JSON.stringify(command));
  }
});

test("a command that mentions the handoff without reading it seals nothing", () => {
  const builds = [
    (f) => `cat a; ls "${f}"`,
    (f) => `cat a > "${f}"`,
    (f) => `ls "${f}"`,
    (f) => `cat >> "${f}"`,
    (f) => `cat <<'E' > "${f}"`,
  ];
  for (const build of builds) {
    const { file, command, out } = sealWithBash(build);

    assert.strictEqual(out, null, JSON.stringify(command));
    assert.ok(fs.existsSync(file), JSON.stringify(command));
    assert.ok(!fs.existsSync(consumedOf(file)), JSON.stringify(command));
  }
});

// ---- I1: a reader word or a name glued to another word must not seal ----

test("a command where the reader is not the command, or the name is glued to another word, seals nothing", () => {
  const builds = [
    (f) => `rg --type md foo "${f}"`,
    (f) => `rg -n "head" "${f}"`,
    (f) => `echo "cat ${f}"`,
    (f) => `cat "${f}.bak"`,
    () => `cat "sell-${PENDIENTE}"`,
  ];
  for (const build of builds) {
    const { file, command, out } = sealWithBash(build);

    assert.strictEqual(out, null, JSON.stringify(command));
    assert.ok(fs.existsSync(file), JSON.stringify(command));
    assert.ok(!fs.existsSync(consumedOf(file)), JSON.stringify(command));
  }
});

test("a 1 MB command repeating a reader word without naming the handoff does not hang the hook", () => {
  const dir = tempDir();
  writeRelevo(dir, PENDIENTE, "Pagos");
  const command = `echo x.md ${"type ".repeat(Math.ceil((1024 * 1024) / 5))}`;

  const res = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: "s-lectora",
      tool_name: "Bash",
      tool_input: { command },
    }),
    env: { ...process.env, RELEVO_DIR: dir },
    encoding: "utf8",
    timeout: 10000,
  });

  assert.strictEqual(res.signal, null, "the hook was killed by the timeout");
  assert.strictEqual(res.status, 0, res.stderr);
});

// ---- I2: a partial read can be completed at the new path ----

test("after a partial read the notice points at the new path without saying it must not be reread", () => {
  const dir = tempDir();
  const file = writeRelevo(dir, PENDIENTE, "Pagos");

  const ctx = context(toolUse(dir, "Bash", { command: `head -5 "${file}"` }, "otra"));

  assert.ok(ctx.includes(consumedOf(file)), ctx);
  assert.ok(ctx.includes("Si no lo leíste completo, sigue en esa ruta."), ctx);
  assert.ok(!ctx.includes("No necesitas volver a leerlo"), ctx);
});

// ---- modo-sueno: a flagged session keeps counting but never gets the RELEVO notice ----

test("a session with a modo-sueno flag stays silent through 4 compactions and the counter reaches 4", () => {
  const dir = tempDir();
  const dream = path.join(dir, "sueno");
  fs.mkdirSync(path.join(dream, "sesiones"), { recursive: true });
  fs.writeFileSync(path.join(dream, "sesiones", "s-sueno.json"), "{}");
  const env = { MODO_SUENO_DIR: dream };
  const compact = { source: "compact", cwd: "C:/p", session_id: "s-sueno" };

  for (let i = 1; i <= 4; i++) {
    assert.strictEqual(runHook(dir, compact, env), null, `compaction ${i} must not emit`);
  }
  const counter = JSON.parse(fs.readFileSync(path.join(dir, "contador", "s-sueno.json"), "utf8"));
  assert.strictEqual(counter.count, 4, "dream mode must not stop the counter");
});

test("the flag silences only its own session: s-otra still gets RELEVO on its 2nd compaction", () => {
  const dir = tempDir();
  const dream = path.join(dir, "sueno");
  fs.mkdirSync(path.join(dream, "sesiones"), { recursive: true });
  fs.writeFileSync(path.join(dream, "sesiones", "s-sueno.json"), "{}");
  const env = { MODO_SUENO_DIR: dream };

  assert.strictEqual(runHook(dir, { source: "compact", cwd: "C:/p", session_id: "s-sueno" }, env), null);
  assert.strictEqual(runHook(dir, { source: "compact", cwd: "C:/p", session_id: "s-otra" }, env), null);
  assert.strictEqual(
    runHook(dir, { source: "compact", cwd: "C:/p", session_id: "s-sueno" }, env),
    null,
    "the flagged session must stay silent at the threshold",
  );
  const other = context(runHook(dir, { source: "compact", cwd: "C:/p", session_id: "s-otra" }, env));
  assert.match(other, /RELEVO: esta es la compactación 2/);
});

test("after deleting the flag, the next compaction of that session emits the notice again", () => {
  const dir = tempDir();
  const dream = path.join(dir, "sueno");
  fs.mkdirSync(path.join(dream, "sesiones"), { recursive: true });
  fs.writeFileSync(path.join(dream, "sesiones", "s-sueno.json"), "{}");
  const env = { MODO_SUENO_DIR: dream };
  const compact = { source: "compact", cwd: "C:/p", session_id: "s-sueno" };

  for (let i = 1; i <= 4; i++) assert.strictEqual(runHook(dir, compact, env), null);
  fs.unlinkSync(path.join(dream, "sesiones", "s-sueno.json"));

  const out = context(runHook(dir, compact, env));
  assert.match(out, /RELEVO: esta es la compactación 5/);
});

test("an id with odd characters looks the flag up as sesiones/a_b_c.json", () => {
  const dir = tempDir();
  const dream = path.join(dir, "sueno");
  const env = { MODO_SUENO_DIR: dream };
  const compact = { source: "compact", cwd: "C:/p", session_id: "a/b:c" };

  // Without a flag the notice arrives at the 2nd compaction.
  assert.strictEqual(runHook(dir, compact, env), null);
  assert.match(context(runHook(dir, compact, env)), /compactación 2/);

  // A flag saved under the safeId name is what silences the session.
  fs.mkdirSync(path.join(dream, "sesiones"), { recursive: true });
  fs.writeFileSync(path.join(dream, "sesiones", "a_b_c.json"), "{}");
  assert.strictEqual(runHook(dir, compact, env), null, "sesiones/a_b_c.json must silence a/b:c");
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, "contador", "a_b_c.json"), "utf8")).count, 3);
});
