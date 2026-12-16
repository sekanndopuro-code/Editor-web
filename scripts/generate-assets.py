#!/usr/bin/env python3
"""
Clean-room procedural asset generator for Slide Chart Editor (iOS & Web).
Generates:
  - 66 TestPlay skin textures (pure geometric Pillow rasterization, 4x supersampled)
  - 4 synthesized 16-bit PCM WAV hitsounds (44.1 kHz, peak-normalized to -1.5 dBFS)
  - 1024x1024 app icon (for iOS bundle)
  - WebP sprite atlas + skinAtlas.json (for WebGL2 TestPlay)

Zero external images or proprietary font files are used.
"""

from __future__ import annotations

import json
import math
import sys
import struct
import wave
from pathlib import Path
from typing import Callable, Dict, List, Sequence, Tuple

from PIL import Image, ImageDraw, ImageFilter, ImageFont

# ---------------------------------------------------------------------------
# Color & vector helpers
# ---------------------------------------------------------------------------

RGB = Tuple[int, int, int]
RGBA = Tuple[int, int, int, int]
Pt = Tuple[float, float]


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def lerp_rgba(c0: RGBA, c1: RGBA, t: float) -> RGBA:
    t = max(0.0, min(1.0, t))
    return (
        int(round(lerp(c0[0], c1[0], t))),
        int(round(lerp(c0[1], c1[1], t))),
        int(round(lerp(c0[2], c1[2], t))),
        int(round(lerp(c0[3], c1[3], t))),
    )


def draw_round_stroke(
    draw: ImageDraw.ImageDraw,
    pts: Sequence[Pt],
    width: float,
    color: int | RGBA,
) -> None:
    if len(pts) < 2:
        return
    r = width * 0.5
    w_int = max(1, int(round(width)))
    for i in range(len(pts) - 1):
        x0, y0 = pts[i]
        x1, y1 = pts[i + 1]
        draw.line([(x0, y0), (x1, y1)], fill=color, width=w_int)
    for x, y in pts:
        draw.ellipse([x - r, y - r, x + r, y + r], fill=color)


def make_color_glow(
    size: Tuple[int, int],
    draw_fn: Callable[[ImageDraw.ImageDraw], None],
    rgb: RGB,
    blur_radius: float,
    intensity: float = 1.0,
) -> Image.Image:
    """Blur an L-channel mask and colorize with pure RGB (prevents dark RGBA fringe)."""
    mask = Image.new("L", size, 0)
    md = ImageDraw.Draw(mask)
    draw_fn(md)
    if blur_radius > 0:
        mask = mask.filter(ImageFilter.GaussianBlur(radius=blur_radius))
    if intensity != 1.0:
        mask = mask.point(lambda v: min(255, max(0, int(round(v * intensity)))))
    out = Image.new("RGBA", size, (rgb[0], rgb[1], rgb[2], 255))
    out.putalpha(mask)
    return out


def arc_pts(
    cx: float,
    cy: float,
    rx: float,
    ry: float,
    deg0: float,
    deg1: float,
    steps: int = 24,
) -> List[Pt]:
    out: List[Pt] = []
    for i in range(steps + 1):
        a = math.radians(lerp(deg0, deg1, i / steps))
        out.append((cx + rx * math.cos(a), cy + ry * math.sin(a)))
    return out


# ---------------------------------------------------------------------------
# Pure geometric vector font (unit box [0..1] x [0..1])
# ---------------------------------------------------------------------------


