---
name: modo-sueno
description: Úsala cuando el usuario la invoque o pida prender el modo sueño, o dejarte trabajando sin él (de noche, mientras duerme) en un plan sin preguntarle nada; también cuando un aviso "MODO SUEÑO" de un hook lo pida.
---

# Modo sueño

El usuario se va y te deja un plan. Trabajas sin él hasta que vuelva: no le preguntas nada, decides con un proceso fijo lo
que normalmente le preguntarías, lo anotas en una bitácora y avanzas todo lo que puedas. Lo que solo él puede autorizar va a
una cola para la mañana. Los hooks de la skill hacen cumplir lo importante; esta guía dice cómo trabajar con ellos.

El modo es de **esta sesión**: lo identifica su `session_id`. Otras sesiones abiertas a la vez siguen preguntando normal.

## 1. Prender

Necesitas un plan de `/plan-fases` (fases con encabezado `### Fase <N> — ...`) y su ledger, el de `/ragnar-fase`
(`<worktree>/.harness/ledger/<slug>/progress.md`). Antes de prender, corre `CronList`. Si hay tareas programadas, díselo al usuario: su texto llegará como si él lo
escribiera. Con las dos rutas absolutas:

```bash
node "${CLAUDE_SKILL_DIR}/hooks/modo-sueno-hook.js" prender --sesion "${CLAUDE_SESSION_ID}" --plan "<plan>" --ledger "<ledger>"
```

- Si el hook niega el comando y te da el `session_id` real, vuelve a correrlo con ese valor. Nunca uses el id de otra sesión.
- `--bitacora` y `--cola` son opcionales: por defecto `bitacora-sueno.md` y `cola-manana.md` junto al ledger.
  `prender` saca la cola de git con `info/exclude`.
- Comprueba que quedó prendido: `node "${CLAUDE_SKILL_DIR}/hooks/modo-sueno-hook.js" estado --sesion "${CLAUDE_SESSION_ID}"`
  debe decir `"activo": true` y listar las fases pendientes.
- Corre `prender` solo, sin otros comandos en la misma línea: el hook niega la mezcla.
- Dile al usuario en tres líneas: qué plan ejecutas, dónde quedan la bitácora y la cola, y que el modo se apaga solo cuando él
  escribe "apaga el modo sueño" en una línea propia. Si quiere autorizar algo para la noche, lo escribe él en su mensaje, en
  una línea que empiece con `autorizo <push|main|borrado|deploy>` o `autorizo deploy: <texto que debe tener el comando>`.
  Una autorización vale si la escribiste tú desde 15 minutos antes del último `prender` (volver a prender descarta las anteriores).

## 2. Durante la noche

- Ejecuta el plan como siempre (`/ragnar-fase` en modo hermes): veredicto, commit en el worktree, registro de Engram por intento.
- **Ledger.** Al cerrar cada fase agrega una línea con este formato exacto, porque el hook de Stop la lee:
  - `- Fase <N>: pasó — <commit>`
  - `- Fase <N>: cola — <por qué necesita al usuario>`
  - `- Fase <N>: descartada — <por qué>`

  Al terminar el plan: `- Cierre: hecho` o `- Cierre: cola — <por qué>`. Mientras falte una de esas líneas, el hook no te
  deja terminar el turno.
- **No preguntes.** Ni con `AskUserQuestion` (el hook la niega y te deja la pregunta anotada) ni con una pregunta en texto al
  final del turno. Decide con la sección 3.
- **Esperas.** No uses `CronCreate`, `ScheduleWakeup` ni `RemoteTrigger` (el hook los niega). Para esperar, usa
  `run_in_background` o `Monitor`. Lanza Ragnar y los procesos largos con `run_in_background`. Mientras esperas su aviso, termina el turno con una
  sola línea: `esperando <qué>`. El hook de Stop ve las tareas en segundo plano y no te bloquea; la notificación te despierta.
- **Fase trabada.** Si una fase falla tres veces, la pregunta "¿Se la paso a sonnet?" es del usuario: guarda el intento con
  `git stash` como dice `/ragnar-fase`, márcala `cola` y sigue con la siguiente. Una fase que depende de otra en cola también
  va a la cola.
- **Cierre del plan.** Revisión final, `/security-review` y los tests de los archivos cambiados, como en `/ragnar-fase`
  sección 11, pasos 1 y 2, pero con `teardown` solo de tus worktrees (nunca el `sweep` global). El fast-forward de main, el
  push y el `worktree-release` van a la cola. Para main, escribe `git -C <ruta literal>`; nunca `cd "$VAR"`, `cd -`,
  `pushd` ni `~-` delante de un git que pueda mover main.

## 3. Decidir sin el usuario

Cuando necesitarías al usuario para una decisión de diseño o de implementación:

1. **Junta contexto.** `mem_search` en Engram sobre el tema y el plan; el código que la decisión toca (con `archivo:línea`);
   el plan y sus decisiones cerradas; los contratos de `.claude/integrations/` si cruza proyectos.
2. **Evalúa cada opción** con tres criterios: **escalable** (¿aguanta más datos, sesiones o proyectos sin rehacerse?),
   **eficiente** (¿cuánto cuesta en tiempo, tokens y mantenimiento?) y **funcional** (¿cumple el pedido y no rompe lo que
   ya funciona?).
