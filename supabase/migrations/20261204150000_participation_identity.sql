-- Milano Visibile — the poll's database checks WHO is calling (module
-- participation).
--
-- Why: a Worker can't verify the role it connects as. Behind Hyperdrive the
-- binding's user, password and host are the PROXY's (Hyperdrive's), not the
-- origin database's: the first remote connectivity test (4 December 2026)
-- found a binding user that is not mv_participation_backend. The identity
-- of the database login is therefore checked here, by PostgreSQL itself,
-- the only party that knows it.
--
-- How: every application entry point of the module answers only to a
-- session logged in as mv_participation_backend.
--   * session_user, not current_user: inside a SECURITY DEFINER function
--     current_user is the function's owner; session_user is the login,
--     and SET ROLE does not change it (only SET SESSION AUTHORIZATION does,
--     which needs a superuser: not postgres on Supabase, hosted or local).
--   * the expected role is written here, never passed by the caller.
--   * first of all: before the environment marker and the administrative
--     switch, so a wrong login never learns "suspended" or anything else.
--     Answer: {"status": "wrong_identity"}; nothing read, written, counted.
--   * entry points: poll_state and cast_vote (through participation.blocked,
--     which they already call first) and ping ('wrong_identity' instead of
--     'ok').
--   * not the administrative paths: aggregate_expired (retention) and the
--     synthetic-data trigger stay for the owner / the platform's postgres.
--
-- What does not change: owners, grants (CREATE OR REPLACE keeps the owner
-- and the privileges), the empty search_path, the revocations, the
-- signatures (old and new deployments call the same functions), the data,
-- the marker and operations_enabled. One transaction: all or nothing.

begin;

set local role mv_participation_owner;

create or replace function participation.blocked(p_env text)
returns text language plpgsql stable security invoker set search_path = '' as $$
declare
  s participation.settings;
begin
  -- who logged in, decided here: never a parameter, never current_user
  if session_user is distinct from 'mv_participation_backend'::name then
    return 'wrong_identity';
  end if;
  select * into s from participation.settings where singleton;
  if not found then
    return 'environment_missing';
  end if;
  if p_env is null or s.environment <> p_env then
    return 'environment_mismatch';
  end if;
  if not s.operations_enabled then
    return 'suspended';
  end if;
  return null;
end
$$;

create or replace function participation.ping()
returns text language sql stable security invoker set search_path = '' as $$
  select case when session_user = 'mv_participation_backend'::name then 'ok' else 'wrong_identity' end
$$;

reset role;

commit;
