---
description: "Audita las sesiones del día contra el patrón de trabajo y reporta qué apretar"
---
Audita qué tan bien se usaron el patrón de trabajo y las herramientas.

CONTEXTO:

- Directorio: !`pwd`
- Estadísticas de OpenCode: !`opencode stats --days ${ARGUMENTS:-1} --full --limit 15`
- Telemetría del harness: !`node "$HOME/.config/opencode/scripts/telemetry-summary.mjs" --days ${ARGUMENTS:-1}`

## Qué significan los números

La columna base es la medición histórica del 2026-08-25, antes de que existieran las compuertas:
3.650 turnos, 33.739 llamadas a herramientas, 11 sesiones. Cada métrica corresponde a una falla
real:

- `tests_per_edit`: 0,086 era una corrida de tests por cada doce ediciones, con Strict TDD declarado.
- `browser_calls`: 0 en 33.739 llamadas, contra 91 quejas de "no se ve / no carga".
- `compactions_per_session` / `manual_compact`: el plan muriendo por resummarización.
- `short_prompt_pct` / `fix_without_dx_pct`: "arreglalo" sin hipótesis cuesta un turno completo.
- `mem_save_per_search`: 10:1 significa memoria que se escribe y nunca se lee.
- `p90_tools_per_turn` / `max_tools_per_turn`: corridas autónomas largas sin punto de control humano.

## Qué hacer

1. Lee la tabla. No la repitas: el usuario puede leer números.
2. Para cada métrica PEOR o estancada en `igual` sobre una base mala, abre la sesión concreta
   (`opencode session list`, `opencode session export <id>`, que devuelve el JSON completo) y encuentra
   el momento exacto: qué sesión, qué turno, qué se estaba construyendo. Una métrica sin ejemplo detrás
   es ruido.
3. Revisa si las compuertas dispararon: el patrón de trabajo inyectado en el prompt de sistema
   (`plugins/harness/index.js`) y el bloqueo del despacho de implementadores sin modelo. Una compuerta
   que nunca disparó cuando debía es un bug del plugin, no un problema de disciplina; di cuál.
4. Revisa `~/.config/opencode/state/telemetry.jsonl`: sesiones con muchas ediciones y ninguna corrida de
   tests ni llamada a un MCP de navegador.
5. Reporta en este orden: qué mejoró de verdad (con el número), qué no y el ejemplo concreto que lo
   prueba, y después como máximo TRES cambios concretos, cada uno un cambio de plugin, de documento o
   de hábito, nombrado exactamente.

No recomiendes nada que no puedas señalar con evidencia. No rellenes con lo que salió bien.
Confusor a revisar antes de culpar al usuario: una sesión que trataba SOBRE este harness infla
`fix_without_dx_pct` y `short_prompt_pct` porque discute arreglos en vez de pedirlos; excluye esas
meta-sesiones y dilo.

Termina con una pregunta: cuál de los tres cambios aplicar primero.
