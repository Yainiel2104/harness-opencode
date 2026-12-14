# Fase 6 · Prueba cerrada

Cuenta personal nueva: se necesitan **al menos 12 testers inscritos durante 14 días seguidos** antes
de pedir acceso a producción. Mínimo realista de todo el camino: ~3 semanas.

## Pasos de Claude

1. **Países**: la prueba cerrada tiene su propia lista. Un tester fuera de esos países no puede
   instalar. Pregunta de dónde son los testers y deja la lista en `testers.md`.
2. **`testers.md`**: tabla de testers (Gmail exacto, país, estado: invitado / aceptó / instaló),
   contador N/12 y fecha de inicio de los 14 días. Solo gente a la que se le puede escribir;
   recluta 16-20 para cubrir bajas.
3. **Mensaje de invitación** (listo para copiar, en el idioma de los testers) con el paso a paso:
   abrir el link **con el mismo Gmail de la lista**, tocar "Convertirse en verificador", instalar
   desde Play con esa cuenta y abrir la app al menos una vez.
4. **Cuenta de prueba** para los testers si la app pide login.

## Le toca al usuario

- Pruebas → Prueba cerrada → Alpha → Verificadores: pegar la lista de correos y guardar. Editarla no
  requiere revisión.
- Países: agregar los de los testers.
- **"Enviar N cambios a revisión"** en Descripción general de la publicación: eso inicia la
  revisión. Con publicación administrada desactivada, al aprobarse sale sola.
- Cuando Google aprueba, "Copiar vínculo" se activa. **Google no avisa a nadie** al agregar testers:
  el usuario manda el link con el mensaje de invitación.
- Esperar los 14 días. El contador está en Panel → Solicitar acceso a producción ("Actualmente, N
  verificadores aceptaron participar"). Si alguien se sale, el conteo puede reiniciarse.

## Si Google rechaza la revisión

Lee el motivo en Descripción general de la publicación. Corrige la causa real (etiquetas, ficha, declaraciones), nunca el disfraz, anótalo en el README y reenvía; el conteo de testers no cambia. Caso Tribu: rechazo "solo organizaciones" por etiquetas financieras; se dejaron solo Comunicación y Social y se reenvió.

## Durante los 14 días

Si hace falta un build nuevo, se sube a la misma prueba y el conteo no se reinicia (fase 5).
