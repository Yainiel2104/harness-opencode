# relevo

Guarda el estado del trabajo para seguir en una sesión limpia después de `/clear`, sin perder nada.

1. `/relevo` espera a los agentes en curso y escribe un archivo de relevo autocontenido: tarea, frentes abiertos, hecho con evidencia, siguiente paso y reglas vigentes. Además deja un respaldo en Engram.
2. Escribes `/clear` y después `sigue <tema>`.
3. Un hook `UserPromptSubmit` ve ese primer mensaje, busca entre los relevos sin consumir el que coincide con el tema y se lo pasa a la sesión nueva una sola vez. Si no coincide uno solo, le muestra la lista de pendientes y te pregunta cuál retomar; no elige por ti.
4. Si la sesión nueva lee el relevo directo, con `Read` o con un comando de lectura como `cat`, el mismo hook lo sella y le avisa la ruta nueva. La sesión que escribió el relevo puede releerlo sin sellarlo.

El mismo hook cuenta las compactaciones de cada sesión. Desde la 2.ª, le pide al modelo que ejecute `/relevo` por su cuenta. Así no tienes que buscar el momento: solo escribes `/clear` cuando te lo pida.

Claude Code no deja que el modelo ni un hook ejecuten `/clear`, así que ese paso siempre es tuyo.

## Instalación (Windows)

```powershell
New-Item -ItemType Junction -Path "$HOME\.claude\skills\relevo" -Target "$PWD\relevo"
```

Luego agrega el mismo hook a `~/.config/opencode/settings.json`, dentro de `hooks.SessionStart` (cuenta compactaciones), de `hooks.UserPromptSubmit` (retoma por tema) y de `hooks.PostToolUse` con `"matcher": "Read|Write|Bash"` (sella lo que una sesión lee):

```json
{
  "matcher": "",
  "hooks": [
    {
      "type": "command",
      "command": "node \"$HOME/.claude/skills/relevo/hooks/relevo-hook.js\"",
      "timeout": 10
    }
  ]
}
```

## Configuración

| Variable | Por defecto | Qué hace |
|----------|-------------|----------|
| `RELEVO_UMBRAL` | `3` | Compactación desde la que se pide el relevo |
| `RELEVO_DIR` | `~/.config/opencode/relevo` | Dónde se guardan los relevos, los contadores (`contador/`), las marcas de primer mensaje (`primer-prompt/`) y las de autoría (`autor/`) |
| `MODO_SUENO_DIR` | `~/.config/opencode/modo-sueno` | Si existe `sesiones/<sesión>.json` ahí (skill modo-sueno), esa sesión sigue contando compactaciones pero no recibe el aviso RELEVO |

Cada relevo es un archivo `<tema>-<AAAAMMDD-HHMM>.md`. Los relevos no vencen: se quedan pendientes hasta que alguien los reclama con `sigue <tema>` (o con `reclamar` desde la lista). Los ya reclamados terminan en `.consumido.md` (o `.consumido-2.md`, etc., si ese nombre ya existía) y nunca se leen.

## Tests

```bash
node --test relevo/hooks/relevo-hook.test.js
```
