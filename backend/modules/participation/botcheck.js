// Protection from bots, configurable (PARTICIPATION_BOT_CHECK):
//
//   off        no check (default; the database's write cap still applies)
//   dev        local stand-in for Turnstile, MV_ENV=development only: the
//              token "dev-pass" passes, anything else fails. Lets the
//              failure path be tried without any external service. The
//              page sends it only with ?bot=dev / ?bot=fail on a local
//              address (js/participation-service.js).
//   turnstile  Cloudflare Turnstile: the token is checked with siteverify,
//              server to server, with TURNSTILE_SECRET_KEY. Prepared and
//              tested with a stand-in for fetch; not active anywhere, and
//              the published page loads no Turnstile script.
//
// The visitor's IP address is not sent to siteverify (remoteip is optional).

import { ApiError } from "../../shared/http.js";

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export async function verifyHuman(bot, token, { fetchImpl = globalThis.fetch } = {}) {
  if (bot.mode === "off") return;
  if (typeof token !== "string" || token.length === 0) throw new ApiError(403, "verification_failed");
  if (bot.mode === "dev") {
    if (token === "dev-pass") return;
    throw new ApiError(403, "verification_failed");
  }
  const form = new FormData();
  form.append("secret", bot.secret);
  form.append("response", token);
  let answer;
  try {
    const response = await fetchImpl(SITEVERIFY, { method: "POST", body: form, redirect: "manual", signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error("siteverify status");
    answer = await response.json();
  } catch {
    throw new ApiError(503, "upstream_unavailable");
  }
  if (!answer || answer.success !== true) throw new ApiError(403, "verification_failed");
}
