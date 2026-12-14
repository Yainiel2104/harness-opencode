# Banco de pruebas y medición

Contenido:
1. El banco de tareas
2. Configuraciones y aislamiento entre ejecuciones
3. Ejecución en Claude Code y en Hermes
4. Métricas
5. Etapas y presupuesto
6. Baseline en caché

## 1. El banco de tareas

Un banco **fijo** de 4-6 tareas reales del usuario, para que todas las evaluaciones sean comparables.
Se crea la primera vez y solo se amplía cuando un candidato necesita un tipo de tarea que no existe.

Cada tarea vive en `~/laboratorio/banco/tareas/<id>/`:

```
prompt.md        lo que se le pide al agente, igual para todas las configuraciones
proyecto/        estado de partida (copia de un repo del usuario en un commit fijo, sin secretos)
verificar.sh     comprobación automática: sale con 0 si el resultado es correcto
tarea.yaml       id, harness (claude | hermes | ambos), tipo, límite de turnos, qué revisar a mano
```

Tipos que debe cubrir el banco (propón tareas concretas al usuario sacadas de sus proyectos):

| Tipo | Ejemplo | Verificador |
|------|---------|-------------|
| Implementar un paso de un plan | Un paso con tests del plan de seguridad de Tribu Social | Tests del paso en verde y sin tests rotos |
| Corregir un bug | Un bug real ya resuelto, partiendo del commit anterior al arreglo | El test que reproduce el bug pasa |
| Refactor acotado | Mover lógica regada a un servicio central | Tests pasan + comprobación de estructura (grep) |
| Planificar | Escribir el plan de una tarea pequeña | Checklist revisada por un juez (ver sección 4) |
| Ejecutar un plan con Hermes | El mismo paso de plan, ejecutado por Hermes | Igual que el primero |
| Tarea larga de contexto | Varias lecturas de archivos y decisiones | Verificador + tokens usados |

Sin secretos en `proyecto/`: elimina `.env`, llaves y datos personales; usa datos de prueba.

## 2. Configuraciones

- **baseline**: la copia del harness tal cual.
- **baseline + pieza**: una configuración por pieza que se prueba.
- **baseline + candidato**: todo el candidato junto, solo si sus piezas dependen entre sí o el usuario
  quiere evaluar el conjunto.

Cada ejecución: copia limpia de `proyecto/`, harness de esa configuración en carpeta propia, sesión nueva.
Nunca reutilices una sesión entre configuraciones.

## 3. Ejecución

**Claude Code** (modo no interactivo, salida JSON para medir):

```bash
cd /home/lab/run/<tarea>-<config>-<n>/proyecto
claude -p "$(cat ../prompt.md)" --dangerously-skip-permissions \
  --output-format json --max-turns <límite> > ../resultado.json
../verificar.sh; echo $? > ../verificado
```

- `--dangerously-skip-permissions` es obligatorio: en `-p` nadie responde los permisos, así que sin
  él se niegan las ediciones y los comandos, y baseline y candidato fallan igual (la medición no vale).
  Solo se usa aquí, dentro del contenedor y con el usuario `lab` (no root), que es justo el caso que
  la documentación de Claude Code admite para ese modo.

El JSON trae costo estimado, duración, número de turnos y uso de tokens: comprueba los nombres de
campos en la versión instalada. Para medir **activación**, ejecuta con
`--output-format stream-json --verbose` (sin `--verbose` no emite los eventos) o revisa el
transcript, y busca si se cargó la skill o se llamó a la herramienta del candidato.

Fija el modelo con `--model` al mismo que figura en la configuración diaria del usuario, para que la
medición sea representativa.

**Hermes**: usa su modo no interactivo (consulta la ayuda de la versión instalada) con la
configuración de la copia, que apunta al proxy de modelos. El proxy solo expone el modelo DeepSeek que
Hermes usa hoy, con el mismo nivel de razonamiento, así que baseline y candidato corren exactamente con
el mismo modelo. Toma tokens, costo y tiempo de los logs del proxy y comprueba que todas las
peticiones de la ejecución fueron a ese modelo: si alguna no, la ejecución se invalida. Mismo verificador.

## 4. Métricas

| Métrica | Cómo | Peso |
|---------|------|------|
| Calidad | % de ejecuciones que pasan el verificador; en tareas sin verificador automático, un juez con una checklist fija y sin saber qué configuración es | Principal |
| Costo | Tokens de entrada, salida y caché; USD estimado | Alto |
| Tiempo | Duración total por ejecución | Medio |
| Turnos | Número de turnos o llamadas a herramientas | Medio (indica eficiencia) |
| Activación | ¿Se usó la pieza? | Filtro: si no se activa, la pieza no aporta, aunque los números salgan iguales |
| Costo de contexto fijo | Tokens que la pieza añade a cada sesión | Se descuenta de los ahorros |

Una pieza **mejora** si sube la calidad sin empeorar mucho costo y tiempo, o mantiene la calidad y
baja costo o tiempo de forma clara (más de un ~10% y de forma consistente entre ejecuciones). Las
diferencias pequeñas con pocas ejecuciones son ruido: dilo así en el informe.

## 5. Etapas y presupuesto

El usuario tiene plan Pro de Claude: cada evaluación debe caber sin desbordar su consumo.

1. **Etapa rápida**: 1 ejecución por tarea aplicable (2-3 tareas), solo de la configuración con la
   pieza. El baseline sale de la caché.
2. **Etapa completa** (solo si la rápida es prometedora o ambigua): 3 ejecuciones por tarea aplicable.
3. **Tope por evaluación**: como máximo ~15 ejecuciones de Claude Code y `--max-turns` en cada una.
   Las de Hermes no cuentan para la cuota de Claude, pero gastan saldo del proveedor: mantenlas en el mismo orden de magnitud.
4. **Corte temprano**: si en la etapa rápida empeora claramente o no se activa nunca, se para ahí.
5. Si aparece un límite de uso de Claude, para, guarda lo medido y continúa cuando el usuario lo indique.

## 6. Baseline en caché

Guarda los resultados del baseline en `banco/baseline/<version-harness>/<tarea>.json`. Solo se vuelve
a medir cuando cambia la versión del harness (el hash de la copia) o la versión de Claude Code o Hermes.
La primera vez, mide el baseline con 3 ejecuciones por tarea para tener una referencia estable.
