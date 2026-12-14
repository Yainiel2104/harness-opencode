# revisor

Muestra cómo va a usar el usuario final una funcionalidad ya terminada, paso a paso, a partir del spec
(el *recorrido*), y saca a la luz lo que el spec no dice. Tú apruebas el recorrido, que se lee en un
minuto. El spec queda detrás como documento técnico.

## Uso

| Comando | Qué hace |
|---------|----------|
| `/revisor redactar <tema o borrador>` | Escribe el spec con `references/plantilla-spec.md`: sus secciones y sus tablas de estado nacen con el spec, y los dos controles del spec recién escrito (`check-estados.mjs` y `check-citas.mjs`) salen en 0 |
| `/revisor <spec.md>` | Revisión de una pasada: `recorrido-<slug>.md` (recorridos, preguntas, aplicados con la recomendada, bordes, supuestos, lo que no incluye, riesgos para el plan y el anexo), `recorrido-<slug>.terreno.md`, `.matriz.md`, `.bloques.md` y `.parche.md` |
| `/revisor plan <plan.md>` | Comprueba que cada paso del recorrido aprobado, cada tabla de estado, cada respuesta y borde y cada riesgo `RP<n>` que aplica tengan fase que lo implemente y lo pruebe |
| `/revisor aprender "<hueco>"` | Convierte un hueco descubierto tarde en regla del catálogo y lo anota en el registro |

## Cómo trabaja en una pasada

1. **Redactar con plantilla:** el spec nace con sus secciones obligatorias y con una tabla `M<n>` por cada
   cosa con estado, así el terreno no se arma aparte ni se descubre después.
2. **Buscar por perspectivas** (transiciones; datos e invariantes; fallos y concurrencia), con barridos
   hasta que uno salga en 0.
3. **Refutar** con contexto limpio y **gravedad estricta**: bloqueante es lo que necesita una decisión del
   usuario o arriesga producción, datos, dinero o seguridad; todo lo demás es borde.
4. **Bloques revisados, antes de preguntar:** cada ⚠ que sobrevive se escribe en
   `recorrido-<slug>.bloques.md` como el texto exacto de cada opción, y un revisor los mira en esta
   misma pasada, después de `aplicar-bloques.mjs --probar <spec> <bloques>` en 0 (sin recorrido todavía),
   con los casos que lista `check-matriz.mjs --casos <matriz>`; las citas de su parche se comprueban contra los
   bloques con `check-citas.mjs <spec> <parche> --bloques <bloques>`. Sus hallazgos se corrigen en los bloques, no en
   el spec: máximo dos vueltas.
5. **Controles por script:** `check-citas.mjs`, `check-matriz.mjs`, `aplicar-bloques.mjs --probar` (cada
   opción de cada pregunta, sin escribir) y `check-estados.mjs` en 0 antes de mostrar el recorrido.
6. **Preguntar:** al usuario solo lo que decide. El resto se aplica con la recomendada y se le informa. Si
   pide cambios, la segunda pasada revisa solo esos conceptos y corre aquí, antes de aplicar.
7. **Aplicar por script:** una copia del spec (`<spec>.antes-de-aplicar`), `aplicar-bloques.mjs --elegir …
   --escribir`, `aplicar-bloques.mjs --check`, `check-estados.mjs` sobre el spec y `check-citas.mjs --antes
   <copia>`. Nadie reescribe el spec y después de aplicar no corre ningún revisor LLM: si un script falla, el
   spec vuelve a la copia, se corrige el bloque o el ancla y se reaplica. Al final la copia queda como
   `recorrido-<slug>.spec-revisado.md`: es el spec que citan el terreno, la matriz y el anexo.

## El mismo archivo sirve tres veces

- **Aprobar:** es lo único que lees.
- **Plan:** `/revisor plan` exige que cada paso tenga fase y cada tabla de estado su test.
- **Evidencia:** cada paso termina en `Se ve: …`, que es lo que se captura al final.

## Tests del verificador

Un solo comando, desde la raíz del repo:

```bash
node --test revisor/scripts/check-estados.test.mjs revisor/scripts/check-parche.test.mjs revisor/scripts/check-citas.test.mjs revisor/scripts/check-matriz.test.mjs revisor/scripts/aplicar-bloques.test.mjs revisor/scripts/check-cobertura.test.mjs revisor/scripts/aceptacion/check-estados.acept.test.mjs revisor/scripts/aceptacion/check-parche.acept.test.mjs revisor/scripts/aceptacion/check-citas.acept.test.mjs revisor/scripts/aceptacion/check-matriz.acept.test.mjs revisor/scripts/aceptacion/aplicar-bloques.acept.test.mjs revisor/scripts/aceptacion/check-cobertura.acept.test.mjs revisor/scripts/aceptacion/check-estados-nombres.acept.test.mjs revisor/scripts/aceptacion/check-citas-anidadas.acept.test.mjs revisor/scripts/aceptacion/check-parche-destinos.acept.test.mjs revisor/scripts/aceptacion/check-matriz-casos.acept.test.mjs revisor/scripts/aceptacion/check-cobertura-riesgos.acept.test.mjs revisor/scripts/aceptacion/aplicar-bloques-fuera-de-alcance.acept.test.mjs revisor/scripts/aceptacion/check-citas-bloques.acept.test.mjs revisor/scripts/aceptacion/check-matriz-riesgos.acept.test.mjs
```

## Instalación en Claude Code (Windows, PowerShell)

From the root of this repo:

```powershell
New-Item -ItemType Junction -Path "$HOME\.claude\skills\revisor" -Target "$PWD\revisor"
```

Con el junction, las reglas que agrega `/revisor aprender` quedan en este repo y se usan al instante.
