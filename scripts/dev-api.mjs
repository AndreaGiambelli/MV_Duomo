// Local server for the backend, without dependencies:
//
//   npm run dev:api            (or: node scripts/dev-api.mjs [port])
//
// Serves dist/ (run python3 scripts/build.py first) and runs functions/api/
// the way Cloudflare Pages Functions do: _middleware.js first, then the
// route matching the file name (health.js -> /api/health, [[path]].js ->
// everything else under /api/), with context.request, context.env (from
// .dev.vars), context.params, context.data and context.next().
//
// It is Node, not Cloudflare's runtime (workerd): the code sticks to Web
// APIs so it behaves the same, but the authoritative local check is
// "wrangler pages dev" once wrangler is approved (docs/backend-architecture.md).
// Listens on 127.0.0.1 only.

import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { join, extname, resolve, sep } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const API_DIR = join(ROOT, "functions", "api");

export function readDevVars(file = join(ROOT, ".dev.vars")) {
  const env = {};
  if (!existsSync(file)) return env;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith("#")) env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
  return env;
}

// the routes of functions/api/, like Pages' file-based routing (one level)
export async function loadApi(dir = API_DIR) {
  const files = readdirSync(dir).filter((f) => f.endsWith(".js"));
  const middleware = files.includes("_middleware.js") ? (await import(pathToFileURL(join(dir, "_middleware.js")))).onRequest : null;
  const routes = [];
  for (const file of files.filter((f) => !f.startsWith("_"))) {
    const handler = (await import(pathToFileURL(join(dir, file)))).onRequest;
    const name = file.slice(0, -3);
    const catchAll = /^\[\[(\w+)\]\]$/.exec(name);
    const param = /^\[(\w+)\]$/.exec(name);
    routes.push({ name, handler, catchAll: catchAll?.[1], param: param?.[1], rank: catchAll ? 2 : param ? 1 : 0 });
  }
  routes.sort((a, b) => a.rank - b.rank);
  return { middleware, routes };
}

export async function handleApi(api, request, env) {
  const rest = new URL(request.url).pathname.replace(/^\/api\/?/, "");
  const segments = rest ? rest.split("/") : [];
  let route = null;
  let params = {};
  for (const r of api.routes) {
    if (r.rank === 0 && segments.length === 1 && segments[0] === r.name) route = r;
    else if (r.param && segments.length === 1) (route = r), (params = { [r.param]: segments[0] });
    else if (r.catchAll) (route = r), (params = { [r.catchAll]: segments });
    if (route) break;
  }
  const context = { request, env, params, data: {}, waitUntil() {}, passThroughOnException() {} };
  const run = () => (route ? route.handler(context) : new Response("Not found", { status: 404 }));
  context.next = async () => run();
  return api.middleware ? api.middleware(context) : run();
}

const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".csv": "text/csv", ".mp4": "video/mp4", ".mp3": "audio/mpeg" };

function serveStatic(res, pathname) {
  const base = join(ROOT, "dist");
  let file = resolve(join(base, decodeURIComponent(pathname)));
  if (!file.startsWith(base + sep) && file !== base) return void res.writeHead(403).end();
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) return void res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
}

export async function startDevServer({ port = 8788, env = readDevVars() } = {}) {
  const api = await loadApi();
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || "127.0.0.1"}`);
    if (!url.pathname.startsWith("/api/") && url.pathname !== "/api") return serveStatic(res, url.pathname);
    const hasBody = !["GET", "HEAD"].includes(req.method);
    const request = new Request(url, { method: req.method, headers: req.headers, body: hasBody ? req : undefined, duplex: "half" });
    let response;
    try {
      response = await handleApi(api, request, env);
    } catch {
      response = new Response(JSON.stringify({ ok: false, error: { code: "internal" } }), { status: 500 });
    }
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise((done) => server.listen(port, "127.0.0.1", done));
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2]) || 8788;
  await startDevServer({ port });
  console.log(`dev API on http://127.0.0.1:${port}  (static: dist/, API: functions/api/, env: .dev.vars)`);
}
