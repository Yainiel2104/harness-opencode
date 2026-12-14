# Aislamiento: el laboratorio en Docker

Contenido:
1. Estructura de `~/laboratorio`
2. Imagen del laboratorio
3. Copia del harness (baseline)
4. Credenciales: nunca al alcance del candidato
5. Proxy de modelos (DeepSeek fijado)
6. Contenedores y redes
7. Qué piezas pueden convivir con el token de Claude
8. Limpieza

El host del usuario es Windows con Docker Desktop. Usa rutas con `$HOME` y comandos `docker` estándar;
en PowerShell, `$HOME\laboratorio`.

**Objetivo de diseño: que nunca haga falta revocar una credencial.** Por eso las keys no entran en los
contenedores donde corre código del candidato, y lo que sí tiene que entrar (el token de Claude) solo
convive con piezas de bajo riesgo.

## 1. Estructura

```
~/laboratorio/                 repo git local del laboratorio
  registro.md                  qué se evaluó, versión y veredicto
  informes/                    un informe por evaluación
  banco/                       banco de pruebas (ver banco-pruebas.md)
    tareas/<id>/               prompt, proyecto de partida y verificador
    baseline/                  resultados del harness actual, por versión del harness
  harness/                     copia saneada del harness (se regenera en cada evaluación)
    claude/                    -> ~/.claude dentro del contenedor de Claude
    hermes/                    -> ~/.hermes dentro del contenedor de Hermes
  candidatos/<nombre>-<version>/
  docker/
    Dockerfile
    compose.yml
    proxy-llm.yaml             config del proxy de modelos
  .env.proveedor               key del proveedor de modelos (solo la lee el proxy)
  .env.claude                  token de Claude Code (solo lo lee el contenedor de Claude)
  .env.lab                     clave interna del proxy (no sirve fuera del laboratorio)
```

`.gitignore` del laboratorio: `.env.*`, `candidatos/`, `harness/`, `banco/**/node_modules`.

## 2. Imagen

```dockerfile
# ~/laboratorio/docker/Dockerfile
FROM node:<LTS>-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git python3 python3-venv ca-certificates jq \
 && rm -rf /var/lib/apt/lists/*
RUN useradd -m lab
USER lab
WORKDIR /home/lab
# Claude Code y Hermes en las versiones que usa el usuario (compruébalas en el host antes de construir)
RUN npm install -g @anthropic-ai/claude-code@<version>
# Hermes Agent: instalar con el método oficial de su documentación para Linux, fijando la versión
```

- Fija las versiones de Claude Code y Hermes a las del host: si no, se mide el cambio de versión y no el candidato.
- Usuario sin privilegios, sin `sudo`.

## 3. Copia del harness (baseline)

Copia a `~/laboratorio/harness/` **solo la configuración**, saneada:

- **Claude**: `CLAUDE.md`, `settings.json`, `skills/`, `agents/`, `commands/`, configuración de hooks y
  de MCP. **Excluye** credenciales y sesiones (`.credentials.json`, historiales, `projects/`, caches) y
  quita del `settings.json` y de la config MCP cualquier token o API key.
- **Hermes**: `SOUL.md`, `MEMORY.md`/`USER.md` si forman parte de cómo trabaja, skills, config de toolsets
  y MCP. En la config del modelo, **conserva el nombre exacto del modelo y el nivel de razonamiento**
  que usa hoy, pero cambia la URL base y la key por las del proxy (sección 5). **Excluye** claves y logs.
- **Engram**: no se conecta el Engram real. Si el banco necesita memoria, usa un export de prueba sin datos sensibles.
- Servidores MCP que dependen de servicios del usuario (Drive, GitHub, bases de datos reales) quedan
  desactivados en la copia; si una tarea los necesita, se sustituyen por datos de prueba.

Calcula un hash de `harness/` y úsalo como **versión del harness**: el baseline guardado solo vale para esa versión.

## 4. Credenciales

| Credencial | Dónde vive | Quién la ve |
|------------|-----------|-------------|
| Key del proveedor de modelos (la que usa Hermes) | `.env.proveedor` | Solo el contenedor `proxy-llm` |
| Clave interna del proxy (aleatoria, generada para el laboratorio) | `.env.lab` | Hermes de pruebas. Fuera de la red interna no sirve para nada |
| Token de Claude Code (`claude setup-token`, de la suscripción Pro) | `.env.claude` | Solo `pruebas-claude` |

- Usa una key del proveedor **separada de la de trabajo** si el proveedor lo permite. Aunque esté
  protegida por el proxy, así nunca se toca la key que usa tu Hermes diario.
- El token de Claude no se puede proteger con un proxy (la autenticación de la suscripción no está
  pensada para eso), así que se protege limitando qué corre a su lado (sección 7).

## 5. Proxy de modelos (DeepSeek fijado)

El proveedor del usuario da varios modelos con la misma key. Para que la comparación sea fiel, **Hermes
se prueba siempre con el mismo modelo DeepSeek que usa en su harness actual**, y el proxy lo garantiza:
solo expone ese modelo y rechaza cualquier otro. Esto también impide que un candidato use la key para
modelos más caros.

Ejemplo con LiteLLM Proxy (fija su versión; compruébala antes):

```yaml
# ~/laboratorio/docker/proxy-llm.yaml
model_list:
  - model_name: <nombre-exacto-del-modelo-en-la-config-de-hermes>
    litellm_params:
      model: openai/<id-del-modelo-deepseek-en-el-proveedor>
      api_base: <url-base-del-proveedor>
      api_key: os.environ/PROVEEDOR_API_KEY
general_settings:
  master_key: os.environ/LAB_PROXY_KEY
```

