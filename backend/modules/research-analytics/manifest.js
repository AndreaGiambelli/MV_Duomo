// The research_analytics module: Research Analytics V1, daily counters
// (docs/research-analytics-proposal.md, docs/research-analytics.md).
//
// Modules are independent: a module imports only backend/shared/, never
// another module. It reaches the database only through its own Hyperdrive
// binding, as its own role (mv_<module>_backend), and calls only the
// functions listed here, in its own schema
// (createModuleDatabase(config.databases.<module>, { module, allow:
// manifest.functions })). It shares no table or key with the other modules.

export const manifest = Object.freeze({
  feature: "research_analytics", // MV_FEATURES switch (backend/shared/config.js)
  functions: Object.freeze(["ping", "record"]), // database functions in the module's schema
  routes: Object.freeze(["POST /api/analytics/events"]),
});
