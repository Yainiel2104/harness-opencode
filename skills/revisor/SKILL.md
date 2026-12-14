---
name: revisor
description: Úsala al escribir un spec (modo `redactar`), después de escribir un spec o un plan y antes de que el usuario lo apruebe, cuando pida ver cómo quedaría una funcionalidad paso a paso o validar huecos; con `plan` para comprobar que el plan cubre cada paso; con `aprender` cuando aparezca un hueco tarde.
---

# Revisor

El usuario lleva muchos proyectos a la vez y no puede leer cada spec con calma. Esta skill le muestra
**lo que va a vivir el usuario final** paso a paso (el documento se llama *recorrido*) y saca a la luz lo
que el spec no dice. El usuario aprueba el recorrido; el spec queda detrás como documento técnico.

**Meta: una pasada sobre el spec y una sobre el plan.** Una pasada de revisión LLM sobre el spec y una
sobre el plan. "Listo" es: los scripts en 0 errores + 0 bloqueantes abiertos + el OK del usuario. Nunca es
"un revisor nuevo no encuentra nada": esa condición no converge (26 rondas en un tablero de tareas, 16
vueltas en despachos paralelos, 7 rondas en otro spec), y el 89% de los hallazgos tardíos los creaban los
parches de la pasada anterior. Por eso el terreno nace con el spec, los bloques se revisan antes de
preguntar y después de aplicar solo corren scripts, y cada corrida deja su fila en `references/registro-pasadas.md`.

## Modos

| Invocación | Modo | Salida |
|------------|------|--------|
| `/revisor redactar <tema o borrador>` | Redactar | Spec escrito con `references/plantilla-spec.md`, con el terreno y las tablas dentro |
| `/revisor <spec.md>` (o sin argumento, con el spec de la sesión) | Revisión (una pasada) | `recorrido-<slug>.md`, `.terreno.md`, `.matriz.md`, `.bloques.md` y `.parche.md` en la carpeta del spec |
| `/revisor plan <plan.md> [<recorrido.md>]` | Cobertura | `check-cobertura.mjs` y `## Cobertura del plan` al final del recorrido |
| `/revisor aprender "<hueco>"` | Aprender | Regla nueva en el catálogo + fila en `references/huecos-tardios.md` |

## Reglas que no se negocian

- **Ojos nuevos.** Lo revisa quien no lo escribió. Subagentes con `model: "opus"` y una descripción que
  empiece por `Review revisor`, para que el guardia de modelos los reconozca. Se les pasan **solo rutas**
  (spec, terreno, catálogo, formato, su encargo), nunca la conversación. Sin herramienta de subagentes,
  relee el spec como un tercero exigente.
- **Solo lo que dice el spec.** Cada paso sale de una frase del spec. Lo que el spec no dice se marca ⚠
  con la cita textual que prueba el vacío. Nada se da por `cubierto` sin cita, y la cita de una celda
  `cubierto` nombra **todos** los lugares del índice de conceptos que escriben ese valor. **Toda cita al
  spec es `§<id sin espacios> "<texto textual>"`** (por ejemplo `§C1 "se ve el error"`,
  `§3.2 "si la verificación falla"`). Nunca por número de línea: `check-citas.mjs` rechaza `L<número>`.
  Una palabra entre el ancla y la cita (`§C9 dice "…"`) se verifica igual; con dos o más ya es prosa.
- **Sin tope de hallazgos.** Un tope hace racionar. Lo que se acota es lo que lee el usuario.
- **Lenguaje del usuario final** en los recorridos. El terreno, la matriz y el anexo citan el spec tal cual.
- **Al usuario solo se le pregunta lo que decide:** un ⚠ con dos o más salidas de valor parecido, o uno
  que cambia una decisión que el usuario ya tomó. El resto se aplica con la recomendada y se le informa.
