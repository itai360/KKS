import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { inspectSnapshot } from './inspect-snapshot.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const encode = value => 'gz:' + gzipSync(value).toString('base64');
const snapshotId = '20261202T100000000Z~archive';
const snapshotName = 'snapshots/' + snapshotId + '.db';

async function fixture() {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'kks-snapshot-check-'));
  await fs.chmod(dir, 0o700);
  async function database({ documents = [], attachments = [], snapshots = [], archives = [], slots = [], invalidForeignKey = false } = {}) {
    const filename = path.join(dir, randomUUID() + '.db');
    const db = new DatabaseSync(filename);
    db.exec([
      'PRAGMA journal_mode = DELETE;',
      'PRAGMA foreign_keys = OFF;',
      'CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);',
      "INSERT INTO meta VALUES('schema_version','99');",
      'CREATE TABLE documents(id INTEGER PRIMARY KEY, kind TEXT, url TEXT, size INTEGER);',
      'CREATE TABLE attachments(id INTEGER PRIMARY KEY, kind TEXT, url TEXT, size INTEGER);',
      'CREATE TABLE snapshots(id TEXT PRIMARY KEY);',
      'CREATE TABLE course_archives(id INTEGER PRIMARY KEY, snapshot_id TEXT);',
      'CREATE TABLE course_slots(id INTEGER PRIMARY KEY, data BLOB);',
      'CREATE TABLE parents(id INTEGER PRIMARY KEY);',
      'CREATE TABLE children(id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parents(id));'
    ].join('\n'));
    for (const [table, rows] of [['documents', documents], ['attachments', attachments]]) {
      const insert = db.prepare('INSERT INTO ' + table + '(id,kind,url,size) VALUES(?,?,?,?)');
      for (const row of rows) insert.run(row.id, row.kind || 'file', row.name, row.size ?? null);
    }
    for (const id of snapshots) db.prepare('INSERT INTO snapshots VALUES(?)').run(id);
    for (const [i, id] of archives.entries()) db.prepare('INSERT INTO course_archives VALUES(?,?)').run(i + 1, id);
    for (const [i, bytes] of slots.entries()) db.prepare('INSERT INTO course_slots VALUES(?,?)').run(i + 1, bytes);
    if (invalidForeignKey) db.exec('INSERT INTO children VALUES(1,999)');
    db.close();
    const bytes = await fs.readFile(filename);
    await fs.rm(filename);
    return bytes;
  }
  async function inspect(bytes, files, { archivePayloads, reportName = 'report.json' } = {}) {
    const statePath = path.join(dir, 'state.json'), manifestPath = path.join(dir, 'manifest.json');
    const reportPath = path.join(dir, reportName);
    await fs.writeFile(statePath, JSON.stringify({ version: 12, data: encode(bytes) }), { mode: 0o600 });
    await fs.writeFile(manifestPath, JSON.stringify(files.map(({ name, data }) => ({ name, bytes: Buffer.byteLength(data), sha256: hash(data) }))), { mode: 0o600 });
    let archiveFilesPath;
    if (archivePayloads) {
      archiveFilesPath = path.join(dir, 'archive-files.json');
      await fs.writeFile(archiveFilesPath, JSON.stringify(archivePayloads), { mode: 0o600 });
    }
    const before = hash(await fs.readFile(statePath));
    const report = await inspectSnapshot({ statePath, manifestPath, reportPath, archiveFilesPath, privateDir: dir });
    assert.equal(hash(await fs.readFile(statePath)), before, 'input snapshot must remain unchanged');
    assert.equal((await fs.stat(reportPath)).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(await fs.readFile(reportPath, 'utf8')), report);
    return report;
  }
  return { dir, database, inspect, close: () => fs.rm(dir, { recursive: true, force: true }) };
}

test('read-only inspection checks the live DB, embedded parallel course and backup references', async () => {
  const f = await fixture();
  try {
    const slot = await f.database({ documents: [{ id: 4, name: 'slot-file', size: 3 }] });
    const current = await f.database({
      documents: [{ id: 1, name: 'live-file', size: 3 }, { id: 2, kind: 'link', name: 'https://example.test' }],
      attachments: [{ id: 3, name: 'attachment-file', size: 1 }], slots: [slot],
      snapshots: ['20261202T100000000Z~manual']
    });
    const report = await f.inspect(current, [
      { name: 'live-file', data: 'YWJj' }, { name: 'slot-file', data: 'eHl6' }, { name: 'attachment-file', data: 'YQ==' },
      { name: 'snapshots/20261202T100000000Z~manual.db', data: encode(slot) },
      { name: 'calendar2-optional.ics.gz', data: '' }
    ]);
    assert.equal(report.summary.passed, true);
    assert.equal(report.summary.databases, 2);
    assert.equal(report.summary.requiredReferences, 4);
    assert.equal(report.summary.emptyReferences, 0, 'optional calendar tombstone must not be a required file');
    assert.equal(report.databases[0].tableCounts.documents, 2);
    assert.equal(report.databases[0].schemaVersion, 99);
  } finally { await f.close(); }
});

