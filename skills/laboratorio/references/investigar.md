# Modo investigativo

El objetivo es traer **lo nuevo y lo bueno**: cosas recientes, con señales de calidad, que puedan
aportar al harness de Claude Code o al de Hermes. Mejor 5 candidatos sólidos que 20 dudosos.

## 1. Antes de buscar

- Lee `~/laboratorio/registro.md` para no proponer algo ya evaluado en la misma versión.
- Si el usuario dio un tema (`/laboratorio investigar memoria`, `... ahorro de tokens`), céntrate en
  él. Si no, cubre las categorías de la sección 3.
- Anota la fecha de hoy: todo se juzga por recencia respecto a ella.

## 2. Fuentes (en este orden)

1. **Lanzamientos oficiales**: novedades de Claude Code (changelog, blog y docs de Anthropic) y de
   Hermes Agent (releases del repo de Nous Research y su documentación). Una función nueva oficial
   puede hacer innecesaria una herramienta de terceros: es un candidato en sí.
2. **GitHub**: repos creados o con releases recientes, buscando por temas como `claude-code`,
   `claude-skills`, `agent-skills`, `mcp-server`, `hermes-agent`, `agent-harness`, `context-engineering`.
   Prioriza los que tienen release reciente, no solo commits.
3. **Listas curadas** actualizadas: awesome lists de Claude Code, de skills, de MCP y de harness
   engineering (p. ej. `awesome-harness-engineering`). Úsalas para descubrir; la calidad se verifica en el repo.
4. **Registros de skills y MCP** (registro oficial de MCP, marketplaces de skills) para lo más usado
   en las categorías que interesan.
5. **Comunidad** (Hacker News, Reddit de Claude/LLM locales, blogs técnicos recientes) solo como
   señal de que algo está dando resultados; siempre se confirma en la fuente original.

Usa búsqueda web y lectura de páginas; para GitHub, la API (`gh` o búsqueda web) para estrellas,
fechas y releases. Busca cada categoría por separado: una búsqueda combinada da resultados superficiales.

## 3. Categorías

| Categoría | Ejemplos | Harness |
|-----------|----------|---------|
| Skills | flujos de trabajo, revisiones, testing, documentación | Ambos (mismo formato `SKILL.md`) |
| Servidores MCP | acceso a datos, navegador, memoria, búsqueda en código | Ambos |
| Plugins y hooks | guardrails, métricas, automatizaciones de sesión | Claude Code / Hermes |
| Gestión de contexto | compresión, recuperación selectiva, memoria | Ambos; prioridad alta |
| Patrones de prompt | `CLAUDE.md`, `SOUL.md`, formatos de plan para ejecutores | Ambos |
| CLIs y herramientas | herramientas que el agente usa en terminal | Ambos |
| Modelos y proveedores | modelos nuevos para Hermes, routing, caché | Hermes sobre todo |

## 4. Filtros de calidad (obligatorios)

- **Recencia**: release o actividad relevante en los **últimos 3 meses**. Algo sin movimiento en 6 meses
  solo entra si es un estándar ampliamente usado.
- **Valoración**: estrellas en contexto de su edad (300 estrellas en 3 semanas vale más que 1.000 en 3 años),
  issues respondidos, más de un mantenedor o un mantenedor con historial, releases con notas.
- **Licencia** que permita usarlo (MIT, Apache-2.0, BSD…). Sin licencia → se menciona pero no se propone.
- **Encaje con el stack**: Windows nativo, Docker, Node/TypeScript, React/Expo, Python puntual. Algo que
  solo funciona en macOS o exige un servicio de pago caro se marca así.
- **Señales de alarma**: crecimiento de estrellas sospechoso, instalación con `curl | bash` sin
  alternativa, código ofuscado, telemetría no documentada.

## 5. Qué se entrega

Primero, un bloque breve de **novedades** (qué salió en las últimas semanas, en una línea cada una,
aunque no sea candidato). Después, una tabla con los **5 mejores candidatos**:

| # | Candidato | Tipo | Harness | Por qué podría aportar | Señales (estrellas, último release, licencia) | Riesgo aparente |
|---|-----------|------|---------|------------------------|-----------------------------------------------|-----------------|

Termina preguntando cuáles entran al laboratorio. Incluye las fuentes con enlaces.
