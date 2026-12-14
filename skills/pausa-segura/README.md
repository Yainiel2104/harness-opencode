# pausa-segura

Pausa la sesión de Claude Code en un punto seguro, sin perder trabajo:

1. Deja de empezar trabajo nuevo.
2. Espera a que terminen agentes y operaciones que no se deben cortar (migraciones, instalaciones, git, despliegues).
3. Guarda el progreso: `.claude/pausa/ESTADO.md` + commit `chore(wip):` (sin push; en rama `wip/pausa-*` si estás en `main`/`master`, o en el mismo HEAD detached de un worktree).
4. Detiene solo los procesos y contenedores que levantó la sesión (`docker compose stop -t 60`, nunca `down -v` ni `prune`).
5. Verifica y deja un resumen.

## Uso

| Comando | Qué hace |
|---------|----------|
| `/pausa-segura` | Pausa la sesión |
| `/pausa-segura retomar` | Lee el estado, levanta el entorno, deshace el commit WIP conservando los cambios y sigue con el siguiente paso |

## Instalación en Claude Code (Windows, PowerShell)

```powershell
git clone https://github.com/Yainiel2104/claude-skills.git $HOME\claude-skills
New-Item -ItemType Directory -Force $HOME\.claude\skills | Out-Null
Copy-Item -Recurse -Force $HOME\claude-skills\pausa-segura $HOME\.claude\skills\
```

Abre una sesión nueva de Claude Code y escribe `/pausa-segura` para comprobar que aparece.

### Opción: que se actualice con `git pull`

En vez de copiar, crea un enlace simbólico (PowerShell como administrador o con el modo desarrollador de Windows activado):

```powershell
New-Item -ItemType SymbolicLink -Path $HOME\.claude\skills\pausa-segura -Target $HOME\claude-skills\pausa-segura
```

### Opción: que Claude nunca la active por su cuenta

Añade esta línea al encabezado (frontmatter) de `SKILL.md` en tu copia local, debajo de `description`:

```yaml
disable-model-invocation: true
```

No está puesta en el repo porque claude.ai rechaza esa clave al subir la skill. Si usas el enlace simbólico, el cambio afectaría al repo: en ese caso es mejor copiar la carpeta.
