# Autenticación, sesiones y autorización

Contenido:
1. Elegir el modelo (web, móvil, híbrido)
2. Opción Better Auth
3. Contraseñas
4. Tokens: access + refresh rotativo
5. Cookies (web) y CSRF
6. Bearer (móvil)
7. Fuerza bruta, enumeración y recuperación de cuenta
8. MFA, step-up y passkeys
9. OAuth (Google / Apple)
10. Autorización: políticas, IDOR/BOLA, mass assignment

## 1. Elegir el modelo

| Clientes | Transporte | Por qué |
|----------|-----------|---------|
| Solo web | Cookie `__Host-` HttpOnly con sesión opaca (id en Redis/DB) | Revocación inmediata y el JS de la página no ve el token |
| Solo móvil | `Authorization: Bearer <access>` + refresh en SecureStore | Las apps nativas no gestionan bien cookies y no sufren CSRF |
| Ambos | El mismo backend acepta los dos: cookie para web, Bearer para móvil | Un middleware `authenticate` que mira primero el header y luego la cookie |

CSRF solo hace falta cuando la credencial viaja en cookie. Con Bearer no aplica.

**Dominios y cookies.** Si la web está en `app.dominio.com` y la API en `api.dominio.com`, son el
mismo *site* y `SameSite=Lax` funciona. Si están en dominios distintos (p. ej. `miapp.vercel.app`
y `api.dominio.com`) las cookies pasan a ser de terceros, los navegadores las bloquean cada vez más
y se necesita `SameSite=None`: en ese caso recomienda servir la API bajo el mismo dominio o detrás
de un proxy `/api` del dominio web.

## 2. Opción Better Auth

Si el usuario la eligió: usa su integración de Express y el plugin de Expo (`@better-auth/expo`),
siguiendo la doc de la versión instalada (better-auth.com/docs). Resuelve sesiones, OAuth, 2FA,
passkeys y su propio rate limit. Aun así aplica de este documento: autorización (sección 10),
política de contraseñas filtradas, y revisa que su configuración de cookies y `trustedOrigins`
coincida con los orígenes de CORS. No mezcles su sesión con tokens propios.

El resto de este documento describe la implementación propia.

## 3. Contraseñas

```ts
import argon2 from 'argon2';

const ARGON = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 }; // mínimo OWASP

export const hashPassword = (pw: string) => argon2.hash(pw, ARGON);

// Hash ficticio para igualar tiempos cuando el usuario no existe (anti-enumeración por timing)
let dummy: Promise<string> | undefined;
const dummyHash = () => (dummy ??= argon2.hash('dummy-password-not-used', ARGON));

export async function verifyPassword(hash: string | null, pw: string) {
  const ok = await argon2.verify(hash ?? (await dummyHash()), pw);
  return hash !== null && ok;
}
```

- Si el servidor tiene RAM de sobra, sube `memoryCost` (p. ej. 64 MiB); mide que el hash tarde < 500 ms.
- `argon2.needsRehash(hash, ARGON)` tras un login correcto para migrar parámetros.
- Política: mínimo 8 caracteres (12+ si no hay MFA), máximo 128, sin reglas de composición raras,
  y rechazo de contraseñas filtradas con la API de rangos de Have I Been Pwned (k-anonimidad:
  se envían solo los 5 primeros caracteres del SHA-1). Si esa API falla o tarda > 2 s, deja pasar.
- Límite de longitud antes de hashear (evita DoS con contraseñas de megas).

## 4. Tokens: access + refresh rotativo

- **Access token**: JWT de 10-15 min firmado con `jose` (preferible `EdDSA` o `ES256`; `HS256` solo con
  secreto ≥ 32 bytes aleatorios). Claims: `sub`, `sid` (id de sesión), `iss`, `aud`, `iat`, `exp`,
  `auth_time`. Al verificar, fija `algorithms`, `issuer` y `audience`.
