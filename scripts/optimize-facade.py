"""Lighter copy of the facade SVG: its embedded raster images moved out to
files of their own, the vector paths left exactly as they are.

    python3 scripts/optimize-facade.py

Reads  svg/CARMINATI_REAL_forSVG copy_210213.svg  (the original, kept as the
       source: edit that one, then run this again)
Writes svg/facade/facade.svg  and  svg/facade/<image>.webp|jpg

What changes, and only this:
  - each embedded PNG (base64, ~10 MB of the 15 MB) becomes an external file
    and its <image> points at it. The <image> element keeps its id, width,
    height, preserveAspectRatio and place in <defs>; the <use> transforms,
    patterns, clip paths, masks, filters and drawing order around it are
    untouched, so geometry and layering are identical. Tiny images (under
    4 KB) stay embedded.
  - opaque images -> JPEG quality 92, 4:4:4 (no chroma subsampling); images
    with transparency -> lossless WebP when that stays under 150 KB, else
    WebP quality 92 with lossless alpha;
  - an image bigger than it can ever be shown is scaled down to MAX_PX_PER_UNIT
    pixels per SVG unit of the rectangle it fills (5 px: a 1129-unit facade
    as wide as a 5K screen is ~4.5 px per unit). Never scaled up.

The paths written into the SVG are relative to the page (the SVG is inlined
into articolo.html by js/duomoLights.js, so its <image> addresses resolve
against the page, not against this file).

Needs Pillow (with WebP).
"""

import base64
import io
import math
import os
import re

from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
SRC = os.path.join(ROOT, "svg", "CARMINATI_REAL_forSVG copy_210213.svg")
OUT_DIR = os.path.join(ROOT, "svg", "facade")
OUT_SVG = os.path.join(OUT_DIR, "facade.svg")
HREF_PREFIX = "svg/facade/"  # relative to the page that inlines the SVG

MAX_PX_PER_UNIT = 5
KEEP_EMBEDDED_BELOW = 4096  # bytes of PNG
JPEG_QUALITY = 92
WEBP_QUALITY = 92
LOSSLESS_UP_TO = 150 * 1024  # transparent images: lossless WebP below this

svg = open(SRC, encoding="utf-8").read()


def displayed_size(image_id):
    """Width/height in SVG units of the shape the image fills: <image id> is
    used by a <pattern> (objectBoundingBox), which fills one <rect>."""
    use = re.search(r'<pattern id="([^"]+)"[^>]*>\s*<use[^>]*href="#' + re.escape(image_id) + '"', svg)
    if not use:
        return None
    rect = re.search(r'<rect\b[^>]*fill="url\(#' + re.escape(use.group(1)) + r'\)"[^>]*>', svg)
    if not rect:
        return None
    w = re.search(r'\swidth="([\d.]+)"', rect.group(0))
    h = re.search(r'\sheight="([\d.]+)"', rect.group(0))
    return float(w.group(1)), float(h.group(1))


def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40] or "image"


os.makedirs(OUT_DIR, exist_ok=True)
report = []


def replace(match):
    tag = match.group(0)
    data = re.search(r'href="data:image/png;base64,([^"]+)"', tag)
    if not data:
        return tag
    raw = base64.b64decode(data.group(1))
    if len(raw) < KEEP_EMBEDDED_BELOW:
        return tag
    image_id = re.search(r'\sid="([^"]+)"', tag).group(1)
    name = re.search(r'data-name="([^"]+)"', tag)
    base = slug(os.path.splitext(name.group(1))[0]) if name else slug(image_id)

    im = Image.open(io.BytesIO(raw))
    im.load()
    has_alpha = im.mode in ("RGBA", "LA", "P") and im.convert("RGBA").getchannel("A").getextrema()[0] < 255

    size = displayed_size(image_id)
    target_w = im.width
    if size:
        target_w = min(im.width, math.ceil(size[0] * MAX_PX_PER_UNIT))
    if target_w < im.width:
        im = im.resize((target_w, round(im.height * target_w / im.width)), Image.LANCZOS)

    if has_alpha:
        filename = base + ".webp"
        path = os.path.join(OUT_DIR, filename)
        # small enough without loss? then exact (the transparent images are
        # small once sized: the razor, the billboards' side panels)
        im.convert("RGBA").save(path, "WEBP", lossless=True, quality=100, method=6)
        if os.path.getsize(path) > LOSSLESS_UP_TO:
            im.convert("RGBA").save(path, "WEBP", quality=WEBP_QUALITY, alpha_quality=100, method=6)
    else:
        filename = base + ".jpg"
        im.convert("RGB").save(
            os.path.join(OUT_DIR, filename), "JPEG", quality=JPEG_QUALITY, subsampling=0, optimize=True, progressive=True
        )
    out_size = os.path.getsize(os.path.join(OUT_DIR, filename))
    report.append((image_id, filename, len(raw), out_size, size, target_w))
    return tag.replace(data.group(0), 'href="' + HREF_PREFIX + filename + '"')


out = re.sub(r"<image\b[^>]*>", replace, svg)
open(OUT_SVG, "w", encoding="utf-8").write(out)

for image_id, filename, before, after, size, width in report:
    shown = f"{size[0]:g}x{size[1]:g} units" if size else "?"
    print(f"{image_id}: PNG {before // 1024} KB -> {filename} {after // 1024} KB ({width} px wide, shown {shown})")
print(f"SVG {len(svg) // 1024} KB -> {len(out) // 1024} KB")
