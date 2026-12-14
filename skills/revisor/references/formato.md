# Formato del recorrido, el terreno y la matriz

Cada revisión escribe cinco archivos en la misma carpeta que el spec, más el registro de lo aplicado y la
copia del spec revisado:

- `recorrido-<slug>.md`: lo que lee el usuario, más el anexo completo de hallazgos.
- `recorrido-<slug>.terreno.md`: capacidades, índice de conceptos, componentes externos y máquinas de
  estado. Se arma antes de buscar huecos y lo leen todos los revisores.
- `recorrido-<slug>.matriz.md`: el trabajo de los revisores. Se edita, no se reescribe.
- `recorrido-<slug>.bloques.md`: el texto exacto de cada opción de cada ⚠ que sobrevive a la refutación,
  para pegarlo en el spec con `aplicar-bloques.mjs`.
- `recorrido-<slug>.parche.md`: el reporte de la revisión de los bloques candidatos (paso 5), máximo dos
  vueltas. Con segunda pasada, el de la primera queda en `recorrido-<slug>.parche.pasada-1.md`.
- `recorrido-<slug>.bloques.aplicado.json`: el registro de lo que pegó `aplicar-bloques.mjs --escribir`
  (spec antes, spec después y la letra elegida en cada P).
- `recorrido-<slug>.spec-revisado.md`: la copia del spec tal como se revisó, guardada al aplicar (paso 8). Su
  sha256 sin `\r` es el `specShaBefore` del registro de lo aplicado. Es lo que citan el terreno, la matriz y el
  anexo: `check-citas.mjs <spec> <docs…> --antes recorrido-<slug>.spec-revisado.md` las acepta si están ahí, y
  da `cita-desactualizada` a una de `## Recorridos` que solo está ahí.

Usa siempre estos encabezados, en este orden: el tablero de Ragnar y la sesión principal los leen por
nombre. Una sección vacía se escribe con `Ninguno.` y nunca se omite.

## recorrido-<slug>.md

```markdown
# Recorrido — <funcionalidad>

Fuente: `<ruta del spec o plan>` · <fecha>
Terreno: `recorrido-<slug>.terreno.md` · Matriz: `recorrido-<slug>.matriz.md` · <P> barridos
Resumen: <N> recorridos · <K> ⚠ (<B> bloqueantes, <D> bordes; <Q> preguntas, <A> aplicados con la recomendada) · <F> refutados · <S> supuestos

## Recorridos

### R1 — <verbo de usuario> (<quién>)
1. <punto de partida y acción>. Se ve: <resultado observable>.
2. …
⚠ P1 — <el camino que el spec no cubre, en una línea>

### R2 — <verbo inverso o capacidad faltante> ⚠ no está en el spec
⚠ P2 — <qué falta>

## Preguntas

Solo los ⚠ bloqueantes: los que tienen dos o más salidas de valor parecido.

**P1 — <pregunta concreta>**
- a) <opción recomendada> → <consecuencia en una línea>
- b) <opción> → <consecuencia>
- c) Fuera de alcance → pasa a "No incluye"

## Aplicados con la recomendada

⚠ bloqueante donde una salida es claramente mejor: se aplican así y el usuario los puede vetar.

- **P3** — <qué se aplica, en lenguaje del usuario>.

## Bordes

Los ⚠ de gravedad borde, uno por línea: no necesitan una decisión del usuario, pero el spec tiene que
decir qué pasa.

- **P4** — celda `M1 revision × Falla` del terreno: se queda en revisión y se ve "Reintentando".

## Supuestos
- **S1** — <supuesto razonable que el usuario puede vetar>

## No incluye
- <lo que el spec deja fuera a propósito, o lo que el usuario dejó fuera al responder>

## Riesgos para el plan

Un hueco que aparece después de aplicar no reabre el spec: va aquí como riesgo y con el test que lo cierra
al implementar, y los riesgos que una regla del catálogo pide medir antes de tocar código (CO-4), con la
medición como test.

- **RP1** — <el riesgo en una línea> · test: <el caso que lo cierra>.
- **RP2** (si P3-b) — <el riesgo que solo existe con esa opción> · test: <el caso que lo cierra>.

## Anexo de hallazgos

Lista completa de ⚠, sin máximo. La lee quien aplica las respuestas al spec, no el usuario.

### P1 — <título corto>
- **Cita del spec:** §<x.y> "<texto textual>" (o "el spec no dice nada sobre <tema>", con la sección
  donde debería estar).
- **Por qué es un hueco real:** <qué queda sin definir y qué se rompe o se decide a ciegas>.
- **Recomendada:** <respuesta concreta>.
- **Gravedad:** bloqueante | borde.
- **Va a:** Preguntas | Aplicados con la recomendada | Bordes.
- **Celdas:** <capacidad × dimensión, por ejemplo C3 × CV-2, C5 × AU-1; o `M2 desplegando × Estación perdida`>.
- **Conceptos:** <entradas del índice que toca; quien aplica cambia su definición canónica y nada más>.
```

