// Run with Node 22+ against a dedicated, offline private R2 bucket.
// Requires a Supabase server-side key and bucket-scoped R2 S3 credentials.
// KKS_MIGRATION_OFFLINE=yes is an operator assertion, not a lock or write freeze.
// Enforce the source write freeze and isolate the destination externally for the
// entire copy, both full manifest scans, verification and subsequent cutover.
import { S3Client, GetObjectCommand, PutObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MAX_DATA_BYTES, STATE_KEY, fileKey } from './store.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export class MigrationError extends Error {}

function sourceState(rows) {
  const row = rows?.[0];
  if (!Array.isArray(rows) || rows.length !== 1 || !row || !Number.isSafeInteger(row.version) ||
      row.version < 1 || typeof row.data !== 'string' || !row.data) throw new MigrationError('Invalid source state');
  if (Buffer.byteLength(row.data) > MAX_DATA_BYTES) throw new MigrationError('Source state exceeds storage limit');
  return { version: row.version, data: row.data };
}
function fileRecord(row) {
  if (!row || typeof row.name !== 'string' || !row.name || typeof row.data !== 'string') {
    throw new MigrationError('Invalid file record');
  }
  if (Buffer.byteLength(fileKey(row.name)) > 1024) throw new MigrationError('R2 key too long');
  if (!Number.isSafeInteger(row.size) || row.size < 0 || row.data.length !== row.size) {
    throw new MigrationError('Source size mismatch');
  }
  const bytes = Buffer.byteLength(row.data, 'utf8');
  if (bytes > MAX_DATA_BYTES) throw new MigrationError('Source file exceeds storage limit');
  return { name: row.name, bytes, sha256: hash(row.data) };
}
const conditionalConflict = error =>
  [409, 412].includes(error?.$metadata?.httpStatusCode) ||
  ['PreconditionFailed', 'ConditionalRequestConflict'].includes(error?.name);

export async function runMigration({ read, client, bucket, verifyOnly = false, offline = false, log = () => {} }) {
  if (!verifyOnly && offline !== true) {
    throw new MigrationError('Enforce the source write freeze and isolate the destination before setting KKS_MIGRATION_OFFLINE=yes');
  }
  if (!bucket || typeof read !== 'function' || !client?.send) throw new MigrationError('Invalid migration configuration');

  async function state() {
    const { rows } = await read('kks_state', { select: 'version,data', id: 'eq.1' });
    return sourceState(rows);
  }
  async function fileCount() {
    const { count } = await read('kks_files', { select: 'name', limit: 1 }, true);
    if (!Number.isSafeInteger(count) || count < 0) throw new MigrationError('Cannot establish source file count');
    return count;
  }
  async function get(key) {
    try {
      const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if (!result.Body) throw new MigrationError('Missing target object content');
      return { bytes: Buffer.from(await result.Body.transformToByteArray()), metadata: result.Metadata ?? {} };
    } catch (error) {
      if (error.name === 'NoSuchKey' || error.$metadata?.httpStatusCode === 404) return null;
      throw error;
    }
  }
  function matches(object, expected, metadata = {}) {
    return object && object.bytes.byteLength === expected.bytes && hash(object.bytes) === expected.sha256 &&
      Object.entries(metadata).every(([key, value]) => object.metadata[key] === value);
  }
  async function verify(key, expected, metadata = {}) {
    if (!matches(await get(key), expected, metadata)) {
      throw new MigrationError('Target differs from source; stop, do not overwrite');
    }
  }
  async function copy(key, text, metadata = {}) {
    const bytes = Buffer.from(text, 'utf8');
    const expected = { bytes: bytes.byteLength, sha256: hash(bytes) };
    let existing = await get(key);
    if (!existing) {
      if (verifyOnly) throw new MigrationError('Missing target object');
      try {
        await client.send(new PutObjectCommand({
          Bucket: bucket, Key: key, Body: bytes, Metadata: metadata,
          IfNoneMatch: '*', ContentType: key === STATE_KEY ? 'application/json' : 'text/plain', CacheControl: 'no-store'
        }));
      } catch (error) {
        // Another creator, or a retry after a lost success response, may have
        // created the object since GET. Read it back; never replace its contents.
        if (!conditionalConflict(error)) throw error;
      }
      existing = await get(key);
    }
    if (!matches(existing, expected, metadata)) {
      throw new MigrationError('Target differs from source; stop, do not overwrite');
    }
  }
  async function scanFiles(expected, visit) {
    const manifest = new Map();
    let offset = 0;
    while (offset < expected) {
      const { rows } = await read('kks_files', {
        select: 'name,data,size', order: 'name.asc', limit: Math.min(10, expected - offset), offset
      });
      if (!Array.isArray(rows) || !rows.length || offset + rows.length > expected) {
        throw new MigrationError('Unexpected source file count during scan');
      }
      for (const row of rows) {
        const entry = fileRecord(row);
        if (manifest.has(entry.name)) throw new MigrationError('Duplicated source file record');
        manifest.set(entry.name, entry);
        await visit(row, entry);
      }
      offset += rows.length;
      if (offset % 100 === 0 || offset === expected) log('Verified file rows:', offset, '/', expected);
    }
    return manifest;
  }

  const start = await state();
  const expected = await fileCount();
  const manifest = await scanFiles(expected, row => copy(fileKey(row.name), row.data));
  if (await fileCount() !== expected) throw new MigrationError('Source changed during migration');

  // Counts and the SQLite state version cannot detect an independent overwrite
  // of an existing file. Re-read every source payload and compare its digest.
  const finalManifest = await scanFiles(expected, async (_row, entry) => {
    const original = manifest.get(entry.name);
    if (!original || original.bytes !== entry.bytes || original.sha256 !== entry.sha256) {
      throw new MigrationError('Source file manifest changed during migration');
    }
    // Recheck the target as well, including objects that existed before the run.
    await verify(fileKey(entry.name), original);
  });
  if (finalManifest.size !== manifest.size) throw new MigrationError('Source file manifest changed during migration');

  const end = await state();
  if (start.version !== end.version || hash(start.data) !== hash(end.data) || await fileCount() !== expected) {
    throw new MigrationError('Source changed during migration');
  }
  const stateText = JSON.stringify(start);
  await copy(STATE_KEY, stateText, { version: String(start.version) });

  const objectKeys = new Set(), tokens = new Set();
  let token;
  do {
    const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }));
    for (const item of page.Contents ?? []) {
      const entry = item.Key === STATE_KEY
        ? { bytes: Buffer.byteLength(stateText) }
        : item.Key?.startsWith('files/') ? manifest.get(item.Key.slice(6)) : undefined;
      if (!entry || objectKeys.has(item.Key)) throw new MigrationError('Unexpected or duplicated object in destination');
      if (item.Size !== undefined && item.Size !== entry.bytes) throw new MigrationError('Destination object size mismatch');
      objectKeys.add(item.Key);
    }
    token = page.NextContinuationToken;
    if (page.IsTruncated && !token) throw new MigrationError('Incomplete destination object listing');
    if (token && tokens.has(token)) throw new MigrationError('Repeated destination listing page');
    if (token) tokens.add(token);
  } while (token);
  if (objectKeys.size !== expected + 1) throw new MigrationError('Destination object count mismatch');
  // Verify the published state content and version metadata once more at the end.
  await verify(STATE_KEY, { bytes: Buffer.byteLength(stateText), sha256: hash(stateText) }, { version: String(start.version) });
  const entries = [...manifest.values()].sort((a, b) => Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)));
  const report = {
    verified: true, version: start.version, fileRows: expected,
    fileBytes: entries.reduce((total, entry) => total + entry.bytes, 0),
    objects: objectKeys.size, manifestSha256: hash(JSON.stringify(entries))
  };
  // The full manifest is returned to the caller, never printed with private names.
  return { report, manifest: entries };
}

