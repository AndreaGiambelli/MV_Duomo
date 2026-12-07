// /api/analytics/events -- Research Analytics V1
// (backend/modules/research-analytics/routes.js). More specific than
// functions/api/[[path]].js, so Pages sends it here.

import { handleAnalytics } from "../../../backend/modules/research-analytics/routes.js";

export function onRequest(context) {
  return handleAnalytics(context);
}
