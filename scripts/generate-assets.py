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
import struct
import wave
from pathlib import Path
from typing import Callable, Dict, List, Sequence, Tuple

from PIL import Image, ImageDraw, ImageFilter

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


def make_bar0() -> Image.Image:
    w, h = 62, 1080
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for x in range(w):
        t = max(0.0, min(1.0, (x - 8) / (w - 12)))
        a = int(round(220 * (t ** 1.4)))
        d.line([(x, 0), (x, h - 1)], fill=(10, 17, 30, a))

    glow = make_color_glow(
        (w, h),
        lambda md: md.line([(57, 0), (57, h - 1)], fill=255, width=4),
        rgb=(34, 211, 238),
        blur_radius=4.0,
        intensity=0.82,
    )
    img = Image.alpha_composite(img, glow)

    d = ImageDraw.Draw(img)
    d.line([(50, 0), (50, h - 1)], fill=(45, 212, 191, 95), width=2)
    d.line([(58, 0), (58, h - 1)], fill=(165, 243, 252, 245), width=3)
    for y in range(45, h, 135):
        d.line([(44, y), (56, y)], fill=(103, 232, 249, 135), width=2)
    return img


def make_judge() -> Image.Image:
    w, h = 182, 46
    img = make_color_glow(
        (w, h),
        lambda md: md.line([(0, 23), (w - 1, 23)], fill=255, width=9),
        rgb=(34, 211, 238),
        blur_radius=5.5,
        intensity=0.88,
    )
    d = ImageDraw.Draw(img)
    d.line([(0, 23), (w - 1, 23)], fill=(103, 232, 249, 235), width=5)
    d.line([(0, 23), (w - 1, 23)], fill=(240, 253, 255, 255), width=2)
    return img


def make_note0_tap() -> Image.Image:
    # 243x56, 3-slice stretch center [80..166] MUST be horizontally uniform
    w, h, ss = 243, 56, 4
    sw, sh = w * ss, h * ss
    img = make_color_glow(
        (sw, sh),
        lambda md: md.rounded_rectangle(
            [10 * ss, 9 * ss, (w - 10) * ss, (h - 9) * ss],
            radius=19 * ss,
            fill=255,
        ),
        rgb=(56, 189, 248),
        blur_radius=4.5 * ss,
        intensity=0.52,
    )

    body = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    bd = ImageDraw.Draw(body)
    bd.rounded_rectangle(
        [10 * ss, 8 * ss, (w - 10) * ss, (h - 8) * ss],
        radius=20 * ss,
        fill=(125, 211, 252, 255),
    )
    bd.rounded_rectangle(
        [14 * ss, 12 * ss, (w - 14) * ss, (h - 12) * ss],
        radius=16 * ss,
        fill=(2, 132, 199, 255),
    )
    bd.rounded_rectangle(
        [30 * ss, 20 * ss, (w - 30) * ss, (h - 20) * ss],
        radius=8 * ss,
        fill=(224, 242, 254, 255),
    )
    bd.rounded_rectangle(
        [40 * ss, 24 * ss, (w - 40) * ss, (h - 24) * ss],
        radius=4 * ss,
        fill=(255, 255, 255, 255),
    )
    draw_round_stroke(
        bd,
        arc_pts(34 * ss, 28 * ss, 11 * ss, 11 * ss, 115, 245, 16),
        width=2.6 * ss,
        color=(224, 242, 254, 235),
    )
    draw_round_stroke(
        bd,
        arc_pts((w - 34) * ss, 28 * ss, 11 * ss, 11 * ss, -65, 65, 16),
        width=2.6 * ss,
        color=(224, 242, 254, 235),
    )

    img = Image.alpha_composite(img, body)
    return img.resize((w, h), Image.Resampling.LANCZOS)


