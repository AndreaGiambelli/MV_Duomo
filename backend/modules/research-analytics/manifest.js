// The research_analytics module: not implemented yet (backend foundations only).
// Its routes, its database functions and its feature switch are declared
// here so the shared layer can check them; docs/backend-architecture.md
// describes the module, supabase/proposals/ its draft schema.
//
// Modules are independent: a module imports only backend/shared/, never
// another module, and calls only the database functions listed here
// (createSupabaseClient(..., { allow: manifest.rpc })). Its tables live in
// a schema of its own and share no key with the other modules.

export const manifest = Object.freeze({
  feature: "research_analytics", // MV_FEATURES switch (backend/shared/config.js)
  rpc: Object.freeze([]), // database functions in the "api" schema, prefix "analytics_"
  routes: Object.freeze([]), // under /api/, added with the module
});
