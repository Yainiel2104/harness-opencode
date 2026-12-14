# Fase 4 · Contenido de la app

Play Console → Política y programas → Contenido de la app. Claude escribe **todas** las respuestas en
`play-store/formularios/contenido-app.md`, una sección por pantalla, derivadas de `hechos.md` (cada
una con el `archivo:línea` que la sustenta). El usuario solo las copia.

Una tarea ya completada aparece tachada y no es enlace: para editarla, entra a la pestaña de
declaraciones y pulsa Administrar. Los nombres de menú se dan de memoria: si el usuario no encuentra
una pantalla, pide captura.

## Cómo responder cada pantalla

| Pantalla | Respuesta | Se deriva de |
|----------|-----------|--------------|
| Política de privacidad | URL pública de fase 2 | Página verificada con 200 y `<title>` correcto |
| Acceso a la app | Si hay login: "Todo o parte de la app está restringida" + usuario y contraseña de una **cuenta de revisor que no use Google** (correo + contraseña) e instrucciones (si hay 2FA o biometría, cómo evitarla). Sin login: "Sin restricciones" | `hechos.md` → login. Crea la cuenta de revisor en el backend con OK y anótala en `formularios/` (sin que sea una cuenta real de usuario) |
| Anuncios | Sí/No según el código (AdMob u otro SDK de anuncios) | Dependencias y plugins |
| Clasificación de contenido (IARC) | Cuestionario que responde el usuario: deja las respuestas sugeridas pregunta por pregunta (violencia, sexo, lenguaje, drogas, apuestas, interacción entre usuarios, UGC, ubicación, compras). Una app de trading no es "apuestas" pero sí permite operar en mercados financieros: decláralo si el cuestionario lo pregunta. Declara **interacción entre usuarios, UGC, chat y voz** si existen; compras o apuestas simuladas si aplican; violencia, sexo, drogas: No salvo que la app los tenga | Funciones reales |
| Público objetivo | La edad mínima de los términos (p. ej. 18+). Elegir menores activa la política de Familias, mucho más estricta | Términos y pantalla de registro |
| Apps de noticias | No, salvo que la app sea un medio | — |
| Apps de rastreo de contactos / salud pública | No | — |
| Funciones financieras | Declara según hechos. **Mira `bloqueantes.md` #1 antes de responder**: con cuenta personal, declarar banca, préstamos, trading, fondos o cripto produce rechazo | Funciones reales |
| Salud, VPN, gobierno | No, salvo que existan | En **Apps de salud** marca solo "Mi app no tiene funciones de salud". Revisa casilla por casilla: "Estudios de investigación, ensayos clínicos y comunidades de pacientes" (sección Investigación con seres humanos) es fácil de marcar sin querer en una app de comunidad y provoca el rechazo "solo organizaciones" (caso Tribu, 2.º rechazo, 2026-11-12) |
| Eliminación de cuenta | URL pública de fase 2 (sin sesión) y qué datos se borran | Página verificada |
| Seguridad de los datos | Ver más abajo | Datos de `hechos.md` |
| Permisos de servicios en primer plano | Ver más abajo | Manifest final |
| Estándares de seguridad infantil (CSAE) | Solo apps sociales o de citas: URL pública + correo de contacto | Página de fase 2 |
| ID de publicidad | Declara que **no** si `aapt dump permissions <apk> \| rg -i 'ad_id\|adservices'` no muestra AD_ID y no hay AdMob ni Firebase Analytics | Comando sobre el APK/AAB |

## Seguridad de los datos

1. **¿Recoge o comparte datos?** Sí si la lista de `hechos.md` no está vacía.
2. **¿Cifrado en tránsito?** Sí si todo va por HTTPS/WSS (verifícalo en la URL de API).
3. **¿Se puede pedir el borrado?** Sí, con la URL de eliminación.
4. **Por cada tipo de dato**, cuatro respuestas:
   - **Recopilado / compartido.** *Compartir* es enviar datos a un tercero que no es proveedor de
     servicio que procesa por cuenta de la app. Un proveedor de hosting, de correo o de voz que
     procesa en tu nombre no cuenta como compartir. Compartir solo si hay terceros que reciben datos
     para sus propios fines (anuncios, analytics de terceros, brokers que no son el servicio).
   - **¿Procesado de forma efímera?** **No** si se guarda en servidor o BD. **Sí** solo si pasa en
     tiempo real sin guardarse (Tribu: voz en vivo por LiveKit sin grabar = Sí; correo, nombre, ID,
     fotos, videos, mensajes y publicaciones = No).
   - **¿Obligatorio u opcional?** Obligatorio si sin él no se puede usar la app (correo para el
     registro); opcional si el usuario puede omitirlo.
   - **Finalidad**: Funcionalidad de la app, Gestión de cuenta, Seguridad / prevención de fraude. Sin
     "publicidad" si no hay anuncios.
5. **Mapa de tipos de datos de Play**:

| Dato de la app | Tipo en Play |
|----------------|--------------|
| Correo | Información personal → Dirección de correo |
| Nombre, apellido | Información personal → Nombre |
| ID de usuario / de cuenta | Información personal → ID de usuario |
| Fecha de nacimiento | Información personal → "Otra información" (no hay tipo propio) |
| País, idioma | Información personal → "Otra información" (el país por IP no es ubicación precisa) |
| IP | Actividad en la app o Información y rendimiento de la app → según uso; si solo es seguridad, "Otro" |
| Operaciones, saldos, credenciales de brokers | Información financiera → "Otra información financiera" (y las credenciales: Información personal → "Otra información") |
| Fotos, videos, audio | Fotos y videos / Archivos de audio |
| Mensajes, posts | Mensajes → "Otros mensajes en la app" / Contenido de la app |
| Llave biométrica | No se recoge si la llave nunca sale del dispositivo (la biometría la maneja el SO) |
| Identificador de dispositivo | ID de dispositivo u otros ID |
| Crashes y rendimiento | Solo si hay crash reporting; si no, no se declara |

6. **Contraseña**: el hash se guarda; en Play se declara como "Otra información" dentro de
   *Información personal* o se omite si el equipo decide no declararla: déjalo como decisión del
   usuario con la recomendación de declararla.

## Permisos de servicios en primer plano

Si el manifest final trae `FOREGROUND_SERVICE_*` (micrófono, reproducción multimedia, ubicación...),
Play pide por cada tipo una **justificación** y un **enlace a un video** (URL, no archivo):

- YouTube **No listado** (Privado no sirve) o Drive "cualquiera con el enlace".
- El video muestra la función que usa el servicio, con la app **minimizada** y la notificación
  visible. Un mismo video puede cubrir micrófono y reproducción si muestra ambas cosas.
- Claude escribe en `videos/LEEME.md`: qué permiso, qué función lo usa, qué grabar, y el texto de
  justificación listo para pegar. El usuario graba, sube y pega el enlace.
- Si la app **no tiene servicios en primer plano** (comprobado en el manifest), lo dice
  `videos/LEEME.md` y no hay nada que grabar.

## CSAE (apps sociales o de citas)

La pantalla "Estándares de seguridad infantil" pide URL pública de los estándares y un contacto. Usa
`assets/seguridad-infantil.html` (fase 2). El texto es un compromiso legal: lo aprueba el dueño. Apps
que no son sociales y no tienen UGC: la pantalla no aparece, o se declara que no aplica.

## Formato de `contenido-app.md`

Por cada pantalla: título exacto de Play, **qué elegir/escribir** (texto para pegar), de dónde sale
(`archivo:línea`) y, si hay dudas, la marca ⚠ con la pregunta para el usuario.
