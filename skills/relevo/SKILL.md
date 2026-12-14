---
name: relevo
description: Úsala cuando el usuario la invoque o pida guardar el estado para limpiar la sesión con /clear y seguir en una sesión limpia sin perder nada; también cuando un aviso "RELEVO" del hook diga que la sesión ya compactó demasiadas veces.
---

# Relevo

Deja el trabajo listo para que una sesión limpia lo retome. Tú no puedes ejecutar `/clear`: lo
escribe el usuario. Lo que sí haces es dejar un relevo tan completo que la sesión nueva no
necesite nada de esta conversación. El hook le entrega el relevo a la sesión nueva cuando el
primer mensaje después del `/clear` empieza con `sigue`.

A diferencia de `pausa-segura`, aquí el usuario **sigue trabajando**: no hagas commit WIP, no
detengas procesos ni contenedores, no cambies de rama.

## 1. Llegar a un punto de corte

- No empieces pasos nuevos, agentes nuevos, instalaciones ni despliegues.
- Avisa en una línea: "Preparando relevo: termino <lo que está en curso> y guardo."
- **Agentes y subagentes en segundo plano:** espera a que terminen y anota su resultado. No cuentes
  con poder retomarlos después del `/clear`: lo que no quede escrito se pierde.
- No cortes nada que no se deba cortar: migraciones, instalaciones, operaciones de git y
  despliegues terminan primero.
- Si un comando largo se puede repetir sin daño (tests, builds), puedes dejarlo anotado en
  "Repetir al retomar" en vez de esperarlo.

## 2. Escribir el relevo

Obtén la ruta con el proyecto y un tema corto (lo que el usuario dirá después de `sigue`):

```bash
node "$HOME/.claude/skills/relevo/hooks/relevo-hook.js" ruta --tema "<proyecto> <tema corto>"
```

Escribe ahí el archivo con esta forma. Escribe para alguien con amnesia: rutas absolutas, SHAs
completos, comandos exactos, nada de "lo de arriba" ni "como hablamos".

```markdown
# Relevo — <AAAA-MM-DD HH:MM>

## Tarea
<objetivo general en dos líneas y, si hay plan, su ruta y en qué fase/paso va>

## Estado por frente
<un bloque por cada línea de trabajo abierta: qué es, dónde vive (repo/worktree, HEAD), en qué quedó>

## Hecho (con evidencia)
- <qué> — <commit/SHA, salida de test, archivo>

## A medias
- <archivo o tarea>: <qué falta exactamente>

## Siguiente paso
<la primera acción concreta al retomar, con el comando o archivo exacto>

## Reglas y decisiones vigentes del usuario
- <cada restricción o decisión que el usuario dio en esta sesión y que sigue en pie, en sus palabras>

## Resultados de agentes
<resumen de lo que devolvió cada agente; los que no terminaron, con lo que hay que relanzar>

## Repetir al retomar
- <tests o comandos que quedaron sin correr>

## Pendiente de decisión del usuario
- <preguntas abiertas: la sesión nueva las hace antes de seguir>
```

Cada relevo es un archivo nuevo: nunca reemplaces ni borres otro. Puede haber varios pendientes de
temas distintos y cada uno lo retoma la sesión que el usuario elija.

## 3. Guardar en memoria

Si hay memoria persistente (Engram), guarda un `mem_save` con:
- `title`: `Relevo: <tarea en pocas palabras>`;
- `type`: `session_summary`;
- `project`: explícito cuando el trabajo no es del proyecto por defecto;
- contenido: el "Siguiente paso", los frentes abiertos y la ruta del archivo de relevo.

La memoria es el respaldo. Lo que la sesión nueva lee es el archivo.

## 4. Cerrar

Comprueba que el archivo existe y relee su "Siguiente paso": tiene que poder ejecutarse sin
preguntar nada. Termina con un mensaje corto:

> Relevo guardado en `<ruta>`. Escribe `/clear` y después `sigue <proyecto o tema>`: la sesión nueva
> retoma desde "<siguiente paso en pocas palabras>".

## Cómo retoma la sesión nueva

El hook `relevo-hook.js` corre en `SessionStart`, en `UserPromptSubmit` y en `PostToolUse`:
- **`SessionStart`** ya no reclama ningún relevo: solo cuenta las compactaciones de cada sesión. Desde
  la 2.ª (`RELEVO_UMBRAL`) le pide al modelo que ejecute esta skill. Una sesión en modo sueño (skill
  `modo-sueno`) no recibe ese aviso: trabaja sin el usuario y nadie puede escribir `/clear` por ella.
- **Primer mensaje de la sesión**: si empieza con `sigue`, el hook busca entre los relevos sin consumir
  (por nombre y por la sección `## Tarea`) los que contienen todas las palabras de la pista.
  - Si coincide exactamente uno, lo renombra a `*.consumido.md` y te pide leerlo completo y retomar
    desde su "Siguiente paso".
  - Si no coincide ninguno, si coinciden varios o si no hay pista, te inyecta la lista de pendientes
    (hasta 15, del más reciente al más antiguo). Muéstrasela al usuario y pregúntale cuál retomar. No
    elijas tú ni leas ningún relevo hasta que responda. Cuando elija, ejecuta
    `node "$HOME/.claude/skills/relevo/hooks/relevo-hook.js" reclamar "<archivo>"` y lee el archivo que
    imprime. `<archivo>` es el nombre tal como sale en la lista (por ejemplo
    `sell-brain-pagos-20261027-1000.md`).
  - Nunca leas un `*.consumido.md`.
- Solo el primer mensaje de cada sesión cuenta. Un `sigue` más adelante no dispara nada.
- Después de `--resume` o `--continue` (o de bifurcar una sesión), `sigue` no busca relevos: esa sesión
  ya tiene historial y `sigue` significa "continúa".
- **Lectura directa (`PostToolUse`)**: si la sesión lee con `Read` o con un comando de lectura (`cat`,
  `head`, `sed`, …) un relevo pendiente que no escribió, el hook lo sella solo y le dice la ruta nueva. La
  sesión que escribió el relevo puede releerlo con `Read` y `Bash` sin sellarlo.

Si el usuario dice `sigue` y no llegó un aviso `RELEVO`, no busques relevos por tu cuenta: pregúntale
qué retomar.

Si recibes el aviso de compactación, termina el paso que no se puede cortar y ejecuta esta skill.
