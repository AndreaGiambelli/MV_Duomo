import { test } from "node:test";
import assert from "node:assert/strict";
import { readJson, checkOrigin, errorResponse, ApiError, LIMITS } from "../../backend/shared/http.js";
import * as v from "../../backend/shared/validate.js";

const req = (body, headers = {}, method = "POST") =>
  new Request("https://mv.example/api/x", { method, body, headers: { "Content-Type": "application/json", ...headers } });

const rejects = async (promise, status, code) => {
  await assert.rejects(promise, (err) => err instanceof ApiError && err.status === status && err.code === code);
};

test("readJson: an object within the limit", async () => {
  assert.deepEqual(await readJson(req('{"a":1}')), { a: 1 });
});

test("readJson: wrong type, malformed, not an object", async () => {
  await rejects(readJson(req("{}", { "Content-Type": "text/plain" })), 415, "unsupported_media_type");
  await rejects(readJson(req("{nope")), 400, "bad_request");
  await rejects(readJson(req("[1,2]")), 400, "bad_request");
  await rejects(readJson(req('"text"')), 400, "bad_request");
  await rejects(readJson(req(new Uint8Array([0xff, 0xfe]))), 400, "bad_request");
});

test("readJson: too large, announced or not", async () => {
  const big = JSON.stringify({ a: "x".repeat(LIMITS.jsonBytes) });
  await rejects(readJson(req(big)), 413, "payload_too_large");
  await rejects(readJson(req("{}", { "Content-Length": String(LIMITS.jsonBytes + 1) })), 413, "payload_too_large");
  // a stream that never says its length
  const stream = new ReadableStream({
    start(c) {
      for (let i = 0; i < 40; i++) c.enqueue(new TextEncoder().encode("x".repeat(1024)));
      c.close();
    },
  });
  await rejects(
    readJson(new Request("https://mv.example/api/x", { method: "POST", body: stream, duplex: "half", headers: { "Content-Type": "application/json" } })),
    413,
    "payload_too_large"
  );
  await rejects(readJson(req('{"a":"' + "x".repeat(200) + '"}'), 100), 413, "payload_too_large");
});

test("checkOrigin: same origin and non-browser clients pass, other sites don't", () => {
  checkOrigin(req("{}"));
  checkOrigin(req("{}", { Origin: "https://mv.example", "Sec-Fetch-Site": "same-origin" }));
  checkOrigin(new Request("https://mv.example/api/x", { headers: { "Sec-Fetch-Site": "cross-site" } })); // GET: harmless
  assert.throws(() => checkOrigin(req("{}", { Origin: "https://evil.example" })), (e) => e.code === "forbidden_origin");
  assert.throws(() => checkOrigin(req("{}", { "Sec-Fetch-Site": "cross-site" })), (e) => e.code === "forbidden_origin");
  assert.throws(() => checkOrigin(req("{}", { "Sec-Fetch-Site": "same-site" })), (e) => e.code === "forbidden_origin");
  assert.throws(() => checkOrigin(req("{}", { Origin: "null" })), (e) => e.code === "forbidden_origin");
});

test("errorResponse: fixed messages, nothing from the error itself", async () => {
  const internal = errorResponse(new Error("password=hunter2 at /srv/app.js:12"));
  assert.equal(internal.status, 500);
  const body = await internal.text();
  assert.ok(!body.includes("hunter2") && !body.includes("app.js"));
  assert.deepEqual(JSON.parse(body), { ok: false, error: { code: "internal", message: "Internal error." } });
  const known = await errorResponse(new ApiError(400, "bad_request", { field: "choice" })).json();
  assert.deepEqual(known.error, { code: "bad_request", message: "The request is not valid.", field: "choice" });
  assert.equal(new ApiError(418, "made_up_code").code, "internal");
});

test("validate: schemas accept what they describe and nothing else", () => {
  const schema = v.object({
    choice: v.oneOf(["permanente", "occasioni"]),
    note: v.optional(v.string({ max: 10 })),
    count: v.integer({ min: 0, max: 5 }),
    list: v.array(v.string({ max: 3 }), { max: 2 }),
  });
  assert.deepEqual(v.check(schema, { choice: "occasioni", note: "  ciao ", count: 2, list: ["a"] }), {
    choice: "occasioni",
    note: "ciao",
    count: 2,
    list: ["a"],
  });
  assert.equal(v.check(schema, { choice: "permanente", note: "", count: 0, list: [] }).note, null);
  const field = (value) => {
    try {
      v.check(schema, value);
    } catch (e) {
      return e.field;
    }
    return "accepted";
  };
  assert.equal(field({ choice: "no", count: 0, list: [] }), "choice");
  assert.equal(field({ choice: "permanente", count: 9, list: [] }), "count");
  assert.equal(field({ choice: "permanente", count: 1, list: ["a", "b", "c"] }), "list");
  assert.equal(field({ choice: "permanente", count: 1, list: ["toolong"] }), "list[0]");
  assert.equal(field({ choice: "permanente", count: 1, list: [], extra: 1 }), "extra");
  assert.equal(field({ choice: "permanente", count: 1, list: [], note: "a\u0000b" }), "note");
  assert.throws(() => v.string({}), /max is required/);
});
