"""Builds the public site into dist/, for Cloudflare Pages:

    python3 scripts/build.py

    dist/
      index.html                  the domain's root: for now, sends visitors
                                  on to the project
      404.html                    a real "not found" page (without one,
                                  Cloudflare Pages answers unknown addresses
                                  with the root page and a 200)
      _redirects, _headers        Cloudflare Pages rules (see below)
      le-luci-in-duomo/
        index.html                articolo.html
        css/ js/ svg/ img/ video/ audio/ informative/ logos.csv

Only what PUBLIC lists is copied: an allowlist, so work documents, sources,
old versions, tools, Claude's files and anything else in the repository
stay out unless added here on purpose. Nothing is minified or recompressed;
the build only copies, renames articolo.html, and:
  - stamps <html data-asset-version="..."> and adds ?v=<version> to the
    page's own CSS, JS, images and media (version = a hash of every
    published file, so it changes only when something does);
  - versions the photos the facade SVG points at, the same way;
  - points the notices' "back to the article" links at the project folder.
Then it checks that every local address used by the page, the scripts and
the SVG exists in dist/, and that nothing private slipped in.

To try it locally:  python3 scripts/preview.py dist

The poll's mode is a build setting, never a URL parameter:
    MV_POLL_MODE=live python3 scripts/build.py
writes mode "live" into the published js/participation-config.js (the real
poll API). Unset: the file is copied as is ("auto": demo locally, disabled
online). Refused on Cloudflare Pages' production branch, and on any Pages
build that doesn't say which branch it is: production can't turn live by
accident (docs/backend-staging-guide.md).

Research Analytics, the same way:
    MV_ANALYTICS_MODE=server python3 scripts/build.py
writes mode "server" into the published js/analytics-config.js (events sent
to /api/analytics/events, daily counters only: docs/research-analytics.md).
Unset: "auto" (development locally, off online). On Pages, refused outside
the staging branch until production is prepared.
"""

import hashlib
import os
import re
import shutil
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
DIST = os.path.join(ROOT, "dist")
PROJECT = "le-luci-in-duomo"
OUT = os.path.join(DIST, PROJECT)

# repository path -> path inside dist/le-luci-in-duomo/ (directories: every
# file directly inside them, not their subfolders unless listed too)
PUBLIC = {
    "articolo.html": "index.html",
    "css/style.css": None,
    "css/article.css": None,
    "css/participation.css": None,
    # third-party code and fonts, served from here, with their licences
    "js/vendor/d3@7.9.0/": None,  # d3.min.js (ISC) + LICENSE
    "js/vendor/d3-simple-slider@2.0.0/": None,  # (BSD-3-Clause) + LICENSE
    "fonts/fonts.css": None,
    "fonts/files/": None,  # woff2, SIL OFL 1.1
    "fonts/licenses/instrumentserif/": None,
    "fonts/licenses/intertight/": None,
    "fonts/licenses/newsreader/": None,
    "fonts/licenses/jetbrainsmono/": None,
    "js/environment.js": None,  # local or published: gates every dev switch
    "js/analytics-config.js": None,
    "js/analytics.js": None,
    "js/analytics-bindings.js": None,
    "js/d3.timeline.js": None,
    "js/duomoLights.js": None,
    "js/article.js": None,
    "js/participation-config.js": None,
    "js/participation-service.js": None,
    "js/participation.js": None,
    "logos.csv": None,
    "svg/facade/": None,  # facade.svg and its photos (scripts/optimize-facade.py)
    "svg/title_card.svg": None,
    "img/piazza_plate.jpg": None,
    "img/articolo/concerto-notte.jpg": None,
    "img/articolo/folla-natale.jpg": None,
    "img/articolo/miracolo-a-milano-1951.jpg": None,
    "img/articolo/mondiali-1982.jpg": None,
    "img/gallery/": None,
    "img/gallery/thumbs/": None,
    "video/piazza_timelapse.mp4": None,
    # required by js/duomoLights.js on the page (<audio id="song">,
    # preload="none"): never downloaded by the article itself
    "audio/milan-me-bel-bele.mp3": None,
    "informative/privacy.html": None,
    "informative/materiali.html": None,
    "informative/informative.css": None,
}

