# Engram sync between the two PCs

The Engram memory of this PC goes up to the private repo `~/engram-memoria`
(`Yainiel2104/engram-memoria`, branch `master`). What travels is `.engram/manifest.json` and
`.engram/chunks/<id>.jsonl.gz`; the SQLite database itself never leaves the machine (`*.db`,
`*.db-wal` and `*.db-shm` are in the `.gitignore` of that repo).

Everything goes through `node "$HOME/.config/opencode/scripts/engram-sync.js"`: `pull`, `push`, `instalar`,
`estado` and the `merge-manifest` merge driver. Never run `git pull` or `git push` in that repo by
hand: the script owns the lock, the order of the steps and the timeouts. `/engram-push`
(`commands/engram-push.md`) is the manual push.

## How it works

### Hooks

- `hooks/engram-sync-start.js` — `SessionStart` with matchers `startup|resume|clear`: runs `pull`
  (git pull, then `engram sync --import`).
- `hooks/engram-sync-end.js` — `SessionEnd`: runs `push` (git pull, `engram sync --import`,
  `engram sync --all`, commit, `git push`, with `--motivo <reason>`).

Both read the hook JSON from stdin (at most 64 KB, 150 ms), spawn the CLI detached and exit in under
a second. `SessionEnd` has a shared budget of 1.5 s for all of its hooks, so nothing waits for the
sync: a `push` takes 8-17 s in `sync --all` alone. Nothing runs in `Stop`. If the child dies with the
session, nothing is lost: what was not exported is still in the database and goes up in the next push.

### Lock

One sync per repo at a time, whatever the number of open sessions. It is the folder
`.git/engram-sync.lock/`, created with `mkdir` (atomic on Windows), with `owner.json` inside:
`{ "pid": 123, "startedAt": 1795000000000, "op": "push" }`.

- A lock is stale when its pid is dead or, with the pid alive, when it is older than 60 minutes. A
  folder without `owner.json` is an orphan and is reclaimed after 30 s.
- The reclaim is serialized with a second folder, `.git/engram-sync.lock.reclaim`, and re-reads
  `owner.json` inside it: a lock folder is never renamed, because `renameSync` is not atomic for
  directories on Windows.
- `STALE_MS` is 60 minutes, chosen when a `push` with every timeout spent came to about 49 minutes
  counting the repetition of the pending op. The line-ending restore and the stranded-commit check
  added later raise that extreme to about 63 minutes (66 counting the gate and the manual wait,
  which `startedAt` includes); only a run where every git call sits just under its 30 s timeout
  gets there.

### Pending

A hook that finds the lock taken does not wait: it writes `.git/engram-sync.pending` with its op
(`push` wins over `pull`), logs `pendiente dueno <pid>` and exits 0. When the owner's run ends
well, it takes and deletes that mark before releasing the lock and runs, once and without letting
go, the steps of the op in the mark: a `push` (steps 2-7) even if the owner was a `pull`, or a
`pull` (steps 2-4). If the owner's run fails, the mark stays on disk for the next owner. A mark that
arrives during the repetition also waits for the next owner.

The final log line of a run with a repetition (`repite pendiente <op>`) describes the repetition
only: a `nada nuevo` or an `error` there says nothing about the commit the first pass may have
uploaded.

A manual `push` or `pull` does not leave a mark: it waits for the lock up to 120 s, polling every
2 s; if it is still taken it exits 1 with `engram-sync: error candado-ocupado` on stderr, and the
pid of the owner goes to the log (`error candado ocupado por <pid>`).

### The 120 s interval

A hook `push` with `--motivo clear` or `--motivo resume` does nothing when the last good push ended
less than 120 s ago (log `omitido intervalo`; the mark is `.git/engram-sync.last-push`, epoch ms,
written by every `push` run that ends `ok`, manual or hook). Those two reasons are the `SessionEnd`
of a `/clear` or a `/resume` inside a running Claude Code: switching sessions twice within two
minutes runs one push, not two. A session that really closes (`prompt_input_exit`, `logout`,
`other`) always pushes. Several sessions that close at once are covered by the lock and the pending
mark instead: one push plus at most one repetition.

### The gate

In hook mode, `pull` and `push` are no-ops (log `omitido <motivo>`, exit 0) when any of these is
missing:

- `ENGRAM_SYNC_DISABLE` is not `1`;
- `engram version` reports 3 or more;
- `<dataDir>/.instance-id` exists (`dataDir` is `ENGRAM_DATA_DIR` or `~/.engram`; Engram 3.x writes
  it on the first open and 1.16.1 does not);
- the repo has `.git` and its `.gitattributes` carries `merge=engram-manifest`;
- `git config merge.engram-manifest.driver` is not empty.

In manual mode the same gate exits 3 with the reason on stderr. That is why a machine that still has
Engram 1.x pulls this config and nothing happens there.

### Manifest driver

