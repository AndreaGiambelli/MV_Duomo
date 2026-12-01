"""Thumbnails for the archive grid and the photo strip of articolo.html.

The grid shows each photo a few hundred pixels wide; the originals (up to
1600 px, 700 KB) stay as they are and open only in the lightbox.

    python3 scripts/make-thumbs.py

Writes img/gallery/thumbs/<same name>.jpg: 720 px wide at most (enough for
a ~360 px column on a 2x screen), JPEG quality 82, progressive. Photos
already smaller than that are re-encoded at their own size. Run it again
whenever a photo is added or replaced; needs Pillow.
"""

import glob
import os

from PIL import Image

MAX_WIDTH = 720
QUALITY = 82

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
SRC = os.path.join(ROOT, "img", "gallery")
OUT = os.path.join(SRC, "thumbs")
os.makedirs(OUT, exist_ok=True)

for path in sorted(glob.glob(os.path.join(SRC, "*.jpg"))):
    name = os.path.basename(path)
    with Image.open(path) as im:
        # the original's colour profile goes with it, so colours don't shift;
        # greyscale photos stay greyscale (their profile is a grey one)
        icc = im.info.get("icc_profile")
        if im.mode not in ("RGB", "L"):
            im, icc = im.convert("RGB"), None
        if im.width > MAX_WIDTH:
            im = im.resize((MAX_WIDTH, round(im.height * MAX_WIDTH / im.width)), Image.LANCZOS)
        out = os.path.join(OUT, name)
        im.save(out, "JPEG", quality=QUALITY, progressive=True, optimize=True, icc_profile=icc)
    print(f"{name}: {os.path.getsize(path) // 1024} KB -> {os.path.getsize(out) // 1024} KB")
