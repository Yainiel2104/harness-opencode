"use strict";

const { test } = require("node:test");
const assert = require("node:assert");
const fases = require("./fases");

const PLAN4 = [
  "# Plan",
  "",
  "### Fase 1 — uno",
  "texto",
  "### Fase 2 — dos",
  "### Fase 3 — tres",
  "### Fase 4 — cuatro",
  "",
].join("\n");

const LEDGER_1 = "- Fase 1: pasó — a\n";
const LEDGER_ALL = [
  "- Fase 1: pasó — a",
  "- Fase 2: pasó — b",
  "- Fase 3: pasó — c",
  "- Fase 4: pasó — d",
  "- Cierre: hecho",
  "",
].join("\n");

function flagBase(extra = {}) {
  return {
    version: 1,
    sessionId: "S1",
    plan: "C:/p/plan.md",
    ledger: "C:/p/progress.md",
    bitacora: "C:/p/bitacora-sueno.md",
    cola: "C:/p/cola-manana.md",
    encendido: "2026-01-05 03:07",
    actualizado: "2026-01-05 03:07",
    actividad: 3,
    stop: { bloqueos: 0, huella: null, ledger: null },
    ...extra,
  };
}

function pend(ledgerText) {
  return fases.pending({ planText: PLAN4, ledgerText });
}

test("1. planPhases lee solo los encabezados ### Fase N, únicos y ascendentes", () => {
  const text = [
    "### Fase 1 — a",
    "### Fase 2 — b",
    "### Fase 10 — c",
    "### Fase 2 — b",
    "#### Fase 3",
    "## Fase 4",
    "",
  ].join("\n");
  assert.deepStrictEqual(fases.planPhases(text), [1, 2, 10]);
  assert.deepStrictEqual(fases.planPhases(""), []);
});

test("2. ledgerClosures lee las tres salidas, acepta paso y la ó descompuesta", () => {
  const ledger = [
    "- Fase 1: pasó — abc",
    "* Fase 2: cola — x",
    "- Fase 3: descartada",
    "- Fase 4: paso — d",
    "- Fase 5: paso\u0301",
    "",
  ].join("\n");
  const map = fases.ledgerClosures(ledger);
  assert.strictEqual(map.get(1), "pasó");
  assert.strictEqual(map.get(2), "cola");
  assert.strictEqual(map.get(3), "descartada");
  assert.strictEqual(map.get(4), "pasó");
  assert.strictEqual(map.get(5), "pasó");
});

test("3. ledgerClosures ignora lo que no es una línea de cierre", () => {
  const ledger = [
    "- Fase 6: pasóxx",
    "- Fase 7: falló",
    "| 8 | 1 | x | pasó: ok |",
    "Fase 9: pasó",
    "",
  ].join("\n");
  assert.strictEqual(fases.ledgerClosures(ledger).size, 0);
});

test("4. Con varias líneas de la misma fase gana la última", () => {
  const ledger = "- Fase 1: cola\n- Fase 1: pasó\n";
  assert.strictEqual(fases.ledgerClosures(ledger).get(1), "pasó");
});

test("5. closeState lee el cierre del plan", () => {
  assert.strictEqual(fases.closeState("- Cierre: hecho\n"), "hecho");
  assert.strictEqual(fases.closeState("- Cierre: cola — falta OK\n"), "cola");
  assert.strictEqual(fases.closeState("- Fase 1: pasó — a\n"), null);
});

test("6. pending separa pendientes, cola y descartadas; ignora fases que no están en el plan", () => {
  const ledger = [
    "- Fase 1: pasó — a",
    "- Fase 2: cola — x",
    "- Fase 3: descartada",
    "- Fase 9: pasó — z",
    "",
  ].join("\n");
  const p = fases.pending({ planText: PLAN4, ledgerText: ledger });
  assert.deepStrictEqual(p, {
    fases: [4],
    cola: [2],
    descartadas: [3],
    cierrePendiente: true,
  });
});

