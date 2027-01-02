// WhatsApp AI (Dec 2026): Meta WhatsApp Cloud API webhook for CPS Hot Tub Movers and GTA Junk.
// A customer's WhatsApp message lands on the matching business's lead in the CRM, the same
// text assistant that answers SMS writes the reply, and it is sent back on WhatsApp.
//
// CRM Settings -> "WhatsApp AI": off | test (answers only Fabian's own phone) | on. Default test.
// When Fabian answers a chat himself in the WhatsApp Business app (coexistence), Meta sends an
// "echo"; the AI then stays quiet in that chat for a while, the same as when he texts from the CRM.
//
// Setup (Fabian, in Netlify environment variables; never in code or chat):
//   META_APP_SECRET      the Meta app's secret (same app as the lead-form webhook)
//   WA_VERIFY_TOKEN      any long random phrase, also typed into the app's WhatsApp webhook setup
//   WA_TOKEN             a permanent System User token with whatsapp_business_messaging
//   WA_PHONE_ID_CPS      the WhatsApp phone number ID for the CPS number (from WhatsApp Manager)
//   WA_PHONE_ID_GTJ      optional: GTA Junk 416-659-5401 defaults to 1676882842164399
import crypto from 'crypto';
import { getStore } from '@netlify/blobs';
import smsIn from '../lib/crm-sms-in.js';
import batch from '../lib/crm-wa-batch.js';
import waLib from '../lib/crm-whatsapp.js';

function validSig(raw, header) {
  const secret = process.env.META_APP_SECRET;
  if (!secret || !header || !header.startsWith('sha256=')) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(header);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// GTA Junk 416-659-5401, connected Dec 24 2026 alongside the WhatsApp Business app on Fabian's phone.
const GTJ_PHONE_ID = process.env.WA_PHONE_ID_GTJ || '1676882842164399';
// Meta's free test number for the app (+1 555-649-2883): treated as GTA Junk, used before the 416 is moved.
const GTJ_TEST_PHONE_ID = '1517185698150079';

function bizFor(phoneId) {
  if (phoneId && [GTJ_PHONE_ID, '1676882842164399', waLib.GTJ_ID, GTJ_TEST_PHONE_ID].includes(phoneId)) return 'gtj';
  if (phoneId && phoneId === process.env.WA_PHONE_ID_CPS) return 'cps';
  return '';
}

// Meta re-sends a webhook when we are slow or fail. Each message id is claimed once, so a
// customer never gets two replies to one message. A failed message is released for the retry.
async function claim(store, id) {
  if (!id) return true;
  const key = `wa-seen/${String(id).replace(/[^\w.=-]/g, '_')}`;
  if (await store.get(key)) return false;
  await store.set(key, new Date().toISOString());
  return true;
}
const release = (store, id) => (id ? store.delete(`wa-seen/${String(id).replace(/[^\w.=-]/g, '_')}`).catch(() => {}) : null);

const { phoneOf, textOf } = batch;

export async function handleChange(value, store, queued) {
  const phoneId = value && value.metadata && value.metadata.phone_number_id;
  const biz = bizFor(phoneId);
  if (!biz) return ['unknown number'];
  const out = [];

  // Fabian replied himself in the WhatsApp Business app: log it, which pauses the AI in that chat.
  for (const e of value.message_echoes || []) {
    const lead = await smsIn.findWaLead(store, { from: phoneOf(e.to), wa: { uid: e.to_user_id || '' }, biz });
    if (!lead) continue;
    const now = new Date().toISOString();
    lead.notes = [{ at: now, by: 'Fabian (WhatsApp app)', text: `Texted from WhatsApp app: ${textOf(e).slice(0, 500)}` }, ...(lead.notes || [])];
    // He answered, so it is no longer New and has nothing unread (Fabian, Jan 1 2027).
    if (lead.status === 'New') lead.status = 'Contacted';
    lead.unread = false; lead.unreadReply = false;
    lead.updated = now;
    await store.setJSON(`lead/${lead.id}`, lead);
    out.push('echo ' + lead.id);
  }

  // Each message goes in a small queue. A customer who sends ten photos gets one answer, not ten.
  for (const m of value.messages || []) {
    if (m.type === 'reaction') { out.push('reaction'); continue; } // a thumbs up needs no answer
    if (!await claim(store, m.id)) { out.push('duplicate'); continue; }
    try {
      const c = (value.contacts || []).find((x) => (m.from_user_id && x.user_id === m.from_user_id) || (m.from && x.wa_id === m.from)) || (value.contacts || [])[0] || {};
      const q = await batch.add(store, { m, c, phoneId, biz });
      if (q) queued.push(q); else out.push('no sender');
    } catch (e) { await release(store, m.id); throw e; }
  }
  return out;
}

export default async (req, context) => {
  const url = new URL(req.url);
  if (req.method === 'GET') {
    const ok = process.env.WA_VERIFY_TOKEN && url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === process.env.WA_VERIFY_TOKEN;
    return ok ? new Response(url.searchParams.get('hub.challenge') || '') : new Response('Forbidden', { status: 403 });
  }
  if (req.method !== 'POST') return new Response('POST only', { status: 405 });
  const raw = await req.text();
  if (!validSig(raw, req.headers.get('x-hub-signature-256'))) return new Response('Forbidden', { status: 403 });
  if (!process.env.WA_TOKEN) return new Response('not set up');
  const store = getStore({ name: 'crm', consistency: 'strong' });
  const body = JSON.parse(raw || '{}');
  const out = [], queued = []; let failed = false;
  for (const entry of body.entry || []) for (const ch of entry.changes || []) {
    if (!['messages', 'smb_message_echoes'].includes(ch.field)) continue;
    try { out.push(...await handleChange(ch.value || {}, store, queued)); } catch (e) { console.error('whatsapp', e && e.message); out.push('error'); failed = true; }
  }
  if (out.length) console.log('whatsapp', out.join(', '));
  // Meta gets its answer right away; the reply is written after a short pause. If that ever fails,
  // the message is still in the queue and wa-step-in picks it up within a few minutes.
  if (queued.length) {
    const work = Promise.all(queued.map(async (x) => (await batch.handOn(x) ? '' : batch.settle(store, x))).map((p) => p.then((r) => r && console.log('whatsapp', r), (e) => console.error('whatsapp', e && e.message))));
    if (context && typeof context.waitUntil === 'function') context.waitUntil(work); else await work;
  }
  return failed ? new Response('retry', { status: 500 }) : new Response('ok');
};

export const config = { path: '/api/whatsapp' };