def make_note1_wipe() -> Image.Image:
    # 46x46, 3-slice center [21..25] MUST be horizontally uniform
    w, h, ss = 46, 46, 4
    sw, sh = w * ss, h * ss
    img = make_color_glow(
        (sw, sh),
        lambda md: md.rounded_rectangle(
            [4 * ss, 11 * ss, (w - 4) * ss, (h - 11) * ss],
            radius=10 * ss,
            fill=255,
        ),
        rgb=(250, 204, 21),
        blur_radius=3.5 * ss,
        intensity=0.55,
    )

    body = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    bd = ImageDraw.Draw(body)
    bd.rounded_rectangle(
        [4 * ss, 11 * ss, (w - 4) * ss, (h - 11) * ss],
        radius=10 * ss,
        fill=(254, 240, 138, 255),
    )
    bd.rounded_rectangle(
        [7 * ss, 14 * ss, (w - 7) * ss, (h - 14) * ss],
        radius=7 * ss,
        fill=(202, 138, 4, 255),
    )
    bd.rounded_rectangle(
        [10 * ss, 19 * ss, (w - 10) * ss, (h - 19) * ss],
        radius=3.5 * ss,
        fill=(254, 249, 195, 255),
    )
    draw_round_stroke(
        bd,
        [(13.5 * ss, 17.5 * ss), (8.5 * ss, 23 * ss), (13.5 * ss, 28.5 * ss)],
        width=1.8 * ss,
        color=(255, 255, 255, 250),
    )
    draw_round_stroke(
        bd,
        [(32.5 * ss, 17.5 * ss), (37.5 * ss, 23 * ss), (32.5 * ss, 28.5 * ss)],
        width=1.8 * ss,
        color=(255, 255, 255, 250),
    )
    img = Image.alpha_composite(img, body)
    return img.resize((w, h), Image.Resampling.LANCZOS)


def make_note3_slide_head() -> Image.Image:
    # 205x56, 3-slice center [89..128] MUST be horizontally uniform
    w, h, ss = 205, 56, 4
    sw, sh = w * ss, h * ss
    img = make_color_glow(
        (sw, sh),
        lambda md: md.rounded_rectangle(
            [10 * ss, 9 * ss, (w - 10) * ss, (h - 9) * ss],
            radius=19 * ss,
            fill=255,
        ),
        rgb=(45, 212, 191),
        blur_radius=4.5 * ss,
        intensity=0.55,
    )

    body = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    bd = ImageDraw.Draw(body)
    bd.rounded_rectangle(
        [10 * ss, 8 * ss, (w - 10) * ss, (h - 8) * ss],
        radius=20 * ss,
        fill=(153, 246, 228, 255),
    )
    bd.rounded_rectangle(
        [14 * ss, 12 * ss, (w - 14) * ss, (h - 12) * ss],
        radius=16 * ss,
        fill=(15, 118, 110, 255),
    )
    bd.rounded_rectangle(
        [34 * ss, 21 * ss, (w - 34) * ss, (h - 21) * ss],
        radius=7 * ss,
        fill=(204, 251, 241, 255),
    )
    for cx in (32, w - 32):
        bd.ellipse(
            [(cx - 9) * ss, 19 * ss, (cx + 9) * ss, 37 * ss],
            fill=(240, 253, 250, 255),
            outline=(45, 212, 191, 255),
            width=3 * ss,
        )
    img = Image.alpha_composite(img, body)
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
        fill=(10, 16, 28, 215),
        outline=(226, 232, 240, 155),
        width=2 * ss,
    )
    for i in range(1, 10):
        tx = int(round((51 + i * (469 / 10.0)) * ss))
        d.line([(tx, 11 * ss), (tx, 43 * ss)], fill=(255, 255, 255, 42), width=ss)
    d.ellipse(
        [14 * ss, 15 * ss, 38 * ss, 39 * ss],
        fill=(15, 23, 42, 220),
        outline=(45, 212, 191, 235),
        width=2 * ss,
    )
    d.ellipse([21 * ss, 22 * ss, 31 * ss, 32 * ss], fill=(103, 232, 249, 255))
    return img.resize((w, h), Image.Resampling.LANCZOS)


def make_hp1() -> Image.Image:
    w, h, ss = 469, 28, 4
    sw, sh = w * ss, h * ss
    grad = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grad)
    c_left: RGBA = (56, 189, 248, 255)
    c_mid: RGBA = (45, 212, 191, 255)
    c_right: RGBA = (167, 243, 208, 255)
    for x in range(sw):
        t = x / max(1, sw - 1)
        col = lerp_rgba(c_left, c_mid, t * 2.0) if t < 0.5 else lerp_rgba(c_mid, c_right, (t - 0.5) * 2.0)
        gd.line([(x, 0), (x, sh - 1)], fill=col)
    gd.rectangle([0, 2 * ss, sw, 9 * ss], fill=(255, 255, 255, 72))

    mask = Image.new("L", (sw, sh), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle([2 * ss, 2 * ss, (w - 2) * ss, (h - 2) * ss], radius=12 * ss, fill=255)
    grad.putalpha(mask)
    return grad.resize((w, h), Image.Resampling.LANCZOS)


def make_pause() -> Image.Image:
    w, h, ss = 120, 100, 4
    sw, sh = w * ss, h * ss
    img = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle(
        [14 * ss, 12 * ss, 106 * ss, 88 * ss],
        radius=20 * ss,
        fill=(13, 18, 28, 190),
        outline=(255, 255, 255, 175),
        width=2 * ss,
    )
    d.rounded_rectangle([44 * ss, 31 * ss, 54 * ss, 69 * ss], radius=4 * ss, fill=(248, 250, 252, 250))
    d.rounded_rectangle([66 * ss, 31 * ss, 76 * ss, 69 * ss], radius=4 * ss, fill=(248, 250, 252, 250))
    return img.resize((w, h), Image.Resampling.LANCZOS)


def make_num(idx: int) -> Image.Image:
    chars = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "%", ".", "-"]
    ch = chars[idx]
    w, h, ss = 70, 79, 4
    sw, sh = w * ss, h * ss
    img = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    gw = 46 * ss
    gh = 58 * ss
    gx = (sw - gw) * 0.5
    gy = (sh - gh) * 0.5
    draw_glyph(d, ch, gx, gy, gw, gh, stroke=8.2 * ss, color=(255, 255, 255, 255))
    return img.resize((w, h), Image.Resampling.LANCZOS)


