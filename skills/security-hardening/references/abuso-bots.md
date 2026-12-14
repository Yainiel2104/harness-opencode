# Abuso, bots, scraping y agentes de IA

Contenido:
1. Rate limiting por niveles (tabla por defecto)
2. Implementación con rate-limiter-flexible + Redis
3. Nginx como primera barrera
4. Cloudflare (WAF, Bot Fight Mode, crawlers de IA)
5. Turnstile
6. Honeypots y tiempo mínimo
7. Anti-enumeración y anti-scraping
8. Extensiones del navegador y agentes de IA
9. Si la app usa LLMs

## 1. Tabla por defecto

| Nivel | Clave | Límite | Bloqueo |
|-------|-------|--------|---------|
| Global | IP | 300 req / min | 1 min |
| Usuario autenticado | userId | 1000 req / 15 min | 5 min |
| Login fallido | `email+IP` | 5 fallos seguidos | 15 min (sube a 1 h si se repite) |
| Login fallido | IP | 100 fallos / día | 1 día |
| Registro | IP | 5 / hora | 1 hora |
| Olvidé clave / reenviar email / enviar OTP | IP y destinatario | 5 / hora por IP, 3 / hora por email | 1 hora |
| Verificar MFA | sesión de login | 5 intentos | invalida el paso de login |
| Endpoints caros (búsqueda, export, IA) | userId | Cuota según plan | hasta la ventana siguiente |

Ajusta si hay NAT compartido (oficinas, universidades, redes móviles con CGNAT): por eso los
límites duros se basan en `email+IP` o `userId`, y el de IP sola es generoso.

## 2. Implementación

```ts
// rate-limit.ts
import { RateLimiterRedis, RateLimiterMemory, RateLimiterRes, type RateLimiterAbstract } from 'rate-limiter-flexible';
import type { Request, RequestHandler } from 'express';

// ioredis con enableOfflineQueue: false (recomendado por rate-limiter-flexible)
function make(keyPrefix: string, points: number, duration: number, blockDuration = 0): RateLimiterAbstract {
  const insurance = new RateLimiterMemory({ points, duration, blockDuration });
  if (!redis || securityConfig.NODE_ENV === 'test') return insurance;
  return new RateLimiterRedis({ storeClient: redis, keyPrefix, points, duration, blockDuration, insuranceLimiter: insurance });
}

export const limiters = {
  global: make('rl:global', 300, 60, 60),
  user: make('rl:user', 1000, 900, 300),
  loginEmailIp: make('rl:login:email_ip', 5, 900, 900),
  loginIp: make('rl:login:ip', 100, 86400, 86400),
  register: make('rl:register', 5, 3600, 3600),
  recovery: make('rl:recovery', 5, 3600, 3600),
};

export const limit = (l: RateLimiterAbstract, key: (req: Request) => string): RequestHandler =>
  async (req, res, next) => {
    try {
      await l.consume(key(req));
      next();
    } catch (e) {
      if (!(e instanceof RateLimiterRes)) return next(e);   // fallo de Redis u otro error
      res.set('Retry-After', String(Math.ceil(e.msBeforeNext / 1000)));
      logger.warn('ratelimit.blocked', { path: req.path, ip: req.ip });
      res.status(429).json({ error: 'too_many_requests' });
    }
  };

export const globalRateLimit = limit(limiters.global, (req) => req.ip ?? 'unknown');
```

**Login**: antes de verificar, consulta (`get`) ambos limitadores y si alguno está bloqueado responde
429; tras un fallo, `consume` en los dos; tras un acierto, `delete` de la clave `email+IP`. Normaliza
el email (trim + minúsculas) para la clave.

## 3. Nginx

```nginx
# http {}
limit_req_zone  $binary_remote_addr zone=api:10m  rate=20r/s;
limit_req_zone  $binary_remote_addr zone=auth:10m rate=5r/m;
limit_conn_zone $binary_remote_addr zone=conn:10m;

# server {}
client_max_body_size 1m;          # súbelo solo en la location de uploads
client_body_timeout 10s;          # anti slowloris
client_header_timeout 10s;
send_timeout 10s;
limit_conn conn 20;

location /api/      { limit_req zone=api burst=40 nodelay; proxy_pass http://app; }
location /api/auth/ { limit_req zone=auth burst=10 nodelay; proxy_pass http://app; }
```

Con Cloudflare delante, `$binary_remote_addr` solo es la IP real si está configurado `real_ip`
(ver infra-checklist.md). Si no, todos los clientes comparten la IP de Cloudflare.

## 4. Cloudflare (va al checklist manual)

- Proxy activo (nube naranja), SSL **Full (strict)**, WAF con reglas administradas activas.
- Regla de rate limiting para `/api/auth/*`.
- **Bot Fight Mode**: puede desafiar las peticiones de la app móvil a la API, y en el plan gratuito
  no se puede excluir por ruta. Pruébalo con la app real; si rompe el móvil, desactívalo y usa reglas
  WAF y rate limiting. Super Bot Fight Mode (planes de pago) sí permite ajustar.
