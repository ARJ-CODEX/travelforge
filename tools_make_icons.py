#!/usr/bin/env python3
"""Generate TravelForge icons by A.R.J.

Clean flat 2D fusion: a strapped suitcase whose front clasp is a compass
dial, with a dotted route looping around the case from a start dot to a
destination location pin. FORGE glossy black, shiny gold, and vivid glossy
red only; no white or off-white anywhere. The standard icon is transparent
outside the black brand frame (black only inside it); the maskable and Apple
variants are full-bleed black with the artwork scaled into the central
maskable safe zone so launcher masks never crop it. Mirrors icon.svg.
"""
import math
import os

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.abspath(__file__))
BLACK = (11, 11, 15, 255)        # #0b0b0f glossy black
PANEL = (28, 28, 38, 255)        # #1c1c26 suitcase body
SHEEN = (41, 41, 54, 255)        # #292936 glossy sheen
GOLD = (212, 175, 55, 255)       # #d4af37 shiny gold
GOLD_LIGHT = (240, 201, 79, 255)  # #f0c94f
GOLD_DARK = (154, 123, 30, 255)  # #9a7b1e
RED = (217, 4, 41, 255)          # #d90429 vivid glossy red
RED_LIGHT = (232, 38, 63, 255)   # #e8263f
SHEET = (20, 20, 28, 255)        # framing-proof background
S = 4  # supersampling


