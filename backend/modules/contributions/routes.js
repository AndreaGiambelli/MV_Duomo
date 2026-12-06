// Contributions V1 (docs/backend-contributions-proposal.md): a contact form
// with attachments.
//
//   POST /api/contributions/files?submission=<page id>
//        body: the file itself (one per request, at most 10 MiB)
//        -> { id }   the attachment, kept privately in Workers KV (EU
//                    jurisdiction) under files/<id>
//   POST /api/contributions
//        { submission, kind, mode?, rights?, type?, text?, period?, author?,
//          link?, name?, email?, attachments?: [id], consent }
//        -> { id, outcome: "created" | "duplicate" }
//
// The database is the source of truth; KV only holds bytes. KV is eventually
// consistent, so this code never asks it whether a file exists, and never
// reads from it at all: no route serves a file back.
//   1. the file is read whole (Content-Length declared, at most 10 MiB,
//      nothing more, nothing less: an interrupted upload registers nothing)
//      and its format decided from its first bytes (format.js);
//   2. register_file: the database takes its place in the limits -- files per
//      page, bytes per hour, bytes in total -- BEFORE anything is written,
//      and gives a new id (never one the browser chose);
//   3. the bytes are written to KV under files/<id>: a fresh key, so nothing
//      already stored can be overwritten;
//   4. confirm_file: the database marks the file stored. Only now can a
//      contribution attach it.
// A failure between 2 and 4 (KV down, a quota reached, the connection gone)
// leaves a row never confirmed: an orphan, never attachable, removed with
// its object (if any) by the administrative cleanup. Sending is idempotent
// per page (submission).
//
// The future admin notification (pre-launch B13) goes where "created" is
// returned, and only there: a retry gets "duplicate" and sends nothing.
// The future dashboard reads a file only after finding its row attached in
// the database: a deleted file is gone for the application even while a KV
// cache may still hold a copy.

import { ApiError, allowMethods, json, readJson } from "../../shared/http.js";
import * as v from "../../shared/validate.js";
import { featureEnabled } from "../../shared/config.js";
import { createModuleDatabase } from "../../shared/postgres.js";
import { log } from "../../shared/log.js";
import { manifest } from "./manifest.js";
import { detectFormat } from "./format.js";

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // as the database and the page
export const MAX_FILES = 3;
const SUBMISSION = /^[A-Za-z0-9_-]{22}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const BLOCKED = ["wrong_identity", "environment_missing", "environment_mismatch", "suspended"];
export const objectKey = (id) => `files/${id}`;

const CONTRIBUTION = v.object({
  submission: v.string({ min: 22, max: 22, pattern: SUBMISSION, trim: false }),
  kind: v.oneOf(["materiale", "ricordo"]),
  mode: v.optional(v.oneOf(["caricamento", "segnalazione"])),
  rights: v.optional(v.oneOf(["autore", "permesso", "possesso", "non-so"])),
  type: v.optional(v.oneOf(["ricordo", "testimonianza", "correzione", "commento", "altro"])),
  text: v.optional(v.string({ max: 5000 })),
  period: v.optional(v.string({ max: 200 })),
  author: v.optional(v.string({ max: 300 })),
  link: v.optional(v.string({ max: 500, pattern: /^https?:\/\/\S+$/ })),
  name: v.optional(v.string({ max: 200 })),
  email: v.optional(v.string({ max: 320, pattern: EMAIL })),
  attachments: v.optional(v.array(v.string({ min: 36, max: 36, pattern: UUID, trim: false }), { max: MAX_FILES })),
  consent: v.object({ privacy: v.literal(true), version: v.string({ min: 1, max: 40, pattern: /^[a-z0-9.-]+$/ }) }),
});

