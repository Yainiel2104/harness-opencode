"""Generate the Google Play listing graphics: 512x512 icon and 1024x500 feature graphic.

Usage (run with `python -I`):
  python -I generar_assets_tienda.py --icono app/assets/icon.png --logo app/assets/logo.png \
    --nombre "My App" --lema "One line tagline" \
    --punto "First feature" --punto "Second feature" --punto "Third feature" \
    --fondo "#0A0E1A" --acento "#00D4FF" --vineta "#B57CFF" --salida play-store/graficos

Play requirements checked at the end: icon 512x512 PNG (32-bit, max 1 MB), feature graphic
1024x500 JPEG or 24-bit PNG without alpha (max 15 MB).
"""
import argparse
import os
import sys

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ICON_SIZE = 512
FEATURE_W, FEATURE_H = 1024, 500
MAX_ICON_BYTES = 1024 * 1024
MAX_FEATURE_BYTES = 15 * 1024 * 1024

FONT_CANDIDATES = {
    'bold': ['C:/Windows/Fonts/segoeuib.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
             '/System/Library/Fonts/Supplemental/Arial Bold.ttf'],
    'regular': ['C:/Windows/Fonts/segoeui.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
                '/System/Library/Fonts/Supplemental/Arial.ttf'],
    'light': ['C:/Windows/Fonts/segoeuisl.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
              '/System/Library/Fonts/Supplemental/Arial.ttf'],
}


def load_font(weight, size):
    for candidate in FONT_CANDIDATES[weight]:
        if os.path.exists(candidate):
            return ImageFont.truetype(candidate, size)
    return ImageFont.load_default()


def fit_font(draw, text, weight, size, max_width):
    font = load_font(weight, size)
    while size > 12 and draw.textlength(text, font=font) > max_width:
        size -= 2
        font = load_font(weight, size)
    return font


def build_icon(icon_path, out_dir):
    icon = Image.open(icon_path).convert('RGBA').resize((ICON_SIZE, ICON_SIZE), Image.LANCZOS)
    target = os.path.join(out_dir, 'icono-512.png')
    icon.save(target, optimize=True)
    return target


def build_feature_graphic(args, out_dir):
    background = Image.new('RGB', (FEATURE_W, FEATURE_H), args.fondo)
    glow = Image.new('RGB', (FEATURE_W, FEATURE_H), args.fondo)
    glow_draw = ImageDraw.Draw(glow)
    glow_draw.ellipse((60, 20, 500, 480), fill=args.brillo1)
    glow_draw.ellipse((620, -120, 1180, 300), fill=args.brillo2)
    glow = glow.filter(ImageFilter.GaussianBlur(110))
    canvas = Image.blend(background, glow, 0.85).convert('RGBA')

    logo_size = 360
    logo = Image.open(args.logo or args.icono).convert('RGBA').resize((logo_size, logo_size), Image.LANCZOS)
    canvas.alpha_composite(logo, (80, (FEATURE_H - logo_size) // 2))

    draw = ImageDraw.Draw(canvas)
    text_x = 500
    max_text_width = FEATURE_W - text_x - 40
    draw.text((text_x, 140), args.nombre, font=fit_font(draw, args.nombre, 'bold', 58, max_text_width), fill='#FFFFFF')
    draw.text((text_x, 222), args.lema, font=fit_font(draw, args.lema, 'regular', 30, max_text_width), fill=args.acento)
    for index, point in enumerate(args.punto[:3]):
        y = 290 + index * 40
        draw.ellipse((text_x, y + 11, text_x + 10, y + 21), fill=args.vineta)
        point_font = fit_font(draw, point, 'light', 24, max_text_width - 24)
        draw.text((text_x + 24, y), point, font=point_font, fill=(255, 255, 255, 215))

    target = os.path.join(out_dir, 'grafico-funciones-1024x500.png')
    canvas.convert('RGB').save(target, optimize=True)
    return target


def check(path, size, max_bytes, mode_ok):
    image = Image.open(path)
    weight = os.path.getsize(path)
    ok = image.size == size and weight <= max_bytes and image.mode in mode_ok
    print(f"{'OK ' if ok else 'BAD'} {os.path.basename(path)} {image.size} {image.mode} {weight // 1024} KB")
    return ok


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--icono', required=True)
    parser.add_argument('--logo')
    parser.add_argument('--nombre', required=True)
    parser.add_argument('--lema', required=True)
    parser.add_argument('--punto', action='append', default=[])
    parser.add_argument('--fondo', default='#0A0E1A')
    parser.add_argument('--brillo1', default='#3A1A8C')
    parser.add_argument('--brillo2', default='#14206B')
    parser.add_argument('--acento', default='#00D4FF')
    parser.add_argument('--vineta', default='#B57CFF')
    parser.add_argument('--salida', required=True)
    args = parser.parse_args()

    os.makedirs(args.salida, exist_ok=True)
    icon = build_icon(args.icono, args.salida)
    feature = build_feature_graphic(args, args.salida)
    all_ok = check(icon, (ICON_SIZE, ICON_SIZE), MAX_ICON_BYTES, {'RGBA', 'RGB'})
    all_ok = check(feature, (FEATURE_W, FEATURE_H), MAX_FEATURE_BYTES, {'RGB'}) and all_ok
    sys.exit(0 if all_ok else 1)


if __name__ == '__main__':
    main()
