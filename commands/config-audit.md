---
description: "Audita la configuración global de OpenCode contra este repo y reporta diferencias. Solo reporta, nunca arregla."
---
Auditoría del harness: $ARGUMENTS

Compara lo instalado en `~/.config/opencode` con lo que vive en este repositorio. No apliques cambios:
la salida es un reporte.

## 1. Diferencias contra el repo

```
git -C "$HOME/.config/opencode" status --short
git -C "$HOME/.config/opencode" log --oneline -5
```

Si `~/.config/opencode` no es un clon de este repo, dilo y sigue con los chequeos de abajo.

## 2. Inventario

Cuenta y compara contra el repo: skills (`SKILL.md` por carpeta), agentes (`agents/*.md`), órdenes
(`commands/*.md`), instrucciones (`instructions/*.md`, `rules/*.md`) y plugins (`plugins/*/index.js`).
Reporta lo que falte o sobre en la instalación.

## 3. Configuración viva

```
opencode debug config
opencode debug agents
opencode plugin list
```

Revisa que en la configuración viva aparezcan: el modelo por defecto, las instrucciones
(`instructions/persona-gentleman.md`, `rules/*.md`), los MCP (`engram`, `context7`, `playwright`,
`chrome-devtools`), el plugin `harness` y el plugin de skills externas.

## 4. Higiene

- `opencode.jsonc` parsea: sin comentarios rotos ni comas finales inválidas.
- Ningún `settings.json` de Claude Code quedó referenciado en `instructions/` ni en `commands/`.
- `~/.config/opencode/state/` no está versionado ni entra al repo.
- No hay credenciales en el repo: `git -C "$HOME/.config/opencode" grep -nE '(sk-|ghp_|api[_-]?key\s*=)'`

## 5. Reporte

En español, cuatro secciones: qué difiere, qué falta, qué sobra y qué está roto. Cada hallazgo con el
comando que lo prueba. Termina con la lista de arreglos propuestos, sin aplicarlos.
