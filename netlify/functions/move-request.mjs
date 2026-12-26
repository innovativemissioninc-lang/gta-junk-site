// "Text me my price" on /heavy-item-helper/. Logic: netlify/lib/crm-move-request.js
import { getStore } from '@netlify/blobs';
import move from '../lib/crm-move-request.js';

const SITE = 'https://gtajunkandpropertycleanout.ca';

export default async (req, context) => {
  const origin = req.headers.get('origin');
  if (origin && origin !== SITE) return Response.json({ error: 'origin' }, { status: 403 });
  const raw = await req.text();
  if (raw.length > 4000) return Response.json({ error: 'size' }, { status: 413 });
  let body = {}; try { body = JSON.parse(raw) || {}; } catch { return Response.json({ error: 'json' }, { status: 400 }); }
  const res = await move.handle({ body, ip: context && context.ip, store: getStore({ name: 'crm', consistency: 'strong' }) });
  return Response.json(res.body, { status: res.status });
};

export const config = { path: '/api/move-request', method: 'POST' };