- **Refresh token**: opaco, `crypto.randomBytes(32).toString('base64url')`. En la DB solo su SHA-256.

```prisma
model Session {
  id          String    @id @default(cuid())
  userId      String
  familyId    String              // todos los refresh de un mismo login
  tokenHash   String    @unique
  expiresAt   DateTime            // deslizante, p. ej. 30 días
  absoluteExp DateTime            // tope, p. ej. 90 días
  revokedAt   DateTime?
  replacedBy  String?
  userAgent   String?
  ip          String?
  createdAt   DateTime  @default(now())
  @@index([userId])
  @@index([familyId])
}
```

**Rotación con detección de reutilización** (en una transacción):
1. Buscar por hash. Si no existe o expiró → 401.
2. Si ya estaba revocado (`revokedAt` o `replacedBy`) → **alguien reutilizó un token robado**:
   revoca toda la `familyId`, registra `auth.refresh_reuse` y responde 401.
3. Si es válido: márcalo revocado con `replacedBy`, crea uno nuevo en la misma familia y emite un access nuevo.

Para tolerar dos peticiones simultáneas de refresh desde la misma app, puedes aceptar el token
recién reemplazado durante ~10 s devolviendo el mismo par nuevo.

**Revocación inmediata del access**: guarda en Redis `revoked:sid:<sid>` con TTL igual a la vida del
access cuando se cierra sesión o se revoca la familia, y compruébalo en `authenticate`. Alternativa
sin Redis: `tokenVersion` en el usuario, incluido en el JWT.

Logout: revoca la sesión en el servidor (no basta con borrar el token en el cliente).
"Cerrar todas las sesiones": revoca todas las familias del usuario. Muestra al usuario sus sesiones activas.

## 5. Cookies (web) y CSRF

```ts
const prod = securityConfig.NODE_ENV === 'production';
export const SESSION_COOKIE = prod ? '__Host-session' : 'session';

res.cookie(SESSION_COOKIE, value, {
  httpOnly: true,
  secure: prod,          // en localhost algunos navegadores aceptan Secure, otros no
  sameSite: 'lax',
  path: '/',             // obligatorio para __Host-; y sin `domain`
  maxAge: 30 * 24 * 3600 * 1000,
});
```

**CSRF** (solo si la credencial va en cookie), dos capas:
1. **Origen**: en métodos `POST/PUT/PATCH/DELETE`, rechaza si `Sec-Fetch-Site` es `cross-site`, o si
   `Origin` existe y no está en la lista de CORS.
2. **Token**: sincronizador guardado en la sesión (o double-submit firmado con `csrf-csrf` si no hay
   estado en servidor). El frontend lo obtiene con `GET /auth/csrf`, lo guarda en memoria y lo envía
   en `X-CSRF-Token`. Compara con `crypto.timingSafeEqual`.

Excluye del CSRF las peticiones autenticadas con Bearer (móvil) y los webhooks (que verifican su propia firma).
No uses `csurf` (abandonado).

## 6. Bearer (móvil)

- El móvil hace login → recibe `{ accessToken, refreshToken }` en el body (no en cookies).
- El cliente refresca de forma proactiva o al recibir 401, con un único refresh en vuelo (cola de peticiones).
- Opcional: ligar la sesión al dispositivo (id generado en la instalación y guardado en SecureStore,
  o la clave de App Attest / Play Integrity, ver mobile-expo.md).

## 7. Fuerza bruta, enumeración y recuperación

- Límites de login por `usuario+IP` y por IP (tabla en abuso-bots.md). Se resetean al acertar.
- Mensajes genéricos: "Email o contraseña incorrectos"; en registro y en "olvidé mi clave":
  "Si el email existe, te enviamos instrucciones". Tiempos de respuesta similares (por eso el hash ficticio).
