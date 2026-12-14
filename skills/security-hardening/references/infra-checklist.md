# Infraestructura y CI

Dos partes: (A) archivos del repo que la skill sí crea o edita; (B) checklist manual que va a
`SECURITY.md` porque se hace en paneles o en el servidor.

## A. Archivos del repo

### Dockerfile (Node)

```dockerfile
FROM node:<LTS>-slim AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

FROM node:<LTS>-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:<LTS>-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps  --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
```

- Usa la LTS vigente (compruébala) y fija la versión menor. Sin secretos en `ARG`/`ENV` de build.
- Si se usa Prisma, añade `prisma generate` en build y copia el cliente generado.
- `.dockerignore` con `.env*`, `.git`, `node_modules`, `coverage`, `*.pem`.

### docker-compose (fragmento)

```yaml
services:
  api:
    build: .
    read_only: true
    tmpfs: [/tmp]
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    ports: ["127.0.0.1:3000:3000"]   # solo Nginx del host llega aquí
    env_file: .env
    deploy: { resources: { limits: { memory: 512m } } }
  postgres:
    image: postgres:<versión>
    # sin `ports`: solo accesible desde la red interna
  redis:
    image: redis:<versión>
    command: ["redis-server", "--requirepass", "${REDIS_PASSWORD}"]
    # sin `ports`
```

**Importante: los puertos publicados por Docker se saltan UFW.** `ports: ["5432:5432"]` deja Postgres
abierto a internet aunque UFW diga lo contrario. Por eso: sin `ports` en bases de datos, y la API ligada a `127.0.0.1`.

### Nginx (fragmento)

```nginx
server_tokens off;

# IP real cuando hay Cloudflare delante (rangos actuales: cloudflare.com/ips; actualízalos con un cron)
# set_real_ip_from 173.245.48.0/20;  ... uno por rango IPv4 e IPv6
real_ip_header CF-Connecting-IP;

server {
  listen 443 ssl;
  http2 on;
  ssl_protocols TLSv1.2 TLSv1.3;

  add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
  add_header X-Content-Type-Options "nosniff" always;
  add_header Referrer-Policy "strict-origin-when-cross-origin" always;
  # CSP del frontend: ver frontend-react.md (en la location que sirve la SPA)

  location ~ /\.(?!well-known) { deny all; }   # .env, .git... pero deja .well-known (App Links)

  location /api/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;   # ya es la IP real gracias a real_ip
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_hide_header X-Powered-By;
  }
}
```

Más límites y timeouts en abuso-bots.md. Si el proyecto ya tiene config de Nginx, intégralo ahí.

### GitHub Actions: `.github/workflows/security.yml`

Jobs (todos gratuitos):
- **gitleaks**: secretos en el historial (`gitleaks/gitleaks-action` o el binario).
- **npm audit** con `--audit-level=high` en cada app (y `pip-audit` si hay Python).
- **Semgrep CE** (SAST): gratuito también en repos privados. CodeQL es gratis solo en repos públicos;
  en privados requiere la licencia de seguridad de GitHub.
- **OWASP ZAP baseline** contra staging (opcional, en un workflow programado).
- Fija las actions por SHA de commit, no por tag, y `permissions: contents: read` por defecto.

Añade `.github/dependabot.yml` para npm, pip, docker y github-actions (semanal).

### `.env.example`

Todas las variables nuevas de seguridad, con comentario y sin valores reales. Verifica que `.env*`
(salvo `.env.example`) esté en `.gitignore`.

## B. Checklist manual (copiar a SECURITY.md, solo lo que aplique)

**Cloudflare**
- [ ] Proxy activo en registros de la app y la API
- [ ] SSL/TLS en Full (strict); "Always Use HTTPS"; TLS mínimo 1.2
- [ ] Origen inaccesible salvo por Cloudflare: Cloudflare Tunnel (`cloudflared`) o Authenticated Origin Pulls + firewall solo con IPs de Cloudflare en 443
- [ ] WAF: reglas administradas activas; regla de rate limiting en `/api/auth/*`
- [ ] Turnstile: crear widget, poner site key en la web y secret en el backend
- [ ] Decidir Bot Fight Mode tras probar la app móvil (ver abuso-bots.md)
- [ ] Bloqueo de crawlers de IA / AI Crawl Control según la decisión del usuario
- [ ] HSTS en Cloudflare solo si coincide con la política de la app

**Servidor (Ubuntu)**
- [ ] Usuario no root con sudo; `PermitRootLogin no`; `PasswordAuthentication no`; solo llaves SSH
- [ ] UFW: denegar entrada por defecto; permitir 22 (idealmente solo desde tu IP o por una VPN tipo Tailscale), 80 y 443
- [ ] fail2ban con la jail de sshd
- [ ] `unattended-upgrades` activo
- [ ] Archivos `.env` del servidor con permisos `600` y dueño el usuario que despliega
- [ ] Revisar `docker ps` y `ss -tulpn`: nada escuchando en 0.0.0.0 salvo 80/443 (y 22)

**Datos**
- [ ] Postgres/MySQL: usuario de la app sin privilegios de superusuario; uno distinto para migraciones si es posible
- [ ] Backups cifrados (p. ej. `pg_dump` + `age`) fuera del servidor; prueba de restauración mensual
- [ ] Redis sin exponer, con contraseña o ACL

**Monitoreo**
- [ ] Alertas por picos de 401/403/429/5xx y por eventos `auth.refresh_reuse`, `auth.login_failed` masivos
- [ ] Logs de seguridad centralizados y retenidos (sin datos sensibles)

**Móvil**
- [ ] Play Console: activar Play Integrity API y vincular el proyecto de Google Cloud; cuenta de servicio para el backend
- [ ] Apple Developer: capability App Attest; Associated Domains para Universal Links
- [ ] Publicar `/.well-known/assetlinks.json` y `/.well-known/apple-app-site-association`
- [ ] Certificado de firma de EAS Update generado y guardado fuera del repo

**Dominio y email**
- [ ] Registros CAA (solo las CA que usas), DNSSEC si el registrador lo permite
- [ ] SPF, DKIM y DMARC para el dominio que envía emails de verificación y reset (evita suplantación)