# never in dist/, whatever the list says
FORBIDDEN = re.compile(
    r"(^|/)(\.|docs/|fonti/|render/|scripts/|node_modules/|functions/|backend/|supabase/|tests/|package\.json$|.*\.md$|.*\.py$|.*-v\d\.)"
)
SECRETS = re.compile(r"(-----BEGIN [A-Z ]*PRIVATE KEY|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{20,}|api[_-]?key\s*[:=]|password\s*[:=])", re.I)

MAX_FILE = 25 * 1024 * 1024  # Cloudflare Pages' limit per file


def files_to_publish():
    pairs = []
    for src, dest in PUBLIC.items():
        if src.endswith("/"):
            folder = os.path.join(ROOT, src)
            for name in sorted(os.listdir(folder)):
                if os.path.isfile(os.path.join(folder, name)) and not name.startswith("."):
                    pairs.append((src + name, src + name))
        else:
            pairs.append((src, dest or src))
    return pairs


POLL_MODES = ("", "live")
ANALYTICS_MODES = ("", "server")

# The one branch whose deployments may carry the staging configuration
# (docs/backend-staging-guide.md § 12).
STAGING_BRANCH = "duomo-2026"
# Hyperdrive ids of local development: placeholders, never a real configuration
PLACEHOLDER_ID = re.compile(r"0{31}[1-9]")


def staging_config(text):
    """What in wrangler.toml would give a preview deployment a real
    database: MV_ENV = "staging" anywhere, or a Hyperdrive id that is not a
    local placeholder outside [env.production] (at the top level it would
    apply to previews too, in [env.preview] it does). Read line by line,
    comments dropped; anything that looks like either counts: better a
    refused build than a missed binding. [env.production] is left to the
    production branch's own rules (no binding there in this phase)."""
    found = []
    table = ""
    for line in text.splitlines():
        code = line.split("#", 1)[0].strip()
        header = re.match(r"\[\[?\s*([^\]]+?)\s*\]\]?$", code)
        if header:
            table = header.group(1)
            continue
        m = re.match(r'id\s*=\s*"([^"]*)"', code)
        if m and not PLACEHOLDER_ID.fullmatch(m.group(1)) and not table.startswith("env.production"):
            found.append(f"a Hyperdrive id that is not a local placeholder (in [{table or 'top level'}])")
        if re.match(r'MV_ENV\s*=\s*"staging"', code):
            found.append('MV_ENV = "staging"')
    return found


def deployment_guard():
    """On Cloudflare Pages, a wrangler.toml with the staging configuration
    builds only on the staging branch. The build command runs before Pages
    compiles the Functions and publishes anything: a refusal here means no
    deployment at all, configuration and Functions included."""
    if os.environ.get("CF_PAGES") != "1":
        return  # local builds: development, nothing is published
    path = os.path.join(ROOT, "wrangler.toml")
    if not os.path.isfile(path):
        return
    found = staging_config(open(path, encoding="utf-8").read())
    branch = os.environ.get("CF_PAGES_BRANCH", "")
    if found and branch != STAGING_BRANCH:
        sys.exit(
            f"wrangler.toml has the staging configuration ({'; '.join(sorted(set(found)))}): "
            f"it may only be deployed from {STAGING_BRANCH}, not from {branch or 'an unknown branch'}"
        )


def poll_mode():
    """The poll page's mode. On Cloudflare Pages, live only on the staging
    branch: production, lab-facciata, any other or unknown branch refuse the
    build (fail-closed and visible, rather than a page quietly switched on).
    Locally, live is allowed (npm run poll:dev)."""
    mode = os.environ.get("MV_POLL_MODE", "")
    if mode not in POLL_MODES:
        sys.exit(f"MV_POLL_MODE: unknown value {mode!r} (allowed: live, or unset)")
    if mode == "live" and os.environ.get("CF_PAGES") == "1":
        branch = os.environ.get("CF_PAGES_BRANCH", "")
        if branch != STAGING_BRANCH:
            sys.exit(f"MV_POLL_MODE=live is refused on {branch or 'an unknown branch'}: only {STAGING_BRANCH} (staging) may build the live poll")
    return mode


