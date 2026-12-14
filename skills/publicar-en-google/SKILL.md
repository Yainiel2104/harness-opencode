---
name: publicar-en-google
description: Úsala cuando el usuario pida publicar, subir o preparar una app Android (Expo/EAS) en Google Play o Play Console; cuando pregunte qué responder en una pantalla de Play Console (verificación de desarrollador, ficha, Seguridad de los datos, clasificación, prueba cerrada, testers, acceso a producción); o cuando pida armar la carpeta play-store con textos, gráficos y respuestas.
---

# Publicar en Google Play

Lleva una app Android de Expo/EAS desde cero hasta producción en Google Play con una **cuenta de
desarrollador personal**. Claude prepara todo lo que se puede producir sin las manos del usuario y
lo deja en `play-store/`, en la raíz del repo de la app. Al usuario le quedan solo los clics en Play
Console, las capturas, los videos de permisos y conseguir testers.

Caso que la originó: Tribu Social (`com.tradestars.tribusocial`), llevada a prueba cerrada en noviembre de 2026.

## Invocación

| Invocación | Qué hace |
|------------|----------|
| `/publicar-en-google` | Fase 0, luego prepara todas las fases que no necesitan OK y deja `play-store/` completa |
| `/publicar-en-google <n>` | Ejecuta o retoma solo la fase `n` |
| `/publicar-en-google estado` | Lee `play-store/README.md` y dice qué falta y de quién es el turno. Si no hay README, pregunta el estado real de la consola (fase, rechazos) |
| Captura de una pantalla de Play Console | Ubica la pantalla en las referencias y responde con los hechos de `play-store/hechos.md` |

## Reglas que no se negocian

- **Cada afirmación que va a Play se verifica en el código.** Textos de la ficha, formularios y
  páginas públicas describen la app real, no la que debería ser. En Tribu se escribió "puedes
  reportar y bloquear usuarios" y la app no lo tenía: es mentira en la ficha y motivo de rechazo.
  Lo que no está en `hechos.md` con su `archivo:línea` no se afirma. La ficha no menciona pagos ni compras externas (Hotmart, etc.).
- **Si ya hay material** (textos, gráficos, páginas), úsalo como insumo, no lo borres: audita cada afirmación contra el código, corrígela en `play-store/` y anota la diferencia en `hechos.md`.
- **Sin OK no sale nada del repo:** builds de EAS (cuestan y tardan), deploy de páginas, commit y
  push en el repo de la app. Agrupa lo que necesita OK en una sola pregunta al final de la fase.
- **Primero se muestra, después se despliega.** Toda página o gráfico se renderiza y se enseña
  (captura) antes de hablar de subirlo.
- **Nada secreto en `play-store/`:** ni keystores, ni JSON de cuentas de servicio, ni `.env`. Las
  huellas SHA y el fragmento de verificación sí van: son públicos.
- **Bloqueantes primero.** Si la fase 0 encuentra un bloqueante (sobre todo app financiera con cuenta
  personal), se lo muestras al usuario y no gastas builds ni páginas hasta que decida. Nunca
  disfraces la categoría ni las declaraciones para esquivarlo: `references/bloqueantes.md`.
- **Play Console cambia de textos.** Si una pantalla no calza con la referencia, se responde desde
  `hechos.md` y se actualiza la referencia con lo nuevo.
- Las respuestas al usuario van en el idioma del usuario; los textos de la ficha, en el idioma
  principal de la tienda.

## Fases

| # | Fase | Claude deja listo | Le toca al usuario | Referencia |
|---|------|-------------------|--------------------|-----------|
| 0 | Relevamiento | `play-store/hechos.md`: package, versión, permisos, datos que recoge, login, UGC, pagos, anuncios, edad, dominios, huecos | Nada | `references/fase-0-relevamiento.md` |
| 1 | Verificación del desarrollador | Plugin del asset, perfil EAS de APK arm64, comando de build, comprobación de firma y tamaño | Pegar el fragmento y la huella, subir el APK | `references/fase-1-verificacion.md` |
| 2 | Páginas públicas | Privacidad, términos, eliminar cuenta y seguridad infantil (CSAE) revisadas o creadas, con captura | Aprobar el texto y el deploy | `references/fase-2-paginas.md` |
| 3 | Ficha de la tienda | Nombre, descripción corta y larga, icono 512, gráfico 1024x500, categoría, contacto | Capturas del teléfono | `references/fase-3-ficha.md` |
| 4 | Contenido de la app | Respuesta a cada formulario (acceso, anuncios, clasificación, público, Seguridad de los datos, permisos, CSAE...) | Copiarlas, grabar videos de permisos | `references/fase-4-contenido.md` |
| 5 | Builds | Perfil `production` (AAB), versión subida, build verificado | Aprobar el build y subir el AAB | `references/fase-5-builds.md` |
| 6 | Prueba cerrada | Países, lista de testers, mensaje para invitar, guía de inscripción | Enviar a revisión, invitar 12+ testers, esperar 14 días | `references/fase-6-prueba-cerrada.md` |
| 7 | Producción | Respuestas del cuestionario de acceso, versión de producción, variables de prod | Solicitar acceso y publicar | `references/fase-7-produccion.md` |

Antes de la fase 7 revisa `references/bloqueantes.md`: lo que hace rechazar una app con cuenta personal.

## Carpeta de salida

Plantilla del índice: `assets/play-store-README.md`. Estructura:

```
play-store/
├── README.md            # paso a paso con estado: [x] hecho, [ ] Claude, [ ] 👤 usuario
├── hechos.md            # fase 0, con archivo:línea de cada dato
├── textos/              # nombre.txt, descripcion-corta.txt (≤80), descripcion-larga.txt (≤4000), notas-version.txt
├── graficos/            # icono-512.png, grafico-funciones-1024x500.png
├── formularios/         # contenido-app.md: cada pantalla de la fase 4 con su respuesta
├── capturas/            # 👤 vacía, con LEEME.md de qué capturar
├── videos/              # 👤 LEEME.md: qué permiso, qué mostrar, cómo subirlo
└── testers.md           # lista, mensaje de invitación y estado de los 12/14
```

Gráficos: `python -I assets/generar_assets_tienda.py --help`. Revisa la imagen generada antes de darla
por buena.

## Cierre de cada sesión

1. Actualiza `play-store/README.md`: qué quedó hecho y el siguiente paso de cada lado.
2. Guarda en memoria el estado (fase, builds, URLs) con el `project` de la app.
3. Responde corto: qué hiciste, qué tiene que hacer el usuario ahora y qué esperas de Google.
