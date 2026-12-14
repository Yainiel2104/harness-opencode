---
description: "Encuentra worktrees ociosos y borra los que ya están mergeados y sin dueño, solo con el OK del usuario"
---
Pedido de limpieza: $ARGUMENTS

Los worktrees se borran cuando un carril se integra y al cierre de un plan, dejando como máximo uno libre
por repo; esta orden limpia lo que sobra, como worktrees viejos de antes de esa regla. Corre solo cuando
el usuario la invoca, en primer plano, y no borra nada sin su OK.

1. **Reportar, sin borrar nada.** Lista el inventario con la herramienta `worktree_list` de OpenCode y,
   para cada ruta, revisa el estado con git:

   ```
   git -C <ruta> status --porcelain
   git -C <ruta> log --oneline main..HEAD
   ```

   Arma tres listas y muéstralas en español: `borrables` (sin cambios y con todo mergeado en `main`),
   `conservados` (con cambios, sin mergear o con commits propios) y `errores` (no se pudo leer).
   Nunca marques como borrable un worktree con cambios, sin mergear, o que no esté bajo `main`.

2. **Preguntar UNA vez** cuáles de los `borrables` se borran, y detenerte a esperar. Sin un OK en
   palabras del usuario no se borra nada. Solo se pueden elegir rutas de `borrables`.

3. **Con el OK**, borrar uno por uno con la herramienta `worktree_remove`, pasando la ruta absoluta de
   cada uno y `force: false`. Si la herramienta pide confirmación forzada porque hay cambios sin commitear,
   no la fuerces: repórtalo y sigue con el siguiente. Un worktree que cambió desde el reporte se vuelve a
   evaluar antes de borrarlo.

4. **Al final**, vuelve a listar con `worktree_list` y muestra qué quedó, distinguiendo los que tienen
   commits propios de los que están limpios y mergeados.

5. **Nunca** `git worktree remove --force` ni `git worktree prune` (los bloquea el permiso `shell` y el
   plugin del harness). Nunca toques un worktree con cambios o sin mergear. Nada corre en segundo plano y
   no se edita ningún otro archivo.

Reporta cada ruta borrada con la salida de la herramienta como evidencia.