async function main() {
  const required = name => {
    const value = process.env[name];
    if (!value) throw new MigrationError('Missing ' + name);
    return value;
  };
  const source = new URL(required('SUPABASE_URL'));
  if (source.protocol !== 'https:' || !source.hostname.endsWith('.supabase.co')) throw new MigrationError('Invalid source');
  const sourceKey = required('SUPABASE_SERVICE_ROLE_KEY');
  const account = required('CLOUDFLARE_ACCOUNT_ID');
  if (!/^[a-f0-9]{32}$/i.test(account)) throw new MigrationError('Invalid account ID');
  const bucket = required('KKS_R2_BUCKET');
  const client = new S3Client({
    region: 'auto', endpoint: 'https://' + account + '.r2.cloudflarestorage.com',
    credentials: { accessKeyId: required('R2_ACCESS_KEY_ID'), secretAccessKey: required('R2_SECRET_ACCESS_KEY') }
  });
  async function read(table, params, count = false) {
    const url = new URL('/rest/v1/' + table, source);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    const response = await fetch(url, { headers: {
      apikey: sourceKey, ...(sourceKey.startsWith('sb_') ? {} : { Authorization: 'Bearer ' + sourceKey }),
      ...(count ? { Prefer: 'count=exact' } : {})
    } });
    if (!response.ok) throw new MigrationError('Source request failed: ' + response.status);
    const total = response.headers.get('content-range')?.split('/').at(-1);
    return { rows: await response.json(), count: total && /^\d+$/.test(total) ? Number(total) : NaN };
  }
  try {
    const { report } = await runMigration({
      read, client, bucket, verifyOnly: process.argv.includes('--verify-only'),
      offline: process.env.KKS_MIGRATION_OFFLINE === 'yes', log: (...args) => console.log(...args)
    });
    console.log(JSON.stringify(report));
  } finally {
    client.destroy();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error('Migration stopped:', error instanceof MigrationError
      ? error.message : 'Check configuration, source consistency and destination integrity. No credentials or records printed.');
    process.exitCode = 1;
  });
}
