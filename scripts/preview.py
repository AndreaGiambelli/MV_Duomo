"""Serve a built site (dist/) roughly the way Cloudflare Pages will, to test
it before any deployment:

    python3 scripts/preview.py [dir] [port]      (defaults: dist 8790)

What it imitates (from Cloudflare's documented behaviour, to be checked
against the real deployment):
  - _redirects: "from to [status]" lines, exact paths;
  - a directory without its final slash -> 308 to the slash;
  - /x/index.html -> 308 to /x/; /x/page.html -> 308 to /x/page, which is
    then served from page.html ("pretty URLs");
  - _headers: "path" blocks of "Name: value" lines, "*" at the end of a
    path matching anything below it;
  - gzip for text files when the browser accepts it (Cloudflare uses
    brotli or gzip: real transfers will be similar or slightly smaller);
  - byte ranges, for audio and video (from serve.py).
Nothing here is used by the deployed site.
"""

import gzip
import os
import sys
from http import HTTPStatus

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from serve import RangeRequestHandler  # noqa: E402
from http.server import ThreadingHTTPServer  # noqa: E402

ROOT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else "dist")
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8790
TEXT = (".html", ".css", ".js", ".svg", ".csv", ".srt", ".json", ".txt", ".xml")


def read_redirects():
    rules = {}
    path = os.path.join(ROOT, "_redirects")
    if os.path.isfile(path):
        for line in open(path, encoding="utf-8"):
            parts = line.split("#")[0].split()
            if len(parts) >= 2:
                rules[parts[0]] = (parts[1], int(parts[2]) if len(parts) > 2 else 302)
    return rules


def read_headers():
    blocks, current = [], None
    path = os.path.join(ROOT, "_headers")
    if os.path.isfile(path):
        for line in open(path, encoding="utf-8"):
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            if not line[0].isspace():
                current = (line.strip(), [])
                blocks.append(current)
            elif current and ":" in line:
                name, value = line.strip().split(":", 1)
                current[1].append((name.strip(), value.strip()))
    return blocks


REDIRECTS = read_redirects()
HEADERS = read_headers()


class PagesHandler(RangeRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def redirect(self, location, status):
        self.send_response(status)
        self.send_header("Location", location)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        self.handle_request(head=False)

    def do_HEAD(self):
        self.handle_request(head=True)

    def handle_request(self, head):
        url_path, _, query = self.path.partition("?")
        suffix = "?" + query if query else ""
        if url_path in REDIRECTS:
            to, status = REDIRECTS[url_path]
            return self.redirect(to, status)
        fs = self.translate_path(url_path)
        if os.path.isdir(fs) and not url_path.endswith("/"):
            return self.redirect(url_path + "/" + suffix, HTTPStatus.PERMANENT_REDIRECT)
        if url_path.endswith("/index.html"):
            return self.redirect(url_path[: -len("index.html")] + suffix, HTTPStatus.PERMANENT_REDIRECT)
        if url_path.endswith(".html"):
            return self.redirect(url_path[: -len(".html")] + suffix, HTTPStatus.PERMANENT_REDIRECT)
        if not os.path.exists(fs) and os.path.isfile(fs + ".html"):
            self.path = url_path + ".html" + suffix
        self._url_path = url_path
        if head:
            return super().do_HEAD()
        return super().do_GET()

    # gzip whole text files when asked for, like a CDN would
    def send_head(self):
        path = self.translate_path(self.path.split("?")[0])
        if os.path.isdir(path):
            path = os.path.join(path, "index.html")
        accepts = "gzip" in self.headers.get("Accept-Encoding", "")
        if accepts and not self.headers.get("Range") and os.path.isfile(path) and path.endswith(TEXT):
            body = gzip.compress(open(path, "rb").read(), 6)
            self.send_response(200)
            self.send_header("Content-Type", self.guess_type(path))
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Vary", "Accept-Encoding")
            self.end_headers()
            self._gz = body
            import io

            return io.BytesIO(body)
        return super().send_head()

    # no folder listings online: a folder without index.html is not found
    def list_directory(self, path):
        self.send_error(404)
        return None

    # unknown addresses get the site's own 404.html, as on Cloudflare Pages
    def send_error(self, code, message=None, explain=None):
        page = os.path.join(ROOT, "404.html")
        if code == 404 and os.path.isfile(page):
            body = open(page, "rb").read()
            self.send_response(404)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)
            return
        super().send_error(code, message, explain)

    def end_headers(self):
        url_path = getattr(self, "_url_path", self.path.split("?")[0])
        for pattern, pairs in HEADERS:
            if pattern == url_path or (pattern.endswith("*") and url_path.startswith(pattern[:-1])):
                for name, value in pairs:
                    self.send_header(name, value)
        super().end_headers()


if __name__ == "__main__":
    print(f"Preview of {ROOT} on http://localhost:{PORT}")
    ThreadingHTTPServer(("", PORT), PagesHandler).serve_forever()
