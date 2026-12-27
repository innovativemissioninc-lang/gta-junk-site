// Anonymous step counter for the Heavy Item page. POST = one visit (open). GET ?day= = totals (CRM sign-in needed).
import { getStore } from '@netlify/blobs';
import tally from '../lib/page-tally.js';
import core from '../lib/crm-core.js';

const SITE = 'https://gtajunkandpropertycleanout.ca';

export default async (req) => {
  const store = getStore({ name: 'page-tally', consistency: 'strong' });
  if (req.method === 'GET') {
    const me = await core.verify(getStore({ name: 'crm', consistency: 'strong' }), (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''));
    if (!me || me.role !== 'owner') return Response.json({ error: 'sign in' }, { status: 401 });
    const res = await tally.report(store, new URL(req.url).searchParams.get('day') || tally.dayOf(new Date()));
    return Response.json(res.body, { status: res.status, headers: { 'Cache-Control': 'no-store' } });
  }
  if (req.method !== 'POST' || req.headers.get('origin') !== SITE) return new Response(null, { status: 403 });
  const raw = await req.text(); if (raw.length > 600) return new Response(null, { status: 413 });
  let b; try { b = JSON.parse(raw) || {}; } catch { return new Response(null, { status: 400 }); }
  const res = await tally.save(store, b);
  return new Response(null, { status: res.status === 200 ? 204 : res.status });
};

export const config = { path: '/api/page-tally', rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ['ip', 'domain'] } };
