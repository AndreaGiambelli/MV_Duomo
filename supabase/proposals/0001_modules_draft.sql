-- =====================================================================
--  DRAFT — NOT A MIGRATION — DO NOT APPLY
--  Proposed schema for the three modules, for review only
--  (docs/backend-schema-proposal.md). It lives outside migrations/ on
--  purpose: no tool applies it. Points marked DECISION depend on choices
--  still to be approved (vote deduplication, uploads, retention).
-- =====================================================================
--  SUPERSEDED IN PART (2 December 2026): roles and schemas are now the
--  migration 20261202130000_module_roles.sql (mv_<module>_owner,
--  mv_<module>_backend). The api schema, the mv_*_api roles and every
--  grant to anon below are obsolete: functions go in the module's schema,
--  owned by its owner, granted to its backend role only. Kept for the
--  tables, to be rewritten module by module.
-- =====================================================================
--
-- Shared rules (docs/backend-security.md):
--   * one private schema per module, never exposed by the Data API;
--   * tables with row level security enabled AND forced, no policy for
--     anon or authenticated: they can never read or write a table;
--   * the backend reaches data only through functions in schema "api",
--     SECURITY DEFINER, owned by a per-module role (NOLOGIN) that holds
--     only the privileges that module needs, search_path fixed to '';
--   * EXECUTE granted to anon function by function;
--   * no IP address, user agent, fingerprint, visitor or session id
--     anywhere; dates as coarse as the purpose allows;
--   * no key or reference shared between modules: a vote, a contribution
--     and an analytics event cannot be linked.
--   * the role running the migration (postgres) must be a member of each
--     mv_*_api role to make it a function owner: "grant mv_..._api to
--     postgres" after creating it (to be verified on a local Supabase).

-- ---------------------------------------------------------------------
--  Module: participation (the poll)
-- ---------------------------------------------------------------------
create role mv_participation_api nologin;
create schema participation;
revoke all on schema participation from public;
grant usage on schema participation to mv_participation_api;

create table participation.polls (
  id text primary key check (id ~ '^[a-z0-9-]{3,40}$'),
  choices text[] not null check (cardinality(choices) between 2 and 10),
  opens_at timestamptz not null,
  closes_at timestamptz,
  created_at timestamptz not null default now()
);

create table participation.votes (
  id bigint generated always as identity primary key,
  poll_id text not null references participation.polls (id),
  choice text not null check (char_length(choice) <= 40),
  -- the day only: no time of day to line up with access logs
  cast_on date not null default current_date,
  -- DECISION: how a repeated vote is recognized. Null = no deduplication.
  -- If approved: an HMAC (server-side pepper) of a random token the
  -- browser keeps for this poll only; never an IP, never a fingerprint.
  dedupe_key bytea check (dedupe_key is null or octet_length(dedupe_key) = 32)
);
create unique index votes_one_per_key on participation.votes (poll_id, dedupe_key) where dedupe_key is not null;

alter table participation.polls enable row level security;
alter table participation.polls force row level security;
alter table participation.votes enable row level security;
alter table participation.votes force row level security;
create policy polls_api_read on participation.polls for select to mv_participation_api using (true);
create policy votes_api_insert on participation.votes for insert to mv_participation_api with check (true);
create policy votes_api_count on participation.votes for select to mv_participation_api using (true);
grant select on participation.polls to mv_participation_api;
grant select, insert on participation.votes to mv_participation_api;

-- aggregated results only: never a single vote
create function api.participation_results(p_poll text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'total', count(v.id),
    'counts', coalesce((select jsonb_object_agg(c, (select count(*) from participation.votes x where x.poll_id = p.id and x.choice = c))
                        from unnest(p.choices) as c), '{}'::jsonb))
  from participation.polls p left join participation.votes v on v.poll_id = p.id
  where p.id = p_poll
  group by p.id, p.choices
$$;

create function api.participation_vote(p_poll text, p_choice text, p_dedupe bytea default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare poll participation.polls;
begin
  select * into poll from participation.polls where id = p_poll;
  if poll is null or now() < poll.opens_at or (poll.closes_at is not null and now() >= poll.closes_at) then
    raise exception 'poll_closed' using errcode = 'P0001';
  end if;
  if not p_choice = any (poll.choices) then
    raise exception 'invalid_choice' using errcode = 'P0001';
  end if;
  insert into participation.votes (poll_id, choice, dedupe_key) values (p_poll, p_choice, p_dedupe)
  on conflict do nothing;
  return api.participation_results(p_poll);
end $$;

alter function api.participation_results(text) owner to mv_participation_api;
alter function api.participation_vote(text, text, bytea) owner to mv_participation_api;
revoke all on function api.participation_results(text) from public;
revoke all on function api.participation_vote(text, text, bytea) from public;
grant execute on function api.participation_results(text) to anon;
grant execute on function api.participation_vote(text, text, bytea) to anon;

-- ---------------------------------------------------------------------
--  Module: contributions (photos, documents, reports, memories)
-- ---------------------------------------------------------------------
create role mv_contributions_api nologin;
create schema contributions;
revoke all on schema contributions from public;
grant usage on schema contributions to mv_contributions_api;

create table contributions.submissions (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('materiale', 'ricordo')),
  mode text check (mode in ('caricamento', 'segnalazione')),
  rights text check (rights in ('autore', 'permesso', 'possesso', 'non-so')),
  memory_type text check (memory_type in ('ricordo', 'testimonianza', 'correzione', 'commento', 'altro')),
  description text check (char_length(description) <= 5000),
  period text check (char_length(period) <= 200),
  provenance text check (char_length(provenance) <= 300),
  link text check (char_length(link) <= 500 and link ~ '^https?://'),
  consent_privacy boolean not null check (consent_privacy),
  consent_version text not null check (consent_version ~ '^[a-z0-9-]{1,40}$'),
  status text not null default 'received' check (status in ('received', 'reviewed', 'archived', 'rejected')),
  received_on date not null default current_date
);

