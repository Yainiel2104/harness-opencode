---
name: pausa-segura
description: Úsala solo cuando el usuario la invoque, o diga que se tiene que ir, que deja el trabajo por hoy o que quiere pausar la sesión sin perder nada; y con "retomar" cuando vuelva y quiera seguir donde lo dejó.
---

# Pausa segura

Sin argumento → **pausar** (pasos 1 a 5). Con `retomar` → ir a la sección **Retomar**.

Lo más probable es que el usuario se esté yendo y no vaya a responder. No hagas preguntas: decide
con estas reglas y deja constancia de cada decisión en el archivo de estado. Esperar está permitido
(el usuario prefiere esperar a perder trabajo); cortar algo que no se debe cortar, no.

## 1. Dejar de empezar trabajo nuevo

- No inicies pasos nuevos del plan, ni agentes nuevos, ni instalaciones, builds o despliegues nuevos.
- Avisa en una línea: "Pausando: termino <lo que está en curso> y guardo."

## 2. Llegar a un punto seguro

Haz inventario de lo que está en marcha: la tarea actual, agentes y subagentes, comandos en segundo
plano (lista de tareas / shells en background) y contenedores que levantó la sesión. Trata cada cosa así:

| En curso | Qué hacer | Por qué |
|----------|-----------|---------|
| Edición de código (uno o varios archivos que van juntos) | Terminar el cambio hasta un estado coherente si es corto; si no, dejarlo como está y anotar exactamente qué falta | El commit WIP lo guarda igual; lo importante es que al volver se sepa dónde quedó |
| Agentes / subagentes trabajando | Esperar a que terminen y copiar su resultado al archivo de estado | Su resultado solo existe en esta sesión |
| Migraciones de BD, seeds, `prisma migrate` | Esperar siempre, nunca cortar | Deja el esquema a medias |
| `npm install`, `pip install`, `npx expo install` | Esperar | Corta y quedan `node_modules` o el lockfile inconsistentes |
| Operaciones git (commit, merge, rebase, pull) | Esperar a que terminen; con un conflicto de merge/rebase abierto, no abortar: anotarlo | Abortar puede perder resoluciones ya hechas |
| Despliegue en curso | Esperar a que termine y verificar el resultado; nunca cortar | Producción a medias |
| Acción hacia afuera (enviar, publicar, escribir en un servicio) | Terminar la que está en curso, no empezar otra | Evita duplicados o envíos parciales |
| Tests, lint, typecheck | Esperar si acaban en pocos minutos; si no, cortar y anotar que hay que repetirlos | Solo se pierde tiempo de ejecución |
| `docker build`, descargas, `docker pull` | Se puede cortar | La caché se conserva y se repite al volver |
| Servidores de desarrollo (`npm run dev`, `expo start`, `uvicorn`…) | Se detienen en el paso 4 | No tienen trabajo pendiente |

Mientras esperas, no uses `sleep` en primer plano: deja que las tareas en segundo plano te avisen al
terminar (o usa la herramienta de monitoreo de la sesión) y no narres cada comprobación. Solo si algo
lleva unos 30 minutos sin ningún avance (la salida no cambia, el proceso no consume CPU), trátalo
como colgado: córtalo y anótalo.

## 3. Guardar el trabajo

### 3.1 Archivo de estado

Escribe `.claude/pausa/ESTADO.md` en la raíz de cada repo tocado en la sesión (si no hay repo, en la
carpeta de trabajo):

```markdown
# Pausa — <AAAA-MM-DD HH:MM>

## En qué estaba
<tarea general y, si había plan, en qué fase/paso iba (con ruta del plan)>

## Hecho en esta sesión
- ...

## A medias
- <archivo>: <qué falta exactamente>

## Siguiente paso
<lo primero que hay que hacer al volver>

## Resultados de agentes
<resumen de lo que devolvió cada agente que terminó durante la pausa>

## Repetir al volver
- <tests o comandos que se cortaron>

## Entorno detenido
| Tipo | Nombre / ID | Cómo levantarlo |
|------|-------------|-----------------|
| compose | <proyecto> | `docker compose -f <archivos> start` |
| proceso | <comando> | `<comando para arrancarlo>` |

## Pendiente de decisión del usuario
- <preguntas abiertas, conflictos de git, cosas que no se pudieron resolver solo>
```

### 3.2 Commit WIP (en cada repo con cambios)

1. `git status`. Si hay archivos que no deben versionarse y no están ignorados (`.env*`, llaves,
   `*.pem`, dumps, archivos enormes), **no los añadas**: anótalos en el estado.
