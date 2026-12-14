# Backend Express — base, cabeceras, CORS, validación e inyecciones

Contenido:
1. Estructura del módulo
2. Config validada
3. Registro y orden de middlewares (`trust proxy`, límites de body)
4. Cabeceras (helmet)
5. CORS
6. Errores y logs
7. Validación con Zod y mass assignment
8. Inyecciones (SQL, prototype pollution, ReDoS, comandos, rutas, redirects)
9. Subida de archivos
10. SSRF

Los ejemplos son TypeScript. Adáptalos a la convención del proyecto (ESM/CJS, rutas, nombres).

## 1. Estructura del módulo

```
src/modules/security/
  index.ts          registerSecurity(app) y registerErrorHandlers(app)
  config.ts         variables de entorno de seguridad, validadas con Zod
  headers.ts        helmet + Permissions-Policy + Cache-Control
  cors.ts
  rate-limit.ts     limitadores (ver abuso-bots.md)
  csrf.ts           solo si hay auth por cookies (ver auth-sesiones.md)
  validate.ts       middleware Zod
  errors.ts         404 y error handler sin fugas
  safe-fetch.ts     peticiones salientes anti-SSRF
  uploads.ts        si hay subida de archivos
```

## 2. Config validada

```ts
// config.ts
import { z } from 'zod';

const list = z.string().transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean));

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CORS_ORIGINS: list,                         // https://app.dominio.com,http://localhost:5173
  TRUST_PROXY: z.string().default('loopback'), // ver sección 3
  BODY_LIMIT: z.string().default('100kb'),
  HSTS_PRELOAD: z.stringbool().default(false),
  // + secretos de auth, Redis, Turnstile... cada fase añade los suyos
});

export const securityConfig = Env.parse(process.env);
```

**Booleanos de entorno: nunca `z.coerce.boolean()`.** Hace `Boolean(valor)`, y `Boolean("false")` es
`true`: un `HSTS_PRELOAD=false` activaría el preload. Usa `z.stringbool()` (Zod 4) o, en Zod 3,
`z.enum(['true', 'false']).transform((v) => v === 'true')`. Lo mismo vale para los flags de
enforcement (`SECURITY_ENFORCE_*`). Test obligatorio: con `"false"` el valor parseado es `false`.

Añade cada variable nueva a `.env.example` con un comentario. Nunca pongas valores reales ahí.

## 3. Registro y orden

```ts
// index.ts
import express, { type Express } from 'express';
import cookieParser from 'cookie-parser';

export function registerSecurity(app: Express) {
  app.disable('x-powered-by');
  app.set('trust proxy', parseTrustProxy(securityConfig.TRUST_PROXY));
  app.use(requestId());             // X-Request-Id para correlacionar logs
  app.use(securityHeaders());
  app.use(corsMiddleware);
  app.use(globalRateLimit);         // antes del parseo del body: ahorra CPU ante floods
  app.use(express.json({ limit: securityConfig.BODY_LIMIT }));
  app.use(express.urlencoded({ extended: false, limit: securityConfig.BODY_LIMIT }));
  app.use(cookieParser());
}

// "false" | "1" | "loopback" | "172.18.0.0/16" -> valor que entiende Express
function parseTrustProxy(v: string): boolean | number | string {
  if (v === 'false') return false;
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}

export function registerErrorHandlers(app: Express) {
  app.use(notFound);
  app.use(errorHandler);            // siempre el último
}
```

Si se usa Better Auth, su handler se monta **antes** de `express.json()` (revisa la doc vigente).

**`trust proxy`, la decisión más importante de esta fase.** El valor depende de la topología:

| Topología | Valor | Nota |
|-----------|-------|------|
| App expuesta directamente | `false` | `req.ip` es la IP real |
| Nginx en el mismo host → app | `'loopback'` | Nginx debe enviar `X-Forwarded-For` |
| Nginx en contenedor de la misma red Docker | IP/subred de esa red (p. ej. `'172.18.0.0/16'`) o `1` | `1` = confiar en un solo salto |
| Cloudflare → Nginx → app | `'loopback'` (o la red Docker) en la app | La IP real la resuelve **Nginx** con `real_ip_header CF-Connecting-IP` y `set_real_ip_from` con los rangos de Cloudflare (ver infra-checklist.md) |