def build_glyph_strokes() -> Dict[str, List[List[Pt]]]:
    """Geometric sans-serif strokes in normalized [0..1] x [0..1] glyph space."""
    g: Dict[str, List[List[Pt]]] = {}

    # Digits
    g["0"] = [
        arc_pts(0.50, 0.30, 0.32, 0.27, 180, 360)
        + [(0.82, 0.70)]
        + arc_pts(0.50, 0.70, 0.32, 0.27, 0, 180)
        + [(0.18, 0.30)],
    ]
    g["1"] = [[(0.28, 0.22), (0.54, 0.04), (0.54, 0.96)], [(0.24, 0.96), (0.80, 0.96)]]
    g["2"] = [
        arc_pts(0.50, 0.27, 0.31, 0.23, 195, 395, 22)
        + [(0.19, 0.96), (0.84, 0.96)]
    ]
    g["3"] = [
        arc_pts(0.49, 0.26, 0.29, 0.22, 205, 450, 20) + [(0.42, 0.48)],
        [(0.42, 0.48)] + arc_pts(0.49, 0.72, 0.32, 0.24, -90, 155, 22),
    ]
    g["4"] = [
        [(0.66, 0.96), (0.66, 0.04), (0.14, 0.68), (0.86, 0.68)],
    ]
    g["5"] = [
        [(0.78, 0.04), (0.24, 0.04), (0.21, 0.43), (0.48, 0.39)]
        + arc_pts(0.50, 0.69, 0.31, 0.27, -95, 155, 22)
    ]
    g["6"] = [
        arc_pts(0.54, 0.27, 0.29, 0.23, -32, -180, 18)
        + [(0.18, 0.68)]
        + arc_pts(0.50, 0.69, 0.32, 0.27, 180, 540, 26)
    ]
    g["7"] = [[(0.18, 0.04), (0.82, 0.04), (0.38, 0.96)]]
    g["8"] = [
        arc_pts(0.50, 0.26, 0.28, 0.22, 0, 360, 24),
        arc_pts(0.50, 0.72, 0.32, 0.24, 0, 360, 24),
    ]
    g["9"] = [
        arc_pts(0.50, 0.31, 0.32, 0.27, 0, 360, 24),
        [(0.82, 0.31), (0.82, 0.72)] + arc_pts(0.48, 0.74, 0.31, 0.22, 0, 150, 18),
    ]
    g["%"] = [
        arc_pts(0.26, 0.22, 0.14, 0.14, 0, 360, 18),
        [(0.78, 0.06), (0.22, 0.94)],
        arc_pts(0.74, 0.78, 0.14, 0.14, 0, 360, 18),
    ]
    g["."] = [arc_pts(0.50, 0.89, 0.07, 0.07, 0, 360, 12)]
    g["-"] = [[(0.20, 0.52), (0.80, 0.52)]]

    # Uppercase letters for judgment / indicator words
    g["P"] = [
        [(0.18, 0.96), (0.18, 0.04), (0.56, 0.04)]
        + arc_pts(0.56, 0.28, 0.28, 0.24, -90, 90, 18)
        + [(0.18, 0.52)]
    ]
    g["E"] = [
        [(0.82, 0.04), (0.18, 0.04), (0.18, 0.96), (0.82, 0.96)],
        [(0.18, 0.49), (0.72, 0.49)],
    ]
    g["R"] = [
        [(0.18, 0.96), (0.18, 0.04), (0.56, 0.04)]
        + arc_pts(0.56, 0.27, 0.26, 0.23, -90, 90, 18)
        + [(0.18, 0.50)],
        [(0.52, 0.50), (0.84, 0.96)],
    ]
    g["F"] = [
        [(0.82, 0.04), (0.18, 0.04), (0.18, 0.96)],
        [(0.18, 0.49), (0.72, 0.49)],
    ]
    g["C"] = [
        arc_pts(0.56, 0.50, 0.36, 0.46, -42, -318, 28),
    ]
    g["T"] = [
        [(0.12, 0.04), (0.88, 0.04)],
        [(0.50, 0.04), (0.50, 0.96)],
    ]
    g["G"] = [
        arc_pts(0.54, 0.50, 0.36, 0.46, -38, -352, 28) + [(0.54, 0.54)],
    ]
    g["A"] = [
        [(0.14, 0.96), (0.50, 0.04), (0.86, 0.96)],
        [(0.27, 0.64), (0.73, 0.64)],
    ]
    g["O"] = [
        arc_pts(0.50, 0.50, 0.34, 0.46, 0, 360, 28),
    ]
    g["D"] = [
        [(0.18, 0.96), (0.18, 0.04), (0.50, 0.04)]
        + arc_pts(0.50, 0.50, 0.34, 0.46, -90, 90, 24)
        + [(0.18, 0.96)],
    ]
    g["M"] = [
        [(0.12, 0.96), (0.16, 0.04), (0.50, 0.64), (0.84, 0.04), (0.88, 0.96)],
    ]
    g["I"] = [
        [(0.30, 0.04), (0.70, 0.04)],
        [(0.50, 0.04), (0.50, 0.96)],
        [(0.30, 0.96), (0.70, 0.96)],
    ]
    g["S"] = [
        arc_pts(0.50, 0.27, 0.30, 0.23, -20, -255, 18)
        + arc_pts(0.50, 0.73, 0.32, 0.23, -105, 160, 18),
    ]
    g["L"] = [
        [(0.20, 0.04), (0.20, 0.96), (0.82, 0.96)],
    ]
    return g


GLYPHS = build_glyph_strokes()


def draw_glyph(
    draw: ImageDraw.ImageDraw,
    ch: str,
    x: float,
    y: float,
    w: float,
    h: float,
    stroke: float,
    color: int | RGBA,
) -> None:
    for path in GLYPHS[ch]:
        pts = [(x + px * w, y + py * h) for (px, py) in path]
        draw_round_stroke(draw, pts, stroke, color)


