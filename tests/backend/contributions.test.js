// Contributions V1 routes (backend/modules/contributions/routes.js) through
// the real middleware, with a stand-in database and a stand-in Workers KV
// namespace: format detection, the order register -> write -> confirm ->
// attach, interrupted and oversized uploads, retries, storage failures and
// quotas, no read path, codes and logs.

import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { onRequest as middleware } from "../../functions/api/_middleware.js";
import { handleContributions, MAX_FILE_BYTES, objectKey } from "../../backend/modules/contributions/routes.js";
import { detectFormat } from "../../backend/modules/contributions/format.js";
import { loadConfig } from "../../backend/shared/config.js";
import { hyperdriveBinding } from "./helpers.js";

const HOST = "a24f1290166c052848e2e0f8fb7f5746.hyperdrive.local";
const BINDING = hyperdriveBinding({ connectionString: `postgresql://mv_contributions_backend:dev-pw@${HOST}:5432/postgres`, host: HOST, user: "mv_contributions_backend", database: "postgres" });

// ------------------------------------------------------------ fixtures
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, ...randomBytes(200)]);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...randomBytes(100)]);
const PDF = new TextEncoder().encode("%PDF-1.7\n%âãÏÓ\n1 0 obj\n");
const ftyp = (major, ...compatible) => {
  const brands = [major, "\0\0\0\0", ...compatible].join("");
  const size = 8 + brands.length;
  const head = Uint8Array.from([0, 0, 0, size]);
  return Uint8Array.from([...head, ...new TextEncoder().encode("ftyp" + brands), ...randomBytes(64)]);
};
const HEIC = ftyp("heic", "mif1", "heic");
const HEIC_MIF1 = ftyp("mif1", "mif1", "heic");
const AVIF = ftyp("avif", "mif1", "avif");
const AVIF_AS_MIF1 = ftyp("mif1", "mif1", "avif");
const WEBP = new TextEncoder().encode("RIFF\x10\0\0\0WEBPVP8 ");
const GIF = new TextEncoder().encode("GIF89a.....");
const HTML = new TextEncoder().encode("<!doctype html><script>alert(1)</script>");
const SVG = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>");
const ZIP = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);

test("format: decided from the content, only JPEG, PNG, HEIC and PDF", () => {
  assert.equal(detectFormat(JPEG), "image/jpeg");
  assert.equal(detectFormat(PNG), "image/png");
  assert.equal(detectFormat(PDF), "application/pdf");
  assert.equal(detectFormat(HEIC), "image/heic");
  assert.equal(detectFormat(HEIC_MIF1), "image/heic");
  for (const [what, bytes] of [["AVIF", AVIF], ["AVIF declared mif1", AVIF_AS_MIF1], ["WebP", WEBP], ["GIF", GIF], ["HTML", HTML], ["SVG", SVG], ["ZIP", ZIP], ["empty", new Uint8Array()], ["one byte", Uint8Array.from([0xff])], ["text", new TextEncoder().encode("hello")]]) {
    assert.equal(detectFormat(bytes), null, what);
  }
});

