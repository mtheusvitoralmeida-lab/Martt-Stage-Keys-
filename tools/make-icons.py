#!/usr/bin/env python3
"""Gera a identidade visual do MARTT STAGE KEYS.

Marca: teclado em verde-claro sobre fundo grafite + espectro de áudio.
Saída: assets/images/{icon,splash-icon,favicon,android-icon-*}.png
"""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets" / "images"

ACCENT = (124, 255, 155)
ACCENT_DIM = (63, 160, 94)
KEY_TOP = (232, 255, 240)
KEY_BOTTOM = (150, 214, 172)
DARK = (7, 9, 10)
GRAPHITE_TOP = (20, 26, 29)
GRAPHITE_BOTTOM = (5, 7, 8)

SS = 2  # supersampling


def gradient(size: tuple[int, int], top: tuple[int, int, int], bottom: tuple[int, int, int]) -> Image.Image:
    w, h = size
    img = Image.new("RGB", (1, h))
    px = img.load()
    for y in range(h):
        t = y / max(1, h - 1)
        px[0, y] = tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
    return img.resize(size, Image.BILINEAR)


def glow(layer: Image.Image, radius: int, factor: float) -> Image.Image:
    blurred = layer.filter(ImageFilter.GaussianBlur(radius))
    return Image.blend(layer, blurred, factor)


def spectrum(draw: ImageDraw.ImageDraw, size: int, box: tuple[float, float, float, float]) -> None:
    """Barras de espectro com alturas variadas (assinatura sonora)."""
    x0, y0, x1, y1 = box
    heights = [0.30, 0.52, 0.74, 1.0, 0.66, 0.86, 0.56, 0.38, 0.24]
    bars = len(heights)
    slot = (x1 - x0) / bars
    width = slot * 0.44
    center = (y0 + y1) / 2
    for i, rel in enumerate(heights):
        cx = x0 + slot * (i + 0.5)
        half = (y1 - y0) / 2 * rel
        draw.rounded_rectangle(
            [cx - width / 2, center - half, cx + width / 2, center + half],
            radius=width / 2,
            fill=ACCENT,
        )


def keyboard(draw: ImageDraw.ImageDraw, size: int, box: tuple[float, float, float, float]) -> None:
    """Teclado com teclas brancas (gradiente verde-claro) e pretas."""
    x0, y0, x1, y1 = box
    whites = 5
    slot = (x1 - x0) / whites
    w = slot * 0.78
    radius = w * 0.14
    for i in range(whites):
        kx0 = x0 + slot * i + (slot - w) / 2
        kx1 = kx0 + w
        draw.rounded_rectangle([kx0, y0, kx1, y1], radius=radius, fill=KEY_TOP)
    # sombreamento inferior das teclas
    for i in range(whites):
        kx0 = x0 + slot * i + (slot - w) / 2
        kx1 = kx0 + w
        draw.rounded_rectangle(
            [kx0, y0 + (y1 - y0) * 0.62, kx1, y1], radius=radius, fill=KEY_BOTTOM
        )
    black_w = w * 0.56
    black_h = (y1 - y0) * 0.62
    for i in (0, 1, 3):
        bx = x0 + slot * (i + 1) - black_w / 2
        draw.rounded_rectangle(
            [bx, y0, bx + black_w, y0 + black_h],
            radius=black_w * 0.2,
            fill=(10, 14, 16),
        )


def mark(size: int, with_bg: bool) -> Image.Image:
    """Desenha a marca em um quadrado de `size` px."""
    s = size * SS
    if with_bg:
        img = gradient((s, s), GRAPHITE_TOP, GRAPHITE_BOTTOM).convert("RGBA")
        halo = Image.new("RGBA", (s, s), (0, 0, 0, 0))
        hd = ImageDraw.Draw(halo)
        hd.ellipse(
            [s * 0.08, -s * 0.22, s * 0.92, s * 0.62],
            fill=(124, 255, 155, 46),
        )
        halo = halo.filter(ImageFilter.GaussianBlur(s * 0.08))
        img = Image.alpha_composite(img, halo)
    else:
        img = Image.new("RGBA", (s, s), (0, 0, 0, 0))

    layer = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    spectrum(d, s, (s * 0.20, s * 0.20, s * 0.80, s * 0.50))
    keyboard(d, s, (s * 0.16, s * 0.56, s * 0.84, s * 0.86))

    if with_bg:
        layer = glow(layer, s * 0.006, 0.3)
    img = Image.alpha_composite(img, layer)
    return img.resize((size, size), Image.LANCZOS)


def mono(size: int) -> Image.Image:
    """Versão monocromática (branco sobre transparente) para ícones temáticos."""
    s = size * SS
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    x0, y0, x1, y1 = s * 0.20, s * 0.22, s * 0.80, s * 0.52
    bars = 9
    gap = (x1 - x0) / (bars * 1.9)
    width = gap * 0.95
    center = (y0 + y1) / 2
    heights = [0.32, 0.55, 0.78, 1.0, 0.72, 0.9, 0.6, 0.42, 0.26]
    for i, rel in enumerate(heights):
        cx = x0 + gap * 0.9 * (i * 2 + 1) / 2 + (x1 - x0) * 0.02
        half = (y1 - y0) / 2 * rel
        d.rounded_rectangle(
            [cx - width / 2, center - half, cx + width / 2, center + half],
            radius=width / 2,
            fill=(255, 255, 255, 255),
        )
    kb = (s * 0.16, s * 0.58, s * 0.84, s * 0.86)
    bx0, by0, bx1, by1 = kb
    whites = 5
    w = (bx1 - bx0) / whites
    for i in range(whites):
        kx0 = bx0 + i * w
        d.rounded_rectangle(
            [kx0, by0, kx0 + w * 0.9, by1], radius=w * 0.16, fill=(255, 255, 255, 255)
        )
    # recorte das teclas pretas
    black_w = w * 0.52
    black_h = (by1 - by0) * 0.58
    for i in (0, 1, 3):
        bx = bx0 + w * (i + 1) - black_w / 2
        d.rounded_rectangle(
            [bx, by0 - w * 0.04, bx + black_w, by0 + black_h],
            radius=black_w * 0.2,
            fill=(0, 0, 0, 0),
        )
    return img.resize((size, size), Image.LANCZOS)


def background(size: int) -> Image.Image:
    s = size * SS
    img = gradient((s, s), GRAPHITE_TOP, GRAPHITE_BOTTOM).convert("RGBA")
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    icon = mark(1024, True)
    icon.convert("RGB").save(OUT / "icon.png")

    splash = mark(1024, False)
    splash.save(OUT / "splash-icon.png")

    fav = mark(196, True).convert("RGB")
    fav.save(OUT / "favicon.png")

    foreground = mark(432, False)
    foreground.save(OUT / "android-icon-foreground.png")
    background(432).save(OUT / "android-icon-background.png")
    mono(432).save(OUT / "android-icon-monochrome.png")

    # logo quadrado usado em metadados/publicação
    mark(512, True).convert("RGB").save(OUT / "logo.png")
    print("ícones gerados em", OUT)


if __name__ == "__main__":
    main()
