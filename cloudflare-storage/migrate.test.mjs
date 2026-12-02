import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { GetObjectCommand, PutObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { runMigration, MigrationError } from './migrate.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const conflict = (status = 412) => Object.assign(new Error('conditional conflict'), {
  name: status === 412 ? 'PreconditionFailed' : 'ConditionalRequestConflict',
  $metadata: { httpStatusCode: status }
});

class Client {
  objects = new Map();
  calls = [];
  puts = [];
  gets = new Map();
  pageSize = 2;
  beforePut;
  beforeGet;
  beforeList;
  set(key, body, metadata = {}) {
    this.objects.set(key, { bytes: Buffer.from(body), metadata: { ...metadata } });
  }
  async send(command) {
    this.calls.push(command);
    const input = command.input;
    if (command instanceof GetObjectCommand) {
      this.gets.set(input.Key, (this.gets.get(input.Key) || 0) + 1);
      await this.beforeGet?.(input.Key, this.gets.get(input.Key));
      const value = this.objects.get(input.Key);
      if (!value) throw Object.assign(new Error('missing'), { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } });
      return { Body: { transformToByteArray: async () => new Uint8Array(value.bytes) }, Metadata: { ...value.metadata } };
    }
    if (command instanceof PutObjectCommand) {
      this.puts.push(input);
      assert.equal(input.IfNoneMatch, '*', 'every initial write must be create-only');
      await this.beforePut?.(input);
      if (this.objects.has(input.Key)) throw conflict();
      this.set(input.Key, input.Body, input.Metadata);
      return {};
    }
    if (command instanceof ListObjectsV2Command) {
      await this.beforeList?.(input);
      const entries = [...this.objects.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
      const start = Number(input.ContinuationToken || 0);
      const page = entries.slice(start, start + this.pageSize);
      const next = start + page.length;
      return {
        Contents: page.map(([Key, value]) => ({ Key, Size: value.bytes.byteLength })),
        IsTruncated: next < entries.length,
        NextContinuationToken: next < entries.length ? String(next) : undefined
      };
    }
    throw new Error('unexpected command');
  }
}
function source(data = [{ name: 'a', data: 'abc' }]) {
  const source = {
    files: data.map(row => ({ ...row, size: row.size ?? row.data.length })),
    state: { version: 7, data: 'private-snapshot-data' },
    reads: 0, counts: 0, stateReads: 0, hook: undefined
  };
  source.read = async (table, params, count = false) => {
    source.reads++;
    if (table === 'kks_state') source.stateReads++;
    if (table === 'kks_files' && count) source.counts++;
    await source.hook?.(table, params, count);
    if (table === 'kks_state') return { rows: [{ ...source.state }] };
    if (count) return { rows: source.files.slice(0, 1).map(({ name }) => ({ name })), count: source.files.length };
    const rows = [...source.files].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    return { rows: rows.slice(params.offset, params.offset + params.limit).map(row => ({ ...row })) };
  };
  return source;
}
const run = (s, client, overrides = {}) => runMigration({
  read: s.read, client, bucket: 'private-test', offline: true, ...overrides
});

test('full copy verifies content and version, returns a byte/digest manifest, and resumes without writing', async () => {
  const s = source([
    { name: 'private-person-record', data: 'שלום' },
    { name: 'empty-tombstone', data: '' },
    ...Array.from({ length: 12 }, (_, i) => ({ name: 'file-' + i, data: 'value-' + i }))
  ]);
  const client = new Client(), logs = [];
  const result = await run(s, client, { log: (...args) => logs.push(args.join(' ')) });
  assert.equal(result.report.verified, true);
  assert.equal(result.report.fileRows, 14);
  assert.equal(result.report.objects, 15);
  assert.equal(result.report.version, 7);
  const entry = result.manifest.find(row => row.name === 'private-person-record');
  assert.deepEqual(entry, { name: 'private-person-record', bytes: Buffer.byteLength('שלום'), sha256: digest('שלום') });
  assert.equal(result.report.manifestSha256, digest(JSON.stringify(result.manifest)));
  const targetState = client.objects.get('state.json');
  assert.deepEqual(JSON.parse(targetState.bytes.toString()), s.state);
  assert.deepEqual(targetState.metadata, { version: '7' });
  assert.ok(client.gets.get('files/private-person-record') >= 3);
  const writes = client.puts.length;
  const resumed = await run(s, client);
  assert.equal(client.puts.length, writes);
  assert.deepEqual(resumed, result);
  const publicOutput = logs.join('\n') + JSON.stringify(result.report);
  assert.equal(publicOutput.includes('private-person-record'), false);
  assert.equal(publicOutput.includes('private-snapshot-data'), false);
});

test('writing requires an explicit external offline assertion before any I/O', async () => {
  const s = source(), client = new Client();
  await assert.rejects(() => run(s, client, { offline: false }), /Enforce the source write freeze/);
  assert.equal(s.reads, 0);
  assert.equal(client.calls.length, 0);
});

