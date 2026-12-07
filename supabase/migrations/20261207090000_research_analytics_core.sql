-- Milano Visibile — Research Analytics V1: daily counters
-- (docs/research-analytics-proposal.md, approved 7 December 2026).
--
-- What it stores:
--   research_analytics.settings      environment marker + administrative
--                                    switch + the daily key budget (one row,
--                                    owner only)
--   research_analytics.daily_counts  one row per day x taxonomy version x
--                                    event x key: how many times, and for
--                                    section_time the active seconds summed
--
-- The Worker validates every event against the taxonomy (the page's
-- js/analytics.js, mirrored in backend/modules/research-analytics/
-- taxonomy.js), folds the batch into (event, key) rows and calls record()
-- once. record() adds them to today's counters in one statement. Nothing
-- else is kept: no raw event, no row per visit, no time of day, no
-- identifier, no IP or user agent. The day is the one in Europe/Rome
-- (daylight saving included), decided here, never by the browser.
--
-- The key budget: values outside closed lists (identifiers of public
-- things, hosts) could be invented by anyone posting fake events. Once a
-- day has max_keys_per_day rows, a key not seen yet that day is counted
-- under 'overflow' instead of creating a row. A soft bound (the count is
-- read before the insert, concurrent batches may pass it by a few rows):
-- it protects the space, it is not a limit anyone relies on exactly.
--
-- Not here, on purpose: a synthetic flag (staging is its own database and
-- the marker keeps every environment apart; after a test its counters are
-- simply deleted), per-minute limits, idempotency (a batch sent twice
-- counts twice: an error that aggregate statistics tolerate), a retention
-- job (only aggregates).

begin;

alter role mv_research_analytics_backend connection limit 6;

set local role mv_research_analytics_owner;

create table research_analytics.settings (
  singleton boolean primary key check (singleton),
  environment text not null check (environment in ('development', 'staging', 'production')),
  operations_enabled boolean not null,
  max_keys_per_day integer not null default 3000 check (max_keys_per_day between 10 and 100000)
);

create table research_analytics.daily_counts (
  day date not null,
  v text not null check (v ~ '^[0-9]{1,3}\.[0-9]{1,3}$'),
  name text not null check (name ~ '^[a-z][a-z_]{1,39}$'),
  key text not null check (char_length(key) <= 200 and key ~ '^[a-z0-9_=;./+-]*$'),
  n bigint not null check (n >= 0),
  seconds bigint not null default 0 check (seconds >= 0),
  primary key (day, v, name, key)
);

do $$
declare t text;
begin
  foreach t in array array['settings', 'daily_counts'] loop
    execute format('alter table research_analytics.%I enable row level security', t);
    execute format('alter table research_analytics.%I force row level security', t);
    execute format('create policy owner_all on research_analytics.%I for all to mv_research_analytics_owner using (true) with check (true)', t);
    execute format('revoke all on research_analytics.%I from public', t);
  end loop;
end
$$;

-- -------------------------------------------- the checks, run first

create function research_analytics.blocked(p_env text)
returns text language plpgsql stable security invoker set search_path = '' as $$
declare
  s research_analytics.settings;
begin
  -- who logged in, decided here: never a parameter, never current_user
  if session_user is distinct from 'mv_research_analytics_backend'::name then
    return 'wrong_identity';
  end if;
  select * into s from research_analytics.settings where singleton;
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

-- connectivity, now with the identity check (as the other modules)
create or replace function research_analytics.ping()
returns text language sql stable security invoker set search_path = '' as $$
  select case when session_user = 'mv_research_analytics_backend'::name then 'ok' else 'wrong_identity' end
$$;

-- ------------------------------------------------ the only application function

-- A batch already validated and folded by the Worker:
--   p_v     the taxonomy version, e.g. '1.0'
--   p_rows  [{ "name": "section_view", "key": "section=poesia", "n": 2, "seconds": 0 }, ...]
-- Added to today's counters in one statement. A malformed batch changes
-- nothing ('invalid').
create function research_analytics.record(p_env text, p_v text, p_rows jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_block text := research_analytics.blocked(p_env);
  v_day date := (now() at time zone 'Europe/Rome')::date;
  v_max integer;
  v_keys integer;
  v_rows integer;
begin
  if v_block is not null then
    return jsonb_build_object('status', v_block);
  end if;
  if p_v is null or p_v !~ '^[0-9]{1,3}\.[0-9]{1,3}$'
     or p_rows is null or jsonb_typeof(p_rows) <> 'array'
     or jsonb_array_length(p_rows) not between 1 and 300 then
    return jsonb_build_object('status', 'invalid');
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_rows) e
     where jsonb_typeof(e) <> 'object'
        or jsonb_typeof(e -> 'name') is distinct from 'string'
        or jsonb_typeof(e -> 'key') is distinct from 'string'
        or jsonb_typeof(e -> 'n') is distinct from 'number'
        or jsonb_typeof(e -> 'seconds') is distinct from 'number'
        or (e ->> 'name') !~ '^[a-z][a-z_]{1,39}$'
        or char_length(e ->> 'key') > 200 or (e ->> 'key') !~ '^[a-z0-9_=;./+-]*$'
        -- patterns only (no cast here: SQL does not promise the order of an OR)
        or (e ->> 'n') !~ '^([1-9][0-9]{0,2}|1000)$'   -- 1 to 1000
        or (e ->> 'seconds') !~ '^[0-9]{1,7}$'          -- 0 to 9999999
  ) then
    return jsonb_build_object('status', 'invalid');
  end if;

  select max_keys_per_day into v_max from research_analytics.settings where singleton;
  select count(*) into v_keys from research_analytics.daily_counts where day = v_day;

  with rows as (
    select e ->> 'name' as name, e ->> 'key' as key, (e ->> 'n')::bigint as n, (e ->> 'seconds')::bigint as seconds
      from jsonb_array_elements(p_rows) e
  ), budgeted as (
    -- over the day's key budget, a key not seen yet today goes to 'overflow'
    select r.name,
           case when v_keys >= v_max and not exists (
                  select 1 from research_analytics.daily_counts d
                   where d.day = v_day and d.v = p_v and d.name = r.name and d.key = r.key)
                then 'overflow' else r.key end as key,
           r.n, r.seconds
      from rows r
  ), folded as (
    select b.name, b.key, sum(b.n)::bigint as n, sum(b.seconds)::bigint as seconds
      from budgeted b group by b.name, b.key
  )
  insert into research_analytics.daily_counts as d (day, v, name, key, n, seconds)
  select v_day, p_v, f.name, f.key, f.n, f.seconds from folded f
   order by f.name, f.key -- one order for every batch: no deadlock between them
  on conflict (day, v, name, key) do update
    set n = d.n + excluded.n, seconds = d.seconds + excluded.seconds;
  get diagnostics v_rows = row_count;
  return jsonb_build_object('status', 'recorded', 'rows', v_rows);
end
$$;

-- ------------------------------------------------ export (owner only)

-- What the CSV export reads (Supabase SQL editor: run, then "Download CSV"):
--   select * from research_analytics.export where day between '2027-01-01' and '2027-01-31';
create view research_analytics.export as
  select day, v as taxonomy_version, name as event, key, n as count, seconds as active_seconds
    from research_analytics.daily_counts
   order by day, name, key;

reset role;

revoke all on function research_analytics.blocked(text) from public;
revoke all on function research_analytics.record(text, text, jsonb) from public;
revoke all on research_analytics.export from public;
grant execute on function research_analytics.record(text, text, jsonb) to mv_research_analytics_backend;
grant execute on function research_analytics.ping() to mv_research_analytics_backend;

commit;
