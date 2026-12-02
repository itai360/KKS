import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createStore, STATE_KEY, MAX_DATA_BYTES, InvalidArgumentsError,
  PayloadTooLargeError, StorageNotInitializedError, StorageUnavailableError
} from './store.mjs';

class Bucket {
  objects = new Map();
  serial = 0;
  async head(key) { return this.objects.get(key) ?? null; }
  async get(key) { return this.objects.get(key) ?? null; }
  async put(key, body, options = {}) {
    const old = this.objects.get(key), h = options.onlyIf;
    if (h?.get('If-None-Match') === '*' && old) return null;
    if (h?.has('If-Match') && h.get('If-Match') !== old?.httpEtag) return null;
    const obj = {
      httpEtag: '"' + (++this.serial) + '"',
      customMetadata: options.customMetadata,
      size: Buffer.byteLength(body),
      json: async () => JSON.parse(body),
      text: async () => body
    };
    this.objects.set(key, obj);
    return obj;
  }
  async delete(key) { this.objects.delete(key); }
}
const fast = { sleep: async () => {}, random: () => 0 };
const r2Error = (code, status) => Object.assign(new Error('R2 put failed (' + code + ')'), { status });
async function initialized() {
  const bucket = new Bucket();
  await createStore(bucket, { allowEmpty: true, ...fast }).kks_save({ p_expected: 0, p_data: 'one' });
  return bucket;
}

test('explicit bootstrap, array load contract, fetch and stale write protection', async () => {
  const s = createStore(new Bucket(), { allowEmpty: true, ...fast });
  assert.equal(await s.kks_version(), null);
  assert.deepEqual(await s.kks_load(), []);
  assert.deepEqual(await s.kks_fetch({ p_have: -1 }), { version: null });
  assert.equal(await s.kks_save({ p_expected: 0, p_data: 'one' }), true);
  assert.deepEqual(await s.kks_load(), [{ version: 1, data: 'one' }]);
  assert.equal(await s.kks_save({ p_expected: 0, p_data: 'other' }), false);
  assert.deepEqual(await s.kks_fetch({ p_have: 1 }), { version: 1 });
  assert.deepEqual(await s.kks_fetch({ p_have: -1 }), { version: 1, data: 'one' });
  const writes = await Promise.all([
    s.kks_save({ p_expected: 1, p_data: 'two' }),
    s.kks_save({ p_expected: 1, p_data: 'other' })
  ]);
  assert.equal(writes.filter(Boolean).length, 1);
  assert.equal(await s.kks_version(), 2);
});

test('production fails closed for every operation against an empty destination', async () => {
  const bucket = new Bucket(), s = createStore(bucket, fast);
  for (const run of [
    () => s.kks_version(), () => s.kks_load(), () => s.kks_fetch({ p_have: -1 }),
    () => s.kks_save({ p_expected: 0, p_data: 'must not bootstrap' }),
    () => s.kks_put_file({ p_name: 'a', p_data: 'file' }),
    () => s.kks_get_file({ p_name: 'a' }), () => s.kks_delete_file({ p_name: 'a' })
  ]) await assert.rejects(run, StorageNotInitializedError);
  assert.equal(bucket.objects.size, 0);
});

test('only one concurrent bootstrap can win', async () => {
  const s = createStore(new Bucket(), { allowEmpty: true, ...fast });
  const result = await Promise.all([
    s.kks_save({ p_expected: 0, p_data: 'first' }),
    s.kks_save({ p_expected: 0, p_data: 'second' })
  ]);
  assert.equal(result.filter(Boolean).length, 1);
  assert.equal(await s.kks_version(), 1);
});

