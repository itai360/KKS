# KKS storage on Cloudflare

The application runs on Vercel. A Cloudflare Worker stores the compressed SQLite snapshot and encoded file strings in private R2. This replaces the live Supabase storage path without changing the application database format, user accounts, sessions, permissions or RPC response shapes.

| Environment | Gateway | R2 bucket | Accepted Vercel environment |
| --- | --- | --- | --- |
| Production | `https://kks-store.ccon-app.workers.dev` | `kks-private-storage` | `production` |
| Isolated tests | `https://kks-store-staging.ccon-app.workers.dev` | `kks-storage-staging` | `preview` |

Both buckets have public access disabled and no public custom domain. Access to the production Worker requires a signed, unexpired RS256 Vercel token with the configured issuer, audience, owner, project and production environment. Staging explicitly accepts only preview tokens. No storage key is distributed to browsers.

## Data and concurrency

- `state.json` contains `{version, data}`; its R2 metadata contains the same version. The encoded database is preserved byte for byte during transfer.
- `files/<original-name>` contains the original string. Empty source rows are copied as empty objects and retain the same logical null-file behavior.
- State writes use an atomic R2 conditional PUT against the original ETag. A competing writer causes `false`, which makes the existing application retry its edit against the current database.
- R2 limits writes to the same key. Bounded backoff retains the original ETag and version throughout retries. Ambiguous write outcomes are not reported as ordinary conflicts, avoiding automatic duplicate edits.
- The Worker limits stored strings to 8 MiB and the JSON request to that limit plus 16 KiB. The application retains its existing 4 MiB upload limit.
- An empty production bucket fails with HTTP 503. `KKS_ALLOW_EMPTY=true` is only for deliberately initializing a new installation; remove it immediately after initialization.
- Logs contain fixed error categories and operation names, not tokens, filenames, database contents or request bodies. Worker logs and sampled traces are enabled.

## Install, validate and deploy

From the repository root:

```sh
npm ci
npm ci --prefix cloudflare-storage
npm test --prefix cloudflare-storage
npm run typecheck
npm run build:vercel
```

The storage package lockfile pins the runtime and migration dependencies. Review the account and bindings in `wrangler.jsonc` before deploying with Wrangler or the Cloudflare API. Deploy the default environment for production and the `staging` environment for preview verification. Keep the environments bound to separate buckets and do not enable `KKS_ALLOW_EMPTY` on an imported production store.

The Vercel production variable `KKS_STORE_URL` points directly to the production Worker. A branch-specific preview variable points the migration branch to the staging Worker. `server/src/vercelEnv.ts` also defaults new deployments to Cloudflare. `KKS_SECRET` must remain unset in this production environment because it selects the legacy Supabase RPC path.

When changing environment variables, create a fresh Git-based Vercel deployment. Redeploying an old deployment by its ID may inherit the old deployment's variables. Promoting an isolated preview without a production rebuild is also inappropriate because its storage binding and OIDC environment differ.

## Verified cutover procedure

Keep the Supabase source and the production R2 target under one operator's control during this procedure. Do not connect production traffic to R2 before verification.

