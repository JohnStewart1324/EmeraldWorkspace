"""Render the Emerald logo for the Cognito managed login pages.

Managed login draws the form logo 60 px tall and at most 240 px wide, so this
is a horizontal 4:1 lockup: the app icon (the same light-tile shield as the
favicon) beside the "Emerald" wordmark and tagline, on a transparent
background. Drawn at 4x for sharp scaling.

    python scripts/build-managed-login-logo.py OUTPUT.png
"""

import importlib.util
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
FONTS = Path("C:/Windows/Fonts")
HEIGHT = 240  # 4x of the 60 px display height
MAX_WIDTH = 960  # 4x of the 240 px maximum display width


def favicon_renderer():
    spec = importlib.util.spec_from_file_location("build_favicons", HERE / "build-favicons.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def font(name: str, size: int, fallback: str = "arial.ttf") -> ImageFont.FreeTypeFont:
    for candidate in (name, fallback):
        path = FONTS / candidate
        if path.exists():
            return ImageFont.truetype(str(path), size)
    return ImageFont.load_default()


def spaced(draw: ImageDraw.ImageDraw, xy, text: str, typeface, fill, spacing: float) -> int:
    """Draw letter-spaced text and return its width."""
    x, y = xy
    for character in text:
        draw.text((x, y), character, font=typeface, fill=fill)
        x += draw.textlength(character, font=typeface) + spacing
    return int(x - xy[0] - spacing)


def build(output: Path) -> None:
    icon = favicon_renderer().render().resize((HEIGHT, HEIGHT), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (MAX_WIDTH, HEIGHT), (0, 0, 0, 0))
    canvas.paste(icon, (0, 0), icon)
    draw = ImageDraw.Draw(canvas)

    wordmark = font("georgia.ttf", 138)
    tagline = font("seguisb.ttf", 27, "segoeui.ttf")
    text_x = HEIGHT + 34
    draw.text((text_x, 6), "Emerald", font=wordmark, fill="#075d3a")
    word_width = int(draw.textlength("Emerald", font=wordmark))
    tag_width = spaced(draw, (text_x + 4, 176), "YOUR PORTFOLIO WORKSPACE", tagline, "#527261", 3.2)

    # Trim unused width so the logo is centred exactly as drawn.
    right = min(MAX_WIDTH, text_x + max(word_width, tag_width) + 8)
    canvas.crop((0, 0, right, HEIGHT)).save(output, optimize=True)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python scripts/build-managed-login-logo.py OUTPUT.png")
    build(Path(sys.argv[1]))
