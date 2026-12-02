// Preserve the existing kks-store RPC contract; no data is stored in source control.
export const STATE_KEY = 'state.json';
export const MAX_DATA_BYTES = 8 * 1024 * 1024;
export const MAX_REQUEST_BYTES = MAX_DATA_BYTES + 16 * 1024;
export const fileKey = name => 'files/' + name;

export class InvalidArgumentsError extends TypeError {}
export class PayloadTooLargeError extends Error {}
export class StorageUnavailableError extends Error {}
export class StorageNotInitializedError extends StorageUnavailableError {}

const encoder = new TextEncoder();
const validVersion = value => Number.isSafeInteger(value) && value >= 0;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function versionOf(object) {
  if (!object) return null;
  const raw = object.customMetadata?.version;
  const v = Number(raw);
  if (!raw || !validVersion(v) || v === 0) throw new Error('invalid state version');
  return v;
}
function textArg(value, maxBytes = MAX_DATA_BYTES) {
  if (typeof value !== 'string') throw new InvalidArgumentsError('expected string');
  if (value.length > maxBytes || encoder.encode(value).byteLength > maxBytes) {
    throw new PayloadTooLargeError('payload too large');
  }
  return value;
}
function nameArg(value) {
  if (typeof value !== 'string' || !value || encoder.encode(fileKey(value)).byteLength > 1024) {
    throw new InvalidArgumentsError('invalid file name');
  }
  return value;
}

function retryKind(error) {
  // Workers binding errors expose the R2 code in their message; test/adaptor
  // implementations may also expose code/status directly. Never log the message.
  const code = Number(error?.code) || Number(/\b(10058|10043|10001)\b/.exec(error?.message || '')?.[1]);
  const status = Number(error?.status ?? error?.statusCode);
  if (code === 10058 || status === 429) return 'rate';
  if (code === 10043 || code === 10001 || [500, 502, 503, 504].includes(status)) return 'transient';
  return null;
}

export function createStore(bucket, { allowEmpty = false, sleep = wait, random = Math.random } = {}) {
  if (!bucket || typeof bucket.head !== 'function' || typeof bucket.put !== 'function') {
    throw new StorageUnavailableError('storage unavailable');
  }

  async function retry(operation, { rateOnly = false } = {}) {
    for (let attempt = 0; ; attempt++) {
      try { return await operation(); }
      catch (error) {
        const kind = retryKind(error);
        if (!kind) throw error;
        if (attempt === 5 || (rateOnly && kind !== 'rate')) {
          throw new StorageUnavailableError('storage temporarily unavailable');
        }
        // R2 allows one write per second to a particular key. Start above that
        // interval, cap the wait, and add jitter so concurrent requests separate.
        await sleep(Math.min(1100 * 2 ** attempt, 4000) + Math.floor(random() * 250));
      }
    }
  }
  function requireState(object) {
    if (!object && !allowEmpty) throw new StorageNotInitializedError('storage not initialized');
    return object;
  }
  async function head() {
    return requireState(await retry(() => bucket.head(STATE_KEY)));
  }
  async function load() {
    const obj = requireState(await retry(() => bucket.get(STATE_KEY)));
    if (!obj) return null;
    if (obj.size > MAX_REQUEST_BYTES) throw new Error('invalid state size');
    const row = await obj.json();
    if (!row || row.version !== versionOf(obj) || typeof row.data !== 'string' || !row.data ||
        row.data.length > MAX_DATA_BYTES || encoder.encode(row.data).byteLength > MAX_DATA_BYTES) {
      throw new Error('invalid state object');
    }
    return { version: row.version, data: row.data };
  }
  async function ensureFileStore() {
    // Also fail closed for file writes if the production binding points to an
    // empty bucket. Initializing a new test environment is an explicit opt-in.
    if (!allowEmpty) versionOf(await head());
  }

  return {
    async kks_version() {
      return versionOf(await head());
    },
    async kks_load() {
      const row = await load();
      return row ? [row] : [];
    },
    async kks_fetch({ p_have }) {
      if (!Number.isSafeInteger(p_have) || p_have < -1) throw new InvalidArgumentsError('invalid version');
      const version = versionOf(await head());
      if (version === null || p_have === version) return { version };
      return (await load()) ?? { version: null };
    },
    async kks_save({ p_expected, p_data }) {
      const expected = p_expected;
      if (!validVersion(expected) || expected === Number.MAX_SAFE_INTEGER) throw new InvalidArgumentsError('invalid version');
      const data = textArg(p_data);
      if (!data) throw new InvalidArgumentsError('empty state');
      const current = await head();
      if (expected === 0 ? current !== null : versionOf(current) !== expected) return false;
      const onlyIf = expected === 0
        ? new Headers({ 'If-None-Match': '*' })
        : new Headers({ 'If-Match': current.httpEtag });
      const version = expected + 1;
      // Freeze this version and predicate across retries. Refreshing the ETag
      // after throttling could overwrite another instance's successful edit.
      const body = JSON.stringify({ version, data });
      const options = {
        onlyIf, customMetadata: { version: String(version) },
        httpMetadata: { contentType: 'application/json', cacheControl: 'no-store' }
      };
      let uncertainWrite = false;
      try {
        const put = await retry(async () => {
          try { return await bucket.put(STATE_KEY, body, options); }
          catch (error) {
            if (retryKind(error) === 'transient') uncertainWrite = true;
            throw error;
          }
        });
        if (put !== null) return true;
        if (!uncertainWrite) return false;
      } catch (error) {
        if (!uncertainWrite || !(error instanceof StorageUnavailableError)) throw error;
      }
      // A transient failure can arrive after R2 committed the write. Returning
      // false then would make cloud.ts replay an edit that already succeeded.
      const stored = await load();
      if (stored?.version === version) return stored.data === data;
      // A later writer may already have superseded our candidate. Its history
      // cannot be proved from a snapshot, so do not tell the caller to replay.
      throw new StorageUnavailableError('state write outcome unavailable');
    },
    async kks_put_file({ p_name, p_data }) {
      const key = fileKey(nameArg(p_name));
      const data = textArg(p_data);
      await ensureFileStore();
      await retry(() => bucket.put(key, data, {
        httpMetadata: { contentType: 'text/plain', cacheControl: 'no-store' }
      }), { rateOnly: true });
      return null;
    },
    async kks_get_file({ p_name }) {
      const key = fileKey(nameArg(p_name));
      await ensureFileStore();
      const object = await retry(() => bucket.get(key));
      if (!object) return null;
      if (object.size > MAX_DATA_BYTES) throw new Error('invalid file size');
      return (await object.text()) || null;
    },
    async kks_delete_file({ p_name }) {
      const key = fileKey(nameArg(p_name));
      await ensureFileStore();
      await retry(() => bucket.delete(key), { rateOnly: true });
      return null;
    }
  };
}