def draw_word_gradient(
    size: Tuple[int, int],
    word: str,
    top_col: RGBA,
    bot_col: RGBA,
    glow_rgb: RGB,
    glow_intensity: float,
    char_w: float,
    char_h: float,
    gap: float,
    stroke: float,
    pill_bg: RGBA | None = None,
    pill_border: RGBA | None = None,
) -> Image.Image:
    ss = 4
    w, h = size
    sw, sh = w * ss, h * ss
    img = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))

    if pill_bg is not None or pill_border is not None:
        bg_layer = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
        bd = ImageDraw.Draw(bg_layer)
        pad = 3 * ss
        r = (sh - 2 * pad) * 0.5
        if pill_bg is not None:
            bd.rounded_rectangle([pad, pad, sw - pad, sh - pad], radius=r, fill=pill_bg)
        if pill_border is not None:
            bd.rounded_rectangle(
                [pad, pad, sw - pad, sh - pad],
                radius=r,
                outline=pill_border,
                width=max(2, int(round(1.8 * ss))),
            )
        img = Image.alpha_composite(img, bg_layer)

    total_w = len(word) * char_w + max(0, len(word) - 1) * gap
    x0 = (w - total_w) * 0.5
    y0 = (h - char_h) * 0.5

    def paint_word(md: ImageDraw.ImageDraw, sw_val: float) -> None:
        for i, ch in enumerate(word):
            cx = (x0 + i * (char_w + gap)) * ss
            draw_glyph(md, ch, cx, y0 * ss, char_w * ss, char_h * ss, sw_val, 255)

    glow_layer = make_color_glow(
        (sw, sh),
        lambda md: paint_word(md, stroke * 1.45 * ss),
        rgb=glow_rgb,
        blur_radius=4.5 * ss,
        intensity=glow_intensity,
    )
    img = Image.alpha_composite(img, glow_layer)

    alpha_mask = Image.new("L", (sw, sh), 0)
    paint_word(ImageDraw.Draw(alpha_mask), stroke * ss)

    grad = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    px_y0 = int(y0 * ss)
    px_y1 = max(px_y0 + 1, int((y0 + char_h) * ss))
    gd_fill = ImageDraw.Draw(grad)
    for yy in range(sh):
        t = max(0.0, min(1.0, (yy - px_y0) / (px_y1 - px_y0)))
        c = lerp_rgba(top_col, bot_col, t)
        gd_fill.line([(0, yy), (sw, yy)], fill=c)
    grad.putalpha(alpha_mask)
    img = Image.alpha_composite(img, grad)

    return img.resize(size, Image.Resampling.LANCZOS)


# ---------------------------------------------------------------------------
# Individual skin sprite generators
# ---------------------------------------------------------------------------