The only file that collides when both PCs export without pulling first is `.engram/manifest.json`.
`instalar` registers a git merge driver that unions the entries by `id` and sorts them by
`created_at`, then by `id`. Git calls it as `merge-manifest %O %A %B` and the driver writes the union
into `%A`; `%O` is ignored, because the chunks are append-only and uniquely named. Measured
2026-11-23: two PCs exported the same base, the union left a valid manifest, each one imported the
other's chunk and both said "Nothing new to sync" on the next export.

### .gitattributes

```text
* -text
.engram/manifest.json merge=engram-manifest
```

`* -text` stops the LF→CRLF conversion of the manifest and the chunks. `core.autocrlf=true` comes from
the Git for Windows system config, not from the global one, so it is on in every clone.

## Commands

```bash
node "$HOME/.config/opencode/scripts/engram-sync.js" pull     [--repo R] [--desde-hook]
node "$HOME/.config/opencode/scripts/engram-sync.js" push     [--repo R] [--desde-hook] [--motivo M]
node "$HOME/.config/opencode/scripts/engram-sync.js" instalar [--repo R]
node "$HOME/.config/opencode/scripts/engram-sync.js" estado   [--repo R]
node "$HOME/.config/opencode/scripts/engram-sync.js" merge-manifest <O> <A> <B>
```

- `pull` — steps 1-4 and 8 below. Its step 2 commit stays local: `pull` never pushes, and the next
  `push` uploads it.
- `push` — steps 1-8:
  1. the lock (see Lock and Pending);
  2. puts back the files under `.engram` and `.gitattributes` whose only change is the line ending
     (CRLF churn of the files checked out before `* -text`); if those paths are still dirty (a
     previous run died halfway), `git add` of them and a commit
     `chore(engram): sync pendiente <host>`. That commit carries everything staged in the index, not
     only those paths;
  3. `git pull --rebase`, without `--autostash`. A manifest conflict is resolved by the driver; any
     other conflict aborts the rebase and ends the run (`error pull-conflicto`). A real change
     outside `.engram` stops it too (`error arbol-sucio`): commit or discard that change by hand;
  4. `engram sync --import`;
  5. `engram sync --all`;
  6. the same line-ending restore, `git add -- .engram .gitattributes` and, if something is staged,
     the commit `chore(engram): sync <host> <ISO>`;
  7. `git push` when step 6 committed or when `HEAD` is ahead of its upstream (a `sync pendiente`
     commit, or one whose push failed in an earlier run). If the first `git push` fails for any
     reason other than credentials: one `git pull --rebase` and one more `git push`. The `ok` then
     carries `commit <sha of HEAD>`, read after the push, even when that commit is from an earlier
     run; `nada nuevo` means there was nothing to upload;
  8. the pending mark (see Pending).
- `instalar` — first asks `gh repo view --json visibility` and refuses (exit 1, writes nothing)
  when GitHub says `PUBLIC`; if `gh` is missing, fails or does not answer in 30 s, it warns on
  stderr and installs anyway. Then it adds the two lines of `.gitattributes` (keeping any other
  line), puts back every file of the tree whose only change is the line ending, and sets
  `merge.engram-manifest.name` and `merge.engram-manifest.driver` in `.git/config`. It does not
  commit: step 2 of the next `pull` or `push` commits `.gitattributes` as
  `chore(engram): sync pendiente <host>`, and the next `push` uploads it.
- `estado` — read-only JSON: `version`, `instanceId`, `repo`, `rama`, `limpio`, `syncStatus`,
  `candado`, `pendiente`, `log` (last 10 lines). It never takes the lock nor the pending mark.
- `--repo` defaults to `ENGRAM_SYNC_REPO` or `~/engram-memoria`.

Environment:

| Variable | What it does |
|---|---|
| `ENGRAM_SYNC_REPO` | repo of the memory (default `~/engram-memoria`) |
| `ENGRAM_SYNC_DISABLE=1` | the hooks and the gate do nothing |
| `ENGRAM_SYNC_LOG` | log file (default `~/.config/opencode/plugins/harness/state/engram-sync.log`) |
| `ENGRAM_BIN` | engram binary (default `%LOCALAPPDATA%\engram\bin\engram.exe`, then `engram` on PATH) |
| `ENGRAM_DATA_DIR` | folder of `engram.db` and `.instance-id` (default `~/.engram`) |
| `ENGRAM_SYNC_GH` | `gh` binary (default `gh`) |

Exit codes: `0` ok or nothing to do, `1` error, `2` bad usage, `3` gate closed (manual mode only).

## The log

`~/.config/opencode/plugins/harness/state/engram-sync.log`, one line per event:
`<ISO> <pid> <op> <evento> <detalle>`. When it passes 1 MB it is renamed to `.1` (replacing the
previous `.1`) before the next write. Each `pull` or `push` run opens with
`inicio hook|manual [motivo=<M>]`, may log `repite pendiente <op>` (step 8), and ends with exactly
one of these (a run killed from outside, by a shutdown for example, leaves no final line):

- `ok` — `commit <sha>` or `nada nuevo` (a `pull` is always `nada nuevo`, unless it repeated a
  pending `push`);
