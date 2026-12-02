-- Milano Visibile — the poll (module participation).
--
-- Tables, owned by mv_participation_owner, row level security forced, no
-- privilege for anyone else (the backend role included):
--   participation.polls       a poll: its choices, open/closed, optional
--                             opening and closing time, its write cap
--   participation.votes       one row per accepted vote: the choice, the
--                             day (UTC), and dedupe_key = HMAC-SHA256 of a
--                             random browser token with a server-side pepper
--                             (32 bytes, never the token itself). Nothing
--                             else: no IP, user agent, time of day, session,
--                             analytics id. synthetic marks local test votes
--                             (loaded by scripts/local-env/poll.sh, never by
--                             the backend).
--   participation.vote_rate   accepted votes per poll per minute: a global
--                             write cap, kept for one hour
--
-- What mv_participation_backend may do: EXECUTE two functions, nothing
-- else (plus ping from the previous migration).
--   participation.poll_state(poll, key, with_results)  state, choices, the
--       vote matching key (if any), aggregated results when asked, when the
--       key has voted or when the poll is closed
--   participation.cast_vote(poll, choice, key)  one atomic step: checks,
--       write cap, insert on conflict do nothing, aggregated results
-- Both SECURITY DEFINER (they read tables the backend can't), owned by the
-- module's owner (never postgres, which has BYPASSRLS), empty search_path,
-- every name qualified.
--
-- Results: never a single vote. Below 20 votes in a poll only
-- { available: false }: neither counts nor total.
--
-- The one data row (the poll's definition) is configuration, not personal
-- data: the choices must match js/participation-service.js (tested).

begin;

set local role mv_participation_owner;

create table participation.polls (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  choices text[] not null check (
    cardinality(choices) between 2 and 10 and array_position(choices, null) is null
  ),
  opens_at timestamptz,
  closes_at timestamptz,
  closed boolean not null default false,
  max_votes_per_minute integer not null default 60 check (max_votes_per_minute between 1 and 10000),
  check (opens_at is null or closes_at is null or opens_at < closes_at)
);

create table participation.votes (
  poll_id text not null references participation.polls (id) on delete cascade,
  dedupe_key bytea not null check (octet_length(dedupe_key) = 32),
  choice text not null check (choice ~ '^[a-z0-9_-]{1,40}$'),
  cast_on date not null default ((now() at time zone 'utc')::date),
  synthetic boolean not null default false,
  primary key (poll_id, dedupe_key)
);
create index votes_poll_choice on participation.votes (poll_id, choice);

create table participation.vote_rate (
  poll_id text not null references participation.polls (id) on delete cascade,
  minute timestamptz not null,
  votes integer not null check (votes >= 0),
  primary key (poll_id, minute)
);

alter table participation.polls enable row level security;
alter table participation.polls force row level security;
alter table participation.votes enable row level security;
alter table participation.votes force row level security;
alter table participation.vote_rate enable row level security;
alter table participation.vote_rate force row level security;

-- only the owner (that is, the two functions below) reads and writes
create policy owner_all on participation.polls for all to mv_participation_owner using (true) with check (true);
create policy owner_all on participation.votes for all to mv_participation_owner using (true) with check (true);
create policy owner_all on participation.vote_rate for all to mv_participation_owner using (true) with check (true);

revoke all on participation.polls, participation.votes, participation.vote_rate from public;

-- ------------------------------------------------------------ internals
-- not granted to anyone: called by the two functions below, as the owner

create function participation.state_of(p participation.polls)
returns text language sql stable security invoker set search_path = '' as $$
  select case
    when p.closed or (p.closes_at is not null and now() >= p.closes_at) then 'closed'
    when p.opens_at is not null and now() < p.opens_at then 'not_open'
    else 'open'
  end
$$;

create function participation.results_of(p_poll text, p_choices text[])
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_counts jsonb;
  v_total bigint;
begin
  select coalesce(sum(n), 0), jsonb_object_agg(c, coalesce(n, 0))
    into v_total, v_counts
    from unnest(p_choices) as c
    left join (
      select v.choice, count(*) as n
        from participation.votes v
       where v.poll_id = p_poll
       group by v.choice
    ) t on t.choice = c;
  if v_total < 20 then
    return jsonb_build_object('available', false, 'threshold', 20);
  end if;
  return jsonb_build_object('available', true, 'threshold', 20, 'total', v_total, 'counts', v_counts);
end
$$;

-- ------------------------------------------------------ what the backend calls

create function participation.poll_state(p_poll text, p_key bytea, p_with_results boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_poll participation.polls;
  v_state text;
  v_vote text;
begin
  select * into v_poll from participation.polls where id = p_poll;
  if not found then
    return jsonb_build_object('found', false);
  end if;
  v_state := participation.state_of(v_poll);
  if p_key is not null then
    select v.choice into v_vote
      from participation.votes v
     where v.poll_id = p_poll and v.dedupe_key = p_key;
  end if;
  return jsonb_build_object(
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

create function participation.cast_vote(p_poll text, p_choice text, p_key bytea)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_poll participation.polls;
  v_state text;
  v_vote text;
  v_minute timestamptz := date_trunc('minute', now());
  v_recent integer;
begin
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

  -- already voted with this key (a retry, or an earlier vote): the
  -- original choice stands, whatever was sent now
  select v.choice into v_vote from participation.votes v where v.poll_id = p_poll and v.dedupe_key = p_key;
  if v_vote is null then
    if p_choice is null or not (p_choice = any (v_poll.choices)) then
      return jsonb_build_object('status', 'invalid_choice');
    end if;
    -- the global write cap (votes accepted this minute, all browsers)
    select r.votes into v_recent from participation.vote_rate r where r.poll_id = p_poll and r.minute = v_minute;
    if coalesce(v_recent, 0) >= v_poll.max_votes_per_minute then
      return jsonb_build_object('status', 'rate_limited');
    end if;
    -- two concurrent requests with the same key: the primary key lets one
    -- in; the other waits for it, then does nothing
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

revoke all on function participation.state_of(participation.polls) from public;
revoke all on function participation.results_of(text, text[]) from public;
revoke all on function participation.poll_state(text, bytea, boolean) from public;
revoke all on function participation.cast_vote(text, text, bytea) from public;

reset role;

grant execute on function participation.poll_state(text, bytea, boolean) to mv_participation_backend;
grant execute on function participation.cast_vote(text, text, bytea) to mv_participation_backend;

-- the poll of the article (#riaccendere); no closing date yet: the vote
-- cookie then lasts at most 90 days (backend/modules/participation)
insert into participation.polls (id, choices)
values ('riaccendere-2026', array['permanente', 'occasioni', 'no', 'indeciso']);

commit;