1. Record the source state version and complete file inventory, including tombstones. Preserve the original gateway implementation. Copy files while the original application remains available, checking SHA-256 after each write.
2. Read every destination file and verify its SHA-256 and byte count. Record the complete inventory and R2 ETags. Test the application against an isolated synthetic staging dataset, including real Vercel OIDC, concurrent edits and file readback. Test R2 conditional writes on a disposable staging key.
3. Apply `supabase/migrations/0003_freeze_supabase_after_cloudflare.sql` explicitly to the source. It locks both tables, waits for existing writers, then installs statement triggers blocking INSERT, UPDATE, DELETE and TRUNCATE, including service-role and replication-mode writes. Source rows remain readable.
4. Export the stable source state and complete source SHA-256 manifest. Copy any final differences and verify their full contents. Reconcile every final destination name, size, SHA-256 metadata value and ETag with the previously verified objects and the verified delta. No other target writer may be active during this verification. Check decoded SQLite integrity and table counts.
5. Preserve a private checkpoint of the source state, source manifest and verification result. Close temporary transfer writes after its work is complete. A temporary exporter must have narrowly scoped operations, strong authentication, expiry and no data logging.
6. Deploy `supabase/functions/kks-store/index.ts` as the compatibility forwarder with `verify_jwt=false`. The function verifies Vercel OIDC itself and forwards to the fixed production Cloudflare gateway. It has no database access, follows no redirects and never retries writes. This makes old Vercel deployments use the same current Cloudflare data.
7. Set the production Vercel `KKS_STORE_URL`, create a fresh production build from the tested source, then verify the public alias, storage version, reads, authentication boundaries and runtime logs. Keep the original source frozen for recovery.
8. Remove the temporary migration Worker, disable the source export function, revoke deployment share access when no longer needed, and retain only the intended production and isolated staging resources.

The private checkpoint is stored under `migration/2026-12-02/` in the production R2 bucket. It is outside the application's `files/` namespace. It records the cutover baseline, not changes made after the migration.

### Alternative S3 migration tool

`migrate.mjs` is a standalone alternative for operators with a Supabase server-side key and bucket-scoped R2 S3 credentials. These are private environment variables, never repository files:

`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `KKS_R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`.

Freeze the source and isolate the destination before using it. **`KKS_MIGRATION_OFFLINE=yes` only records the operator's assertion; it does not freeze either service.** The script creates missing objects with `IfNoneMatch: '*'`, compares existing objects, rereads the full source manifest and destination contents, and refuses any mismatch. Run `npm run migrate -- --verify-only` for a verification-only pass. It returns private manifests to programmatic callers and prints only aggregate evidence.

The source `kks_secret` row belongs to the disabled legacy RPC path. It is preserved in the frozen source and is not copied into a public file or used by the Cloudflare deployment.

## Recovery

A Vercel code rollback can continue using Cloudflare: deployments containing the original Supabase URL reach it through the authenticated forwarder. Keep that compatibility endpoint available while such deployments may be used. Old deployments depend on the availability of that endpoint; the new production deployment talks to Cloudflare directly.

**A storage rollback after any Cloudflare writes requires a write pause and verified reverse-sync of the current database and files, including deletions.** Never point the application at the frozen Supabase baseline after new Cloudflare changes. `rollback-source.sql` only removes the source write guards; it does not synchronize data.

Keep all writers paused while restoring the source. After verifying the reverse-sync, restore the original Supabase gateway, set production `KKS_STORE_URL` back to `https://xltbzueovxlxqcvcanmb.supabase.co/functions/v1/kks-store`, and create a fresh Git-based production deployment with the existing production variables preserved. The new code defaults to Cloudflare, so restoring only the old gateway is insufficient. Confirm that every active deployment and scheduled caller uses the same restored backend; disable or retire any remaining deployment that still writes directly to Cloudflare before reopening writes. The compatibility endpoint, production alias and direct deployment URLs must not leave two writable stores in use.

Do not delete the Supabase project as part of the cutover. Retiring the recovery copy and compatibility endpoint is a separate action after the required retention period and old-deployment policy have been decided.

## Operational limits

This preserves the existing single-snapshot design. R2's per-key write limit means concurrent saves can wait several seconds even when reads are quick. Monitor real storage errors and latency before increasing traffic substantially. A later change to a different persistence model should preserve the same authorization and concurrency guarantees.

Useful primary references: [R2 conditional writes](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/), [R2 consistency](https://developers.cloudflare.com/r2/reference/consistency/), [R2 limits](https://developers.cloudflare.com/r2/platform/limits/), [Vercel OIDC](https://vercel.com/docs/oidc).
