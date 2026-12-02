import { createRemoteJWKSet, jwtVerify } from 'jose';
import { createStore } from './store.mjs';

const keys = new Map();
const reply = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
});

async function authorized(request, env) {
  const { VERCEL_TEAM_SLUG: slug, VERCEL_TEAM_ID: team, VERCEL_PROJECT_ID: project } = env;
  if (!slug || !team || !project || !/^[a-zA-Z0-9-]+$/.test(slug)) return false;
  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') || '');
  if (!match) return false;
  const issuer = 'https://oidc.vercel.com/' + slug;
  try {
    if (!keys.has(issuer)) keys.set(issuer, createRemoteJWKSet(new URL(issuer + '/.well-known/jwks')));
    const { payload } = await jwtVerify(match[1], keys.get(issuer), {
      issuer, audience: 'https://vercel.com/' + slug, algorithms: ['RS256'],
      requiredClaims: ['exp', 'owner_id', 'project_id', 'environment']
    });
    return payload.owner_id === team && payload.project_id === project && payload.environment === 'production';
  } catch { return false; }
}

export default {
  async fetch(request, env) {
    if (request.method !== 'POST') return reply(405, { message: 'method not allowed' });
    if (!(await authorized(request, env))) return reply(401, { message: 'unauthorized' });
    let body;
    try { body = await request.json(); } catch { return reply(400, { message: 'bad request' }); }
    if (!body || typeof body.fn !== 'string' || (body.args != null && (typeof body.args !== 'object' || Array.isArray(body.args)))) {
      return reply(400, { message: 'bad request' });
    }
    const ops = createStore(env.KKS_BUCKET);
    if (!Object.hasOwn(ops, body.fn)) return reply(404, { message: 'unknown operation' });
    try { return reply(200, await ops[body.fn](body.args ?? {})); }
    catch (e) {
      // Never log request data, file names, authorization tokens or database contents.
      return reply(e instanceof TypeError ? 400 : 500, { message: 'storage error' });
    }
  }
};
