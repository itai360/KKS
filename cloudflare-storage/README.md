# KKS storage adapter

This directory contains the storage implementation, automated tests, migration utilities and snapshot consistency checker. Account-specific deployment settings and the detailed operator runbook are maintained privately.

## Validation

From the repository root:

```sh
npm ci
npm ci --prefix cloudflare-storage
npm test --prefix cloudflare-storage
npm run typecheck
npm run build:vercel
```

See [VALIDATION.md](VALIDATION.md) for the verified test totals and the limits of the application review. Passing automated tests does not replace browser interaction checks or live third-party integration checks.

## Configuration

Review the deployment configuration for the intended environment before deploying. Use separate resources for production and isolated tests. Keep storage credentials and migration access private, and preserve existing application secrets during a storage migration.

A change to production environment variables requires a fresh production build. Do not assume that promoting a preview or redeploying an earlier build changes the environment values captured by that build.

## Migration and verification

Complete builds and isolated acceptance tests before pausing source writes. Use database-enforced, time-limited gates for the transfer. A runner option or environment variable does not itself prevent a live database from changing.

Verify the complete source and destination file sets, including tombstones, against actual byte counts and content hashes. Verify the final database snapshot against the frozen source version and content, then inspect its integrity, references and required archived databases using `inspect-snapshot.mjs`. An earlier live snapshot is insufficient evidence for the final handoff.

Keep the destination isolated from application writers until the final verification succeeds. Preserve private recovery checkpoints, finish all transfer requests, and confirm that temporary transfer writes are closed before changing the live storage path.

The permanent guard in `supabase/migrations/0003_freeze_supabase_after_cloudflare.sql` belongs **after the verified compatibility-forwarder handoff**, while the temporary source gates remain active. It protects the recovery copy; it is not the initial pause for a potentially long export. Follow the private operator runbook for the exact drain periods, deadlines and interruption handling.

If an attempt stops before the handoff, retain the original gateway and allow the temporary gates to expire. Repeat verification under fresh gates before trying again. After the destination begins accepting application writes, keep the source recovery copy protected.

The alternative `migrate.mjs` utility requires its source and destination to be isolated by the operator. Its offline flag is an assertion, not a database lock. Keep the generated manifests private.

## Recovery and cleanup

A code rollback and a storage rollback are different operations. Returning to an older storage copy after new destination writes requires verified reverse synchronization of the current database and files, including deletions. The statements in `rollback-source.sql` remove source guards; they do not synchronize data.

After a successful handoff, remove temporary transfer access, retain private recovery evidence and verify the application through its normal authentication path. Preserve the compatibility path for any older deployment that still depends on it.

## Operational limits

This adapter preserves the application's snapshot-based persistence model. Concurrent writes may wait during storage backoff. Assess actual error rates and latency as traffic changes, and retain the authorization and concurrency guarantees if the persistence model is changed later.
