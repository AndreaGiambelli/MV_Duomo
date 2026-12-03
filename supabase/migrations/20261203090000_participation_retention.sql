-- Milano Visibile — the poll's retention (module participation).
--
-- A permanent poll keeps individual (pseudonymous) rows only as long as
-- deduplication needs them, then only aggregates:
--
--   participation.daily_totals   votes per poll, day (UTC) and answer, for
--                                votes whose dedupe keys have been dropped.
--                                The historical total per answer is their
--                                sum. Never synthetic votes.
--
--   participation.aggregate_expired(poll, keep_days default 92)
--       an administrative operation, run by hand by the module's owner
--       (never by the backend, never scheduled yet). In one transaction:
--       moves every non-synthetic vote cast on or before today - keep_days
--       (UTC) into daily_totals and deletes the row, its key with it;
--       checks that the results per answer are exactly the same before
--       and after, or undoes everything. Running it again does nothing.
--
-- Why 92 days, and never fewer than 91: the vote cookie lasts at most 90
-- days from the moment of the vote, and cast_on keeps only the day. A
-- vote cast on day D at 23:59 UTC has a cookie valid until D+90 at 23:59:
-- the key is needed through day D+90, and can go from D+91. 92 adds one
-- day of margin. No finer timestamp is kept to shorten this.
--
-- Results (results_of): the rows still in participation.votes (recent
-- votes; locally also synthetic ones) plus participation.daily_totals.
-- Aggregating never changes them.

begin;

set local role mv_participation_owner;

create table participation.daily_totals (
  poll_id text not null references participation.polls (id) on delete cascade,
  day date not null,
  choice text not null check (choice ~ '^[a-z0-9_-]{1,40}$'),
  votes integer not null check (votes > 0),
  primary key (poll_id, day, choice)
);
alter table participation.daily_totals enable row level security;
alter table participation.daily_totals force row level security;
create policy owner_all on participation.daily_totals for all to mv_participation_owner using (true) with check (true);
revoke all on participation.daily_totals from public;

-- results: recent rows + aggregated days, below 20 nothing but "not yet"
create or replace function participation.results_of(p_poll text, p_choices text[])
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_counts jsonb;
  v_total bigint;
begin
  select coalesce(sum(n), 0), jsonb_object_agg(c, coalesce(n, 0))
    into v_total, v_counts
    from unnest(p_choices) as c
    left join (
      select x.choice, sum(x.n) as n
        from (
          select v.choice, count(*) as n
            from participation.votes v
           where v.poll_id = p_poll
           group by v.choice
          union all
          select d.choice, sum(d.votes) as n
            from participation.daily_totals d
           where d.poll_id = p_poll
           group by d.choice
        ) x
       group by x.choice
    ) t on t.choice = c;
  if v_total < 20 then
    return jsonb_build_object('available', false, 'threshold', 20);
  end if;
  return jsonb_build_object('available', true, 'threshold', 20, 'total', v_total, 'counts', v_counts);
end
$$;

-- every answer's count, aggregated or not, for the check below
create function participation.counts_of(p_poll text)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_object_agg(choice, n order by choice), '{}'::jsonb)
    from (
      select choice, sum(n) as n
        from (
          select v.choice, count(*) as n from participation.votes v where v.poll_id = p_poll group by v.choice
          union all
          select d.choice, sum(d.votes) from participation.daily_totals d where d.poll_id = p_poll group by d.choice
        ) x
       group by choice
    ) t
$$;

create function participation.aggregate_expired(p_poll text, p_keep_days integer default 92)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_today date := (now() at time zone 'utc')::date;
  v_cutoff date;
  v_before jsonb;
  v_after jsonb;
  v_moved bigint;
  v_days bigint;
begin
  if p_keep_days is null or p_keep_days < 91 then
    raise exception 'keep_days must be at least 91 (vote cookie: 90 days, cast_on: a day)';
  end if;
  if not exists (select 1 from participation.polls where id = p_poll) then
    raise exception 'no such poll';
  end if;
  v_cutoff := v_today - p_keep_days; -- votes cast on or before this day go
  -- no vote is written while the rows move: the before/after check is
  -- exact, and two runs at once wait for each other (a vote waits a few
  -- milliseconds)
  lock table participation.votes, participation.daily_totals in share row exclusive mode;

  v_before := participation.counts_of(p_poll);
  with gone as (
    delete from participation.votes v
     where v.poll_id = p_poll and not v.synthetic and v.cast_on <= v_cutoff
    returning v.cast_on, v.choice
  ), grouped as (
    select cast_on as day, choice, count(*)::integer as n from gone group by cast_on, choice
  ), merged as (
    insert into participation.daily_totals as d (poll_id, day, choice, votes)
    select p_poll, day, choice, n from grouped
    on conflict (poll_id, day, choice) do update set votes = d.votes + excluded.votes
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
    'cutoff_day', v_cutoff,
    'votes_aggregated', v_moved,
    'days_touched', v_days,
    'results_unchanged', true,
    'counts', v_after
  );
end
$$;

revoke all on function participation.counts_of(text) from public;
revoke all on function participation.aggregate_expired(text, integer) from public;

reset role;

commit;
