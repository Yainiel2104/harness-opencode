# publicar-en-google

Lleva una app Android de Expo/EAS hasta Google Play con una cuenta de desarrollador personal. Claude hace todo lo que se puede producir sin tus manos y lo deja en `play-store/`; a ti te quedan los clics en Play Console, las capturas, los videos de permisos y conseguir testers.

1. `/publicar-en-google` relee la app (fase 0) y escribe `play-store/hechos.md` con el `archivo:línea` de cada dato. Si la app es de trading, finanzas, salud o gobierno, te avisa **antes** de seguir: con cuenta personal Play la rechaza.
2. Prepara textos de la ficha, gráficos, páginas públicas, respuestas de cada formulario de "Contenido de la app", builds, lista de testers y cuestionario de producción.
3. `play-store/README.md` lleva el estado de cada paso: qué hizo Claude y qué te toca a ti.
4. `/publicar-en-google estado` dice qué falta; `/publicar-en-google <n>` retoma una fase; si le pasas una captura de una pantalla de Play Console, responde con los hechos de la app.

Las fases: 0 relevamiento, 1 verificación del desarrollador, 2 páginas públicas, 3 ficha, 4 contenido de la app, 5 builds, 6 prueba cerrada (12 testers, 14 días), 7 producción.

No hace builds, deploys ni commits en la app sin tu OK.

## Instalación (Windows)

```powershell
New-Item -ItemType Junction -Path "$HOME\.claude\skills\publicar-en-google" -Target "$PWD\publicar-en-google"
```

Los gráficos necesitan Python con Pillow: `python -I assets/generar_assets_tienda.py --help`.