test("7. fingerprint depende del ledger, de la actividad y de las fases pendientes", () => {
  const p = pend(LEDGER_1);
  const base = fases.fingerprint(p, LEDGER_1, 3);
  assert.strictEqual(base, fases.fingerprint(p, LEDGER_1, 3));
  assert.notStrictEqual(base, fases.fingerprint(p, LEDGER_1, 4));
  assert.notStrictEqual(base, fases.fingerprint(p, "- Fase 1: pasó — b\n", 3));
  const p2 = pend("- Fase 1: pasó — a\n- Fase 2: pasó — b\n");
  assert.notStrictEqual(base, fases.fingerprint(p2, LEDGER_1, 3));
});

test("8. Sin pendientes el Stop no bloquea y el contador vuelve a cero", () => {
  const flag = flagBase({ stop: { bloqueos: 5, huella: "vieja", ledger: "viejo" } });
  const res = fases.decideStop({
    flag,
    planText: PLAN4,
    ledgerText: LEDGER_ALL,
    stopHookActive: false,
    waiting: false,
    tope: 40,
  });
  assert.strictEqual(res.block, false);
  assert.strictEqual(res.reason, null);
  assert.strictEqual(res.nota, null);
  assert.deepStrictEqual(res.stop, { bloqueos: 0, huella: null, ledger: null });
});

test("9. Con pendientes y stopHookActive false bloquea, suma 1 y explica cómo cerrar", () => {
  const flag = flagBase();
  const res = fases.decideStop({
    flag,
    planText: PLAN4,
    ledgerText: LEDGER_1,
    stopHookActive: false,
    waiting: false,
    tope: 40,
  });
  assert.strictEqual(res.block, true);
  assert.strictEqual(res.nota, null);
  assert.strictEqual(res.stop.bloqueos, 1);
  assert.strictEqual(res.stop.huella, fases.fingerprint(pend(LEDGER_1), LEDGER_1, flag.actividad));
  assert.strictEqual(res.stop.ledger, fases.ledgerHash(LEDGER_1));
  assert.ok(res.reason.includes("F2, F3, F4, cierre"), res.reason);
  for (const trozo of [
    "MODO SUEÑO",
    "F4",
    "cierre",
    "C:/p/plan.md",
    "C:/p/progress.md",
    "C:/p/cola-manana.md",
    "- Fase <N>: pasó",
    "- Cierre: hecho",
    "esperando",
  ]) {
    assert.ok(res.reason.includes(trozo), `falta en reason: ${trozo}`);
  }
});

test("10. stopHookActive true con la misma huella no bloquea y anota sin avance", () => {
  const huella = fases.fingerprint(pend(LEDGER_1), LEDGER_1, 3);
  const flag = flagBase({ stop: { bloqueos: 2, huella, ledger: fases.ledgerHash(LEDGER_1) } });
  const res = fases.decideStop({
    flag,
    planText: PLAN4,
    ledgerText: LEDGER_1,
    stopHookActive: true,
    waiting: false,
    tope: 40,
  });
  assert.strictEqual(res.block, false);
  assert.strictEqual(res.reason, null);
  assert.deepStrictEqual(res.stop, flag.stop);
  assert.ok(res.nota.includes("sin avance"), res.nota);
  assert.ok(res.nota.includes("F4"), res.nota);
});

test("11. stopHookActive true con otra huella sí bloquea", () => {
  const huellaOtra = fases.fingerprint(pend(LEDGER_1), LEDGER_1, 3);
  const flag = flagBase({ stop: { bloqueos: 2, huella: huellaOtra, ledger: fases.ledgerHash(LEDGER_1) } });
  const porActividad = fases.decideStop({
    flag: { ...flag, actividad: 4 },
    planText: PLAN4,
    ledgerText: LEDGER_1,
    stopHookActive: true,
    waiting: false,
    tope: 40,
  });
  assert.strictEqual(porActividad.block, true);

  const otroLedger = "- Fase 1: pasó — b\n- Fase 2: pasó — b\n";
  const flag2 = flagBase({
    stop: { bloqueos: 2, huella: "otra", ledger: fases.ledgerHash(LEDGER_1) },
  });
  const porLedger = fases.decideStop({
    flag: flag2,
    planText: PLAN4,
    ledgerText: otroLedger,
    stopHookActive: true,
    waiting: false,
    tope: 40,
  });
  assert.strictEqual(porLedger.block, true);
  assert.strictEqual(porLedger.stop.bloqueos, 1);
});

