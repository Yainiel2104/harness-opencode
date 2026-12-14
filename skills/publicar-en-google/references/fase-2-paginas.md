# Fase 2 · Páginas públicas

Play pide URLs públicas que funcionen **sin iniciar sesión** y que se abran en una ventana de
incógnito con contenido real.

| Página | Dónde la pide Play | Obligatoria |
|--------|--------------------|-------------|
| Política de privacidad | Contenido de la app → Política de privacidad; también la ficha | Sí |
| Eliminación de cuenta | Seguridad de los datos → "URL para borrar la cuenta" | Sí, si hay cuentas |
| Términos | No la pide, pero la privacidad y la ficha suelen enlazarla | Recomendada |
| Estándares de seguridad infantil (CSAE) | Contenido de la app → Estándares de seguridad infantil | Solo apps sociales o de citas (si la pantalla aparece) |

## Reglas

- **URL de eliminación**: tiene que ser una página pública que explique cómo borrar la cuenta y los
  datos, y que permita pedirlo. La pantalla de borrado de dentro de la app (detrás del login) **no**
  sirve. En Tribu la buena fue `/eliminar-cuenta` (pública), no `/mi-cuenta/eliminar` (con sesión).
  La página dice: qué se borra, qué se conserva y por cuánto tiempo, y cómo pedirlo (en la app y por
  correo).
- **CSAE**: plantilla en `assets/seguridad-infantil.html`. Reemplaza `__APP_NAME__`,
  `__LEGAL_ENTITY__`, `__SUPPORT_EMAIL__` y `__FECHA__`, y ajusta los enlaces del menú a las rutas
  reales del sitio. Promete solo lo que el equipo va a cumplir: el usuario aprueba explícitamente el
  compromiso de reportar a NCMEC y a las autoridades, y el de cerrar cuentas de menores. Si la app
  no tiene "reportar" para el usuario, la página manda a reportar por correo, nunca a un botón que
  no existe. Play pide también un contacto CSAE: el correo de soporte.
- **Clona el estilo** de las páginas estáticas que ya existan (en Expo web, `public/<ruta>/index.html`
  se exporta tal cual). Si el sitio es un SPA, comprueba que el servidor resuelva
  `{path}/index.html` antes del fallback a la SPA.
- **Primero se muestra**: render local, captura en escritorio y en móvil, y el usuario aprueba el
  texto. Después se habla del deploy.

## Deploy

- Se despliega con el proceso normal del proyecto (su `deploy/README.md` o su CLAUDE.md), desde
  `main` y con OK del usuario.
- Si el usuario pide subir **solo** la página y en `main` hay cambios de otras sesiones que no se
  pueden desplegar, la salida acordada en Tribu fue copiar el archivo estático al contenedor web que
  lo sirve (`kubectl exec -i ... -- sh -c 'cat > ...'`) y comparar el md5 con el commit. Avísale que
  vive en el contenedor y se pierde si este se reinicia antes del próximo deploy normal (el próximo
  deploy desde `main` la deja fija).

## Verificación (obligatoria antes de dar la URL)

0. Una ruta que solo existe en el SPA (como `/eliminar-cuenta` en Tribu) devuelve el shell vacío con el `<title>` de la app, igual que una ruta inexistente: el título real lo pone el JS. Ábrela en un navegador real (Playwright o Chrome) y mira el contenido; curl no prueba nada.
1. `curl -s -o /dev/null -w "%{http_code}"` → 200, y el `<title>` del HTML es el de la página (no
   el de la SPA). Prueba también una ruta que no existe: si da el mismo 200 y el mismo `<title>`
   (en ATLAS, `<title>ATLAS</title>` en todas), curl no prueba nada y la única verificación válida es
   abrir la URL en un navegador real y mirar el contenido.
2. Captura en navegador real. Cloudflare reescribe los `mailto:` (email-protection): en el HTML
   crudo el correo no aparece, en el navegador sí. Eso está bien.
3. Recién ahí se le da la URL al usuario.
