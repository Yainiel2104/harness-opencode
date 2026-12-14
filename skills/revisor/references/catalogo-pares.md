# Catálogo de pares y bordes

Cada regla es una pregunta que el revisor le hace al spec. Solo se aplica si el spec toca lo que
nombra la regla. Las reglas aprendidas (sección "Dominios") van primero: salen de huecos reales.

Las reglas no se borran ni se renumeran. Una regla que dejó de servir se marca `(retirada AAAA-MM-DD: motivo)`.

## Dominios (reglas aprendidas)

### Trading y cuentas vinculadas

- **D-TR-1** (Atlas, 2026-11-11) Toda cuenta que se vincula tiene su desvinculación, y el spec dice
  qué pasa con lo que depende de ella: ejecuciones abiertas, señales del muro, copias y registros.
- **D-TR-2** (Atlas, 2026-11-11) Una cuenta vinculada puede desconectarse sola (contraseña cambiada en
  el bróker, servidor caído, sesión vencida). ¿Qué ve el trader, se le avisa y cómo reconecta?
- **D-TR-3** (Atlas, 2026-11-11) ¿Se pueden cambiar los datos de la cuenta (contraseña, servidor) sin
  desvincular y volver a vincular?

## Máquinas de estado y cierres

- **ME-1** (hermes, 2026-11-16) Todo lo que tiene estado persistente (tarea, despliegue, estación,
  cuenta) tiene su tabla estados × eventos en el terreno, con los estados anormales (a medias,
  desconocido, fallido, vuelto atrás). ¿Cada celda dice el estado siguiente, lo que queda marcado y lo que
  se ve?
- **ME-2** (hermes, 2026-11-16) Eventos fijos que toda tabla cruza, además de las acciones de cada actor,
  con estas etiquetas y en este orden: `Termina bien`, `Falla`, `Se corta`, `Reintentos agotados`,
  `Máquina perdida`, `Pausa o cuota`, `Volver atrás`, `Vuelta atrás falla`, `Llega dos veces`,
  `Fuera de orden`. `Se corta` cubre también el tiempo vencido; `Pausa o cuota`, una pausa o una cuota
  agotada; `Volver atrás`, el usuario que pide deshacer. Las columnas de toda tabla de estado se escriben
  así, tal cual, después de las acciones de cada actor. Una etiqueta que no aplica a la máquina se declara
  dentro de ella con la línea
  `Eventos fijos que no aplican: <etiqueta> (<motivo>); <etiqueta> (<motivo>)`; un archivo sin máquinas
  lleva la línea `Sin máquinas de estado: <motivo>`. `check-estados.mjs` da por faltante una etiqueta que no
  es columna ni está declarada, y por inválida una declaración sin motivo o con un nombre que no es de la
  lista.
- **ME-3** (hermes, 2026-11-16) Al cerrar (bien, mal, a mano o por pérdida), ¿qué queda marcado en cada
  cosa que dependía de lo cerrado, y lo decide una sola regla o cada botón la suya?
- **ME-4** (hermes, 2026-11-16) Varias cosas a la vez (un grupo, un lote): ¿qué marca cada una cuando
  algunas terminan y otras no?

## Componentes externos

- **EX-1** (hermes, 2026-11-16) El diseño depende de un plugin, CLI, API o servicio: ¿se leyó completo
  (hooks, scripts, configuración, `--help`, esquema, documentación) y está su tabla "qué hace × qué pasa
  aquí" en el terreno? ¿Qué versión está instalada de verdad?
- **EX-2** (hermes, 2026-11-16) Si el componente se reemplaza, se envuelve o se reenvía (un binario
  mínimo, un proxy), ¿qué comandos, rutas y procesos del componente real dejan de llegar?
- **EX-3** (tribu, 2026-11-22) Cada nombre de ruta, de pantalla o texto de
  botón que el spec cita literal se verifica contra el código base. El que no coincide es un hueco, no un
  detalle.

## Ciclo de vida (pares)

- **CV-1** Todo lo que se crea, ¿se puede ver, editar y borrar? Si no se puede, el spec lo dice.
- **CV-2** Vincular ↔ desvincular · conectar ↔ desconectar · suscribir ↔ cancelar · invitar ↔ revocar ·
  seguir ↔ dejar de seguir · publicar ↔ despublicar · activar ↔ pausar ↔ reanudar. ¿Está la inversa?
- **CV-3** Lo que se configura al inicio (credenciales, preferencias, límites), ¿se puede cambiar después?
- **CV-4** ¿Hay una acción irreversible? Entonces lleva confirmación, y el spec dice si se puede deshacer.

## Dependientes

- **DP-1** Al borrar, desvincular o cancelar algo, ¿qué pasa con lo que cuelga de ello? Opciones típicas:
  bloquear hasta que no haya dependientes, borrar en cascada, dejar huérfano con aviso, archivar.
- **DP-2** ¿Otro proyecto o servicio consume esto (contrato, API, librería)? ¿Qué ve ese consumidor
  durante y después del cambio?
- **DP-3** (tribu, 2026-11-22) Si el cambio toca la respuesta de un servidor (un
  campo, un código de error, un estado), el terreno nombra el contrato de integración que la describe, si
  existe, y el borde lo cita.

## Fallos

- **FA-1** Datos inválidos: ¿qué ve el usuario y conserva lo que escribió?
- **FA-2** El servicio externo falla o tarda (bróker, pasarela de pago, API de anuncios): ¿qué ve el
  usuario, se reintenta solo, se le avisa al terminar?
- **FA-3** La sesión o el token vencen a mitad del flujo: ¿pierde lo que estaba haciendo?
- **FA-4** Móvil sin red o con red intermitente: ¿qué se ve y qué pasa al volver la red?

## Estados

