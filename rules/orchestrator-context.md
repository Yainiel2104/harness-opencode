# Reading code: delegate before your context becomes the bill

Aplica a todo archivo de código (`.js`, `.jsx`, `.ts`, `.tsx`, `.py`, `.go`, `.java`, `.rb`,
`.php`, `.cs`, `.sql`).

Everything you read stays resident for the rest of the session and is re-read on
every later turn at cache-read rates. That is not a rounding error here.

Measured on the Claude Code installation, September 2026:

- The main thread was **87.7%** of the spend; subagents were 12.3%.
- `cache_read` on the main thread alone was **64.9%** of last week's cost.
- Inside the most expensive session, read results were **81.8%** of everything
  resident in context. Subagent reports were **3.8%**.

An 11x spread, decided entirely by what you left lying in context.

## The rule

**Reading three or four files to answer one question is fine. Reading a subsystem
is not — delegate it.**

Dispatch a subagent to do the reading and hand you back a short answer. Its
context is disposable and dies with it; yours is re-read for the rest of the
session. This is the whole point of subagents, and it is the opposite of the
instinct to "save tokens by not spawning one".

Give the subagent what a good brief needs: the objective, the output format, which
paths to look at, and where its task ends. A vague brief makes it explore, and
exploration is what you were trying to avoid.

## What not to do

- Do not paste a large file into a dispatch prompt. Hand over the path; let it read.
- Do not ask a subagent to "return everything you found". Ask for the answer.
- Do not read a file a second time to re-check a detail — that is a second full
  copy in context. Note what you need the first time.
- Do not fork a session that is already large: a fork inherits the whole thing. At
  400K+ a fresh subagent is cheaper than a fork.

## When the session is already large

A new session costs nothing. Automatic compaction re-reads the conversation it
summarizes, so compacting a 500K session is itself a 500K request. When continuity
no longer earns its price, write the state to a file in the repo (`/relevo`) and
start a clean session (`/pausa-segura` to pause, `/relevo` to hand over).
