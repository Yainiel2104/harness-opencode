# -*- coding: utf-8 -*-
"""Audit Claude Code sessions against the 2026-08-25 baseline.

Usage:  python session-audit.py [--days N]     (default: 1 = today)
Prints a metric table comparing the window against the all-time baseline
measured on 2026-08-25 (3,650 user turns / 33,739 tool calls).
"""
import os, io, json, re, sys, collections, datetime

ROOT = os.path.join(os.path.expanduser("~"), ".claude", "projects")

BASELINE = {
    "tests_per_edit": 0.086,
    "browser_calls": 0,
    "compactions_per_session": 13.0,      # 143 / 11
    "manual_compact": 126,
    "short_prompt_pct": 31.7,
    "fix_without_dx_pct": 10.9,
    "mem_save_per_search": 10.0,          # 261 / 26
    "p90_tools_per_turn": 26,
    "max_tools_per_turn": 198,
}

DAYS = 1
for i, a in enumerate(sys.argv):
    if a == "--days" and i + 1 < len(sys.argv):
        DAYS = int(sys.argv[i + 1])
CUTOFF = (datetime.datetime.now(datetime.timezone.utc)
          - datetime.timedelta(days=DAYS)).isoformat()

VERIFY = re.compile(r"\b(pytest|jest|vitest|npm (run )?test|yarn test|pnpm test|go test"
                    r"|mvn test|phpunit|playwright test|cargo test)\b", re.I)
TYPECHECK = re.compile(r"\b(tsc|eslint|ruff|mypy|flake8|npm run lint|biome)\b", re.I)
FIXNODX = re.compile(r"\b(arregl[aá](lo|melo)?|fix(ea|alo)?|corregi(lo)?|corrig[eé]|solucion[aá](lo)?)\b", re.I)
BROWSER = ("playwright", "chrome-devtools", "claude-in-chrome")

edits = tests = types_ = browser = compacts = manual_compact = 0
mem_save = mem_search = 0
tools = collections.Counter()
prompts, per_turn, sessions = [], [], set()
cur = 0

def text_of(content):
    if isinstance(content, str):
        return content
    out = []
    if isinstance(content, list):
        for b in content:
            if isinstance(b, dict):
                if b.get("type") == "text":
                    out.append(b.get("text", ""))
                elif b.get("type") == "tool_result":
                    return None
    return "\n".join(out) if out else None

for proj in os.listdir(ROOT):
    pdir = os.path.join(ROOT, proj)
    if not os.path.isdir(pdir):
        continue
    for fn in os.listdir(pdir):
        if not fn.endswith(".jsonl"):
            continue
        path = os.path.join(pdir, fn)
        if datetime.datetime.fromtimestamp(
                os.path.getmtime(path), datetime.timezone.utc).isoformat() < CUTOFF:
            continue
        for line in io.open(path, encoding="utf-8", errors="replace"):
            if not line.strip():
                continue
            try:
                o = json.loads(line)
            except Exception:
                continue
            ts = o.get("timestamp") or ""
            if ts and ts < CUTOFF:
                continue
            sessions.add(fn)
            t = o.get("type")
            if t in ("summary", "compact_boundary"):
                compacts += 1
            elif t == "user":
                c = text_of((o.get("message") or {}).get("content"))
                if c is None or o.get("isMeta"):
                    continue
                if "<command-name>/compact" in c:
                    manual_compact += 1
                    continue
                if "<command-name>" in c or c.startswith("<system-reminder>"):
                    continue
                prompts.append(c)
                if cur:
                    per_turn.append(cur)
                cur = 0
            elif t == "assistant":
                for b in ((o.get("message") or {}).get("content") or []):
                    if not (isinstance(b, dict) and b.get("type") == "tool_use"):
                        continue
                    n = b.get("name", "?")
                    tools[n] += 1
                    cur += 1
                    if n in ("Edit", "Write", "NotebookEdit"):
                        edits += 1
                    if any(k in n for k in BROWSER):
                        browser += 1
                    if n.endswith("mem_save"):
                        mem_save += 1
                    if n.endswith("mem_search") or n.endswith("mem_context"):
                        mem_search += 1
                    if n == "Bash":
                        cmd = (b.get("input") or {}).get("command", "")
                        if VERIFY.search(cmd):
                            tests += 1
                        if TYPECHECK.search(cmd):
                            types_ += 1
if cur:
    per_turn.append(cur)

n = len(prompts) or 1
per_turn.sort()
def pct(p):
    return per_turn[int(len(per_turn) * p)] if per_turn else 0

cur_vals = {
    "tests_per_edit": round(tests / float(edits or 1), 3),
    "browser_calls": browser,
    "compactions_per_session": round(compacts / float(len(sessions) or 1), 1),
    "manual_compact": manual_compact,
    "short_prompt_pct": round(100.0 * sum(1 for p in prompts if len(p) < 80) / n, 1),
    "fix_without_dx_pct": round(100.0 * sum(1 for p in prompts if FIXNODX.search(p)) / n, 1),
    "mem_save_per_search": round(mem_save / float(mem_search or 1), 1),
    "p90_tools_per_turn": pct(.9),
    "max_tools_per_turn": per_turn[-1] if per_turn else 0,
}
# True when a LOWER number is better
LOWER_BETTER = {"compactions_per_session", "manual_compact", "short_prompt_pct",
                "fix_without_dx_pct", "mem_save_per_search",
                "p90_tools_per_turn", "max_tools_per_turn"}

print("VENTANA: ultimos %d dia(s) | sesiones=%d | turnos de usuario=%d | tool calls=%d"
      % (DAYS, len(sessions), len(prompts), sum(tools.values())))
print("Edits+Writes=%d | tests=%d | typecheck/lint=%d | browser=%d"
      % (edits, tests, types_, browser))
print()
print("%-26s %>10s %>12s  %s".replace(">", "") % ("METRICA", "AHORA", "BASELINE", "VEREDICTO"))
print("-" * 72)
for k, base in BASELINE.items():
    now = cur_vals[k]
    if k in LOWER_BETTER:
        better, worse = now < base * 0.9, now > base * 1.1
    else:
        better, worse = now > base * 1.1, now < base * 0.9
    v = "MEJORO" if better else ("PEOR" if worse else "igual")
    print("%-26s %10s %12s  %s" % (k, now, base, v))

print()
print("TOOLS MAS USADAS:")
for k, v in tools.most_common(12):
    print("   %-46s %d" % (k, v))
