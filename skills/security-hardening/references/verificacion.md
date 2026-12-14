# Verificación y cierre

## Tests automáticos (vitest o jest + supertest)

En `NODE_ENV=test` los limitadores usan memoria (ver abuso-bots.md) y se reinician entre tests.
Crea `tests/security/` con, como mínimo, los que apliquen:

| Área | Caso | Esperado |
|------|------|----------|
| Cabeceras | `GET /health` | HSTS, CSP, `nosniff`, sin `X-Powered-By` |
| CORS | `Origin` permitido | `Access-Control-Allow-Origin` igual al origen y `Allow-Credentials: true` |
| CORS | `Origin` no permitido | Sin `Access-Control-Allow-Origin` |
| Body | JSON mayor que el límite | 413 |
| Validación | Campo extra (`role: 'admin'`) en registro o perfil | 400 y el rol no cambia |
| Errores | Ruta que lanza error | 500 con `{ error: 'internal_error' }`, sin stack |
| Auth | Ruta protegida sin token / token caducado / firma falsa / `alg: none` | 401 |
| Refresh | Rotación normal | Token nuevo; el viejo deja de servir |
| Refresh | Reutilizar un refresh ya rotado | 401 y toda la familia revocada |
| Logout | Usar el access tras logout | 401 (si hay revocación por `sid`) |
| CSRF | `POST` con cookie sin `X-CSRF-Token` | 403 |
| CSRF | `POST` con `Sec-Fetch-Site: cross-site` | 403 |
| Rate limit | 6.º login fallido seguido | 429 con `Retry-After` |
| Enumeración | Login con email inexistente vs clave incorrecta | Mismo status y mismo mensaje |
| IDOR | Usuario A pide recurso de B | 404 |
| Roles | Usuario normal en ruta de admin | 403 |
| Multi-tenant | Listado del tenant A no incluye datos de B | Aislado |
| SSRF | `safeFetch` a `127.0.0.1`, `[::1]`, `10.0.0.1`, `169.254.169.254` | Error `ssrf_blocked` |
| Uploads | Archivo con extensión `.png` pero contenido de otro tipo | 400 |
| Interno | Llamada a Python sin firma o con timestamp viejo | 401 |
| Interno | Petición firmada reenviada con otro `X-User-Id` o con otro método | 401 |
| Config | Flag booleano de entorno con valor `"false"` | Se parsea como `false` |
| Observación | Control con `SECURITY_ENFORCE_*=false` que debería bloquear | Pasa y registra `*.would_block` |
| Observación | El mismo caso con el flag en `true` | Bloquea (429 / 403 / 400 según el control) |
| Migración | Login de usuario con hash bcrypt viejo | Entra y el hash queda en Argon2id |
| Migración | Petición con la credencial vieja durante la ventana de convivencia | Sigue funcionando |

Ejemplo:

```ts
import request from 'supertest';
import { describe, it, expect } from 'vitest';
import { app } from '../../src/app';

describe('seguridad: cabeceras y CORS', () => {
  it('pone cabeceras de seguridad', async () => {
    const r = await request(app).get('/health');
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['strict-transport-security']).toContain('max-age=');
  });

  it('no refleja orígenes desconocidos', async () => {
    const r = await request(app).get('/health').set('Origin', 'https://evil.example');
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });
});
```

Si `app` y `server.listen` están en el mismo archivo, sepáralos (`app.ts` exporta la app, `server.ts` escucha).

## Comprobaciones manuales / herramientas

- `npm audit --audit-level=high` en cada app; `pip-audit` en Python.
- `curl -sI https://api.<dominio>/health` para revisar cabeceras en staging.
- Mozilla HTTP Observatory y securityheaders.com sobre la web en staging.
- `testssl.sh` contra el dominio (TLS).
- OWASP ZAP baseline contra staging.
- Revisión rápida del código: `grep -rn "queryRawUnsafe\|dangerouslySetInnerHTML\|localStorage\|AsyncStorage\|EXPO_PUBLIC_\|console.log(.*token"`.

## Plantilla de SECURITY.md

```markdown
# Seguridad — <nombre del proyecto>

Última actualización: <fecha>

## Resumen
<2-3 líneas: clientes, modelo de auth, dónde corre>

## Implementado
| Área | Qué | Dónde |
|------|-----|-------|
| Cabeceras | helmet, HSTS, CSP de API | src/modules/security/headers.ts |
| ... | ... | ... |

## Decisiones
- <decisión> — <por qué> (p. ej. "Sin certificate pinning: Cloudflare rota certificados; se revisará al lanzar pagos")

## Variables de entorno
| Variable | Para qué | Ejemplo |
|----------|----------|---------|

## Límites de rate
<tabla final usada>

## Controles en observación (retrofit)
| Control | Flag | En observación desde | Criterio de salida | Estado |
|---------|------|----------------------|--------------------|--------|
| Rate limit | `SECURITY_ENFORCE_RATE_LIMIT` | <fecha> | 7 días sin `ratelimit.would_block` de usuarios legítimos | Observando |

Cómo activar uno: revisar los eventos `*.would_*` del periodo, poner el flag en `true`, desplegar y
vigilar 401/403/429 durante 24 h. Vuelta atrás: flag en `false`.

## Orden de despliegue (retrofit)
1. <paso> — vuelta atrás: <cómo>

## Pendiente manual
- [ ] <paso concreto con el valor exacto>

## Pendiente de código (fuera de esta pasada)
- [ ] <p. ej. passkeys en móvil>

## Cómo probar
- `npm run test -- tests/security`
- <comandos manuales>
```