Reglas del formato:

- Los ⚠ se numeran `P1…Pn` y los supuestos `S1…Sn`, con la misma numeración en el recorrido, la matriz y
  el anexo. Un supuesto nuevo toma el número que sigue al más alto entre el spec, la matriz y los bloques
  (spec con S1–S4 y matriz con S5–S10 → el primero de un bloque es S11), para que ningún id se repita cuando
  se apliquen. Las perspectivas en paralelo no numeran supuestos: los numera la unión, como a los P. Un
  bloque que pega `- **S<n>** — <texto>` dice lo mismo que el `S<n>` de `## Supuestos` del recorrido (la nota
  final entre paréntesis no cuenta); `aplicar-bloques --probar` lo comprueba (`supuesto-distinto`,
  `supuesto-del-spec`). Todo ⚠ tiene su entrada en el anexo y está, además, en **exactamente uno** de los tres
  destinos: `## Preguntas`, `## Aplicados con la recomendada` o `## Bordes`. Nunca en dos.
- **Regla gravedad → destino:** `Gravedad: borde` va solo a `Bordes`; `Gravedad: bloqueante` va a
  `Preguntas` o a `Aplicados con la recomendada`, nunca a `Bordes`.
- **Gravedad.** Bloqueante = necesita una decisión del usuario (dos o más salidas de valor parecido, o
  cambia una decisión que el usuario ya tomó) o arriesga producción, datos, dinero o seguridad. Todo lo
  demás es borde. Un borde de estado queda en la celda de su tabla `M<n>`; uno de regla o de desacuerdo
  entre secciones, en la definición canónica de `## Definiciones` (las demás secciones solo la citan por
  nombre). Todo borde es además un caso de test del plan.
- En `## Bordes`, cada ⚠ es `- **P<n>** — <celda M<n>, definición o C<n> y campo donde quedó la
  recomendada>` (la regla de cuál toca está en `SKILL.md`, *Destino del borde*).
- **Cada ⚠ cita texto real del spec.** Una cita que no aparece en el spec invalida el hallazgo. Toda cita
  es `§<id sin espacios> "<texto textual>"`, nunca por número de línea.
- **Un ⚠ que junta celdas responde a cada una.** `Celdas` lista todas las celdas `C<n> × <dimensión>` que la
  matriz marca con ese `⚠ P<n>` (ni una más ni una menos: `check-matriz <matriz> <recorrido>` da
  `celdas-distintas`) y las celdas `M<n> <estado> × <evento>` de las tablas de estado. La recomendada y cada
  opción responden lo que pregunta **cada** celda, no solo la de la `Cita del spec`: si una celda nombra un
  caso (una pestaña duplicada, un segundo actor), alguna edición del bloque lo cierra o lo deja fuera de
  alcance a propósito. `check-matriz --casos <matriz> [<recorrido>]` lista, por P, cada celda con su
  evidencia; sin recorrido no salen las celdas de tablas de estado (`M<n> <estado> × <evento>`), que viven
  en el campo `Celdas` del anexo: esas, y un P que solo vive en una, se le pasan aparte al revisor de los
  bloques: son las líneas `abierta` de `check-estados.mjs`. `check-matriz <matriz> <recorrido>`
  no las compara: solo cuadra las celdas `C<n> × <dimensión>`.
- `Se ve:` está en todos los pasos menos en los ⚠: es lo que después captura la evidencia.
- El recorrido visible es corto (un paso por línea, 8 pasos como máximo por recorrido). Esa guía no
  limita el anexo: ahí van todos los ⚠.
- Las opciones van en el idioma del usuario, sin jerga técnica. El anexo y la matriz pueden citar el
  spec tal cual.
- Una segunda pasada existe solo si el usuario pide cambios al ver las preguntas, y revisa solo los conceptos
  que esos cambios tocan. Corre antes de aplicar: los bloques se aplican en el paso 8, después de las
  respuestas, con un solo `--elegir` que lleva las de las dos rondas. Su recorrido conserva todos los P: uno
  ya respondido sigue en `## Preguntas` con sus opciones y la línea `Respuesta: <letra>`, así las letras, la
  matriz y el anexo siguen cruzando. Antes de empezarla, el parche de la primera se copia a
  `recorrido-<slug>.parche.pasada-1.md`; la segunda escribe `recorrido-<slug>.parche.md` de nuevo, con sus
  vueltas 1 y 2. No hay tercera. Un hueco que aparece después de aplicar, fuera de esos cambios, va a
  `## Riesgos para el plan`, con su test.