test('missing, tombstoned and wrong-size file references are separated without printing identifiers', async () => {
  const f = await fixture();
  try {
    const current = await f.database({ documents: [
      { id: 1, name: 'synthetic-private-missing', size: 3 },
      { id: 2, name: 'synthetic-private-empty', size: 3 },
      { id: 3, name: 'synthetic-private-short', size: 6 }
    ] });
    const report = await f.inspect(current, [
      { name: 'synthetic-private-empty', data: '' }, { name: 'synthetic-private-short', data: 'YWJj' }
    ]);
    assert.equal(report.summary.passed, false);
    assert.equal(report.summary.integrityOk, true);
    assert.equal(report.summary.missingReferences, 1);
    assert.equal(report.summary.emptyReferences, 1);
    assert.equal(report.summary.sizeMismatches, 1);
    assert.equal(JSON.stringify(report.summary).includes('synthetic-private-'), false);
    assert.equal(report.references.find(row => row.status === 'missing').rowId, 1);
  } finally { await f.close(); }
});

test('archive payloads are required for complete coverage and historical backup indexes are not live references', async () => {
  const f = await fixture();
  try {
    const archived = await f.database({
      documents: [{ id: 8, name: 'archive-file', size: 3 }],
      snapshots: ['20250101T000000000Z~auto']
    });
    const archiveData = encode(archived);
    const current = await f.database({ snapshots: [snapshotId], archives: [snapshotId] });
    const files = [{ name: snapshotName, data: archiveData }, { name: 'archive-file', data: 'YWJj' }];
    const pending = await f.inspect(current, files);
    assert.equal(pending.summary.passed, false);
    assert.equal(pending.summary.coverageComplete, false);
    assert.equal(pending.summary.archivesPending, 1);
    assert.deepEqual(pending.archiveFilesNeeded, [snapshotName]);
    const complete = await f.inspect(current, files, { archivePayloads: [{ name: snapshotName, data: archiveData }] });
    assert.equal(complete.summary.passed, true);
    assert.equal(complete.summary.databases, 2);
    assert.equal(complete.summary.archivesInspected, 1);
    assert.equal(complete.summary.missingReferences, 0);
  } finally { await f.close(); }
});

test('an archive cannot be considered usable without its live snapshots-table row', async () => {
  const f = await fixture();
  try {
    const archiveData = encode(await f.database());
    const current = await f.database({ archives: [snapshotId] });
    const report = await f.inspect(current, [{ name: snapshotName, data: archiveData }], {
      archivePayloads: [{ name: snapshotName, data: archiveData }]
    });
    assert.equal(report.summary.brokenArchiveLinks, 1);
    assert.equal(report.summary.passed, false);
  } finally { await f.close(); }
});

test('archive payload hashes must match the manifest before decoding', async () => {
  const f = await fixture();
  try {
    const archiveData = encode(await f.database());
    const current = await f.database({ snapshots: [snapshotId], archives: [snapshotId] });
    const report = await f.inspect(current, [{ name: snapshotName, data: archiveData }], {
      archivePayloads: [{ name: snapshotName, data: 'gz:invalid' }]
    });
    assert.equal(report.summary.passed, false);
    assert.equal(report.summary.inspectionIssues, 1);
    assert.equal(report.summary.archivesPending, 1);
    assert.equal(report.summary.databases, 1);
  } finally { await f.close(); }
});

test('foreign-key violations are reported separately from SQLite physical integrity', async () => {
  const f = await fixture();
  try {
    const report = await f.inspect(await f.database({ invalidForeignKey: true }), []);
    assert.equal(report.summary.integrityOk, true);
    assert.equal(report.summary.foreignKeyViolations, 1);
    assert.equal(report.summary.passed, false);
  } finally { await f.close(); }
});

test('an invalid SQLite header fails inspection and is kept in the private report', async () => {
  const f = await fixture();
  try {
    const report = await f.inspect(Buffer.from('not a SQLite database'), []);
    assert.equal(report.summary.passed, false);
    assert.equal(report.summary.integrityOk, false);
    assert.equal(report.summary.inspectionIssues, 1);
  } finally { await f.close(); }
});

test('an explicit private directory still rejects input or report paths outside it', async () => {
  const f = await fixture();
  try {
    await assert.rejects(() => inspectSnapshot({
      statePath: path.join(f.dir, 'state.json'),
      manifestPath: path.join(f.dir, 'manifest.json'),
      reportPath: path.join(tmpdir(), 'outside-private-report-' + randomUUID() + '.json'),
      privateDir: f.dir
    }), /must remain in the private migration directory/);
  } finally { await f.close(); }
});
