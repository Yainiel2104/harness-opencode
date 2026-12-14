# Fase 5 · Builds

Un solo AAB del perfil `production` sirve para la prueba cerrada y luego se promueve a producción
sin recompilar.

## Pasos de Claude

1. **Subir `version`** en `app.config` / `app.json` antes de cada build. Con
   `appVersionSource: remote` y `autoIncrement` EAS maneja el `versionCode`.
2. **Revisar el perfil `production`**: `buildType: app-bundle`, `autoIncrement: true`, variables
   `EXPO_PUBLIC_*` de producción (`eas-cli env:list --environment production`, solo nombres).
   Confirma que la URL de API apunta a producción, no a local.
3. **Permisos finales**: tras el build, `aapt dump permissions` debe coincidir con lo declarado en
   `hechos.md`; si apareció un permiso nuevo (los agregan los plugins), vuelve a la fase 4 antes de
   subir.
4. **Build** (con OK): `npx -y eas-cli build -p android --profile production --non-interactive --no-wait`.
   Espera con `eas-cli build:view <id> --json` (10-25 min).
5. **Verificar el AAB**:
   - `keytool -printcert -jarfile x.aab | rg SHA256`
   - `unzip -l x.aab | rg -o 'base/lib/[^/]+'` (ABIs presentes)
   - Si la fase 1 usó el plugin del asset: `unzip -p x.aab base/assets/adi-registration.properties`.
6. Descarga el AAB y dale la ruta al usuario.

## Le toca al usuario

Subir el AAB: Pruebas → Prueba cerrada → Alpha → Crear versión. **Primera subida:** aceptar Play App
Signing ("Google genera y administra la clave"); la llave de EAS pasa a ser la de subida. Notas de
versión cortas (`textos/notas-version.txt`).

## Avisos que se ignoran

- "Sin archivo de desofuscación": solo advertencia. Si `android.enableMinifyInReleaseBuilds=false`
  no hay R8 ni `mapping.txt`.

## Después del primer AAB

Si hay Google Sign-In nativo, registra la SHA-1 de Play App Signing (fase 1). Si el proyecto tiene
variables de "última versión" en el backend, actualízalas al publicar el build nuevo.
