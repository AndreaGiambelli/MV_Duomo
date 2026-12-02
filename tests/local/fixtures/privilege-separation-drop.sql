-- removes tests/local/fixtures/privilege-separation.sql (also after a failed run)
drop schema if exists mv_fixture_module cascade;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'mv_fixture_backend') then
    drop role mv_fixture_backend;
  end if;
  if exists (select 1 from pg_roles where rolname = 'mv_fixture_owner') then
    revoke mv_fixture_owner from postgres;
    drop role mv_fixture_owner;
  end if;
end $$;
