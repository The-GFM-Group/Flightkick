"""Regenerate the Flightkick app icons (orange route glyph on the navy gradient).

Redraws the launch icon at every required size with 4x supersampling so the
dotted great-circle route, origin ring and arrow stay crisp. Run from the
project root:  python tools/make_icons.py
"""
import math
import os
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ICONS = os.path.join(HERE, "..", "icons")
SIZES = [58, 120, 152, 167, 180, 192, 512]
SS = 4                      # supersample factor
CORNER = 0.224              # iOS-ish continuous corner, fraction of side

TOP = (24, 32, 73)          # sampled from the original icon gradient
BOT = (57, 45, 138)

def bg(y01):
    """Vertical background gradient at y (0..1)."""
    return tuple(round(TOP[i] + (BOT[i] - TOP[i]) * y01) for i in range(3))

def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))

def bezier(p0, p1, p2, p3, t):
    u = 1 - t
    x = u*u*u*p0[0] + 3*u*u*t*p1[0] + 3*u*t*t*p2[0] + t*t*t*p3[0]
    y = u*u*u*p0[1] + 3*u*u*t*p1[1] + 3*u*t*t*p2[1] + t*t*t*p3[1]
    return x, y

def icon(n):
    m = n * SS
    img = Image.new("RGBA", (m, m), (0, 0, 0, 0))
    dr = ImageDraw.Draw(img)

    # rounded-square gradient background
    r = CORNER * m
    grad = Image.new("RGB", (1, m))
    for y in range(m):
        grad.putpixel((0, y), bg(y / (m - 1)))
    grad = grad.resize((m, m))
    mask = Image.new("L", (m, m), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, m - 1, m - 1], radius=r, fill=255)
    img.paste(grad, (0, 0), mask)

    # route: steep climb, gentle arc to the arrow (fractions of the canvas)
    P0, P1, P2, P3 = (0.148, 0.715), (0.185, 0.235), (0.545, 0.018), (0.845, 0.155)

    # origin ring + center dot
    ox, oy = P0[0] * m, P0[1] * m
    dr.ellipse([ox - .049*m, oy - .049*m, ox + .049*m, oy + .049*m], fill=(255, 176, 102))
    hole = bg(P0[1])
    dr.ellipse([ox - .030*m, oy - .030*m, ox + .030*m, oy + .030*m], fill=hole)
    dr.ellipse([ox - .014*m, oy - .014*m, ox + .014*m, oy + .014*m], fill=(255, 176, 102))

    # dots grow along the arc, light orange → deep orange
    start = 0.055
    for i in range(38):
        t = start + (1 - start) * i / 37
        x, y = bezier(P0, P1, P2, P3, t)
        rad = (0.007 + 0.011 * math.sin(min(1.0, t * 1.12) * math.pi * 0.62)) * m
        col = lerp((255, 205, 150), (255, 138, 42), t)
        dr.ellipse([x - rad, y - rad, x + rad, y + rad], fill=col)

    # dart arrowhead at the trail end, pointing up-right
    ex, ey = bezier(P0, P1, P2, P3, 0.985)
    ang = math.radians(-37)
    L, Wl, notch = 0.150 * m, 0.078 * m, 0.052 * m
    def rot(px, py):
        c, s = math.cos(ang), math.sin(ang)
        return ex + px * c - py * s, ey + px * s + py * c
    tip = rot(L * 0.62, 0)
    left = rot(-L * 0.38, -Wl)
    right = rot(-L * 0.38, Wl)
    back = rot(-L * 0.38 + notch, 0)
    dr.polygon([tip, left, back, right], fill=(255, 138, 42))

    return img.resize((n, n), Image.LANCZOS)

def main():
    for n in SIZES:
        icon(n).save(os.path.join(ICONS, f"icon-{n}.png"))
        print(f"icon-{n}.png")
    icon(512).save(os.path.join(ICONS, "icon-512x512.png"))
    print("icon-512x512.png")

if __name__ == "__main__":
    main()
