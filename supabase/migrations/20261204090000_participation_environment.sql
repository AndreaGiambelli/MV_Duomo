-- Milano Visibile — the poll's environment marker, administrative switch
-- and synthetic-data classification (module participation).
--
--   participation.settings   one row, written only by the module's owner
--                            (an administrative role, never the backend):
--     environment            development | staging | production. NO default:
--                            until provisioning declares it, the poll refuses
--                            to read or write anything.
--     operations_enabled     the administrative switch: false blocks every
--                            read and write of the poll, from any deployment
--                            (old previews included). Not the editorial
--                            closing of a poll (polls.closed).
--
-- A table, not a configuration parameter: SET / set_config can't change it,
-- the backend has no privilege on it, the Data API exposes nothing of it.
--
-- The backend now passes the environment it expects (MV_ENV) as the first
-- argument of poll_state and cast_vote. Inside the function, before any read
-- or write of poll data: no marker -> environment_missing; another
-- environment -> environment_mismatch; switch off -> suspended. Nothing is
-- read, written or counted in those cases. The previous signatures (without
-- the environment) are dropped: there is no way around the check.
--
-- Synthetic data, decided by the database, never by the request: in
-- development and staging every vote (and every aggregate) is synthetic,
-- whoever writes it; in production a synthetic row is refused. Aggregates
-- keep the flag (daily_totals.synthetic), so retention can be tested in
-- full on staging while production can only ever hold real data.
--
-- This is an extra guard against misconfiguration. It does not replace
-- separate credentials per environment.

begin;

set local role mv_participation_owner;

create table participation.settings (
  singleton boolean primary key check (singleton),
  environment text not null check (environment in ('development', 'staging', 'production')),
  operations_enabled boolean not null
);
alter table participation.settings enable row level security;
alter table participation.settings force row level security;
create policy owner_all on participation.settings for all to mv_participation_owner using (true) with check (true);
revoke all on participation.settings from public;

-- ------------------------------------------------ the check, run first

create function participation.blocked(p_env text)
returns text language plpgsql stable security invoker set search_path = '' as $$
declare
  s participation.settings;
begin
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

-- --------------------------------------------- synthetic classification

create function participation.classify_synthetic()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_env text;
begin
  select s.environment into v_env from participation.settings s where s.singleton;
  if v_env is null then
    raise exception 'participation: no environment declared' using errcode = 'MVE01';
  end if;
  if v_env = 'production' then
    if new.synthetic then
      raise exception 'participation: synthetic data is refused in production' using errcode = 'MVE02';
    end if;
  else
    new.synthetic := true;
  end if;
  return new;
end
$$;

create trigger classify_synthetic before insert or update on participation.votes
  for each row execute function participation.classify_synthetic();

alter table participation.daily_totals add column synthetic boolean not null default false;
alter table participation.daily_totals drop constraint daily_totals_pkey;
alter table participation.daily_totals add primary key (poll_id, day, choice, synthetic);
create trigger classify_synthetic before insert or update on participation.daily_totals
  for each row execute function participation.classify_synthetic();

-- ------------------------------- the backend's functions, with the check

drop function participation.poll_state(text, bytea, boolean);
drop function participation.cast_vote(text, text, bytea);

