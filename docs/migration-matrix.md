# Matriz de migración — Claude Code (modo clásico) → OpenCode

Fuente: `~/.claude` (repo `claude-config`). Destino: este repo, que se instala como
`~/.config/opencode`. Ragnar/Hermes queda fuera por decisión del dueño.

Leyenda: **Tal cual** = copiado sin cambios funcionales · **Adaptado** = mismo comportamiento con la
API de OpenCode · **No aplica** = la pieza no existe en OpenCode, con el reemplazo o el motivo.

## 1. Instrucciones y persona

| Pieza original | Destino | Estado |
| --- | --- | --- |
| `CLAUDE.md` (instrucciones globales) | `AGENTS.md` | Adaptado: mismos hábitos y reglas, sin las secciones que eran de Ragnar; worktrees pasan a las herramientas `worktree_create`/`worktree_remove` de OpenCode |
| `output-styles/gentleman.md` | `instructions/persona-gentleman.md` | Adaptado: la persona se carga como instrucción (`instructions` en `opencode.jsonc`), no como *output style* |
| `docs/planning-and-execution.md` | `instructions/planning-and-execution.md` | Adaptado: compuertas, ruteo y flujo idénticos; cambian los nombres de herramientas y dónde viven las reglas |
| `docs/sdd-orchestration.md` | `instructions/sdd-orchestration.md` | Adaptado: `Agent`/`Task` → `subagent`, resolución de alias de modelo → `docs/modelos.md` |
| `docs/contrato-implementador.md` | `instructions/contrato-implementador.md` | Tal cual |
| `docs/contrato-arreglo.md` | `instructions/contrato-arreglo.md` | Tal cual |
| `docs/fallas-recurrentes.md` | `instructions/fallas-recurrentes.md` | Tal cual |
| `rules/tests.md` | `rules/tests.md` | Adaptado: sin `paths:` (OpenCode no tiene reglas por ruta); el alcance va escrito en la primera línea |
| `rules/ui-verification.md` | `rules/ui-verification.md` | Adaptado: MCP de navegador `playwright`/`chrome-devtools`; fuera `claude-in-chrome` y `.claude/launch.json` |
| `rules/risk-bearing-code.md` | `rules/risk-bearing-code.md` | Adaptado: sin `paths:` |
| `rules/orchestrator-context.md` | `rules/orchestrator-context.md` | Adaptado: sin `paths:`; `/clear` → sesión nueva, `/compact` → compactación automática |
| `themes/gentleman.json` | `docs/archive/gentleman-theme.claude.json` | No aplica: OpenCode usa sus propios temas (`cli.json`) |

## 2. Agentes (16)

Todos están en `agents/` con `mode: subagent` y `model: provider/model`.

| Agente | Estado |
| --- | --- |
| `jd-fix-agent`, `jd-judge-a`, `jd-judge-b` | Adaptado: `model` mapeado; los jueces además tienen `permissions: edit deny` (eran de solo lectura por lista de `tools`) |
| `sdd-apply`, `sdd-archive`, `sdd-design`, `sdd-explore`, `sdd-init`, `sdd-onboard`, `sdd-propose`, `sdd-spec`, `sdd-tasks`, `sdd-verify` | Adaptado: `model` mapeado; `sdd-explore` con `edit deny` |
| `task-high`, `task-medium`, `task-low` | Adaptado: son los niveles de razonamiento; `model` según el rol en `docs/modelos.md` |

Las listas `tools:` del frontmatter original se traducen a `permissions` (lo único que OpenCode aplica).
El detalle de modelo por rol está en `docs/modelos.md`.

## 3. Órdenes (17)

Viven en `commands/`. Se quitaron `argument-hint` y `model: opus` (OpenCode no los usa) y se mapearon
las rutas `~/.claude/...` → `~/.config/opencode/...`.

| Orden | Estado |
| --- | --- |
| `plan-fases.md`, `fase.md` (era `clasico-fase.md`) | Adaptado: despacho por `subagent` con modelo explícito; `$ARGUMENTS` se conserva |
| `sdd-init`, `sdd-new`, `sdd-explore`, `sdd-apply`, `sdd-verify`, `sdd-archive`, `sdd-continue`, `sdd-ff`, `sdd-status`, `sdd-onboard` | Tal cual, con rutas corregidas |
| `revisor` (skill), `judgment-day` (skill) | Sin orden propia: se invocan como skill |
| `limpiar-worktrees.md` | Adaptado: usa las herramientas `worktree_list`/`worktree_remove` en vez del registro de Ragnar (`scripts/worktrees.js`) |
| `config-audit.md` | Adaptado: audita `~/.config/opencode` (este repo) contra lo instalado, no `.claude` |
| `auditoria-dia.md` | Adaptado: `opencode stats` + `scripts/telemetry-summary.mjs` reemplazan `session-audit.py` (leía transcripts de Claude Code) |
| `engram-push.md` | Adaptado: rutas a `~/.config/opencode/scripts/engram-sync.js` |
| `costo.md` | Tal cual, con rutas corregidas |
| `harness.md` | No aplica: cambiaba de modo clásico ↔ Hermes; este repo es solo clásico |
| `ragnar-fase.md`, `ragnar-semanal.md` | Fuera de alcance (Ragnar) |

## 4. Skills (30)