def analytics_mode():
    """Research Analytics' mode, as poll_mode(): server only where decided,
    fail-closed on Pages outside the staging branch."""
    mode = os.environ.get("MV_ANALYTICS_MODE", "")
    if mode not in ANALYTICS_MODES:
        sys.exit(f"MV_ANALYTICS_MODE: unknown value {mode!r} (allowed: server, or unset)")
    if mode == "server" and os.environ.get("CF_PAGES") == "1":
        branch = os.environ.get("CF_PAGES_BRANCH", "")
        if branch != STAGING_BRANCH:
            sys.exit(f"MV_ANALYTICS_MODE=server is refused on {branch or 'an unknown branch'}: only {STAGING_BRANCH} (staging) may build it")
    return mode


def asset_version(pairs, mode="", analytics=""):
    h = hashlib.sha256()
    h.update(f"poll-mode:{mode}".encode())
    h.update(f"analytics-mode:{analytics}".encode())
    for src, _ in pairs:
        h.update(src.encode())
        h.update(open(os.path.join(ROOT, src), "rb").read())
    return h.hexdigest()[:10]


def version_local_refs(html, version):
    # src="..." / href="..." to our own files (not #anchors, not other sites)
    def add(m):
        attr, url = m.group(1), m.group(2)
        if url.startswith(("#", "http:", "https:", "mailto:", "data:", "/")) or "?" in url:
            return m.group(0)
        if not re.search(r"\.(css|js|svg|jpe?g|png|webp|mp4|mp3|csv)$", url):
            return m.group(0)
        return f'{attr}="{url}?v={version}"'

    return re.sub(r'\b(src|href)="([^"]+)"', add, html)


def main():
    deployment_guard()
    pairs = files_to_publish()
    for src, _ in pairs:
        if not os.path.isfile(os.path.join(ROOT, src)):
            sys.exit(f"missing: {src}")
    mode = poll_mode()
    analytics = analytics_mode()
    version = asset_version(pairs, mode, analytics)

    if os.path.isdir(DIST):
        shutil.rmtree(DIST)
    os.makedirs(OUT)

    for src, dest in pairs:
        target = os.path.join(OUT, dest)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        shutil.copy2(os.path.join(ROOT, src), target)

    # the article: versioned, and stamped for js/duomoLights.js
    page = os.path.join(OUT, "index.html")
    html = open(page, encoding="utf-8").read()
    html = html.replace('<html lang="it">', f'<html lang="it" data-asset-version="{version}">', 1)
    if f'data-asset-version="{version}"' not in html:
        sys.exit('articolo.html: <html lang="it"> not found, cannot stamp the version')
    html = version_local_refs(html, version)
    open(page, "w", encoding="utf-8").write(html)

    # the facade's photos, versioned like the rest
    facade = os.path.join(OUT, "svg/facade/facade.svg")
    svg = open(facade, encoding="utf-8").read()
    svg = re.sub(r'href="(svg/facade/[^"?]+)"', lambda m: f'href="{m.group(1)}?v={version}"', svg)
    open(facade, "w", encoding="utf-8").write(svg)

    # notices: "back to the article" is the project folder now
    for name in ("privacy.html", "materiali.html"):
        path = os.path.join(OUT, "informative", name)
        text = open(path, encoding="utf-8").read().replace('href="../articolo.html"', 'href="../"')
        open(path, "w", encoding="utf-8").write(text)

    # the poll's mode, decided here and only here
    if mode == "live":
        config = os.path.join(OUT, "js/participation-config.js")
        text = open(config, encoding="utf-8").read()
        if text.count('  mode: "auto",') != 1:
            sys.exit('js/participation-config.js: mode: "auto" not found exactly once')
        open(config, "w", encoding="utf-8").write(text.replace('  mode: "auto",', '  mode: "live", // MV_POLL_MODE=live at build time', 1))
        print("poll: live (real API)")

    # Research Analytics' mode, likewise
    if analytics == "server":
        config = os.path.join(OUT, "js/analytics-config.js")
        text = open(config, encoding="utf-8").read()
        if text.count('  mode: "auto",') != 1:
            sys.exit('js/analytics-config.js: mode: "auto" not found exactly once')
        open(config, "w", encoding="utf-8").write(text.replace('  mode: "auto",', '  mode: "server", // MV_ANALYTICS_MODE=server at build time', 1))
        print("analytics: server (daily counters)")

    write_root_files()
    check(version)


