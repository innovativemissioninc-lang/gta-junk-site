// One shrunk photo from a website form. Logic: netlify/lib/crm-web-photos.js
import { getStore } from '@netlify/blobs';
import photos from '../lib/crm-web-photos.js';

const SITE = 'https://gtajunkandpropertycleanout.ca';

export default async (req, context) => {
  if (req.headers.get('origin') !== SITE) return Response.json({ error: 'origin' }, { status: 403 });
  const raw = await req.text();
  if (raw.length > 2200000) return Response.json({ error: 'size' }, { status: 413 });
  let body = {}; try { body = JSON.parse(raw) || {}; } catch { return Response.json({ error: 'json' }, { status: 400 }); }
  const res = await photos.save({ body, ip: context && context.ip, store: getStore({ name: 'crm', consistency: 'strong' }) });
  return Response.json(res.body, { status: res.status });
};

export const config = { path: '/api/form-photo', method: 'POST', rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ['ip', 'domain'] } };
