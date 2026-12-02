// GET /api/health -- the Pages Functions are running.
//
// Deliberately says nothing else: no environment, version, configuration,
// feature switches or database state. Answers the same everywhere, so it
// can be checked on a preview or in production without revealing anything.

import { allowMethods, ok } from "../../backend/shared/http.js";

export function onRequest({ request }) {
  allowMethods(request, ["GET", "HEAD"]);
  return ok({ status: "ok" }, { head: request.method === "HEAD" });
}
