import assert from "node:assert/strict";
import { test } from "node:test";

const { isFullSuite, guardSubagent, guardShell, lastUserText } = await import(
  "../plugins/harness/index.js"
);

test("detecta la suite completa y respeta los filtros", () => {
  assert.equal(isFullSuite("pnpm test"), true);
  assert.equal(isFullSuite("npm run test"), true);
  assert.equal(isFullSuite("npx vitest run"), true);
  assert.equal(isFullSuite("pytest"), true);
  assert.equal(isFullSuite("go test ./..."), true);
  assert.equal(isFullSuite("node --test"), true);

  assert.equal(isFullSuite("pnpm test src/foo.test.ts"), false);
  assert.equal(isFullSuite("npx vitest run tests/plugin.test.mjs"), false);
  assert.equal(isFullSuite("pnpm exec vitest run --changed"), false);
  assert.equal(isFullSuite("go test ./internal/x -run TestFoo"), false);
  assert.equal(isFullSuite("pytest -k recall"), false);
  assert.equal(isFullSuite("git status"), false);
  assert.equal(isFullSuite("rg 'pnpm test' docs"), false);
});

test("un despacho de arreglo exige el contrato completo", () => {
  const contract = "Contrato: si\n## Must keep working\n- algo\nPlan revisado: aprobado";

  assert.throws(
    () => guardSubagent({ description: "Fix round 1", prompt: "arregla esto" }),
    /contrato-arreglo/,
  );
  assert.throws(
    () =>
      guardSubagent({
        description: "Fix round 1",
        prompt: "Contrato: si\nPlan revisado: aprobado",
      }),
    /Must keep working/,
  );
  assert.doesNotThrow(() => guardSubagent({ description: "Fix round 1", prompt: contract }));
});

test("el implementador se despacha con modelo explícito y nunca el de planificación", () => {
  assert.throws(
    () => guardSubagent({ description: "Implementa fase 2: sync", prompt: "x" }),
    /model explícito/,
  );
  assert.throws(
    () =>
      guardSubagent({
        description: "Implementa fase 2: sync",
        prompt: "x",
        model: "opencode/big-pickle",
      }),
    /nunca corre en el modelo de planificación/,
  );
  assert.doesNotThrow(() =>
    guardSubagent({
      description: "Implementa fase 2: sync",
      prompt: "x",
      model: "opencode/deepseek-v4.1-flash-free",
    }),
  );
});

test("la revisión corre en el modelo de planificación", () => {
  assert.throws(
    () =>
      guardSubagent({
        description: "Review del cambio",
        prompt: "x",
        model: "opencode/deepseek-v4.1-flash-free",
      }),
    /modelo de planificación/,
  );
  assert.doesNotThrow(() =>
    guardSubagent({ description: "Review del cambio", prompt: "x", model: "opencode/big-pickle" }),
  );
});

test("los worktrees solo se tocan con las herramientas de OpenCode", () => {
  assert.throws(() => guardShell("git worktree add ../x"), /worktree_create/);
  assert.throws(() => guardShell("git worktree remove --force ../x"), /worktree_remove/);
  assert.throws(() => guardShell("git worktree prune"), /worktree_remove/);
  assert.doesNotThrow(() => guardShell("git worktree list"));
  assert.doesNotThrow(() => guardShell("git status"));
});

test("la última instrucción del usuario se lee de los mensajes", () => {
  const messages = [
    { role: "user", content: [{ type: "text", text: "primero" }] },
    { role: "assistant", content: [{ type: "text", text: "ok" }] },
    { role: "user", content: [{ type: "text", text: "segundo" }] },
  ];
  assert.equal(lastUserText(messages), "segundo");
  assert.equal(lastUserText([]), "");
  assert.equal(lastUserText(undefined), "");
});
