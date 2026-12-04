// The poll's API (docs/backend-poll-api.md):
//
//   GET  /api/participation/poll     state, choices, whether this browser
//                                    has voted (cookie), results if it has
//                                    or if the poll is closed. Never sets
//                                    a cookie.
//   POST /api/participation/vote     { choice, submission, verification? }
//                                    one vote; sets the cookie when the
//                                    browser had none. Idempotent per
//                                    submission id and per cookie.
//   GET  /api/participation/results  aggregated results, public: the same
//                                    for everyone, cookie or not.
//
// One database call per request (one Hyperdrive query). Everything not
// listed here is a JSON 404. The feature switch, the binding and the
// module's settings must all be valid, or every route answers "disabled".

import { ApiError, allowMethods, json, ok, readJson } from "../../shared/http.js";
import * as v from "../../shared/validate.js";
import { featureEnabled } from "../../shared/config.js";
import { createModuleDatabase } from "../../shared/postgres.js";
import { log } from "../../shared/log.js";
import { manifest, CHOICES } from "./manifest.js";
import { readSettings } from "./settings.js";
import { verifyHuman } from "./botcheck.js";
import { readToken, tokenForSubmission, dedupeKey, byteaParam, cookieSeconds, voteCookie, SUBMISSION } from "./dedupe.js";

const VOTE = v.object({
  choice: v.oneOf(CHOICES),
  submission: v.string({ min: 22, max: 22, pattern: SUBMISSION, trim: false }),
  verification: v.optional(v.string({ max: 2048, trim: false })),
});
const MAX_VOTE_BYTES = 4096;
// the database refused to work for this deployment: not logged in as the
// module's role (checked first, by PostgreSQL), wrong or undeclared
// environment, or the administrative switch is off
const BLOCKED = ["wrong_identity", "environment_missing", "environment_mismatch", "suspended"];

// what the API says about the poll: never a key, a row or a database detail
function pollView(r) {
  return {
    poll: { state: r.state, choices: r.choices },
    participation: { voted: Boolean(r.vote), vote: r.vote || null },
    results: r.results || null,
  };
}

export async function handleParticipation(context, { openDatabase, fetchImpl } = {}) {
  const { request, env, data } = context;
  const config = data.config;
  const action = new URL(request.url).pathname.replace(/^\/api\/participation\/?/, "");
  if (!["poll", "vote", "results"].includes(action)) throw new ApiError(404, "not_found");

  if (!featureEnabled(config, manifest.feature)) throw new ApiError(503, "disabled");
  const settings = readSettings(env, config.environment);
  if (!settings.valid) {
    log("error", "participation_misconfigured", { requestId: data.requestId, code: settings.problems[0] });
    throw new ApiError(503, "disabled");
  }
  const db = openDatabase
    ? openDatabase()
    : createModuleDatabase(config.databases.participation, { module: "participation", allow: manifest.functions });
  // every call carries the environment this deployment expects; the
  // database checks it against its own protected marker before touching
  // any poll data (migration 20261204090000_participation_environment)
  const call = async (fn, params) => {
    const r = await db.call(fn, [config.environment, ...params], { requestId: data.requestId, waitUntil: context.waitUntil });
    if (r && BLOCKED.includes(r.status)) {
      log("error", "participation_blocked", { requestId: data.requestId, code: r.status });
      throw new ApiError(503, "disabled");
    }
    return r;
  };
  const { pollId, pepper } = settings;

  if (action === "poll") {
    allowMethods(request, ["GET"]);
    const token = readToken(request);
    const key = token ? byteaParam(await dedupeKey(pepper, pollId, token)) : null;
    const r = await call("poll_state", [pollId, key, false]);
    if (!r || !r.found) throw new ApiError(404, "not_found");
    return ok(pollView(r));
  }

  if (action === "results") {
    allowMethods(request, ["GET"]);
    const r = await call("poll_state", [pollId, null, true]);
    if (!r || !r.found) throw new ApiError(404, "not_found");
    return ok({ poll: { state: r.state }, results: r.results });
  }

  // vote
  allowMethods(request, ["POST"]);
  const body = v.check(VOTE, await readJson(request, MAX_VOTE_BYTES));
  await verifyHuman(settings.bot, body.verification, { fetchImpl });
  const cookieToken = readToken(request);
  const token = cookieToken || (await tokenForSubmission(pepper, pollId, body.submission));
  const key = byteaParam(await dedupeKey(pepper, pollId, token));
  const r = await call("cast_vote", [pollId, body.choice, key]);

  switch (r && r.status) {
    case "accepted":
    case "duplicate":
      break;
    case "not_found":
      throw new ApiError(404, "not_found");
    case "closed":
      throw new ApiError(409, "poll_closed");
    // not open yet: a state of its own, so the page can say it will open
    case "not_open":
      throw new ApiError(409, "poll_not_open");
    case "invalid_choice":
      throw new ApiError(400, "bad_request", { field: "choice" });
    case "rate_limited":
      throw new ApiError(429, "rate_limited", { headers: { "Retry-After": "60" } });
    default:
      throw new ApiError(502, "upstream_unavailable");
  }
  // a duplicate with a cookie: this browser had voted before. Without a
  // cookie it can only be the same submission again (a retry, a double
  // click): for the visitor, their vote went through.
  const outcome = r.status === "duplicate" && cookieToken ? "already_voted" : "accepted";
  const headers = {};
  if (!cookieToken) {
    const secure = new URL(request.url).protocol === "https:" || config.environment === "production";
    headers["Set-Cookie"] = voteCookie(token, { maxAge: cookieSeconds(r.closes_at), secure });
  }
  return json(200, {
    ok: true,
    data: {
      outcome,
      poll: { state: "open" },
      participation: { voted: true, vote: r.vote },
      results: r.results,
    },
  }, headers);
}
