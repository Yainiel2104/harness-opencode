---
description: "Upload this PC's Engram memory to the private sync repo now, then report what moved"
---
# Engram Push

Push the Engram memory of this PC by hand. The session hooks already pull at the start of a session
and push at its end; this command exists for when you do not want to wait for a session to close.

Never run `git pull` or `git push` in `~/engram-memoria` yourself: the script owns the lock, the
order of the steps, the timeouts and the manifest merge.

## 1. Push

Run this and wait for it:

```bash
node "$HOME/.config/opencode/scripts/engram-sync.js" push --motivo manual
```

It takes 20-60 s, and up to 120 s more when another session holds the lock (manual mode waits for it,
polling every 2 s). Give it `timeout: 600000` in the Bash tool, or run it in the background
(`run_in_background: true`) and wait for its notification: the default 120 s timeout cuts it in the
middle.

## 2. Estado

```bash
node "$HOME/.config/opencode/scripts/engram-sync.js" estado
```

Prints a JSON with `version`, `instanceId`, `repo`, `rama`, `limpio`, `syncStatus`, `candado`,
`pendiente` and the last 10 log lines. It is read-only: it never takes the lock.

## 3. Report

Answer in three lines:

1. what the push printed: `commit <sha>` (that commit is on the remote now; it can be one an
   earlier run left behind) or `nada nuevo`. If the log shows `repite pendiente` after this run's
   `inicio manual motivo=manual`, say that the result is the repetition's only: the first pass may
   have uploaded a commit;
2. `syncStatus` of `estado` (the output of `engram sync --status`: what is pending, local and
   remote); `limpio: false` (a change in the repo the sync did not commit, or a sync running right
   now if `candado` is not `null`); and, when `pendiente` is not `null`, that another session left
   a `<op>` waiting for the owner of the lock;
3. if the push exited 1, the `<detalle>` of `engram-sync: error <detalle>` on stderr and what the log
   section of `docs/engram-sync.md` says about it; if it exited 3, the missing gate item and its fix:
   - `deshabilitado` — unset `ENGRAM_SYNC_DISABLE` ("Turning it off");
   - `sin-git` — the repo is not at `~/engram-memoria` or `ENGRAM_SYNC_REPO` (step 5 of the other PC);
   - `sin-gitattributes`, `sin-driver` — run `instalar` (step 8);
   - `sin-instance-id`, `engram`, `engram-viejo` — Engram 3.x is missing or has never opened the
     database (steps 3-4).

Exit codes: `0` ok or nothing to do, `1` error, `2` bad usage, `3` the gate is closed (manual mode
only).
