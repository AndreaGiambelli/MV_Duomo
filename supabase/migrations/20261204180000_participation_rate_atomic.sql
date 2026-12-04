-- Milano Visibile — the poll's write cap, atomic (module participation).
--
-- Why: max_votes_per_minute was enforced in three steps (read the minute's
-- counter, write the vote, raise the counter). Concurrent transactions all
-- read the same count before any of them raised it: in staging (4 December
-- 2026) ten parallel votes with a cap of 5 let 7 through. Locally the same
-- race: tests C1-C3 in tests/local/participation-db.test.js.
--
-- How: for a new voter, the vote is written first (ON CONFLICT DO NOTHING,
-- so a concurrent copy of the same key waits on the unique index and then
-- becomes a duplicate, never touching the counter); then ONE statement takes
-- a slot in the minute's counter only while it is below the cap:
--
--   insert ... on conflict (poll_id, minute) do update
--     set votes = votes + 1 where votes < max_votes_per_minute
--
-- The conflicting row is locked and the condition evaluated on its latest
-- committed version, so concurrent voters take slots one at a time. No slot:
-- the vote just written is deleted in the same transaction and the answer is
-- rate_limited. Nothing beyond the cap is ever committed; the counter never
-- exceeds the cap; a duplicate never consumes a slot. The read of the counter
-- before writing stays as a cheap early refusal, not as the check.
--
-- What does not change: the signature (old and new deployments call the same
-- function), the order of the first checks (login, environment marker,
-- switch: participation.blocked), the answers, SECURITY DEFINER, the owner,
-- the grants (CREATE OR REPLACE keeps them), the empty search_path, the data.
-- One transaction.

begin;

set local role mv_participation_owner;

create or replace function participation.cast_vote(p_env text, p_poll text, p_choice text, p_key bytea)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_block text := participation.blocked(p_env);
  v_poll participation.polls;
  v_state text;
  v_vote text;
  v_minute timestamptz := date_trunc('minute', now());
  v_recent integer;
  v_slot integer;
begin
  -- first of all: the login, the environment, the switch; nothing is read,
  -- written or counted otherwise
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
    -- early refusal when the minute is already full (not the check: see below)
    select r.votes into v_recent from participation.vote_rate r where r.poll_id = p_poll and r.minute = v_minute;
    if coalesce(v_recent, 0) >= v_poll.max_votes_per_minute then
      return jsonb_build_object('status', 'rate_limited');
    end if;
    -- synthetic or not: decided by the trigger, from the environment
    insert into participation.votes (poll_id, dedupe_key, choice)
    values (p_poll, p_key, p_choice)
    on conflict (poll_id, dedupe_key) do nothing;
    if found then
      -- the check: a slot in this minute, taken atomically, only below the cap
      v_slot := null;
      insert into participation.vote_rate as r (poll_id, minute, votes)
      values (p_poll, v_minute, 1)
      on conflict (poll_id, minute) do update set votes = r.votes + 1
        where r.votes < v_poll.max_votes_per_minute
      returning r.votes into v_slot;
      if v_slot is null then
        -- no slot: the vote just written goes, in this same transaction
        delete from participation.votes v where v.poll_id = p_poll and v.dedupe_key = p_key;
        return jsonb_build_object('status', 'rate_limited');
      end if;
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

reset role;

commit;