2. Elige dónde va el commit (si el `CLAUDE.md` del proyecto fija otra convención de ramas, manda esa):
   - En `main`/`master` o en una rama desde la que se despliega → crea `wip/pausa-<AAAAMMDD-HHMM>`.
   - HEAD detached (típico de un worktree) → haz el commit ahí mismo. Sin rama, solo el SHA lo
     encuentra: ponlo en el mensaje final y en el punto de retoma (paso 7), junto con la ruta del
     worktree. No lo metas en `ESTADO.md`: el SHA cambia con cada commit o amend.
   - Cualquier otra rama → la rama actual.
3. Añade los cambios. Incluye `.claude/pausa/ESTADO.md` con `git add -f` (`.claude/` suele estar en
   `.gitignore`). Haz commit con `chore(wip): pausa segura — <resumen corto>`.
4. Si un hook rechaza el commit:
   - Por tests, lint o typecheck (el trabajo está incompleto) → repite con `--no-verify` y anótalo.
   - Por escaneo de secretos (gitleaks, detect-secrets, trufflehog…) → **nunca** `--no-verify`. Saca
     del stage el archivo señalado, haz el commit sin él y anótalo en "Pendiente de decisión del usuario".
5. **No hagas push** salvo que el usuario lo haya pedido: un push puede disparar CI o despliegues.
6. Si hay un merge o rebase con conflictos abierto, no hagas commit: deja el árbol como está y descríbelo en el estado.
7. Si la sesión tiene memoria persistente (engram u otra), guarda un "PUNTO DE RETOMA" con el repo,
   la rama o el SHA y la ruta de `ESTADO.md`.

Si la sesión tiene lista de tareas, actualízala para que refleje lo hecho y lo pendiente.

## 4. Detener procesos y contenedores de la sesión

Detén **solo lo que esta sesión levantó** o los contenedores del proyecto en el que trabajaba. Nunca
contenedores de otros proyectos, nunca Docker Desktop entero, nunca nada en servidores remotos o producción.

**Procesos**
- Comandos en segundo plano lanzados por la sesión: detenlos con la herramienta de tareas/shells de la sesión.
- Procesos arrancados de otra forma: identifícalos por el PID o el puerto que usaron y páralos de
  forma ordenada primero (Linux/macOS: `kill -INT`, luego `-TERM`; Windows: `taskkill /PID <pid>` sin `/F`).
  Fuerza solo si no responden.
- Comprueba que los puertos quedaron libres (Windows: `netstat -ano | findstr LISTENING`;
  Linux/macOS: `lsof -iTCP -sTCP:LISTEN -n -P`).

**Docker**
- Identifica los contenedores: `docker compose ps` desde la carpeta del proyecto, con los mismos `-f`
  que usó la sesión (p. ej. `docker-compose.dev.yml`), más los `docker run` que la sesión haya lanzado.
- Detén con `docker compose -f <archivos> stop -t 60`. `stop` conserva contenedores, volúmenes y
  redes, así que al volver basta `start`. Los 60 s dan tiempo a que Postgres, MySQL o Redis cierren limpio.
- Nunca `down -v`, `docker system prune`, ni borrar volúmenes o imágenes.
- Anota en la tabla "Entorno detenido" el comando exacto para levantar cada cosa.

## 5. Verificar y cerrar

Comprueba:
- Nada de lo que levantó la sesión sigue corriendo (`docker compose ps`, puertos).
- Cada repo tocado tiene su commit WIP (o su estado descrito si había conflictos).
- `ESTADO.md` está escrito y es entendible sin el contexto de esta sesión.

Termina con un mensaje corto: dónde se paró, rama y commit, qué se detuvo, si algo quedó pendiente
de decisión, y "Para seguir: `/pausa-segura retomar`".

## Retomar (`/pausa-segura retomar`)

1. Busca `.claude/pausa/ESTADO.md`. Si no está en la rama actual, busca en este orden: el "PUNTO DE
   RETOMA" en la memoria persistente, la rama WIP más reciente (`git branch --list "wip/pausa-*"`),
   el último commit de pausa (`git log --all --grep "pausa segura" -n 1`) y `git worktree list`.
2. Léelo entero antes de tocar nada.
3. Levanta el entorno con los comandos de "Entorno detenido" y espera a que los healthchecks estén en verde.
4. Si HEAD es el commit WIP y no se subió (`git branch -r --contains HEAD` no devuelve nada),
   deshazlo conservando los cambios (`git reset --soft HEAD~1`) para que no quede en el historial.
   Si ya se subió, déjalo: reescribir historia publicada lo decide el usuario. Si se creó una rama `wip/pausa-*`,
   sigue trabajando en ella; el merge lo decide el usuario al terminar.
5. Borra `.claude/pausa/ESTADO.md` (ya está leído) para que no acabe en un commit final.
6. Repite lo de "Repetir al volver" y resume al usuario en dos líneas: dónde estaba y cuál es el siguiente paso.
7. Si "Pendiente de decisión del usuario" tiene algo, pregúntalo antes de seguir; si no, continúa con el siguiente paso.