def make_combo(idx: int) -> Image.Image:
    ch = str(idx)
    w, h, ss = 136, 159, 4
    sw, sh = w * ss, h * ss

    gw = 90 * ss
    gh = 118 * ss
    gx = (sw - gw) * 0.5
    gy = (sh - gh) * 0.5

    img = make_color_glow(
        (sw, sh),
        lambda md: draw_glyph(md, ch, gx, gy, gw, gh, stroke=22 * ss, color=255),
        rgb=(56, 189, 248),
        blur_radius=5.5 * ss,
        intensity=0.52,
    )

    fg = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    draw_glyph(ImageDraw.Draw(fg), ch, gx, gy, gw, gh, stroke=16.5 * ss, color=(255, 255, 255, 255))
    img = Image.alpha_composite(img, fg)
    return img.resize((w, h), Image.Resampling.LANCZOS)


def make_light_pulse(frame_idx: int) -> Image.Image:
    # light0..15 (400x400): pure colorized circular + 8-ray pulse ring (Screen blend ready)
    w, h = 400, 400
    cx, cy = w * 0.5, h * 0.5

    if frame_idx == 0:
        return make_color_glow(
            (w, h),
            lambda md: md.ellipse([cx - 22, cy - 22, cx + 22, cy + 22], fill=255),
            rgb=(165, 243, 252),
            blur_radius=6.0,
            intensity=0.55,
        )

    t = (frame_idx - 1) / 14.0
    ease = 1.0 - (1.0 - t) ** 2.2
    alpha_env = math.sin(min(1.0, t * 1.15) * math.pi) ** 0.75 * (1.0 - 0.35 * t)
    r_main = lerp(36.0, 166.0, ease)
    r_inner = lerp(20.0, 132.0, ease)
    ring_w = max(3, int(round(lerp(18.0, 5.0, ease))))

    img = make_color_glow(
        (w, h),
        lambda md: md.ellipse(
            [cx - r_main, cy - r_main, cx + r_main, cy + r_main],
            outline=255,
            width=ring_w,
        ),
        rgb=(56, 189, 248),
        blur_radius=3.5,
        intensity=0.92 * alpha_env,
    )

    inner = make_color_glow(
        (w, h),
        lambda md: md.ellipse(
            [cx - r_inner, cy - r_inner, cx + r_inner, cy + r_inner],
            outline=255,
            width=max(2, int(round(ring_w * 0.55))),
        ),
        rgb=(167, 243, 208),
        blur_radius=2.5,
        intensity=0.82 * alpha_env,
    )
    img = Image.alpha_composite(img, inner)

    def draw_rays(md: ImageDraw.ImageDraw) -> None:
        ray_r0 = max(12.0, r_inner * 0.72)
        ray_r1 = min(184.0, r_main + 20.0)
        for k in range(8):
            ang = k * (math.pi / 4.0) + t * 0.25
            p0 = (cx + ray_r0 * math.cos(ang), cy + ray_r0 * math.sin(ang))
            p1 = (cx + ray_r1 * math.cos(ang), cy + ray_r1 * math.sin(ang))
            md.line([p0, p1], fill=255, width=3)

    rays = make_color_glow(
        (w, h),
        draw_rays,
        rgb=(224, 242, 254),
        blur_radius=2.0,
        intensity=0.85 * alpha_env,
    )
    img = Image.alpha_composite(img, rays)

    if t < 0.6:
        core_r = lerp(52.0, 18.0, t / 0.6)
        core = make_color_glow(
            (w, h),
            lambda md: md.ellipse([cx - core_r, cy - core_r, cx + core_r, cy + core_r], fill=255),
            rgb=(207, 250, 254),
            blur_radius=6.0,
            intensity=0.78 * (1.0 - t / 0.6),
        )
        img = Image.alpha_composite(img, core)

    return img


