"use strict";

const crypto = require("node:crypto");

const DEFAULT_TOPE_STOP = 40;

// Numbers of the phases declared by a `/plan-fases` plan ("### Fase <N> — <title>").
function planPhases(planText) {
  const phases = new Set();
  if (!planText || typeof planText !== "string") return [];
  const text = planText.normalize("NFC");
  const re = /^###[ \t]+Fase[ \t]+(\d+)\b/gm;
  let m;
  while ((m = re.exec(text)) !== null) phases.add(Number(m[1]));
  return [...phases].sort((a, b) => a - b);
}

// Phase closures written in the ledger: "- Fase <N>: pasó|cola|descartada ...".
// The last line of a phase wins.
function ledgerClosures(ledgerText) {
  const closures = new Map();
  if (!ledgerText || typeof ledgerText !== "string") return closures;
  const text = ledgerText.normalize("NFC");
  const re =
    /^[ \t]*[-*][ \t]+Fase[ \t]+(\d+)[ \t]*:[ \t]*(pas[oó]|cola|descartada)(?![\p{L}\p{N}])/gimu;
  let m;
  while ((m = re.exec(text)) !== null) {
    const estado = m[2].toLowerCase();
    closures.set(Number(m[1]), estado === "paso" ? "pasó" : estado);
  }
  return closures;
}

// Closure of the whole plan: "- Cierre: hecho" or "- Cierre: cola — <reason>".
function closeState(ledgerText) {
  if (!ledgerText || typeof ledgerText !== "string") return null;
  const text = ledgerText.normalize("NFC");
  const re = /^[ \t]*[-*][ \t]+Cierre[ \t]*:[ \t]*(hecho|cola)(?![\p{L}\p{N}])/gimu;
  let state = null;
  let m;
  while ((m = re.exec(text)) !== null) state = m[1].toLowerCase();
  return state;
}

// What the plan still owes, per the ledger.
function pending({ planText, ledgerText } = {}) {
  const phases = planPhases(planText);
  const closures = ledgerClosures(ledgerText);
  const open = [];
  const cola = [];
  const descartadas = [];
  for (const n of phases) {
    const state = closures.get(n);
    if (state === "pasó") continue;
    if (state === "cola") cola.push(n);
    else if (state === "descartada") descartadas.push(n);
    else open.push(n);
  }
  return {
    fases: open,
    cola,
    descartadas,
    cierrePendiente: phases.length > 0 && closeState(ledgerText) === null,
  };
}

// Hash of what would make the Stop loop again: pending work, activity and ledger.
function fingerprint(p, ledgerText, actividad) {
  const text = ledgerText == null ? "" : String(ledgerText);
  const payload =
    JSON.stringify([p.fases, p.cola, p.cierrePendiente, actividad || 0]) + "\n" + text;
  return crypto.createHash("sha1").update(payload).digest("hex");
}

function ledgerHash(ledgerText) {
  return crypto.createHash("sha1").update(ledgerText == null ? "" : String(ledgerText)).digest("hex");
}

// "F4, F5, cierre" — what the plan still owes, for the hook messages.
function pendingList(p) {
  const parts = p.fases.map((n) => `F${n}`);
  if (p.cierrePendiente) parts.push("cierre");
  return parts.join(", ");
}

function stopReason(lista, flag) {
  return [
    `MODO SUEÑO: el plan todavía tiene trabajo sin cerrar: ${lista}.`,
    `Plan: ${flag.plan} · Ledger: ${flag.ledger} · Cola: ${flag.cola}`,
    "- Sigue con la siguiente fase ejecutable, sin preguntarle nada al usuario.",
    "- Al cerrar una fase escribe en el ledger `- Fase <N>: pasó — <commit>`. Si necesita al usuario, anótala en la cola y escribe `- Fase <N>: cola — <motivo>`; si la descartas, `- Fase <N>: descartada — <motivo>`.",
    "- Cuando no quede fase ejecutable, haz el cierre (revisión final, /security-review y los tests de los archivos cambiados) y escribe `- Cierre: hecho` o `- Cierre: cola — <motivo>`.",
    "- Si estás esperando un proceso en segundo plano que te va a avisar al terminar, termina el turno con una sola línea: `esperando <qué>` (el hook ve las tareas en segundo plano y no te bloquea).",
  ].join("\n");
}

function stopStateOf(flag) {
  const stop = flag && flag.stop && typeof flag.stop === "object" ? flag.stop : {};
  return {
    bloqueos: Number.isFinite(stop.bloqueos) ? stop.bloqueos : 0,
    huella: stop.huella == null ? null : stop.huella,
    ledger: stop.ledger == null ? null : stop.ledger,
  };
}

// Decision of the Stop hook. Never blocks twice in a row without progress.
function decideStop({ flag, planText, ledgerText, stopHookActive, waiting, tope } = {}) {
  const f = flag || {};
  const entrada = stopStateOf(f);
  const actividad = Number.isFinite(f.actividad) ? f.actividad : 0;
  const hash = ledgerHash(ledgerText);
  const limite = Number.isFinite(tope) ? tope : DEFAULT_TOPE_STOP;

  // An unreadable plan is not a reason to keep the session alive.
  if (planText == null) {
    return {
      block: false,
      reason: null,
      stop: entrada,
      nota: `no pude leer el plan ${f.plan}: el Stop no bloqueó`,
    };
  }

  const p = pending({ planText, ledgerText });
  const lista = pendingList(p);

  if (p.fases.length === 0 && !p.cierrePendiente) {
    return {
      block: false,
      reason: null,
      stop: { bloqueos: 0, huella: null, ledger: null },
      nota: null,
    };
  }

  // The session is waiting for background work: it did not finish.
  if (waiting) {
    return { block: false, reason: null, stop: entrada, nota: null };
  }

  let bloqueos = entrada.bloqueos;
  if (entrada.ledger !== null && entrada.ledger !== hash) bloqueos = 0;

  if (bloqueos >= limite) {
    return {
      block: false,
      reason: null,
      stop: { ...entrada, bloqueos },
      nota: `tope de ${limite} bloqueos del Stop alcanzado; quedaron sin cerrar: ${lista}`,
    };
  }

  const huella = fingerprint(p, ledgerText, actividad);

  if (stopHookActive && entrada.huella === huella) {
    return {
      block: false,
      reason: null,
      stop: entrada,
      nota: `la sesión se detuvo sin avance desde el último bloqueo; quedaron sin cerrar: ${lista}`,
    };
  }

  return {
    block: true,
    reason: stopReason(lista, f),
    stop: { bloqueos: bloqueos + 1, huella, ledger: hash },
    nota: null,
  };
}

module.exports = {
  planPhases,
  ledgerClosures,
  closeState,
  pending,
  fingerprint,
  ledgerHash,
  decideStop,
};