No leas `CF-Connecting-IP` directamente en la app salvo que el origen solo acepte tráfico de
Cloudflare (Tunnel o firewall); si no, cualquiera la falsifica. Verifica con un endpoint temporal
que devuelva `req.ip` en staging.

## 4. Cabeceras (helmet)

Para una API JSON pura (el frontend se sirve aparte):

```ts
// headers.ts
import helmet from 'helmet';
import type { RequestHandler } from 'express';

export function securityHeaders(): RequestHandler[] {
  return [
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"] },
      },
      crossOriginResourcePolicy: { policy: 'same-site' },
      referrerPolicy: { policy: 'no-referrer' },
      strictTransportSecurity: {
        maxAge: 63072000,               // 2 años
        includeSubDomains: true,
        preload: securityConfig.HSTS_PRELOAD,
      },
    }),
    (_req, res, next) => {
      res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
      res.setHeader('Cache-Control', 'no-store'); // respuestas con datos personales no se cachean
      next();
    },
  ];
}
```

Si Express también sirve el build de React, la CSP de esas páginas se define como en
`frontend-react.md`, no con `default-src 'none'`. Helmet ya pone `nosniff`, `X-Frame-Options`,
COOP y quita cabeceras de versión; comprueba la versión instalada para confirmar los defaults.
En `NODE_ENV=development` sin HTTPS, HSTS no hace daño en `localhost`, pero no lo actives en dominios de pruebas sin TLS.

## 5. CORS

```ts
// cors.ts
import cors from 'cors';

const allowed = new Set(securityConfig.CORS_ORIGINS);

export const corsMiddleware = cors({
  origin(origin, cb) {
    // Sin Origin: apps nativas, curl, server-to-server. CORS no aplica; la auth decide.
    if (!origin) return cb(null, true);
    cb(null, allowed.has(origin));     // false = sin cabeceras CORS; el navegador bloquea
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Request-Id'],
  maxAge: 600,
});
```

Coincidencia exacta de origen (esquema + host + puerto). Nada de regex tipo `/dominio\.com$/`
(acepta `evildominio.com`). Los orígenes de desarrollo solo se cargan cuando `NODE_ENV !== 'production'`.

## 6. Errores y logs

```ts
// errors.ts
import type { ErrorRequestHandler, RequestHandler } from 'express';

export const notFound: RequestHandler = (_req, res) => res.status(404).json({ error: 'not_found' });

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const status = Number(err.status ?? err.statusCode) || 500;
  logger.error('request_failed', { err, status, path: req.path, requestId: req.id });
  res.status(status).json({
    error: status >= 500 ? 'internal_error' : (err.publicCode ?? 'bad_request'),
    requestId: req.id,
  });
};
```

- Express 5 captura errores de handlers `async`. En Express 4 hace falta un wrapper o `express-async-errors`.
- Nunca devuelvas `err.message` ni el stack de errores 5xx al cliente.
- Redacta en los logs (Winston: un `format` propio): `authorization`, `cookie`, `set-cookie`,
  `password`, `token`, `refreshToken`, `secret`, `otp`, números de tarjeta.
- Registra eventos de seguridad con un nombre fijo para poder alertar: `auth.login_failed`,
  `auth.refresh_reuse`, `auth.mfa_failed`, `authz.denied`, `ratelimit.blocked`, `csrf.rejected`.

## 7. Validación con Zod y mass assignment

```ts
// validate.ts
import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';

type Schemas = { body?: ZodType; query?: ZodType; params?: ZodType };

export const validate = (s: Schemas): RequestHandler => (req, res, next) => {
  for (const key of ['body', 'query', 'params'] as const) {
    const schema = s[key];
    if (!schema) continue;
    const r = schema.safeParse(req[key]);
    if (!r.success) {
      return res.status(400).json({
        error: 'validation_error',
        issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    // Express 5: req.query es un getter; no se reasigna. Se guarda en res.locals.
    // En Express 4 sí se puede reasignar, pero usa res.locals igual: el código no cambia al migrar a 5.
    if (key === 'query') res.locals.query = r.data;
    else (req as any)[key] = r.data;
  }
  next();
};
```