def _load_inter_font(weight: str, px: int) -> ImageFont.FreeTypeFont:
    candidates = [
        f"/usr/share/fonts/opentype/inter/InterDisplay-{weight}.otf",
        f"/usr/share/fonts/opentype/inter/Inter-{weight}.otf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    for path in candidates:
        if Path(path).exists():
            return ImageFont.truetype(path, px)
    return ImageFont.load_default()  # type: ignore[return-value]


def render_clean_word(
    size: Tuple[int, int],
    text: str,
    color: RGBA,
    font_px: int,
    weight: str = "Medium",
    tracking: float = 0.08,
) -> Image.Image:
    w, h = size
    ss = 4
    sw, sh = w * ss, h * ss
    img = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    font = _load_inter_font(weight, int(round(font_px * ss)))
    track_px = font_px * tracking * ss

    advances = [d.textlength(ch, font=font) for ch in text]
    total_w = sum(advances) + track_px * max(0, len(text) - 1)
    bbox = d.textbbox((0, 0), text, font=font)
    text_h = bbox[3] - bbox[1]
    x = (sw - total_w) * 0.5
    y = (sh - text_h) * 0.5 - bbox[1]

    # Subtle dark backing for legibility without heavy outline or glow
    shadow_col = (12, 12, 14, int(round(color[3] * 0.35)))
    cx = x
    for ch, adv in zip(text, advances):
        d.text((cx, y + 1.5 * ss), ch, font=font, fill=shadow_col)
        d.text((cx, y), ch, font=font, fill=color)
        cx += adv + track_px

    return img.resize((w, h), Image.Resampling.LANCZOS)


def make_bar0() -> Image.Image:
    # Minimal dark lane border with crisp emerald edge (zero blur)
    w, h = 62, 1080
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for x in range(w):
        t = max(0.0, min(1.0, (x - 10) / (w - 14)))
        a = int(round(190 * (t ** 1.5)))
        d.line([(x, 0), (x, h - 1)], fill=(14, 14, 16, a))

    d.line([(53, 0), (53, h - 1)], fill=(255, 255, 255, 36), width=1)
    d.line([(57, 0), (57, h - 1)], fill=(16, 185, 129, 230), width=3)
    d.line([(60, 0), (60, h - 1)], fill=(236, 253, 245, 200), width=1)
    for y in range(45, h, 135):
        d.line([(46, y), (54, y)], fill=(255, 255, 255, 64), width=2)
    return img


def make_judge() -> Image.Image:
    # Sharp minimal judgment line (zero blur, zero gradient)
    w, h = 182, 46
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.line([(0, 20), (w - 1, 20)], fill=(16, 185, 129, 170), width=1)
    d.line([(0, 23), (w - 1, 23)], fill=(255, 255, 255, 250), width=3)
    d.line([(0, 26), (w - 1, 26)], fill=(16, 185, 129, 170), width=1)
    return img


def make_note0_tap() -> Image.Image:
    # 243x56, 3-slice stretch center [80..166] MUST be horizontally uniform
    # Flat clean emerald bar with crisp white outline (zero blur, zero gradient)
    w, h, ss = 243, 56, 4
    sw, sh = w * ss, h * ss
    img = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    d.rounded_rectangle(
        [10 * ss, 11 * ss, (w - 10) * ss, (h - 11) * ss],
        radius=17 * ss,
        fill=(255, 255, 255, 255),
    )
    d.rounded_rectangle(
        [13 * ss, 14 * ss, (w - 13) * ss, (h - 14) * ss],
        radius=14 * ss,
        fill=(16, 185, 129, 255),
    )
    d.rounded_rectangle(
        [36 * ss, 25 * ss, (w - 36) * ss, (h - 25) * ss],
        radius=3 * ss,
        fill=(255, 255, 255, 240),
    )
    for cx in (26, w - 26):
        d.ellipse(
            [(cx - 4) * ss, (28 - 4) * ss, (cx + 4) * ss, (28 + 4) * ss],
            fill=(255, 255, 255, 255),
        )
    return img.resize((w, h), Image.Resampling.LANCZOS)


def make_note1_wipe() -> Image.Image:
    # 46x46, 3-slice center [21..25] MUST be horizontally uniform
    # Fixed clear yellow wipe note (zero blur, zero gradient)
    w, h, ss = 46, 46, 4
    sw, sh = w * ss, h * ss
    img = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    d.rounded_rectangle(
        [3 * ss, 11 * ss, (w - 3) * ss, (h - 11) * ss],
        radius=11 * ss,
        fill=(255, 255, 255, 255),
    )
    d.rounded_rectangle(
        [5.5 * ss, 13.5 * ss, (w - 5.5) * ss, (h - 13.5) * ss],
        radius=8.5 * ss,
        fill=(250, 204, 21, 255),
    )
    d.rounded_rectangle(
        [12 * ss, 20.5 * ss, (w - 12) * ss, (h - 20.5) * ss],
        radius=2.5 * ss,
        fill=(254, 249, 195, 255),
    )
    draw_round_stroke(
        d,
        [(13.0 * ss, 18.0 * ss), (8.5 * ss, 23.0 * ss), (13.0 * ss, 28.0 * ss)],
        width=1.8 * ss,
        color=(255, 255, 255, 255),
    )
    draw_round_stroke(
        d,
        [(33.0 * ss, 18.0 * ss), (37.5 * ss, 23.0 * ss), (33.0 * ss, 28.0 * ss)],
        width=1.8 * ss,
        color=(255, 255, 255, 255),
    )
    return img.resize((w, h), Image.Resampling.LANCZOS)


def make_note3_slide_head() -> Image.Image:
    # 205x56, 3-slice center [89..128] MUST be horizontally uniform
    # Crisp flat white + emerald rim with ringed end caps (zero blur)
    w, h, ss = 205, 56, 4
    sw, sh = w * ss, h * ss
    img = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    d.rounded_rectangle(
        [10 * ss, 11 * ss, (w - 10) * ss, (h - 11) * ss],
        radius=17 * ss,
        fill=(16, 185, 129, 255),
    )
    d.rounded_rectangle(
        [13.5 * ss, 14.5 * ss, (w - 13.5) * ss, (h - 14.5) * ss],
        radius=13.5 * ss,
        fill=(255, 255, 255, 255),
    )
    d.rounded_rectangle(
        [44 * ss, 24 * ss, (w - 44) * ss, (h - 24) * ss],
        radius=4 * ss,
        fill=(5, 150, 105, 255),
    )
    for cx in (28, w - 28):
        d.ellipse(
            [(cx - 9) * ss, 19 * ss, (cx + 9) * ss, 37 * ss],
            fill=(255, 255, 255, 255),
            outline=(5, 150, 105, 255),
            width=int(round(3.2 * ss)),
        )
    return img.resize((w, h), Image.Resampling.LANCZOS)


def make_hp0() -> Image.Image:
    # 538x54 frame. hp1 sits at x=[51..520], y=[13..41].
    w, h, ss = 538, 54, 4
    sw, sh = w * ss, h * ss
    img = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle(
        [45 * ss, 7 * ss, 526 * ss, 47 * ss],
        radius=20 * ss,
        fill=(18, 18, 20, 210),
        outline=(244, 244, 245, 150),
        width=2 * ss,
    )
    d.ellipse(
        [14 * ss, 15 * ss, 38 * ss, 39 * ss],
        fill=(18, 18, 20, 215),
        outline=(52, 211, 153, 240),
        width=int(round(2.5 * ss)),
    )
    d.ellipse([21.5 * ss, 22.5 * ss, 30.5 * ss, 31.5 * ss], fill=(255, 255, 255, 255))
    return img.resize((w, h), Image.Resampling.LANCZOS)


def make_hp1() -> Image.Image:
    # Flat solid emerald HP bar (zero gradient)
    w, h, ss = 469, 28, 4
    sw, sh = w * ss, h * ss
    img = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle(
        [2 * ss, 2 * ss, (w - 2) * ss, (h - 2) * ss],
        radius=12 * ss,
        fill=(52, 211, 153, 255),
    )
    return img.resize((w, h), Image.Resampling.LANCZOS)


def make_pause() -> Image.Image:
    w, h, ss = 120, 100, 4
    sw, sh = w * ss, h * ss
    img = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle(
        [14 * ss, 12 * ss, 106 * ss, 88 * ss],
        radius=16 * ss,
        fill=(18, 18, 20, 190),
        outline=(244, 244, 245, 165),
        width=2 * ss,
    )
    d.rounded_rectangle([44 * ss, 31 * ss, 54 * ss, 69 * ss], radius=3 * ss, fill=(255, 255, 255, 250))
    d.rounded_rectangle([66 * ss, 31 * ss, 76 * ss, 69 * ss], radius=3 * ss, fill=(255, 255, 255, 250))
    return img.resize((w, h), Image.Resampling.LANCZOS)


def make_num(idx: int) -> Image.Image:
    chars = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "%", ".", "-"]
    return render_clean_word(
        (70, 79),
        chars[idx],
        color=(255, 255, 255, 245),
        font_px=54,
        weight="Medium",
        tracking=0.0,
    )


