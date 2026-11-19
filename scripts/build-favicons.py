"""Render the Emerald favicon (frontend/public/emerald-favicon.svg) to PNG and ICO.

Search engines and some browsers ignore SVG favicons and look for /favicon.ico
or a PNG instead. This draws the same light-tile shield from its SVG geometry,
so the raster icons match the SVG. Re-run after changing the SVG:

    python scripts/build-favicons.py
"""

from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

PUBLIC = Path(__file__).resolve().parents[1] / "frontend" / "public"
SIZE = 1024  # drawn large, then downscaled for clean edges
S = SIZE / 100  # SVG viewBox is 100 x 100


def hex_rgb(value: str) -> tuple[int, int, int]:
    value = value.lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))


def cubic(p0, p1, p2, p3, steps=40):
    points = []
    for i in range(1, steps + 1):
        t = i / steps
        mt = 1 - t
        x = mt**3 * p0[0] + 3 * mt**2 * t * p1[0] + 3 * mt * t**2 * p2[0] + t**3 * p3[0]
        y = mt**3 * p0[1] + 3 * mt**2 * t * p1[1] + 3 * mt * t**2 * p2[1] + t**3 * p3[1]
        points.append((x, y))
    return points


def shield_outline():
    points = [(50, 15.5), (78.4, 31.3)]
    current = (78.4, 31.3)
    for c1, c2, end in [
        ((77.5, 47), (76.5, 56), (74, 62)),
        ((70, 71), (60, 78.5), (50, 84.4)),
        ((40, 78.5), (30, 71), (26, 62)),
        ((23.5, 56), (22.5, 47), (21.6, 31.3)),
    ]:
        points += cubic(current, c1, c2, end)
        current = end
    return points


def scaled(points):
    return [(x * S, y * S) for x, y in points]


def polygon_mask(points) -> Image.Image:
    mask = Image.new("L", (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).polygon(scaled(points), fill=255)
    return mask


def gradient(start, end, color_a, color_b) -> Image.Image:
    """Linear gradient along the start->end vector, like SVG userSpaceOnUse."""
    dx, dy = end[0] - start[0], end[1] - start[1]
    length = dx * dx + dy * dy
    a, b = hex_rgb(color_a), hex_rgb(color_b)
    pixels = []
    for row in range(SIZE):
        y = row / S
        for col in range(SIZE):
            t = ((col / S - start[0]) * dx + (y - start[1]) * dy) / length
            t = 0.0 if t < 0 else 1.0 if t > 1 else t
            pixels.append(tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3)))
    image = Image.new("RGB", (SIZE, SIZE))
    image.putdata(pixels)
    return image


def render() -> Image.Image:
    image = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    # Light tile with a soft green border.
    draw.rounded_rectangle(
        [1.5 * S, 1.5 * S, 98.5 * S, 98.5 * S],
        radius=24 * S,
        fill=hex_rgb("#f3fbf7"),
        outline=hex_rgb("#cfe9dc"),
        width=round(1.5 * S),
    )
    shield = polygon_mask(shield_outline())

    def paint(points, fill):
        mask = ImageChops.darker(polygon_mask(points), shield)
        layer = fill if isinstance(fill, Image.Image) else Image.new("RGB", (SIZE, SIZE), hex_rgb(fill))
        image.paste(layer, (0, 0), mask)

    paint([(21.6, 31.3), (50, 46.1), (50, 90), (10, 90), (10, 31.3)], "#3dbd8a")
    paint([(50, 46.1), (10, 82.2), (10, 95), (50, 95)], "#1fab75")
    paint([(50, 46.1), (78.4, 31.3), (78.4, 95), (50, 95)], gradient((78, 32), (52, 84), "#1f9f6c", "#13865a"))
    paint([(50, 15.5), (78.4, 31.3), (50, 46.1), (21.6, 31.3)], gradient((30, 20), (70, 44), "#8fe8bf", "#4ccb94"))
    return image


def main() -> None:
    full = render()
    sizes = {"emerald-favicon-48.png": 48, "emerald-favicon-192.png": 192, "emerald-favicon-512.png": 512, "apple-touch-icon.png": 180}
    for name, size in sizes.items():
        icon = full.resize((size, size), Image.Resampling.LANCZOS)
        if name == "apple-touch-icon.png":
            # iOS fills transparency with black, so give the touch icon a solid light background.
            solid = Image.new("RGB", icon.size, hex_rgb("#f3fbf7"))
            solid.paste(icon, (0, 0), icon)
            icon = solid
        icon.save(PUBLIC / name, optimize=True)
    full.resize((256, 256), Image.Resampling.LANCZOS).save(
        PUBLIC / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48), (64, 64)]
    )
    # Android "maskable" app icon: the light tile fills the canvas and the shield
    # already sits inside the central safe zone, so circle or squircle masks only
    # trim the tile's outer edge, never the shield.
    maskable = Image.new("RGB", (512, 512), hex_rgb("#f3fbf7"))
    tile = full.resize((512, 512), Image.Resampling.LANCZOS)
    maskable.paste(tile, (0, 0), tile)
    maskable.save(PUBLIC / "emerald-maskable-512.png", optimize=True)
    print("wrote", ", ".join([*sizes, "favicon.ico", "emerald-maskable-512.png"]))


if __name__ == "__main__":
    main()
