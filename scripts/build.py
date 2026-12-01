"""Builds dist/ with the placeholder page only:

    python3 scripts/build.py

A neutral, non-indexed page (index.html, meta robots noindex) used to set
up the Cloudflare Pages project before anything real is published.
"""

import os
import shutil

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
DIST = os.path.join(ROOT, "dist")

if os.path.isdir(DIST):
    shutil.rmtree(DIST)
os.makedirs(DIST)
shutil.copy2(os.path.join(ROOT, "index.html"), os.path.join(DIST, "index.html"))

files = sorted(os.listdir(DIST))
print(f"dist/: {', '.join(files)}")
