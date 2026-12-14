# Huecos tardíos

Huecos funcionales descubiertos **después** de aprobar un spec o un plan. Cada fila deja una regla en
`catalogo-pares.md`. Si las filas nuevas bajan con el tiempo, la skill funciona.

`Detectado en`: `plan` (al escribir el plan), `revision` (al revisar código o evidencia), `qa`, `produccion`.
`Revisor`: `no` si el spec se aprobó sin pasar por la skill (antes `recorrido`); `si` si pasó y aun así se escapó (eso es lo
que más importa mejorar).

| Fecha | Proyecto | Hueco | Detectado en | Revisor | Regla |
|---|---|---|---|---|---|
| 2026-11-11 | Atlas | La vinculación de cuenta no traía desvinculación | revision | no | D-TR-1 |
| 2026-11-15 | hermes (tablero de Ragnar) | 16 rondas de recorrido para limar el spec; hallazgos racionados por topes y por muestreo | rondas de recorrido | si | AG-1, AG-2, LG-1, LG-2, MQ-1 a MQ-4, CA-1, TC-1 y cambio de método (sin tope, matriz, saturación, varios revisores, ronda de diferencia) |
| 2026-11-16 | hermes (tablero de Ragnar) | 26 rondas y 326 ⚠: el 89% de los tardíos los creaban los parches, el 45% eran celdas estado × evento sin escribir, el 51% desacuerdos entre secciones, el 26% componentes externos leídos de a un archivo | rondas de revisión | si | ME-1 a ME-4, EX-1, EX-2 y cambio de método (terreno con índice de conceptos y tablas verificadas por script, perspectivas, refutación, gravedad, una regla en un lugar, revisión del parche en la misma ronda, corte por bloqueantes) |
| 2026-11-18 | hermes (despachos paralelos de Ragnar) | 16 vueltas del paso 6 sin converger: 10 de 11 y 4 de 5 hallazgos (vueltas 14 y 15) nacían del parche anterior; quien aplicaba escribía bordes como prosa contra el paso 5.4 (P130 generó P137); el paso 6 decía "hasta 0" sin refutación ni gravedad; el spec bajó a mecánica (flags de `git stash`, reflog, formatos) y pasó de 739 a 784 líneas; citas por número de línea de archivos en edición (P115, P133, P136) | rondas de revisión | si | cambio de método: gravedad en el paso 6, corte en 2 vueltas, spec sin mecánica, citas por ancla, control en el formato |
| 2026-11-21 | Tribu Social (ronda 4 web) | El spec decía que otra pestaña empieza de cero, pero duplicar una pestaña copia `sessionStorage` | plan | si | CO-3 |
| 2026-11-22 | Tribu Social (ronda 4 web) | Corrida 2 de la prueba: tres fallas de la corrida 1 reaparecen después de su arreglo (ids de supuestos que chocan entre la matriz y los bloques, `cubierto` contra un índice que no lista todos los conceptos con estado, una regla de estado del navegador que marca el caso pero ninguna opción lo cierra) porque cada arreglo cubrió solo el caso visto | prueba | si | cambio de método: cada aclaración vale para el caso general (numerar tras el más alto entre spec, matriz y bloques; una regla del catálogo que dispara un ⚠ debe llegar a una opción que lo cierre; el índice lista todo concepto con estado) |
| 2026-11-22 | Tribu Social (ronda 4 web) | Corrida 2 de la prueba: `check-matriz` dio exit 1 en una matriz válida (cuenta `⚠ P<n>` también dentro de la evidencia de una celda `falso:`), así que el criterio (c) no se cumplió a la primera y hubo que limpiar la matriz a mano | prueba | si | cambio de método: `check-matriz` ignora los `⚠ P<n>` de la nota `(refutación) era …` y un P refutado no exige anexo |
| 2026-11-22 | Tribu Social (ronda 4 web) | Corrida 2: siete huecos que solo aparecieron al planear (continuidad entre pantallas sin camino, lo que mostraba el destino viejo, el servidor que sigue aceptando lo que la pantalla quitó, un escritor sin nombrar, nombres literales que no coinciden, el contrato de una respuesta, dos mecanismos sobre un evento) | plan | si | NV-1, NV-2, PE-3, LG-3, EX-3, DP-3, CO-4 |
