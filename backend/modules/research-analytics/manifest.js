// The research_analytics module: not implemented yet (backend foundations only).
// Its routes, its database functions and its feature switch are declared
// here so the shared layer can check them; docs/backend-architecture.md
// describes the module, supabase/proposals/ its draft schema.
//
// Modules are independent: a module imports only backend/shared/, never
// another module. It reaches the database only through its own Hyperdrive
// binding, as its own role (mv_<module>_backend), and calls only the
// functions listed here, in its own schema
// (createModuleDatabase(config.databases.<module>, { module, allow:
// manifest.functions })). It shares no table or key with the other modules.

export const manifest = Object.freeze({
  feature: "research_analytics", // MV_FEATURES switch (backend/shared/config.js)
  functions: Object.freeze(["ping"]), // database functions in the module's schema (ping: connectivity only)
  routes: Object.freeze([]), // under /api/, added with the module
});
