"""Compares the before/after screenshots of render/compare-facade.mjs.

    python3 scripts/diff-screenshots.py <dir> [out-dir] [after|control]

("control" compares the two "before" runs: the noise floor)

For each <case>-before.png / <case>-after.png pair: how many pixels differ
and by how much (0-255 per channel), and a side-by-side JPEG (before |
after | difference x10) at half size in out-dir (default: <dir>/compare).
Needs Pillow.
"""

import glob
import os
import sys

from PIL import Image, ImageChops

src = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(src, "compare")
os.makedirs(out, exist_ok=True)

print(f"{'caso':28} {'px diversi >2':>14} {'>8':>8} {'>24':>8} {'max':>5} {'media':>7}")
for before_path in sorted(glob.glob(os.path.join(src, "*-before.png"))):
    case = os.path.basename(before_path)[: -len("-before.png")]
    after_path = os.path.join(src, case + "-" + (sys.argv[3] if len(sys.argv) > 3 else "after") + ".png")
    if not os.path.exists(after_path):
        continue
    a = Image.open(before_path).convert("RGB")
    b = Image.open(after_path).convert("RGB")
    if a.size != b.size:
        print(f"{case}: sizes differ {a.size} {b.size}")
        continue
    diff = ImageChops.difference(a, b)
    # per pixel: the largest difference among its three channels
    gray = ImageChops.lighter(ImageChops.lighter(diff.getchannel(0), diff.getchannel(1)), diff.getchannel(2))
    hist = gray.histogram()
    total = a.width * a.height
    over = lambda t: sum(hist[t + 1 :]) / total * 100
    mean = sum(i * n for i, n in enumerate(hist)) / total
    top = max(i for i, n in enumerate(hist) if n)
    print(f"{case:28} {over(2):13.3f}% {over(8):7.3f}% {over(24):7.3f}% {top:5d} {mean:7.3f}")

    amplified = diff.point(lambda v: min(255, v * 10))
    w, h = a.width // 2, a.height // 2
    sheet = Image.new("RGB", (w * 3, h))
    for i, im in enumerate((a, b, amplified)):
        sheet.paste(im.resize((w, h), Image.LANCZOS), (i * w, 0))
    suffix = "" if len(sys.argv) <= 3 or sys.argv[3] == "after" else "-" + sys.argv[3]
    sheet.save(os.path.join(out, case + suffix + ".jpg"), "JPEG", quality=85)