test('verify-only performs no writes and detects a missing destination object', async () => {
  const s = source(), client = new Client();
  await run(s, client);
  const writes = client.puts.length;
  await run(s, client, { verifyOnly: true, offline: false });
  assert.equal(client.puts.length, writes);
  client.objects.delete('files/a');
  await assert.rejects(() => run(s, client, { verifyOnly: true, offline: false }), /Missing target object/);
  assert.equal(client.puts.length, writes);
});

test('conditional conflicts are read back and accepted only for the exact intended object', async () => {
  for (const status of [409, 412]) {
    const s = source(), client = new Client();
    client.beforePut = async input => {
      client.set(input.Key, input.Body, input.Metadata);
      throw conflict(status);
    };
    const result = await run(s, client);
    assert.equal(result.report.verified, true);
    assert.equal(client.objects.get('files/a').bytes.toString(), 'abc');
  }
});

test('a competing creator with different contents is never overwritten', async () => {
  const s = source(), client = new Client();
  client.beforePut = async input => {
    client.set(input.Key, 'another writer');
    throw conflict();
  };
  await assert.rejects(() => run(s, client), /Target differs from source/);
  assert.equal(client.objects.get('files/a').bytes.toString(), 'another writer');
  assert.equal(client.puts.length, 1);
  assert.equal(client.objects.has('state.json'), false);
});

test('a same-name, same-size file edit is detected even when count and state do not change', async () => {
  const s = source(), client = new Client();
  s.hook = (_table, _params, count) => {
    if (count && s.counts === 2) s.files[0].data = 'xyz';
  };
  await assert.rejects(() => run(s, client), /Source file manifest changed/);
  assert.equal(client.objects.get('files/a').bytes.toString(), 'abc');
  assert.equal(client.objects.has('state.json'), false);
  assert.equal(s.state.version, 7);
});

test('a same-count file rename is detected by the complete manifest', async () => {
  const s = source(), client = new Client();
  s.hook = (_table, _params, count) => {
    if (count && s.counts === 2) s.files[0].name = 'renamed';
  };
  await assert.rejects(() => run(s, client), /Source file manifest changed/);
  assert.equal(client.objects.has('state.json'), false);
});

test('source state changes prevent publishing the destination state', async () => {
  const s = source(), client = new Client();
  s.hook = table => {
    if (table === 'kks_state' && s.stateReads === 2) s.state.data = 'changed-snapshot';
  };
  await assert.rejects(() => run(s, client), /Source changed/);
  assert.equal(client.objects.has('state.json'), false);
});

test('a target file changed after copying is detected by final digest verification', async () => {
  const s = source(), client = new Client();
  client.beforeGet = (key, count) => {
    if (key === 'files/a' && count === 3) client.set(key, 'xyz');
  };
  await assert.rejects(() => run(s, client), /Target differs from source/);
  assert.equal(client.objects.has('state.json'), false);
});

test('existing destination state must match both content and version metadata', async () => {
  for (const [body, metadata] of [
    [JSON.stringify({ version: 7, data: 'different-data' }), { version: '7' }],
    [JSON.stringify({ version: 7, data: 'private-snapshot-data' }), { version: '6' }]
  ]) {
    const s = source(), client = new Client();
    client.set('state.json', body, metadata);
    await assert.rejects(() => run(s, client), /Target differs from source/);
    assert.equal(client.objects.get('state.json').bytes.toString(), body);
    assert.equal(client.puts.some(input => input.Key === 'state.json'), false);
  }
});

test('a state metadata change during the final listing cannot pass verification', async () => {
  const s = source(), client = new Client();
  client.beforeList = () => { client.objects.get('state.json').metadata.version = '999'; };
  await assert.rejects(() => run(s, client), /Target differs from source/);
});

test('unexpected destination objects and invalid source records fail safely', async () => {
  const s = source(), client = new Client();
  client.set('unrelated-object', 'private');
  await assert.rejects(() => run(s, client), /Unexpected or duplicated object/);
  const invalid = source([{ name: 'a', data: 'abc', size: 2 }]);
  await assert.rejects(() => run(invalid, new Client()), /Source size mismatch/);
  const duplicates = source([{ name: 'a', data: 'first' }, { name: 'a', data: 'second' }]);
  await assert.rejects(() => run(duplicates, new Client()), /Duplicated source file/);
});

test('an empty file table still verifies the state and full object inventory', async () => {
  const result = await run(source([]), new Client());
  assert.equal(result.report.fileRows, 0);
  assert.equal(result.report.objects, 1);
  assert.deepEqual(result.manifest, []);
});

test('missing or nonnumeric exact source counts are rejected', async () => {
  for (const count of [undefined, NaN, -1, 1.5]) {
    const s = source(), original = s.read;
    s.read = async (table, params, withCount) => {
      const result = await original(table, params, withCount);
      return withCount ? { ...result, count } : result;
    };
    await assert.rejects(() => run(s, new Client()), MigrationError);
  }
});
