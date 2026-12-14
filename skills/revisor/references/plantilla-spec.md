# Plantilla del spec

Úsala con `/revisor redactar`. Los encabezados van en este orden y ninguno se omite; uno vacío dice `Ninguno.`,
salvo `## Máquinas de estado`, que sin máquinas lleva la línea `Sin máquinas de estado: <motivo>`.
El spec dice **qué pasa y qué ve quien lo usa**, nunca la mecánica: comandos, flags y formatos van al plan como test.
Toda cita a otra parte del spec es `§<id> "<texto textual>"`, nunca por número de línea.

Lo que sigue es un ejemplo completo y pequeño. Reemplázalo.

# Spec — Invitaciones a un grupo

Estado: borrador · Fecha: 2026-11-19 · Proyecto: <repo> · Commit base: `<sha>`

## Objetivo

Que el dueño de un grupo invite a otra persona por correo y que esa persona entre con un clic.

## No incluye

- Invitar a varias personas a la vez.

## Capacidades y actores

| Id | Capacidad | Actor |
| --- | --- | --- |
| C1 | Invitar a una persona | dueño |
| C2 | Aceptar la invitación | invitado |
| C3 | Vencer las invitaciones viejas | proceso automático |

## Definiciones

Cada término o regla que aparece en más de una sección se define aquí una sola vez. El resto del spec la cita por
nombre (`ver *Invitación vigente*`) y no la repite ni le agrega un "salvo…".

| Concepto | Definición canónica |
| --- | --- |
| Invitación vigente | Una invitación pendiente con menos de 7 días desde que se envió. |

## Máquinas de estado

Las reglas de la tabla, antes del ejemplo:

- Una tabla por cada cosa con estado **persistente**: sobrevive a cerrar la pantalla o a reiniciar. Si la creación
  de la cosa queda fuera de alcance, `Inicial` es el estado en que el cambio la encuentra.
- Un estado es **un solo token**: `en-curso`, nunca `en curso`. Un nombre con espacio da `estado-con-espacio`.
- Lo que todavía no está decidido se escribe `⚠ sin decidir: <qué falta>`, nunca una celda vacía: la celda queda
  abierta hasta que un bloque la cierra. Con el motivo vacío da `sin-decidir-sin-motivo`.
- `Eventos fijos que no aplican` es solo para lo que no puede pasar. Un evento que sí aplica y el borrador todavía
  no trata es una columna con `⚠ sin decidir: <qué falta>` (por ejemplo `⚠ sin decidir: si el enlace se puede
  reenviar`), no una línea de esa lista.

### M1 — Invitación (C1, C2, C3)
Estados: pendiente, aceptada*, vencida*
Inicial: pendiente
Eventos fijos que no aplican: Se corta (no hay operación larga); Reintentos agotados (no se reintenta); Máquina perdida (una sola máquina); Pausa o cuota (sin cuota); Volver atrás (aceptar no se deshace); Vuelta atrás falla (no hay vuelta atrás); Fuera de orden (un solo evento por invitación)

| Estado \ Evento | Aceptar | Vencer | Termina bien | Falla | Llega dos veces |
| --- | --- | --- | --- | --- | --- |
| pendiente | → aceptada · el invitado queda en el grupo y ve el grupo · §C2 "entra al grupo con un clic" | → vencida · el enlace deja de servir · §C3 "deja de servir a los 7 días" | imposible: no hay operación en curso | = pendiente · el invitado ve "No pudimos aceptar, intenta de nuevo" · §C2 "intenta de nuevo" | imposible: el segundo clic llega con la invitación ya aceptada (ver fila aceptada) |
| aceptada | = aceptada · ya está en el grupo y lo ve · §C2 "entra al grupo con un clic" | imposible: ya aceptada | imposible: no hay operación en curso | imposible: no hay operación en curso | = aceptada · el segundo clic ve el grupo · §C2 "entra al grupo con un clic" |

## Comportamiento por capacidad

### C1 — Invitar a una persona
- **Qué pasa:** el dueño escribe un correo y se crea una invitación pendiente (ver *Invitación vigente*).
- **Qué ve quien lo usa:** "Invitación enviada" y la persona en la lista de pendientes.
- **Si falla:** "No pudimos enviar la invitación" y el correo escrito se conserva.

### C2 — Aceptar la invitación
- **Qué pasa:** el invitado entra al grupo con un clic mientras la invitación está vigente.
- **Qué ve quien lo usa:** el grupo abierto.
- **Si falla:** "No pudimos aceptar, intenta de nuevo" y la invitación sigue pendiente.

### C3 — Vencer las invitaciones viejas
- **Qué pasa:** una invitación pendiente deja de servir a los 7 días.
- **Qué ve quien lo usa:** el invitado que abre un enlace vencido ve "Esta invitación venció; pídele una nueva al dueño".
- **Si falla:** el proceso vuelve a correr al día siguiente; mientras tanto el enlace sigue sirviendo.

## Componentes externos

Lo que el cambio **usa y no modifica**, también del propio proyecto. Lo que el cambio modifica no va aquí: va en
las capacidades.

| Componente (versión verificada) | Qué hace | Qué pasa en este diseño |
| --- | --- | --- |
| Servicio de correo | Envía el correo con el enlace | Si no responde, C1 muestra su error |

## Decisiones

| # | Decisión | Por qué |
| --- | --- | --- |
| D1 | Las invitaciones vencen a los 7 días | Un enlace viejo reenviado no debe dar acceso |

## Supuestos

- **S1** — El dueño ya está identificado cuando invita.
