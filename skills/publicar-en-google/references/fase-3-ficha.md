# Fase 3 · Ficha de la tienda

Play Console → Crecer → Presencia en la tienda → Ficha principal de Play Store.

| Campo | Límite | Archivo en `play-store/` | Quién |
|-------|--------|--------------------------|-------|
| Nombre de la app | 30 caracteres | `textos/nombre.txt` | Claude |
| Descripción breve | 80 caracteres | `textos/descripcion-corta.txt` | Claude |
| Descripción completa | 4000 caracteres | `textos/descripcion-larga.txt` | Claude |
| Icono | 512x512 PNG 32 bits, ≤1 MB | `graficos/icono-512.png` | Claude |
| Gráfico de funciones | 1024x500 JPG o PNG 24 bits sin alfa, ≤15 MB | `graficos/grafico-funciones-1024x500.png` | Claude |
| Capturas de teléfono | 2 a 8, 16:9 o 9:16, lado 320–3840 px | `capturas/` | 👤 Usuario |
| Video promocional | URL de YouTube | — | Opcional, se puede omitir |
| Categoría y etiquetas | — | `textos/categoria.txt` | Claude propone |
| Correo, sitio web, teléfono | Correo obligatorio | `textos/contacto.txt` | Claude |

**Etiquetas y categoría con cuenta personal:** nunca Finanzas, Inversiones ni Criptomonedas (ni
categoría Finanzas): provocan el rechazo "solo organizaciones" aunque la app solo hable de trading
(caso Tribu, 2026-11-12). Una red social o educativa va en Social o Educación. Si la app de verdad
opera con dinero, es el BLOQUEANTE #1 de `bloqueantes.md`.

## Textos

- La descripción breve dice qué es y para quién en una línea. Sin "la mejor", "#1", emojis en
  exceso ni mayúsculas sostenidas: Play los marca como spam de metadatos.
- La descripción larga tiene secciones cortas en mayúsculas (QUÉ PUEDES HACER, TU CUENTA,
  IMPORTANTE) con viñetas. **Cada función listada existe en el código** (`hechos.md`). Cierra con
  las URLs de privacidad y términos.
- Apps de trading o finanzas: aclara que el contenido es educativo, que no es asesoría financiera,
  que no garantiza resultados y que operar implica riesgo de pérdida. Edad mínima si la hay.
- Sin pagos ni compras externas (Hotmart, web): no los menciones. Si hay membresía, di solo "algunas funciones requieren una membresía activa".
- Si ya existe una descripción, no la copies: verifica cada viñeta en el código (en Tribu decía "reportar y bloquear" y "setups", que la app no tenía).
- Sin nombres de terceros que no tengas derecho a usar (marcas de brokers, "Google", "Meta") salvo
  para describir una integración real ("inicia sesión con Google").
- Cuenta caracteres con Python, no con `wc -m` (en Git Bash cuenta bytes y las tildes y la ñ suman de
  más): `python -c "print(len(open('textos/x.txt',encoding='utf-8').read().rstrip()))"`.
- La categoría que propongas es la **honesta** para la app, aunque choque con el bloqueante: no
  disfraces una app de trading como Social o Educación para esquivar el rechazo; es una declaración
  falsa. El choque se resuelve con cuenta de organización, no con otra etiqueta.

## Gráficos

```bash
python -I assets/generar_assets_tienda.py --icono <app>/assets/icon.png --logo <logo con transparencia> \
  --nombre "<Nombre>" --lema "<lema corto>" --punto "<función 1>" --punto "<función 2>" --punto "<función 3>" \
  --fondo "<color de fondo de marca>" --acento "<color de acento>" --salida play-store/graficos
```

- El icono sale del icono de la app (1024) reducido; si el proyecto ya tiene uno de 512 para la
  tienda, compáralos y usa el oficial.
- Abre el PNG generado y míralo antes de darlo por bueno: texto cortado, logo sin contraste, colores
  fuera de marca. El script falla con salida distinta de 0 si una medida no cumple.

## Capturas (👤)

Deja `capturas/LEEME.md` con: qué 4 a 8 pantallas mostrar (las funciones de la descripción, en el
mismo orden), con datos de ejemplo presentables y sin datos personales reales, en vertical, sin la
barra de notificaciones llena. Se toman con el teléfono y se suben tal cual.
