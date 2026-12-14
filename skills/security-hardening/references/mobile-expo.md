# Móvil (Expo / React Native)

Contenido:
1. Almacenamiento de tokens
2. Secretos y configuración pública
3. Transporte y certificate pinning
4. Integridad de la app (Play Integrity / App Attest)
5. Root / jailbreak
6. Deep links y OAuth
7. Pantallas sensibles, backups y biometría
8. Builds de release y actualizaciones OTA
9. WebViews y permisos

Muchos de estos módulos son nativos: requieren **development build** (no funcionan en Expo Go).
Instala siempre con `npx expo install` y confirma en la doc de Expo la API del SDK que usa el proyecto.

## 1. Tokens

- Refresh token en `expo-secure-store` (Keychain en iOS, Keystore en Android); access token solo en memoria.

```ts
import * as SecureStore from 'expo-secure-store';

const OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY, // no se migra a otro dispositivo ni a backups
};

export const tokenStore = {
  getRefresh: () => SecureStore.getItemAsync('refresh_token', OPTS),
  setRefresh: (t: string) => SecureStore.setItemAsync('refresh_token', t, OPTS),
  clear: () => SecureStore.deleteItemAsync('refresh_token', OPTS),
};
```

- Guarda valores pequeños (un token, no objetos grandes).
- Nunca `AsyncStorage` ni MMKV sin cifrar para tokens o datos personales.
- Cliente HTTP centralizado con `Authorization: Bearer`, refresh único en vuelo y logout si el refresh falla.
- En el primer arranque tras reinstalar (iOS conserva el Keychain), limpia tokens antiguos:
  marca la instalación con un flag en AsyncStorage y, si no existe, borra SecureStore.

## 2. Secretos

- `EXPO_PUBLIC_*`, `app.config` → `extra` y cualquier constante del bundle se pueden extraer del APK/IPA.
  Solo URLs y claves públicas. Las claves de APIs de terceros (OpenAI, Stripe secret, etc.) van en el
  backend, que hace de proxy con auth y cuotas.
- Los secretos de build (credenciales de EAS, keystore) van en EAS Secrets / variables de entorno de EAS, no en el repo.

## 3. Transporte y pinning

- Solo HTTPS. En Android, `expo-build-properties` con `android.usesCleartextTraffic: false` en release
  (en desarrollo puede hacer falta para el servidor local). iOS ya aplica ATS.
- **Certificate pinning** (solo si el usuario lo eligió): usa una librería mantenida de pinning de
  clave pública (SPKI) compatible con fetch, p. ej. `react-native-ssl-public-key-pinning`.
  Riesgo real: si el certificado rota y el pin no coincide, la app queda sin conexión. Por eso:
  - Fija al menos dos claves (la actual y una de respaldo o la de la CA intermedia).
  - Con Cloudflare, los certificados de borde rotan a menudo: fija las intermedias de la CA o usa un
    certificado propio (Advanced Certificate Manager o Custom) y documenta la rotación.
  - Mantén los pins en configuración JS para poder cambiarlos con una actualización OTA.

## 4. Integridad de la app — `@expo/app-integrity`

Permite al backend comprobar que la petición viene de **tu app original, sin modificar, en un
dispositivo real**. Es la defensa principal contra bots que usan tu API imitando la app.

**Android (Play Integrity)**
- Cliente: al iniciar, `prepareIntegrityTokenProviderAsync(cloudProjectNumber)`; en cada acción
  sensible (login, registro, pago), calcula `requestHash = sha256(datos canónicos de la petición)` y
  pide `requestIntegrityCheckAsync(requestHash)`. Envía el token en un header (`X-Integrity-Token`).
- Servidor: decodifica el token con la Play Integrity API de Google (cuenta de servicio del proyecto
  de Google Cloud vinculado en Play Console) y comprueba: `requestDetails.requestHash` igual al hash
  recalculado, `appIntegrity.appRecognitionVerdict === 'PLAY_RECOGNIZED'`, nombre de paquete y
  certificado correctos, `deviceIntegrity` con `MEETS_DEVICE_INTEGRITY`, y frescura del timestamp.

**iOS (App Attest)**
- Una vez por instalación: el servidor entrega un `challenge`, el cliente hace `generateKeyAsync()` y
  `attestKeyAsync(keyId, challenge)`; el servidor verifica la atestación y guarda la clave pública,
  el `keyId` y el contador.
- En acciones sensibles: `generateAssertionAsync(keyId, challenge)` y el servidor verifica la firma
  y que el contador aumente.
- Para verificar en Node, busca en npm un verificador de App Attest mantenido (revisa la fecha de la
  última versión) o implementa la verificación siguiendo la documentación de Apple.
- Requiere la capability App Attest; no funciona en el simulador.

**Política**: empieza en modo observación (registrar veredictos, no bloquear) y pasa a bloquear o
pedir step-up cuando veas que los usuarios reales pasan. Emuladores y dispositivos sin Google Play
fallarán: decide qué hacer con ellos (p. ej. permitir con límites más bajos).

## 5. Root / jailbreak

Detección con una librería (p. ej. `jail-monkey`) solo como **señal** que se envía al backend: es
fácil de evadir y da falsos positivos. Play Integrity / App Attest son mucho más fiables.

## 6. Deep links y OAuth

- Para callbacks de auth y enlaces de email usa **App Links (Android) y Universal Links (iOS)**
  verificados (`assetlinks.json` y `apple-app-site-association` en el dominio). Los esquemas propios
  (`miapp://`) los puede registrar otra app.
- Nunca pongas tokens de sesión en un deep link. Los enlaces de reset/verificación llevan un token
  de un solo uso que la app canjea contra la API.
- Valida los parámetros de toda ruta abierta por deep link (expo-router) como cualquier input externo.
- OAuth con `expo-auth-session` (PKCE) o el SDK nativo del proveedor; el ID token se verifica en el backend.

## 7. Pantallas sensibles, backups y biometría

- `expo-screen-capture` (`usePreventScreenCapture()`) en pantallas con datos sensibles (en Android
  aplica FLAG_SECURE; en iOS las capacidades son más limitadas).
- `android.allowBackup: false` en `app.json` si se guardan datos sensibles localmente.
- Biometría con `expo-local-authentication` para desbloquear la app o confirmar acciones; o
  `requireAuthentication: true` en SecureStore para ligar el refresh token a la biometría. Es una
  comodidad local: el servidor sigue autorizando cada acción.
- Al pasar la app a segundo plano en pantallas sensibles, oculta el contenido (vista de privacidad).

## 8. Builds de release y OTA

- Hermes compila a bytecode (dificulta, no impide, la ingeniería inversa). Activa minificación R8/ProGuard
  en Android con `expo-build-properties` (confirma el nombre exacto de la opción en la doc del SDK actual).
- Quita `console.*` en producción (plugin de Babel `transform-remove-console`) para no filtrar tokens en logs.
- **EAS Update con code signing**: configura `codeSigningCertificate` en `expo-updates` para que la
  app solo acepte actualizaciones firmadas por ti. La clave privada fuera del repo.
- Canales separados para staging y producción.

## 9. WebViews y permisos

- WebView: `originWhitelist` restringido, `javaScriptEnabled` solo si hace falta, nunca
  `injectedJavaScript` con datos no confiables, valida el origen de cada `onMessage`.
- Permisos mínimos; bloquea los que añaden librerías y no usas (`android.blockedPermissions`).
