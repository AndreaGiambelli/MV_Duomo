// Runs before every route under /api/ (Cloudflare Pages Functions).
//
//   1. no CORS: OPTIONS (a preflight) is refused, and so is any request
//      from another site's page (backend/shared/http.js, checkOrigin)
//   2. the configuration is read and validated (backend/shared/config.js)
//      and handed to the route in context.data.config. The host it gets is
//      the request URL's own host name, never a header; an invalid
//      configuration logs its codes (closed list, no values)
//   3. the route runs; whatever it throws becomes the uniform JSON error,
//      never a stack trace or an internal message
//   4. security headers on every answer, one minimal log line
//
// Static pages are not affected: Pages runs functions only for /api/*.

import { ApiError, API_HEADERS, checkOrigin, errorResponse } from "../../backend/shared/http.js";
import { loadConfig, problemCodes, bindingShape, hostForm, MODULE_DATABASE } from "../../backend/shared/config.js";
import { log, routeLabel } from "../../backend/shared/log.js";

export async function onRequest(context) {
  const started = Date.now();
  const { request } = context;
  const requestId = crypto.randomUUID();
  const route = routeLabel(new URL(request.url).pathname);
  let response;
  let code;
  try {
    if (request.method === "OPTIONS") {
      throw new ApiError(405, "method_not_allowed", { headers: { Allow: "GET, HEAD, POST" } });
    }
    checkOrigin(request);
    context.data.requestId = requestId;
    const config = loadConfig(context.env, { host: new URL(request.url).hostname });
    if (!config.valid) log("error", "config_invalid", { requestId, route, code: problemCodes(config) });
    // the shape of each binding present (closed categories, never a value):
    // on staging always, elsewhere when the configuration is invalid
    if (config.environment === "staging" || !config.valid) {
      for (const [feature, { binding }] of Object.entries(MODULE_DATABASE)) {
        if (context.env[binding] === undefined || context.env[binding] === null) continue;
        const shape = bindingShape(context.env[binding], feature);
        const fields = { requestId, feature, userShape: shape.user, hostShape: shape.host };
        // temporary: the structure of a host that fits no category (closed tokens, never the name)
        if (shape.host === "other") fields.hostForm = hostForm(context.env[binding]);
        log("info", "binding_shape", fields);
      }
    }
    context.data.config = config;
    response = await context.next();
  } catch (err) {
    code = err instanceof ApiError ? err.code : "internal";
    if (!(err instanceof ApiError)) log("error", "unhandled", { requestId, route });
    response = errorResponse(err);
  }

  // the headers again, whatever the route returned (and a request id to
  // find the log line: random, per request, linked to nothing)
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(API_HEADERS)) {
    if (name !== "Content-Type" || !headers.has("Content-Type")) headers.set(name, value);
  }
  headers.set("X-Request-Id", requestId);
  log("info", "api_request", { requestId, route, method: request.method, status: response.status, ms: Date.now() - started, code });
  return new Response(response.body, { status: response.status, headers });
}
