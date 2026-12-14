#!/usr/bin/env node
// token-audit.js — where the token budget actually goes.
//
// Reads Claude Code transcripts under ~/.claude/projects, separates the main
// thread from subagent sidechains, and prices both with current API rates.
//
//   node ~/.claude/scripts/token-audit.js [since]           human-readable tables
//   node ~/.claude/scripts/token-audit.js [since] --json    one-line JSON
//   node ~/.claude/scripts/token-audit.js [since] --strict  exit 2 if any model has no price
//
// `since` is YYYY-MM-DD (UTC); defaults to 7 days ago. The window is applied per
// MESSAGE timestamp, not per file mtime: a session opened last week that is still
// alive only contributes the part that falls inside the window.
//
// What the first version got wrong (measured 2026-10-02):
//   1. Transcripts log ONE API response once per content block (thinking, text,
//      every tool_use), each line repeating the same usage. Summing lines inflated
//      the bill ~3x. Calls are now deduplicated by message.id + requestId.
//   2. Claude Code writes the cache with the 1-hour TTL (2x input), not 1.25x.
//   3. A model missing from the price table was a footnote at the bottom while it
//      carried the whole recent week. It is now a banner at the top, and exit 2
//      with --strict.
//
// Read-only. Never writes inside ~/.claude/projects.

const fs = require('fs');
const path = require('path');
const readline = require('readline');

const HOME = process.env.USERPROFILE || process.env.HOME;
const ROOT = path.join(HOME, '.claude', 'projects');

// $/MTok. cacheRead defaults to 0.1x input; cache write is 1.25x input (5m TTL)
// or 2x input (1h TTL). Source: claude-api skill, "Current Models" (cached
// 2026-09-25) and shared/prompt-caching.md § Economics.
const PRICES = {
  'claude-fable-5-1': { in: 10, out: 50, cacheRead: 0.25 },
  'claude-fable-5': { in: 10, out: 50 },
  'claude-opus-5-5': { in: 4, out: 20, cacheRead: 0.2 },
  'claude-opus-5': { in: 5, out: 25 },
  'claude-opus-4-8': { in: 5, out: 25 },
  'claude-opus-4-7': { in: 5, out: 25 },
  'claude-opus-4-6': { in: 5, out: 25 },
  'claude-sonnet-5-5': { in: 2, out: 10, cacheRead: 0.2 },
  'claude-sonnet-5': { in: 2, out: 10 },
  'claude-sonnet-4-6': { in: 3, out: 15 },
  'claude-haiku-4-5': { in: 1, out: 5 },
  'claude-haiku-4-5-20251001': { in: 1, out: 5 },
};
const CACHE_READ_MULT = 0.1;
const CACHE_WRITE_5M_MULT = 1.25;
const CACHE_WRITE_1H_MULT = 2;

// A context that falls under 60% of the previous call (starting above 100K) is a
// compaction (or a rewind): that is where the session was cut.
const COMPACTION_FLOOR = 100000;
const COMPACTION_RATIO = 0.6;

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const strict = argv.includes('--strict');
const sinceArg = argv.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
const SINCE = sinceArg
  ? new Date(sinceArg)
  : new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

