# Windows performance for the harness

Every hook, every Bash call and every MCP server is a new process. When the
antivirus inspects each process creation synchronously, everything slows down at
once. Measured 2026-10-20: `cmd /c exit` took 2417 ms (133 ms on 2026-09-28),
`node` startup 1.9 s, and median Bash latency went from 9 s to 51 s over four days.

Measure before and after every step:

```powershell
powershell -NoProfile -File $env:USERPROFILE\.claude\scripts\measure-spawn.ps1 -Label <step>
```

Results are appended to `~/.config/opencode/logs/spawn-bench.log`. Target: `cmd_exit_ms` under 200.

## Step 1: reboot (free, 5 minutes)

There are reports that the Claude Code Bash tool on Windows degrades with machine
uptime (MSYS2 fork emulation). The latency rose day by day, which matches.

1. Close every Claude Code session except one, or all of them.
2. Restart Windows. A restart, not a shutdown: Fast Startup does not clear kernel state on shutdown.
3. Run the measurement with `-Label after-reboot`.

## Step 2: confirm the antivirus (10 minutes)

1. McAfee > My Protection > Real-Time Scanning > Turn off, for 15 minutes.
2. Run the measurement with `-Label mcafee-off`.
3. Turn Real-Time Scanning back on.

If `cmd_exit_ms` drops below about 300, McAfee is the bottleneck. Consumer McAfee
seems to allow only per-file exclusions for real-time scanning, with no folder or
process exclusions. Forum reports say so; McAfee's documentation does not confirm
it. Per-file exclusions do not help with thousands of short-lived processes.

## Step 3: move to Microsoft Defender + Dev Drive (only if step 2 confirms it)

1. Uninstall McAfee with the official McAfee Consumer Product Removal tool (MCPR). Restart.
2. Check that Windows Security shows Defender real-time protection as active.
3. Create a Dev Drive: Settings > System > Storage > Advanced storage settings >
   Disks & volumes > Create dev drive. It needs at least 50 GB. Use a VHDX if there is
   no unallocated space; a partition is slightly faster. It cannot be C:.
4. Check that it is trusted and that performance mode applies:
   `fsutil devdrv query D:`. Performance mode is a Defender-only feature: with
   third-party antivirus it is not applied.
5. Put the package caches there first. These are low risk and nothing references their paths:
   ```powershell
   setx npm_config_cache D:\packages\npm
   setx UV_CACHE_DIR D:\packages\uv
   setx PIP_CACHE_DIR D:\packages\pip
   ```
6. Move repositories to D: one at a time, on purpose. A move changes paths in
   Engram project keys, local MCP scopes (`~/.claude.json`), git worktrees and
   CLAUDE.md files. Start with new projects.
7. Run the measurement with `-Label defender-devdrive`.

Process exclusions (`Add-MpPreference -ExclusionProcess node.exe`) are the
fallback, not the plan. Microsoft says performance mode gives significantly
better protection than exclusions, because excluded processes are not scanned at all.

## Step 4: session hygiene (permanent)

- At most 3-4 Claude Code sessions open at once. Each one starts its own MCP servers.
- Close sessions that are done instead of leaving them open for days.
- Heavy MCP servers are project-scoped (`claude mcp add-json <name> '<json>' -s local`
  from the project folder), never user-scoped. Blender lives only in ATLAS and mcp-blender.

Sources: learn.microsoft.com/windows/dev-drive (updated 2026-06-01),
learn.microsoft.com/defender-endpoint/microsoft-defender-endpoint-antivirus-performance-mode
(updated 2026-09-15), Claude Code issues on Windows Bash degradation (2026).