- **Riesgos `RP<n>`.** Cada línea de `## Riesgos para el plan` es
  `- **RP<n>** — <riesgo> · test: <caso>`, o `- **RP<n>** (si P<k>-<letra>) — …` si el riesgo solo existe
  con esa opción elegida: no aplica si se eligió otra, y entonces no se le exige test. Un id `R<n>` da
  `riesgo-id-viejo` (error en `check-matriz`, aviso en `check-cobertura`); otra forma de escribir el id
  (`- **RP1:** x`, `1. **RP1**`, `- **RP1**, **RP2** —`) da `riesgo-mal-escrito` en los dos.
  `check-cobertura` exige que cada `RP<n>` que aplica lo cite un bloque `**Tests de aceptación**`
  (`riesgo-sin-test`).
- **`Va a` nombra solo el destino en el recorrido:** `Preguntas`, `Aplicados con la recomendada` o `Bordes`.
  Dónde queda la recomendada de un borde lo dice *Destino del borde* de `SKILL.md`; la de una pregunta o un
  aplicado, las anclas (`Antes`) de su bloque.
- Las secciones y los campos son los que valida `check-matriz.mjs` (`WALKTHROUGH_SECTIONS` y
  `ANNEX_FIELDS`): ninguno se omite ni se agrega, y uno de más da `campo-desconocido`. Las opciones de un ⚠
  no van al anexo: viven en `recorrido-<slug>.bloques.md`. La única excepción es `## Cobertura del plan`, que
  `check-cobertura.mjs --escribir` agrega al final en el modo plan.

## recorrido-<slug>.terreno.md

```markdown
# Terreno — <funcionalidad>

Fuente: `<ruta del spec>` · <fecha>

## Capacidades y actores

| Id | Capacidad | Actor | Perspectiva |
| --- | --- | --- | --- |
| C1 | Vincular cuenta | usuario | todas |
| C2 | Ejecutar una señal | motor | todas |

## Índice de conceptos

| Concepto | Definición canónica | Lo escriben | Lo leen |
| --- | --- | --- | --- |
| Estación perdida | §14.8 "se da por perdida" | §10.5 "si la estación se pierde" | §5.2 "la estación perdida", §8.6 "una estación perdida" |
| Marca de despliegue | ⚠ P3: dos definiciones (§8.6 "marca de despliegue" y §12.2 "marca del despliegue") | §8.6 "marca de despliegue", §12.2 "marca del despliegue" | §5 "la marca" |
| Despliegue | §M1 "Estados: preparando" | §8.6 "pasa a revisión", §8.6 "se despliega" | — |

## Componentes externos

<!-- Externo = todo lo que el cambio usa y no modifica: librerías, CLIs, servicios de otros proyectos y
     también módulos del propio proyecto fuera del cambio. Lo que el cambio modifica no es externo: es
     terreno y va en las capacidades y el índice. -->

### <componente> (<versión verificada>)
Leído: <de dónde: archivos del repo, `node_modules` de la versión del lockfile, el paquete publicado de esa
versión, `--help`, docs de context7>.

| Qué hace el componente | Qué pasa en esta máquina / en este diseño |
| --- | --- |
| Su `.mcp.json` lanza `"command": "engram"` por PATH | En una estación remota toma el primer `engram` del PATH |

## Navegación

<!-- Solo si el spec promete continuidad entre pantallas o cambia adónde llega un flujo (NV-1, NV-2); si no,
     una línea "Sin navegación: <motivo>". -->

| Capacidad | Pantalla | La abre (§ o archivo) | Con qué datos | Al llegar muestra |
| --- | --- | --- | --- | --- |
| C1 | Vincular cuenta | §3.1 "desde Cuentas" | los datos del formulario | el aviso "Verificando…" y la cuenta con estado Conectada |

## Máquinas de estado

<!-- Solo con spec clásico. Si el spec ya trae `## Máquinas de estado`, el terreno no copia sus tablas:
     esta sección queda en una línea, "En el spec: §Máquinas de estado", y los revisores citan `§M<n>` del
     spec. Dos copias de la misma tabla divergen en la primera corrección. -->

### M1 — Despliegue (§8.6)
Estados: preparando, revision, desplegado*, cortado*
Inicial: preparando
Eventos fijos que no aplican: Reintentos agotados (no se reintenta); Máquina perdida (una sola máquina); Pausa o cuota (sin cuota); Volver atrás (no se deshace); Vuelta atrás falla (no hay vuelta atrás); Fuera de orden (un evento por vez)