def make_combo(idx: int) -> Image.Image:
    return render_clean_word(
        (136, 159),
        str(idx),
        color=(255, 255, 255, 240),
        font_px=112,
        weight="SemiBold",
        tracking=0.0,
    )


def make_light_pulse(frame_idx: int) -> Image.Image:
    # light0..15 (400x400): pure 2D 1:1 Rizline-style crisp rings + clean dots (zero blur)
    w, h, ss = 400, 400, 3
    sw, sh = w * ss, h * ss
    cx, cy = sw * 0.5, sh * 0.5
    img = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    if frame_idx == 0:
        r0 = 24 * ss
        d.ellipse([cx - r0, cy - r0, cx + r0, cy + r0], outline=(255, 255, 255, 200), width=int(4 * ss))
        return img.resize((w, h), Image.Resampling.LANCZOS)

    t = (frame_idx - 1) / 14.0
    ease = 1.0 - (1.0 - t) ** 2.6
    ease_thin = 1.0 - (1.0 - t) ** 2.0
    alpha = max(0.0, (1.0 - t) ** 1.15)
    if alpha <= 0.01:
        return img.resize((w, h), Image.Resampling.LANCZOS)

    # 1) Primary crisp emerald ring
    r_main = lerp(34.0, 152.0, ease) * ss
    w_main = max(2, int(round(lerp(13.0, 2.8, ease) * ss)))
    a_main = int(round(230 * alpha))
    d.ellipse(
        [cx - r_main, cy - r_main, cx + r_main, cy + r_main],
        outline=(52, 211, 153, a_main),
        width=w_main,
    )

    # 2) Secondary ultra-thin crisp white ring
    r_thin = lerp(24.0, 178.0, ease_thin) * ss
    w_thin = max(1, int(round(lerp(2.8, 1.3, ease_thin) * ss)))
    a_thin = int(round(180 * alpha))
    d.ellipse(
        [cx - r_thin, cy - r_thin, cx + r_thin, cy + r_thin],
        outline=(255, 255, 255, a_thin),
        width=w_thin,
    )

    # 3) Clean geometric dots expanding in 2D space
    dot_specs = [
        (0.40, 1.02, 10.5, (52, 211, 153)),
        (1.62, 0.92, 7.5, (255, 255, 255)),
        (2.55, 1.10, 12.0, (16, 185, 129)),
        (3.85, 0.96, 8.0, (255, 255, 255)),
        (5.15, 1.06, 9.5, (52, 211, 153)),
    ]
    for ang, r_mult, r_dot0, rgb in dot_specs:
        dist = lerp(36.0, 168.0 * r_mult, ease) * ss
        r_dot = lerp(r_dot0, r_dot0 * 0.25, t) * ss
        if r_dot < 1.2:
            continue
        px = cx + dist * math.cos(ang)
        py = cy + dist * math.sin(ang)
        a_dot = int(round(220 * alpha))
        d.ellipse([px - r_dot, py - r_dot, px + r_dot, py + r_dot], fill=(rgb[0], rgb[1], rgb[2], a_dot))

    return img.resize((w, h), Image.Resampling.LANCZOS)


