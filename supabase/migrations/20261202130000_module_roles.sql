-- Milano Visibile — one schema and two roles per backend module.
--
-- For each module (participation, contributions, research_analytics):
--   <module>                 private schema, owned by the owner role, never
--                            exposed by the Data API
--   mv_<module>_owner        NOLOGIN: owns the schema, its tables and its
--                            functions (SECURITY DEFINER functions, when a
--                            module needs them, run as this role, never as
--                            postgres, which has BYPASSRLS)
--   mv_<module>_backend      LOGIN, for the backend through Hyperdrive:
--                            USAGE on its schema, EXECUTE on the functions
--                            granted one by one; nothing else. NOINHERIT, no
--                            BYPASSRLS, its own connection limit, short
--                            timeouts, empty search_path (every reference
--                            must be schema-qualified).
--
-- No password here: the backend roles are created without one, so nobody
-- can log in until provisioning sets it (docs/backend-hyperdrive-setup.md).
-- No table yet: each module adds its own in a later migration.
--
-- Connection limits (Supabase Free: 60 connections in all, some kept by the
-- platform): participation 6, contributions 4, research_analytics 4. A burst
-- of analytics traffic cannot take the connections of the other modules.

begin;

-- ---------------------------------------------------------------- roles
create role mv_participation_owner nologin noinherit;
create role mv_contributions_owner nologin noinherit;
create role mv_research_analytics_owner nologin noinherit;

create role mv_participation_backend login noinherit nobypassrls nocreatedb nocreaterole noreplication connection limit 6;
create role mv_contributions_backend login noinherit nobypassrls nocreatedb nocreaterole noreplication connection limit 4;
create role mv_research_analytics_backend login noinherit nobypassrls nocreatedb nocreaterole noreplication connection limit 4;

alter role mv_participation_backend set search_path = '';
alter role mv_contributions_backend set search_path = '';
alter role mv_research_analytics_backend set search_path = '';
alter role mv_participation_backend set statement_timeout = '5s';
alter role mv_contributions_backend set statement_timeout = '5s';
alter role mv_research_analytics_backend set statement_timeout = '3s';
alter role mv_participation_backend set idle_in_transaction_session_timeout = '10s';
alter role mv_contributions_backend set idle_in_transaction_session_timeout = '10s';
alter role mv_research_analytics_backend set idle_in_transaction_session_timeout = '10s';

-- the migrations (run as postgres) create objects on the owners' behalf
grant mv_participation_owner to postgres;
grant mv_contributions_owner to postgres;
grant mv_research_analytics_owner to postgres;

-- -------------------------------------------------------------- schemas
create schema participation authorization mv_participation_owner;
create schema contributions authorization mv_contributions_owner;
create schema research_analytics authorization mv_research_analytics_owner;

revoke all on schema participation from public;
revoke all on schema contributions from public;
revoke all on schema research_analytics from public;

grant usage on schema participation to mv_participation_backend;
grant usage on schema contributions to mv_contributions_backend;
grant usage on schema research_analytics to mv_research_analytics_backend;

-- what each owner creates later: nothing for anyone until granted
alter default privileges for role mv_participation_owner revoke execute on functions from public;
alter default privileges for role mv_contributions_owner revoke execute on functions from public;
alter default privileges for role mv_research_analytics_owner revoke execute on functions from public;

-- ------------------------------------- connectivity checks (read nothing)
create function participation.ping() returns text language sql stable security invoker set search_path = '' as $$ select 'ok'::text $$;
create function contributions.ping() returns text language sql stable security invoker set search_path = '' as $$ select 'ok'::text $$;
create function research_analytics.ping() returns text language sql stable security invoker set search_path = '' as $$ select 'ok'::text $$;

alter function participation.ping() owner to mv_participation_owner;
alter function contributions.ping() owner to mv_contributions_owner;
alter function research_analytics.ping() owner to mv_research_analytics_owner;

revoke all on function participation.ping() from public;
revoke all on function contributions.ping() from public;
revoke all on function research_analytics.ping() from public;

grant execute on function participation.ping() to mv_participation_backend;
grant execute on function contributions.ping() to mv_contributions_backend;
grant execute on function research_analytics.ping() to mv_research_analytics_backend;

commit;
