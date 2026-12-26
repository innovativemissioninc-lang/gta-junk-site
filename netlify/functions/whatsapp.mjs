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
import docs from '../lib/crm-docs.js';
import smsIn from '../lib/crm-sms-in.js';
import labels from '../lib/crm-label.js';
import lib from '../lib/crm-lib.js';
import notify from '../lib/crm-notify.js';
import waLib from '../lib/crm-whatsapp.js';
import origins from '../lib/crm-origin.js';

const FABIAN = '6472040632';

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
  if (phoneId && [GTJ_PHONE_ID, '1676882842164399', GTJ_TEST_PHONE_ID].includes(phoneId)) return 'gtj';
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

// "+16475550001", or '' when it is not a phone number (Meta's user IDs look like "CA.1349...").
const phoneOf = (v) => (/^\+?\d{8,15}$/.test(String(v || '')) ? '+' + String(v).replace(/\D/g, '') : '');

const textOf = (m) => {
  if (m.type === 'text') return (m.text && m.text.body) || '';
  if (m.type === 'button') return (m.button && m.button.text) || '';
  if (m.type === 'interactive') return JSON.stringify(m.interactive).slice(0, 300);
  if (m.type === 'image' || m.type === 'video' || m.type === 'document') return (m[m.type] && m[m.type].caption) || `[${m.type} sent on WhatsApp]`;
  if (m.type === 'audio') return '[voice note sent on WhatsApp]';
  if (m.type === 'location') return `[location: ${m.location.latitude},${m.location.longitude}${m.location.address ? ' ' + m.location.address : ''}]`;
  return `[${m.type} message on WhatsApp]`;
};

export async function handleChange(value, store, settings) {
  const phoneId = value && value.metadata && value.metadata.phone_number_id;
  const biz = bizFor(phoneId);
  if (!biz) return ['unknown number'];
  const mode = settings.waAiText || 'test';
  const out = [];

  // Fabian replied himself in the WhatsApp Business app: log it, which pauses the AI in that chat.
  for (const e of value.message_echoes || []) {
    const lead = await smsIn.findWaLead(store, { from: phoneOf(e.to), wa: { uid: e.to_user_id || '' }, biz });
    if (!lead) continue;
    const now = new Date().toISOString();
    lead.notes = [{ at: now, by: 'Fabian (WhatsApp app)', text: `Texted from WhatsApp app: ${textOf(e).slice(0, 500)}` }, ...(lead.notes || [])];
    lead.updated = now;
    await store.setJSON(`lead/${lead.id}`, lead);
    out.push('echo ' + lead.id);
  }

  for (const m of value.messages || []) {
    if (!await claim(store, m.id)) { out.push('duplicate'); continue; }
    try {
    // The phone number is missing when the customer uses a WhatsApp username: then Meta's ID identifies them.
    const c = (value.contacts || []).find((x) => (m.from_user_id && x.user_id === m.from_user_id) || (m.from && x.wa_id === m.from)) || (value.contacts || [])[0] || {};
    const from = phoneOf(m.from) || phoneOf(c.wa_id);
    const uid = m.from_user_id || c.user_id || (m.from && !phoneOf(m.from) ? String(m.from) : '');
    const chatId = from ? from.slice(1) : uid;
    if (!chatId) { out.push('no sender'); continue; }
    const profile = c.profile || {};
    const isFabian = from.replace(/\D/g, '').slice(-10) === FABIAN;
    const text = textOf(m).slice(0, 1500);
    // Remember which WhatsApp chat this is, so Fabian can answer it from the CRM.
    const wa = { phoneId, id: chatId, last: new Date().toISOString(), ...(uid ? { uid } : {}), ...(profile.username ? { username: String(profile.username).replace(/^@/, '').slice(0, 60) } : {}), ...(profile.name ? { name: String(profile.name).slice(0, 60) } : {}), ...(m.referral ? { origin: origins.fromWhatsApp(m.referral) } : {}) };
    const media1 = await waLib.saveMedia(store, m);
    const photos = media1 ? [media1] : [];
    const before = await smsIn.findWaLead(store, { from, wa, biz });
    const answer = (mode === 'on' && !isFabian) || (mode === 'test' && isFabian);
    if (!answer) {
      // Off, or a real customer while in test mode: log it on the lead only. Fabian answers in the app.
      if (!isFabian || mode === 'test') {
        const lead = await smsIn.logText(store, { from, text, line: 'WhatsApp', biz, photos, wa });
        await labels.label(store, lead.id); // name, job and town from the chat, even while the AI is not answering
        if (!before) await notify.notifyOwner(store, lead.id, { merged: false, source: 'WhatsApp' });
        else if (!isFabian) await notify.notifyMessage(store, lead.id, text);
        out.push('logged ' + lead.id);
      }
      continue;
    }
    const { reply, lead, alerted } = await smsIn.converse(store, settings, { from, text, line: 'WhatsApp', biz, photos, wa });
    const sent = reply ? await waLib.send(phoneId, chatId, reply) : { ok: false };
    // Never let a blocked reply look delivered: say so on the lead, with Meta's reason.
    if (reply && !sent.ok) {
      const l = await store.get(`lead/${lead.id}`, { type: 'json' });
      if (l) {
        l.notes = [{ at: new Date().toISOString(), by: 'WhatsApp', text: `NOT SENT: the customer did not get the AI's last reply. ${sent.error}`, out: true }, ...(l.notes || [])];
        l.unread = true; l.unreadReply = true;
        await store.setJSON(`lead/${l.id}`, l);
      }
    }
    // The number is not on Fabian's phone, so tell him about new chats and any message the AI did not answer.
    if (!isFabian) {
      if (!before) await notify.notifyOwner(store, lead.id, { merged: false, source: 'WhatsApp' });
      else if (!sent.ok && !alerted) await notify.notifyMessage(store, lead.id, text);
    }
    out.push(`ai ${lead.id}${reply ? ' replied' : ' quiet'}`);
    } catch (e) { await release(store, m.id); throw e; }
  }
  return out;
}

export default async (req) => {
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
  const settings = await docs.getSettings(store);
  const body = JSON.parse(raw || '{}');
  const out = []; let failed = false;
  for (const entry of body.entry || []) for (const ch of entry.changes || []) {
    if (!['messages', 'smb_message_echoes'].includes(ch.field)) continue;
    try { out.push(...await handleChange(ch.value || {}, store, settings)); } catch (e) { console.error('whatsapp', e && e.message); out.push('error'); failed = true; }
  }
  console.log('whatsapp', out.join(', '));
  return failed ? new Response('retry', { status: 500 }) : new Response('ok');
};

export const config = { path: '/api/whatsapp' };
