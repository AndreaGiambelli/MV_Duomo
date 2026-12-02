// Shared helpers for the backend tests (node --test).

import { loadApi, handleApi } from "../../scripts/dev-api.mjs";

// a fake JWT with the given payload (unsigned: config.js only reads the role)
export function fakeJwt(payload) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}.signature`;
}

export const DEV_KEY = "sb_publishable_local_development_only_0000";

let api;
export async function callApi(path, { method = "GET", headers = {}, body, env = {} } = {}) {
  api ??= await loadApi();
  const init = { method, headers };
  if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
    init.headers = { "Content-Type": "application/json", ...headers };
  }
  const response = await handleApi(api, new Request(`https://mv-duomo.example${path}`, init), env);
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  return { response, status: response.status, headers: response.headers, text, json };
}