test("12. stopHookActive false con la misma huella bloquea (turno nuevo)", () => {
  const huella = fases.fingerprint(pend(LEDGER_1), LEDGER_1, 3);
  const flag = flagBase({ stop: { bloqueos: 2, huella, ledger: fases.ledgerHash(LEDGER_1) } });
  const res = fases.decideStop({
    flag,
    planText: PLAN4,
    ledgerText: LEDGER_1,
    stopHookActive: false,
    waiting: false,
    tope: 40,
  });
  assert.strictEqual(res.block, true);
  assert.strictEqual(res.stop.bloqueos, 3);
});

test("13. El tope frena el bucle, salvo que el ledger haya cambiado", () => {
  const hash = fases.ledgerHash(LEDGER_1);
  const flag = flagBase({ stop: { bloqueos: 40, huella: "h", ledger: hash } });
  const res = fases.decideStop({
    flag,
    planText: PLAN4,
    ledgerText: LEDGER_1,
    stopHookActive: false,
    waiting: false,
    tope: 40,
  });
  assert.strictEqual(res.block, false);
  assert.ok(res.nota.includes("tope"), res.nota);
  assert.ok(res.nota.includes("40"), res.nota);

  const flagLedgerViejo = flagBase({ stop: { bloqueos: 40, huella: "h", ledger: "otro" } });
  const res2 = fases.decideStop({
    flag: flagLedgerViejo,
    planText: PLAN4,
    ledgerText: LEDGER_1,
    stopHookActive: false,
    waiting: false,
    tope: 40,
  });
  assert.strictEqual(res2.block, true);
  assert.strictEqual(res2.stop.bloqueos, 1);
});

test("14. Plan ilegible no bloquea y lo dice en la nota", () => {
  const flag = flagBase();
  const res = fases.decideStop({
    flag,
    planText: null,
    ledgerText: LEDGER_1,
    stopHookActive: false,
    waiting: false,
    tope: 40,
  });
  assert.strictEqual(res.block, false);
  assert.strictEqual(res.reason, null);
  assert.ok(res.nota.includes("no pude leer el plan"), res.nota);
  assert.ok(res.nota.includes("C:/p/plan.md"), res.nota);
});

test("15. Una bandera vieja sin stop ni actividad se trata como cero", () => {
  const vieja = flagBase();
  delete vieja.stop;
  delete vieja.actividad;
  const res = fases.decideStop({
    flag: vieja,
    planText: PLAN4,
    ledgerText: LEDGER_1,
    stopHookActive: false,
    waiting: false,
    tope: 40,
  });
  assert.strictEqual(res.block, true);
  assert.strictEqual(res.stop.bloqueos, 1);
  assert.strictEqual(res.stop.huella, fases.fingerprint(pend(LEDGER_1), LEDGER_1, 0));
});

test("16. waiting no bloquea ni cuenta; el plan ilegible se nota igual", () => {
  const stop = { bloqueos: 3, huella: "h", ledger: "l" };
  const flag = flagBase({ stop });
  const res = fases.decideStop({
    flag,
    planText: PLAN4,
    ledgerText: LEDGER_1,
    stopHookActive: false,
    waiting: true,
    tope: 40,
  });
  assert.strictEqual(res.block, false);
  assert.strictEqual(res.nota, null);
  assert.deepStrictEqual(res.stop, stop);

  const sinPlan = fases.decideStop({
    flag,
    planText: null,
    ledgerText: LEDGER_1,
    stopHookActive: false,
    waiting: true,
    tope: 40,
  });
  assert.strictEqual(sinPlan.block, false);
  assert.ok(sinPlan.nota.includes("no pude leer el plan"), sinPlan.nota);
});
