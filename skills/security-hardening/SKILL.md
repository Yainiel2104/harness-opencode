---
name: security-hardening
description: Úsala cuando el usuario pida asegurar, blindar, auditar la seguridad, hacer hardening o aplicar OWASP en un proyecto Node/Express, Expo/React Native, React web o servicios Python, sea una base recién creada o un proyecto existente con usuarios en producción. También cuando pida CORS, helmet, cookies HttpOnly, CSRF, rate limiting, anti-bots, Turnstile, secretos filtrados o protección móvil, aunque no mencione la skill.
---

# Blindaje de seguridad

La skill tiene dos modos con las mismas referencias técnicas y distinto flujo inicial:

- **bootstrap**: base recién creada, sin usuarios reales. Se implementa la seguridad completa.
- **retrofit**: proyecto con código de negocio o con usuarios en producción. Se audita, se
  aprueba un plan y se endurece sin cortar a nadie (`references/retrofit.md`).

## Principios (y por qué)

- **El servidor es la única frontera real.** Todo lo del cliente (web, móvil, extensiones,
  agentes de IA) se asume manipulable. Cada control del frontend tiene su equivalente en el backend.
- **Seguridad centralizada.** Toda la seguridad del backend vive en un módulo
  (`src/modules/security/` o la convención que ya use el proyecto) y se registra desde un solo
  punto (`registerSecurity(app)`), no regada por las rutas.
- **Test primero.** Cada control nace con su test fallando (rojo), luego se implementa (verde). Un
  control sin test se rompe en el próximo refactor sin que nadie lo note, y un test que nunca falló
  no prueba nada.
- **Observación antes que bloqueo** (retrofit). Lo que puede rechazar tráfico legítimo arranca
  registrando lo que bloquearía, detrás de un flag `SECURITY_ENFORCE_*`.
- **No romper lo existente.** Lee cada archivo antes de editarlo. Si ya hay CORS, auth o rate
  limit, adáptalo y dilo; no lo dupliques ni lo reemplaces en silencio.
- **Respetar las decisiones previas.** Lo que el proyecto ya decidió (engram, ADRs, `docs/`,
  `CLAUDE.md`, `SECURITY.md`) se mantiene. Si una decisión es insegura, se reporta como hallazgo y
  decide el usuario.
- **Librerías mantenidas, no criptografía casera.** Antes de instalar, comprueba la versión vigente
  (`npm view <paquete> version time.modified`; en Expo, `npx expo install`). Si un paquete lleva más
  de ~12 meses sin publicar, busca la alternativa. Ante una duda de API, consulta la doc de la
  versión instalada (context7 si está disponible), no la memoria.
- **Configuración validada al arrancar** (Zod). Si falta un secreto o un origen, la app no arranca.

## Paso 0 — Elegir el modo

| Señal observable | Modo |
|------------------|------|
| Hay usuarios reales, datos de producción o un despliegue activo | retrofit |
| Hay lógica de negocio con auth propia, aunque no esté desplegada | retrofit |
| Base recién creada, sin usuarios ni datos que conservar | bootstrap |

Si el código no lo deja claro, esa es tu primera pregunta: "¿Este proyecto ya tiene usuarios reales
en producción?".

## Paso 1 — Detectar el stack y las decisiones previas (sin preguntar)

Resume en una tabla corta:

- `package.json` de cada app (monorepo `apps/*` o carpetas `backend/`, `mobile/`, `web/`).
- Express 4 o 5 (cambia el manejo de errores async y `req.query`), TypeScript o JS, ESM o CJS.
- ORM / driver (Prisma, Drizzle, Knex, `mysql2`, `pg`) y Redis (`ioredis`, `redis`).
- Auth existente (`jsonwebtoken`, `jose`, `passport`, `better-auth`, Clerk, Firebase...).
- Logger y testing (vitest, jest, supertest) y el comando que corre los tests.
- Expo: `app.json`/`app.config.*`, SDK, expo-router, dev build o solo Expo Go.
- Web: Vite, Next.js u otro, y cómo se sirve.
- Python: `pyproject.toml`/`requirements.txt`, FastAPI o Flask, y cómo lo llama el backend.
- Infra: `Dockerfile`, `docker-compose*.yml`, Nginx, `.github/workflows/`, `.env.example`.
- Decisiones previas: `mem_search` con 2-4 términos cortos (si hay engram), `docs/`, ADRs,
  `CLAUDE.md`, `SECURITY.md`.
