"""Draws the three group symbols the game has none for: machine gun, sniper, medic.
(The game's own hostile "medical" is the same picture as its infantry.)

    python scripts/gen-opfor-symbols.py        from web/
"""

from pathlib import Path

from PIL import Image, ImageDraw

DIR = Path(__file__).resolve().parent.parent / "public" / "icons" / "military"
S = 8  # drawn this much larger, then scaled down

base = Image.open(DIR / "land-opfor-empty.png").convert("RGBA")
infantry = Image.open(DIR / "land-opfor-infantry.png").convert("RGBA")
size = base.width
ink = infantry.getpixel((size // 2, size // 2))


def symbol(name, draw_on):
    over = Image.new("RGBA", (size * S, size * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(over)
    # Coordinates are pixels of the finished picture, 64 is the middle.
    line = lambda *p, w=5: d.line([(x * S, y * S) for x, y in p], fill=ink, width=w * S, joint="curve")
    poly = lambda *p: d.polygon([(x * S, y * S) for x, y in p], fill=ink)
    ring = lambda r, w=5: d.ellipse([(64 - r) * S, (64 - r) * S, (64 + r) * S, (64 + r) * S], outline=ink, width=w * S)
    draw_on(line, poly, ring)
    over = over.resize((size, size), Image.LANCZOS)
    Image.alpha_composite(base, over).save(DIR / f"land-opfor-{name}.png")


def machinegun(line, poly, ring):
    line((64, 40), (64, 88))
    poly((64, 32), (51, 50), (77, 50))
    line((48, 88), (80, 88))


def sniper(line, poly, ring):
    ring(17)
    for a, b in (((64, 36), (64, 55)), ((64, 73), (64, 92)), ((36, 64), (55, 64)), ((73, 64), (92, 64))):
        line(a, b)


def medic(line, poly, ring):
    line((64, 42), (64, 86), w=15)
    line((42, 64), (86, 64), w=15)


symbol("machinegun", machinegun)
symbol("sniper", sniper)
symbol("medic", medic)