| Estado \ Evento | Aprobar | Termina bien | Falla | Se corta | Llega dos veces |
| --- | --- | --- | --- | --- | --- |
| preparando | → revision · queda en revisión y se ve "En revisión" · §8.6 "pasa a revisión" | → desplegado · queda desplegado y se ve "Desplegado" · §8.6 "se despliega" | → cortado · queda cortado y se ve "No se pudo desplegar" · §8.6 "se corta" | imposible: aprobar no corta nada | = preparando · el segundo envío no hace nada · §8.6 "sigue preparando" |
| revision | → desplegado · queda desplegado y se ve "Desplegado" · §8.6 "se despliega" | → desplegado · aprueba lo revisado y se ve "Desplegado" · §8.6 "se despliega" | = revision · se queda en revisión y se ve "Reintentando" (recomendada de P4: el spec no lo dice) | imposible: el corte lo decide el paso anterior | = revision · el segundo aviso no cambia nada · §8.6 "sigue en revisión" |
```

Reglas del terreno:

- Un componente que no está en el repo se lee de la fuente en la versión del lockfile (`node_modules`, el
  paquete publicado de esa versión, context7) y `Leído:` dice de dónde salió.
- La sección `## Navegación` va solo si el spec promete continuidad entre pantallas o cambia adónde llega un
  flujo (NV-1, NV-2); si no, es una línea `Sin navegación: <motivo>`.
- Una tabla `M<n>` por cada cosa con estado persistente. Los estados finales llevan `*`; `Inicial:` es
  obligatorio. Los eventos son cada acción de cada actor más los fallos fijos de `ME-2`.
- Las columnas de los eventos fijos son las 10 etiquetas canónicas de `ME-2`, en este orden: `Termina bien`,
  `Falla`, `Se corta`, `Reintentos agotados`, `Máquina perdida`, `Pausa o cuota`, `Volver atrás`,
  `Vuelta atrás falla`, `Llega dos veces`, `Fuera de orden`. Una que no aplica a la máquina se declara
  dentro de ella con la línea `Eventos fijos que no aplican: <etiqueta> (<motivo>); <etiqueta> (<motivo>)`
  (el ejemplo de arriba declara seis). Un archivo sin máquinas lleva la línea
  `Sin máquinas de estado: <motivo>`; `check-estados.mjs` da por faltante una etiqueta que no es columna ni
  está declarada, y por inválida una declaración sin motivo o con un nombre que no es de la lista.
- Cada celda es una de cuatro: `→ <estado> · <qué queda marcado y qué se ve> · §x "cita"`,
  `= <el mismo estado> · …` (se queda), `imposible: <motivo>` o `⚠ Pn`. Sin celdas vacías.
- Los nombres de estado no llevan espacios (`desplegando`, `vuelta-fallida`).
- `node scripts/check-estados.mjs <terreno>` tiene que salir con 0 errores antes de mostrar el recorrido;
  las `⚠` abiertas y las celdas sin cita las lista, pero no son error.
- Un borde se resuelve escribiendo la recomendada en su celda, no en la prosa del spec. Esa celda no lleva
  `§` (el spec no lo dice) y `check-estados` la lista como sin cita, salvo que amplíe una celda ya citada:
  entonces conserva su `§`, agrega la recomendada y ya no sale como sin cita:
  `… · §8.6 "sigue en revisión" (recomendada de P4: el spec no lo dice)`.
- En el índice, el concepto con dos definiciones lleva el ⚠ en la columna de la definición canónica.
- El índice lista **todo lo que tiene un valor o un estado**, no solo lo que trae `## Definiciones`: una fila
  por cada concepto de `## Definiciones`, una por cada máquina `M<n>` (lo que esa máquina guarda, con
  `§M<n> "<cita>"` en la definición canónica) y una por cada valor que cubra una celda `cubierto` de la
  matriz. `Lo escriben` son los lugares que fijan o cambian el valor; `Lo leen`, los que solo lo usan. Un
  lugar que hace las dos cosas va en `Lo escriben`. Solo `Lo leen` puede ser `—`.
- `node scripts/check-estados.mjs <spec> --indice <terreno>` (en un spec clásico, el terreno las dos veces)
  tiene que salir en 0: comprueba las cuatro columnas (`indice-columnas`), una fila por concepto de
  `## Definiciones` (`indice-falta-concepto`) y por máquina (`indice-falta-maquina`), y que ninguna celda
  quede vacía (`indice-celda-vacia`). Lo que no comprueba es que una celda `cubierto` cite a todos los que
  escriben su concepto: eso lo ataca el barrido adversarial.

## recorrido-<slug>.matriz.md

Una tabla por capacidad: las filas son las dimensiones del catálogo, así que cada tabla se puede repartir
entre revisores y unir sin reescribir las demás. Los ids de dimensión son los del
catálogo (`CV-2`, `ME-1`, `D-TR-1`…). Las capacidades son las del terreno.

