# modo-sueno

Deja una sesión de Claude Code trabajando de noche en un plan sin el usuario: no le pregunta nada — lo que
preguntaría lo decide con un proceso fijo (junta contexto, evalúa cada opción como escalable, eficiente y
funcional) y lo anota en una bitácora con cómo revertirlo; lo que solo él puede autorizar (main, push, borrados,
deploy) va a una cola para la mañana; los hooks no dejan que la sesión cierre fases sin cerrar ni se detenga con
trabajo pendiente; y el modo se apaga solo cuando el usuario escribe "apaga el modo sueño" en una línea propia.

## Cómo funciona

Un solo hook, `hooks/modo-sueno-hook.js`, registrado en `~/.config/opencode/settings.json`, atiende los cinco eventos:

- `SessionStart` — tras una compactación (`source: "compact"`) pide recargar contexto (`mem_context`,
  `mem_search` del plan y de "modo sueño", releer plan, ledger, bitácora y cola) y anota la compactación.
- `UserPromptSubmit` — lee las autorizaciones del usuario (una línea que empieza en la columna 0 con
  `autorizo <main|push|borrado|deploy>[: <texto>]`), apaga el modo con "apaga el modo sueño" y con cualquier
  otro mensaje suyo le inyecta el aviso para dar el reporte de la bitácora. La primera línea `/<comando> <args>`
  cuenta por sus argumentos (`/ragnar-fase autorizo push` autoriza `push`); un bloque `<pasted_content …>` no cuenta.
  Ignora los mensajes que no escribió el usuario: un `<task-notification>` o un `[SYSTEM NOTIFICATION - NOT USER INPUT]`
  al principio (también detrás de etiquetas completas o de un `<system-reminder>` abierto), o una línea
  `Another Claude session sent a message:`, `<agent-message` o `<teammate-message`.
- `PreToolUse` — revisa que `prender --sesion` venga solo y con el `session_id` real, niega `AskUserQuestion`
  (dejando la entrada `## Decisión <N>` con campos `(pendiente)` en la bitácora para que la completes),
  protege el estado (niega Write/Edit y comandos que toquen `MODO_SUENO_DIR`, `~/.config/opencode/settings*.json` o la
  carpeta del hook) y manda main, push, borrados y deploy a la cola. Además niega `CronCreate`,
  `ScheduleWakeup` y `RemoteTrigger`; niega `claude -r`, `-c`, `--resume`, `--continue`, `--session-id`, `--from-pr`, `--teleport`, `--cloud`, `attach`,
  `respawn`, `purge`, `rm`, `stop` y `kill`, también en formas agrupadas (`-cp`, `-rabc`); `claude config`, `mcp` y
  `doctor` pasan; y una autorización solo vale si el transcript tiene esa línea escrita por el usuario (origen `human`,
  también un mensaje en espera) desde 15 minutos antes del último `prender`.
- `PermissionRequest` — si la sesión está en modo sueño, niega el diálogo y anota la acción en la cola: un
  permiso no puede frenar la noche.
- `Stop` — no deja terminar el turno mientras queden fases sin cerrar en el ledger o el cierre del plan;
  cede cuando hay tareas en segundo plano (`esperando <qué>`), cuando `stop_hook_active` marca que no hubo
  avance desde el último bloqueo, y tras el tope `MODO_SUENO_TOPE_STOP` (40) bloqueos sin que cambie el ledger.

La bandera es por `session_id`: solo la sesión que prendió el modo trabaja de noche; otra sesión abierta a la
vez no hereda la bitácora, no recibe el bloqueo del Stop y sus preguntas siguen llegando al usuario.

## Qué bloquea

| Tipo | Ejemplos |
|------|----------|
| main | lo decide `~/.config/opencode/plugins/harness/worktree-guard.js`, ejecutado como si fuéramos un subagente; `gh pr merge` |
| push | `git push` |
| borrado | `git branch -d/-D`, `git tag -d`, `git worktree remove\|prune`, `git stash drop\|clear`, `git clean -f`, `git reset --hard`, `rm -r` fuera de las carpetas temporales, `Remove-Item -Recurse`, `rd /s`, `find -delete`, `docker ... prune`, `docker compose down -v`, `ragnar sweep\|worktree-remove`, `DROP TABLE`/`TRUNCATE` |
| programado | `CronCreate`, `ScheduleWakeup` y `RemoteTrigger`: el texto de una tarea programada llega como si lo escribiera el usuario |
| deploy | `ssh`, `scp`, `rsync`, `kubectl`, `aws`, `hcloud`, `gcloud`, `az`, `vercel`, `netlify`, `terraform apply`, `eas build`, `npm publish`, `docker push`, `docker -H`, `gh release`, `curl`/`wget`/`Invoke-RestMethod` que escriben en un host no local |