- Bloqueo de crawlers de IA: el interruptor de bloquear bots de IA / AI Crawl Control. `robots.txt`
  es voluntario; aun así añade entradas para `GPTBot`, `ClaudeBot`, `CCBot`, `Google-Extended`,
  `PerplexityBot`, `Bytespider`, `Applebot-Extended`, `meta-externalagent` si el usuario no quiere entrenamiento con su contenido.
- Reglas WAF personalizadas para ASN de datacenters en endpoints que solo usan humanos (registro, login web).
- Proof-of-work (p. ej. Anubis) solo para páginas web públicas muy scrapeadas, nunca delante de la API móvil.

## 5. Turnstile

Web: widget en registro, login (tras 2-3 fallos o siempre), formularios públicos y "olvidé mi clave".
Servidor:

```ts
export async function verifyTurnstile(token: string | undefined, ip: string | undefined, action: string) {
  if (!token) return false;
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({ secret: securityConfig.TURNSTILE_SECRET, response: token, ...(ip && { remoteip: ip }) }),
    signal: AbortSignal.timeout(5000),
  });
  const d = (await r.json()) as { success: boolean; action?: string; hostname?: string };
  return d.success && d.action === action && securityConfig.TURNSTILE_HOSTNAMES.includes(d.hostname ?? '');
}
```

Los tokens son de un solo uso y caducan en minutos. En móvil no uses Turnstile en WebView: usa App
Integrity (mobile-expo.md). Las claves de prueba oficiales de Cloudflare sirven para tests y desarrollo.

## 6. Honeypots y tiempo mínimo

- Campo oculto (`name="website"`, fuera de pantalla con CSS, `tabindex="-1"`, `autocomplete="off"`).
  Si llega relleno: responde 200 genérico y descarta (el bot no aprende que fue detectado).
- Timestamp firmado (HMAC) al renderizar el formulario; si se envía en < 2 s, trátalo como bot.

## 7. Anti-enumeración y anti-scraping

- Respuestas y tiempos iguales para usuario existente / inexistente (ver auth-sesiones.md).
- IDs no secuenciales; nada de `/users/1`, `/users/2`.
- Paginación por cursor con `limit` máximo (p. ej. 100); no expongas totales si revelan el tamaño del negocio.
- Datos valiosos solo autenticados, con cuota por cuenta y alerta si una cuenta lee muchos recursos distintos por minuto.
- Registros trampa (honeytokens): un recurso que ningún usuario real consulta; si alguien lo pide, marca la cuenta.
- No devuelvas en listados campos que solo se necesitan en el detalle.

## 8. Extensiones del navegador y agentes de IA

Sé honesto con el usuario: una extensión con permisos sobre el sitio puede leer el DOM y actuar como
el usuario, y con el permiso `cookies` puede incluso leer cookies HttpOnly. No hay bloqueo total.
El objetivo es limitar lo que puede sacar y hacer.

- Tokens nunca accesibles desde JS de la página (cookies HttpOnly en web, memoria + SecureStore en móvil).
- Sesiones cortas, revocables y ligadas a contexto (alerta si cambian IP/país y user-agent a la vez).
  Sigue el estado de Device Bound Session Credentials (DBSC) en Chrome: liga la cookie a una clave del dispositivo.
- Mínimos datos sensibles en el DOM; enmascara (últimos 4 dígitos) y revela bajo demanda con step-up.
- Acciones críticas (pagos, cambio de email/clave, borrar cuenta, exportar datos) con step-up y, en
  las de mayor valor, confirmación fuera de banda (email o push).
- Señales de automatización, solo como puntuación de riesgo y nunca como bloqueo único:
  `navigator.webdriver`, eventos con `isTrusted === false`, velocidades imposibles, ausencia de
  movimiento previo al clic. Se envían al backend, que decide (step-up, Turnstile, o bloqueo).
- **Agentes legítimos**: algunos agentes de IA firman sus peticiones (Web Bot Auth / HTTP Message
  Signatures, agentes verificados de Cloudflare). Aplica la política que eligió el usuario
  (pregunta 15): permitir lectura, exigir step-up en escrituras, o bloquear.
- Validación en servidor de todo lo que el cliente "garantiza" (precios, permisos, límites).

## 9. Si la app usa LLMs (también aplica al motor de copy en Python)

- **Prompt injection**: el contenido del usuario (y de webs, PDFs, emails) va delimitado como datos;
  el system prompt no contiene secretos; el modelo no recibe herramientas con efectos (enviar,
  borrar, pagar) sin lista blanca y confirmación humana.
- La salida del modelo es **input no confiable**: valídala con un esquema y escápala o sanitízala
  antes de mostrarla (XSS a través del modelo es real).
- **Denial of wallet**: cuota de tokens y de peticiones por usuario y por plan, `max_tokens` fijo,
  timeouts, y alerta de gasto diario.
- No envíes al proveedor datos personales que no hacen falta; redáctalos en los logs de prompts.