def write_root_files():
    open(os.path.join(DIST, "index.html"), "w", encoding="utf-8").write(
        f"""<!doctype html>
<html lang="it">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Milano Visibile</title>
    <!-- for now the domain's root only leads to the project; _redirects
         does it first (302), this page is the fallback -->
    <meta http-equiv="refresh" content="0; url=/{PROJECT}/" />
    <link rel="canonical" href="/{PROJECT}/" />
    <style>body{{background:#00091c;color:#ece6d3;font:18px/1.5 Georgia,serif;padding:3rem}}a{{color:#7cd6ff}}</style>
  </head>
  <body>
    <p><a href="/{PROJECT}/">Le luci in Duomo</a></p>
  </body>
</html>
"""
    )
    open(os.path.join(DIST, "404.html"), "w", encoding="utf-8").write(
        f"""<!doctype html>
<html lang="it">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Pagina non trovata · Milano Visibile</title>
    <meta name="robots" content="noindex" />
    <style>body{{background:#00091c;color:#ece6d3;font:18px/1.5 Georgia,serif;padding:3rem}}a{{color:#7cd6ff}}</style>
  </head>
  <body>
    <h1>Pagina non trovata</h1>
    <p><a href="/{PROJECT}/">Vai a «Le luci in Duomo»</a></p>
  </body>
</html>
"""
    )
    # Cloudflare Pages already sends /le-luci-in-duomo to /le-luci-in-duomo/
    # and drops ".html" from addresses; these cover the older addresses
    open(os.path.join(DIST, "_redirects"), "w", encoding="utf-8").write(
        f"""# the domain's root, for now: the project (302, temporary: the root may
# become a page of its own for every Milano Visibile project)
/  /{PROJECT}/  302
# the article's address during development
/{PROJECT}/articolo.html  /{PROJECT}/  301
/{PROJECT}/articolo  /{PROJECT}/  301
/articolo.html  /{PROJECT}/  301
"""
    )
    open(os.path.join(DIST, "_headers"), "w", encoding="utf-8").write(
        f"""# every page
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin

# the project's files: a day in the browser's cache, then checked again.
# The page's own CSS, JS, SVG and data carry ?v=<version>, so a new
# deployment is picked up at once anyway. Pages (HTML) keep Cloudflare's
# default: always checked.
/{PROJECT}/css/*
  Cache-Control: public, max-age=86400
/{PROJECT}/js/*
  Cache-Control: public, max-age=86400
/{PROJECT}/svg/*
  Cache-Control: public, max-age=86400
/{PROJECT}/img/*
  Cache-Control: public, max-age=86400
/{PROJECT}/fonts/*
  Cache-Control: public, max-age=86400
/{PROJECT}/video/*
  Cache-Control: public, max-age=86400
/{PROJECT}/audio/*
  Cache-Control: public, max-age=86400
/{PROJECT}/logos.csv
  Cache-Control: public, max-age=86400
"""
    )


