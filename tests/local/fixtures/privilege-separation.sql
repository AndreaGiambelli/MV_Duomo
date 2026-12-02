-- TEST FIXTURE — applied and dropped by tests/local/supabase-local.test.js,
-- never a migration. Shows the separation of privileges the recommended
-- architecture relies on (docs/backend-security.md):
--   * a module schema owned by a NOLOGIN role (the owner needs CREATE on
--     the schema of the functions it owns: so the functions live in the
--     module's schema, not in a shared one);
--   * application data in that schema, row level security forced;
--   * one function that reads it, SECURITY DEFINER, owned by that role,
--     search_path fixed (the owner is not postgres, which has BYPASSRLS);
--   * a dedicated LOGIN role for the backend that may execute that function
--     and nothing else: no table, no other function, not even api.ping;
--   * nothing for anon, authenticated or PUBLIC, and the schema is not
--     exposed by the Data API.
-- The backend role's password is set by the test (random, per run).

create role mv_fixture_owner nologin;
create role mv_fixture_backend login noinherit;
grant mv_fixture_owner to postgres; -- lets postgres create objects for it

create schema mv_fixture_module authorization mv_fixture_owner;
revoke all on schema mv_fixture_module from public;

create table mv_fixture_module.records (
  id bigint generated always as identity primary key,
  value text not null
);
alter table mv_fixture_module.records owner to mv_fixture_owner;
alter table mv_fixture_module.records enable row level security;
alter table mv_fixture_module.records force row level security;
create policy owner_reads on mv_fixture_module.records for select to mv_fixture_owner using (true);
create policy owner_writes on mv_fixture_module.records for insert to mv_fixture_owner with check (true);
set role mv_fixture_owner;
insert into mv_fixture_module.records (value) values ('fixture-private-value');
reset role;

create function mv_fixture_module.read_first()
returns text language sql stable security definer set search_path = '' as $$
  select value from mv_fixture_module.records order by id limit 1
$$;
alter function mv_fixture_module.read_first() owner to mv_fixture_owner;
revoke all on function mv_fixture_module.read_first() from public;

-- the backend: the schema's name and that one function, nothing more
grant usage on schema mv_fixture_module to mv_fixture_backend;
grant execute on function mv_fixture_module.read_first() to mv_fixture_backend;