- **El revisor propone el texto exacto; nadie lo reescribe al aplicar.** Por cada ⚠ que sobrevive a la
  refutación, el revisor escribe en `recorrido-<slug>.bloques.md` el texto exacto de **cada** opción
  (ediciones `Antes`/`Después`), con la opción "Fuera de alcance" en cada pregunta de `## Preguntas` (en
  Aplicados y en Bordes es opcional). Quien escribió el spec aplica con
  `aplicar-bloques.mjs`, sin reescribir nada. El spec no se edita a mano: cambia solo cuando el script
  pega un bloque (revisado, o corregido en el paso 8) o cuando vuelve a su copia de antes de aplicar.
- **Listo = scripts en 0 errores + 0 bloqueantes abiertos + el OK del usuario.** Nunca es "un revisor
  nuevo no encuentra nada": esa condición no converge.
- **Alcance congelado.** Un hallazgo que aparece después de aplicar no reabre el spec: va a
  `## Riesgos para el plan` del recorrido (riesgo + el test que lo cierra al implementar) y a
  `/revisor aprender`.
- **Máximo 2 pasadas por spec.** La segunda existe solo si el usuario pide cambios, y revisa solo los
  conceptos que esos cambios tocan. No existe una tercera: se le muestra al usuario el diagnóstico ("el
  bloque se rediseña con menos piezas") y decide él.

## Modo Redactar

Cuando el usuario dice qué quiere construir y todavía no hay spec, o trae un borrador:

1. **Lo que se construye ya está claro.** Si no lo está, eso lo resuelve el brainstorming o la
   conversación; esta skill no lo inventa.
2. **Escribe el spec con `references/plantilla-spec.md`**, con sus encabezados en ese orden y ninguno
   omitido (uno vacío dice `Ninguno.`). Cada concepto vive una sola vez en `## Definiciones` y las demás
   secciones lo citan por nombre. Una tabla `### M<n> —` por cada cosa con estado persistente, con las
   **etiquetas canónicas de ME-2** como columnas, en este orden: `Termina bien`, `Falla`, `Se corta`,
   `Reintentos agotados`, `Máquina perdida`, `Pausa o cuota`, `Volver atrás`, `Vuelta atrás falla`,
   `Llega dos veces`, `Fuera de orden`. Una que no aplica se declara dentro de la máquina con la línea
   `Eventos fijos que no aplican: <etiqueta> (<motivo>); <etiqueta> (<motivo>)`; un archivo sin máquinas
   lleva la línea `Sin máquinas de estado: <motivo>`.
   Las reglas de las tablas de estado y de `## Componentes externos` que trae la plantilla son de
   cumplimiento: `check-estados.mjs` da `estado-con-espacio` si un estado lleva espacio y
   `sin-decidir-sin-motivo` si una celda dice `⚠ sin decidir:` sin decir qué falta.
3. **El spec dice qué pasa y qué ve quien lo usa, nunca la mecánica.** Comandos, flags y formatos van al
   plan como test de aceptación.
4. **Controles del spec recién escrito**, los dos en exit 0:
   ```bash
   node <dir de la skill>/scripts/check-estados.mjs <spec>
   node <dir de la skill>/scripts/check-citas.mjs <spec> <spec>
   ```
   El segundo corre el spec contra sí mismo: una cita que no exista fuera de la propia cita es un error.
5. **Sigue con `/revisor <spec>`**: el spec queda revisado en una pasada.

## Modo Revisión (una pasada)

### 1. Terreno (una vez por spec)

Spec con `## Máquinas de estado` → el terreno son sus propias secciones; el revisor agrega en
`recorrido-<slug>.terreno.md` (formato en `references/formato.md`) el índice de conceptos (por cada
concepto de `## Definiciones`, por cada máquina `M<n>` y por cada valor que una celda `cubierto` vaya a
cubrir, con `rg`, todos los lugares que lo escriben y, aparte, los que solo lo leen) y la tabla de cada
componente externo (lo que el cambio usa y no modifica, también del propio proyecto) leído **completo una
sola vez**; las tablas `M<n>` se citan del spec, no se
copian. Spec sin esa sección → el terreno clásico de la
subsección *Spec clásico*. Lo arma la sesión principal o un subagente `Review revisor terreno`.
En los dos terrenos, un componente que no está en el repo se lee completo, una sola vez, en la versión del lockfile (`node_modules`, el paquete publicado de esa versión o context7), y `Leído:` dice de dónde salió.
En los dos terrenos, si el spec promete continuidad entre pantallas o cambia adónde llega un flujo, el terreno suma la tabla `## Navegación` (NV-1, NV-2; formato en `references/formato.md`).

En los dos casos `check-estados.mjs` sale en 0 antes de buscar:

```bash
node <dir de la skill>/scripts/check-estados.mjs <spec> --indice recorrido-<slug>.terreno.md
# spec clásico: recorrido-<slug>.terreno.md en los dos lugares
```

El script decide celdas vacías, estados no declarados, filas faltantes o duplicadas, estados trampa,
inalcanzables y los eventos fijos de ME-2; con `--indice`, además, que el índice tenga las columnas
`Lo escriben` y `Lo leen` por separado y una fila por cada concepto de `## Definiciones` y por cada
máquina. Exit 1 = el terreno no está listo. El LLM llena celdas; el script dice si la tabla cierra.

### 2. Búsqueda por perspectivas

Tres perspectivas, cada una con su artefacto. En un spec chico, un solo revisor hace las tres en orden;
si pasa de ~800 líneas o de 10 capacidades, una por subagente en paralelo, cada uno con el spec entero y
el terreno.

Cada perspectiva numera sus hallazgos con un id temporal propio —`HT<n>` Transiciones, `HD<n>` Datos e
invariantes, `HF<n>` Fallos y concurrencia— y nunca con `C`, `D`, `M`, `P`, `R` o `S` sueltos, que son del
spec: la unión los pasa a `P<n>`. Cada línea `abierta <M> <estado> × <evento> → ⚠ sin decidir: …` que
`check-estados.mjs` imprime es un hallazgo `P<n>` que ya está abierto: su bloque reemplaza esa celda.

| Perspectiva | Ataca | Catálogo |
|---|---|---|
| **Transiciones** | Las tablas de estado: celdas ⚠, cierres, pares de ciclo de vida, lo que queda marcado al cerrar | ME, CV, DP, NV |
| **Datos e invariantes** | El índice de conceptos: que todas las secciones digan lo mismo que la definición canónica, listas cerradas, ejemplos que contradicen reglas | LG, CA, PE |
| **Fallos y concurrencia** | Componentes externos, varias máquinas, cortes, reintentos, doble evento, topes, agentes | FA, MQ, CO, TC, AG, EX |

`NV` va en Transiciones porque mira lo mismo que `CV` desde el otro lado: adónde llega un flujo al cambiar de
pantalla y qué muestra al llegar.

Cada revisor llena su parte de la matriz capacidad × dimensión y hace **barridos hasta que uno salga en 0**:
el primero guiado por su artefacto, los siguientes adversariales (¿qué `cubierto` no cita a todos los
escritores?, ¿qué celda no crucé?). En la práctica bastan dos o tres (van en `## Pasadas` de la matriz).

### 3. Refutación y gravedad

Un subagente `Review revisor refutación`, con contexto limpio, recibe cada ⚠ con **solo** su afirmación y
la cita del spec (no el razonamiento de quien lo encontró) y busca en el spec el texto que ya lo cubre.
Lo refutado se anota como falso en la matriz y no pasa a bloques ni a preguntas.

**Gravedad estricta.** **Bloqueante** = necesita una decisión del usuario (dos o más salidas de valor
parecido, o cambia una decisión que el usuario ya tomó) **o** arriesga producción, datos, dinero o
seguridad. Todo lo demás es **borde**. Si una salida sigue una decisión que el usuario ya tomó (un `D<n>` del
spec), esa es la recomendada y el hallazgo no va a Preguntas: si es bloqueante (una opción revierte el `D<n>` o
arriesga producción) va a Aplicados; si es borde, a Bordes.

Con varios revisores, la unión quita duplicados por celda o concepto antes de refutar, se queda con la
gravedad más alta de cada duplicado y convierte en Pregunta, y en bloqueante, dos recomendaciones opuestas,
salvo que una de ellas siga un `D<n>`: entonces vale la regla de arriba.

### 4. Bloques por opción

Por cada ⚠ que sobrevive a la refutación, el revisor escribe en `recorrido-<slug>.bloques.md` —con el
formato de `references/formato.md`— cada opción como ediciones `Antes`/`Después`, incluida
`(fuera de alcance)` donde la pida la regla de abajo. Un ⚠ que junta varias celdas las lista todas en `Celdas`, y cada opción
responde lo que pregunta cada una: una regla del catálogo que disparó el ⚠ (por ejemplo, CO-3 y la pestaña
duplicada) tiene que llegar a una opción que la cierre. `check-matriz <matriz> <recorrido>` en 0 lo exige para
`Celdas` (`celdas-distintas`).

**Fuera de alcance y columnas.** Toda pregunta de `## Preguntas` ofrece la opción "Fuera de alcance"; en
Aplicados y en Bordes es opcional. Dos ⚠ que agregan una columna a la misma tabla se funden en un solo P:
`ediciones-solapadas` lo detecta.

Las letras de las opciones de `## Preguntas` son las mismas que los encabezados
`### P<n>-<letra>` del `.bloques.md`, y la opción `a` es siempre la recomendada. El sha256 del encabezado
`Spec:` se calcula sin `\r` (`tr -d '\r' < <spec> | sha256sum`): con CRLF da otro y sale `spec-cambiado`.

**Destino del borde.** Borde de estado → la celda de su tabla `M<n>`. Borde de regla o de desacuerdo entre
secciones → la definición canónica en `## Definiciones` (las demás secciones solo la citan por nombre).
Borde de una sola capacidad, sin estado ni regla compartida → su sección `### C<n>`, en el campo que
cambia (*Qué pasa* o *Qué ve quien lo usa*). Si otra sección lo necesita, ya es una regla: va a
`## Definiciones`. Todo borde es además un caso de test del plan. Sección `## Bordes` del recorrido que los
lista, cada uno como `- **P<n>** — <celda M<n>, definición o C<n> y campo donde quedó la recomendada>`.

Reglas de escritura de un bloque: una regla vive en su definición canónica y las demás secciones la citan
por nombre; si un ⚠ pide más de ~4 líneas o tocar más de una sección además de la canónica, se reescribe el
bloque entero; si una zona junta más ⚠ que el resto, su bloque se rediseña con menos piezas; el spec dice
qué, no cómo.

### 5. Revisión de los bloques, antes de preguntar

Subagente `Review revisor bloques` con el antes y el después de cada bloque candidato, el índice de los
conceptos que tocan, el terreno y la lista de casos de cada P
(`node <dir de la skill>/scripts/check-matriz.mjs --casos recorrido-<slug>.matriz.md`); hereda la refutación y
la gravedad. Los casos salen de las celdas `⚠ P<n>` de la matriz. Sin recorrido no salen las celdas de tablas de estado
(`M<n> <estado> × <evento>`), ni un P que solo vive en una (como el de una celda `⚠ sin decidir:`). Esas se le
pasan aparte: son las líneas `abierta` de `check-estados.mjs <spec>` (o del terreno). `check-matriz <matriz>
<recorrido>` no las compara: solo cuadra las celdas `C<n> × <dimensión>` de `Celdas`. Busca contradicciones con **cada** lugar del índice y comprueba cada caso
de la lista contra cada opción de su P: un caso que ninguna responde es un hallazgo (`caso sin respuesta`). Los
hallazgos se corrigen **en los bloques**, no en el spec. Máximo 2 vueltas: si la
vuelta 2 todavía saca bloqueantes nacidos del bloque, no hay vuelta 3 — el bloque se rediseña con menos
piezas o el hueco pasa al plan como riesgo con test.

El reporte `recorrido-<slug>.parche.md` lleva `refutación:`, `gravedad:` y `nacido-del-parche:` por hallazgo
(`sí` = el hueco existe solo con un bloque pegado, un bloque candidato o su corrección de la vuelta 1) y, en el
corte, `Salida: rediseño — <bloque>` o `Salida: plan — RP<n>` (formato en `references/formato.md`:
`## Vuelta <k> de 2` y su `Aplicados:`).

- `Aplicados:` cuenta los hallazgos vivos de la vuelta por gravedad, vayan adonde vayan.
- Un borde vivo de la vuelta 2 va a los riesgos del plan y lo dice, `- Va a: Riesgos para el plan (RP<n>)`; sin
  esa línea o con otro destino es `borde-vuelta-2-sin-plan`.
- Lo que queda de un hallazgo de una vuelta anterior se anota `- Resto de: H<k>`: un `H<k>` que no está en una
  vuelta anterior es `resto-desconocido`, y si su `nacido-del-parche` no coincide, `resto-nacido-distinto`.

Las citas del parche a texto de un bloque que todavía no está en el spec se anclan `§P<n>-<letra> "…"`; una
opción que no existe es `opcion-inexistente`. Antes de cada vuelta, y después de corregir los bloques, la prueba
en seco sin recorrido tiene que salir en 0 (anclas, solapes, check-estados de cada opción y supuestos que el spec
ya tiene; las letras y los supuestos del recorrido esperan al paso 6):

```bash
node <dir de la skill>/scripts/aplicar-bloques.mjs --probar <spec> recorrido-<slug>.bloques.md
node <dir de la skill>/scripts/check-parche.mjs recorrido-<slug>.parche.md
node <dir de la skill>/scripts/check-citas.mjs <spec> recorrido-<slug>.parche.md --bloques recorrido-<slug>.bloques.md
```

Exit 1 en el primero = un bloque no se pega o rompe el spec: se corrige el bloque antes de mandarlo al revisor.
Exit 1 en el segundo = el reporte no cumple el formato, hay una vuelta 3 o el corte no declara salida.
Exit 1 en el tercero = una cita del parche no está en el spec ni en el `Después` de su opción, o nombra una
opción que no existe (`opcion-inexistente`).

### 6. Controles antes de mostrar (los cuatro en exit 0)

Primero escribe `recorrido-<slug>.md` (formato exacto en `references/formato.md`): un recorrido por capacidad
(`Se ve:` en cada paso) y, en este orden, las preguntas, los aplicados con la recomendada, los bordes, los
supuestos, lo que no incluye, los riesgos para el plan y el anexo completo, con los campos del formato y ninguno
más: una opción no va al anexo (vive en los bloques) y un campo de más es `campo-desconocido`. Los riesgos se
escriben `- **RP<n>** — …`, o `- **RP<n>** (si P<k>-<letra>) — …` si dependen de una opción: `check-matriz` da
`riesgo-id-viejo` para un `R<n>` y `riesgo-mal-escrito` para una línea con otra forma. Después, los cuatro
controles:

```bash
node <dir de la skill>/scripts/check-citas.mjs <spec> recorrido-<slug>.md recorrido-<slug>.terreno.md recorrido-<slug>.matriz.md
node <dir de la skill>/scripts/check-matriz.mjs recorrido-<slug>.matriz.md recorrido-<slug>.md
node <dir de la skill>/scripts/aplicar-bloques.mjs --probar <spec> recorrido-<slug>.bloques.md recorrido-<slug>.md
node <dir de la skill>/scripts/check-estados.mjs <spec>   # o recorrido-<slug>.terreno.md
```

El tercero no escribe nada: prueba cada opción de cada P con las recomendadas de las demás (su ancla `Antes` está
y se puede pegar; si el spec sale en 0 en `check-estados.mjs`, el resultado también), que dos opciones elegidas
juntas no se pisen, y las letras de `## Preguntas` contra los `### P<n>-<letra>`. Sus límites, en `formato.md`.
Con recorrido, está en 0 solo si además no imprime ninguna línea `aviso pregunta-sin-fuera-de-alcance` en stderr:
cada pregunta de `## Preguntas` ofrece "Fuera de alcance".

### 7. Lo que ve el usuario

Al usuario se le pega el recorrido y las preguntas, nada más: ni el spec, ni el terreno, ni la matriz. Si pide
cambios, la segunda pasada (pasos 2 a 6, solo esos conceptos) corre aquí, y el 8 aplica las respuestas de las dos.

### 8. Aplicar (y después, solo scripts)

```bash
cp <spec> <spec>.antes-de-aplicar   # la copia para volver atrás
node <dir de la skill>/scripts/aplicar-bloques.mjs <spec> recorrido-<slug>.bloques.md --elegir P1=b,P3=c --escribir
node <dir de la skill>/scripts/aplicar-bloques.mjs --check <spec> recorrido-<slug>.bloques.md
node <dir de la skill>/scripts/check-estados.mjs <spec>   # o recorrido-<slug>.terreno.md
node <dir de la skill>/scripts/check-citas.mjs <spec> recorrido-<slug>.md recorrido-<slug>.terreno.md recorrido-<slug>.matriz.md --antes <spec>.antes-de-aplicar
```

Sin respuestas se omite `--elegir` y se aplican las recomendadas; un `--elegir` vacío sale en 2. Exit 0 en
los cuatro, y ninguna línea `abierta <M> <estado> × <evento> → ⚠ sin decidir: …` de `check-estados.mjs` (su
celda matchea `/^⚠\s*sin decidir:/i`, con cualquier grafía), = **spec listo**: una celda así sigue sin
decidir y se cierra con su bloque. La copia **no se borra**: se renombra a `recorrido-<slug>.spec-revisado.md`
(`mv <spec>.antes-de-aplicar recorrido-<slug>.spec-revisado.md`). Es el spec que citan el terreno, la matriz
y el anexo; sin ella, `check-citas` sale en 1 para siempre y nadie vuelve a mirar esas citas. **Después de
aplicar, solo scripts**: cero revisores LLM sobre el spec ya aplicado. Si uno de los tres primeros falla, el
spec vuelve a la copia (`cp <spec>.antes-de-aplicar <spec>`), se corrige el bloque o el ancla y se reaplica.

El cuarto separa lo que es registro de lo que describe el spec de hoy. Una cita que solo está en el spec
revisado vale en el anexo, el terreno y la matriz (sale contada como `del spec revisado`), pero bajo
`## Recorridos` es `cita-desactualizada`: ese paso describe un texto que un bloque reemplazó. Se arregla
reescribiendo el paso y su cita con el texto `Después` del bloque aplicado; es editar el recorrido, no
revisar el spec. Cada vez que el recorrido cambia después (por ejemplo, `## Riesgos para el plan`), el mismo
control se corre con `--antes recorrido-<slug>.spec-revisado.md`.

### 9. Después

- **Alcance congelado:** un hallazgo posterior no reabre el spec; va a `## Riesgos para el plan` (con su test).
- Se agrega la fila de la corrida a `references/registro-pasadas.md`.

### Spec clásico (sin `## Máquinas de estado`)

Un spec sin `## Máquinas de estado` se revisa con el paso de terreno clásico: el revisor arma
`recorrido-<slug>.terreno.md` aparte, con capacidades y actores, el índice de conceptos (cada término o
regla que aparece en más de una sección y cada máquina, con su definición canónica y, sacadas con `rg`, las
secciones y líneas que lo escriben y, aparte, las que solo lo leen), la tabla de cada componente externo leído completo una sola vez y una
tabla `### M<n>` por cada cosa con estado persistente. Sus bloques editan solo el spec; las tablas de
estado viven en el terreno. Por eso, en un spec clásico, el revisor escribe la respuesta recomendada de
cada borde de estado directo en la celda del terreno **antes** del paso 6. Regla única: `check-estados.mjs`
y `check-cobertura.mjs` reciben el spec si tiene `## Máquinas de estado`; si no,
`recorrido-<slug>.terreno.md`.

## Sin interfaz

Si no hay pantalla (API, job, librería, integración), el recorrido se cuenta desde **quien la consume**, y
`Se ve:` es la respuesta, el registro o el efecto comprobable. Un refactor lleva un solo recorrido: **"Lo
que no debe cambiar para el usuario"**, que coincide con los `Must keep working`.

## Modo Cobertura (`plan`)

**Modo plan determinístico,** con el plan escrito y el recorrido aprobado: `check-cobertura.mjs <recorrido>
<plan> [<spec o terreno>]`. Cada fase del plan nombra los pasos `R<n>.<k>` que implementa (en cualquier
parte de la fase), y en su bloque `**Tests de aceptación**` los pasos que prueba, las tablas `M<n>` que
convierte en test parametrizado, las respuestas y bordes `P<n>` que prueba y cada riesgo `RP<n>` que aplica
(`riesgo-sin-test` si no lo cita ninguno). Una línea de riesgo escrita con otra forma da `riesgo-mal-escrito`, y
un `R<n>` viejo o un riesgo condicional cuyo `P<k>` no tiene elección en un `.bloques.aplicado.json` que existe salen por stderr como
`aviso riesgo-id-viejo` y `aviso riesgo-condicion-sin-eleccion`, sin cambiar el exit. Un hueco del spec que
aparece al planear va a una sección `## Riesgos` del plan, con su test. Nunca reabre el spec.

```bash
node <dir de la skill>/scripts/check-cobertura.mjs recorrido-<slug>.md <plan.md> <spec o terreno> --escribir
```

El tercer argumento es el spec si tiene `## Máquinas de estado`; si no, `recorrido-<slug>.terreno.md`. Exit
0 = el plan cubre los pasos, las tablas, las respuestas, los bordes y cada riesgo `RP<n>` que aplica; el script
escribe `## Cobertura del plan` al final del recorrido (formato en `references/formato.md`). Al usuario se le
muestran solo los ⚠ y las fases sin paso; sin ⚠: "El plan cubre los N pasos del recorrido."

## Modo Aprender

Cuando el usuario cuenta un hueco descubierto después de aprobar (revisión del código, QA, producción), o
cuando una revisión necesitó demasiadas rondas:

1. Redacta la regla general que lo habría atrapado, como pregunta verificable, en la categoría que
   corresponda de `references/catalogo-pares.md` (o en su dominio; si no existe, créalo). Si el hueco es
   del método y no de una regla, propone el cambio al paso de esta skill que lo habría evitado.
2. Muéstrasela al usuario y espera su OK antes de escribirla.
3. Agrega la fila en `references/huecos-tardios.md`.
4. Si `claude-skills` es un repo git, commit en convención (`feat(revisor): regla <tema>`), sin atribución
   de IA. No hagas push sin que el usuario lo pida.

## Integración con el harness

- **Flujo:** brainstorming → `/revisor redactar` → `/revisor` → `/plan-fases` → `/revisor plan`. El ruteo
  del harness (`~/.config/opencode/plugins/harness/routing-map.js`) lo inyecta en cada sesión, así que no hace falta
  recordarlo a mano. La evidencia final sigue los pasos del recorrido y captura cada `Se ve:`.
- **Tablero de Ragnar:** su plan (`ragnar/docs/plan-tablero-tareas.md`) describe el bucle viejo
  `recorrido-revision → redactando-spec`. No se toca aquí: queda anotado como consumidor que se ajusta
  cuando se implemente.
