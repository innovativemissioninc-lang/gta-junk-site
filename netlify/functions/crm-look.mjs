// "Look again" in the CRM: the same CRM login and action as /api/crm, on its own so the video reader
// it needs does not slow down the rest of the CRM.
import { getStore } from '@netlify/blobs';
import core from '../lib/crm-core.js';

export default async (req) => {
  const body = req.method === 'POST' ? await req.text() : '';
  let action = ''; try { action = JSON.parse(body).action; } catch (e) {}
  if (action !== 'photoLook') return new Response('{"error":"Not found"}', { status: 404, headers: { 'Content-Type': 'application/json' } });
  const res = await core.handle({ httpMethod: 'POST', headers: Object.fromEntries(req.headers), body }, getStore({ name: 'crm', consistency: 'strong' }));
  return new Response(res.body, { status: res.statusCode, headers: res.headers });
};

export const config = { path: '/api/crm-look' };
