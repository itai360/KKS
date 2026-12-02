// Run locally with Node 22+, only against a dedicated, offline private R2 bucket.
// Requires a Supabase server-side key and R2 bucket-scoped S3 credentials.
import { S3Client, GetObjectCommand, PutObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
const required = name => { const value = process.env[name]; if (!value) throw new Error('Missing '+name); return value; };
const source = new URL(required('SUPABASE_URL'));
if (source.protocol !== 'https:' || !source.hostname.endsWith('.supabase.co')) throw new Error('Invalid source');
const sourceKey = required('SUPABASE_SERVICE_ROLE_KEY');
const account = required('CLOUDFLARE_ACCOUNT_ID');
if (!/^[a-f0-9]{32}$/i.test(account)) throw new Error('Invalid account ID');
const bucket = required('KKS_R2_BUCKET');
const client = new S3Client({ region: 'auto', endpoint: 'https://'+account+'.r2.cloudflarestorage.com',
  credentials: { accessKeyId: required('R2_ACCESS_KEY_ID'), secretAccessKey: required('R2_SECRET_ACCESS_KEY') } });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const verifyOnly = process.argv.includes('--verify-only');
if (!verifyOnly && process.env.KKS_MIGRATION_OFFLINE !== 'yes') throw new Error('Freeze source writes and isolate the destination; then set KKS_MIGRATION_OFFLINE=yes');
async function read(table, params, count = false) {
  const url = new URL('/rest/v1/'+table, source);
  for (const [k,v] of Object.entries(params)) url.searchParams.set(k,String(v));
  const res = await fetch(url, { headers: { apikey: sourceKey, ...(sourceKey.startsWith('sb_') ? {} : { Authorization: 'Bearer '+sourceKey }), ...(count ? { Prefer: 'count=exact' } : {}) } });
  if (!res.ok) throw new Error('Source request failed: '+res.status);
  return { rows: await res.json(), count: Number(res.headers.get('content-range')?.split('/').at(-1)) };
}
async function state() {
  const {rows} = await read('kks_state',{select:'version,data',id:'eq.1'});
  if (rows.length !== 1 || !Number.isSafeInteger(rows[0].version) || rows[0].version < 1 || typeof rows[0].data !== 'string') throw new Error('Invalid source state');
  return rows[0];
}
async function get(key) {
  try {
    const r = await client.send(new GetObjectCommand({Bucket:bucket,Key:key}));
    return {bytes:Buffer.from(await r.Body.transformToByteArray()),metadata:r.Metadata??{}};
  } catch (e) { if (e.name==='NoSuchKey' || e.$metadata?.httpStatusCode===404) return null; throw e; }
}
async function copy(key, text, metadata = {}) {
  const bytes = Buffer.from(text,'utf8');
  let existing = await get(key);
  if (!existing) {
    if (verifyOnly) throw new Error('Missing target object');
    await client.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:bytes,Metadata:metadata,ContentType:key==='state.json'?'application/json':'text/plain',CacheControl:'no-store'}));
    existing = await get(key);
  }
  if (!existing || hash(existing.bytes)!==hash(bytes) || Object.entries(metadata).some(([k,v])=>existing.metadata[k]!==v)) throw new Error('Target differs from source; stop, do not overwrite');
}
async function run() {
  const start=await state();
  const first=await read('kks_files',{select:'name',limit:1},true);
  if (!Number.isSafeInteger(first.count) || first.count<0) throw new Error('Cannot establish source file count');
  const expected=first.count;
  const seen=new Set();
  let offset=0, bytes=0;
  while (offset<expected) {
    const {rows}=await read('kks_files',{select:'name,data,size',order:'name.asc',limit:10,offset});
    if (!rows.length) throw new Error('Unexpected end of source');
    for(const row of rows) {
      if(typeof row.name!=='string'||!row.name||typeof row.data!=='string'||seen.has(row.name)) throw new Error('Invalid or duplicated file record');
      if(Buffer.byteLength('files/'+row.name)>1024) throw new Error('R2 key too long');
      if(row.data.length!==row.size) throw new Error('Source size mismatch');
      await copy('files/'+row.name,row.data);
      seen.add(row.name); bytes+=Buffer.byteLength(row.data);
    }
    offset+=rows.length;
    if(offset%100===0||offset===expected) console.log('Verified file rows:',offset,'/',expected);
  }
  const end=await state();
  const last=await read('kks_files',{select:'name',limit:1},true);
  if(start.version!==end.version||hash(start.data)!==hash(end.data)||last.count!==expected) throw new Error('Source changed during migration');
  await copy('state.json',JSON.stringify(start),{version:String(start.version)});
  let token, objects=0;
  do {
    const page=await client.send(new ListObjectsV2Command({Bucket:bucket,ContinuationToken:token}));
    for(const item of page.Contents??[]) {
      if(item.Key!=='state.json' && (!item.Key?.startsWith('files/') || !seen.has(item.Key.slice(6)))) throw new Error('Unexpected object in destination');
      objects++;
    }
    token=page.NextContinuationToken;
  }while(token);
  if(objects!==expected+1)throw new Error('Destination object count mismatch');
  console.log(JSON.stringify({verified:true,version:start.version,fileRows:expected,fileBytes:bytes,objects}));
}
run().catch(e=>{console.error('Migration stopped:',e.name, e.message?.startsWith('Source request failed:')?e.message:'Check configuration, source consistency and destination integrity. No credentials or records printed.');process.exitCode=1;});
