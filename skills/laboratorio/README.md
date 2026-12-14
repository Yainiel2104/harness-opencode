# laboratorio

Evalúa si algo nuevo mejora el harness (configuración de Claude Code y de Hermes): lo levanta aislado en
Docker, lo desmonta en piezas, lo mide contra el harness actual en **calidad, costo y tiempo**, y propone
desechar, adoptar una parte o adoptar todo. Nada se integra sin tu aprobación.

## Uso

| Comando | Qué hace |
|---------|----------|
| `/laboratorio https://github.com/<owner>/<repo>` | Evalúa ese repo |
| `/laboratorio investigar [tema]` | Busca novedades recientes y bien valoradas y te propone los 5 mejores candidatos |
| `/laboratorio registro` | Muestra lo ya evaluado, con versión y veredicto |

## Flujo

0. (Investigativo) buscar y proponer candidatos → eliges cuáles entran
1. Registro: si la misma versión ya se evaluó, muestra el veredicto anterior
2. Revisión estática de riesgos, sin ejecutar nada
3. Desmontar en piezas y descartar las que no aplican
4. Probar en Docker contra el baseline (etapa rápida y, si promete, etapa completa)
5. Veredicto por pieza: Desechar · Adoptar parte · Adoptar todo · Dañino
6. Integrar en una rama solo lo que apruebes
7. Registrar y limpiar contenedores (las keys nunca salen del proxy, así que no hay que revocarlas)

## Requisitos (primera vez)

- Docker Desktop.
- `~/laboratorio/` (la skill la crea con su estructura).
- Credenciales, protegidas para no tener que revocarlas nunca:
  - `~/laboratorio/.env.proveedor`: key del proveedor de modelos. Solo la lee el proxy del laboratorio, que expone únicamente el modelo DeepSeek que usa tu Hermes, así la comparación es fiel.
  - `~/laboratorio/.env.claude`: `CLAUDE_CODE_OAUTH_TOKEN` de tu suscripción (`claude setup-token`). Solo convive con piezas de bajo riesgo; los MCP del candidato corren en otro contenedor.
  - `~/laboratorio/.env.lab`: clave interna del proxy (aleatoria; fuera del laboratorio no sirve).
- El banco de pruebas: la skill te propone 4-6 tareas reales de tus proyectos la primera vez.

## Instalación en Claude Code (Windows, PowerShell)

```powershell
Copy-Item -Recurse -Force $HOME\claude-skills\laboratorio $HOME\.claude\skills\
```

(o un enlace simbólico, como en `pausa-segura`).