- **ES-1** Vacío: la primera vez, sin datos. ¿Qué ve y qué se le invita a hacer?
- **ES-2** Cargando o procesando: ¿qué ve mientras espera y puede salir de la pantalla?
- **ES-3** Muchos: ¿paginación, búsqueda o filtro cuando la lista crece?

## Permisos

- **PE-1** ¿Quién puede hacer esto (rol, plan, dueño)? ¿Qué ve quien no puede?
- **PE-2** ¿Qué pasa si otro usuario intenta actuar sobre algo que no es suyo?
- **PE-3** (tribu, 2026-11-22) Cada "la pantalla ya no ofrece X" pregunta si el
  servidor sigue aceptando X cuando el pedido se arma a mano. La respuesta va como regla del servidor o
  como supuesto `S<n>`.

## Concurrencia y dispositivos

- **CO-1** Doble clic o doble envío: ¿se crea dos veces?
- **CO-2** Dos dispositivos o pestañas a la vez: ¿qué ve cada uno cuando el otro cambia algo?
- **CO-3** Estado guardado en el navegador (`sessionStorage`, `localStorage`, cookies): ¿qué pasa al duplicar la pestaña, al abrir un enlace en otra pestaña y con dos pestañas abiertas a la vez? Duplicar copia `sessionStorage`; `localStorage` y las cookies se comparten.
- **CO-4** (tribu, 2026-11-22) Cuando dos mecanismos de la
  plataforma escuchan el mismo evento (el historial del navegador y un modal, dos manejadores del botón
  atrás) y el spec no cita una medición de cómo se ordenan, la matriz lo marca `supuesto S<n>` con
  "sin medir" en la evidencia, y un riesgo `RP<n>` pide medirlo antes de tocar código. Si el spec cita la
  medición, la celda la cita y no hay riesgo.

## Avisos y rastro

- **AV-1** Si algo termina o cambia en segundo plano, ¿cómo se entera el usuario (notificación, correo, aviso en la app)?
- **AV-2** ¿Necesita ver un historial de lo que pasó (ejecuciones, pagos, cambios)?

## Dinero y datos reales

- **DI-1** ¿Hay cobro, reembolso o movimiento de dinero? ¿Qué pasa si falla a mitad?
- **DI-2** ¿Se tocan datos personales? ¿El usuario puede verlos, exportarlos o borrarlos?

## Agentes y procesos automáticos

- **AG-1** (hermes, 2026-11-15) Agentes o procesos automáticos que corren con el mismo usuario del
  sistema: ¿pueden hacer lo que hace el usuario por otro camino (llamar a la UI o a la API con `curl`,
  armar cabeceras a mano, saltarse hooks de git con `--no-verify` o `core.hooksPath`, leer secretos del
  disco)? ¿Qué lo impide de verdad: un permiso del sistema o solo una instrucción?
- **AG-2** (hermes, 2026-11-15) Modo autónomo (de noche, sin el usuario): ¿puede tomar una decisión
  destructiva o irreversible, o una que el usuario ya tomó antes? ¿Tiene las herramientas para
  verificar lo que decide?

## Listas y reglas generales

- **LG-1** (hermes, 2026-11-15) Cuando el spec enumera "las acciones X, Y, Z" que llevan una protección
  (confirmación, permiso, registro), ¿qué pasa con las que no están en la lista y con las que se
  agreguen después? ¿Hay una regla general con excepciones, o una lista cerrada que se queda corta?
- **LG-2** (hermes, 2026-11-15) Un ejemplo o una lista agregados en una corrección del propio spec,
  ¿contradicen una regla de otra sección?
- **LG-3** (tribu, 2026-11-22) Una capacidad que cita un lugar donde
  algo se crea o se edita lista todos los lugares que lo crean o lo editan (la misma lista de escritores
  del terreno). Un escritor que no se nombra es un hueco.

## Varias máquinas

- **MQ-1** (hermes, 2026-11-15) Rutas absolutas o nombres de máquina: ¿qué se rompe al mover algo de
  una máquina a otra?
- **MQ-2** (hermes, 2026-11-15) Reinicio de un lado vs caída de la red del otro: ¿dan el mismo
  resultado? Si no, ¿qué ve el usuario en cada caso?
- **MQ-3** (hermes, 2026-11-15) Al dar de baja o perder una máquina, ¿qué queda instalado, con sesión
  abierta o con credenciales en ella? ¿Cómo se limpia?
- **MQ-4** (hermes, 2026-11-15) El mismo comportamiento en cada sistema operativo: ¿las pruebas de
  permisos y de rutas corren en todos?

## Un mismo resultado por varios caminos

- **CA-1** (hermes, 2026-11-15) La misma acción por dos caminos (chat y formulario, UI y Slack, dos
  pantallas): ¿cuál gana si chocan, se pierde algo y qué ve cada uno?

## Navegación y destinos

- **NV-1** (tribu, 2026-11-22) Toda promesa de continuidad entre dos pantallas ("sigue desde donde iba",
  "viene de", "vuelve a") se comprueba contra un camino real del código base: ¿qué pantalla abre a cuál,
  y con qué datos? El terreno anota, por capacidad, quién abre cada pantalla. Una promesa sin camino es
  un hueco.
- **NV-2** (tribu, 2026-11-22) Al cambiar adónde llega un flujo (una redirección, un destino después de
  guardar o de cerrar), el terreno lista lo que el destino viejo muestra al llegar (avisos, banners,
  foco, datos recargados). Cada cosa tiene destino nuevo o se descarta a propósito, por escrito.

## Topes y cupos

- **TC-1** (hermes, 2026-11-15) Topes y cupos compartidos: ¿qué pasa con lo que ocupa un recurso en una
  parte caída o desconectada? Al cambiar de modo, ¿qué valor toman los existentes?
