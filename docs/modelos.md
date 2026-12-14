# Modelos — el único lugar donde se cambia el mapeo

El harness original de Claude Code elegía modelo por rol con tres alias (`opus`, `sonnet`, `haiku`).
OpenCode no tiene alias: cada agente, orden y plugin nombra un `provider/model` concreto. Este archivo
es el mapa; si cambias un modelo, cámbialo aquí y en los archivos de la columna "dónde se fija".

## Mapa vigente

| Rol | Alias viejo | Modelo en OpenCode | Dónde se fija |
| --- | --- | --- | --- |
| Planificar, orquestar, juzgar, diseñar | `opus` | `opencode/big-pickle` | `opencode.jsonc` (`model`), `agents/jd-judge-a.md`, `agents/jd-judge-b.md`, `agents/sdd-propose.md`, `agents/sdd-design.md`, `agents/task-high.md`, constante `PLAN_MODEL` en `plugins/harness/index.js` |
| Implementar, escribir spec/tareas, verificar | `sonnet` | `opencode/deepseek-v4.1-flash-free` | `agents/sdd-explore.md`, `agents/sdd-spec.md`, `agents/sdd-tasks.md`, `agents/sdd-apply.md`, `agents/sdd-verify.md`, `agents/sdd-init.md`, `agents/jd-fix-agent.md`, `agents/task-medium.md`, constante `IMPL_MODEL` en `plugins/harness/index.js` |
| Trabajo mecánico, copiar y cerrar | `haiku` | `opencode/nemotron-3.5-lightning-free` | `agents/sdd-archive.md`, `agents/sdd-onboard.md`, `agents/task-low.md` |

La tabla de fases de `instructions/sdd-orchestration.md` conserva los alias viejos a propósito: expresa
la intención ("esto necesita juicio" = `opus`) y este archivo la traduce a un modelo real.

## Reglas

- Un subagente implementador se despacha siempre con `model` explícito y nunca con el modelo de
  planificación. El plugin `harness` lo bloquea en `execute.before`.
- Una revisión corre en el modelo de planificación.
- Los modelos disponibles dependen del plan de la cuenta. Antes de dar un modelo por bueno:

  ```
  opencode models
  ```

  Si un modelo del mapa no aparece, usa el de planificación y dilo; no inventes un ID.
- No se pone `model` en las órdenes `sdd-*`: heredan el de la sesión, que es el de planificación.