test('R2 rate errors back off, retain the original predicate and eventually save', async () => {
  const bucket = await initialized(), original = bucket.put.bind(bucket);
  const sleeps = [], predicates = [];
  let calls = 0;
  bucket.put = async (key, body, options) => {
    predicates.push(options.onlyIf.get('If-Match'));
    if (++calls < 3) throw r2Error(10058, 429);
    return original(key, body, options);
  };
  const s = createStore(bucket, { sleep: async ms => sleeps.push(ms), random: () => 0 });
  assert.equal(await s.kks_save({ p_expected: 1, p_data: 'two' }), true);
  assert.deepEqual(sleeps, [1100, 2200]);
  assert.deepEqual(predicates, ['"1"', '"1"', '"1"']);
  assert.deepEqual(await s.kks_load(), [{ version: 2, data: 'two' }]);
});

test('a competing write during backoff is never overwritten', async () => {
  const bucket = await initialized(), original = bucket.put.bind(bucket);
  let calls = 0;
  bucket.put = async (...args) => {
    if (++calls === 1) throw r2Error(10058, 429);
    return original(...args);
  };
  const s = createStore(bucket, {
    random: () => 0,
    sleep: async () => {
      await original(STATE_KEY, JSON.stringify({ version: 2, data: 'winner' }), {
        onlyIf: new Headers({ 'If-Match': '"1"' }), customMetadata: { version: '2' }
      });
    }
  });
  assert.equal(await s.kks_save({ p_expected: 1, p_data: 'loser' }), false);
  assert.deepEqual(await s.kks_load(), [{ version: 2, data: 'winner' }]);
});

test('retrying bootstrap retains If-None-Match and cannot overwrite another bootstrap', async () => {
  const bucket = new Bucket(), original = bucket.put.bind(bucket);
  let calls = 0;
  bucket.put = async (...args) => {
    assert.equal(args[2].onlyIf.get('If-None-Match'), '*');
    if (++calls === 1) throw r2Error(10058, 429);
    return original(...args);
  };
  const s = createStore(bucket, {
    allowEmpty: true, random: () => 0,
    sleep: async () => original(STATE_KEY, JSON.stringify({ version: 1, data: 'winner' }), { customMetadata: { version: '1' } })
  });
  assert.equal(await s.kks_save({ p_expected: 0, p_data: 'loser' }), false);
  assert.deepEqual(await s.kks_load(), [{ version: 1, data: 'winner' }]);
});

test('a response lost after commit is reported as success, without replaying the edit', async () => {
  const bucket = await initialized(), original = bucket.put.bind(bucket);
  let calls = 0;
  bucket.put = async (...args) => {
    const result = await original(...args);
    if (++calls === 1) throw r2Error(10043, 503);
    return result;
  };
  const s = createStore(bucket, fast);
  assert.equal(await s.kks_save({ p_expected: 1, p_data: 'two' }), true);
  assert.equal(calls, 2);
  assert.deepEqual(await s.kks_load(), [{ version: 2, data: 'two' }]);
});

test('an ambiguous commit superseded by another writer fails without signaling replay', async () => {
  const bucket = await initialized(), original = bucket.put.bind(bucket);
  let calls = 0;
  bucket.put = async (...args) => {
    const result = await original(...args);
    if (++calls === 1) throw r2Error(10001, 500);
    return result;
  };
  const s = createStore(bucket, {
    random: () => 0,
    sleep: async () => original(STATE_KEY, JSON.stringify({ version: 3, data: 'later edit' }), {
      onlyIf: new Headers({ 'If-Match': '"2"' }), customMetadata: { version: '3' }
    })
  });
  await assert.rejects(() => s.kks_save({ p_expected: 1, p_data: 'two' }), StorageUnavailableError);
  assert.deepEqual(await s.kks_load(), [{ version: 3, data: 'later edit' }]);
});

test('rate retry attempts and total backoff are bounded', async () => {
  const bucket = await initialized();
  let calls = 0;
  const delays = [];
  bucket.put = async () => { calls++; throw r2Error(10058, 429); };
  const s = createStore(bucket, { sleep: async ms => delays.push(ms), random: () => 0 });
  await assert.rejects(() => s.kks_save({ p_expected: 1, p_data: 'two' }), StorageUnavailableError);
  assert.equal(calls, 6);
  assert.deepEqual(delays, [1100, 2200, 4000, 4000, 4000]);
  assert.equal(await s.kks_version(), 1);
});

