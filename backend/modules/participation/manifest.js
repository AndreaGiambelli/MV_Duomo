// The participation module: the poll of the article (#riaccendere).
// docs/backend-poll-api.md describes the API, docs/backend-poll-proposal.md
// the design, supabase/migrations/20261202160000_participation_poll.sql the
// data.
//
// Modules are independent: a module imports only backend/shared/, never
// another module. It reaches the database only through its own Hyperdrive
// binding, as its own role (mv_participation_backend), and calls only the
// functions listed here, in its own schema. It shares no table or key with
// the other modules.

// the answers, as js/participation-service.js and the migration define them
export const CHOICES = Object.freeze(["permanente", "occasioni", "no", "indeciso"]);

export const manifest = Object.freeze({
  feature: "participation", // MV_FEATURES switch (backend/shared/config.js)
  // database functions in the participation schema (ping: connectivity only)
  functions: Object.freeze(["ping", "poll_state", "cast_vote"]),
  routes: Object.freeze(["GET /api/participation/poll", "POST /api/participation/vote", "GET /api/participation/results"]),
});
