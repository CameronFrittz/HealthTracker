import {ensureSchema, allData} from '../../lib/store.js';

// GET /api/data — everything the page needs to draw itself. Public, read-only.
export async function onRequestGet({env}) {
  await ensureSchema(env.DB);
  return Response.json(await allData(env.DB), {headers: {'cache-control': 'no-store'}});
}
