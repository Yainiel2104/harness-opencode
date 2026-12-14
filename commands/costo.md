---
---
# /costo — where the token budget actually went

Run the token audit and interpret it. Do not guess at the numbers; run the script.

```bash
node ~/.config/opencode/scripts/token-audit.js 2026-09-27 --strict   # explicit window (YYYY-MM-DD, UTC)
node ~/.config/opencode/scripts/token-audit.js                       # last 7 days
node ~/.config/opencode/scripts/token-audit.js 2026-09-27 --json
```

If the output opens with a `MODELOS SIN PRECIO` banner, stop and fix `PRICES` in the
script first (source: skill `claude-api`, "Current Models"). Everything below that
banner understates the real spend. `--strict` exits 2 in that case.

The script reads `~/.config/opencode/projects/**/*.jsonl` (the `message.usage` field),
separates the main thread from subagent sidechains by the `subagents/` directory,
and prices both at current API rates:

| model | input / output $/MTok | cache read |
|---|---|---|
| Opus 5.5 | 4 / 20 | $0.20 (0.05x) |
| Opus 5 and 4.x | 5 / 25 | 0.1x |
| Sonnet 5.5 and 5 | 2 / 10 | 0.1x |
| Fable 5.1 | 10 / 50 | $0.25 (0.025x) |
| Haiku 4.5 | 1 / 5 | 0.1x |

Cache writes cost 1.25x input (5m TTL) or **2x input (1h TTL, which is what Claude Code uses)**.

Three rules of the method, each learned the hard way on 2026-10-02:

- **Calls are deduplicated by `message.id` + `requestId`.** One API response is logged
  once per content block (thinking, text, every tool_use), each line repeating the same
  usage. Counting lines inflated the bill ~3x.
- **The window is per message timestamp**, not per file mtime.
- **A model with no price is a banner at the top, not a footnote.**

It only reads uncompressed transcripts. Older ones are gzipped, so this is a window on
recent work, which is what you want when measuring a change.

## What to read, in this order

1. **`contexto promedio`** is the diagnosis. Every call re-reads the whole context, so
   cost is roughly (average context) x (number of calls). Target: under 250k.
2. **`compactaciones`** shows where sessions get cut. With `autoCompactWindow=300000`
   the median must land near 270-300k. At ~960k nothing is capping the context.
3. **`effort aplicado`** is the `effort` recorded on each call, not the config. It must
   be `high`.
4. **`thinking / output`**: thinking tokens stay in the context, so effort also drives
   how fast the context grows.
5. **`MIX DE MODELOS EN SUBAGENTES`**: runs per model. Baseline 2026-09-30 to 10-02:
   92 runs, 100% Sonnet, 0 Haiku. If Haiku stays at 0 after `/plan-fases` starts writing
   a `Modelo` field, the orchestrator is not honoring it. Haiku also reads cache at
   $0.10/MTok vs $0.20, so the saving only shows when the Haiku phases are short.
6. **cache_read share of the total, and the subagent share.** A *rising* subagent share
   is good news (reading moved to a cheap lane). Judge the absolute total.

## Baseline: 2026-09-27 to 10-02, corrected method, measured BEFORE the cap and effort=high

```
TOTAL                          $2,831   150 transcripts, 17,175 unique calls
principal                      $2,253   79.6%
cache_read del principal       $1,574   55.6%   (70% of the main-thread cost)
output del principal             $279    9.8%
subagentes (todo)                $577   20.4%
contexto promedio (principal)    502k    p90 813k
compactaciones                    17     mediana a 962k
effort aplicado                  max 100%
thinking / output                 51%
```

Full JSON: `~/.config/opencode/instructions/costo-baseline-20261002.json`.

Targets for the same workload: average context under 250k, compactions near 270-300k,
`high` on ~100% of calls, cache_read under 35% of the total, absolute total 25-35% lower.

## The 2026-09-28 baseline is void

`~/.config/opencode/instructions/costo-baseline-20260928.json`, and the numbers copied from it into the
plan ($12.6k per week, $65.8k per month, "cache_read 64.9%"), counted every content block
as a call (~3x too high) and had no price for `claude-sonnet-5-5`. Do not compare
against it.

## Reading the top-transcript table

Cost concentrates hard: in the baseline window 4 sessions were 51% of the spend. A single
row with a `ctx prom` above 400,000 is a session that should have been split. That column
is the diagnosis, not the cost column.
