import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const html = readFileSync(new URL('dist/client/index.html', root), 'utf8');
const boot = html.match(/<script id="boot-policy">([\s\S]*?)<\/script>/)?.[1];
if (!boot) throw new Error('The built client is missing its boot policy.');
const hash = createHash('sha256').update(boot).digest('base64');
const source = readFileSync(new URL('cloudflare-app/worker.mjs', root), 'utf8');
mkdirSync(new URL('dist/cloudflare/', root), { recursive: true });
writeFileSync(new URL('dist/cloudflare/worker.mjs', root), source.replace('__KKS_BOOT_HASH__', hash));
console.log('Cloudflare client and API gateway ready.');
