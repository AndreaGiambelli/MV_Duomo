-- Milano Visibile — backend foundations: deny by default.
--
-- Stores no data and exposes nothing. Rules every module builds on
-- (docs/backend-security.md):
--   * no shared "api" schema: the backend reaches the database through
--     Cloudflare Hyperdrive with one dedicated role per module, never
--     through the Data API, which exposes no application schema;
--   * what postgres creates from now on is closed to everyone until
--     granted explicitly; nothing of ours ever lives in "public".
--
-- History: the first version of this file (commit 3e2244a) created an "api"
-- schema and granted api.ping() to anon. The local tests showed that anyone
-- with the publishable key could call it, so the design changed before this
-- migration was applied anywhere but on local machines.

begin;

-- functions created from now on are executable by nobody until granted
alter default privileges revoke execute on functions from public;

-- tables, sequences and functions created in public: no automatic grants
-- to the Data API roles (the hosted project has automatic API grants off;
-- this makes it part of the schema, locally too)
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;

commit;
