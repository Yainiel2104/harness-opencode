# Servicios Python internos (p. ej. motor de copy)

Contenido:
1. Topología: nunca públicos por defecto
2. Autenticación entre servicios (HMAC)
3. FastAPI endurecido
4. Validación con Pydantic
5. Timeouts, cuotas y costos
6. LLMs: prompt injection y salida no confiable
7. Dependencias y secretos

## 1. Topología

El patrón por defecto: el cliente nunca habla con Python. Node autentica al usuario, aplica cuotas y
llama al servicio Python por la red interna de Docker.

- En `docker-compose`, el servicio Python usa `expose:` (red interna), no `ports:`. Si tiene que
  publicar un puerto, que sea `127.0.0.1:8001:8001`.
- Si de verdad debe ser público, aplica todo lo de este documento más rate limit (`slowapi` con Redis),
  CORS estricto y auth de usuarios igual que en Node.

## 2. Autenticación entre servicios (HMAC con timestamp)

Aunque sea interno: si alguien entra a la red (otro contenedor comprometido), no debe poder usar el servicio.

Node (cliente):

```ts
import { createHmac } from 'node:crypto';

export async function callCopyEngine(path: string, payload: unknown, userId: string) {
  const method = 'POST';
  const body = JSON.stringify(payload);
  const ts = Date.now().toString();
  // Se firma todo lo que Python usa para decidir: método, ruta, usuario y cuerpo.
  // Separador "\n": no puede aparecer en el método, la ruta ni el userId validado.
  const sig = createHmac('sha256', securityConfig.INTERNAL_HMAC_SECRET)
    .update(`${ts}\n${method}\n${path}\n${userId}\n`)
    .update(body)
    .digest('hex');
  const r = await fetch(`${securityConfig.COPY_ENGINE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Timestamp': ts, 'X-Signature': sig, 'X-User-Id': userId },
    body,
    signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) throw Object.assign(new Error('copy_engine_error'), { status: 502 });
  return r.json();
}
```

FastAPI (servidor):

```python
import hmac, hashlib, time
from fastapi import Depends, HTTPException, Request
from app.settings import settings

async def verify_internal(request: Request) -> None:
    ts = request.headers.get("x-timestamp", "")
    sig = request.headers.get("x-signature", "")
    user_id = request.headers.get("x-user-id", "")
    if not ts.isdigit() or abs(time.time() * 1000 - int(ts)) > 300_000:
        raise HTTPException(status_code=401)
    if not user_id or "\n" in user_id:
        raise HTTPException(status_code=401)
    body = await request.body()
    message = f"{ts}\n{request.method}\n{request.url.path}\n{user_id}\n".encode() + body
    expected = hmac.new(settings.internal_hmac_secret.encode(), message, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, sig):
        raise HTTPException(status_code=401)
    request.state.user_id = user_id  # el resto del servicio lee el usuario de aquí, ya verificado
```

Si `X-User-Id` (o cualquier header que Python use para decidir) queda fuera de la firma, quien
capture una petición puede cambiar el usuario dentro de la ventana de 5 minutos y la firma sigue
valiendo. Test obligatorio: misma petición con otro `X-User-Id` o con otro método → 401.

Aplica `dependencies=[Depends(verify_internal)]` al router. El `path` firmado debe ser el mismo en
ambos lados: si hay un proxy que añade o quita un prefijo, firma la ruta que ve Python. Para evitar
repeticiones dentro de la ventana de 5 min, guarda la firma en Redis con TTL y rechaza duplicados. El secreto es distinto por entorno y se
rota. Alternativas válidas: JWT corto firmado por Node con `aud="copy-engine"`, o mTLS.

## 3. FastAPI endurecido

```python
app = FastAPI(
    docs_url=None if settings.env == "production" else "/docs",
    redoc_url=None,
    openapi_url=None if settings.env == "production" else "/openapi.json",
)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.allowed_hosts)
```

- Sin CORS si es interno.
- Límite de tamaño de body: Uvicorn no lo trae; aplícalo en Nginx o con un middleware que rechace por
  `content-length` y corte la lectura.
- Uvicorn con `--proxy-headers --forwarded-allow-ips=<ip del proxy>` solo si hay proxy delante.
- Errores sin stack trace hacia fuera; logs con redacción de datos personales.
- Contenedor con usuario no root (ver infra-checklist.md).
- Flask: mismas ideas (`SECRET_KEY` fuerte, `debug=False`, `MAX_CONTENT_LENGTH`, verificación HMAC en `before_request`).

## 4. Validación con Pydantic

```python
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field

class CopyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    product: str = Field(min_length=1, max_length=200)
    audience: str = Field(max_length=500)
    tone: Literal["formal", "casual", "urgente"]
    variants: int = Field(default=3, ge=1, le=10)
```

`extra="forbid"` cumple el mismo papel que `z.strictObject` en Node.

## 5. Timeouts, cuotas y costos

- Node pone timeout a cada llamada y la cuota por usuario/plan se aplica **en Node** antes de llamar.
- Python pone timeout a cada llamada al proveedor de LLM y `max_tokens` fijo.
- Cola de trabajos para generaciones largas (el gestor central de jobs del proyecto) en vez de peticiones HTTP colgadas.
- Alerta de gasto diario del proveedor de LLM.

## 6. LLMs

- El input del usuario va en el mensaje de usuario, delimitado; nunca concatenado dentro del system prompt.
- Sin secretos ni datos de otros clientes en el prompt.
- Si el modelo usa herramientas, lista blanca y nada con efectos irreversibles sin confirmación.
- Valida la salida con Pydantic (formato JSON esperado) y trátala como no confiable: el frontend la
  muestra como texto o la sanitiza.
- Considera moderación de contenido si la salida se publica tal cual (anuncios, emails a terceros).

## 7. Dependencias y secretos

- Dependencias fijadas (lockfile de `uv` o `pip-tools`), `pip-audit` en CI, `bandit` como SAST.
- Configuración con `pydantic-settings`; el servicio no arranca si falta un secreto.