def make_light2_flare(frame_idx: int) -> Image.Image:
    # Unused 3D plane flare kept minimal transparent so hit FX stay pure 2D 1:1
    return Image.new("RGBA", (8, 8), (0, 0, 0, 0))


def make_app_icon_1024() -> Image.Image:
    w, h = 1024, 1024
    img = Image.new("RGBA", (w, h), (7, 11, 20, 255))

    bg_glow = make_color_glow(
        (w, h),
        lambda md: md.ellipse([180, 180, 844, 844], fill=255),
        rgb=(14, 48, 92),
        blur_radius=90.0,
        intensity=0.72,
    )
    img = Image.alpha_composite(img, bg_glow)
    d = ImageDraw.Draw(img)

    for x in (336, 512, 688):
        d.rectangle([x - 8, 160, x + 8, 864], fill=(92, 118, 152, 210))

    d.rounded_rectangle([160, 744, 864, 780], radius=10, fill=(118, 198, 255, 255))

    nodes = [(278, 224), (664, 434), (382, 608), (558, 796)]
    ribbon_glow = make_color_glow(
        (w, h),
        lambda md: draw_round_stroke(md, nodes, width=76, color=255),
        rgb=(34, 211, 238),
        blur_radius=22.0,
        intensity=0.58,
    )
    img = Image.alpha_composite(img, ribbon_glow)

    d = ImageDraw.Draw(img)
    draw_round_stroke(d, nodes, width=54, color=(68, 168, 255, 240))
    draw_round_stroke(d, nodes, width=22, color=(153, 246, 228, 190))

    r_outer = 54
    r_inner = 36
    for nx, ny in nodes:
        d.ellipse([nx - r_outer, ny - r_outer, nx + r_outer, ny + r_outer], fill=(224, 247, 255, 255))
        d.ellipse([nx - r_inner, ny - r_inner, nx + r_inner, ny + r_inner], fill=(242, 253, 255, 255))

    return img.convert("RGB")


# ---------------------------------------------------------------------------
# Synthesized 16-bit PCM WAV hitsounds
# ---------------------------------------------------------------------------


def write_wav_16(path: Path, left: List[float], right: List[float] | None, sample_rate: int = 44100) -> None:
    peak = max((abs(x) for x in left), default=1e-6)
    if right is not None:
        peak = max(peak, max((abs(x) for x in right), default=1e-6))
    target_peak = 10 ** (-1.5 / 20.0)
    gain = target_peak / max(peak, 1e-6)

    frames = bytearray()
    for i, lv in enumerate(left):
        s_l = max(-32767, min(32767, int(round(lv * gain * 32767.0))))
        if right is not None:
            s_r = max(-32767, min(32767, int(round(right[i] * gain * 32767.0))))
            frames.extend(struct.pack("<hh", s_l, s_r))
        else:
            frames.extend(struct.pack("<h", s_l))

    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2 if right is not None else 1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(bytes(frames))


