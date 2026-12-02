// Preserve the existing kks-store RPC contract; no data is stored in source control.
export const STATE_KEY = 'state.json';
export const fileKey = name => 'files/' + name;

const validVersion = value => Number.isSafeInteger(value) && value >= 0;

function versionOf(object) {
  if (!object) return null;
  const raw = object.customMetadata?.version;
  const v = Number(raw);
  if (!raw || !validVersion(v) || v === 0) throw new Error('invalid state version');
  return v;
}
function textArg(value) {
  if (typeof value !== 'string') throw new TypeError('expected string');
  return value;
}
function nameArg(value) {
  const name = textArg(value);
  if (!name || new TextEncoder().encode(fileKey(name)).length > 1024) throw new TypeError('invalid file name');
  return name;
}
async function load(bucket) {
  const obj = await bucket.get(STATE_KEY);
  if (!obj) return null;
  const row = await obj.json();
  if (row.version !== versionOf(obj) || typeof row.data !== 'string') throw new Error('invalid state object');
  return row;
}
export function createStore(bucket) {
  return {
    async kks_version() {
      return versionOf(await bucket.head(STATE_KEY));
    },
    async kks_load() {
      return (await load(bucket)) ?? [];
    },
    async kks_fetch({ p_have }) {
      const version = versionOf(await bucket.head(STATE_KEY));
      if (version === null || Number(p_have) === version) return { version };
      return (await load(bucket)) ?? { version: null };
    },
    async kks_save({ p_expected, p_data }) {
      const expected = Number(p_expected);
      if (!validVersion(expected) || expected === Number.MAX_SAFE_INTEGER) throw new TypeError('invalid version');
      const data = textArg(p_data);
      const current = await bucket.head(STATE_KEY);
      if (expected === 0 ? current !== null : versionOf(current) !== expected) return false;
      const onlyIf = expected === 0
        ? new Headers({ 'If-None-Match': '*' })
        : new Headers({ 'If-Match': current.httpEtag });
      const version = expected + 1;
      // Include version in the body, not just metadata, so the ETag changes on every save.
      const put = await bucket.put(STATE_KEY, JSON.stringify({ version, data }), {
        onlyIf, customMetadata: { version: String(version) },
        httpMetadata: { contentType: 'application/json', cacheControl: 'no-store' }
      });
      return put !== null;
    },
    async kks_put_file({ p_name, p_data }) {
      await bucket.put(fileKey(nameArg(p_name)), textArg(p_data), {
        httpMetadata: { contentType: 'text/plain', cacheControl: 'no-store' }
      });
      return null;
    },
    async kks_get_file({ p_name }) {
      const object = await bucket.get(fileKey(nameArg(p_name)));
      return object ? (await object.text()) || null : null;
    },
    async kks_delete_file({ p_name }) {
      await bucket.delete(fileKey(nameArg(p_name)));
      return null;
    }
  };
}