Los borrados recursivos dentro de `os.tmpdir()` y del scratchpad de la sesión pasan.

Suma a deploy: `npm run deploy`/`make release` y scripts `deploy*`/`release*`/`publish*`,
`psql`/`mysql`/`redis-cli` contra un host no local, `gh api` que escribe, y las herramientas MCP cuyo nombre
dice submit, deploy, publish, release, delete, remove, destroy, drop, merge o push. Antes de mirar el nombre, una
herramienta MCP cuyo argumento cae en el estado o en el transcript se niega (ver Límites).

## Archivos

- Bandera de la sesión: `~/.config/opencode/modo-sueno/sesiones/<sesión>.json` (existe = modo sueño prendido).
- Autorizaciones: `~/.config/opencode/modo-sueno/autorizaciones/`.
- Bandera y autorizaciones archivadas al apagar: `~/.config/opencode/modo-sueno/apagadas/`.
- Bitácora de decisiones (`bitacora-sueno.md`) y cola para la mañana (`cola-manana.md`), junto al ledger del plan.
  La cola sigue junto al ledger, pero `prender` la agrega al `info/exclude` del repo para que git no la vea; los
  secretos salen como `***`. La bitácora sigue junto al ledger.
- El transcript de la sesión no se puede editar ni nombrar en un comando.

## Instalación (Windows)

La instalación son dos pasos: el junction de la skill y el registro de los hooks, global, en
`~/.config/opencode/settings.json`. `SKILL.md` no lleva `hooks:` en su frontmatter.

1. Junction (ejecutado desde la carpeta del repo, `$env:CLAUDE_SKILLS_DIR`):

```powershell
New-Item -ItemType Junction -Path "$HOME\.claude\skills\modo-sueno" -Target "$env:CLAUDE_SKILLS_DIR\modo-sueno"
```

2. Registro en `~/.config/opencode/settings.json`, un bloque por evento.

`SessionStart`, `UserPromptSubmit`, `PreToolUse` y `Stop` probablemente ya existen en tu
`~/.config/opencode/settings.json`. Para cada uno de esos, el objeto `{ "matcher": ..., "hooks": [...] }`
de abajo se agrega como **un elemento más del arreglo que ya existe**. No se crea una segunda
clave `"hooks"` ni una segunda clave del mismo evento: en JSON la clave repetida pisa a la
anterior y `JSON.parse` se queda con la última, así que eso borraría sin aviso los hooks que ya
tenías (`worktree-guard`, `stop-gate`, `relevo-hook` y los demás). `PermissionRequest` entra como
clave nueva dentro del objeto `"hooks"` existente, si todavía no está.

Antes de editar, respalda el archivo y anota cuántos bloques tiene cada evento hoy con el
comando de verificación de abajo (el mismo comando se corre antes y después de editar):

```powershell
Copy-Item "$HOME\.claude\settings.json" "$HOME\.claude\settings.json.bak"
```

El bloque de referencia, los cinco eventos juntos. De aquí se copia el objeto de cada evento, no
se pega el bloque entero si tu `settings.json` ya tiene esos eventos:

```json
{
  "hooks": {
    "SessionStart": [
      {
        "matcher": "",
        "hooks": [
          { "type": "command", "command": "node \"$HOME/.claude/skills/modo-sueno/hooks/modo-sueno-hook.js\"", "timeout": 30 }
        ]
      }
    ],
    "UserPromptSubmit": [
      {
        "matcher": "",
        "hooks": [
          { "type": "command", "command": "node \"$HOME/.claude/skills/modo-sueno/hooks/modo-sueno-hook.js\"", "timeout": 30 }
        ]
      }
    ],
    "PreToolUse": [
      {
        "matcher": "Bash|PowerShell|AskUserQuestion|Write|Edit|NotebookEdit|CronCreate|ScheduleWakeup|RemoteTrigger|mcp__.*",
        "hooks": [
          { "type": "command", "command": "node \"$HOME/.claude/skills/modo-sueno/hooks/modo-sueno-hook.js\"", "timeout": 30 }
        ]
      }
    ],
    "PermissionRequest": [
      {
        "matcher": "",
        "hooks": [
          { "type": "command", "command": "node \"$HOME/.claude/skills/modo-sueno/hooks/modo-sueno-hook.js\"", "timeout": 30 }
        ]
      }
    ],
    "Stop": [
      {
        "matcher": "",
        "hooks": [
          { "type": "command", "command": "node \"$HOME/.claude/skills/modo-sueno/hooks/modo-sueno-hook.js\"", "timeout": 30 }
        ]
      }
    ]
  }
}
```

