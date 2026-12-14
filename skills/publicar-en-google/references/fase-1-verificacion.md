# Fase 1 · Verificación del desarrollador Android

Play exige registrar el package de la app. La consola muestra una **huella SHA-256 preseleccionada**
(la del keystore de release que EAS administra) y pide subir un APK firmado con esa llave que
contenga `assets/adi-registration.properties` con un fragmento de texto que da la consola.

## Reglas

- **No cambies la huella preseleccionada.** La SHA-1 de debug no sirve (es SHA-1 y es de debug).
- El fragmento no es secreto, pero pídeselo al usuario **copiado como texto**, no lo leas de una
  captura (un carácter mal leído invalida la verificación).
- **Límite del APK: 150 MB.** El APK universal de 4 ABIs de Tribu pesó 152 MB y fue rechazado. Usa un
  perfil que compile solo arm64. Ese APK es solo comprobante: los usuarios reciben el AAB completo.
- Los nombres de menú de Play se dan de memoria: si el usuario no encuentra la pantalla, pide una
  captura y corrige esta referencia.

## Antes: crear la app en Play Console

El usuario crea la app (nombre, idioma, gratis, declaraciones). Pídele que en categoría y **etiquetas** elija solo las honestas (Social, Comunicación...) y nunca Finanzas, Inversiones ni Criptomonedas: ver `bloqueantes.md` #1. Las etiquetas se eligen aquí, antes de la primera revisión.

## Pasos de Claude

1. **Plugin del asset (TDD).** Si el repo ya lo tiene (busca `adi-registration`), no lo recrees: solo comprueba que su test pasa. Con CNG (`android/` gitignoreado) un archivo puesto a mano no llega al
   build; va por config plugin. Copia `assets/withAdiRegistration.js` y
   `assets/appConfig.adiRegistration.test.js` a donde el proyecto guarda sus plugins y tests, ajusta
   rutas y registra el plugin en `app.config`. Primero el test en rojo, luego el plugin.
2. **Perfil EAS** en `eas.json` (solo arm64):
   ```json
   "verificacion-play": { "extends": "preview", "environment": "preview",
     "env": { "ORG_GRADLE_PROJECT_reactNativeArchitectures": "arm64-v8a" } }
   ```
   Si el repo tiene tests que leen `eas.json` literalmente (Tribu exigía que cada perfil declarara
   cierta variable aunque la heredara), el perfil nuevo rompe CI: corre esos tests antes del push.
3. **Fragmento**: pídeselo al usuario y escríbelo donde lea el plugin (variable de entorno o constante).
4. **Build** (con OK, cuesta y tarda 10-25 min):
   `npx -y eas-cli build -p android --profile verificacion-play --non-interactive --no-wait`;
   espera con `eas-cli build:view <id> --json`.
5. **Verifica el APK antes de dárselo al usuario**:
   - `ls -l <apk>`: menos de 150 MB.
   - `unzip -p <apk> assets/adi-registration.properties`: contiene el fragmento.
   - `apksigner verify --print-certs <apk>`: SHA-256 igual a la huella que muestra Play.
   - `aapt dump badging <apk> | rg "package:"`: package correcto.

## Le toca al usuario

Subir el APK en la pantalla de verificación y pulsar verificar. Nunca le des un APK sin pasar el
paso 5.

## Google Sign-In (si la app lo tiene)

La SHA-256 de release es para Play. El cliente OAuth de Android usa **SHA-1**: con login nativo
(Credential Manager) registra la SHA-1 de release de EAS y, tras subir el primer AAB, la SHA-1 de
Play App Signing (aparece en Play Console tras subir el primer AAB).
