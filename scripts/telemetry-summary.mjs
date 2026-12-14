import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Resumen de la telemetría que escribe el plugin del harness (`state/telemetry.jsonl`).
 *
 * Lee el archivo, filtra las últimas N fechas (por defecto 1) y devuelve, en texto o JSON:
 * llamadas por herramienta, errores por herramienta, sesiones distintas y las herramientas más usadas.
 * No falla si el archivo no existe: devuelve un reporte vacío con una línea explicando por qué.
 *
 * Uso: node telemetry-summary.mjs [--days N] [--json] [--file ruta]
 */
const args = process.argv.slice(2);

function argValue(name, fallback) {
  const index = args.indexOf(name);
  if (index === -1) return fallback;
  const value = args[index + 1];
  return value === undefined ? fallback : value;
}

const days = Number(argValue("--days", "1")) || 1;
const asJson = args.includes("--json");
const file = argValue("--file", path.join(os.homedir(), ".config", "opencode", "state", "telemetry.jsonl"));

function emptyReport(reason) {
  return { days, totalCalls: 0, sessions: 0, tools: {}, errors: {}, note: reason };
}

function buildReport() {
  if (!fs.existsSync(file)) return emptyReport(`sin archivo de telemetría en ${file}`);

  const cutoff = Date.now() - days * 86400000;
  const tools = {};
  const errors = {};
  const sessions = new Set();
  let totalCalls = 0;

  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const when = Date.parse(entry.ts);
    if (Number.isNaN(when) || when < cutoff) continue;
    totalCalls += 1;
    if (entry.sessionID) sessions.add(entry.sessionID);
    const tool = entry.tool || "desconocida";
    tools[tool] = (tools[tool] || 0) + 1;
    if (entry.status === "error") errors[tool] = (errors[tool] || 0) + 1;
  }

  return { days, totalCalls, sessions: sessions.size, tools, errors };
}

function render(report) {
  const lines = [`Telemetría de los últimos ${report.days} día(s)`];
  if (report.note) {
    lines.push(`- ${report.note}`);
    return lines.join("\n");
  }
  lines.push(`- llamadas: ${report.totalCalls}`, `- sesiones: ${report.sessions}`);
  const ranked = Object.entries(report.tools).sort((a, b) => b[1] - a[1]);
  if (ranked.length) {
    lines.push("- herramientas:");
    for (const [tool, count] of ranked) {
      const failures = report.errors[tool] || 0;
      lines.push(`  - ${tool}: ${count}${failures ? ` (${failures} error/es)` : ""}`);
    }
  }
  const failures = Object.entries(report.errors).sort((a, b) => b[1] - a[1]);
  if (failures.length) {
    lines.push("- errores por herramienta:");
    for (const [tool, count] of failures) lines.push(`  - ${tool}: ${count}`);
  }
  return lines.join("\n");
}

const report = buildReport();
process.stdout.write(asJson ? JSON.stringify(report, null, 2) + "\n" : render(report) + "\n");