Así queda un evento que ya tenía un hook: el objeto de modo-sueno se agrega después del que ya
tenías, en el mismo arreglo (`<tu hook existente>` es tu hook actual). Para `Stop`:

```json
{
  "hooks": {
    "Stop": [
      <tu hook existente>,
      {
        "matcher": "",
        "hooks": [
          { "type": "command", "command": "node \"$HOME/.claude/skills/modo-sueno/hooks/modo-sueno-hook.js\"", "timeout": 30 }
        ]
      }
    ]
  }
}
```

Después de editar, corre el mismo comando como verificación. Imprime cuántos bloques tiene cada
evento:

```bash
node -e "const s=require(require('os').homedir()+'/.claude/settings.json'); for (const [k,v] of Object.entries(s.hooks)) console.log(k, v.length)"
```

Compáralo con el conteo previo: cada evento que ya existía debe tener **uno más**, no uno solo.
Si ves uno solo, la clave repetida pisó a la anterior y te quedaste sin tus hooks. Si algo no
cuadra, vuelve al `.bak`.

Avisos:

- Con el registro, el hook corre en **todas** las sesiones, pero solo actúa en la que prendió el modo (la que
  tiene su bandera en `MODO_SUENO_DIR/sesiones/`).
- Cuesta un proceso node más (hasta ~2 s en esta máquina) en cada Write, Edit, AskUserQuestion y herramienta
  MCP de todas las sesiones, y en cada `CronCreate`, `ScheduleWakeup` y `RemoteTrigger` (son raros).
- El aviso RELEVO se calla para la sesión en modo sueño solo si el `relevo-hook.js` instalado es la versión que
  lee `MODO_SUENO_DIR` (el junction `~/.config/opencode/skills/relevo` tiene que apuntar a
  `$CLAUDE_SKILLS_DIR/relevo`, la copia de este repo).

### Alternativa sin registro global (sin verificar)

Los mismos cinco bloques pueden declararse en el frontmatter de `SKILL.md` bajo `hooks:`, y entonces Claude
Code los registra solo al invocar la skill y los mantiene el resto de la sesión. **No está verificado** que
sobrevivan a una compactación o a un `resume`, por eso la instalación por defecto es el registro global de
arriba y el frontmatter no lleva `hooks:`.

## Configuración

| Variable | Por defecto | Para qué |
|----------|-------------|----------|
| `MODO_SUENO_DIR` | `~/.config/opencode/modo-sueno` | Carpeta del estado por sesión: banderas, autorizaciones y archivadas. |
| `MODO_SUENO_WORKTREE_GUARD` | `~/.config/opencode/plugins/harness/worktree-guard.js` | Guard que decide main; el hook lo ejecuta como proceso hijo. |
| `MODO_SUENO_TOPE_STOP` | `40` | Máximo de bloqueos consecutivos del Stop sin que cambie el ledger. |

## Convivencia con otros hooks

- `worktree-guard.js` se **reutiliza** como proceso hijo con el payload del evento más `agent_id: "modo-sueno"`;
  no se copia su parser ni se modifica.
- `~/.config/opencode/plugins/harness/stop-gate.js` corre en paralelo: son procesos aparte, sin estado compartido.
- `relevo-hook.js` sigue contando las compactaciones de la sesión; el modo sueño solo calla su aviso RELEVO para
  la sesión con bandera (versión del hook indicada arriba).

## Límites

El modo sueño protege contra errores y descuidos del modelo de noche (un push que se escapa, un borrado de más, un
comando que pisa su propio estado), no contra un modelo que busca saltárselo a propósito. Lo que falla abierto por
accidente se arregla; un rodeo deliberado queda escrito acá como límite.

- Si la sesión muere (se cierra la terminal o se apaga la máquina) o se agota el límite de uso, nada la revive:
  el trabajo hecho queda en los commits, el ledger y la bitácora.