def check(version):
    problems = []
    published = set()
    total = 0
    for folder, _, names in os.walk(DIST):
        for name in names:
            path = os.path.join(folder, name)
            rel = os.path.relpath(path, DIST).replace(os.sep, "/")
            published.add(rel)
            size = os.path.getsize(path)
            total += size
            if size > MAX_FILE:
                problems.append(f"over 25 MiB: {rel}")
            if FORBIDDEN.search(rel) and rel not in ("_redirects", "_headers"):
                problems.append(f"not for publication: {rel}")
            if name.endswith((".html", ".js", ".css", ".csv", ".svg")) and SECRETS.search(open(path, encoding="utf-8", errors="ignore").read()):
                problems.append(f"looks like a credential: {rel}")

    def exists(base_dir, url):
        url = url.split("?")[0].split("#")[0]
        rel = os.path.normpath(os.path.join(base_dir, url)).replace(os.sep, "/")
        return rel in published or rel + "/index.html" in published

    # addresses in the project's pages
    for page in ("index.html", "informative/privacy.html", "informative/materiali.html"):
        base = os.path.dirname(f"{PROJECT}/{page}")
        html = open(os.path.join(OUT, page), encoding="utf-8").read()
        for url in re.findall(r'\b(?:src|href)="([^"#][^"]*)"', html):
            if url.startswith(("http:", "https:", "mailto:", "data:")):
                continue
            if url.startswith("/"):
                continue
            if not exists(base, url):
                problems.append(f"{page}: missing {url}")
    # addresses the scripts build (literal parts only)
    for js in ("js/duomoLights.js", "js/article.js"):
        text = open(os.path.join(OUT, js), encoding="utf-8").read()
        for url in re.findall(r'["`]((?:svg|img|video|audio)/[^"`$]+\.(?:svg|jpg|png|webp|mp4|mp3))', text):
            if url.startswith("svg/") and not exists(PROJECT, url) and "facade" not in url:
                # the video page's own files: not loaded by the article
                continue
            if not exists(PROJECT, url):
                problems.append(f"{js}: missing {url}")
        if "logos.csv" in text and not exists(PROJECT, "logos.csv"):
            problems.append(f"{js}: missing logos.csv")
    gallery = open(os.path.join(OUT, "js/article.js"), encoding="utf-8").read()
    for name in re.findall(r'src: "([^"]+\.jpg)"', gallery):
        for folder in ("img/gallery/", "img/gallery/thumbs/"):
            if not exists(PROJECT, folder + name):
                problems.append(f"js/article.js: missing {folder}{name}")
    # url(...) in the stylesheets (the fonts)
    for folder, _, names in os.walk(OUT):
        for name in names:
            if name.endswith(".css"):
                path = os.path.join(folder, name)
                base = os.path.relpath(folder, DIST).replace(os.sep, "/")
                for url in re.findall(r"url\(([^)\s\"']+)\)", open(path, encoding="utf-8").read()):
                    if url.startswith(("data:", "#")):
                        continue
                    if url.startswith(("http:", "https:", "//")):
                        problems.append(f"{name}: loads from another site: {url}")
                    elif not exists(base, url):
                        problems.append(f"{name}: missing {url}")
    # nothing loaded on its own from other sites (links to them are fine)
    loaders = re.compile(
        r'<(?:script|img|source|audio|video|iframe)\b[^>]*\ssrc="(?:https?:)?//|<link\b[^>]*\shref="(?:https?:)?//[^"]*"[^>]*>',
        re.I,
    )
    for folder, _, names in os.walk(DIST):
        for name in names:
            if name.endswith(".html"):
                rel = os.path.relpath(os.path.join(folder, name), DIST)
                for m in loaders.finditer(open(os.path.join(folder, name), encoding="utf-8").read()):
                    tag = m.group(0)
                    if "<link" in tag.lower() and not re.search(r'rel="(stylesheet|preconnect|preload|modulepreload|icon|dns-prefetch)"', tag):
                        continue  # e.g. rel="canonical"
                    problems.append(f"{rel}: loads from another site: {tag[:90]}")
    # the facade's photos
    svg = open(os.path.join(OUT, "svg/facade/facade.svg"), encoding="utf-8").read()
    for url in re.findall(r'href="(svg/facade/[^"]+)"', svg):
        if not exists(PROJECT, url):
            problems.append(f"facade.svg: missing {url}")

    print(f"dist/: {len(published)} files, {total / 1e6:.2f} MB ({total / 2**20:.2f} MiB), version {version}")
    if problems:
        print("PROBLEMS:")
        for p in problems:
            print("  " + p)
        sys.exit(1)
    print("checks: every local address exists, nothing loaded from other sites, nothing private, no file over 25 MiB")


if __name__ == "__main__":
    main()
