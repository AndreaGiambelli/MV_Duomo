// Shared helpers for the backend tests (node --test).

import { loadApi, handleApi } from "../../scripts/dev-api.mjs";

// a fake JWT with the given payload (unsigned: config.js only reads the role)
export function fakeJwt(payload) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}.signature`;
}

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

// A Hyperdrive binding as the runtime hands it to a Function: the fields of
// the official interface and a connect() method (on the prototype in
// workerd; own here, so that { ...binding } keeps it). The method is never
// called by the code under test: the database is a stand-in.
export function hyperdriveBinding(fields) {
  return {
    password: "dev-pw",
    port: 5432,
    connect() {
      throw new Error("test: no socket");
    },
    ...fields,
  };
}
