-- Milano Visibile — backend foundations: deny by default.
--
-- Stores no data. Sets the rules every module migration builds on
-- (docs/backend-security.md):
--   * schema "api": functions only, and the only schema the Data API should
--     expose. The backend calls them with the publishable key (role anon);
--     each function is granted explicitly, one by one, and checks again
--     what it receives.
--   * tables: in private schemas (one per module, added with the module),
--     never exposed, row level security enabled and forced.
--   * no automatic privileges for anon or authenticated, anywhere. The
--     hosted project already has automatic API grants off; this makes the
--     rule part of the schema, for local and future projects too.
--
-- Local only for now: not applied to any remote project.

begin;

create schema if not exists api;
comment on schema api is
  'Functions called by the Milano Visibile backend. Only schema exposed by the Data API. No tables.';

revoke all on schema api from public;
-- needed to call the functions granted below; grants nothing by itself
grant usage on schema api to anon;

-- functions created from now on are executable by nobody until granted
alter default privileges revoke execute on functions from public;
alter default privileges in schema api revoke execute on functions from anon, authenticated;

-- tables, sequences and functions created in public: no automatic grants
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;

-- connectivity check for tests and manual checks: a constant, reads nothing
create or replace function api.ping()
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select 'ok'::text
$$;

revoke all on function api.ping() from public;
grant execute on function api.ping() to anon;

comment on function api.ping() is 'Connectivity check: returns ''ok''. Reads nothing.';

commit;
