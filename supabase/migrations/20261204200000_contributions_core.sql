-- Milano Visibile — Contributions V1: a contact form with attachments
-- (docs/backend-contributions-proposal.md, minimal version).
--
-- What it stores:
--   contributions.settings      environment marker + administrative switch +
--                               the module's limits (one row, owner only)
--   contributions.submissions   one row per contribution sent: the answers of
--                               the form, name/email (clearable), the consent
--                               version, the day received, "reviewed"
--   contributions.files         one row per attachment: its id (also the key
--                               of the object in storage), type and size, the
--                               page (submission) that uploaded it, and the
--                               contribution it belongs to once sent
--   contributions.usage         counters of the atomic limits (contributions
--                               per minute, bytes per hour, bytes in total)
--
-- Limits (4 December 2026): 3 attachments per contribution, 10 MiB each,
-- JPEG, PNG, HEIC or PDF (decided from the file's content by the Worker, never
-- from its name or declared type); 100 MiB uploaded per hour; in total 100 MB
-- (staging; production is set to 700 MB when it is provisioned). The files
-- live in Workers KV (EU jurisdiction), whose free 1 GB is per account and
-- shared by every environment: 700 + 100, and 200 MB of margin.
-- The total is counted BEFORE anything is written (register_file) and covers
-- every registered file, sent or not, until an administrative deletion gives
-- the space back.
--
-- The database is the source of truth, KV only holds bytes (it is eventually
-- consistent: the Worker never asks it whether a file exists). A file is
--   registered  -> its row, its place in the limits, its id
--   stored      -> confirmed by the Worker after writing it (confirm_file)
--   attached    -> linked to a contribution by submit(), confirmed files only
-- A row never confirmed is an orphan, like a confirmed one never sent.
--
-- Deleting files, in two steps, so that no file ever loses its row and no
-- space is given back before KV has accepted the deletion:
--   discard   the file becomes "discarded": never attachable, never
--             confirmable, still counted, still listed (pending_deletions).
--             delete_submission discards its files (and deletes the
--             contribution's text and contacts at once); discard_files does
--             it for orphans
--   (KV)      the objects files/<id> are deleted from KV
--   release   release_files deletes the rows of discarded files and only now
--             gives their space back. Repeating it changes nothing.
-- An interruption anywhere leaves the files discarded and counted: the
-- procedure is simply run again.
--
-- Never stored: IP, user agent, time of day, cookies, original file names.
--
-- Rules learnt in the Participation test (docs/backend-lessons.md):
--   * every application function checks session_user FIRST (the backend's
--     login), then the environment marker, then the switch;
--   * every limit is taken in one atomic statement (conditional upsert);
--   * development and staging data are synthetic by construction.
--
-- The backend may only EXECUTE ping, register_file, confirm_file and submit. The
-- administrative functions (mark_reviewed, clear_contacts,
-- delete_submission, orphan_files, discard_files, pending_deletions,
-- release_files) belong to the owner: run
-- from the SQL editor now, from the dashboard's own role later.

begin;

set local role mv_contributions_owner;

-- ------------------------------------------------------------ tables

create table contributions.settings (
  singleton boolean primary key check (singleton),
  environment text not null check (environment in ('development', 'staging', 'production')),
  operations_enabled boolean not null,
  max_submissions_per_minute integer not null default 10 check (max_submissions_per_minute between 1 and 1000),
  max_upload_bytes_per_hour bigint not null default 104857600 check (max_upload_bytes_per_hour between 1 and 10737418240),
  max_total_bytes bigint not null default 100000000 check (max_total_bytes between 1 and 900000000),
  max_files_per_submission integer not null default 3 check (max_files_per_submission between 1 and 10)
);

create table contributions.submissions (
  id uuid primary key default gen_random_uuid(),
  submission text not null unique check (submission ~ '^[A-Za-z0-9_-]{22}$'),
  kind text not null check (kind in ('materiale', 'ricordo')),
  mode text check (mode in ('caricamento', 'segnalazione')),
  rights text check (rights in ('autore', 'permesso', 'possesso', 'non-so')),
  type text check (type in ('ricordo', 'testimonianza', 'correzione', 'commento', 'altro')),
  text text check (char_length(text) between 1 and 5000),
  period text check (char_length(period) between 1 and 200),
  author text check (char_length(author) between 1 and 300),
  link text check (char_length(link) <= 500 and link ~ '^https?://[^\s]+$'),
  name text check (char_length(name) between 1 and 200),
  email text check (char_length(email) <= 320 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  consent_version text not null check (consent_version ~ '^[a-z0-9.-]{1,40}$'),
  received_on date not null default ((now() at time zone 'utc')::date),
  reviewed_on date,
  synthetic boolean not null default false,
  -- the shape of each kind (the rest is checked by submit())
  check (kind <> 'materiale' or (mode is not null and rights is not null and type is null)),
  check (kind <> 'ricordo' or (mode is null and rights is null and link is null and author is null and text is not null))
);

create table contributions.files (
  id uuid primary key default gen_random_uuid(),
  submission text not null check (submission ~ '^[A-Za-z0-9_-]{22}$'),
  -- a deleted contribution detaches its files (discarded first, below)
  submission_id uuid references contributions.submissions (id) on delete set null,
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/heic', 'application/pdf')),
  byte_size integer not null check (byte_size between 1 and 10485760),
  uploaded_on date not null default ((now() at time zone 'utc')::date),
  stored boolean not null default false,
  discarded boolean not null default false,
  synthetic boolean not null default false,
  check (submission_id is null or stored),
  check (not discarded or submission_id is null)
);
create index files_submission on contributions.files (submission);
create index files_submission_id on contributions.files (submission_id);

create table contributions.usage (
  -- total: one row, window_start = epoch, never purged
  kind text not null check (kind in ('submit', 'bytes', 'total')),
  window_start timestamptz not null,
  n bigint not null check (n >= 0),
  primary key (kind, window_start)
);

do $$
declare t text;
begin
  foreach t in array array['settings', 'submissions', 'files', 'usage'] loop
    execute format('alter table contributions.%I enable row level security', t);
    execute format('alter table contributions.%I force row level security', t);
    execute format('create policy owner_all on contributions.%I for all to mv_contributions_owner using (true) with check (true)', t);
    execute format('revoke all on contributions.%I from public', t);
  end loop;
end
$$;

-- --------------------------------------------- synthetic classification

create function contributions.classify_synthetic()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_env text;
begin
  select s.environment into v_env from contributions.settings s where s.singleton;
  if v_env is null then
    raise exception 'contributions: no environment declared' using errcode = 'MVE01';
  end if;
  if v_env = 'production' then
    if new.synthetic then
      raise exception 'contributions: synthetic data is refused in production' using errcode = 'MVE02';
    end if;
  else
    new.synthetic := true;
  end if;
  return new;
end
$$;

create trigger classify_synthetic before insert or update on contributions.submissions
  for each row execute function contributions.classify_synthetic();
create trigger classify_synthetic before insert or update on contributions.files
  for each row execute function contributions.classify_synthetic();

-- -------------------------------------------- the checks, run first

create function contributions.blocked(p_env text)
returns text language plpgsql stable security invoker set search_path = '' as $$
declare
  s contributions.settings;
begin
  -- who logged in, decided here: never a parameter, never current_user
  if session_user is distinct from 'mv_contributions_backend'::name then
    return 'wrong_identity';
  end if;
  select * into s from contributions.settings where singleton;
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

-- connectivity, now with the identity check (as participation.ping)
create or replace function contributions.ping()
returns text language sql stable security invoker set search_path = '' as $$
  select case when session_user = 'mv_contributions_backend'::name then 'ok' else 'wrong_identity' end
$$;

-- ------------------------------------------------ application functions

-- A file is about to be uploaded by the page `p_submission`: take a place
-- among the page's files and in the hour's byte budget, atomically, and
-- return the id under which the Worker stores the object.
create function contributions.register_file(p_env text, p_submission text, p_content_type text, p_byte_size integer)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_block text := contributions.blocked(p_env);
  s contributions.settings;
  v_hour timestamptz := date_trunc('hour', now());
  v_count integer;
  v_used bigint;
  v_id uuid;
begin
  if v_block is not null then
    return jsonb_build_object('status', v_block);
  end if;
  if p_submission is null or p_submission !~ '^[A-Za-z0-9_-]{22}$'
     or p_content_type is null or p_content_type not in ('image/jpeg', 'image/png', 'image/heic', 'application/pdf')
     or p_byte_size is null or p_byte_size < 1 or p_byte_size > 10485760 then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into s from contributions.settings where singleton;
  -- one page at a time: its uploads and its sending never interleave
  perform pg_advisory_xact_lock(hashtextextended('contributions:' || p_submission, 0));
  if exists (select 1 from contributions.submissions where submission = p_submission) then
    return jsonb_build_object('status', 'already_sent');
  end if;
  select count(*) into v_count from contributions.files where submission = p_submission;
  if v_count >= s.max_files_per_submission then
    return jsonb_build_object('status', 'too_many_files');
  end if;
  if p_byte_size > s.max_upload_bytes_per_hour or p_byte_size > s.max_total_bytes then
    return jsonb_build_object('status', 'rate_limited');
  end if;
  -- the total space, then the hour's budget: each taken in one statement,
  -- only below its limit; the first given back if the second is full
  v_used := null;
  insert into contributions.usage as u (kind, window_start, n)
  values ('total', 'epoch', p_byte_size)
  on conflict (kind, window_start) do update set n = u.n + p_byte_size
    where u.n + p_byte_size <= s.max_total_bytes
  returning u.n into v_used;
  if v_used is null then
    return jsonb_build_object('status', 'storage_full');
  end if;
  v_used := null;
  insert into contributions.usage as u (kind, window_start, n)
  values ('bytes', v_hour, p_byte_size)
  on conflict (kind, window_start) do update set n = u.n + p_byte_size
    where u.n + p_byte_size <= s.max_upload_bytes_per_hour
  returning u.n into v_used;
  if v_used is null then
    update contributions.usage u set n = u.n - p_byte_size where u.kind = 'total' and u.window_start = 'epoch';
    return jsonb_build_object('status', 'rate_limited');
  end if;
  insert into contributions.files (submission, content_type, byte_size)
  values (p_submission, p_content_type, p_byte_size)
  returning id into v_id;
  delete from contributions.usage u where u.kind <> 'total' and u.window_start < now() - interval '2 days';
  return jsonb_build_object('status', 'registered', 'id', v_id);
end
$$;

-- The Worker has written the file's bytes: the file is stored. Only once,
-- only for the page that registered it, only before it is sent.
create function contributions.confirm_file(p_env text, p_submission text, p_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_block text := contributions.blocked(p_env);
begin
  if v_block is not null then
    return jsonb_build_object('status', v_block);
  end if;
  if p_submission is null or p_submission !~ '^[A-Za-z0-9_-]{22}$' or p_id is null then
    return jsonb_build_object('status', 'invalid');
  end if;
  update contributions.files f set stored = true
   where f.id = p_id and f.submission = p_submission and f.submission_id is null and not f.stored and not f.discarded;
  if found then
    return jsonb_build_object('status', 'stored');
  end if;
  return jsonb_build_object('status', 'not_confirmable');
end
$$;

-- A contribution, sent by the page `p_submission`. Idempotent: the same page
-- sending again gets "duplicate" and nothing is written (and, later, no
-- second notification: docs/backend-contributions-proposal.md § 8).
create function contributions.submit(p_env text, p_submission text, p jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_block text := contributions.blocked(p_env);
  s contributions.settings;
  v_minute timestamptz := date_trunc('minute', now());
  v_kind text;
  v_mode text;
  v_files uuid[];
  v_found integer;
  v_slot bigint;
  v_id uuid;
begin
  if v_block is not null then
    return jsonb_build_object('status', v_block);
  end if;
  if p_submission is null or p_submission !~ '^[A-Za-z0-9_-]{22}$' or p is null or jsonb_typeof(p) <> 'object' then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into s from contributions.settings where singleton;
  perform pg_advisory_xact_lock(hashtextextended('contributions:' || p_submission, 0));

  select c.id into v_id from contributions.submissions c where c.submission = p_submission;
  if found then
    return jsonb_build_object('status', 'duplicate', 'id', v_id);
  end if;

  -- what the form promises (js/participation.js), checked again here
  v_kind := p ->> 'kind';
  v_mode := p ->> 'mode';
  if coalesce(p #>> '{consent,privacy}', 'false') <> 'true' then
    return jsonb_build_object('status', 'invalid', 'field', 'consent');
  end if;
  if v_kind = 'materiale' then
    if nullif(p ->> 'email', '') is null then
      return jsonb_build_object('status', 'invalid', 'field', 'email');
    end if;
    if v_mode = 'segnalazione' and nullif(p ->> 'text', '') is null then
      return jsonb_build_object('status', 'invalid', 'field', 'text');
    end if;
  elsif v_kind = 'ricordo' then
    if nullif(p ->> 'text', '') is null then
      return jsonb_build_object('status', 'invalid', 'field', 'text');
    end if;
  else
    return jsonb_build_object('status', 'invalid', 'field', 'kind');
  end if;

  -- the attachments: only this page's, not yet attached, and only for an upload
  if p ? 'attachments' and jsonb_typeof(p -> 'attachments') = 'array' then
    begin
      select coalesce(array_agg(distinct (x)::uuid), '{}') into v_files from jsonb_array_elements_text(p -> 'attachments') x;
    exception when invalid_text_representation then
      return jsonb_build_object('status', 'invalid', 'field', 'attachments');
    end;
  elsif p ? 'attachments' and jsonb_typeof(p -> 'attachments') <> 'null' then
    return jsonb_build_object('status', 'invalid', 'field', 'attachments');
  else
    v_files := '{}';
  end if;
  if cardinality(v_files) > s.max_files_per_submission
     or (cardinality(v_files) > 0 and (v_kind <> 'materiale' or v_mode <> 'caricamento')) then
    return jsonb_build_object('status', 'invalid', 'field', 'attachments');
  end if;
  select count(*) into v_found from contributions.files f
   where f.id = any (v_files) and f.submission = p_submission and f.submission_id is null and f.stored and not f.discarded;
  if v_found <> cardinality(v_files) then
    return jsonb_build_object('status', 'invalid', 'field', 'attachments');
  end if;
  if v_kind = 'materiale' and v_mode = 'caricamento' and cardinality(v_files) = 0 and nullif(p ->> 'link', '') is null then
    return jsonb_build_object('status', 'invalid', 'field', 'files');
  end if;

  -- the minute's place, in one statement, only below the limit
  v_slot := null;
  insert into contributions.usage as u (kind, window_start, n)
  values ('submit', v_minute, 1)
  on conflict (kind, window_start) do update set n = u.n + 1
    where u.n < s.max_submissions_per_minute
  returning u.n into v_slot;
  if v_slot is null then
    return jsonb_build_object('status', 'rate_limited');
  end if;

  begin
    insert into contributions.submissions (submission, kind, mode, rights, type, text, period, author, link, name, email, consent_version)
    values (
      p_submission, v_kind, v_mode,
      nullif(p ->> 'rights', ''), nullif(p ->> 'type', ''),
      nullif(btrim(p ->> 'text'), ''), nullif(btrim(p ->> 'period'), ''), nullif(btrim(p ->> 'author'), ''),
      nullif(btrim(p ->> 'link'), ''), nullif(btrim(p ->> 'name'), ''), nullif(btrim(p ->> 'email'), ''),
      p #>> '{consent,version}'
    )
    returning id into v_id;
  exception when check_violation or not_null_violation then
    -- a value out of shape: nothing kept, the minute's place given back
    update contributions.usage u set n = u.n - 1 where u.kind = 'submit' and u.window_start = v_minute;
    return jsonb_build_object('status', 'invalid');
  end;
  update contributions.files f set submission_id = v_id where f.id = any (v_files);
  return jsonb_build_object('status', 'created', 'id', v_id);
end
$$;

-- ----------------------------------------- administrative (owner only)

create function contributions.mark_reviewed(p_id uuid)
returns boolean language sql volatile security invoker set search_path = '' as $$
  update contributions.submissions set reviewed_on = (now() at time zone 'utc')::date where id = p_id returning true
$$;

-- the contact details go, the material stays
create function contributions.clear_contacts(p_id uuid)
returns boolean language sql volatile security invoker set search_path = '' as $$
  update contributions.submissions set name = null, email = null where id = p_id returning true
$$;

-- the whole contribution: its text and contacts go now; its files are
-- discarded (detached, still counted, listed by pending_deletions) until KV
-- has deleted them and release_files gives their space back. Returns their
-- ids. Repeating it on a deleted contribution does nothing.
create function contributions.delete_submission(p_id uuid)
returns uuid[] language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_files uuid[];
begin
  select coalesce(array_agg(f.id order by f.id), '{}') into v_files from contributions.files f where f.submission_id = p_id;
  -- the order matters: discarded files may not be attached, so the
  -- contribution goes first (detaching them), then they are discarded
  delete from contributions.submissions where id = p_id;
  update contributions.files f set discarded = true where f.id = any (v_files);
  return v_files;
end
$$;

-- files registered but never attached, and not already being deleted:
-- candidates for discard_files after p_days days
create function contributions.orphan_files(p_days integer default 1)
returns table (id uuid, byte_size integer, uploaded_on date, stored boolean) language sql stable security invoker set search_path = '' as $$
  select f.id, f.byte_size, f.uploaded_on, f.stored from contributions.files f
   where f.submission_id is null and not f.discarded
     and f.uploaded_on <= (now() at time zone 'utc')::date - greatest(p_days, 1)
   order by f.uploaded_on
$$;

-- step 1 for orphans: never attachable again, still counted. Attached files
-- are not touched (they go with delete_submission). Returns how many changed.
create function contributions.discard_files(p_ids uuid[])
returns integer language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_n integer;
begin
  update contributions.files f set discarded = true
   where f.id = any (p_ids) and f.submission_id is null and not f.discarded;
  get diagnostics v_n = row_count;
  return v_n;
end
$$;

-- what KV must delete: every discarded file, with its key
create function contributions.pending_deletions()
returns table (id uuid, kv_key text, byte_size integer) language sql stable security invoker set search_path = '' as $$
  select f.id, 'files/' || f.id, f.byte_size from contributions.files f where f.discarded order by f.id
$$;

-- step 3, only after KV has accepted the deletion: the rows of discarded
-- files go, and only now their space is given back. Anything not discarded
-- is ignored; repeating it changes nothing.
create function contributions.release_files(p_ids uuid[])
returns integer language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_n integer;
  v_bytes bigint;
begin
  with gone as (
    delete from contributions.files f where f.id = any (p_ids) and f.discarded returning f.byte_size
  )
  select count(*), coalesce(sum(byte_size), 0) into v_n, v_bytes from gone;
  update contributions.usage u set n = greatest(u.n - v_bytes, 0) where u.kind = 'total' and u.window_start = 'epoch';
  return v_n;
end
$$;

revoke all on function contributions.classify_synthetic() from public;
revoke all on function contributions.blocked(text) from public;
revoke all on function contributions.register_file(text, text, text, integer) from public;
revoke all on function contributions.submit(text, text, jsonb) from public;
revoke all on function contributions.confirm_file(text, text, uuid) from public;
revoke all on function contributions.mark_reviewed(uuid) from public;
revoke all on function contributions.clear_contacts(uuid) from public;
revoke all on function contributions.delete_submission(uuid) from public;
revoke all on function contributions.orphan_files(integer) from public;
revoke all on function contributions.discard_files(uuid[]) from public;
revoke all on function contributions.pending_deletions() from public;
revoke all on function contributions.release_files(uuid[]) from public;

reset role;

grant execute on function contributions.register_file(text, text, text, integer) to mv_contributions_backend;
grant execute on function contributions.submit(text, text, jsonb) to mv_contributions_backend;
grant execute on function contributions.confirm_file(text, text, uuid) to mv_contributions_backend;

commit;