- **Reset de contraseña**: token aleatorio de un solo uso, guardado hasheado, expira en 15-30 min;
  al usarlo, revoca todas las sesiones y avisa por email. El enlace no lleva el email en la URL.
- **Verificación de email** con el mismo patrón. Cambio de email: confirmar en el nuevo y avisar al antiguo.
- Notifica por email los eventos sensibles: nuevo login desde dispositivo desconocido, cambio de clave, MFA desactivado.

## 8. MFA, step-up y passkeys

- **TOTP** con una librería mantenida (p. ej. `otpauth`); el secreto se guarda **cifrado**
  (AES-256-GCM con clave de entorno, ver cifrado de campos abajo); ventana ±1 paso; marca el último
  código usado para impedir su reutilización. 10 códigos de recuperación de un solo uso, guardados hasheados.
- Límite estricto de intentos de MFA (5 por sesión de login).
- **Step-up**: middleware `requireRecentAuth(minutos)` que mira `auth_time`; si es antiguo, pide
  clave o MFA de nuevo. Úsalo en: cambio de email/clave, desactivar MFA, pagos, borrar cuenta, ver datos sensibles, crear API keys.
- **Passkeys**: `@simplewebauthn/server` en el backend y `@simplewebauthn/browser` en web. En Expo
  necesitan un módulo nativo de passkeys (busca el mantenido para el SDK actual) y requieren
  `apple-app-site-association` y `assetlinks.json` en el dominio.

**Cifrado de campos**: AES-256-GCM con `crypto`, IV aleatorio de 12 bytes por valor, guarda
`version:iv:tag:ciphertext` para poder rotar la clave. La clave viene del entorno, nunca de la DB.

## 9. OAuth (Google / Apple)

- Web: Authorization Code + PKCE + `state`; nunca implicit flow.
- Móvil: `expo-auth-session` (PKCE) o el SDK nativo de Google; el backend **verifica el ID token**
  con `jose` contra el JWKS del proveedor: `iss`, `aud` (tus client IDs), `exp`, y `nonce` si se usó.
- Vincula cuentas por `sub` del proveedor, no por email. Si se fusiona con una cuenta existente por
  email, exige que el email venga verificado por el proveedor.
- iOS: si ofreces login social, revisa la guideline 4.8 vigente de la App Store (opción de login con privacidad equivalente).

## 10. Autorización

Centraliza las reglas en un módulo de políticas, en línea con la arquitectura del proyecto:

```ts
// src/modules/security/policies.ts
type Action = 'project:read' | 'project:update' | 'project:delete' | 'admin:access';

export function can(user: AuthUser, action: Action, resource?: { ownerId?: string; tenantId?: string }) {
  if (user.role === 'admin') return true;
  switch (action) {
    case 'project:read':
    case 'project:update':
    case 'project:delete':
      return resource?.ownerId === user.id;
    default:
      return false;
  }
}

export const requireRole = (...roles: Role[]): RequestHandler => (req, res, next) =>
  req.user && roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'forbidden' });
```

- **IDOR/BOLA**: filtra por dueño en la propia consulta:
  `prisma.project.findFirst({ where: { id, ownerId: user.id } })`. Si no existe → **404** (no 403,
  para no confirmar que el recurso existe). Nunca tomes `userId`/`tenantId` del body o la query; salen del token.
- **Multi-tenant**: un helper o extensión de Prisma Client que inyecte `tenantId` en todas las
  consultas de los modelos con tenant, o Row Level Security en PostgreSQL. Test obligatorio de aislamiento entre tenants.
- **IDs públicos** no secuenciales (`cuid2`, UUIDv7). Evita exponer autoincrementales.
- **Respuestas**: nunca devuelvas el modelo entero. Usa `select` u `omit` global de Prisma
  (`new PrismaClient({ omit: { user: { passwordHash: true, mfaSecret: true } } })`) y DTOs de salida.
- Los cambios de rol los hace solo un admin, con step-up, y quedan en un log de auditoría.