def draw_artwork(size, maskable=False):
    """Draw at size*S then downscale. Coordinates are in a 512 design space."""
    # Extra supersampling at favicon sizes keeps rounded-rect geometry valid.
    ss = max(S, 512 // size)
    img = Image.new("RGBA", (size * ss, size * ss), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    k = size * ss / 512.0
    # Maskable: full-bleed black, artwork scaled into the central safe zone.
    # 0.85 keeps the farthest artwork (pin corner) inside the safe-zone
    # circle (radius 40% of width) while staying bold at small sizes.
    scale = 0.85 if maskable else 1.0
    off = 256 * (1 - scale)

    def X(v):
        return (off + v * scale) * k

    def W(v):
        return max(1, int(round(v * scale * k)))

    def box(x1, y1, x2, y2):
        return [X(x1), X(y1), X(x2), X(y2)]

    def circle(cx, cy, r, **kw):
        d.ellipse(box(cx - r, cy - r, cx + r, cy + r), **kw)

    def rrect(x1, y1, x2, y2, radius, **kw):
        b = box(x1, y1, x2, y2)
        radius = min(radius * scale * k, (b[2] - b[0]) / 2, (b[3] - b[1]) / 2)
        d.rounded_rectangle(b, radius=max(0, radius), **kw)

    def poly(points, **kw):
        d.polygon([(X(x), X(y)) for x, y in points], **kw)

    def line(points, fill, width):
        pts = [(X(x), X(y)) for x, y in points]
        d.line(pts, fill=fill, width=W(width), joint="curve")
        r = W(width) / 2
        for x, y in (pts[0], pts[-1]):  # round caps
            d.ellipse([x - r, y - r, x + r, y + r], fill=fill)

    # Brand frame: transparent outside, glossy black inside.
    if maskable:
        d.rectangle([0, 0, size * ss, size * ss], fill=BLACK)
    else:
        rrect(28, 28, 484, 484, 104, fill=BLACK, outline=GOLD, width=W(10))

    # Dotted route looping around the suitcase to the destination pin:
    # sample the three cubic segments and drop a dot every ~28 units.
    segments = [
        ((104, 348), (104, 424), (176, 442), (256, 442)),
        ((256, 442), (350, 442), (408, 424), (408, 348)),
        ((408, 348), (408, 282), (402, 238), (394, 202)),
    ]
    travelled = 0.0
    next_dot = 30.0
    prev = None
    for p0, p1, p2, p3 in segments:
        for i in range(201):
            t = i / 200.0
            x = ((1 - t) ** 3 * p0[0] + 3 * (1 - t) ** 2 * t * p1[0]
                 + 3 * (1 - t) * t ** 2 * p2[0] + t ** 3 * p3[0])
            y = ((1 - t) ** 3 * p0[1] + 3 * (1 - t) ** 2 * t * p1[1]
                 + 3 * (1 - t) * t ** 2 * p2[1] + t ** 3 * p3[1])
            if prev is not None:
                travelled += math.hypot(x - prev[0], y - prev[1])
            if travelled >= next_dot:
                circle(x, y, 7, fill=GOLD)
                next_dot += 28.0
            prev = (x, y)
    # Route start dot.
    circle(104, 348, 16, fill=RED, outline=GOLD, width=W(7))

    # Suitcase handle and wheels (body drawn over their inner halves).
    rrect(196, 116, 300, 188, 24, outline=GOLD, width=W(16))
    line([(220, 116), (276, 116)], GOLD_LIGHT, 5)
    circle(176, 404, 14, fill=RED, outline=GOLD, width=W(6))
    circle(320, 404, 14, fill=RED, outline=GOLD, width=W(6))

    # Suitcase body; sheen, straps, and seam clipped to the case silhouette.
    rrect(128, 182, 368, 396, 40, fill=PANEL)
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    ld.polygon([(X(x), X(y)) for x, y in
                [(146, 182), (252, 182), (188, 396), (128, 396), (128, 230)]], fill=SHEEN)
    for x1, x2 in [(166, 194), (302, 330)]:
        ld.rectangle(box(x1, 182, x2, 396), fill=RED)
    for x1, x2 in [(176, 183), (312, 319)]:
        ld.rectangle(box(x1, 182, x2, 396), fill=RED_LIGHT)
    ld.rectangle(box(128, 220, 368, 226), fill=GOLD_DARK)
    clip = Image.new("L", img.size, 0)
    ImageDraw.Draw(clip).rounded_rectangle(
        box(128, 182, 368, 396), radius=40 * scale * k, fill=255)
    img.paste(layer, (0, 0), Image.composite(
        layer.split()[3], Image.new("L", img.size, 0), clip))
    d = ImageDraw.Draw(img)
    rrect(128, 182, 368, 396, 40, outline=GOLD, width=W(13))

    # Handle mounts and strap latches.
    rrect(202, 166, 226, 196, 8, fill=GOLD)
    rrect(270, 166, 294, 196, 8, fill=GOLD)
    rrect(158, 196, 202, 226, 9, fill=GOLD)
    rrect(294, 196, 338, 226, 9, fill=GOLD)
    rrect(172, 206, 188, 216, 5, fill=BLACK)
    rrect(308, 206, 324, 216, 5, fill=BLACK)

    # Compass dial as the suitcase front clasp; needle points to the pin.
    circle(248, 292, 80, fill=BLACK, outline=GOLD, width=W(13))
    circle(248, 292, 63, outline=GOLD_DARK, width=W(4))
    for x1, y1, x2, y2 in [(248, 226, 248, 242), (248, 342, 248, 358),
                           (182, 292, 198, 292), (298, 292, 314, 292)]:
        line([(x1, y1), (x2, y2)], GOLD, 9)
    poly([(248, 216), (259, 240), (237, 240)], fill=RED)       # north marker
    poly([(300, 240), (259, 303), (237, 281)], fill=RED)       # needle to pin
    poly([(196, 344), (237, 281), (259, 303)], fill=GOLD)      # needle tail
    circle(248, 292, 17, fill=GOLD, outline=BLACK, width=W(7))
    circle(248, 292, 6, fill=RED)

    # Destination location pin at the end of the route: sampled head arc
    # plus two curves meeting at the tip.
    cx, cy, r = 394, 136, 34
    pts = []
    for deg in range(140, 401, 4):
        a = math.radians(deg)
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    for i in range(1, 21):  # right tangent -> tip (quadratic)
        t = i / 20.0
        x = (1 - t) ** 2 * pts[-1][0] + 2 * (1 - t) * t * 412 + t ** 2 * 394
        y = (1 - t) ** 2 * pts[-1][1] + 2 * (1 - t) * t * 182 + t ** 2 * 204
        pts.append((x, y))
    for i in range(1, 21):  # tip -> left tangent (quadratic)
        t = i / 20.0
        x = (1 - t) ** 2 * 394 + 2 * (1 - t) * t * 376 + t ** 2 * pts[0][0]
        y = (1 - t) ** 2 * 204 + 2 * (1 - t) * t * 182 + t ** 2 * pts[0][1]
        pts.append((x, y))
    poly(pts, fill=RED)
    line(pts + [pts[0]], GOLD, 8)
    # Glossy highlight arc and pin centre.
    hl = [(cx + 26 * math.cos(math.radians(a)), cy + 26 * math.sin(math.radians(a)))
          for a in range(205, 256, 5)]
    line(hl, RED_LIGHT, 7)
    circle(cx, cy, 14, fill=BLACK, outline=GOLD_LIGHT, width=W(6))

    return clean_resize(img, (size, size))


def clean_resize(img, size):
    """Resize RGBA premultiplied so Lanczos ringing cannot invent white
    fringe pixels at the transparent frame edge; clear RGB where alpha is 0
    and map any residual near-white ringing back to the gold frame colour."""
    r, g, b, a = img.split()
    premult = Image.merge("RGBA", [
        Image.composite(c, Image.new("L", img.size, 0), a) for c in (r, g, b)
    ] + [a])
    small = premult.resize(size, Image.LANCZOS)
    px = small.load()
    for y in range(small.height):
        for x in range(small.width):
            pr, pg, pb, pa = px[x, y]
            if pa <= 2:
                px[x, y] = (0, 0, 0, 0)
                continue
            rgb = tuple(min(255, round(c * 255 / pa)) for c in (pr, pg, pb))
            if all(c > 240 for c in rgb):
                rgb = GOLD[:3]
            px[x, y] = rgb + (pa,)
    return small


def check_pixels(name, img, transparent_corners):
    """Fail loudly on white/off-white pixels or wrong corner transparency."""
    white = sum(1 for r, g, b, a in img.getdata()
                if r > 240 and g > 240 and b > 240)
    assert white == 0, f"{name}: {white} white/off-white pixels"
    corners = [img.getpixel(p)[3] for p in
               [(0, 0), (img.width - 1, 0), (0, img.height - 1),
                (img.width - 1, img.height - 1)]]
    if transparent_corners:
        assert all(a == 0 for a in corners), f"{name}: corners not transparent {corners}"
    else:
        assert all(a == 255 for a in corners), f"{name}: corners not opaque {corners}"
    print(f"{name}: {img.width}x{img.height}, zero white pixels, "
          f"corners {'transparent' if transparent_corners else 'opaque black'}")


def framing_proof(maskable, standard):
    """Circle / squircle / rounded-square masks plus small sizes, labelled."""
    sheet = Image.new("RGBA", (940, 540), SHEET)
    d = ImageDraw.Draw(sheet)
    try:
        title = ImageFont.truetype(
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 27)
        label = ImageFont.truetype(
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 17)
        small = ImageFont.truetype(
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 15)
    except OSError:
        title = label = small = ImageFont.load_default()
    d.text((32, 16), "TravelForge icon framing proof", font=title, fill=GOLD[:3])
    d.text((32, 48), "Suitcase + compass clasp + dotted route + location pin",
           font=small, fill=GOLD_LIGHT[:3])

    def masked(src, size, shape):
        icon = clean_resize(src, (size, size))
        mask = Image.new("L", (size * S, size * S), 0)
        md = ImageDraw.Draw(mask)
        if shape == "circle":
            md.ellipse([0, 0, size * S, size * S], fill=255)
        elif shape == "squircle":
            md.rounded_rectangle([0, 0, size * S, size * S],
                                 radius=size * S * 0.32, fill=255)
        else:
            md.rounded_rectangle([0, 0, size * S, size * S],
                                 radius=size * S * 0.18, fill=255)
        tile = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        tile.paste(icon, (0, 0), mask.resize((size, size), Image.LANCZOS))
        return tile

    def centered(text, cx, y, font):
        w = d.textlength(text, font=font)
        d.text((cx - w / 2, y), text, font=font, fill=GOLD[:3])

    for row, (name, src) in enumerate(
            [("Maskable 512", maskable), ("Standard 512", standard)]):
        top = 84 + row * 228
        d.text((32, top), name, font=label, fill=GOLD_LIGHT[:3])
        y = top + 28
        x = 32
        for shape in ("circle", "squircle", "rounded"):
            sheet.alpha_composite(masked(src, 160, shape), (x, y))
            centered(shape, x + 80, y + 166, small)
            x += 178
        x += 14
        for size in (96, 64, 48, 32):
            sheet.alpha_composite(
                masked(src, size, "circle"), (x, y + (160 - size) // 2))
            centered(f"{size}px", x + size // 2, y + 166, small)
            x += size + 16
    return sheet.convert("RGB")


def main():
    outputs = {
        "icon-512.png": (draw_artwork(512), True),
        "icon-192.png": (draw_artwork(192), True),
        "icon-maskable-512.png": (draw_artwork(512, maskable=True), False),
        "apple-touch-icon.png": (draw_artwork(180, maskable=True), False),
    }
    for name, (img, transparent) in outputs.items():
        check_pixels(name, img, transparent)
        img.save(os.path.join(ROOT, name))
    # Multi-size ICO for Windows / favicon.
    ico_sizes = [16, 24, 32, 48, 64, 128, 256]
    ico_images = [draw_artwork(s) for s in ico_sizes]
    for s, im in zip(ico_sizes, ico_images):
        check_pixels(f"favicon.ico ({s}px entry)", im, True)
    ico_images[-1].save(
        os.path.join(ROOT, "favicon.ico"),
        sizes=[(s, s) for s in ico_sizes],
        append_images=ico_images[:-1])
    print("favicon.ico: 16/24/32/48/64/128/256")
    proof = framing_proof(outputs["icon-maskable-512.png"][0],
                          outputs["icon-512.png"][0])
    white = sum(1 for r, g, b in proof.getdata() if r > 240 and g > 240 and b > 240)
    assert white == 0, f"framing proof: {white} white/off-white pixels"
    proof.save(os.path.join(ROOT, "docs", "icon-framing-proof.png"))
    print(f"docs/icon-framing-proof.png: {proof.width}x{proof.height}, zero white pixels")


if __name__ == "__main__":
    main()