export async function handleContributions(context, { openDatabase, storage: storageOverride } = {}) {
  const { request, data } = context;
  const config = data.config;
  const action = new URL(request.url).pathname.replace(/^\/api\/contributions\/?/, "");
  if (!["", "files"].includes(action)) throw new ApiError(404, "not_found");
  allowMethods(request, ["POST"]);
  if (!featureEnabled(config, manifest.feature)) throw new ApiError(503, "disabled");

  const store = storageOverride || config.storage.contributions;
  const db = openDatabase
    ? openDatabase()
    : createModuleDatabase(config.databases.contributions, { module: "contributions", allow: manifest.functions });
  const call = async (fn, params) => {
    const r = await db.call(fn, [config.environment, ...params], { requestId: data.requestId, waitUntil: context.waitUntil });
    if (r && BLOCKED.includes(r.status)) {
      log("error", "contributions_blocked", { requestId: data.requestId, code: r.status });
      throw new ApiError(503, "disabled");
    }
    return r;
  };

  if (action === "files") return uploadFile(request, { call, store, requestId: data.requestId });
  return submitContribution(request, { call });
}

// --------------------------------------------------------------- a file

async function uploadFile(request, { call, store, requestId }) {
  const submission = new URL(request.url).searchParams.get("submission") || "";
  if (!SUBMISSION.test(submission)) throw new ApiError(400, "bad_request", { field: "submission" });
  const declared = Number(request.headers.get("Content-Length"));
  if (!Number.isInteger(declared) || declared < 1) throw new ApiError(400, "bad_request", { field: "length" });
  if (declared > MAX_FILE_BYTES) throw new ApiError(413, "payload_too_large");
  const bytes = await readExactly(request, declared);
  const contentType = detectFormat(bytes);
  if (!contentType) throw new ApiError(415, "unsupported_file");

  const r = await call("register_file", [submission, contentType, bytes.byteLength]);
  switch (r && r.status) {
    case "registered":
      break;
    case "too_many_files":
      throw new ApiError(400, "bad_request", { field: "files" });
    case "already_sent":
      throw new ApiError(400, "bad_request", { field: "submission" });
    case "rate_limited":
      throw new ApiError(429, "rate_limited", { headers: { "Retry-After": "600" } });
    case "storage_full":
      throw new ApiError(507, "storage_full");
    case "invalid":
      throw new ApiError(400, "bad_request");
    default:
      throw new ApiError(502, "upstream_unavailable");
  }
  try {
    // the original, untouched; private; under the new id's key. No
    // metadata: the format lives in the database (files.content_type)
    await store.put(objectKey(r.id), bytes);
  } catch {
    // KV down or a KV quota reached: the row stays unconfirmed, an orphan
    log("error", "storage_put_failed", { requestId });
    throw new ApiError(503, "upstream_unavailable");
  }
  const confirmed = await call("confirm_file", [submission, r.id]);
  if (!confirmed || confirmed.status !== "stored") throw new ApiError(502, "upstream_unavailable");
  return json(200, { ok: true, data: { id: r.id } });
}

// the body, exactly as long as declared and no longer than allowed:
// anything else (an interrupted upload included) is refused before any write
async function readExactly(request, declared) {
  if (!request.body) throw new ApiError(400, "bad_request", { field: "length" });
  const reader = request.body.getReader();
  const bytes = new Uint8Array(declared);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > declared) {
        await reader.cancel();
        throw new ApiError(413, "payload_too_large");
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(400, "bad_request", { field: "length" });
  }
  if (size !== declared) throw new ApiError(400, "bad_request", { field: "length" });
  return bytes;
}

// ------------------------------------------------------- a contribution

async function submitContribution(request, { call }) {
  const body = v.check(CONTRIBUTION, await readJson(request));
  const { submission, ...contribution } = body;
  // the database attaches confirmed files of this page only
  const r = await call("submit", [submission, JSON.stringify({ ...contribution, attachments: contribution.attachments || [] })]);
  switch (r && r.status) {
    case "created":
    case "duplicate":
      // B13 (launch preparation): the admin notification goes here, on
      // "created" only, after the response (waitUntil), errors ignored
      return json(200, { ok: true, data: { id: r.id, outcome: r.status } });
    case "invalid":
      throw new ApiError(400, "bad_request", r.field ? { field: r.field } : {});
    case "rate_limited":
      throw new ApiError(429, "rate_limited", { headers: { "Retry-After": "60" } });
    default:
      throw new ApiError(502, "upstream_unavailable");
  }
}