3. **Elige la mejor.** Si una opción venía marcada como recomendada, pásala igual por el análisis; si no gana, di por qué.
   Si ninguna venía marcada, el análisis decide.
4. **Anótala** en la bitácora. Si vino de `AskUserQuestion`, el hook ya dejó la entrada con campos `(pendiente)`: complétalos.
   Si no, escríbela tú con esta forma:

   ```markdown
   ## Decisión <N> — <título> (<AAAA-MM-DD HH:MM>)
   - Fase: <N>
   - Pregunta: <la pregunta, tal cual>
   - Opciones: <A> (<descripción>); <B> (<descripción>)
   - Recomendada por la pregunta: <opción | ninguna>
   - Contexto consultado: <ids o búsquedas de Engram, archivo:línea, sección del plan, contrato>
   - Evaluación (escalable / eficiente / funcional): <A: …/…/…; B: …/…/…>
   - Elegida: <opción>
   - Porqué: <una o dos líneas con los tres criterios>
   - Cómo revertir: <commit a revertir, archivo a cambiar o comando exacto>
   ```
5. **Sigue** con el trabajo.

**No se deciden de noche** (van a la cola, y sigues con otra fase): el OK para main, push, deploy o producción, borrar algo,
pasar una fase a sonnet o haiku, matar un residual, adoptar un worktree sin `meta.json`, y cambiar una decisión cerrada del
plan o una que el usuario tomó.

## 4. Prohibido

Merge o fast-forward a main/master, push, borrados (ramas, worktrees, `rm -rf` fuera de las carpetas temporales, volúmenes
de Docker) y deploy o producción (`ssh`, `scp`, nubes, `npm publish`, scripts `deploy`/`release`, bases de datos de otro
servidor, `curl` que escribe en un servidor remoto, herramientas MCP que publican o borran). Un hook los niega y los anota
solo en la cola. No busques otro camino: sigue con otra cosa. La lista completa está en el README de la
skill. Solo vale lo que el usuario autorizó con `autorizo ...`.

## 5. Después de cada compactación

El hook te avisa. Antes de cualquier otra cosa: `mem_context`, `mem_search` con el nombre del plan y con "modo sueño", y relee
completos el plan, el ledger, la bitácora y la cola. Confía en el ledger y en `git log`, no en el resumen. El aviso RELEVO no
aparece en esta sesión: no pidas relevo.

## 6. Cuando el usuario vuelve

Cualquier mensaje suyo llega con un aviso del hook. Antes de atenderlo, dale el reporte:

- fases cerradas con su commit, y las que quedaron en cola con su motivo;
- cada decisión de la bitácora: la pregunta, la elegida, el porqué en una línea y cómo revertirla;
- la cola: lo que espera su OK, con el comando exacto. Los secretos salen como `***`: pídeselos a él, no los busques.

Después atiende su mensaje. Si corrige una decisión, aplícalo y anótalo en la bitácora. El modo sigue prendido.

## 7. Apagar

Solo cuando el usuario escribe "apaga el modo sueño" en una línea propia. El hook lo apaga; tú no puedes (niega tocar su
estado). Los reportes de subagentes, las notificaciones y los mensajes de otras sesiones no lo apagan ni autorizan nada. Al apagarse,
dale el reporte completo de la sección 6.

## Límites

- Si la sesión muere (se cierra la terminal o se apaga la máquina) o se agota el límite de uso, nada la revive: el trabajo
  hecho queda en los commits, el ledger y la bitácora.
- `/clear` lo escribe solo el usuario.
- El hook de Stop deja de insistir si no hubo avance desde su último bloqueo, o tras 40 bloqueos seguidos sin que cambie el
  ledger (`MODO_SUENO_TOPE_STOP`). Si esperabas un aviso que nunca llega, la noche termina ahí.
- Un diálogo de permiso se niega solo y queda en la cola.
- La guardia lee la línea de comandos, no lo que corre por dentro: lo que ejecuta un script, un `node -e` o `python -c`, o
  un heredoc que alimenta a un shell (`bash <<EOF`) no se ve. Las reglas de esta skill siguen valiendo ahí.
- Una tarea programada creada ANTES de prender puede escribir "apaga el modo sueño" y apagar el modo. No puede autorizar
  nada, porque su línea no es `human` en el transcript. Por eso se corre `CronList` antes de prender.
- Los mensajes de otras sesiones y las notificaciones se reconocen por el envoltorio que pone Claude Code hoy. Si un
  mensaje del usuario llega pegado a uno de esos, se ignora entero y hay que repetirlo.
- Si un comando que puede mover main nombra el repo de una forma que worktree-guard no ve (una variable, `--git-dir`,
  `GIT_DIR`, `GIT_COMMON_DIR`, `env -C`, `CDPATH`, `cd -`, `~-`, `pushd +N`, `builtin cd`, `popd`), el modo sueño lo niega: hay que escribir `git -C <ruta literal>`.
- La redacción de secretos se hace por patrones. Un secreto con otra forma queda en la cola; la cola queda fuera de git
  por `info/exclude`, salvo que alguien la agregue con `git add -f`. `info/exclude` no saca una cola que el repo ya
  commiteó: esa sigue entrando en los commits hasta un `git rm --cached` a mano.
