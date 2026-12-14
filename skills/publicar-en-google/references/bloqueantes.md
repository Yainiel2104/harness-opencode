# Bloqueantes · lo que hace rechazar una app

Revísalos en la fase 0 y muéstraselos al usuario antes de gastar tiempo en el resto.

## 1. Cuenta personal + app de organización (el mayor)

Con una cuenta de desarrollador **personal creada después del 31-ago-2024**, Play rechaza con
*"Violation of Play Console Requirements: some types of apps can only be distributed by
organizations"* si ocurre cualquiera de estas:

- La app tiene funciones financieras (banca, préstamos, **trading de acciones o forex, copy
  trading**, fondos, billeteras o exchanges cripto), de salud, VPN o de gobierno, y así se declara
  (o se debería declarar).
- La **categoría o las etiquetas** de la ficha son Finanzas, Inversiones o Criptomonedas.

Caso real (Tribu Social, 2026-11-12): una red social sobre trading fue rechazada por las etiquetas
Criptomonedas, Finanzas e Inversiones.

Qué hacer:
- Si la app solo *habla* de trading (social, educativa): categoría Social o Educación, sin etiquetas
  financieras, y declaraciones según hechos.
- Si la app de verdad ofrece trading, copy trading o inversión: **no se puede publicar con cuenta
  personal**. Hace falta cuenta de organización (D-U-N-S) o transferir la app a una. Anótalo en
  `hechos.md` y en el README como BLOQUEANTE #1 y detén lo que cuesta dinero (builds de EAS).
- Nunca mientas en las declaraciones para sortearlo: es motivo de suspensión.

## 2. Contenido generado por usuarios sin reportar ni bloquear

Si hay posts, comentarios, chat, voz o fotos entre usuarios, el usuario final necesita **reportar y
bloquear dentro de la app**. La moderación de admin no cuenta. Verifícalo en el código en la fase 0 (`rg -i "reportar|bloquear|denunci"` y mira que sean pantallas del usuario, no `reportarVistos` ni admin). Si falta: es riesgo de rechazo, se anota ABIERTO, la ficha no dice que existe (el reporte por correo sí se puede mencionar) y se le propone implementarlo antes de pedir producción.

## 3. URL de eliminación de cuenta con sesión

Debe abrirse sin login (fase 2). Un SPA devuelve 200 en cualquier ruta: comprueba el contenido.

## 4. APK de verificación

Más de 150 MB, o sin `assets/adi-registration.properties`: ver fase 1.

## 5. Afirmaciones falsas en la ficha o los formularios

Funciones que la app no tiene, pagos externos mencionados, "la mejor", datos declarados que no
coinciden con lo que la app recoge. Todo sale de `hechos.md`.

## 6. Prueba cerrada incompleta

Menos de 12 testers inscritos o menos de 14 días seguidos.

## Rechazo "solo organizaciones" repetido

Si Google rechaza otra vez con "Play Console Requirements" después de corregir categoría y etiquetas, la causa es una declaración de Contenido de la app. Revisa en este orden: Funciones financieras ("Mi app no ofrece ninguna función financiera"), Apps de salud (ninguna casilla; ojo con "comunidades de pacientes"), VPN y Gobierno. En Tribu el 2.º rechazo vino de esa casilla de salud. Apela solo si todas están en "no" y la app de verdad no ofrece esos servicios.