- `omitido <motivo>` — `deshabilitado`, `sin-git`, `sin-gitattributes`, `sin-driver`,
  `sin-instance-id`, `engram`, `engram-viejo` or `intervalo`;
- `pendiente dueno <pid>` — hook mode with the lock taken; the op is in `.git/engram-sync.pending`;
- `error candado ocupado por <pid>` — manual mode, the lock was still taken after 120 s;
- `error <detalle>`, one word:
  - lock: `candado-perdido`;
  - git: `git-diff` (the line-ending restore too), `git-status`, `git-add`, `git-commit`,
    `arbol-sucio`, `credenciales`, `pull-conflicto` (any other failure of `git pull --rebase`, a
    network error too), `pull-timeout`, `push`, `push-timeout`;
  - engram: `engram-enoent`, `import`, `import-timeout`, `all`, `all-timeout`;
  - `desconocido`.

`error candado-perdido` means another process reclaimed the lock in the middle of the run (Windows was
suspended for more than 60 minutes, for example): that run touches nothing else and does not release
a lock that is no longer its own.

To read it:

```bash
tail -n 20 ~/.config/opencode/plugins/harness/state/engram-sync.log
node "$HOME/.config/opencode/scripts/engram-sync.js" estado
```

## `#ID` is local; `sync_id` is global

The `#ID` that `mem_search` and `registros` show is a row number of this database. The same memory is
`#8451` on this PC and `#1` on a database that already had a memory of its own; `sync_id` is what
travels. So:

- cite a new memory by its `topic_key` or its title, not by `#ID`, whenever the text will be read on
  the other PC;
- do not store `#ID` in a file that both PCs share;
- `mem_update` needs `expected_project`, the project the memory was saved under, not the ID alone.

The three old cuts of `/ragnar-semanal` keep their ID because they are ≤ 8414 and the other PC
imports into an empty database; from there the cut is a date with time.

## The project depends on the folder

Engram 3.x resolves the project with `.engram/config.json`, then the git root name, then the folder
name. A folder with several git repos inside and no `config.json` gives `ambiguous project` and the
save fails. Two one-time commands fix the folders that have no repo of their own:

```bash
cd ~ && engram init tradestars
cd <workspace root> && engram init kainet
```

`engram init tradestars` in the home writes `~/.engram/config.json`, next to `engram.db`;
`engram init kainet` goes in the root of the workspace of the other PC (on this PC that root already
has its `.engram/config.json`). Inside a project folder nothing changes: `Tribu Social` still saves
as `tribu-social`.

## Turning it off

```bash
export ENGRAM_SYNC_DISABLE=1      # this shell and its children
setx ENGRAM_SYNC_DISABLE 1        # every session of this PC (needs a new terminal)
```

With it, both hooks and the gate stay silent and the memory stays local. A manual `push` or `pull`
also stops: the gate returns `deshabilitado`. To turn it back on, remove the variable (or
`setx ENGRAM_SYNC_DISABLE ""`).

## Steps on the other PC

That PC has no memories of its own (confirmed 2026-11-23) and still runs Engram 1.16.1. In this order:

1. `git pull` of `~/.config/opencode` — brings the plugin, the scripts and the configuration; el
   gate queda en no-op hasta que termine el resto de estos pasos.
   (En la instalación vieja de Claude Code ese directorio era `~/.claude`.)
2. Close Claude Code, Codex and Hermes on that PC. A live `engram mcp` holds the binary and the
   database.
3. Download `engram_3.7.2_windows_amd64.zip` from release v3.7.2 and check its SHA256,
   `515a716ce966202058d4b9f310626fde72583cfc64ccefbf0dcc81456260089c`, against `checksums.txt`. The `engram.exe` inside it has SHA256
   `207a1a56d0a277ca4f84427130c5aafbdeddd0f698b246736b54cde9b3c08098`. First rename the old `%LOCALAPPDATA%\engram\bin\engram.exe` to
   `engram-<version>.exe`, then leave the new one in its place.
4. Check that the database is empty: `engram stats --all` (0 observations). If it shows anything
   else, stop and ask before importing.
5. `git clone` of the private repo into `~/engram-memoria`.
6. First import by hand, from a terminal without Claude:
   `cd ~/engram-memoria && engram sync --import` (measured: 209 s for 8414 memories into an empty
   database; it keeps the IDs of the initial chunk). Never let the hook do the first one.
7. `engram init tradestars` in the home and `engram init kainet` in the root of the workspace.
8. `node ~/.config/opencode/scripts/engram-sync.js instalar`.
9. Check: `engram stats --all` (same counts as this PC), `engram version` (`engram 3.7.2`), and a new
   Claude session with `mem_search` and `all_projects: true`.
10. Claude Code plugin of Engram stays at 0.1.1 (commit `07445ba`), and `engram setup claude-code` is
    still never run: it registers `mcpServers.engram` with the `mcp__engram__*` prefix and breaks the
    `tools:` lists of the agents, which use `mcp__plugin_engram_engram__*`.
11. `setx ENGRAM_NO_UPDATE_CHECK 1`.
