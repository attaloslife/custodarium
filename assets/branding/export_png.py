"""Export transparent PNGs from SVG masters. Requires cairosvg (pip install cairosvg)."""
from pathlib import Path
import cairosvg
root = Path(__file__).resolve().parent
for source in root.glob("*.svg"):
    cairosvg.svg2png(url=str(source), write_to=str(source.with_suffix(".png")), scale=2)
for size in (16, 32, 48, 128):
    cairosvg.svg2png(url=str(root / "symbol-light.svg"), write_to=str(root / f"icon-{size}.png"), output_width=size, output_height=size)