- Trabajo en curso: `git worktree list`, `git branch --no-merged <rama principal>` y los planes o
  ledgers abiertos. Por cada hallazgo que toque un archivo cambiado en esas ramas, compara con la
  versión de la rama (`git diff <principal>..<rama> -- <archivo>`). Anota si ya está arreglado ahí,
  parcial o en conflicto. Así no se hace un segundo arreglo que choque en el merge.
- Reglas de despliegue del proyecto (`CLAUDE.md`, `docs/`): desde qué rama, cómo y quién lo aprueba.

## Paso 2 — Auditoría (solo retrofit)

Abre con una línea al usuario: el modo elegido y que empiezas la auditoría sin tocar código.

Sigue `references/retrofit.md` secciones 1-3: estado de cada control con evidencia, escaneo de todo
el historial con gitleaks y el reporte `docs/security-audit.md`. **No se toca código en este paso.**
Un hallazgo Crítico activo (secreto filtrado en uso) se avisa en cuanto aparece, en un mensaje
propio y sin pregunta. La decisión sobre ese hallazgo va después, como una pregunta más.

## Paso 3 — Preguntas, de a una

- **Una pregunta por mensaje**, y espera la respuesta. Primero las que cambian la arquitectura
  (clientes, modelo de auth, Redis, proxy), después el resto.
- Cada pregunta lleva su default recomendado y el porqué en una línea.
- Si el usuario responde "defaults", aplica los defaults de todas las preguntas pendientes y avanza.
- Solo pregunta lo que no dedujiste en los pasos 1 y 2.

| # | Pregunta | Por qué importa | Default |
|---|----------|-----------------|---------|
| 1 | Clientes: solo móvil, solo web o ambos | Cookies HttpOnly (web) vs Bearer + SecureStore (móvil) o híbrido | Ambos (híbrido) |
| 2 | Dominio de la API y orígenes web (prod, staging, dev) | CORS, cookies, CSP. En retrofit, la observación de CORS confirma la lista | `api.<dominio>`, `app.<dominio>`, `http://localhost:5173` |
| 3 | Auth: propia (JWT + refresh rotativo) o Better Auth; métodos | Cambia toda la fase de auth. En retrofit, reemplazar el auth existente exige confirmación explícita | Propia, email + clave |
| 4 | MFA (TOTP) y/o passkeys | Fase de auth avanzada | TOTP opcional para usuarios, obligatorio para admin |
| 5 | Roles y multi-tenant | Autorización e IDOR | `user`, `admin`; sin multi-tenant |
| 6 | ¿Hay Redis en producción? | Rate limit distribuido y revocación de sesiones | Sí |
| 7 | ¿Va detrás de Cloudflare y/o Nginx? | `trust proxy` e IP real | Cloudflare → Nginx → app |
| 8 | Subida de archivos: tipos, tamaño, destino | Fase de uploads | No hay uploads |
| 9 | Límites de rate | No bloquear a usuarios reales | Tabla de `references/abuso-bots.md` |
| 10 | Turnstile en formularios públicos web | Anti-bot; requiere site key y secret | Sí, en web |
| 11 | Móvil: Play Integrity / App Attest; certificate pinning | El pinning puede dejar la app sin conexión si rota el certificado | Integrity sí, pinning no |
| 12 | Servicios Python: cuáles, públicos o internos, si llaman a un LLM | Auth entre servicios, prompt injection, costos | Internos, llamados solo por Node |
| 13 | Proveedor de email transaccional | Verificación y reset de clave | Pendiente (interfaz lista) |
| 14 | Campos sensibles a cifrar en reposo | Cifrado a nivel de campo | Solo los secretos MFA |
| 15 | Agentes de IA que actúan por el usuario | Fase de bots/agentes | Permitir lectura, step-up en acciones críticas |
| 16 | Retrofit: días de observación antes de enforce | Criterio de salida de cada flag | 7 días con tráfico real |
| 17 | Retrofit: si hay un secreto filtrado en uso, ¿se rota ya aunque cierre las sesiones? | Rotar `JWT_SECRET` desconecta a todos | Sí, rotar |

## Paso 4 — Plan y aprobación

Escribe el plan en un archivo (`docs/plan-security.md`, o con el comando de planificación del
proyecto si existe). Debe incluir:

