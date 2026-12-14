# harness-opencode

Mi harness de trabajo, migrado de Claude Code (modo clásico) a OpenCode. El repo **es** el
directorio de configuración global: se instala en `~/.config/opencode`.

```
AGENTS.md            instrucciones globales (lo que en Claude Code era CLAUDE.md)
opencode.jsonc       modelo, permisos, instrucciones, MCP, plugins
instructions/        flujo, contratos, SDD, persona
rules/               reglas cortas que se cargan siempre
agents/              16 subagentes (SDD, judgment-day, niveles de tarea)
commands/            órdenes: /plan-fases, /fase, /sdd-*, /revisor, /limpiar-worktrees…
skills/              30 skills (flujo, harness, publicación, diseño)
plugins/harness/     plugin con las compuertas y la memoria automática
scripts/             engram-sync, main-lock, telemetría
docs/                modelos, matriz de migración, guía de instalación
legacy/              hooks y tests originales de Claude Code (referencia)
```

## Instalar

```powershell
git clone https://github.com/Yainiel2104/harness-opencode.git "$HOME\.config\opencode"
# si el destino ya existía:
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.config\opencode\install.ps1"
```

Después:

```powershell
opencode debug config
opencode debug agents
opencode plugin list
```

Detalle en `docs/instalacion.md`.

## Cómo se trabaja

- Modo clásico: el agente principal planifica, revisa y orquesta; un subagente **nuevo por fase**
  implementa, escribe sus tests y los corre una vez.
- `/plan-fases` escribe el plan en un archivo; `/fase <ruta>` ejecuta una fase; `/revisor` revisa
  el spec o el plan antes de aprobarlo.
- Nada se declara terminado sin evidencia: salida de comando, test que pasa o captura de la UI
  renderizada.
- La memoria (Engram) se consulta antes de rehacer trabajo y se escribe con título real.

El flujo completo, con sus compuertas, está en `instructions/planning-and-execution.md`, y el
plugin lo inyecta en cada sesión: las reglas no dependen de que alguien se acuerde de leerlas.

## Qué se migró y qué no

`docs/migration-matrix.md`, pieza por pieza: instrucciones, agentes, órdenes, skills, hooks y lo
que no tiene equivalente en OpenCode. Ragnar/Hermes queda fuera.

## Modelos

`opencode.jsonc` usa `opencode/big-pickle` para planificar/revisar,
`opencode/deepseek-v4.1-flash-free` para implementar y `opencode/nemotron-3.5-lightning-free` para
trabajo mecánico. El mapa completo y dónde se cambia: `docs/modelos.md`.

## Tests

```powershell
node --test tests/plugin.test.mjs
```
