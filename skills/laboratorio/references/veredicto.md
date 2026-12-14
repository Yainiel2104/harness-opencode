# Veredicto, informe y registro

## 1. Veredictos

| Veredicto | Cuándo |
|-----------|--------|
| **Adoptar todo** | Todas las piezas probadas mejoran (o son necesarias para las que mejoran) y ninguna empeora nada |
| **Adoptar parte** | Una o más piezas mejoran; el resto no aporta o empeora |
| **Desechar** | Nada mejora de forma clara, o la mejora no compensa su costo de contexto, de mantenimiento o de riesgo |
| **Dañino** | Riesgo alto de seguridad, o empeora claramente calidad, costo o tiempo |

Cada pieza lleva su veredicto propio; el global es la combinación. Si los datos no alcanzan para
decidir (pocas ejecuciones, resultados mezclados), dilo y propone qué medir para salir de dudas, en
vez de forzar un veredicto.

Ten en cuenta también:
- **Mantenimiento**: proyecto activo con un solo autor, o que depende de un servicio que puede cambiar.
- **Redundancia futura**: si Anthropic o Nous anunciaron algo que lo hará innecesario.
- **Encaje con la arquitectura**: lo que encaja con los servicios centralizados del usuario es más
  fácil de mantener que lo que reparte lógica por el proyecto.

## 2. Informe (`~/laboratorio/informes/<nombre>-<version>.md`)

```markdown
# <nombre> <version> — <veredicto global>

Fecha: <AAAA-MM-DD> · Repo: <url> · Versión: <tag o SHA> · Licencia: <licencia>
Harness: <claude | hermes | ambos> · Versión del harness: <hash> · Claude Code <v> · Hermes <v>

## Resumen
<3 líneas: qué es, qué se probó, qué se recomienda>

## Riesgo
<bajo | medio | alto> — <hallazgos de la revisión estática>

## Piezas
| Pieza | Harness | ¿Se probó? | Veredicto | Motivo |
|-------|---------|-----------|-----------|--------|

## Resultados
| Tarea | Config | Ejecuciones | Calidad | Tokens | USD | Tiempo | Activación |
|-------|--------|-------------|---------|--------|-----|--------|-----------|
| <id> | baseline | 3 | 3/3 | ... | ... | ... | n/a |
| <id> | + <pieza> | 3 | 3/3 | ... | ... | ... | 3/3 |

## Propuesta
- Adoptar: <piezas>, con estos cambios en el harness: <archivos y cómo>
- No adoptar: <piezas y por qué>
- Cómo revertir: <pasos>

## Pendiente de decisión
- <lo que tiene que decidir el usuario>
```

## 3. Registro (`~/laboratorio/registro.md`)

Una fila por evaluación, la más reciente arriba. Es lo que se consulta antes de evaluar algo, para no repetir.

```markdown
| Fecha | Nombre | Repo | Versión | Tipo | Harness | Veredicto | Resumen de números | Decisión del usuario | Informe |
|-------|--------|------|---------|------|---------|-----------|--------------------|----------------------|---------|
```

- **Versión** = tag de release o SHA corto del commit evaluado. Es lo que permite saber, cuando el
  candidato vuelve a aparecer, si es lo mismo o trae cambios.
- **Decisión del usuario**: adoptado todo, adoptado <piezas>, rechazado o pendiente. Se actualiza cuando el usuario decide.
- Al encontrar el mismo nombre con otra versión, la evaluación nueva enlaza a la anterior en su informe
  y explica qué cambió.
