// Any other /api/... address: a JSON 404 from the API itself, instead of
// falling through to the site's HTML 404 page. More specific routes
// (health.js, the modules' routes later) take precedence over this one.

import { ApiError } from "../../backend/shared/http.js";

export function onRequest() {
  throw new ApiError(404, "not_found");
}