-- personal data, apart from the material: its own retention, deletable
-- without touching the historical record (informative/privacy.html)
create table contributions.contacts (
  submission_id uuid primary key references contributions.submissions (id) on delete cascade,
  name text check (char_length(name) <= 200),
  email text check (char_length(email) <= 320 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  -- DECISION: retention of contact data
  delete_after date
);

-- files in Supabase Storage, private bucket "contributions"
create table contributions.attachments (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid references contributions.submissions (id) on delete cascade,
  object_path text not null unique check (object_path ~ '^incoming/[0-9a-f-]{36}$'),
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf')),
  byte_size bigint not null check (byte_size between 1 and 26214400),
  status text not null default 'pending' check (status in ('pending', 'uploaded', 'attached', 'discarded')),
  created_on date not null default current_date
);

alter table contributions.submissions enable row level security;
alter table contributions.submissions force row level security;
alter table contributions.contacts enable row level security;
alter table contributions.contacts force row level security;
alter table contributions.attachments enable row level security;
alter table contributions.attachments force row level security;
create policy submissions_api_insert on contributions.submissions for insert to mv_contributions_api with check (true);
create policy contacts_api_insert on contributions.contacts for insert to mv_contributions_api with check (true);
create policy attachments_api_insert on contributions.attachments for insert to mv_contributions_api with check (true);
create policy attachments_api_attach on contributions.attachments for update to mv_contributions_api
  using (status in ('pending', 'uploaded') and submission_id is null) with check (true);
create policy attachments_api_read on contributions.attachments for select to mv_contributions_api using (submission_id is null);
-- insert only: the API can never read a contribution or a contact back
grant insert on contributions.submissions, contributions.contacts to mv_contributions_api;
grant select, insert, update (submission_id, status) on contributions.attachments to mv_contributions_api;

-- DECISION: how files reach Storage. Creating signed upload URLs needs a
-- privileged Storage key; the alternative is a Storage policy letting anon
-- insert only into incoming/<uuid> with type and size limits. Not drafted
-- until chosen (docs/backend-architecture.md).
create function api.contributions_submit(p jsonb)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare new_id uuid;
begin
  -- the backend has validated p already; the table constraints check again
  insert into contributions.submissions
    (kind, mode, rights, memory_type, description, period, provenance, link, consent_privacy, consent_version)
  values
    (p->>'kind', p->>'mode', p->>'rights', p->>'memory_type', p->>'description', p->>'period',
     p->>'provenance', p->>'link', (p->>'consent_privacy')::boolean, p->>'consent_version')
  returning id into new_id;
  if p ? 'email' or p ? 'name' then
    insert into contributions.contacts (submission_id, name, email) values (new_id, p->>'name', p->>'email');
  end if;
  update contributions.attachments set submission_id = new_id, status = 'attached'
    where id in (select (jsonb_array_elements_text(p->'attachments'))::uuid) and submission_id is null;
  return new_id;
end $$;
alter function api.contributions_submit(jsonb) owner to mv_contributions_api;
revoke all on function api.contributions_submit(jsonb) from public;
grant execute on function api.contributions_submit(jsonb) to anon;

-- ---------------------------------------------------------------------
--  Module: research_analytics (taxonomy 1.0 events)
-- ---------------------------------------------------------------------
create role mv_analytics_api nologin;
create schema research_analytics;
revoke all on schema research_analytics from public;
grant usage on schema research_analytics to mv_analytics_api;

create table research_analytics.events (
  id bigint generated always as identity primary key,
  -- to the minute: enough for daily and hourly analysis
  received_at timestamptz not null default date_trunc('minute', now()),
  taxonomy_version text not null check (taxonomy_version ~ '^[0-9]+\.[0-9]+$'),
  name text not null check (name ~ '^[a-z_]{2,40}$'),
  props jsonb not null default '{}'::jsonb check (jsonb_typeof(props) = 'object' and pg_column_size(props) <= 2048)
);
create index events_name_time on research_analytics.events (name, received_at);

alter table research_analytics.events enable row level security;
alter table research_analytics.events force row level security;
create policy events_api_insert on research_analytics.events for insert to mv_analytics_api with check (true);
grant insert on research_analytics.events to mv_analytics_api;

-- a batch of already-validated events (the backend checks them against the
-- taxonomy; the table constraints check again). Insert only.
create function api.analytics_record(p_events jsonb)
returns integer language plpgsql volatile security definer set search_path = '' as $$
declare n integer;
begin
  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 25 then
    raise exception 'invalid_batch' using errcode = 'P0001';
  end if;
  insert into research_analytics.events (taxonomy_version, name, props)
    select e->>'v', e->>'name', coalesce(e->'props', '{}'::jsonb) from jsonb_array_elements(p_events) as e;
  get diagnostics n = row_count;
  return n;
end $$;
alter function api.analytics_record(jsonb) owner to mv_analytics_api;
revoke all on function api.analytics_record(jsonb) from public;
grant execute on function api.analytics_record(jsonb) to anon;

-- DECISION: retention (e.g. events older than 13 months deleted by a
-- scheduled job; contact data deleted after the review of a contribution).
