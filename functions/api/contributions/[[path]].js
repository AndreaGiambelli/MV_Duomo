// /api/contributions and /api/contributions/files -- Contributions V1
// (backend/modules/contributions/routes.js). More specific than
// functions/api/[[path]].js, so Pages sends these here.

import { handleContributions } from "../../../backend/modules/contributions/routes.js";

export function onRequest(context) {
  return handleContributions(context);
}