// ---------------------------------------------------- stand-ins and API
function fakeDb({ registerStatus = "registered", confirmStatus = "stored", submitStatus } = {}) {
  const calls = [];
  const sent = new Map(); // submission -> id
  const confirmed = new Set();
  return {
    calls,
    confirmed,
    open: () => ({
      async call(fn, params) {
        calls.push({ fn, params });
        const [env, submission, ...rest] = params;
        if (env !== "development") return { status: "environment_mismatch" };
        if (fn === "register_file") return registerStatus === "registered" ? { status: "registered", id: randomUUID() } : { status: registerStatus };
        if (fn === "confirm_file") {
          if (confirmStatus === "stored") confirmed.add(rest[0]);
          return { status: confirmStatus };
        }
        if (fn === "submit") {
          if (submitStatus) return { status: submitStatus };
          if (sent.has(submission)) return { status: "duplicate", id: sent.get(submission) };
          const p = JSON.parse(rest[0]);
          // like the database: confirmed files only
          if ((p.attachments || []).some((id) => !confirmed.has(id))) return { status: "invalid", field: "attachments" };
          const id = randomUUID();
          sent.set(submission, id);
          return { status: "created", id };
        }
        throw new Error("unexpected function " + fn);
      },
    }),
  };
}
// a Workers KV namespace: put, get, delete, list; every call recorded
function fakeStore({ failPut = null } = {}) {
  const objects = new Map();
  const calls = [];
  return {
    objects,
    calls,
    async put(key, value, options) {
      calls.push(["put", key]);
      if (failPut) throw new Error(failPut);
      if (objects.has(key)) throw new Error("test: a key written twice");
      objects.set(key, { bytes: new Uint8Array(value), metadata: options?.metadata });
    },
    async get(key) {
      calls.push(["get", key]);
      return objects.get(key)?.bytes ?? null;
    },
    async delete(key) {
      calls.push(["delete", key]);
      objects.delete(key);
    },
    async list() {
      calls.push(["list"]);
      return { keys: [...objects.keys()].map((name) => ({ name })) };
    },
  };
}
const fakeBucket = fakeStore;
const ENV = (bucket) => ({ MV_ENV: "development", MV_FEATURES: "contributions", HYPERDRIVE_CONTRIBUTIONS: BINDING, CONTRIBUTIONS_FILES: bucket });
async function api(path, { method = "POST", body, headers = {}, db = fakeDb(), bucket = fakeBucket(), env } = {}) {
  const request = new Request("http://127.0.0.1:8788" + path, { method, body, headers, duplex: "half" });
  const context = { request, env: env || ENV(bucket), data: {}, params: {}, waitUntil: () => {} };
  context.next = () => handleContributions(context, { openDatabase: db.open });
  const response = await middleware(context);
  const text = await response.text();
  return { status: response.status, headers: response.headers, json: text ? JSON.parse(text) : null, db, bucket };
}
const sub = () => randomBytes(16).toString("base64url");
const upload = (bytes, { submission = sub(), length = bytes.byteLength, type = "image/jpeg", ...opts } = {}) =>
  api(`/api/contributions/files?submission=${submission}`, { body: bytes, headers: { "Content-Type": type, "Content-Length": String(length) }, ...opts });
const CONSENT = { privacy: true, version: "bozza-2026-11-30" };
const send = (body, opts = {}) => api("/api/contributions", { body: JSON.stringify(body), headers: { "Content-Type": "application/json" }, ...opts });

// ------------------------------------------------------------- uploads
test("upload: format from the content; registered, written untouched under files/<id>, then confirmed -- in that order", async () => {
  for (const [bytes, declared, expected] of [[JPEG, "image/jpeg", "image/jpeg"], [PNG, "", "image/png"], [HEIC, "application/octet-stream", "image/heic"], [PDF, "image/jpeg", "application/pdf"]]) {
    const bucket = fakeBucket();
    const r = await upload(bytes, { type: declared, bucket });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const stored = bucket.objects.get(objectKey(r.json.data.id));
    assert.ok(stored, "stored under its id");
    assert.deepEqual([...stored.bytes], [...bytes], "the original, byte for byte");
    assert.equal(stored.metadata, undefined, "no metadata in KV: the database holds the format");
    assert.deepEqual(r.db.calls.map((c) => c.fn), ["register_file", "confirm_file"], "space counted before writing, confirmed after");
    assert.deepEqual(bucket.calls.map((c) => c[0]), ["put"], "one write, no read");
    assert.equal(r.db.calls[0].params[2], expected);
    assert.equal(r.db.calls[0].params[3], bytes.byteLength);
  }
});

