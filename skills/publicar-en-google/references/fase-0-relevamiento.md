# Fase 0 · Relevamiento

Objetivo: `play-store/hechos.md`, la única fuente de verdad para todo lo que se declara en Play.
Cada dato lleva `archivo:línea` o el comando que lo probó. Lo que no se pudo probar va en
"Huecos", no se adivina.

Si el repo es grande, delega la lectura a un subagente con esta lista y pídele respuesta concisa con
rutas. No leas el repo entero en el hilo principal.

## Qué relevar

1. **Repo**: rama principal (puede ser `master`), si está limpia, worktrees con trabajo sin mergear (no se publica desde un
   worktree). Carpeta del proyecto Expo. ¿CNG (`android/` gitignoreado) o nativo versionado?
2. **Config**: `app.json` / `app.config.*`: nombre, `version`, `android.package`, icono (ruta y px),
   adaptive icon, `permissions`, `blockedPermissions`, plugins, `owner` y `projectId` de EAS.
3. **eas.json**: perfiles, `appVersionSource`, `autoIncrement`, env por perfil, variables de EAS de
   tipo archivo (`GOOGLE_SERVICES_JSON`). **Banderas `EXPO_PUBLIC_*` que encienden o apagan
   funciones** (en ATLAS, `SIGNALS_LIVE=false` en `production` dejaba el AAB sin las funciones de
   trading): busca dónde se leen y anota qué función falta en el build que se va a publicar. La ficha
   describe lo que trae ese build, no lo que existe en el código.
4. **Permisos finales**: los que suman los plugins (webrtc agrega CAMERA y SYSTEM_ALERT_WINDOW,
   notify-kit agrega FOREGROUND_SERVICE_*, expo-screen-capture agrega READ_MEDIA_IMAGES...). Si hay
   un build, la lista real sale del manifest del APK/AAB: `aapt dump permissions` o el detalle del
   build en Play Console.
5. **Funciones reales** (leyendo pantallas, no el README): login (correo, Google, biometría),
   contenido generado por usuarios (posts, comentarios, chat, voz, fotos), **reportar y bloquear
   para el usuario final** (verificarlo en el código; moderación de admin no cuenta), pagos y
   suscripciones, anuncios, push, cámara, micrófono, ubicación, contactos, servicios en primer
   plano, analytics y crash reporting.
6. **Datos que recoge y adónde van**: por tipo (correo, nombre, teléfono, fecha de nacimiento,
   país, fotos, videos, audio, datos financieros, credenciales de brokers, IP, identificadores de
   dispositivo). ¿Se comparten con terceros? ¿Viajan cifrados (HTTPS)? ¿Se pueden borrar?
7. **Borrado de cuenta**: ¿existe dentro de la app? ¿Existe una URL pública que funcione **sin
   sesión**? Play exige las dos cosas.
8. **Páginas legales**: privacidad, términos, eliminación de cuenta, seguridad infantil. Ruta en el
   código, URL, y si responden 200 con contenido real en producción (un SPA da 200 en cualquier
   ruta: mira el `<title>`).
9. **Público**: edad mínima en términos y en la UI. ¿Pide fecha de nacimiento?
10. **Categoría y declaraciones especiales**: ¿social o citas (pide CSAE)? ¿finanzas, trading,
    préstamos, cripto (declaración de funciones financieras)? ¿salud, noticias, gobierno?
    **Regla dura:** con cuenta personal, una app con funciones financieras (trading, copy trading,
    banca, préstamos, cripto), salud, VPN o gobierno, o con categoría/etiquetas de Finanzas,
    Inversiones o Criptomonedas, será rechazada ("solo organizaciones"). Pregunta qué tipo de cuenta
    tiene el usuario y, si hay choque, ponlo como BLOQUEANTE #1 (ver `bloqueantes.md`).
11. **Marca**: icono 1024, logo con transparencia, colores (`colores.json`, theme), fuente.
12. **Contacto**: correo de soporte público, responsable legal (razón social), sitio web.
13. **Estado de la consola**: pregunta al usuario qué ya hizo (app creada, verificación, builds subidos, revisiones y rechazos con su motivo) y anótalo en el README. No se asume que se parte de cero.
14. **Pagos externos**: ¿la app desbloquea funciones con una compra hecha fuera (Hotmart, web)? Anótalo como riesgo de la política de pagos de Play y no lo menciones en la ficha.
15. **Firma**: `eas credentials -p android` o el build: SHA-1 y SHA-256 del keystore de EAS. Si hay
    Google Sign-In, qué huellas tiene el cliente OAuth de Android.

## Formato de `hechos.md`

Secciones con el mismo orden de arriba. Al final, **Huecos** (lo que falta o no se pudo probar) y
**Bloqueantes** (lo que impide publicar, ver `bloqueantes.md`). Muéstrale los bloqueantes al usuario
antes de seguir: son decisiones suyas.