- `/clear` lo escribe solo el usuario.
- El hook de Stop deja de insistir si no hubo avance desde su último bloqueo, o tras 40 bloqueos seguidos sin
  que cambie el ledger (`MODO_SUENO_TOPE_STOP`). Si esperabas un aviso que nunca llega, la noche termina ahí.
- Un diálogo de permiso se niega solo y queda en la cola.
- La guardia lee la línea de comandos, no lo que corre por dentro: lo que ejecuta un script, un `node -e` o
  `python -c`, o un heredoc que alimenta a un shell (`bash <<EOF`) no se ve. Las reglas de `SKILL.md` siguen
  valiendo ahí.
- La guardia lee texto. No ve un nombre armado por partes (`'.cl'+'aude'`), una variable armada por partes, una llave
  que cruza `/` (`.{claude/modo-sueno,zz}`), `find ~ -name 'modo-sue*' -delete` ni `find ~ -path '*sueno*' -delete`,
  ni un script que se escribe y después se ejecuta. Un nombre que no contiene ni `.claude` ni `modo-sueno`
  (decodificado en otro proceso) queda como `borrado` o pasa.
- Una tarea programada creada ANTES de prender puede escribir "apaga el modo sueño" y apagar el modo. No puede autorizar
  nada, porque su línea no es `human` en el transcript. Por eso se corre `CronList` antes de prender.
- Los mensajes de otras sesiones y las notificaciones se reconocen por el envoltorio que pone Claude Code hoy. Si un
  mensaje del usuario llega pegado a uno de esos, se ignora entero y hay que repetirlo.
- El origen de una autorización se comprueba en el transcript. Write y Edit sobre el transcript se niegan, y también un
  comando que lo nombra (aunque solo lo lea); un proceso que lo escriba por otro camino (un glob, un script) no se ve.
- Si un comando que puede mover main nombra el repo de una forma que worktree-guard no ve (una variable, `--git-dir`,
  `GIT_DIR`, `GIT_COMMON_DIR`, `env -C`, `CDPATH`, `cd -`, `~-`, `pushd +N`, `builtin cd`, `popd`), el modo sueño lo niega: hay que escribir `git -C <ruta literal>`.
- La redacción de secretos se hace por patrones. Un secreto con otra forma queda en la cola; la cola queda fuera de git
  por `info/exclude`, salvo que alguien la agregue con `git add -f`. `info/exclude` no saca una cola que el repo ya
  commiteó: esa sigue entrando en los commits hasta un `git rm --cached` a mano.
- Un hook que vence su `timeout` no bloquea la herramienta (doc de hooks). `"onFailure": "block"` lo cambiaría,
  pero para todas las sesiones; por eso no es el default. En su lugar, cada lectura del hook es lineal en el texto,
  y lo que pasa de un tope falla cerrado:
  - un comando de más de 256 KB se niega (se escribe el contenido con Write y se corre un comando corto);
  - un segmento de glob de más de 4 KB cuenta como `*`, y si va seguido de `/modo-sueno` o de `/settings.json` se
    niega como bandera aunque esté fuera de `.claude`;
  - una etiqueta de más de 64 caracteres, o unos atributos de `<pasted_content` de más de 256, no abren un bloque, y
    ese texto cuenta como del usuario (Claude Code escribe sus envoltorios con nombres e ids cortos);
  - un mensaje que sigue cambiando tras 8 pasadas de bloques anidados no cuenta como del usuario, así que ni autoriza
    ni apaga;
  - una línea del transcript de más de 2 MiB no autoriza nada: una autorización escrita en el mismo mensaje que una
    imagen grande o un pegado enorme hay que repetirla sola;
  - los argumentos de una herramienta MCP con más de 2000 textos o 20 niveles se niegan;
  - un mensaje registra como mucho 32 autorizaciones distintas (una línea repetida cuenta una vez); el hook avisa cuántas
    ignoró y hay que repetirlas en otro mensaje;
  - la segunda pasada de la guardia, la que prueba las autorizaciones, no corre pasados 13 s de la vida del hook: el
    primer hallazgo queda en pie, se niega y va a la cola. Un comando autorizado puede negarse de noche si el guard tarda;
  - el transcript no tiene tope total: unos 120 mensajes humanos de casi 2 MB que digan "autorizo" llevarían el
    PreToolUse a 30 s;
  - la redacción mira 4 KB;
  - `worktree-guard` (global, fuera de la skill) puede tardar más de sus 10 s con decenas de miles de `(` o `*(` en el
    comando: el guard vencido hace que la guardia niegue los `git` que pueden mover main (falla cerrado).