test("upload: refused before any write -- unsupported format, too large, length missing or wrong, bad page id", async () => {
  const cases = [
    [() => upload(WEBP), 415, "unsupported_file"],
    [() => upload(HTML, { type: "image/jpeg" }), 415, "unsupported_file"],
    [() => upload(AVIF), 415, "unsupported_file"],
    [() => upload(JPEG, { length: MAX_FILE_BYTES + 1 }), 413, "payload_too_large"],
    // the body longer than declared (an attempt to slip more through)
    [() => upload(JPEG, { length: 50 }), 413, "payload_too_large"],
    // shorter than declared: an interrupted upload
    [() => upload(JPEG, { length: JPEG.byteLength + 100 }), 400, "bad_request"],
    [() => upload(JPEG, { length: 0 }), 400, "bad_request"],
    [() => upload(JPEG, { submission: "short" }), 400, "bad_request"],
  ];
  for (const [run, status, code] of cases) {
    const r = await run();
    assert.equal(r.status, status, code);
    assert.equal(r.json.error.code, code);
    assert.equal(r.db.calls.length, 0, `${code}: nothing registered`);
    assert.equal(r.bucket.objects.size, 0, `${code}: nothing stored`);
  }
});

test("upload: a body that breaks off mid-way registers and stores nothing", async () => {
  const broken = new ReadableStream({
    start(controller) {
      controller.enqueue(JPEG.subarray(0, 50));
      controller.error(new Error("connection reset"));
    },
  });
  const r = await upload(broken, { length: JPEG.byteLength });
  assert.equal(r.status, 400);
  assert.equal(r.db.calls.length, 0);
  assert.equal(r.bucket.objects.size, 0);
});

test("upload: the database's refusals become clear answers, and nothing is stored", async () => {
  for (const [dbStatus, status, code] of [
    ["too_many_files", 400, "bad_request"],
    ["already_sent", 400, "bad_request"],
    ["rate_limited", 429, "rate_limited"],
    ["storage_full", 507, "storage_full"],
    ["suspended", 503, "disabled"],
    ["wrong_identity", 503, "disabled"],
  ]) {
    const r = await upload(JPEG, { db: fakeDb({ registerStatus: dbStatus }) });
    assert.equal(r.status, status, dbStatus);
    assert.equal(r.json.error.code, code, dbStatus);
    assert.equal(r.bucket.objects.size, 0, `${dbStatus}: nothing stored`);
  }
  assert.equal((await upload(JPEG, { db: fakeDb({ registerStatus: "rate_limited" }) })).headers.get("retry-after"), "600");
});

test("upload: KV down or a KV quota reached -> 503 before confirming; the row stays unconfirmed, never attachable", async (t) => {
  const lines = [];
  t.mock.method(console, "error", (l) => lines.push(l));
  for (const failure of ["KV PUT failed: 500 internal VALUE", "KV PUT failed: 429 Too Many Requests (daily write limit) VALUE", "KV storage limit exceeded VALUE"]) {
    lines.length = 0;
    const db = fakeDb();
    const bucket = fakeBucket({ failPut: failure });
    const r = await upload(JPEG, { db, bucket });
    assert.equal(r.status, 503, failure);
    assert.equal(r.json.error.code, "upstream_unavailable");
    assert.deepEqual(db.calls.map((c) => c.fn), ["register_file"], "never confirmed");
    assert.ok(lines.some((l) => l.includes('"event":"storage_put_failed"')));
    assert.ok(!lines.join("\n").includes("VALUE"), "no error detail in the log");
  }
});

test("upload interrupted before confirm_file (the database gone after the write): not confirmed, not attachable", async () => {
  const db = fakeDb({ confirmStatus: "not_confirmable" });
  const bucket = fakeBucket();
  const s = sub();
  const r = await upload(JPEG, { submission: s, db, bucket });
  assert.equal(r.status, 502);
  assert.equal(bucket.objects.size, 1, "the bytes may be there");
  const id = [...bucket.objects.keys()][0].slice("files/".length);
  // the page never got the id; even with it, sending refuses an unconfirmed file
  const sent = await send({ submission: s, kind: "materiale", mode: "caricamento", rights: "possesso", email: "a@b.it", attachments: [id], consent: CONSENT }, { db, bucket });
  assert.equal(sent.status, 400);
  assert.equal(sent.json.error.field, "attachments");
});

