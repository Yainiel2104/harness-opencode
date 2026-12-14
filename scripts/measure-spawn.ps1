# Measures process-spawn latency, the cost every hook, Bash call and MCP server pays.
# Baseline on 2026-09-28 was cmd_exit ~133 ms; on 2026-10-20 it was 2417 ms.
# Run before and after each machine change (reboot, AV switch, Dev Drive) and compare.
param([string]$Label = "manual")

function Get-MedianMs([scriptblock]$Block, [int]$Runs) {
  $samples = 1..$Runs | ForEach-Object { (Measure-Command $Block).TotalMilliseconds }
  $sorted = $samples | Sort-Object
  [math]::Round($sorted[[math]::Floor($Runs / 2)])
}

$cmdMs  = Get-MedianMs { & cmd /c exit } 5
$nodeMs = Get-MedianMs { & node -e "process.exit(0)" } 3
$gitMs  = Get-MedianMs { & git --version | Out-Null } 3
$os = Get-CimInstance Win32_OperatingSystem
$uptimeH = [math]::Round(((Get-Date) - $os.LastBootUpTime).TotalHours, 1)
$claudeCount = @(Get-Process claude -ErrorAction SilentlyContinue).Count
$av = (Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct -ErrorAction SilentlyContinue |
  ForEach-Object { $_.displayName }) -join "+"

$line = "{0} label={1} cmd_exit_ms={2} node_ms={3} git_ms={4} uptime_h={5} claude_procs={6} av={7}" -f `
  (Get-Date -Format s), $Label, $cmdMs, $nodeMs, $gitMs, $uptimeH, $claudeCount, $av
$logDir = Join-Path $env:USERPROFILE ".claude\logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
Add-Content -Path (Join-Path $logDir "spawn-bench.log") -Value $line
$line
"Target: cmd_exit_ms under 200. Log: $logDir\spawn-bench.log"