```markdown
# Matriz — <funcionalidad>

Fuente: `<ruta del spec o plan>` · <fecha>
Spec: <L> líneas · <C> capacidades · <M> máquinas de estado · <R> revisores

## Pasadas

| Pasada | Perspectiva | Qué se atacó | ⚠ nuevos |
| --- | --- | --- | --- |
| 1 | Transiciones | Tablas M1-M3 | 9 |
| 2 | Transiciones | Adversarial: `cubierto` sin todos los escritores | 2 |
| 3 | Transiciones | Adversarial | 0 |
| 1 | Datos e invariantes | Índice de conceptos | 5 |
| 2 | Datos e invariantes | Adversarial | 0 |
| — | Refutación | | −3 falsos |

Cada perspectiva saturó cuando un barrido dio 0.

## C1 — Vincular cuenta (usuario)

| Dimensión | Estado | Evidencia |
| --- | --- | --- |
| D-TR-1 desvincular | ⚠ P2 | §3.1 solo habla de vincular |
| CV-3 cambiar lo configurado | cubierto | §3.4 "puede editar el servidor desde Cuentas" |
| FA-1 datos inválidos | ⚠ P1 | §3.2 no dice qué se ve |
| FA-4 móvil sin red | supuesto S1 | se reintenta al volver la red |
| DI-1 dinero | no aplica | no hay cobro en esta capacidad |

## C2 — …
```

Reglas de la matriz:

- **Cuatro estados, ninguno más:** `cubierto`, `⚠ Pn`, `supuesto Sn`, `no aplica`. No hay celda en blanco
  ni "pendiente" ni "revisar".
- `cubierto` lleva la sección y una cita corta del spec, entre comillas. Sin cita no está cubierto. En
  `no aplica` va el motivo en pocas palabras. `⚠ Pn` y `supuesto Sn` llevan una línea que diga qué falta.
- `cubierto` cita **todos** los lugares del índice que escriben ese valor, no solo el párrafo principal.
  El índice lista conceptos: el valor de la celda pertenece a uno, y se citan **todos** los lugares de su
  columna `Lo escriben` (los de `Lo leen`, no). Un valor sin concepto en el índice (por ejemplo, el estado
  de una máquina o algo que el spec no define) se agrega al índice antes de marcar la celda.
- Las dimensiones se cruzan con cada actor, no solo con el usuario.
- Una fila partida (`ME-2 · Falla` y `ME-2 · Se corta`) lleva su ⚠ en cada parte, cada una con su P:
  `check-matriz` cruza las filas por el id de catálogo (`ME-2`), no por el aspecto: dos partes con P distintos no dan
  `celdas-distintas`.
- La matriz admite dos secciones opcionales: `## Unión`, con el paso de cada id temporal (`HT<n>`, `HD<n>`,
  `HF<n>`) a su `P<n>`, y `## Supuestos`, con los `S<n>` que usan sus celdas.
- La tabla `## Pasadas` es obligatoria: una fila por barrido, con perspectiva, qué se atacó y cuántos ⚠
  nuevos dio. El último de cada perspectiva tiene 0. La unión y la refutación agregan su fila.
- Un ⚠ refutado queda en su celda como `falso: <texto del spec que lo cubre>`. `check-matriz` cruza con el anexo
  solo los `⚠ P<n>` de la columna de estado: la evidencia puede nombrar el P viejo (`(refutación) era ⚠ P5`) sin
  pedirle una entrada en el anexo.
- **La matriz se edita, no se reescribe.** La unión y la refutación tocan solo las celdas que cambian. En la
  segunda pasada (solo si el usuario pide cambios, y antes de aplicar; no hay tercera) se re-evalúan solo
  las celdas de los conceptos que esos cambios tocan, y cada una lleva `(pasada 2)` en la evidencia. Después
  de aplicar no corre ningún revisor LLM: un hueco que aparece entonces va a `## Riesgos para el plan` del
  recorrido.

## recorrido-<slug>.bloques.md

El texto exacto de **cada** opción de cada ⚠ que sobrevive a la refutación, incluida la opción
`(fuera de alcance)` donde la pide la regla de abajo. Lo escribe el revisor antes de preguntar, se revisa antes
de preguntar y lo pega en el spec con `aplicar-bloques.mjs`: quien aplica no reescribe nada. Las vallas
internas son `~~~` para que el texto pueda traer ``` adentro.

````markdown
# Bloques — <funcionalidad>

Spec: `<ruta del spec>` · sha256: `<64 hex del spec revisado, con LF>`

## P1

### P1-a (recomendada)

#### Edición 1
Modo: reemplaza
Antes:
~~~text
<texto exacto que hoy está en el spec>
~~~
Después:
~~~text
<texto nuevo>
~~~

### P1-b (fuera de alcance)

#### Edición 1
Modo: agrega-despues
Antes:
~~~text
## No incluye
~~~
Después:
~~~text
- <lo que queda fuera>
~~~
````

Reglas del formato:

- `### P<n>-<letra>` con `(recomendada)` en exactamente una opción por P y `(fuera de alcance)` obligatoria en
  cada pregunta de `## Preguntas`, opcional en Aplicados y Bordes. El `--probar` con recorrido avisa por
  stderr, una línea por P, `aviso pregunta-sin-fuera-de-alcance P<n>: la pregunta no ofrece la opción "Fuera de
  alcance"`. Cada opción tiene una o más `#### Edición <k>`; cada edición tiene `Modo:` (`reemplaza` o
  `agrega-despues`), `Antes:` y `Después:`, cada uno seguido de una valla `~~~text` … `~~~`. Una valla se
  cierra solo con una línea que es exactamente `~~~`.
