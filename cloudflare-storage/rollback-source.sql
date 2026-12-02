-- STORAGE ROLLBACK ONLY. Changing the Vercel deployment alone does not require
-- this: old deployments still reach Cloudflare through the Supabase forwarder.
--
-- WARNING: after ANY Cloudflare writes, restoring the old source without a
-- verified reverse-sync loses data. Pause ALL writers first. Under that pause,
-- remove these guards to permit the restore, reverse-sync the latest database,
-- versions and files (including deletions), and verify counts/bytes/hashes.
-- Only after that verification, restore the original Supabase gateway AND set
-- production KKS_STORE_URL back to its Supabase URL, then create a fresh Git-
-- based production deployment. The new application's default is Cloudflare;
-- restoring only the gateway leaves direct-Cloudflare deployments writing R2.
-- Keep writers paused until every active route reaches the restored source,
-- including old deployment URLs, cron callers and any direct-Cloudflare build.
-- Disable/retire incompatible deployments before reopening writes.
-- This SQL merely removes the freeze; it does not copy or recover any data.

begin;
set local lock_timeout = '15s';
set local statement_timeout = '30s';
lock table public.kks_state, public.kks_files in access exclusive mode;

drop trigger if exists kks_cloudflare_source_frozen on public.kks_state;
drop trigger if exists kks_cloudflare_source_frozen on public.kks_files;
drop function if exists kks_migration.block_source_write();
-- Keep the empty private schema rather than removing any unrelated objects.

commit;
