// The vote cookie and the dedupe key (docs/backend-poll-proposal.md).
//
//   token       128 random bits, base64url (22 characters). Lives only in
//               the browser, in the HttpOnly cookie mv_poll. Treated as a
//               pseudonymous identifier, not as anonymous.
//   dedupe_key  HMAC-SHA256(pepper, "mv-poll-dedupe" | poll | token): what
//               the database keeps. Without the pepper it can't be linked
//               back to a token.
//
// The first vote (no cookie yet): the page sends a random submission id
// (128 bits, generated in memory for this page, reused by every retry of
// the same vote). The token is derived from it on the server:
//   token = first 16 bytes of HMAC-SHA256(pepper, "mv-poll-token" | poll | submission)
// so a retry, or two requests sent at once by a double click, give the
// same token, the same key, and one vote. The page never learns the token.
//
// Web Crypto only: the same code in workerd and in Node.

const enc = new TextEncoder();
export const COOKIE = "mv_poll";
export const COOKIE_PATH = "/api/participation";
export const MAX_COOKIE_SECONDS = 90 * 24 * 3600;
const TOKEN = /^[A-Za-z0-9_-]{22}$/;
export const SUBMISSION = /^[A-Za-z0-9_-]{22}$/;

async function hmac(keyBytes, message) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
}

export function base64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// the token from the Cookie header; anything malformed counts as no cookie
export function readToken(request) {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0 || part.slice(0, i).trim() !== COOKIE) continue;
    const value = part.slice(i + 1).trim();
    if (TOKEN.test(value)) return value;
  }
  return null;
}

export async function tokenForSubmission(pepper, pollId, submission) {
  if (!SUBMISSION.test(submission)) throw new Error("invalid submission id");
  const mac = await hmac(pepper, `mv-poll-token\u0000${pollId}\u0000${submission}`);
  return base64url(mac.slice(0, 16));
}

export async function dedupeKey(pepper, pollId, token) {
  return hmac(pepper, `mv-poll-dedupe\u0000${pollId}\u0000${token}`);
}

// a bytea parameter for PostgreSQL: '\x' + hex (still a query parameter)
export function byteaParam(bytes) {
  let hex = "\\x";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return hex;
}

// Seconds the cookie lives: until the poll closes, at most 90 days.
export function cookieSeconds(closesAtEpoch, nowMs = Date.now()) {
  if (typeof closesAtEpoch !== "number") return MAX_COOKIE_SECONDS;
  const left = Math.floor(closesAtEpoch - nowMs / 1000);
  return Math.max(60, Math.min(MAX_COOKIE_SECONDS, left));
}

// Host-only (no Domain), the poll's API path only, not readable by scripts,
// never sent from other sites, Secure on HTTPS.
export function voteCookie(token, { maxAge, secure }) {
  return `${COOKIE}=${token}; Path=${COOKIE_PATH}; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
}