- La letra de cada opción es la misma que la del `<letra>)` de esa pregunta en `## Preguntas` del recorrido,
  y la opción `a` es siempre la `(recomendada)`. Lo comprueba `--probar` (abajo).
- El encabezado `Spec:` lleva la ruta entre comillas invertidas y el sha256 del spec revisado (64 hex, sobre
  el texto con LF): es contra ese spec que se comprobó cada ancla.

Semántica al aplicar:

- Todas las anclas (`Antes`) se buscan en el spec **original**, no en el que va quedando.
- `reemplaza` cambia `Antes` por `Después`. `agrega-despues` deja `Antes` y pone `"\n" + Después` justo
  después; exige que `Antes` termine en fin de línea.
- Varias `agrega-despues` sobre la misma ancla se insertan juntas, en orden de P y de edición.
- Para agregar una fila a una tabla, el ancla es su encabezado junto con su separador (dos líneas), nunca
  el `##` de la sección. Dos ⚠ que agregan una columna a la misma tabla se funden en un solo P:
  `ediciones-solapadas` lo detecta.

Modos de la CLI:

```bash
node scripts/aplicar-bloques.mjs <spec.md> <bloques.md> [--elegir P1=b,P3=c] [--escribir]
node scripts/aplicar-bloques.mjs --check <spec.md> <bloques.md>
node scripts/aplicar-bloques.mjs --probar <spec.md> <bloques.md> [<recorrido.md>]
```

Sin `--escribir` solo imprime qué haría; con `--escribir` escribe el spec y `<bloques sin .md>.aplicado.json`.
`--check` comprueba, sin escribir, que el spec es exactamente lo que se aplicó. El json es
`{ "specShaBefore": "…", "specShaAfter": "…", "choices": { "P1": "b" } }`.

`--probar` es el control de los pasos 5 y 6 y no escribe nada. En el paso 5 el recorrido todavía no existe y
corre sin él: hace todo lo de abajo menos lo que lee del recorrido (las letras de `## Preguntas` y
`supuesto-distinto`; `supuesto-del-spec` sí corre), y el resumen termina en `· sin recorrido: letras y supuestos
del recorrido sin comprobar`. En el paso 6 va con el recorrido y comprueba todo. Prueba las recomendadas juntas y después cada otra opción
sola, con las recomendadas de las demás P: cada ancla está una sola vez, se puede pegar y no se cruza con otra.
Como el usuario puede elegir dos opciones no recomendadas a la vez, también planea juntas cada par de ellas de P
distintas (`ediciones-solapadas`). Si el spec sale en 0 en `check-estados.mjs` sin los bloques, cada resultado
de una opción sola pegado en memoria también tiene que salir en 0 (`estados-tras-aplicar`); un spec clásico, con
las tablas en el terreno, se salta ese control. Además cruza `## Preguntas` del recorrido con los bloques: un
recorrido sin esa sección (`sin-preguntas`), las mismas letras por P (`letras-desalineadas`), la opción "Fuera de
alcance" (también en negrita o cursiva) con la misma letra que `(fuera de alcance)`
(`fuera-de-alcance-desalineada`), una pregunta sin bloques (`pregunta-sin-bloques`) y la `(recomendada)` en la
`a` (`recomendada-no-es-a`). El recorrido se lee solo para cruzar letras: la elección sigue llegando por
`--elegir`. Va solo: con `--check`, `--elegir` o `--escribir` sale en 2. El resumen cuenta cada combinación
planeada, pares incluidos, y lo que las recomendadas ya rompen en `check-estados.mjs` sale una sola vez, a su
nombre, no repetido en cada opción sola.

Lo que `--probar` no ve, y queda para quien escribe las preguntas: dos opciones dentro del alcance con los
textos cruzados de letra (el recorrido dice `b) 1 día` y el bloque `P1-b` pega 3 días) pasan, porque las letras
coinciden y cada bloque se pega bien; `check-estados.mjs` no corre sobre combinaciones de dos o más opciones no
recomendadas; una valla abre y cierra con cualquier ``` o `~~~` (un ``` dentro de una valla `~~~` en `## Preguntas`
esconde lo que sigue); y una P repetida en `## Preguntas` reemplaza a la primera sin aviso.

## recorrido-<slug>.parche.md