Copiadas enteras a `skills/<id>/SKILL.md`, siguiendo los junctions a `E:\Proyectos\claude-skills\`
(`laboratorio`, `modo-sueno`, `pausa-segura`, `publicar-en-google`, `relevo`, `revisor`,
`security-hardening`). `skills/synced` (estado de runtime, 938 archivos) no se migra.

El contenido interno de las skills se deja tal cual: algunas mencionan `~/.claude` en prosa o en sus
propios README, lo que no afecta el descubrimiento ni la ejecución en OpenCode.

| Grupo | Skills |
| --- | --- |
| Flujo de trabajo | `judgment-day`, `branch-pr`, `chained-pr`, `work-unit-commits`, `cognitive-doc-design`, `comment-writer`, `issue-creation`, `go-testing` |
| SDD | `sdd-init`, `sdd-propose`, `sdd-spec`, `sdd-design`, `sdd-tasks`, `sdd-apply`, `sdd-verify`, `sdd-archive`, `sdd-explore`, `sdd-onboard` |
| Harness propio | `revisor`, `laboratorio`, `skill-creator`, `skill-improver`, `skill-registry`, `pausa-segura`, `relevo`, `modo-sueno`, `security-hardening`, `publicar-en-google`, `ui-ux-pro-max` |
| Compartidas | `_shared/` (resolver de skills, contratos) |

Skills que el flujo nombra y que **no** vienen de `claude-config`, sino del plugin `superpowers`:
`brainstorming`, `test-driven-development`, `systematic-debugging`, `dispatching-parallel-agents`,
`receiving-code-review`, `verification-before-completion`. Se instalan como plugin
(`plugins` en `opencode.jsonc`, pin `v7.0.2`).

## 5. Hooks → plugins

El harness original tenía 7 eventos de hook y ~20 scripts. OpenCode expone `session.hook`
(`prompt`, `context`, `compaction`, `generate`), `tool.hook` (`execute.before`/`execute.after`),
`shell.hook`, `permission.hook` y eventos. No hay `SessionStart`, `SessionEnd` ni `Stop`.

| Hook original | Evento | Estado |
| --- | --- | --- |
| `routing-map.js` | `SessionStart` | **Adaptado** en `plugins/harness/index.js`: inyecta el patrón de trabajo en `context` y `compaction` (sobrevive a la compactación) |
| Idioma (inline en `UserPromptSubmit`) | `UserPromptSubmit` | **Adaptado**: la directiva de idioma va dentro del patrón inyectado |
| `auto-recall.js` | `UserPromptSubmit` | **Adaptado**: el mismo script corre desde el plugin y su texto entra al prompt de sistema; el estado va a `~/.config/opencode/state` (`HARNESS_RECALL=0` lo apaga) |
| `agent-model-guard.js` | `PreToolUse` | **Adaptado** en `execute.before`: implementador con `model` explícito, nunca el de planificación, revisión en el de planificación |
| `fix-round-rules.js` | `PreToolUse` | **Adaptado**: un despacho de arreglo exige `Contrato:`, `## Must keep working` y `Plan revisado: aprobado` |
| `full-suite-guard.js` | `PreToolUse(Bash)` | **Adaptado**: bloquea la suite completa (`HARNESS_FULL_SUITE_OK=1` la permite) |
| `worktree-guard.js` | `PreToolUse(Bash)` | **Adaptado**: bloquea `git worktree add/remove --force/prune`; además es permiso `shell` deny |
| `track.js` | `PostToolUse` | **Parcial**: la telemetría por llamada vive en `state/telemetry.jsonl` (la lee `scripts/telemetry-summary.mjs`); los archivos `.edits/.ui/.browser` no se replican |
| `stop-gate.js` + `context-guard.js` | `Stop` | **No aplica**: OpenCode no tiene hook de fin de turno. La compuerta de UI queda como regla (`rules/ui-verification.md`) y como HARD GATE 2 inyectado |
| `engram-sync-start.js` / `-end.js` | `SessionStart`/`SessionEnd` | **No aplica** como hook: se corre a mano con `/engram-push` (y `scripts/engram-sync.js pull` al empezar) |
| `harness-mode.js`, `panel.js` | varios | **No aplica**: elegir modo y pintar estado del harness es de Claude Code; este repo es solo clásico |
| `relevo-hook.js`, `modo-sueno-hook.js` (de las skills) | varios | **No aplica**: dependen de payloads y del transcript de Claude Code. Las skills se pueden invocar a mano (`/relevo`, `/modo-sueno`) |
| `PermissionRequest` (modo sueño) | `PermissionRequest` | **No aplica**: el equivalente de OpenCode es `permission.hook("evaluate")`, pero la lógica de la skill espera el payload de Claude Code |
| `skill-registry refresh` (CLI) | `SessionStart` | **No aplica**: era del CLI `gentle-ai`; en OpenCode la skill `skill-registry` se corre a mano cuando cambian las skills |

Los originales quedan en `legacy/hooks/` (paridad y consulta) y sus tests en `legacy/tests/`.

## 6. Lo que no viene de `claude-config`

| Pieza | Cómo se resuelve |
| --- | --- |
| MCP `engram` | `mcp.servers.engram` en `opencode.jsonc` con el binario local |
| MCP `context7` | `mcp.servers.context7` (npx, versión pinneada) |
| MCP `playwright`, `chrome-devtools` | `mcp.servers.*`; reemplazan a `claude-in-chrome` para verificar UI |
| Plugin `superpowers` | `plugins` con pin de versión |
| `statusLine`, `themes`, `output-styles` | No aplica: son piezas de la UI de Claude Code |

## 7. Verificación de esta migración

```powershell
node --test tests/plugin.test.mjs     # 6/6: guardas del plugin
opencode debug config                 # configuración viva
opencode debug agents                 # agentes descubiertos
```