- Las fases que aplican y los hallazgos que cierra cada una (retrofit).
- Los paquetes, con la versión verificada.
- Los archivos a crear o modificar.
- Los controles que van en observación y su flag.
- Las migraciones sin corte (`references/retrofit.md` sección 5).
- El orden de despliegue.
- Los pasos manuales.

Las fases sin hallazgos ni controles nuevos no entran al plan; se listan en una línea como "ya está
bien" o "no aplica".

**Críticos explotables primero, en un bloque hotfix.** Si hay Críticos que se pueden explotar hoy
(auth saltable, endpoint caro sin auth, escalada de privilegios, puerto de BD abierto), van en un
bloque 0 aparte: arreglo mínimo con su test, rotaciones manuales y despliegue propio, antes del
resto del plan. No esperan a que terminen las 10 fases. Si el arreglo ya existe en una rama en
curso (Paso 1), el bloque 0 trae ese cambio y no reescribe otro. Para traerlo:
`git cherry-pick` del commit que lo contiene, si ese commit no arrastra otros cambios. Si viene
mezclado, se copian esas mismas líneas, idénticas, para que el merge las resuelva solo; el plan
anota de qué commit salieron. Lo que falte se agrega encima, con su test.

Si las reglas de despliegue del proyecto impiden un deploy propio del bloque 0 (por ejemplo, "un
único deploy agrupado"), mandan las reglas del proyecto. Pregunta al usuario si el hotfix puede ser
una excepción. El default recomendado es un deploy agrupado solo con el bloque 0.

**No se toca código hasta que el usuario apruebe el plan.**

## Paso 5 — Implementar por fases

- Trabaja en un worktree o rama propia (obligatorio en retrofit). Nunca directo en la rama principal.
  Un worktree detached cuenta. Crear rama o no lo decide la convención del proyecto.
  Si el árbol de trabajo tiene cambios sin commitear, para y pregunta qué hacer con ellos antes de
  crear la rama. El reporte de auditoría sin seguimiento es la excepción: queda así a propósito.
- Antes del primer cambio, corre la suite existente y anota el resultado como línea base. Un test
  que ya fallaba antes no es culpa de esta pasada, pero hay que saberlo.
- Lee la referencia de cada fase **justo antes** de ejecutarla. Salta las que no aplican.
- Por cada control: test que falla → control → test en verde. En retrofit, los controles en
  observación llevan dos tests: flag en `false`, pasa y registra `*.would_block`; flag en `true`,
  bloquea.
- Al terminar cada fase: typecheck, build y tests del proyecto. Si algo falla, se arregla antes de
  seguir.
- Un commit por control o grupo cohesivo, en el formato de commits del proyecto. Si no hay uno
  definido, conventional commits: `feat(security): ...`, `fix(security): ...`,
  `test(security): ...`, `ci(security): ...`.
- Informa en una línea al cerrar cada fase: qué quedó, qué falta.

| Fase | Qué incluye | Referencia |
|------|-------------|------------|
| 1. Base | Módulo `security`, config validada, `trust proxy`, límites de body, errores, logs con redacción | `references/backend-express.md` |
| 2. Cabeceras y CORS | helmet, HSTS, CSP de la API, Permissions-Policy, CORS con lista blanca | `references/backend-express.md` |
| 3. Auth y sesiones | Argon2id, tokens, cookies `__Host-`, CSRF, refresh rotativo, MFA, OAuth, recuperación | `references/auth-sesiones.md` |
| 4. Autorización | Políticas centralizadas, IDOR/BOLA, mass assignment, `omit` de campos sensibles | `references/auth-sesiones.md` |
| 5. Validación e inyecciones | Zod estricto, SQLi, prototype pollution, ReDoS, path traversal, SSRF, uploads | `references/backend-express.md` |
| 6. Abuso, bots, scraping, agentes IA | Rate limit por niveles, Turnstile, honeypots, anti-enumeración, crawlers de IA | `references/abuso-bots.md` |
| 7. Web React | CSP del frontend, XSS, tokens, Trusted Types, source maps | `references/frontend-react.md` |
| 8. Móvil Expo | SecureStore, App Integrity, pinning, deep links, captura de pantalla, OTA firmado | `references/mobile-expo.md` |
| 9. Servicios Python | Red interna, firma HMAC entre servicios, Pydantic, LLM y prompt injection | `references/python-servicios.md` |
| 10. Infra y CI | Docker, Nginx, workflow de seguridad en GitHub Actions, checklist manual | `references/infra-checklist.md` |

En retrofit, aplica además `references/retrofit.md` sección 4 (observación) y sección 5 (migraciones).

## Paso 6 — Verificar

Corre la tabla de tests y las comprobaciones de `references/verificacion.md`. Pega la salida real de
los comandos: sin evidencia, la fase no está terminada.

## Paso 7 — Despliegue

- Sigue las reglas de despliegue del proyecto. Si no hay, pregunta antes de proponer una.
- **Nunca se despliega sin un OK explícito del usuario para ese despliegue.** Aprobar el plan no
  autoriza el deploy.
- En retrofit, un deploy es el primer paso, no el final. Los controles salen en observación; pasar
  cada flag a `true` es un cambio aparte, después de la ventana acordada.
- Después de cada deploy: comprobación en producción de lo que se cambió (`curl -sI` de cabeceras,
  login real y una ruta protegida). Se pega la salida.

## Paso 8 — Cierre

- `SECURITY.md` en la raíz con la plantilla de `references/verificacion.md`. En retrofit incluye
  "Controles en observación" (flag, desde cuándo, criterio de salida) y el orden de despliegue.
- Una retro corta de la skill: qué preguntó de más, qué no cubría, qué hubo que inventar. Sirve
  para mejorarla.

## Lo que no se hace desde el código

Cloudflare (WAF, Turnstile, Tunnel, Bot Fight Mode, AI Crawl Control), firewall y SSH del servidor,
rotación de secretos en servidores y bases de datos, Play Console / Google Cloud, Apple Developer y
DNS se configuran fuera del repo. No digas que los configuraste: cada uno va a "Pendiente manual" de
`SECURITY.md`, con pasos concretos y los valores exactos.

## Errores que hay que evitar

- `trust proxy` mal puesto: o todos comparten la IP del proxy (el rate limit bloquea a todos) o
  cualquiera falsifica `X-Forwarded-For` (el rate limit no sirve).
- CORS con `origin: true` o `*` junto a `credentials: true`, y creer que CORS protege la API: solo
  afecta a navegadores; curl y las apps nativas no envían `Origin`.
- Booleanos de entorno con `z.coerce.boolean()`: `"false"` se vuelve `true`. Usa `z.stringbool()`.
- Tokens en `localStorage`, `AsyncStorage` o MMKV sin cifrar.
- Secretos en `EXPO_PUBLIC_*`, `VITE_*` o `extra` de `app.config`: viajan dentro de la app y son públicos.
- Rate limit en memoria con varias instancias o reinicios frecuentes.
- Middlewares que reasignan `req.query` en Express 5 (es un getter). `xss-clean` y `csurf` están
  abandonados; no los instales.
- CSP estricta en producción sin probar: primero `Content-Security-Policy-Report-Only`.
- HSTS con `preload` sin confirmar que todos los subdominios sirven HTTPS: es casi irreversible.
- En retrofit: cambiar transporte de tokens, hashing o IDs de golpe. Usa la tabla de migraciones sin corte.
- Firmas HMAC que dejan fuera headers que el receptor usa para decidir (`X-User-Id`).

## Señales de que te estás saltando el flujo

| Pensamiento | Realidad |
|-------------|----------|
| "Hago todas las preguntas juntas, es más rápido" | Una por mensaje; "defaults" cierra el resto en un paso |
| "El plan es obvio, arranco" | Sin aprobación del plan no se toca código |
| "Los tests los escribo al final, en verificación" | Cada control nace con su test en rojo |
| "Es un proyecto existente, pero el cambio es chico" | Si puede rechazar tráfico legítimo, va en observación |
| "El secreto ya se borró del repo" | Sigue en el historial; si está en uso, se rota |
| "Cierro las sesiones, que vuelvan a entrar" | Solo si el usuario lo decide con el impacto explicado |
| "Es solo un escaneo de puertos / una consulta de lectura a prod" | Toda prueba contra producción pide OK antes |
| "El plan está aprobado, despliego" | El deploy lleva su propio OK |
| "Arreglo el Crítico junto con todo lo demás" | Los Críticos explotables van en el bloque 0 y se despliegan primero |