Reporte de la revisión de los bloques candidatos (paso 5), una sección por vuelta y **máximo dos
vueltas**. Revisa los bloques **antes** de que las preguntas lleguen al usuario: sus hallazgos se corrigen en
los bloques, no en el spec. Lo comprueba `node scripts/check-parche.mjs <parche>`.

```markdown
# Parche — <funcionalidad>

Fuente: `recorrido-<slug>.bloques.md` · <fecha>

## Vuelta 1 de 2
Aplicados: 1 bloqueante · 1 borde

### H1 — <título corto>
- refutación: sobrevive
- gravedad: bloqueante
- nacido-del-parche: sí
- Cita: §<x.y> "<texto ancla>"
- Qué contradice: <lugar del índice y por qué>

### H2 — <título corto>
- refutación: sobrevive
- gravedad: borde
- nacido-del-parche: no
- Va a: tabla `M2`, celda `desplegando × Estación perdida`, y caso de test del plan

## Vuelta 2 de 2
Aplicados: 0 bloqueantes · 0 bordes
```

Reglas del reporte del parche:

- El encabezado `## Vuelta k de 2` es obligatorio; `k` es 1 o 2. No existe `Vuelta 3`: si la vuelta 2 sigue
  con bloqueantes nacidos del parche, el bloque se rediseña o el hueco pasa al plan como riesgo con test.
- Cada hallazgo lleva `gravedad: bloqueante | borde`, `nacido-del-parche: sí | no` y `refutación:`. Sin la
  línea de refutación el reporte no cierra: el hallazgo que no se intentó refutar no cuenta como revisado.
  `nacido-del-parche: sí` = el hueco existe solo con un bloque pegado, un bloque candidato o su corrección de
  la vuelta 1.
- La línea es `- refutación: sobrevive | falso: <texto del spec que lo cubre>`. Un hallazgo refutado
  (`falso:`) no es un hallazgo: no suma en `Aplicados:` ni cuenta en el corte.
- Un borde vivo de la vuelta 2 lleva `- Va a: Riesgos para el plan (RP<n>)`: ese hueco ya no se corrige en
  los bloques y pasa al plan. Si la línea falta o nombra otro destino, `borde-vuelta-2-sin-plan`. La vuelta 1
  no lo exige.
- Lo que queda de un hallazgo de una vuelta anterior se anota `- Resto de: H<k>`. Un `H<k>` que no está en
  una vuelta anterior es `resto-desconocido`; si su `nacido-del-parche` no coincide, `resto-nacido-distinto`.
- Las citas a texto de un bloque que todavía no está en el spec se anclan `§P<n>-<letra> "…"`; una opción que
  no existe es `opcion-inexistente`. Con `Modo: agrega-despues` solo el texto nuevo es del bloque: el `Antes`
  ya está en el spec y se cita con el ancla del spec.
- En la vuelta 2 que sigue con bloqueantes nacidos del parche, el reporte declara dónde va el bloque con
  `Salida: rediseño — <bloque>` o `Salida: plan — RP<n>`. Sin esa línea el script sale en 1: el corte nunca
  queda abierto en silencio.
- `Aplicados:` cuenta, por vuelta, los hallazgos vivos por gravedad, vayan adonde vayan; tiene que coincidir
  con los hallazgos vivos de esa vuelta.
- Una vuelta sin hallazgos se escribe con `Aplicados: 0 bloqueantes · 0 bordes`.
- Un caso de `check-matriz --casos` que ninguna opción de su P responde (ni lo deja fuera de alcance a
  propósito) es un hallazgo con `- Qué contradice: caso sin respuesta — <celda>: <evidencia>`, la gravedad
  de su P y `nacido-del-parche: no`. Se corrige en los bloques, como los demás.

## Cobertura del plan (modo `plan`)

La genera `check-cobertura.mjs --escribir` y se agrega al final del recorrido aprobado: nadie la escribe a
mano. Cada fase del plan nombra los pasos `R<n>.<k>` que implementa (en cualquier parte de la fase), y en su
bloque `**Tests de aceptación**` los pasos que prueba, las tablas `M<n>` que convierte en test parametrizado
y las respuestas y bordes `P<n>` que prueba. Un hueco del spec que aparece al planear va a una sección
`## Riesgos` del plan, con su test: nunca reabre el spec.

```markdown
## Cobertura del plan

Plan: `<ruta>` · <fecha>

| Paso | Implementa | Prueba |
| --- | --- | --- |
| R1.1 | F2 | F2 |
| R1.3 | F3 | ⚠ sin prueba |
| R2.1 | ⚠ sin fase | — |

| Tabla | Prueba |
| --- | --- |
| M1 | F3 |
| M2 | ⚠ sin prueba |

| Hallazgo | Tipo | Prueba |
| --- | --- | --- |
| P1 | respuesta | F4 |
| P4 | borde | F5 |

Fases sin paso: F1.
```