test('permanent errors are not retried and transient reads can recover', async () => {
  const bucket = await initialized(), originalHead = bucket.head.bind(bucket);
  let reads = 0, writes = 0;
  bucket.head = async (...args) => {
    if (++reads === 1) throw r2Error(10043, 503);
    return originalHead(...args);
  };
  bucket.put = async () => { writes++; throw Object.assign(new Error('denied'), { status: 403 }); };
  const s = createStore(bucket, fast);
  await assert.rejects(() => s.kks_save({ p_expected: 1, p_data: 'two' }), /denied/);
  assert.equal(reads, 2);
  assert.equal(writes, 1);
});

test('file contract, tombstones and UTF-8 names are preserved', async () => {
  const bucket = await initialized(), s = createStore(bucket, fast);
  await s.kks_put_file({ p_name: 'a/קובץ', p_data: 'abc' });
  assert.equal(await s.kks_get_file({ p_name: 'a/קובץ' }), 'abc');
  assert.equal(bucket.objects.has('files/a/קובץ'), true);
  await s.kks_put_file({ p_name: 'empty', p_data: '' });
  assert.equal(await s.kks_get_file({ p_name: 'empty' }), null);
  await s.kks_delete_file({ p_name: 'a/קובץ' });
  assert.equal(await s.kks_get_file({ p_name: 'a/קובץ' }), null);
  assert.equal(await s.kks_version(), 1);
});

test('file throttling is retried but ambiguous file overwrites are not repeated', async () => {
  const bucket = await initialized(), original = bucket.put.bind(bucket);
  let calls = 0;
  bucket.put = async (...args) => {
    if (++calls === 1) throw r2Error(10058, 429);
    return original(...args);
  };
  const s = createStore(bucket, fast);
  await s.kks_put_file({ p_name: 'a', p_data: 'abc' });
  assert.equal(calls, 2);
  calls = 0;
  bucket.put = async () => { calls++; throw r2Error(10043, 503); };
  await assert.rejects(() => s.kks_put_file({ p_name: 'a', p_data: 'other' }), StorageUnavailableError);
  assert.equal(calls, 1);
});

test('invalid versions and oversized UTF-8 data are rejected before writing', async () => {
  const bucket = await initialized(), s = createStore(bucket, fast);
  for (const version of [-1, 1.5, NaN, '1', null, false, Number.MAX_SAFE_INTEGER]) {
    await assert.rejects(() => s.kks_save({ p_expected: version, p_data: 'two' }), InvalidArgumentsError);
  }
  for (const have of [-2, 1.5, '1', null]) {
    await assert.rejects(() => s.kks_fetch({ p_have: have }), InvalidArgumentsError);
  }
  await assert.rejects(() => s.kks_save({ p_expected: 1, p_data: '' }), InvalidArgumentsError);
  await assert.rejects(() => s.kks_put_file({ p_name: 'a', p_data: 'a'.repeat(MAX_DATA_BYTES + 1) }), PayloadTooLargeError);
  await assert.rejects(() => s.kks_save({ p_expected: 1, p_data: 'א'.repeat(MAX_DATA_BYTES / 2 + 1) }), PayloadTooLargeError);
  await assert.rejects(() => s.kks_get_file({ p_name: 'א'.repeat(510) }), InvalidArgumentsError);
  await assert.rejects(() => s.kks_get_file({ p_name: '' }), InvalidArgumentsError);
  assert.equal(bucket.objects.size, 1);
  assert.equal(await s.kks_version(), 1);
});

test('corrupt state metadata or body cannot be served as a valid database', async () => {
  const bucket = new Bucket(), s = createStore(bucket, fast);
  await bucket.put(STATE_KEY, JSON.stringify({ version: 2, data: 'two' }), { customMetadata: { version: '1' } });
  await assert.rejects(() => s.kks_load(), /invalid state object/);
  await bucket.put(STATE_KEY, JSON.stringify({ version: 2, data: 'two' }), { customMetadata: { version: '0' } });
  await assert.rejects(() => s.kks_version(), /invalid state version/);
});
