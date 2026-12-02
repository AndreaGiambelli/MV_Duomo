// /api/participation/... -- the poll (backend/modules/participation/routes.js).
// More specific than functions/api/[[path]].js, so Pages sends these here.

import { handleParticipation } from "../../../backend/modules/participation/routes.js";

export function onRequest(context) {
  return handleParticipation(context);
}