def synth_hitsounds() -> Dict[str, Tuple[List[float], List[float] | None]]:
    sr = 44100

    # 1. click (mono, ~65ms)
    n_click = int(sr * 0.065)
    click_l: List[float] = []
    for i in range(n_click):
        t = i / sr
        env_hi = math.exp(-t / 0.0055)
        env_body = math.exp(-t / 0.015)
        fade = min(1.0, (n_click - i) / (sr * 0.008))
        attack = min(1.0, i / 12.0)
        freq = 2250.0 + 1800.0 * math.exp(-t / 0.003)
        sig = (
            0.65 * math.sin(2.0 * math.pi * freq * t) * env_hi
            + 0.35 * math.sin(2.0 * math.pi * 1120.0 * t) * env_body
            + 0.25 * math.sin(2.0 * math.pi * 4900.0 * t) * math.exp(-t / 0.0025)
        )
        click_l.append(sig * attack * fade)

    # 2. tick (stereo, ~75ms)
    n_tick = int(sr * 0.075)
    tick_l: List[float] = []
    tick_r: List[float] = []
    for i in range(n_tick):
        t = i / sr
        env1 = math.exp(-t / 0.008)
        env2 = math.exp(-t / 0.018)
        fade = min(1.0, (n_tick - i) / (sr * 0.008))
        attack = min(1.0, i / 10.0)
        base_l = (
            0.60 * math.sin(2.0 * math.pi * 1640.0 * t) * env1
            + 0.40 * math.sin(2.0 * math.pi * 2460.0 * t) * env2
            + 0.30 * math.sin(2.0 * math.pi * (820.0 + 900.0 * math.exp(-t / 0.002)) * t) * env1
        )
        base_r = (
            0.60 * math.sin(2.0 * math.pi * 1654.0 * t + 0.12) * env1
            + 0.40 * math.sin(2.0 * math.pi * 2445.0 * t + 0.08) * env2
            + 0.30 * math.sin(2.0 * math.pi * (825.0 + 900.0 * math.exp(-t / 0.002)) * t) * env1
        )
        tick_l.append(base_l * attack * fade)
        tick_r.append(base_r * attack * fade)

    # 3. wood (stereo, ~90ms)
    n_wood = int(sr * 0.090)
    wood_l: List[float] = []
    wood_r: List[float] = []
    for i in range(n_wood):
        t = i / sr
        env = math.exp(-t / 0.020)
        env_hi = math.exp(-t / 0.006)
        fade = min(1.0, (n_wood - i) / (sr * 0.010))
        attack = min(1.0, i / 16.0)
        s_l = (
            0.72 * math.sin(2.0 * math.pi * 790.0 * t) * env
            + 0.32 * math.sin(2.0 * math.pi * 1248.0 * t) * env
            + 0.25 * math.sin(2.0 * math.pi * 2680.0 * t) * env_hi
        )
        s_r = (
            0.72 * math.sin(2.0 * math.pi * 796.0 * t + 0.18) * env
            + 0.32 * math.sin(2.0 * math.pi * 1242.0 * t + 0.10) * env
            + 0.25 * math.sin(2.0 * math.pi * 2710.0 * t) * env_hi
        )
        wood_l.append(s_l * attack * fade)
        wood_r.append(s_r * attack * fade)

    # 4. soft (mono, ~105ms)
    n_soft = int(sr * 0.105)
    soft_l: List[float] = []
    for i in range(n_soft):
        t = i / sr
        env = math.exp(-t / 0.026)
        fade = min(1.0, (n_soft - i) / (sr * 0.012))
        attack = min(1.0, i / 22.0)
        phase = 2.0 * math.pi * (110.0 * t + 280.0 * 0.012 * (1.0 - math.exp(-t / 0.012)))
        sig = (
            0.82 * math.sin(phase) * env
            + 0.22 * math.sin(2.0 * math.pi * 920.0 * t) * math.exp(-t / 0.006)
        )
        soft_l.append(sig * attack * fade)

    return {
        "click": (click_l, None),
        "tick": (tick_l, tick_r),
        "wood": (wood_l, wood_r),
        "soft": (soft_l, None),
    }


# ---------------------------------------------------------------------------
# Sprite generation & atlas packing
# ---------------------------------------------------------------------------


def build_all_skins() -> Dict[str, Image.Image]:
    skins: Dict[str, Image.Image] = {}
    skins["bar0"] = make_bar0()
    skins["judge"] = make_judge()
    skins["note0"] = make_note0_tap()
    skins["note1"] = make_note1_wipe()
    skins["note3"] = make_note3_slide_head()
    skins["hp0"] = make_hp0()
    skins["hp1"] = make_hp1()
    skins["pause"] = make_pause()

    for i in range(13):
        skins[f"num{i}"] = make_num(i)
    for i in range(10):
        skins[f"combo{i}"] = make_combo(i)

    skins["score0"] = render_clean_word(
        (344, 110),
        "PERFECT",
        color=(255, 255, 255, 232),
        font_px=46,
        weight="Medium",
        tracking=0.14,
    )
    skins["score1"] = render_clean_word(
        (344, 110),
        "GREAT",
        color=(110, 231, 183, 228),
        font_px=46,
        weight="Medium",
        tracking=0.14,
    )
    skins["score2"] = render_clean_word(
        (344, 110),
        "GOOD",
        color=(212, 212, 216, 215),
        font_px=46,
        weight="Medium",
        tracking=0.14,
    )
    skins["score3"] = render_clean_word(
        (344, 110),
        "MISS",
        color=(253, 164, 175, 225),
        font_px=46,
        weight="Medium",
        tracking=0.14,
    )

    skins["fast"] = render_clean_word(
        (160, 44),
        "FAST",
        color=(147, 197, 253, 220),
        font_px=24,
        weight="SemiBold",
        tracking=0.16,
    )
    skins["late"] = render_clean_word(
        (160, 44),
        "LATE",
        color=(252, 165, 165, 220),
        font_px=24,
        weight="SemiBold",
        tracking=0.16,
    )

    for i in range(16):
        skins[f"light{i}"] = make_light_pulse(i)
    for i in range(13):
        skins[f"light2_{i}"] = make_light2_flare(i)

    return skins


