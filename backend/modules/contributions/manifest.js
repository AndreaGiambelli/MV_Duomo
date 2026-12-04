// The contributions module: V1 in progress (database functions done, routes
// not yet; docs/backend-contributions-proposal.md).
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
  feature: "contributions", // MV_FEATURES switch (backend/shared/config.js)
  functions: Object.freeze(["ping", "register_file", "confirm_file", "submit"]), // database functions in the module's schema
  routes: Object.freeze(["POST /api/contributions/files", "POST /api/contributions"]),
});
