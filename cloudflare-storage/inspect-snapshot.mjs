// Private migration audit. No network access and no application imports/migrations.
// Required external files follow files.ts, documents.ts, api.ts, snapshots.ts,
// courses.ts and parallel.ts. Calendar files are optional, rebuildable caches.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PRIVATE_DIR = path.resolve(process.env.KKS_MIGRATION_PRIVATE_DIR || path.join(here, '../../kks-migration-private'));
const MAX_DATABASE_BYTES = 128 * 1024 * 1024;
const MAX_TOTAL_BYTES = 512 * 1024 * 1024;
const SNAPSHOT_ID = /^(\d{8}T\d{9}Z)~([a-z_]+)$/;
const sha = value => createHash('sha256').update(value).digest('hex');
const quote = value => '"' + value.replace(/"/g, '""') + '"';
class InspectionError extends Error {}

function privatePath(value, privateDir) {
  const resolved = path.resolve(value);
  if (!resolved.startsWith(privateDir + path.sep)) throw new InspectionError('Input and report paths must remain in the private migration directory');
  return resolved;
}
async function jsonFile(name, privateDir) {
  const file = privatePath(name, privateDir);
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > MAX_TOTAL_BYTES) throw new InspectionError('Invalid or oversized input file');
  return JSON.parse(await fs.readFile(file, 'utf8'));
}
function decode(text) {
  if (typeof text !== 'string' || !text) throw new InspectionError('Missing encoded SQLite data');
  const compressed = text.startsWith('gz:');
  const base64 = compressed ? text.slice(3) : text;
  if (base64.length > MAX_DATABASE_BYTES * 2 || base64.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw new InspectionError('Invalid encoded SQLite data');
  }
  const bytes = Buffer.from(base64, 'base64');
  return compressed ? gunzipSync(bytes, { maxOutputLength: MAX_DATABASE_BYTES }) : bytes;
}
async function savePrivate(name, value, privateDir) {
  const file = privatePath(name, privateDir), temporary = file + '.' + randomUUID() + '.tmp';
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    await fs.writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await fs.rename(temporary, file);
    await fs.chmod(file, 0o600);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

export async function inspectSnapshot({ statePath, manifestPath, reportPath, archiveFilesPath, privateDir = DEFAULT_PRIVATE_DIR }) {
  privateDir = path.resolve(privateDir);
  statePath = privatePath(statePath, privateDir);
  manifestPath = privatePath(manifestPath, privateDir);
  reportPath = privatePath(reportPath, privateDir);
  if ([statePath, manifestPath, archiveFilesPath && privatePath(archiveFilesPath, privateDir)].includes(reportPath)) {
    throw new InspectionError('Report must not overwrite an input');
  }
  const state = await jsonFile(statePath, privateDir);
  if (!state || !Number.isSafeInteger(state.version) || state.version < 1 || typeof state.data !== 'string') {
    throw new InspectionError('Invalid source state envelope');
  }
  const rows = await jsonFile(manifestPath, privateDir);
  if (!Array.isArray(rows)) throw new InspectionError('Manifest must be an array');
  const manifest = new Map();
  for (const row of rows) {
    if (!row || typeof row.name !== 'string' || !row.name || manifest.has(row.name) ||
        !Number.isSafeInteger(row.bytes) || row.bytes < 0 || !/^[a-f0-9]{64}$/i.test(row.sha256)) {
      throw new InspectionError('Invalid or duplicated manifest entry');
    }
    manifest.set(row.name, { name: row.name, bytes: row.bytes, sha256: row.sha256.toLowerCase() });
  }
  const archivePayloads = new Map();
  if (archiveFilesPath) {
    const supplied = await jsonFile(archiveFilesPath, privateDir);
    if (!Array.isArray(supplied)) throw new InspectionError('Archive payloads must be an array of name/data rows');
    for (const row of supplied) {
      if (!row || typeof row.name !== 'string' || typeof row.data !== 'string' || archivePayloads.has(row.name)) {
        throw new InspectionError('Invalid archive payload entry');
      }
      archivePayloads.set(row.name, row.data);
    }
  }

  const report = {
    inspectedAt: new Date().toISOString(), stateVersion: state.version,
    encodedStateSha256: sha(state.data), inputs: { statePath, manifestPath },
    method: {
      sqliteOpen: 'readOnly=true; query_only=ON; trusted_schema=OFF; no app migrations',
      requiredFiles: 'documents/attachments in current, parallel and supplied archive databases; snapshots/course_archives in the live root database',
      embeddedCourses: 'course_slots.data BLOBs recursively inspected',
      historicalBackupIndexes: 'Historical snapshots/course_archives tables inside archive copies are counted but are not treated as the current backup index',
      calendars: 'Calendar files are rebuildable caches and are not required references',
      manifestIsSnapshot: 'Caller must supply a contemporaneous manifest; the final cutover check requires a frozen source'
    },
    manifest: { entries: manifest.size, bytes: [...manifest.values()].reduce((sum, row) => sum + row.bytes, 0) },
    databases: [], references: [], issues: [], archiveFilesNeeded: [], archiveFilesInspected: [],
    archiveLinksWithoutLiveSnapshot: []
  };
  const temporary = await fs.mkdtemp(path.join(privateDir, '.inspection-'));
  await fs.chmod(temporary, 0o700);
  const archives = new Set();
  let totalBytes = 0;

  function reference(scope, table, rowId, name, rawSize, invalidSnapshot = false) {
    const entry = typeof name === 'string' && name ? manifest.get(name) : undefined;
    let status = typeof name !== 'string' || !name ? 'missing-key' :
      invalidSnapshot ? 'invalid-snapshot-id' :
      !entry ? 'missing' : entry.bytes === 0 ? 'empty' : 'present';
    let expectedStoredBytes;
    if (status === 'present' && ['documents', 'attachments'].includes(table) && Number.isSafeInteger(rawSize) && rawSize > 0) {
      expectedStoredBytes = 4 * Math.ceil(rawSize / 3);
      if (entry.bytes !== expectedStoredBytes) status = 'size-mismatch';
    }
    const result = { scope, table, rowId, name: name ?? null, status,
      ...(entry ? { manifestBytes: entry.bytes, manifestSha256: entry.sha256 } : {}),
      ...(expectedStoredBytes !== undefined ? { expectedStoredBytes, originalFileBytes: rawSize } : {}) };
    report.references.push(result);
  }

  async function inspectDatabase(bytes, scope, kind, depth = 0) {
    if (!(bytes instanceof Uint8Array)) throw new InspectionError('Embedded database is not a BLOB');
    bytes = Buffer.from(bytes);
    totalBytes += bytes.byteLength;
    if (depth > 6 || report.databases.length >= 128 || bytes.byteLength > MAX_DATABASE_BYTES || totalBytes > MAX_TOTAL_BYTES) {
      throw new InspectionError('Database inspection resource bound exceeded');
    }
    const record = { scope, kind, bytes: bytes.byteLength, sha256: sha(bytes), integrity: [], foreignKeyViolations: [], tableCounts: {}, schemaVersion: null };
    report.databases.push(record);
    if (bytes.length < 100 || !bytes.subarray(0, 16).equals(Buffer.from('SQLite format 3\0'))) {
      record.integrity = ['Invalid SQLite header'];
      report.issues.push({ scope, kind: 'invalid-sqlite-header' });
      return;
    }
    const filename = path.join(temporary, randomUUID() + '.sqlite');
    await fs.writeFile(filename, bytes, { flag: 'wx', mode: 0o600 });
    let db;
    try {
      db = new DatabaseSync(filename, { readOnly: true, allowExtension: false, enableDoubleQuotedStringLiterals: false });
      db.exec('PRAGMA query_only = ON; PRAGMA trusted_schema = OFF;');
      record.integrity = db.prepare('PRAGMA integrity_check').all().map(row => Object.values(row)[0]);
      record.foreignKeyViolations = db.prepare('PRAGMA foreign_key_check').all().map(row => ({ ...row }));
      if (record.integrity.length !== 1 || record.integrity[0] !== 'ok') {
        report.issues.push({ scope, kind: 'sqlite-integrity' });
        return;
      }
      const tables = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row => row.name));
      const columns = table => new Set(db.prepare('PRAGMA table_info(' + quote(table) + ')').all().map(row => row.name));
      for (const table of tables) record.tableCounts[table] = db.prepare('SELECT COUNT(*) AS n FROM ' + quote(table)).get().n;
      if (tables.has('meta') && columns('meta').has('key') && columns('meta').has('value')) {
        const value = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value;
        if (value !== undefined && Number.isSafeInteger(Number(value))) record.schemaVersion = Number(value);
      }
      if (kind === 'current') {
        for (const table of ['documents', 'attachments', 'snapshots', 'course_archives', 'course_slots']) {
          if (!tables.has(table)) report.issues.push({ scope, table, kind: 'missing-live-table' });
        }
      }
      for (const table of ['documents', 'attachments']) {
        if (!tables.has(table)) continue;
        const cols = columns(table);
        if (!['id', 'kind', 'url'].every(name => cols.has(name))) {
          report.issues.push({ scope, table, kind: 'reference-columns-missing' });
          continue;
        }
        const size = cols.has('size') ? 'size' : 'NULL AS size';
        for (const row of db.prepare('SELECT id, url, ' + size + ' FROM ' + quote(table) + " WHERE kind = 'file'").all()) {
          reference(scope, table, row.id, row.url, row.size);
        }
      }
      if (kind === 'current') {
        const snapshotIds = new Set();
        if (tables.has('snapshots')) {
          for (const row of db.prepare('SELECT id FROM snapshots').all()) {
            snapshotIds.add(row.id);
            reference(scope, 'snapshots', row.id, 'snapshots/' + row.id + '.db', null, !SNAPSHOT_ID.test(row.id));
          }
        }
        if (tables.has('course_archives')) {
          for (const row of db.prepare('SELECT id, snapshot_id FROM course_archives').all()) {
            const name = 'snapshots/' + row.snapshot_id + '.db';
            reference(scope, 'course_archives', row.id, name, null, !SNAPSHOT_ID.test(row.snapshot_id));
            if (!snapshotIds.has(row.snapshot_id)) report.archiveLinksWithoutLiveSnapshot.push({ scope, archiveId: row.id, snapshotId: row.snapshot_id, name });
            archives.add(name);
          }
        }
      }
      if (tables.has('course_slots')) {
        const cols = columns('course_slots');
        if (!cols.has('id') || !cols.has('data')) report.issues.push({ scope, kind: 'embedded-course-columns-missing' });
        else for (const row of db.prepare('SELECT id, data FROM course_slots').all()) {
          await inspectDatabase(row.data, scope + '/slot:' + row.id, kind === 'archive' ? 'archive-slot' : 'parallel', depth + 1);
        }
      }
    } catch (error) {
      if (error instanceof InspectionError) throw error;
      // Native SQLite errors can contain private schema/row details. Keep them
      // only inside this private report, never in stdout/stderr.
      report.issues.push({ scope, kind: 'sqlite-read-error', detail: String(error?.message || 'SQLite read failed') });
    } finally {
      db?.close();
      await fs.rm(filename, { force: true });
    }
  }

  try {
    await inspectDatabase(decode(state.data), 'current', 'current');
    for (const name of archives) {
      const payload = archivePayloads.get(name), expected = manifest.get(name);
      if (payload === undefined) {
        report.archiveFilesNeeded.push(name);
        continue;
      }
      if (!expected || expected.bytes === 0 || Buffer.byteLength(payload) !== expected.bytes || sha(payload) !== expected.sha256) {
        report.issues.push({ kind: 'archive-payload-manifest-mismatch', name });
        report.archiveFilesNeeded.push(name);
        continue;
      }
      await inspectDatabase(decode(payload), 'archive:' + name, 'archive');
      report.archiveFilesInspected.push(name);
    }
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
  const countStatus = status => report.references.filter(ref => ref.status === status).length;
  const requiredMissing = countStatus('missing') + countStatus('missing-key');
  const foreignKeyViolations = report.databases.reduce((n, db) => n + db.foreignKeyViolations.length, 0);
  const integrityOk = report.databases.every(db => db.integrity.length === 1 && db.integrity[0] === 'ok');
  const coverageComplete = report.archiveFilesNeeded.length === 0;
  const referencesOk = report.references.every(ref => ref.status === 'present') && report.archiveLinksWithoutLiveSnapshot.length === 0;
  const passed = integrityOk && referencesOk && coverageComplete && foreignKeyViolations === 0 && report.issues.length === 0;
  report.summary = {
    event: 'snapshot_inspection', passed, stateVersion: state.version, integrityOk, referencesOk, coverageComplete,
    databases: report.databases.length, databaseBytes: totalBytes, rootTables: Object.keys(report.databases[0]?.tableCounts || {}).length,
    requiredReferences: report.references.length, uniqueReferencedFiles: new Set(report.references.map(ref => ref.name).filter(Boolean)).size,
    missingReferences: requiredMissing, emptyReferences: countStatus('empty'), sizeMismatches: countStatus('size-mismatch'),
    invalidSnapshotIds: countStatus('invalid-snapshot-id'), brokenArchiveLinks: report.archiveLinksWithoutLiveSnapshot.length,
    foreignKeyViolations, inspectionIssues: report.issues.length, archivesInspected: report.archiveFilesInspected.length,
    archivesPending: report.archiveFilesNeeded.length, manifestEntries: manifest.size, reportPath
  };
  await savePrivate(reportPath, report, privateDir);
  return report;
}

async function main() {
  const args = process.argv.slice(2), options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!['--state', '--manifest', '--report', '--archive-files', '--private-dir'].includes(args[i]) || !args[i + 1]) {
      throw new InspectionError('Use --state, --manifest, --report, optional --archive-files and --private-dir');
    }
    options[args[i]] = args[i + 1];
  }
  const privateDir = path.resolve(options['--private-dir'] || DEFAULT_PRIVATE_DIR);
  const report = await inspectSnapshot({
    statePath: options['--state'] || path.join(privateDir, 'current-state.json'),
    manifestPath: options['--manifest'] || path.join(privateDir, 'live-source-manifest.json'),
    reportPath: options['--report'] || path.join(privateDir, 'current-state-inspection.json'),
    archiveFilesPath: options['--archive-files'], privateDir
  });
  // Aggregate fields only. All identifiers, names, row details and errors stay
  // inside the private 0600 report.
  console.log(JSON.stringify(report.summary));
  if (!report.summary.passed) process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.umask(0o077);
  main().catch(error => {
    console.error(JSON.stringify({ event: 'snapshot_inspection_failed',
      reason: error instanceof InspectionError ? error.message : 'Private input or read-only inspection failed' }));
    process.exitCode = 1;
  });
}