- Objetos estrictos (`z.strictObject` en Zod 4, `.strict()` en Zod 3): rechazan campos extra como
  `role` o `isAdmin` que un atacante añade al body.
- Strings con `.max()` siempre; números con rango; arrays con `.max()`.
- En la capa de datos, construye el `data` campo por campo; nunca `prisma.user.update({ data: req.body })`.

## 8. Inyecciones

- **SQL**: Prisma parametriza. `$queryRaw` con template literal es seguro; `$queryRawUnsafe` y
  `$executeRawUnsafe` solo con parámetros posicionales, jamás concatenando. Busca en el código
  (`grep -rn "Unsafe\|\${.*}.*SELECT"`). Con `mysql2`/`pg`, siempre placeholders.
- **Prototype pollution**: no hagas deep-merge de input del usuario (`lodash.merge`, `Object.assign`
  recursivo). Zod estricto elimina `__proto__`. Para mapas con claves del usuario usa `Map` u
  `Object.create(null)`. Opcional: arrancar Node con `--disable-proto=delete` (pruébalo antes).
- **ReDoS**: no compiles regex enviadas por el usuario; limita la longitud antes de aplicar regex;
  revisa regex propias con una herramienta tipo `recheck`.
- **Comandos**: `execFile`/`spawn` con array de argumentos y sin `shell: true`; nunca `exec` con interpolación.
- **Path traversal**: nunca uses nombres de archivo del usuario; si es inevitable,
  `path.resolve(base, name)` y verifica que empieza por `base + path.sep`.
- **Open redirect**: los parámetros `redirect`/`next` solo aceptan rutas relativas internas o una lista blanca.
- **NoSQL / Mongo** (si aplica): rechaza objetos donde se espera string (Zod lo hace).

## 9. Subida de archivos

- `multer` con `limits: { fileSize, files: 1, fields: 10 }`; destino temporal fuera del webroot.
- Tipo real por magic bytes con `file-type` (es ESM) y lista blanca de MIME; ignora la extensión y el `Content-Type` del cliente.
- Nombre nuevo con `crypto.randomUUID()`; guarda el original solo como metadato saneado.
- Imágenes: re-encodar con `sharp` (quita EXIF/GPS y neutraliza archivos políglotas).
- SVG y HTML se tratan como código: prohíbelos o sanitízalos.
- Sirve los archivos desde S3/R2 con URLs firmadas de corta duración, o con
  `Content-Disposition: attachment` y `nosniff`. Idealmente desde otro dominio (no el de la app).
- Antivirus (ClamAV) solo si los archivos se comparten entre usuarios.

## 10. SSRF (peticiones salientes con URLs del usuario: webhooks, previews, importar por URL)

```ts
// safe-fetch.ts
import { Agent, fetch } from 'undici';
import dns from 'node:dns';
import ipaddr from 'ipaddr.js';

const isPublic = (ip: string) => ipaddr.process(ip).range() === 'unicast';

const ssrfAgent = new Agent({
  connect: {
    // Valida la IP resuelta en el momento de conectar (cubre DNS rebinding)
    lookup(hostname, options, cb: any) {
      dns.lookup(hostname, { ...options, all: true }, (err, addrs) => {
        if (err) return cb(err);
        const bad = addrs.find((a) => !isPublic(a.address));
        if (bad) return cb(new Error(`ssrf_blocked:${bad.address}`));
        if ((options as any).all) return cb(null, addrs);
        cb(null, addrs[0].address, addrs[0].family);
      });
    },
  },
});

export async function safeFetch(url: string, init: Parameters<typeof fetch>[1] = {}) {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new Error('ssrf_protocol');
  return fetch(u, { ...init, dispatcher: ssrfAgent, redirect: 'error', signal: AbortSignal.timeout(5000) });
}
```

- Limita también el tamaño de respuesta leída y los puertos (solo 443).
- Test obligatorio: debe bloquear `127.0.0.1`, `localhost`, `[::1]`, `10.0.0.1`, `169.254.169.254`
  (metadata de la nube), `0.0.0.0` y un dominio que resuelva a IP privada.
- Comprueba que el `lookup` personalizado funciona con la versión de Node y undici instaladas.