def pack_atlas(skins: Dict[str, Image.Image], max_width: int = 2048, pad: int = 2) -> Tuple[Image.Image, dict]:
    items = sorted(skins.items(), key=lambda kv: (-kv[1].height, -kv[1].width, kv[0]))
    x = pad
    y = pad
    shelf_h = 0
    used_w = 0
    placements: Dict[str, Tuple[int, int, int, int]] = {}

    for name, im in items:
        iw, ih = im.size
        if x + iw + pad > max_width:
            x = pad
            y += shelf_h + pad
            shelf_h = 0
        placements[name] = (x, y, iw, ih)
        x += iw + pad
        used_w = max(used_w, x)
        shelf_h = max(shelf_h, ih)

    atlas_w = used_w
    atlas_h = y + shelf_h + pad
    atlas = Image.new("RGBA", (atlas_w, atlas_h), (0, 0, 0, 0))
    for name, (px, py, _, _) in placements.items():
        atlas.paste(skins[name], (px, py))

    frames = {k: [v[0], v[1], v[2], v[3]] for k, v in sorted(placements.items())}
    meta = {"width": atlas_w, "height": atlas_h, "frames": frames}
    return atlas, meta


def main() -> None:
    repo_root = Path(__file__).resolve().parent.parent
    skins = build_all_skins()
    with_sounds = '--with-sounds' in sys.argv[1:]
    sounds = synth_hitsounds() if with_sounds else {}

    ios_skins_dir = repo_root / "Resources" / "Skins"
    ios_sounds_dir = repo_root / "Resources" / "Sounds"
    if (repo_root / "project.yml").exists():
        ios_skins_dir.mkdir(parents=True, exist_ok=True)
        for old in ios_skins_dir.glob("*.png"):
            old.unlink()
        for name, im in skins.items():
            im.save(ios_skins_dir / f"{name}.png", format="PNG", optimize=True)

        ios_sounds_dir.mkdir(parents=True, exist_ok=True)
        for old in ios_sounds_dir.glob("*.wav"):
            old.unlink()
        for s_name, (l_ch, r_ch) in sounds.items():
            write_wav_16(ios_sounds_dir / f"{s_name}.wav", l_ch, r_ch)

        icon = make_app_icon_1024()
        icon.save(repo_root / "AppIcon-1024.png", format="PNG", optimize=True)
        print(f"[iOS] Generated {len(skins)} skins, {len(sounds)} sounds, and AppIcon-1024.png in {repo_root}")

    web_atlas_path = repo_root / "public" / "skins" / "slide-skin.webp"
    web_meta_path = repo_root / "src" / "testplay" / "skinAtlas.json"
    web_sounds_dir = repo_root / "src" / "audio" / "sounds"
    if (repo_root / "package.json").exists():
        web_atlas_path.parent.mkdir(parents=True, exist_ok=True)
        atlas_img, atlas_meta = pack_atlas(skins)
        atlas_img.save(web_atlas_path, format="WEBP", lossless=True, method=6)
        web_meta_path.write_text(json.dumps(atlas_meta, separators=(",", ":")), encoding="utf-8")

        if with_sounds:
            web_sounds_dir.mkdir(parents=True, exist_ok=True)
            for old in web_sounds_dir.glob("*.wav"):
                old.unlink()
            for s_name, (l_ch, r_ch) in sounds.items():
                write_wav_16(web_sounds_dir / f"{s_name}.wav", l_ch, r_ch)
        print(
            f"[Web] Generated {len(skins)}-sprite atlas ({atlas_img.size[0]}x{atlas_img.size[1]}) "
            f"and {len(sounds)} sounds in {repo_root}"
        )


if __name__ == "__main__":
    main()
