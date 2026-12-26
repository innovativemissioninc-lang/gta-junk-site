// Facebook / Instagram lead-form webhook for CPS Hot Tub Movers (Dec 2026).
// Meta calls this when someone submits a CPS lead form. We fetch the lead
// (name + mobile), make a CPS lead in the CRM, alert Fabian, and, if CPS AI
// texting is on, the CPS number texts the customer within a minute.
//
// Setup (Fabian, in Netlify environment variables; never in code or chat):
//   META_VERIFY_TOKEN  any long random phrase, also typed into the Meta app's webhook setup
//   META_APP_SECRET    the Meta app's secret (checks each call really comes from Meta)
//   META_PAGE_TOKEN    a long-lived Page access token for the CPS Page (leads_retrieval)
// Until these are set the endpoint refuses everything.
import crypto from 'crypto';
import { getStore } from '@netlify/blobs';
import lib from '../lib/crm-lib.js';
import notify from '../lib/crm-notify.js';
import intake from '../lib/crm-cps-intake.js';

const CPS_PAGE_ID = '1631182700074827';

function validSig(raw, header) {
  const secret = process.env.META_APP_SECRET;
  if (!secret || !header || !header.startsWith('sha256=')) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(header);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const field = (lead, ...names) => {
  for (const f of lead.field_data || []) if (names.includes(String(f.name).toLowerCase())) return (f.values || [])[0] || '';
  return '';
};

export default async (req) => {
  const url = new URL(req.url);
  if (req.method === 'GET') {
    // Meta's one-time webhook check.
    const ok = process.env.META_VERIFY_TOKEN && url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === process.env.META_VERIFY_TOKEN;
    return ok ? new Response(url.searchParams.get('hub.challenge') || '') : new Response('Forbidden', { status: 403 });
  }
  if (req.method !== 'POST') return new Response('POST only', { status: 405 });
  const raw = await req.text();
  if (!validSig(raw, req.headers.get('x-hub-signature-256'))) return new Response('Forbidden', { status: 403 });
  const token = process.env.META_PAGE_TOKEN;
  if (!token) return new Response('not set up', { status: 200 });

  const store = getStore({ name: 'crm', consistency: 'strong' });
  const body = JSON.parse(raw || '{}');
  const out = []; let failed = false;
  for (const entry of body.entry || []) {
    for (const ch of entry.changes || []) {
      if (ch.field !== 'leadgen' || !ch.value || !ch.value.leadgen_id) continue;
      if (String(ch.value.page_id || entry.id) !== CPS_PAGE_ID) { out.push('other page'); continue; }
      // Meta retries on a non-200, so failures below answer 500 and each lead is saved once.
      const seen = `fb-lead/${String(ch.value.leadgen_id).replace(/\W/g, '')}`;
      if (await store.get(seen)) { out.push('duplicate'); continue; }
      try {
        const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(ch.value.leadgen_id)}?fields=field_data,ad_name,campaign_name,created_time&access_token=${encodeURIComponent(token)}`);
        const fb = await res.json();
        if (!res.ok) { console.error('meta-lead fetch', res.status, fb.error && fb.error.message); out.push('fetch failed'); failed = true; continue; }
        const name = field(fb, 'full_name', 'first_name', 'name');
        const phone = field(fb, 'phone_number', 'phone');
        const r = await lib.addInboundLead(store, {
          biz: 'cps', source: 'Facebook lead form', name, phone, email: field(fb, 'email'),
          origin: { via: 'Facebook/Instagram ad', ad: String(fb.ad_name || fb.campaign_name || '').slice(0, 100), id: '' },
          note: `Facebook lead form${fb.campaign_name ? ` (${fb.campaign_name}${fb.ad_name ? ' / ' + fb.ad_name : ''})` : ''}.`
        });
        await store.set(seen, r.id);
        await notify.notifyOwner(store, r.id, { merged: r.merged, source: 'Facebook lead form' });
        const s = await intake.start(store, r.id);
        out.push(`${r.id} ${s.sent ? 'texted' : s.reason}`);
      } catch (e) {
        console.error('meta-lead', e && e.message); out.push('error'); failed = true;
      }
    }
  }
  console.log('meta-lead', out.join(', '));
  return failed ? new Response('retry', { status: 500 }) : new Response('ok');
};

export const config = { path: '/api/meta-lead' };
