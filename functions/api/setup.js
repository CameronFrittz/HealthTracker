import {ensureSchema, sha256} from '../../lib/store.js';

// POST /api/setup {token} — stores the write token's hash. Works once; after that it refuses.
export async function onRequestPost({env, request}) {
  await ensureSchema(env.DB);
  const existing = await env.DB.prepare(`SELECT value FROM meta WHERE key = 'token_hash'`).first();
  if (existing) return Response.json({error: 'already set up'}, {status: 409});
  const {token} = await request.json().catch(() => ({}));
  if (typeof token !== 'string' || token.length < 32) return Response.json({error: 'token must be at least 32 characters'}, {status: 400});
  await env.DB.prepare(`INSERT INTO meta (key, value) VALUES ('token_hash', ?)`).bind(await sha256(token)).run();
  return Response.json({ok: true});
}