Cada `RP<n>` que aplica tiene que citarlo el bloque `**Tests de aceptación**` de alguna fase
(`riesgo-sin-test`); uno condicional cuya opción no se eligió según `.bloques.aplicado.json` no aplica y su
fila dice qué se eligió. Una línea de riesgo con otra forma da `riesgo-mal-escrito`. Un `R<n>` viejo y un
riesgo condicional cuyo `P<k>` no tiene elección en un `.bloques.aplicado.json` que existe salen por stderr
como `aviso riesgo-id-viejo` y `aviso riesgo-condicion-sin-eleccion`, sin cambiar el exit. Con riesgos,
`renderCoverage` agrega su tabla después de la de hallazgos:

```markdown
| Riesgo | Condición | Prueba |
| --- | --- | --- |
| RP1 | — | F2 |
| RP2 | P3-b | no aplica (se eligió P3-a) |
| RP3 | — | ⚠ sin prueba |
```

## Ejemplo (Atlas, vinculación de cuenta)

Recorrido:

```markdown
# Recorrido — Vinculación de cuenta de trading

Fuente: `docs/spec-vinculacion.md` · 2026-11-11
Terreno: `recorrido-vinculacion.terreno.md` · Matriz: `recorrido-vinculacion.matriz.md` · 3 barridos
Resumen: 2 recorridos · 4 ⚠ (3 bloqueantes, 1 borde; 3 preguntas, 0 aplicados con la recomendada) · 0 refutados · 2 supuestos

## Recorridos

### R1 — Vincular cuenta (trader)
1. Entro a Cuentas. Se ve: "No tienes cuentas vinculadas" y el botón Vincular.
2. Pongo servidor, login y contraseña y pulso Vincular. Se ve: "Verificando…".
3. La verificación termina. Se ve: mi cuenta con saldo y estado Conectada.
⚠ P1 — Datos incorrectos: el spec no dice qué veo.
⚠ P4 — Si el bróker tarda más de un minuto, el spec no dice qué veo.

### R2 — Desvincular cuenta ⚠ no está en el spec
⚠ P2 — No existe la opción de desvincular.
⚠ P3 — Qué pasa con las ejecuciones abiertas y las señales del muro de esa cuenta.

## Preguntas

**P1 — Si los datos son incorrectos, ¿qué ve el trader?**
- a) Error en el formulario con los datos conservados → puede corregir sin reescribir
- b) Vuelve al formulario vacío → más simple, peor experiencia
- c) Fuera de alcance → pasa a "No incluye"

**P2 — ¿Se puede desvincular una cuenta?**
- a) Sí, desde Cuentas, con confirmación → recorrido R2 completo
- b) Fuera de alcance → pasa a "No incluye"

**P3 — Al desvincular con ejecuciones abiertas, ¿qué pasa?**
- a) No deja desvincular hasta cerrarlas → sin operaciones huérfanas
- b) Cierra las ejecuciones y desvincula → irreversible, pide confirmación doble
- c) Desvincula y las ejecuciones quedan sin seguimiento → riesgo de operaciones sin control
- d) Fuera de alcance → pasa a "No incluye"

## Aplicados con la recomendada

Ninguno.

## Bordes

- **P4** — celda `M1 verificando × Se corta` del terreno: pasado un minuto sin respuesta del bróker se
  ve "Sigue verificando, puedes salir de esta pantalla" y se avisa en la app cuando termine.

## Supuestos
- **S1** — El botón Vincular se desactiva mientras verifica (evita doble envío).
- **S2** — La contraseña nunca se vuelve a mostrar después de vincular.

## No incluye
- Varias cuentas por trader.

## Riesgos para el plan

Ninguno.

## Anexo de hallazgos

### P1 — Datos incorrectos al vincular
- **Cita del spec:** §3.2 "si la verificación falla se muestra un error" (no dice qué error ni qué pasa
  con lo escrito).
- **Por qué es un hueco real:** sin esto cada implementador decide si el trader reescribe todo.
- **Recomendada:** error en el formulario con los datos conservados.
- **Gravedad:** bloqueante.
- **Va a:** Preguntas.
- **Celdas:** C1 × FA-1.
- **Conceptos:** *Cuenta vinculada*.

### P4 — Verificación lenta
- **Cita del spec:** §3.2 "Verificando…" (no menciona tiempo máximo ni salida).
- **Por qué es un hueco real:** el bróker puede tardar; sin salida el trader se queda atrapado.
- **Recomendada:** permitir salir y avisar al terminar.
- **Gravedad:** borde.
- **Va a:** Bordes.
- **Celdas:** M1 verificando × Se corta, C1 × FA-2.
- **Conceptos:** *Verificación en curso*.

(P2 y P3 siguen el mismo formato.)
```