create function participation.poll_state(p_env text, p_poll text, p_key bytea, p_with_results boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_block text := participation.blocked(p_env);
  v_poll participation.polls;
  v_state text;
  v_vote text;
begin
  if v_block is not null then
    return jsonb_build_object('status', v_block);
  end if;
  select * into v_poll from participation.polls where id = p_poll;
  if not found then
    return jsonb_build_object('status', 'ok', 'found', false);
  end if;
  v_state := participation.state_of(v_poll);
  if p_key is not null then
    select v.choice into v_vote from participation.votes v where v.poll_id = p_poll and v.dedupe_key = p_key;
  end if;
  return jsonb_build_object(
    'status', 'ok',
    'found', true,
    'state', v_state,
    'choices', to_jsonb(v_poll.choices),
    'closes_at', floor(extract(epoch from v_poll.closes_at)),
    'vote', v_vote,
    'results', case
      when coalesce(p_with_results, false) or v_vote is not null or v_state = 'closed'
      then participation.results_of(p_poll, v_poll.choices)
    end
  );
end
$$;

create function participation.cast_vote(p_env text, p_poll text, p_choice text, p_key bytea)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_block text := participation.blocked(p_env);
  v_poll participation.polls;
  v_state text;
  v_vote text;
  v_minute timestamptz := date_trunc('minute', now());
  v_recent integer;
begin
  -- first of all: nothing is read, written or counted for the wrong database
  if v_block is not null then
    return jsonb_build_object('status', v_block);
  end if;
  if p_key is null or octet_length(p_key) <> 32 then
    return jsonb_build_object('status', 'invalid_key');
  end if;
  select * into v_poll from participation.polls where id = p_poll;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  v_state := participation.state_of(v_poll);
  if v_state <> 'open' then
    return jsonb_build_object('status', v_state);
  end if;

  select v.choice into v_vote from participation.votes v where v.poll_id = p_poll and v.dedupe_key = p_key;
  if v_vote is null then
    if p_choice is null or not (p_choice = any (v_poll.choices)) then
      return jsonb_build_object('status', 'invalid_choice');
    end if;
    select r.votes into v_recent from participation.vote_rate r where r.poll_id = p_poll and r.minute = v_minute;
    if coalesce(v_recent, 0) >= v_poll.max_votes_per_minute then
      return jsonb_build_object('status', 'rate_limited');
    end if;
    -- synthetic or not: decided by the trigger, from the environment
    insert into participation.votes (poll_id, dedupe_key, choice)
    values (p_poll, p_key, p_choice)
    on conflict (poll_id, dedupe_key) do nothing;
    if found then
      insert into participation.vote_rate as r (poll_id, minute, votes)
      values (p_poll, v_minute, 1)
      on conflict (poll_id, minute) do update set votes = r.votes + 1;
      delete from participation.vote_rate r where r.poll_id = p_poll and r.minute < v_minute - interval '1 hour';
      return jsonb_build_object(
        'status', 'accepted',
        'vote', p_choice,
        'closes_at', floor(extract(epoch from v_poll.closes_at)),
        'results', participation.results_of(p_poll, v_poll.choices)
      );
    end if;
    select v.choice into v_vote from participation.votes v where v.poll_id = p_poll and v.dedupe_key = p_key;
  end if;
  return jsonb_build_object(
    'status', 'duplicate',
    'vote', v_vote,
    'closes_at', floor(extract(epoch from v_poll.closes_at)),
    'results', participation.results_of(p_poll, v_poll.choices)
  );
end
$$;

-- ------------------------- retention: aggregates keep the synthetic flag

create or replace function participation.aggregate_expired(p_poll text, p_keep_days integer default 92)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_today date := (now() at time zone 'utc')::date;
  v_cutoff date;
  v_before jsonb;
  v_after jsonb;
  v_moved bigint;
  v_days bigint;
  v_env text;
begin
  if p_keep_days is null or p_keep_days < 91 then
    raise exception 'keep_days must be at least 91 (vote cookie: 90 days, cast_on: a day)';
  end if;
  select s.environment into v_env from participation.settings s where s.singleton;
  if v_env is null then
    raise exception 'no environment declared';
  end if;
  if not exists (select 1 from participation.polls where id = p_poll) then
    raise exception 'no such poll';
  end if;
  v_cutoff := v_today - p_keep_days;
  lock table participation.votes, participation.daily_totals in share row exclusive mode;

  v_before := participation.counts_of(p_poll);
  with gone as (
    delete from participation.votes v
     where v.poll_id = p_poll and v.cast_on <= v_cutoff
    returning v.cast_on, v.choice, v.synthetic
  ), grouped as (
    select cast_on as day, choice, synthetic, count(*)::integer as n from gone group by cast_on, choice, synthetic
  ), merged as (
    insert into participation.daily_totals as d (poll_id, day, choice, synthetic, votes)
    select p_poll, day, choice, synthetic, n from grouped
    on conflict (poll_id, day, choice, synthetic) do update set votes = d.votes + excluded.votes
    returning 1
  )
  select (select coalesce(sum(n), 0) from grouped), (select count(distinct day) from grouped)
    into v_moved, v_days
    from (select count(*) from merged) m;
  v_after := participation.counts_of(p_poll);

  if v_after is distinct from v_before then
    raise exception 'aggregation would change the results: nothing done';
  end if;
  return jsonb_build_object(
    'poll', p_poll,
    'environment', v_env,
    'cutoff_day', v_cutoff,
    'votes_aggregated', v_moved,
    'days_touched', v_days,
    'results_unchanged', true,
    'counts', v_after
  );
end
$$;

revoke all on function participation.blocked(text) from public;
revoke all on function participation.classify_synthetic() from public;
revoke all on function participation.poll_state(text, text, bytea, boolean) from public;
revoke all on function participation.cast_vote(text, text, text, bytea) from public;
revoke all on function participation.aggregate_expired(text, integer) from public;

reset role;

grant execute on function participation.poll_state(text, text, bytea, boolean) to mv_participation_backend;
grant execute on function participation.cast_vote(text, text, text, bytea) to mv_participation_backend;

commit;
