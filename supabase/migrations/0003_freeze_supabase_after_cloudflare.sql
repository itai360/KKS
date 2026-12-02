-- CUTOVER ONLY: the root operator must explicitly execute this on the live
-- source AFTER the initial Cloudflare copy has been completed and verified.
-- Do not apply this as part of an ordinary application deployment.
--
-- Once this transaction commits, export the now-stable source again, reconcile
-- any final differences into Cloudflare, and verify versions, bytes and hashes
-- before enabling Cloudflare writes or the Supabase compatibility forwarder.
-- Existing rows remain available for reads and recovery. Nothing is deleted.
-- A storage rollback after any Cloudflare writes REQUIRES reverse-sync first;
-- see cloudflare-storage/rollback-source.sql.

begin;
set local lock_timeout = '15s';
set local statement_timeout = '30s';

-- Wait for in-flight writers and prevent a write gap while replacing triggers.
-- The lock is released atomically when both tables have their guards installed.
lock table public.kks_state, public.kks_files in access exclusive mode;

create schema if not exists kks_migration;
revoke all on schema kks_migration from public, anon, authenticated, service_role;

create or replace function kks_migration.block_source_write()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
begin
  raise exception using
    errcode = '55000',
    message = 'Supabase KKS storage is frozen for the Cloudflare cutover';
end;
$$;

revoke all on function kks_migration.block_source_write() from public, anon, authenticated, service_role;

drop trigger if exists kks_cloudflare_source_frozen on public.kks_state;
create trigger kks_cloudflare_source_frozen
before insert or update or delete or truncate on public.kks_state
for each statement execute function kks_migration.block_source_write();

drop trigger if exists kks_cloudflare_source_frozen on public.kks_files;
create trigger kks_cloudflare_source_frozen
before insert or update or delete or truncate on public.kks_files
for each statement execute function kks_migration.block_source_write();

-- Enforce the freeze even for replication-mode writes. This also blocks the
-- service-role gateway and statements that would otherwise affect zero rows.
alter table public.kks_state enable always trigger kks_cloudflare_source_frozen;
alter table public.kks_files enable always trigger kks_cloudflare_source_frozen;

commit;