test("retries never overwrite: each upload gets a new id from the database, and a confirmed file keeps its bytes", async () => {
  const db = fakeDb();
  const bucket = fakeBucket();
  const s = sub();
  const first = await upload(JPEG, { submission: s, db, bucket });
  const original = [...bucket.objects.get(objectKey(first.json.data.id)).bytes];
  const again = await upload(PNG, { submission: s, db, bucket });
  assert.notEqual(again.json.data.id, first.json.data.id, "a retry is a new file");
  assert.deepEqual([...bucket.objects.get(objectKey(first.json.data.id)).bytes], original, "the confirmed file untouched");
  // the browser can't choose the key: the id in the URL or body is ignored
  const sneaky = await api(`/api/contributions/files?submission=${s}&id=${first.json.data.id}`, { body: PNG, headers: { "Content-Type": "image/png", "Content-Length": String(PNG.byteLength) }, db, bucket });
  assert.notEqual(sneaky.json.data.id, first.json.data.id);
  assert.deepEqual([...bucket.objects.get(objectKey(first.json.data.id)).bytes], original);
});

test("no read path: no route ever reads KV, so a deleted file can't come back through the application, cache or not", async () => {
  const bucket = fakeBucket();
  const db = fakeDb();
  const s = sub();
  const up = await upload(JPEG, { submission: s, db, bucket });
  await send({ submission: s, kind: "materiale", mode: "caricamento", rights: "autore", email: "a@b.it", attachments: [up.json.data.id], consent: CONSENT }, { db, bucket });
  for (const [path, method] of [[`/api/contributions/files/${up.json.data.id}`, "GET"], ["/api/contributions/files", "GET"], [`/api/contributions/files?id=${up.json.data.id}`, "GET"], ["/api/contributions", "GET"]]) {
    const r = await api(path, { method, db, bucket });
    assert.ok([404, 405].includes(r.status), `${method} ${path}: ${r.status}`);
  }
  assert.ok(!bucket.calls.some(([op]) => op === "get" || op === "list"), "KV never read");
});

// --------------------------------------------------------- contributions
test("send: only confirmed files of this page; created, and the same page again is a duplicate with the same id", async () => {
  const bucket = fakeBucket();
  const db = fakeDb();
  const s = sub();
  const up = await upload(JPEG, { submission: s, bucket, db });
  const body = { submission: s, kind: "materiale", mode: "caricamento", rights: "possesso", name: "Prova", email: "prova@example.org", period: null, author: null, text: null, link: null, attachments: [up.json.data.id], consent: CONSENT };
  const first = await send(body, { bucket, db });
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.equal(first.json.data.outcome, "created");
  const again = await send(body, { bucket, db });
  assert.equal(again.json.data.outcome, "duplicate");
  assert.equal(again.json.data.id, first.json.data.id);
  // what reached the database: the form's fields, never the page id inside p
  const p = JSON.parse(db.calls.find((c) => c.fn === "submit").params[2]);
  assert.ok(!("submission" in p));
  assert.deepEqual(p.attachments, [up.json.data.id]);
});

test("send: validation before the database -- unknown fields, more than 3 files, bad ids, no consent", async () => {
  const s = sub();
  const base = { submission: s, kind: "ricordo", type: "ricordo", text: "Un ricordo", consent: CONSENT };
  for (const [what, body] of [
    ["unknown field", { ...base, ip: "1.2.3.4" }],
    ["four attachments", { ...base, kind: "materiale", mode: "caricamento", rights: "autore", email: "a@b.it", attachments: [randomUUID(), randomUUID(), randomUUID(), randomUUID()] }],
    ["attachment not an id", { ...base, kind: "materiale", mode: "caricamento", rights: "autore", email: "a@b.it", attachments: ["../../etc/passwd"] }],
    ["no consent", { ...base, consent: { privacy: false, version: "x" } }],
    ["bad link", { ...base, link: "javascript:alert(1)" }],
    ["bad page id", { ...base, submission: "x" }],
  ]) {
    const r = await send(body);
    assert.equal(r.status, 400, what);
    assert.equal(r.db.calls.length, 0, `${what}: no database call`);
  }
});