- `model_name` es el mismo nombre que ya figura en la config de Hermes: así la copia del harness solo
  cambia la URL base (`http://proxy-llm:4000/v1`) y la key (`LAB_PROXY_KEY`), nada más.
- Lee el nombre del modelo y su nivel de razonamiento de la config real de Hermes; no los supongas.
- El proxy registra cada petición: úsalo como fuente de tokens y tiempos para el banco de pruebas, y
  comprueba que todas las respuestas son del modelo esperado. Una ejecución con otro modelo se invalida.
- **Excepción**: cuando lo que se evalúa es un modelo, se añade como una segunda entrada de `model_list`
  solo para esa evaluación y se compara contra la de DeepSeek.

## 6. Contenedores y redes

```yaml
# ~/laboratorio/docker/compose.yml
networks:
  interna: { internal: true }   # sin salida a internet
  salida: {}

x-endurecido: &endurecido
  cap_drop: [ALL]
  security_opt: ["no-new-privileges:true"]
  mem_limit: 4g
  cpus: 2

services:
  inspeccion:          # Fases 2-3: leer y desmontar. Sin red y sin credenciales.
    build: .
    <<: *endurecido
    network_mode: none
    read_only: true
    tmpfs: [/tmp]
    volumes: [ "../candidatos/${CANDIDATO:?define CANDIDATO}:/home/lab/candidato:ro" ]
    command: ["sleep", "infinity"]

  proxy-llm:           # Única pieza con la key del proveedor.
    image: ghcr.io/berriai/litellm:<version>
    <<: *endurecido
    env_file: [ ../.env.proveedor, ../.env.lab ]
    volumes: [ "./proxy-llm.yaml:/app/config.yaml:ro" ]
    command: ["--config", "/app/config.yaml", "--port", "4000"]
    networks: [ interna, salida ]

  pruebas-hermes:      # Solo ve el proxy y los MCP de prueba. Sin internet.
    build: .
    <<: *endurecido
    env_file: [ ../.env.lab ]
    networks: [ interna ]
    volumes:
      - ../harness/hermes:/home/lab/.hermes
      - ../banco:/home/lab/banco
      - ../candidatos/${CANDIDATO:?define CANDIDATO}:/home/lab/candidato:ro
    command: ["sleep", "infinity"]

  pruebas-claude:      # Tiene el token de Claude: solo piezas de bajo riesgo (sección 7).
    build: .
    <<: *endurecido
    env_file: [ ../.env.claude ]
    networks: [ salida, interna ]
    volumes:
      - ../harness/claude:/home/lab/.claude
      - ../banco:/home/lab/banco
    command: ["sleep", "infinity"]

  candidato-mcp:       # Servidores MCP del candidato, sin credenciales y sin internet.
    build: .
    <<: *endurecido
    networks: [ interna ]
    volumes: [ "../candidatos/${CANDIDATO:?define CANDIDATO}:/home/lab/candidato:ro" ]
    command: ["sleep", "infinity"]
```

- `${CANDIDATO:?...}` hace que compose falle si la variable no está definida. Con `${CANDIDATO}` a
  secas se montaría `candidatos/` entero y el contenedor vería todos los candidatos a la vez.
- Si `proxy-llm` no arranca con `cap_drop: [ALL]`, mira `docker compose logs proxy-llm` y devuelve
  solo la capacidad que pida el error (`cap_add`). No quites el bloque `endurecido` entero.
- En `pruebas-claude` no se monta la carpeta del candidato: solo se copian dentro las piezas que
  cumplen la sección 7, ya revisadas.
- Cada configuración (baseline o baseline + pieza) se prepara en una carpeta propia
  (`harness-<config>/`) para que una prueba no contamine a la siguiente, y cada ejecución arranca desde
  una copia limpia del proyecto de la tarea.
- Si se puede, restringe además la salida de `pruebas-claude` a los dominios de Anthropic (proxy de
  salida o reglas de firewall de Docker). Si no, anótalo en el informe.

## 7. Qué piezas pueden convivir con el token de Claude

| Pieza | Dónde se prueba | Condición |
|-------|-----------------|-----------|
| Skills, prompts, `CLAUDE.md`, agentes, comandos (texto) | `pruebas-claude` | Revisión estática sin instrucciones ocultas para agentes |
| Scripts incluidos en una skill (`scripts/`) | `pruebas-claude` | Revisados como código y con riesgo **bajo**; si no, no se prueban con Claude |
| Servidores MCP | `candidato-mcp`, conectado por la red interna (MCP por HTTP; si solo soporta stdio, envuélvelo con un puente stdio→HTTP dentro de `candidato-mcp`) | Cualquier riesgo no alto |
| Hooks y plugins con código | `pruebas-claude` | Solo con riesgo **bajo**. Si no, se prueban con Hermes (si aplica) o se descartan |
| CLIs | `pruebas-claude` | Solo con riesgo **bajo**; si no, se prueban en `pruebas-hermes` |

Si durante una prueba aparece un comportamiento sospechoso (accesos a archivos o red inesperados),
detén `pruebas-claude` de inmediato, marca el candidato como Dañino y avisa al usuario para que decida
si rota el token.

## 8. Limpieza

- Al terminar: `docker compose -f ~/laboratorio/docker/compose.yml down`.
- La imagen se conserva (se reutiliza); las carpetas `harness-<config>/` temporales se borran.
- Desechar o Dañino → `candidatos/<nombre>-<version>/` se borra. Adoptado → se conserva hasta integrar.
