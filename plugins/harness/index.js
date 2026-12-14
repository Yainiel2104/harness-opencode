/**
 * Harness plugin for OpenCode — ports the classic Claude Code harness hooks.
 * No dependencies: plain object export, works locally without @opencode/plugin.
 *
 * What it does, on every session:
 * 1. Injects the working pattern (hard gates + tool routing) into the system prompt
 *    (`context` and `compaction` hooks), so the rules are present even after a
 *    compaction. Equivalent of the old SessionStart `routing-map.js`.
 * 2. Auto-recalls relevant Engram memories for every user prompt by running the
 *    original `auto-recall.js` in a child process and injecting its text.
 * 3. Guards tool calls: an implementer subagent must be dispatched with an explicit
 *    model, a fix dispatch must carry the fix contract header, and shell commands
 *    cannot run the whole test suite or touch worktrees outside the OpenCode tools.
 * 4. Appends one JSON line per tool call to state/telemetry.jsonl (cost audit).
 *
 * Hooks of the old harness with no equivalent here are listed in
 * docs/migration-matrix.md. Originals live in ./legacy/hooks for parity.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const MARKER = "<!-- harness:working-pattern -->";
const STATE_DIR = path.join(os.homedir(), ".config", "opencode", "state");
const TELEMETRY_FILE = path.join(STATE_DIR, "telemetry.jsonl");
const RECALL_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "legacy", "hooks", "auto-recall.js");
// `process.execPath` is the OpenCode binary, not Node: the recall script needs a real Node.
const NODE_BIN = process.env.HARNESS_NODE || "node";

const PLAN_MODEL = "opencode/big-pickle";
const IMPL_MODEL = "opencode/deepseek-v4.1-flash-free";

const LANGUAGE_DIRECTIVE =
  "Idioma: todo lo que el usuario ve (respuestas, descripciones de shell, descripciones y prompts de " +
  "subagentes, mensajes entre agentes, reportes) va en español latino con tú; nunca inglés ni voseo. " +
  "Código, identificadores y commits siguen el idioma del proyecto.";

const WORKING_PATTERN = `${MARKER}
## Working pattern — harness clásico (inyectado en cada sesión)

Manual completo: ~/.config/opencode/instructions/planning-and-execution.md. Léelo antes de
cualquier trabajo de implementación de varios pasos. Sáltalo para preguntas sueltas.

HARD GATES — medidos contra la historia real de este usuario. Cada uno cierra una falla
que ya pasó. No se negocian.
1. Sin "listo" sin evidencia: salida de un comando pegada, un test que pasa o una captura.
   "Debería funcionar" no es evidencia (skill verification-before-completion).
2. La UI no está lista hasta VERSE: renderízala, captúrala, juzga los píxeles — nunca el
   JSX. Los dos temas, los breakpoints reales. Un test que pasa no la cierra.
3. Un test que no falla antes del arreglo no es un test. Nunca suavices un test que falla:
   arregla el código. (Strict TDD Mode activo.)
4. Librería, framework, SDK o CLI → context7 MCP, nunca la memoria.
5. Una sesión, una unidad de trabajo. El plan vive en un archivo, no en el chat. Más de
   dos compactaciones significan que la sesión debió terminar.
6. Tests: mientras se implementa un plan (fases, rondas de arreglo, compuertas de bloque)
   corren solo los tests de los archivos que cambiaron, más los de sus llamadores. La
   suite completa corre una vez, antes de un deploy, en main después del merge. El plugin
   bloquea la suite completa fuera de ese caso (HARNESS_FULL_SUITE_OK=1 la permite).
7. Panorama completo antes de una solución: antes de proponer un arreglo, un diseño o una
   fase, encuentra cada lector y escritor del estado que cambia (rg de los llamadores, los
   tests, las entradas que aceptaba la versión vieja), mira fuera del repo los otros
   proyectos, contratos y flujos externos, y pasa la solución por todos. Lo que no puede
   romperse se escribe como "Must keep working", una línea por escenario, cada una un test
   verde antes y después.

RUTEO — usa la herramienta, no improvises un sustituto:
- pedido ambiguo o creativo .............. brainstorming
- escribir un spec ....................... /revisor redactar, luego /revisor: una pasada
- plan escrito desde un spec revisado .... /revisor plan antes de que el usuario lo apruebe
- bug / test que falla / comportamiento raro ... systematic-debugging
- implementación de varios pasos ......... /plan-fases, luego /fase (un subagente por fase
  escribe sus tests, implementa y los corre una vez; nunca subagent-driven-development)
- ciclo de spec formal ................... sdd-* (instructions/sdd-orchestration.md)
- escribir una feature o un bugfix ....... test-driven-development
- 2+ tareas independientes ............... dispatching-parallel-agents
- cualquier cambio de UI ................. ui-ux-pro-max y un MCP de navegador para VERIFICAR
- gráficos / dashboards .................. ui-ux-pro-max (sección de datos)
- librería o framework ................... context7 MCP
- revisar trabajo terminado .............. judgment-day, /security-review
- recibir feedback de revisión ........... receiving-code-review
- partir un cambio grande ................ work-unit-commits, chained-pr
- empezar en un área conocida ............ mem_search PRIMERO, antes de leer código

MEMORIA — medido en este store (1.491 observaciones): mem_search hace AND de todos los
términos; usa 2-4 términos cortos y varias búsquedas chicas, con all_projects: true.
mem_save siempre con un título real: sin título la memoria se bloquea y no sincroniza.

${LANGUAGE_DIRECTIVE}
`;

const FULL_SUITE_REMINDER =
  "HARD GATE 6: ese comando corre la suite completa. La suite completa corre una vez, antes de un deploy, en main " +
  "después del merge. Si no es esa corrida, cancélala y corre solo los tests de los archivos que cambiaron (con " +
  "archivo o filtro de nombre). Para permitirla de verdad: HARNESS_FULL_SUITE_OK=1.";

const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const FILTER_FLAG =
  /^(-t|-k|-g|-run|--grep|--testNamePattern|--test-name-pattern|--testPathPattern|--test-path-pattern|--changed|--findRelatedTests|--find-related-tests)(=|$)/;
const REDIRECTION = /^\d*[<>]/;

function segmentsOf(command) {
  const segments = [];
  let current = "";
  let quote = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      current += c;
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      current += c;
      continue;
    }
    if (c === ";" || c === "|" || (c === "&" && command[i + 1] === "&")) {
      segments.push(current);
      current = "";
      if (command[i + 1] === c) i++;
      continue;
    }
    current += c;
  }
  segments.push(current);
  return segments;
}

function tokensOf(segment) {
  const tokens = (segment.match(/"[^"]*"|'[^']*'|\S+/g) || []).map((tok) => tok.replace(/^["']|["']$/g, ""));
  let start = 0;
  while (start < tokens.length && /^\w+=/.test(tokens[start])) start++;
  return tokens.slice(start).filter((tok) => !REDIRECTION.test(tok));
}

function runnerArgs(tokens) {
  const [first, second, third] = tokens;
  if (!first) return null;
  if (PACKAGE_MANAGERS.has(first)) {
    if (second === "test") return tokens.slice(2);
    if (second === "run" && third === "test") return tokens.slice(3);
    if (["exec", "x", "dlx"].includes(second)) return runnerArgs(tokens.slice(2));
    return null;
  }
  if (first === "npx") return runnerArgs(tokens.slice(1).filter((tok) => tok !== "--yes" && tok !== "-y"));
  if (first === "vitest") return tokens.slice(1).filter((tok) => tok !== "run");
  if (first === "jest" || first === "pytest") return tokens.slice(1);
  if (/^(python3?|py)$/.test(first) && second === "-m" && third === "pytest") return tokens.slice(3);
  if (first === "node" && tokens.includes("--test")) return tokens.slice(1).filter((tok) => tok !== "--test");
  if (first === "go" && second === "test") {
    const args = tokens.slice(2);
    return args.some((arg) => FILTER_FLAG.test(arg)) ? args : args.filter((arg) => arg !== "./...");
  }
  return null;
}

function isFullSuite(command) {
  if (typeof command !== "string") return false;
  return segmentsOf(command).some((segment) => {
    const args = runnerArgs(tokensOf(segment));
    if (!args) return false;
    const positional = args.filter((arg) => arg !== "--" && !arg.startsWith("-"));
    return !args.some((arg) => FILTER_FLAG.test(arg)) && positional.length === 0;
  });
}

const WORKTREE_BLOCKERS = [
  /(^|[;&|]\s*)git\s+worktree\s+add\b/,
  /(^|[;&|]\s*)git\s+worktree\s+remove\s+--force\b/,
  /(^|[;&|]\s*)git\s+worktree\s+prune\b/,
];

const FIX_DESCRIPTION = /^(fix round|minor wave|ronda \d+ de arreglos|fix:)/i;
const REVIEW_DESCRIPTION = /^(review|re-review|revisión|final .*review|revisión del plan)/i;
const IMPL_DESCRIPTION = /^(implementa|implement|fase \d+:)/i;

function requireCondition(ok, message) {
  if (!ok) throw new Error(message);
}

function guardSubagent(input) {
  const prompt = String(input.prompt ?? "");
  const description = String(input.description ?? "");
  const model = typeof input.model === "string" ? input.model : null;

  if (FIX_DESCRIPTION.test(description)) {
    requireCondition(
      prompt.includes("Contrato:") && prompt.includes("## Must keep working") && prompt.includes("Plan revisado: aprobado"),
      "Harness: un despacho de arreglo abre con el encabezado de " +
        "~/.config/opencode/instructions/contrato-arreglo.md (Contrato:, Severidades:, Plan revisado: aprobado) " +
        "y lleva la sección ## Must keep working. Falta una de las tres.",
    );
  }

  if (IMPL_DESCRIPTION.test(description)) {
    requireCondition(
      model !== null,
      "Harness: todo subagente implementador se despacha con model explícito igual al Modelo de la fase " +
        `(${IMPL_MODEL} o el rol barato).`,
    );
    requireCondition(
      model !== PLAN_MODEL,
      "Harness: el implementador nunca corre en el modelo de planificación. Usa el modelo de la fase.",
    );
  }

  if (REVIEW_DESCRIPTION.test(description) && model) {
    requireCondition(
      model === PLAN_MODEL,
      `Harness: las revisiones corren en el modelo de planificación (${PLAN_MODEL}). Indicaste ${model}.`,
    );
  }
}

function guardShell(command) {
  for (const pattern of WORKTREE_BLOCKERS) {
    requireCondition(
      !pattern.test(command),
      "Harness: los worktrees se crean con la herramienta worktree_create y se borran con worktree_remove o " +
        "/limpiar-worktrees. Nunca `git worktree add`, `remove --force` ni `prune`.",
    );
  }
  if (process.env.HARNESS_FULL_SUITE_OK === "1") return;
  requireCondition(!isFullSuite(command), FULL_SUITE_REMINDER);
}

function appendTelemetry(event) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      sessionID: event.sessionID ?? null,
      tool: event.tool ?? event.name ?? null,
      status: event.status ?? null,
    });
    fs.appendFileSync(TELEMETRY_FILE, line + "\n", "utf8");
  } catch {
    // La telemetría nunca rompe una llamada.
  }
}

function lastUserText(messages) {
  if (!Array.isArray(messages)) return "";
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role !== "user") continue;
    const content = message.content;
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
      const text = content
        .filter((part) => part?.type === "text" && typeof part.text === "string")
        .map((part) => part.text)
        .join("\n");
      if (text) return text;
    }
  }
  return "";
}

const recallCache = new Map();

function runRecall({ prompt, sessionID }) {
  return new Promise((resolve) => {
    if (!prompt || prompt.length < 8) return resolve("");
    const key = `${sessionID}:${prompt.slice(0, 120)}`;
    if (recallCache.has(key)) return resolve(recallCache.get(key));
    execFile(
      NODE_BIN,
      [RECALL_SCRIPT],
      { timeout: 8000, maxBuffer: 4 << 20, windowsHide: true },
      (error, stdout) => {
        let context = "";
        try {
          const parsed = JSON.parse(String(stdout || "{}"));
          context = parsed?.hookSpecificOutput?.additionalContext || "";
        } catch {
          context = "";
        }
        if (recallCache.size > 200) recallCache.clear();
        recallCache.set(key, context);
        resolve(context);
      },
    ).stdin.end(JSON.stringify({ prompt, session_id: sessionID }));
  });
}

async function injectWorkingPattern(event) {
  try {
    event.system.push({ type: "text", text: WORKING_PATTERN });
  } catch {
    // Nunca rompe el pedido.
  }
}

async function injectRecall(event) {
  if (process.env.HARNESS_RECALL === "0") return;
  try {
    const prompt = lastUserText(event.messages);
    if (!prompt) return;
    const context = await runRecall({ prompt, sessionID: event.sessionID });
    if (context) event.system.push({ type: "text", text: context });
  } catch {
    // La memoria nunca rompe el pedido.
  }
}

async function setup(ctx) {
  for (const name of ["context", "compaction", "generate"]) {
    try {
      await ctx.session.hook(name, async (event) => {
        await injectWorkingPattern(event);
        if (name === "context") await injectRecall(event);
      });
    } catch {
      // Hook no disponible en esta versión: el resto del plugin sigue.
    }
  }

  try {
    await ctx.tool.hook("execute.before", (event) => {
      if (event.tool === "subagent") guardSubagent(event.input ?? {});
      if (event.tool === "shell") guardShell(String(event.input?.command ?? ""));
    });
  } catch {
    // Sin guardas si el hook no existe.
  }

  try {
    await ctx.tool.hook("execute.after", (event) => appendTelemetry(event));
  } catch {
    // Sin telemetría si el hook no existe.
  }
}

export { isFullSuite, guardSubagent, guardShell, lastUserText };

export default {
  id: "harness",
  setup,
};
