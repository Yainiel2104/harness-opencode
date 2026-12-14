# Instalación

Copiar este repo a `~/.config/opencode` (o clonarlo ahí). El repo **es** el directorio de
configuración global: la estructura de carpetas es la que OpenCode descubre
(`agents/`, `commands/`, `skills/`, `instructions/`, `plugins/`, `opencode.jsonc`).

## Windows, desde cero

```powershell
git clone https://github.com/Yainiel2104/harness-opencode.git "$HOME\.config\opencode"
winget install engram        # memoria compartida: el binario va a %LOCALAPPDATA%\engram\bin
opencode models              # confirma que los modelos de docs/modelos.md existen en tu plan
```

Si `~/.config/opencode` ya existía (por `cli.json` y `service.json`), no lo borres: instala encima.

```powershell
cd "$HOME\.config\opencode"
powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1
```

`-WhatIfOnly` muestra qué copiaría sin tocar nada. El script no escupe `cli.json` ni `service.json`.

## Actualizar

```powershell
git -C "$HOME\.config\opencode" pull
```

## Verificar

```powershell
opencode debug config    # config viva (revisa `instructions`, MCP y permisos)
opencode debug agents    # 16 subagentes con su modelo
opencode plugin list     # harness (local) + superpowers
```

Después, en una sesión nueva: `/plan-fases` escribe un plan, `/fase <ruta>` ejecuta una fase,
`/revisor` revisa un spec o un plan.

## Dos detalles que cuestan una hora si no se saben

- Las entradas de `instructions` en la configuración **global** se resuelven contra el directorio
  de trabajo, no contra el archivo de configuración. Por eso van ancladas al home
  (`~/.config/opencode/rules/*.md`): con rutas relativas las reglas no llegan al modelo.
  Comprobado con una sesión real.
- OpenCode sigue leyendo `~/.claude/skills` como fuente de compatibilidad, con menos precedencia
  que `~/.config/opencode/skills`. No hace falta vaciar `~/.claude`, pero si una skill existe en
  los dos lados gana la de este repo.

## Qué trae

Ver `docs/migration-matrix.md`: pieza por pieza, qué se migró tal cual, qué se adaptó y qué no
existe en OpenCode.
