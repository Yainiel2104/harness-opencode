// context-guard.js — module, not a hook process.
//
// WHY A MODULE: node takes ~2100ms to start on this machine (measured 2026-09-28:
// `node -e "process.exit(0)"` -> 1863/1956/2306ms, from both Git Bash and
// PowerShell; Defender is not even running). Wiring this to PostToolUse(Read)
// would have cost 4,419 x 2.1s = ~2.6 HOURS of added latency in the most
// expensive session alone. So stop-gate.js requires this in-process instead:
// one Stop event, one process, two jobs.
//
// WHAT IT WATCHES: the orchestrator's context is re-read at cache-read rates on
// every turn. At 500K that is ~$0.25/turn before generating anything; at 45K it
// is ~$0.022. Measured here in September 2026: main thread 87.7% of spend,
// cache_read alone 64.9% of the last week, and inside the most expensive session
// Read results were 81.8% of everything resident in context (subagent reports
// were 3.8%).
//
// It ADVISES, never blocks. A hard gate on context size would cut real work in
// half. Every path fails open: a broken guard must never stall a session.

const fs = require('fs');
const os = require('os');
const path = require('path');

// Thresholds are fractions of the auto-compact window, so they stay meaningful
// when autoCompactWindow changes. Absolute numbers went stale on 2026-10-02:
// WARN 250K / CUT 450K sat above a 300K window and could never fire usefully.
const WARN_FRACTION = 0.6;
const CUT_FRACTION = 0.8;

// Used when settings.json has no usable autoCompactWindow. Claude Code documents
// 100K as the minimum, so anything below it is treated as unusable.
const FALLBACK_WINDOW = 300000;
const MIN_WINDOW = 100000;

// Read on every call (it is a tiny file) so an edit to settings.json applies
// without restarting anything. Fails open to FALLBACK_WINDOW.
function autoCompactWindow() {
  try {
    const raw = fs.readFileSync(path.join(os.homedir(), '.claude', 'settings.json'), 'utf8');
    const v = JSON.parse(raw).autoCompactWindow;
    if (typeof v === 'number' && Number.isFinite(v) && v >= MIN_WINDOW) return v;
  } catch { /* fall through */ }
  return FALLBACK_WINDOW;
}

function thresholds() {
  const w = autoCompactWindow();
  return { warnAt: Math.round(w * WARN_FRACTION), cutAt: Math.round(w * CUT_FRACTION) };
}

// A subagent is supposed to be bounded and disposable: the median run on this
// machine is 165K. One that passes this is no longer saving anything — it is a
// second expensive session whose context dies with it. Measured case
// (2026-09-28): a kai-asistente diagnosis reached 530K and $41.71 in 42 minutes,
// on a single "diagnose + plan" brief it never finished.
const SUBAGENT_WARN_AT = 350000;

// Transcripts reach 140MB. Only ever touch the tail.
const TAIL_BYTES = 256 * 1024;

function readTail(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const len = Math.min(TAIL_BYTES, size);
    if (len === 0) return '';
    const buf = Buffer.allocUnsafe(len);
    fs.readSync(fd, buf, 0, len, size - len);
    return buf.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

function lastContextTokens(transcriptPath) {
  const lines = readTail(transcriptPath).split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (!l || l[0] !== '{') continue;
    let o;
    try {
      o = JSON.parse(l);
    } catch {
      continue; // the tail slice usually starts mid-line
    }
    const u = o && o.message && o.message.usage;
    if (!u) continue;
    return (
      (u.input_tokens || 0) +
      (u.cache_creation_input_tokens || 0) +
      (u.cache_read_input_tokens || 0)
    );
  }
  return 0;
}

const k = (n) => Math.round(n / 1000) + 'K';

