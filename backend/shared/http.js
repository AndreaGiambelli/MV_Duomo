// Responses, errors and request guards shared by every API route.
//
// Every answer is JSON with the same envelope:
//   { ok: true,  data: ... }
//   { ok: false, error: { code, message } }
// The message is one of the fixed texts below, never an exception's
// message, a stack trace, an upstream error or anything from the request.
// Web-standard APIs only (Request, Response, TextDecoder): the same code
// runs in Cloudflare Pages Functions and in Node for the tests.

export const LIMITS = Object.freeze({
  // the largest JSON body any route accepts; routes may ask for less
  jsonBytes: 16 * 1024,
});

const MESSAGES = {
  bad_request: "The request is not valid.",
  not_found: "Not found.",
  method_not_allowed: "Method not allowed.",
  forbidden_origin: "Cross-origin requests are not allowed.",
  payload_too_large: "The request is too large.",
  unsupported_media_type: "Content-Type must be application/json.",
  disabled: "This feature is not available.",
  poll_closed: "The poll is closed.",
  poll_not_open: "The poll is not open yet.",
  unsupported_file: "The file must be a JPEG, PNG, HEIC or PDF.",
  storage_full: "There is no more room for files.",
  verification_failed: "The request could not be verified.",
  rate_limited: "Too many requests. Try again later.",
  upstream_unavailable: "The service is temporarily unavailable.",
  internal: "Internal error.",
};

export class ApiError extends Error {
  constructor(status, code, { headers, field } = {}) {
    super(code);
    this.status = status;
    this.code = MESSAGES[code] ? code : "internal";
    this.headers = headers || {};
    // which field failed validation (a name from our own schema, never a value)
    this.field = field;
  }
}

// headers on every API response: nothing cached, nothing sniffed, nothing
// framed, nothing to run, nothing shared with other sites
export const API_HEADERS = Object.freeze({
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Cross-Origin-Resource-Policy": "same-origin",
});

export function json(status, body, headers = {}, { head = false } = {}) {
  return new Response(head ? null : JSON.stringify(body), { status, headers: { ...API_HEADERS, ...headers } });
}

export function ok(data, { status = 200, head = false } = {}) {
  return json(status, { ok: true, data }, {}, { head });
}

export function errorResponse(err) {
  const known = err instanceof ApiError;
  const status = known ? err.status : 500;
  const code = known ? err.code : "internal";
  const error = { code, message: MESSAGES[code] };
  if (known && err.field) error.field = err.field;
  return json(status, { ok: false, error }, known ? err.headers : {});
}

export function allowMethods(request, methods) {
  if (!methods.includes(request.method)) {
    throw new ApiError(405, "method_not_allowed", { headers: { Allow: methods.join(", ") } });
  }
}

// Same-origin only, and no CORS at all: a request from another site's page
// is refused before any route runs. Browsers send Origin on POST and
// Sec-Fetch-Site on everything; a client without either (curl, a server)
// is not a browser and CSRF doesn't apply to it.
const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);
export function checkOrigin(request) {
  const own = new URL(request.url).origin;
  const origin = request.headers.get("Origin");
  if (origin && origin !== own && origin !== "null") throw new ApiError(403, "forbidden_origin");
  if (origin === "null" && UNSAFE.has(request.method)) throw new ApiError(403, "forbidden_origin");
  const site = request.headers.get("Sec-Fetch-Site");
  if (site && !["same-origin", "none"].includes(site) && UNSAFE.has(request.method)) {
    throw new ApiError(403, "forbidden_origin");
  }
}

// The JSON body as an object, read with a hard limit on its size: refused
// before reading if Content-Length says too much, and cut off while reading
// if the body turns out bigger than announced (or announced nothing).
// `types`: the content types accepted; a route may add text/plain (what
// navigator.sendBeacon sends for a string), the body is JSON all the same.
export async function readJson(request, maxBytes = LIMITS.jsonBytes, { types = ["application/json"] } = {}) {
  const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  if (!types.includes(type)) throw new ApiError(415, "unsupported_media_type");
  const declared = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new ApiError(413, "payload_too_large");
  if (!request.body) throw new ApiError(400, "bad_request");

  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new ApiError(413, "payload_too_large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let value;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new ApiError(400, "bad_request");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ApiError(400, "bad_request");
  return value;
}
