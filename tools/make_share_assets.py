#!/usr/bin/env python3
"""Gera os assets estáticos de partilha e de ícone do site.

    python3 tools/make_share_assets.py            # escreve og.png, favicon.svg, favicon.ico
    python3 tools/make_share_assets.py --check     # só confirma que os ficheiros existem

Porque existe: o site não tem build. O `og.png` (1200x630), o `favicon.svg` e o
`favicon.ico` têm de estar no repositório, porque os rastreadores das redes
sociais e os browsers pedem-nos directamente. Este script só documenta como
foram feitos e permite repetir com outro texto ou outra paleta.

Requer Pillow (`pip install pillow`). A fonte do logótipo é a Geist, a mesma do
site; se não estiver disponível, cai para a fonte por omissão do Pillow.
"""

import os
import sys

try:
    from PIL import Image, ImageDraw, ImageFilter, ImageFont
except ImportError:  # pragma: no cover
    sys.exit("Falta o Pillow: pip install pillow")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

INK = (13, 15, 18)          # #0d0f12 fundo da página
BRAND = (27, 15, 69)        # #1b0f45 tinta do lobby
YELLOW = (255, 210, 63)     # #ffd23f destaque
WHITE = (242, 244, 247)     # #f2f4f7 texto
MUTED = (182, 188, 198)     # #b6bcc6 texto secundário

FONT_CANDIDATES = [
    os.path.join(ROOT, "tools", "Geist-Black.ttf"),
    "/tmp/fonts/Geist-Black.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]


def font(size, weight="black"):
    for path in FONT_CANDIDATES:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except OSError:
                pass
    return ImageFont.load_default(size)


def tracked(draw, xy, text, fnt, fill, spacing=0):
    """Desenha texto com espaçamento entre letras (o Pillow não tem tracking)."""
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=fnt, fill=fill)
        x += draw.textlength(ch, font=fnt) + spacing
    return x


def tracked_width(draw, text, fnt, spacing=0):
    return sum(draw.textlength(ch, font=fnt) + spacing for ch in text) - spacing


def make_og(path):
    w, h = 1200, 630
    img = Image.new("RGB", (w, h), INK)
    d = ImageDraw.Draw(img)

    # fundo: gradiente vertical + brilho radial por cima
    for y in range(h):
        t = y / (h - 1)
        d.line([(0, y), (w, y)], fill=(
            int(INK[0] + (BRAND[0] + 20 - INK[0]) * t * t),
            int(INK[1] + (BRAND[1] + 10 - INK[1]) * t * t),
            int(INK[2] + (BRAND[2] + 15 - INK[2]) * t * t),
        ))
    # brilho radial: máscara desfocada (o Pillow não tem gradientes radiais)
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).ellipse([-140, -470, w + 140, 400], fill=115)
    mask = mask.filter(ImageFilter.GaussianBlur(150))
    img = Image.composite(Image.new("RGB", (w, h), (64, 32, 176)), img, mask)
    d = ImageDraw.Draw(img)

    # mira decorativa à direita, como o ícone da app
    cx, cy, r = 985, 330, 150
    ring = (255, 210, 63)
    d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=ring, width=6)
    d.ellipse([cx - 14, cy - 14, cx + 14, cy + 14], fill=ring)
    for dx, dy in ((0, 1), (1, 0)):
        d.line([cx - (r + 42) * dx, cy - (r + 42) * dy, cx + (r + 42) * dx, cy + (r + 42) * dy], fill=ring, width=6)
    d.ellipse([cx - 46, cy - 46, cx + 46, cy + 46], outline=ring, width=3)

    # etiqueta superior
    small = font(24, "600")
    label = "FPS 5V5  ·  MULTIJOGADOR  ·  GRÁTIS"
    d.rounded_rectangle([80, 72, 80 + tracked_width(d, label, small, 3) + 44, 124], radius=26,
                        outline=(255, 210, 63, 120), width=2)
    tracked(d, (102, 84), label, small, YELLOW, 3)

    # logótipo
    big = font(126, "black")
    tracked(d, (80, 168), "BALA", big, WHITE, 2)
    tracked(d, (80, 296), "PERDIDA", big, YELLOW, 2)

    # divisor + linha de apoio
    d.line([82, 466, 232, 466], fill=YELLOW, width=5)
    sub = font(34, "600")
    d.text((82, 492), "5 rondas · CT vs TR · modo bomba", font=sub, fill=MUTED)

    foot = font(26, "600")
    tracked(d, (82, 566), "BALAPERDIDA.PAGES.DEV", foot, (140, 147, 158), 4)

    img.save(path, "PNG", optimize=True)
    return path


FAVICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="Bala Perdida">
  <rect width="64" height="64" rx="14" fill="#1b0f45"/>
  <g fill="none" stroke="#ffd23f" stroke-width="4">
    <circle cx="32" cy="32" r="15"/>
    <path d="M32 5v10M32 49v10M5 32h10M49 32h10"/>
  </g>
  <circle cx="32" cy="32" r="4.5" fill="#ffd23f"/>
</svg>
"""


def make_favicons(svg_path, ico_path):
    with open(svg_path, "w", encoding="utf-8") as f:
        f.write(FAVICON_SVG)
    # o .ico leva um PNG de 32x32 lá dentro (suportado por todos os browsers actuais)
    s = 32
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, s - 1, s - 1], radius=7, fill=BRAND + (255,))
    d.ellipse([9, 9, 23, 23], outline=YELLOW + (255,), width=2)
    d.line([16, 1, 16, 7], fill=YELLOW + (255,), width=2)
    d.line([16, 25, 16, 31], fill=YELLOW + (255,), width=2)
    d.line([1, 16, 7, 16], fill=YELLOW + (255,), width=2)
    d.line([25, 16, 31, 16], fill=YELLOW + (255,), width=2)
    d.ellipse([14, 14, 18, 18], fill=YELLOW + (255,))
    img.save(ico_path, sizes=[(32, 32), (16, 16)])
    return svg_path, ico_path


def main():
    check = "--check" in sys.argv
    targets = [os.path.join(ROOT, n) for n in ("og.png", "favicon.svg", "favicon.ico")]
    if check:
        missing = [t for t in targets if not os.path.exists(t)]
        if missing:
            sys.exit("Faltam: " + ", ".join(os.path.basename(m) for m in missing))
        print("Assets de partilha presentes: " + ", ".join(os.path.basename(t) for t in targets))
        return
    print(make_og(os.path.join(ROOT, "og.png")))
    print("\n".join(make_favicons(*targets[1:])))


if __name__ == "__main__":
    main()