test("send: the database's answers", async () => {
  const body = { submission: sub(), kind: "ricordo", type: null, text: "Un ricordo", consent: CONSENT };
  for (const [dbStatus, status, code] of [["invalid", 400, "bad_request"], ["rate_limited", 429, "rate_limited"], ["suspended", 503, "disabled"]]) {
    const r = await send(body, { db: fakeDb({ submitStatus: dbStatus }) });
    assert.equal(r.status, status, dbStatus);
    assert.equal(r.json.error.code, code);
  }
});

test("routes: POST only; unknown paths 404; the feature, the database and the bucket all required", async () => {
  assert.equal((await api("/api/contributions", { method: "GET" })).status, 405);
  assert.equal((await api("/api/contributions/other", { body: "{}" })).status, 404);
  const off = await send({ submission: sub(), kind: "ricordo", text: "x", consent: CONSENT }, { env: { ...ENV(fakeBucket()), MV_FEATURES: "" } });
  assert.equal(off.status, 503);
  const noBucket = await send({ submission: sub(), kind: "ricordo", text: "x", consent: CONSENT }, { env: { ...ENV(fakeBucket()), CONTRIBUTIONS_FILES: undefined } });
  assert.equal(noBucket.status, 503);
});

test("config: the namespace is required with the feature, refused in preview, and must be a KV namespace", () => {
  const bucket = fakeBucket();
  assert.equal(loadConfig(ENV(bucket)).valid, true);
  assert.ok(loadConfig({ ...ENV(bucket), CONTRIBUTIONS_FILES: undefined }).problems.includes("contributions_storage_missing"));
  assert.ok(loadConfig({ ...ENV(bucket), CONTRIBUTIONS_FILES: { put: 1 } }).problems.includes("contributions_storage_invalid"));
  assert.ok(loadConfig({ ...ENV(bucket), CONTRIBUTIONS_FILES: "a-namespace-id" }).problems.includes("contributions_storage_invalid"));
  assert.ok(loadConfig({ MV_ENV: "preview", CONTRIBUTIONS_FILES: bucket }).problems.includes("contributions_storage_not_allowed"));
  // the bucket is never in a JSON dump of the configuration
  const c = loadConfig(ENV(bucket));
  assert.ok(!JSON.stringify(c).includes("put"));
  assert.equal(c.storage.contributions, bucket);
});

test("isolation: a staging deployment only on its alias, with its own namespace; production and preview never get staging's", () => {
  const stagingStore = fakeBucket();
  const staging = { MV_ENV: "staging", MV_STAGING_HOST: "duomo-2026.mv-duomo.pages.dev", MV_FEATURES: "contributions", HYPERDRIVE_CONTRIBUTIONS: { ...BINDING, user: "opaque-proxy-user", host: "0123abcd.hyperdrive.local" }, CONTRIBUTIONS_FILES: stagingStore };
  const ok = loadConfig(staging, { host: "duomo-2026.mv-duomo.pages.dev" });
  assert.equal(ok.valid, true, ok.problems.join(","));
  assert.equal(ok.storage.contributions, stagingStore);
  // another host (a hash URL, another branch): no store handed out
  const other = loadConfig(staging, { host: "lab-facciata.mv-duomo.pages.dev" });
  assert.equal(other.valid, false);
  assert.equal(other.storage.contributions, null);
  // previews of other branches: any namespace refused
  assert.ok(loadConfig({ MV_ENV: "preview", CONTRIBUTIONS_FILES: stagingStore }).problems.includes("contributions_storage_not_allowed"));
  // the namespace in the configuration never shows in a dump
  assert.ok(!JSON.stringify(ok).includes("put"));
});
