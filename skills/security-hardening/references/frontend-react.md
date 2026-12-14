# Frontend web (React)

Contenido:
1. Sesión y tokens en el navegador
2. XSS en React
3. CSP para una SPA (Vite) y para Next.js
4. Trusted Types
5. Otras cabeceras del frontend
6. Build, variables y dependencias
7. Formularios

## 1. Sesión y tokens

- La web no guarda tokens: usa la cookie HttpOnly que pone la API. Todas las llamadas con
  `credentials: 'include'` (fetch) o `withCredentials: true` (axios).
- El token CSRF se pide a `GET /auth/csrf`, vive en memoria (estado o módulo) y se envía en `X-CSRF-Token`
  en métodos que cambian estado. Un cliente HTTP centralizado (`src/lib/api.ts`) lo añade solo.
- Ante 401, el cliente redirige a login; ante 403 por CSRF, pide un token nuevo y reintenta una vez.
- Nada sensible en `localStorage`/`sessionStorage`/IndexedDB (cualquier XSS o extensión lo lee).

## 2. XSS en React

React escapa por defecto. Los agujeros típicos:

- `dangerouslySetInnerHTML`: solo con HTML sanitizado por `DOMPurify` (y nunca con salida de un LLM sin sanitizar).
- URLs del usuario en `href`/`src`: valida el protocolo (`https:`/`http:`/`mailto:`); bloquea
  `javascript:` y `data:` aunque la versión de React lo filtre.
- Markdown: `react-markdown` sin `rehype-raw`, o con `rehype-sanitize`.
- `eval`, `new Function`, `setTimeout(string)`: prohibidos. Añade la regla de ESLint `no-eval` y,
  si existe en el proyecto, un plugin de seguridad para React.
- Datos inyectados en HTML del servidor (SSR): serializa con un escapado seguro, nunca `JSON.stringify` dentro de `<script>`.
- Busca en el código: `grep -rn "dangerouslySetInnerHTML\|innerHTML\|eval(\|new Function"`.

## 3. CSP

**SPA con Vite servida como estáticos (Nginx o Express).** El build genera scripts externos, así que
se puede usar `script-src 'self'` sin nonces:

```
Content-Security-Policy:
  default-src 'self';
  script-src 'self';
  style-src 'self';
  img-src 'self' data: https:;
  font-src 'self';
  connect-src 'self' https://api.dominio.com;
  frame-ancestors 'none';
  base-uri 'none';
  form-action 'self';
  object-src 'none';
  upgrade-insecure-requests
```

- Si una librería inyecta estilos inline (muchas de CSS-in-JS), añade `'unsafe-inline'` solo en `style-src` y anótalo en SECURITY.md.
- Turnstile: añade `https://challenges.cloudflare.com` a `script-src` y `frame-src`.
- Analytics / pixel (Meta, Google Tag Manager): cada uno exige sus dominios; GTM además abre mucho la
  CSP. Lístalos explícitamente; nunca `script-src *`.
- Despliega primero como `Content-Security-Policy-Report-Only` con un endpoint de reportes
  (`report-to` / `report-uri` apuntando a un endpoint del backend con rate limit), revisa una semana y después pasa a enforce.
- En `vite dev` la CSP estricta rompe el HMR: aplícala solo en el servidor de producción/staging.

**Next.js**: CSP con nonce por petición generado en el middleware y pasado a los scripts; sigue la
guía oficial de CSP de la versión instalada.

## 4. Trusted Types (avanzado)

`require-trusted-types-for 'script'` hace que los sinks peligrosos (`innerHTML`, etc.) solo acepten
valores creados por una política. Actívalo en Report-Only primero: algunas librerías lo rompen.
DOMPurify puede devolver `TrustedHTML` (`RETURN_TRUSTED_TYPE: true`). El soporte varía entre navegadores; es una capa extra, no la principal.

## 5. Otras cabeceras del frontend (en Nginx o en quien sirva el build)

- `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`,
  `Permissions-Policy` (desactiva cámara, micrófono, geolocalización si no se usan),
  `Cross-Origin-Opener-Policy: same-origin` (si hay popups de OAuth, prueba `same-origin-allow-popups`).
- `index.html` con `Cache-Control: no-cache`; assets con hash con caché larga.

## 6. Build, variables y dependencias

- Todo `VITE_*` (o `NEXT_PUBLIC_*`) es público. Solo URLs y claves públicas (site key de Turnstile, etc.).
- Source maps de producción: no publicarlos (`build.sourcemap: false`) o subirlos de forma privada a la herramienta de errores.
- Scripts de terceros desde CDN con Subresource Integrity (`integrity` + `crossorigin`) o, mejor, autoalojados.
- Lockfile versionado, `npm audit` en CI, revisa paquetes nuevos (fecha, mantenedores, descargas) antes de añadirlos.

## 7. Formularios

- `autocomplete` correcto (`email`, `current-password`, `new-password`, `one-time-code`): ayuda a los
  gestores de contraseñas y a las passkeys.
- Validación con el mismo esquema Zod que el backend si es un monorepo (paquete compartido), pero el
  backend valida siempre de nuevo.
- Honeypot y Turnstile según abuso-bots.md.