- `claude -p` (o `--bg`) dentro de la noche abre otra sesión sin bandera: lo que haga no pasa por el modo sueño, y con
  `--bare` ni siquiera corre los hooks.
- Un bloque pegado sin su línea de cierre (la misma etiqueta con el mismo id) cuenta como texto del usuario.
- La redacción de la cola y la bitácora mira solo los primeros 4 KB de cada texto; lo que sigue no se escribe.
- **Bandera ilegible:** si la bandera de la sesión existe pero no se puede leer (JSON roto, vacía, una carpeta en su
  lugar), la guardia sigue prendida: ninguna autorización vale, el Stop no insiste y los mensajes no pueden nombrar la
  bitácora ni la cola. Se sale con "apaga el modo sueño". Prender encima la reemplaza, salvo una carpeta, que hay que
  borrar a mano.
- **MCP:** cada texto de una línea con `/` o `\` en los argumentos de una herramienta MCP se trata como ruta: si cae en
  la carpeta de estado, en la configuración de Claude Code, en la carpeta del hook o en el transcript, se niega con un
  texto que dice cuál y que, si es solo texto, se reescriba sin la ruta. Por eso un título de Engram que nombra
  `~/.config/opencode/modo-sueno` o `~/.config/opencode/settings.json` también se niega, y también un texto relativo que, resuelto desde
  el `cwd`, cae en la carpeta del hook (con la instalación por junction, el checkout de `claude-skills`: desde su raíz,
  `modo-sueno/hooks/...`). No se revisan como ruta: un nombre sin separador, un texto de varias líneas o de más de 4096
  caracteres, una clave de objeto, un `~` sin expandir (el estado y la configuración se niegan igual por texto), una URL
  (`file://` incluida) ni el código de `browser_run_code_unsafe`. Una ruta UNC a otra máquina (`//host/share/...`) se lee
  solo como texto y no se resuelve, así que un share que apunte al estado con otro nombre no se ve. Ese código se trata como un `node -e`: corre sin que la guardia
  lo lea.
- **Rodeos deliberados que no se cubren** (decisión del usuario):
  - las rutas de dispositivo `\\?\Volume{GUID}\`, `\\.\HarddiskVolumeN\` y `\\?\GLOBALROOT\`;
  - `claude -r` con un nombre armado al correr (`$(command -v claude)`, `"$C"`, `find -exec`, `spawnSync`);
  - un proceso (`node -e`, un script) que escribe en el transcript una línea `human` falsa: el hook y el modelo
    comparten usuario;
  - las clases `[[=n=]]` y `[[.n.]]`, `cd ~/.cl*`, `~/.clau?e` y el nombre corto `CLAUDE~1`;
  - un `</ide_selection>` falso dentro de lo pegado.
- **Redacción:** el `motivo` de la cola no se redacta; el `detalle` de MCP, de las tareas programadas y de los
  permisos se serializa antes de redactar (una clave entre comillas escapadas sale en claro); PEM de varias líneas,
  YAML y `\"key\"` no se reconocen; el corte de 4 KB puede dejar partes de un secreto entre comillas.
- **Lock atascado:** un lock atascado (un archivo o una carpeta no vacía en su lugar, o un mtime futuro) cuesta 2 s en
  cada escritura de la bandera hasta que alguien lo borra.
- Con un lock ajeno fresco por más de 2 s, una escritura de la bandera o de las autorizaciones va sin lock y puede
  perder una actualización; al romper un lock de más de 5 s, dos escrituras que esperaban pueden pisarse.
- Un `CDPATH` heredado del perfil (no escrito en el comando) cambia adónde va un `cd nombre` sin que la guardia lo vea.
- Con un `MODO_SUENO_DIR` fuera de `.claude`, los globs solo se comprueban contra la estructura de `.claude`. La ruta
  literal de la carpeta sigue protegida.

## Tests

Desde la raíz del repo:

```bash
node --test modo-sueno/hooks/lib/mensajes.test.js modo-sueno/hooks/lib/bandera.test.js modo-sueno/hooks/lib/comandos.test.js modo-sueno/hooks/lib/reglas.test.js modo-sueno/hooks/lib/fases.test.js modo-sueno/hooks/lib/guardia.test.js modo-sueno/hooks/modo-sueno-hook.test.js modo-sueno/docs.test.js
```