function walk(dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out; // unreadable directory: skip, never abort
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

const cacheReadPrice = (p) => (p.cacheRead !== undefined ? p.cacheRead : p.in * CACHE_READ_MULT);

// Dollar cost of one call split by component; null when the model has no price.
function costParts(model, c) {
  const p = PRICES[model];
  if (!p) return null;
  return {
    input: (c.in * p.in) / 1e6,
    output: (c.out * p.out) / 1e6,
    cacheWrite: (c.cw5 * p.in * CACHE_WRITE_5M_MULT + c.cw1 * p.in * CACHE_WRITE_1H_MULT) / 1e6,
    cacheRead: (c.cr * cacheReadPrice(p)) / 1e6,
  };
}
const costOf = (x) => x.input + x.output + x.cacheWrite + x.cacheRead;
const contextOf = (c) => c.in + c.cw5 + c.cw1 + c.cr;
const tokensOf = (c) => contextOf(c) + c.out;

// One transcript line -> one call record, or null when the line carries no usage.
function callFrom(o) {
  const m = o && o.message;
  if (!m || !m.usage || !m.model) return null;
  const u = m.usage;
  const cwFlat = u.cache_creation_input_tokens || 0;
  const bd = u.cache_creation;
  const bd1 = bd && typeof bd.ephemeral_1h_input_tokens === 'number' ? bd.ephemeral_1h_input_tokens : null;
  const bd5 = bd && typeof bd.ephemeral_5m_input_tokens === 'number' ? bd.ephemeral_5m_input_tokens : null;
  // With a usable breakdown trust it; without one the whole write is 5m (1.25x).
  let cw5 = cwFlat;
  let cw1 = 0;
  if ((bd1 || 0) + (bd5 || 0) > 0) {
    cw1 = bd1 || 0;
    cw5 = bd5 !== null ? bd5 : Math.max(0, cwFlat - cw1);
  }
  const t = o.timestamp ? Date.parse(o.timestamp) : NaN;
  return {
    model: m.model,
    key: m.id && o.requestId ? m.id + ':' + o.requestId : null,
    t: Number.isNaN(t) ? null : t,
    in: u.input_tokens || 0,
    out: u.output_tokens || 0,
    cw5,
    cw1,
    cr: u.cache_read_input_tokens || 0,
    think: (u.output_tokens_details && u.output_tokens_details.thinking_tokens) || 0,
    effort: typeof o.effort === 'string' ? o.effort : null,
  };
}

async function scan() {
  const files = walk(ROOT).filter((f) => {
    try {
      return fs.statSync(f).mtime >= SINCE;
    } catch {
      return false;
    }
  });

  const sinceMs = SINCE.getTime();
  const byKey = new Map();
  const perFile = [];
  let lines = 0;
  let duplicates = 0;
  let seq = 0;

  for (const f of files) {
    const lane = f.includes(`${path.sep}subagents${path.sep}`) ? 'subagent' : 'main';
    const calls = [];

    let rl;
    try {
      rl = readline.createInterface({
        input: fs.createReadStream(f),
        crlfDelay: Infinity,
      });
    } catch {
      continue; // file vanished or is unreadable: skip it
    }

    try {
      for await (const line of rl) {
        // Cheap pre-check: most lines are huge tool_results with no usage at all.
        if (!line || line[0] !== '{' || !line.includes('"usage"')) continue;
        let o;
        try {
          o = JSON.parse(line);
        } catch {
          continue; // truncated line from an abruptly-killed session
        }
        const c = callFrom(o);
        if (!c) continue;
        if (c.t !== null && c.t < sinceMs) continue;
        lines += 1;
        if (c.key) {
          const first = byKey.get(c.key);
          if (first) {
            duplicates += 1;
            // Streaming snapshots may disagree on output; the largest is the final one.
            if (c.out > first.out) first.out = c.out;
            if (c.think > first.think) first.think = c.think;
            continue;
          }
          byKey.set(c.key, c);
        }
        c.seq = seq++;
        calls.push(c);
      }
    } catch {
      // unreadable mid-stream: keep what this file already gave us
    }

    if (calls.length) perFile.push({ file: path.relative(ROOT, f), lane, calls });
  }

  return { perFile, files, lines, duplicates };
}

const pctile = (arr, q) => {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

function summarize({ perFile, files, lines, duplicates }) {
  const buckets = { main: {}, subagent: {} };
  const laneCost = { main: 0, subagent: 0 };
  const mainSplit = { output: 0, cacheRead: 0, cacheWrite: 0, input: 0 };
  const unpricedAcc = new Map();
  const tops = [];
  const ctxAll = [];
  const dropsBefore = [];
  const effort = {};
  const runsByModel = new Map();
  let outTokens = 0;
  let thinkTokens = 0;
  let allTokens = 0;

  for (const pf of perFile) {
    const ordered = pf.calls
      .slice()
      .sort((a, b) => (a.t !== null && b.t !== null ? a.t - b.t : 0) || a.seq - b.seq);
    let fileCost = 0;
    let priced = 0;
    let ctxSum = 0;
    let lastModel = null;
    let prevCtx = 0;

    for (const c of ordered) {
      const tokens = tokensOf(c);
      allTokens += tokens;
      const parts = costParts(c.model, c);

      if (!parts) {
        // A zero-token <synthetic> message is not a pricing problem.
        if (tokens > 0) {
          const u = unpricedAcc.get(c.model) || { model: c.model, msgs: 0, tokens: 0 };
          u.msgs += 1;
          u.tokens += tokens;
          unpricedAcc.set(c.model, u);
        }
      } else {
        const cost = costOf(parts);
        const b =
          buckets[pf.lane][c.model] ||
          (buckets[pf.lane][c.model] = { msgs: 0, cost: 0, output: 0, cacheWrite: 0, cacheRead: 0 });
        b.msgs += 1;
        b.cost += cost;
        b.output += parts.output;
        b.cacheWrite += parts.cacheWrite;
        b.cacheRead += parts.cacheRead;
        laneCost[pf.lane] += cost;
        if (pf.lane === 'main') {
          mainSplit.output += parts.output;
          mainSplit.cacheRead += parts.cacheRead;
          mainSplit.cacheWrite += parts.cacheWrite;
          mainSplit.input += parts.input;
        }
        fileCost += cost;
        priced += 1;
        ctxSum += contextOf(c);
        lastModel = c.model;
      }

      if (pf.lane === 'main' && tokens > 0) {
        const ctx = contextOf(c);
        ctxAll.push(ctx);
        if (prevCtx > COMPACTION_FLOOR && ctx < prevCtx * COMPACTION_RATIO) dropsBefore.push(prevCtx);
        prevCtx = ctx;
        const e = c.effort || 'unknown';
        effort[e] = (effort[e] || 0) + 1;
        outTokens += c.out;
        thinkTokens += c.think;
      }
    }

    if (priced > 0 && pf.lane === 'subagent') {
      // One transcript file = one subagent run; its model is the one that finished it.
      const m = runsByModel.get(lastModel) || { model: lastModel, runs: 0, calls: 0, cost: 0 };
      m.runs += 1;
      m.calls += priced;
      m.cost += fileCost;
      runsByModel.set(lastModel, m);
    }

    if (priced > 0) {
      tops.push({
        file: pf.file,
        lane: pf.lane,
        model: lastModel,
        msgs: priced,
        cost: fileCost,
        avgContext: Math.round(ctxSum / priced),
      });
    }
  }

  const grand = laneCost.main + laneCost.subagent;
  const pct = (x) => (grand > 0 ? (x / grand) * 100 : 0);
  const models = (lane) =>
    Object.entries(buckets[lane])
      .map(([model, b]) => ({ model, ...b }))
      .sort((a, b) => b.cost - a.cost);
  const unpriced = [...unpricedAcc.values()]
    .map((u) => ({ ...u, pctOfTokens: allTokens > 0 ? (u.tokens / allTokens) * 100 : 0 }))
    .sort((a, b) => b.tokens - a.tokens);

  const totalRuns = [...runsByModel.values()].reduce((a, m) => a + m.runs, 0);
  const subagentMix = [...runsByModel.values()]
    .map((m) => ({ ...m, pctOfRuns: totalRuns > 0 ? (m.runs / totalRuns) * 100 : 0 }))
    .sort((a, b) => b.runs - a.runs);

  return {
    since: SINCE.toISOString().slice(0, 10),
    transcripts: files.length,
    total: grand,
    dedupe: { lines, duplicates, unique: lines - duplicates },
    lanes: {
      main: { cost: laneCost.main, pct: pct(laneCost.main), models: models('main') },
      subagent: { cost: laneCost.subagent, pct: pct(laneCost.subagent), models: models('subagent') },
    },
    mainSplit: {
      output: mainSplit.output,
      outputPct: pct(mainSplit.output),
      cacheRead: mainSplit.cacheRead,
      cacheReadPct: pct(mainSplit.cacheRead),
      cacheWrite: mainSplit.cacheWrite,
      cacheWritePct: pct(mainSplit.cacheWrite),
    },
    context: {
      calls: ctxAll.length,
      avg: ctxAll.length ? ctxAll.reduce((a, b) => a + b, 0) / ctxAll.length : 0,
      p90: pctile(ctxAll, 0.9),
      compactions: { count: dropsBefore.length, medianBefore: pctile(dropsBefore, 0.5) },
    },
    effort,
    subagentMix,
    thinking: {
      tokens: thinkTokens,
      outputTokens: outTokens,
      pctOfOutput: outTokens > 0 ? (thinkTokens / outTokens) * 100 : 0,
    },
    topTranscripts: tops.sort((a, b) => b.cost - a.cost).slice(0, 10),
    unpriced,
    unknownModels: unpriced.map((u) => u.model),
  };
}

function render(s) {
  const money = (x) => '$' + Math.round(x).toLocaleString('en-US');
  const n = (x) => Math.round(x).toLocaleString('en-US');
  const k = (x) => n(x / 1000) + 'k';
  const out = [];

  if (s.unpriced.length) {
    out.push('!'.repeat(78));
    out.push('MODELOS SIN PRECIO - EL TOTAL DE ABAJO ESTA SUBESTIMADO');
    for (const u of s.unpriced) {
      out.push(
        `  ${u.model}: ${n(u.msgs)} llamadas, ${(u.tokens / 1e6).toFixed(1)}M tokens ` +
          `(${u.pctOfTokens.toFixed(1)}% de todos los tokens de la ventana)`
      );
    }
    out.push('  Agregalo a PRICES en token-audit.js (skill claude-api, "Current Models") antes de leer nada mas.');
    out.push('!'.repeat(78));
  }

  for (const [lane, label] of [
    ['main', 'HILO PRINCIPAL (orquestador)'],
    ['subagent', 'SUBAGENTES (sidechains)'],
  ]) {
    out.push('');
    out.push('='.repeat(78));
    out.push(label);
    out.push('='.repeat(78));
    const rows = s.lanes[lane].models;
    if (!rows.length) {
      out.push('(nada en esta ventana)');
      continue;
    }
    out.push(
      'modelo'.padEnd(26) +
        'costo'.padStart(10) +
        'msgs'.padStart(9) +
        'output'.padStart(10) +
        'cacheW'.padStart(10) +
        'cacheR'.padStart(10)
    );
    for (const r of rows) {
      out.push(
        r.model.padEnd(26) +
          money(r.cost).padStart(10) +
          n(r.msgs).padStart(9) +
          money(r.output).padStart(10) +
          money(r.cacheWrite).padStart(10) +
          money(r.cacheRead).padStart(10)
      );
    }
    out.push('-'.repeat(78));
    out.push(
      'subtotal'.padEnd(26) +
        money(s.lanes[lane].cost).padStart(10) +
        `  (${s.lanes[lane].pct.toFixed(1)}%)`
    );
  }

  out.push('');
  out.push('='.repeat(78));
  out.push('LAS TRES CIFRAS QUE IMPORTAN');
  out.push('='.repeat(78));
  out.push(
    `cache_read del principal : ${money(s.mainSplit.cacheRead).padStart(10)}  ` +
      `${s.mainSplit.cacheReadPct.toFixed(1)}%   <- contexto releido turno a turno`
  );
  out.push(
    `output del principal     : ${money(s.mainSplit.output).padStart(10)}  ` +
      `${s.mainSplit.outputPct.toFixed(1)}%   <- firma del effort level`
  );
  out.push(
    `subagentes (todo)        : ${money(s.lanes.subagent.cost).padStart(10)}  ` +
      `${s.lanes.subagent.pct.toFixed(1)}%   <- que SUBA es buena senal`
  );
  out.push('');
  out.push(`TOTAL: ${money(s.total)}   (${s.transcripts} transcripts desde ${s.since})`);

  out.push('');
  out.push('='.repeat(78));
  out.push('CONTEXTO Y EFFORT DEL HILO PRINCIPAL (llamadas unicas)');
  out.push('='.repeat(78));
  const c = s.context;
  out.push(`contexto promedio : ${k(c.avg).padStart(8)}  (p90 ${k(c.p90)})   <- objetivo < 250k`);
  out.push(
    `compactaciones    : ${String(c.compactions.count).padStart(8)}  (mediana a ${k(c.compactions.medianBefore)})` +
      `   <- con autoCompactWindow=300000 debe caer a ~300k`
  );
  const effortTxt =
    Object.entries(s.effort)
      .sort((a, b) => b[1] - a[1])
      .map(([e, v]) => `${e} ${((100 * v) / c.calls).toFixed(0)}%`)
      .join(', ') || '(sin datos)';
  out.push(`effort aplicado   : ${effortTxt}   <- campo effort de cada llamada, no la config`);
  out.push(`thinking / output : ${s.thinking.pctOfOutput.toFixed(0)}%   <- el thinking se queda en el contexto`);
  out.push(`dedupe            : ${n(s.dedupe.lines)} lineas -> ${n(s.dedupe.unique)} llamadas unicas`);

  out.push('');
  out.push('='.repeat(78));
  out.push('MIX DE MODELOS EN SUBAGENTES (una corrida = un transcript)');
  out.push('='.repeat(78));
  if (!s.subagentMix.length) {
    out.push('(sin subagentes en esta ventana)');
  } else {
    out.push('modelo'.padEnd(28) + 'corridas'.padStart(10) + '%'.padStart(7) + 'llamadas'.padStart(10) + 'costo'.padStart(10));
    for (const m of s.subagentMix) {
      out.push(
        m.model.padEnd(28) +
          n(m.runs).padStart(10) +
          (m.pctOfRuns.toFixed(0) + '%').padStart(7) +
          n(m.calls).padStart(10) +
          money(m.cost).padStart(10)
      );
    }
    if (!s.subagentMix.some((m) => /haiku/i.test(m.model))) {
      out.push('0 corridas en Haiku: ninguna fase se despacho como cerrada/mecanica (ver Modelo en /plan-fases)');
    }
  }

  out.push('');
  out.push('='.repeat(78));
  out.push('TOP 10 TRANSCRIPTS POR COSTO');
  out.push('='.repeat(78));
  out.push(
    'costo'.padStart(9) +
      '  lane'.padEnd(11) +
      'msgs'.padStart(8) +
      'ctx prom'.padStart(11) +
      '  archivo'
  );
  for (const t of s.topTranscripts) {
    out.push(
      money(t.cost).padStart(9) +
        '  ' +
        (t.lane === 'main' ? 'MAIN' : 'SUB').padEnd(9) +
        n(t.msgs).padStart(8) +
        n(t.avgContext).padStart(11) +
        '  ' +
        path.basename(t.file).slice(0, 30)
    );
  }

  return out.join('\n');
}

scan()
  .then(summarize)
  .then((s) => {
    const text = asJson ? JSON.stringify(s) : render(s);
    const code = strict && s.unpriced.length ? 2 : 0;
    process.stdout.write(text + '\n', () => process.exit(code));
  })
  .catch((err) => {
    // A broken audit must never be the reason a session stops.
    console.error('token-audit: ' + (err && err.message));
    process.exit(1);
  });
