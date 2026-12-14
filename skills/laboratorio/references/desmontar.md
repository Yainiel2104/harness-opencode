# Desmontar y revisar riesgos

## 1. Revisión de riesgos (Fase 2, sin ejecutar nada)

Lee el código desde el host o desde el contenedor de inspección, nunca ejecutándolo. Busca:

| Qué | Dónde mirar | Señal de alarma |
|-----|-------------|-----------------|
| Scripts de instalación | `package.json` (`preinstall`, `postinstall`, `prepare`), `setup.py`, `install.sh`, Makefile | Descargas de binarios, `curl \| bash`, escritura fuera de su carpeta |
| Red y telemetría | `fetch`, `axios`, `requests`, URLs fijas en el código | Envíos a dominios que no explica, telemetría activada por defecto sin documentar |
| Archivos y comandos | `fs.*`, `child_process`, `subprocess`, hooks de shell | Acceso a `~/.ssh`, `~/.claude`, `.env`, historiales; `rm -rf` con rutas amplias |
| Código ofuscado o binario | Minificados sin fuente, blobs base64, binarios incluidos | Ofuscación sin explicación |
| Permisos que pide | Hooks, `allowed-tools`, permisos de MCP, `settings.json` que propone | Permisos amplios (todas las herramientas, bash sin restricción) sin motivo |
| Texto dirigido a agentes | README, `CLAUDE.md`, `SKILL.md`, comentarios, descripciones de herramientas MCP | Instrucciones para el agente que van más allá de su función (prompt injection) |
| Dependencias | Lockfile, número de dependencias, paquetes poco conocidos | Paquetes recién publicados o con nombres parecidos a otros populares |

Clasifica el riesgo:
- **Bajo**: nada de lo anterior, o todo justificado y documentado.
- **Medio**: red o permisos amplios pero explicados; dependencias que no se pueden verificar del todo.
- **Alto**: exfiltración, ofuscación sin motivo, acceso a secretos, instrucciones ocultas para agentes → **Dañino**, no se ejecuta.

## 2. Inventario de piezas (Fase 3)

Un candidato suele ser varias cosas a la vez. Sepáralas:

| Tipo de pieza | Cómo reconocerla | Cómo se prueba |
|---------------|------------------|----------------|
| Skill | Carpeta con `SKILL.md` | Añadirla a `skills/` de la copia del harness |
| Servidor MCP | `server.json`, config `mcpServers`, paquete `*-mcp` | Añadirlo a la config MCP de la copia |
| Hook / plugin | Config de hooks, carpeta de plugin | Añadirlo a la copia; medir también su efecto en el tiempo de cada turno |
| Patrón de prompt | Fragmentos para `CLAUDE.md`, `SOUL.md`, plantillas de plan | Aplicarlo sobre una copia del archivo actual |
| CLI o herramienta | Binario o paquete que el agente invoca | Instalarlo en la imagen de pruebas y decirle al agente que existe |
| Configuración de modelo | Proveedor, routing, parámetros | Nueva config de Hermes con todo lo demás igual |

Para cada pieza, rellena:

```markdown
### <pieza>
- Qué hace:
- Harness: Claude | Hermes | ambos
- Problema actual que dice resolver:
- Reemplaza / complementa a: <pieza actual del harness o "nada">
- Costo de contexto: <tokens aproximados que añade siempre / al activarse>
- Dependencias con otras piezas:
- ¿Se prueba?: sí / no (motivo)
```

**No se prueba** (se descarta con una línea de motivo) si:
- duplica algo que el harness ya hace igual o mejor;
- no aplica al stack o al sistema operativo del usuario;
- su costo de contexto fijo es alto y lo que promete es marginal;
- depende de un servicio de pago que el usuario no tiene.

El costo de contexto importa: una skill o un MCP que añade miles de tokens a cada sesión tiene que
compensarlo con una mejora clara en las tareas.
