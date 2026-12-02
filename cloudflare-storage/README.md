# KKS storage migration (staged, not deployed)

The Vercel application stays where it is. This adapter replaces the Supabase kks-store endpoint with a Cloudflare Worker backed by a private R2 bucket. It preserves the SQLite snapshot, RPC shapes, file strings, versions and existing Vercel OIDC access checks. No live data or secrets belong in this public repository.

## Preparation
- Create a dedicated private R2 bucket (no public access or custom public domain), named kks-private-storage or update the config.
- Install dependencies in this directory; pin/commit the generated lockfile before deploying. Run npm test.
- Authenticate Wrangler locally and verify the intended Cloudflare account. Configure VERCEL_TEAM_SLUG, VERCEL_TEAM_ID, VERCEL_PROJECT_ID from the current production kks-store function, not a different Vercel project. Deploy the Worker only to the intended account. Verify unauthorized requests return 401, and use a separate staging Vercel project/bucket for end-to-end tests before production.
- Set local environment variables SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CLOUDFLARE_ACCOUNT_ID, KKS_R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY. Use a source server-side key and destination bucket-scoped read/write token. Never commit or paste credentials in chat. The source table kks_secret supports the obsolete direct SQL RPC path; it is not used by the OIDC gateway, and is intentionally not copied as plaintext or exposed. Preserve it in the source backup.

## Cutover
1. Create a recoverable encrypted backup of Supabase and verify restoration. Stop all source writes (including automation, background tasks and old deployments) and keep the R2 target offline. Do not use a live bucket. Set KKS_MIGRATION_OFFLINE=yes only after confirming the freeze.
2. Run npm run migrate. This copies existing encoded state and every file row, including empty tombstones. Existing identical objects are skipped, differing objects cause a stop. The script rereads and checks content hashes, state version and destination counts; repeat with npm run migrate -- --verify-only while writes are still frozen.
3. Test in staging: log in, verify access boundaries, inspect files and backups, read and save a test assignment and confirm persistence and concurrent version checks. Verify Worker OIDC against the real Vercel token and R2 conditional PUT behavior. Do not write test data into the verified production bucket.
4. Set production KKS_STORE_URL to the authenticated Worker endpoint. Ensure KKS_SECRET is not set in that environment (it takes precedence and selects Supabase). Redeploy and verify login, reads, saves and files before reopening writes. Keep the source intact; do not delete it.
5. Rollback before any target writes: restore the original endpoint and redeploy. After target writes, freeze writes and reverse-sync or restore the latest target snapshot/files with verification first; never simply switch to stale Supabase data.
6. Revoke migration credentials when finished. Retain the original encrypted backup according to the applicable data handling policy.

This branch is a preparation only. Cloudflare access, real deployment, package installation, and live integration checks are still required. Do not merge or switch production until verified.