// The first line of a subagent's own brief, so a warning names the dispatch the
// orchestrator recognises instead of a hashed filename. Reads the head only.
function firstBrief(transcriptPath) {
  try {
    const fd = fs.openSync(transcriptPath, 'r');
    let head;
    try {
      const len = Math.min(64 * 1024, fs.fstatSync(fd).size);
      const buf = Buffer.allocUnsafe(len);
      fs.readSync(fd, buf, 0, len, 0);
      head = buf.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
    for (const line of head.split('\n')) {
      if (!line || line[0] !== '{') continue;
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      const c = o && o.message && o.message.content;
      if (o.type === 'user' && typeof c === 'string' && c.trim()) {
        return c.trim().replace(/\s+/g, ' ').slice(0, 70);
      }
    }
  } catch { /* fall back to the filename */ }
  return null;
}

// Returns a string to show the user, or null. `stateFile(suffix)` mirrors the
// helper stop-gate.js already uses, so both halves share one state convention.
function contextAdvice(transcriptPath, stateFile) {
  try {
    if (!transcriptPath) return null;

    // Subagents legitimately run at ~165K. This is advice for the orchestrator,
    // whose context persists and is re-read on every later turn.
    if (
      transcriptPath.includes(`${path.sep}subagents${path.sep}`) ||
      transcriptPath.includes('/subagents/')
    ) {
      return null;
    }

    if (!fs.existsSync(transcriptPath)) return null;

    const ctx = lastContextTokens(transcriptPath);
    if (!ctx) return null;

    const perTurn = ((ctx / 1e6) * 0.5).toFixed(2); // Opus 5 cache read = $0.50/MTok
    const { warnAt, cutAt } = thresholds();

    if (ctx >= cutAt) {
      const marker = stateFile('ctxcut');
      if (fs.existsSync(marker)) return null;
      fs.mkdirSync(path.dirname(marker), { recursive: true });
      fs.writeFileSync(marker, String(ctx));
      return (
        `CONTEXTO ${k(ctx)}: cada turno re-lee todo eso, ~$${perTurn} por turno antes de ` +
        `generar nada. Cerrá la sesión: guardá el estado en un archivo del repo (qué está ` +
        `hecho, qué sigue, rutas exactas) y usá /clear. /clear cuesta CERO; /compact re-lee ` +
        `la conversación que resume, así que a este tamaño compactar es en sí un request de ${k(ctx)}.`
      );
    }

    if (ctx >= warnAt) {
      const marker = stateFile('ctxwarn');
      if (fs.existsSync(marker)) return null;
      fs.mkdirSync(path.dirname(marker), { recursive: true });
      fs.writeFileSync(marker, String(ctx));
      return (
        `CONTEXTO ${k(ctx)} (~$${perTurn} por turno solo en releer). Lo que lo llena son las ` +
        `lecturas de archivo: en la sesión más cara de esta instalación, los resultados de Read ` +
        `fueron el 81,8% de todo lo residente en contexto — los informes de subagentes, el 3,8%. ` +
        `De acá en adelante, delegá las lecturas: despachá un subagente que lea y devuelva un ` +
        `resumen corto. Su contexto es desechable; el tuyo no.`
      );
    }

    return null;
  } catch {
    return null; // fail open, always
  }
}

// Scans this session's own subagents for runaways. Runs at the orchestrator's
// Stop, so a long-running agent is caught while it is still burning, not after.
// Returns a string to show the user, or null. Warns once per agent.
function subagentAdvice(transcriptPath, stateFile) {
  try {
    if (!transcriptPath) return null;
    if (transcriptPath.includes(`${path.sep}subagents${path.sep}`)) return null;

    // <session>.jsonl lives beside <session>/subagents/
    const dir = path.join(
      path.dirname(transcriptPath),
      path.basename(transcriptPath).replace(/\.jsonl$/, ''),
      'subagents'
    );
    if (!fs.existsSync(dir)) return null;

    const offenders = [];
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.jsonl')) continue;
      const full = path.join(dir, name);
      let ctx = 0;
      try {
        ctx = lastContextTokens(full);
      } catch {
        continue;
      }
      if (ctx < SUBAGENT_WARN_AT) continue;

      const marker = stateFile('subctx-' + name.replace(/[^\w.-]/g, ''));
      if (fs.existsSync(marker)) continue;
      fs.mkdirSync(path.dirname(marker), { recursive: true });
      fs.writeFileSync(marker, String(ctx));
      // The hashed filename means nothing to the orchestrator. Its own brief
      // does: that is how it knows which dispatch to stop.
      offenders.push({ name, ctx, brief: firstBrief(full) });
    }

    if (!offenders.length) return null;

    const lines = offenders
      .map((o) => `  ${k(o.ctx)} tokens · "${o.brief || o.name.slice(0, 40)}"`)
      .join('\n');

    return (
      `SUBAGENTE DESBOCADO (${offenders.length}): un subagente pasó los ${k(SUBAGENT_WARN_AT)} ` +
      `de contexto, contra una mediana de 165K.\n${lines}\n` +
      `A ese tamaño deja de ahorrarte algo: es una segunda sesión cara cuyo contexto muere al ` +
      `terminar. Cortalo y re-despachá el trabajo partido, pidiéndole que escriba hallazgos a un ` +
      `archivo en vez de acumularlos. Un encargo de "diagnosticá Y planificá" es dos encargos.`
    );
  } catch {
    return null; // fail open, always
  }
}

module.exports = {
  contextAdvice,
  subagentAdvice,
  thresholds,
  autoCompactWindow,
  SUBAGENT_WARN_AT,
  lastContextTokens,
};
