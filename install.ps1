<#
    Instala este repo en el directorio de configuración global de OpenCode.

    Copia agentes, órdenes, skills, instrucciones, reglas, plugins, scripts, documentación y el
    `opencode.jsonc` sobre $HOME\.config\opencode sin borrar lo que ya existe ahí (en particular
    `cli.json`, `service.json` y el estado de las sesiones). No toca `~/.claude`.

    Uso:
      powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1              # instala en $HOME\.config\opencode
      powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1 -Target D:\otra\config
      powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1 -WhatIfOnly  # solo muestra qué copiaría
#>
[CmdletBinding()]
param(
    [string]$Target = (Join-Path $HOME ".config\opencode"),
    [switch]$WhatIfOnly
)

$ErrorActionPreference = "Stop"
$repo = $PSScriptRoot
$dirs = @("agents", "commands", "skills", "instructions", "rules", "plugins", "scripts", "docs", "mcp")
$files = @("opencode.jsonc", "AGENTS.md", "README.md")

if (-not (Test-Path $Target)) {
    Write-Host "El destino no existe: $Target"
    if (-not $WhatIfOnly) { New-Item -ItemType Directory -Force $Target | Out-Null }
}

Write-Host "Repo:   $repo"
Write-Host "Destino: $Target"
Write-Host ""

foreach ($dir in $dirs) {
    $source = Join-Path $repo $dir
    if (-not (Test-Path $source)) { Write-Host "  salta $dir (no existe en el repo)"; continue }
    Write-Host "  $dir"
    if ($WhatIfOnly) { continue }
    robocopy $source (Join-Path $Target $dir) /E /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "robocopy falló en $dir (código $LASTEXITCODE)" }
}

foreach ($file in $files) {
    $source = Join-Path $repo $file
    if (-not (Test-Path $source)) { continue }
    Write-Host "  $file"
    if (-not $WhatIfOnly) { Copy-Item $source (Join-Path $Target $file) -Force }
}

Write-Host ""
if ($WhatIfOnly) {
    Write-Host "Simulación: no se copió nada."
} else {
    Write-Host "Instalado. Siguiente:"
    Write-Host "  opencode debug config"
    Write-Host "  opencode debug agents"
}