def make_light2_flare(frame_idx: int) -> Image.Image:
    # light2_0..12 (300x300): pure colorized horizontal laser flare + streaks
    w, h = 300, 300
    cx, cy = w * 0.5, h * 0.5
    t = frame_idx / 12.0
    env = math.sin(max(0.02, 1.0 - t * 0.92) * math.pi * 0.5)

    half_len = lerp(70.0, 134.0, 1.0 - (1.0 - t) ** 2)
    beam_h = lerp(16.0, 4.0, t)
    col_w = lerp(34.0, 14.0, t)
    col_h = lerp(42.0, 122.0, t)

    img = make_color_glow(
        (w, h),
        lambda md: md.ellipse([cx - col_w, cy - col_h, cx + col_w, cy + col_h * 0.45], fill=255),
        rgb=(45, 212, 191),
        blur_radius=7.0,
        intensity=0.55 * env,
    )

    beam = make_color_glow(
        (w, h),
        lambda md: md.ellipse([cx - half_len, cy - beam_h, cx + half_len, cy + beam_h], fill=255),
        rgb=(103, 232, 249),
        blur_radius=4.0,
        intensity=0.90 * env,
    )
    img = Image.alpha_composite(img, beam)

    core = make_color_glow(
        (w, h),
        lambda md: md.ellipse(
            [cx - half_len * 0.65, cy - beam_h * 0.45, cx + half_len * 0.65, cy + beam_h * 0.45],
            fill=255,
        ),
        rgb=(240, 253, 255),
        blur_radius=2.0,
        intensity=0.98 * env,
    )
    img = Image.alpha_composite(img, core)

    def draw_streaks(md: ImageDraw.ImageDraw) -> None:
        for k in (-3, -2, -1, 1, 2, 3):
            px = cx + k * lerp(14.0, 28.0, t)
            py = cy - lerp(12.0, 95.0, t) - abs(k) * 8.0
            if 20 < px < w - 20 and 20 < py < h - 20:
                md.ellipse([px - 4, py - 10, px + 4, py + 10], fill=255)

    streaks = make_color_glow(
        (w, h),
        draw_streaks,
        rgb=(186, 230, 253),
        blur_radius=2.5,
        intensity=0.72 * env,
    )
    return Image.alpha_composite(img, streaks)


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

    skins["score0"] = draw_word_gradient(
        (344, 110),
        "PERFECT",
        top_col=(186, 230, 253, 255),
        bot_col=(254, 240, 138, 255),
        glow_rgb=(56, 189, 248),
        glow_intensity=0.72,
        char_w=34,
        char_h=56,
        gap=9,
        stroke=7.5,
    )
    skins["score1"] = draw_word_gradient(
        (344, 110),
        "GREAT",
        top_col=(167, 243, 208, 255),
        bot_col=(45, 212, 191, 255),
        glow_rgb=(16, 185, 129),
        glow_intensity=0.70,
        char_w=42,
        char_h=56,
        gap=12,
        stroke=8.0,
    )
    skins["score2"] = draw_word_gradient(
        (344, 110),
        "GOOD",
        top_col=(254, 240, 138, 255),
        bot_col=(245, 158, 11, 255),
        glow_rgb=(245, 158, 11),
        glow_intensity=0.68,
        char_w=46,
        char_h=56,
        gap=14,
        stroke=8.0,
    )
    skins["score3"] = draw_word_gradient(
        (344, 110),
        "MISS",
        top_col=(226, 232, 240, 235),
        bot_col=(244, 114, 182, 235),
        glow_rgb=(148, 163, 184),
        glow_intensity=0.52,
        char_w=44,
        char_h=54,
        gap=13,
        stroke=7.5,
    )

    skins["fast"] = draw_word_gradient(
        (160, 44),
        "FAST",
        top_col=(224, 242, 254, 255),
        bot_col=(56, 189, 248, 255),
        glow_rgb=(56, 189, 248),
        glow_intensity=0.55,
        char_w=20,
        char_h=22,
        gap=7,
        stroke=3.6,
        pill_bg=(10, 22, 40, 210),
        pill_border=(56, 189, 248, 225),
    )
    skins["late"] = draw_word_gradient(
        (160, 44),
        "LATE",
        top_col=(255, 237, 213, 255),
        bot_col=(251, 146, 60, 255),
        glow_rgb=(251, 146, 60),
        glow_intensity=0.55,
        char_w=20,
        char_h=22,
        gap=7,
        stroke=3.6,
        pill_bg=(36, 16, 10, 210),
        pill_border=(251, 146, 60, 225),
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
    sounds = synth_hitsounds()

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
