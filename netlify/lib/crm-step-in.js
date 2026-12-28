/**
 * Fabian first, AI second (Fabian, Dec 25 2026). On WhatsApp the AI answers new customers right away.
 * With someone he is already dealing with, or a past customer, it waits: he gets 15 minutes to answer.
 * If he has not, the AI reads the chat and either carries it on or says he is busy.
 * A waiting chat is a small marker, wait/<leadId>, checked every few minutes by functions/wa-step-in.mjs.
 */
const { clean, bizOf, prettyPhone } = require('./crm-lib');
const smsAi = require('./crm-sms-ai');
const waLib = require('./crm-whatsapp');
const { pricesOk } = require('./crm-ai-booking');
const noPrice = require('./crm-no-price');
const { sendSms } = require('./crm-docs');
const { title, blankName } = require('../../crm/playbook.js');

const WAIT_MS = 15 * 60e3, STALE_MS = 6 * 3600e3;
const BUSY = "Fabian's busy at the moment. We'll get back to you here shortly.";
const isOwner = (n) => /^Texted from /.test(String(n.text || ''));
const lastOwner = (l) => ((l.notes || []).find(isOwner) || {}).at || '';
const answered = (l) => { const n = (l.notes || []).find((x) => x.in); return !n || lastOwner(l) > n.at; }; // Fabian had the last word
const inCount = (l) => (l.notes || []).filter((n) => n.in).length;

// Someone Fabian is dealing with, or a customer from before. Everyone else is new.
const knownCustomer = (l) => (l.status && l.status !== 'New') || (l.notes || []).some(isOwner);
// The AI stepped in and Fabian has not written since: it keeps the conversation going without waiting again.
const tookOver = (l) => !!(l.aiTook && l.aiTook > lastOwner(l) && Date.now() - Date.parse(l.aiTook) < STALE_MS);

// Only published prices may leave without Fabian.
const safe = (l, reply) => !reply || pricesOk(reply, bizOf(l) === 'cps' ? smsAi.CPS_SYSTEM : smsAi.GTJ_SYSTEM) ? reply : BUSY;

/** A customer Fabian is dealing with wrote. Start the 15 minutes, unless they are already running. */
async function hold(store, lead) {
  if (answered(lead)) return;
  const key = `wait/${lead.id}`, w = await store.get(key, { type: 'json' });
  if (w && w.since > lastOwner(lead)) return;
  await store.setJSON(key, { since: new Date().toISOString() });
}

async function one(store, settings, id, w) {
  const key = `lead/${id}`, l = await store.get(key, { type: 'json' });
  if (!l || !l.wa || (l.checks || {}).optOut || !waLib.windowOpen(l) || answered(l)) return 'not needed';
  const ai = await smsAi.aiReply(l, require('./crm-photo-price').promptFor(l, false) + smsAi.STEP_IN + (noPrice.on(settings, l) ? '' : noPrice.RULES) + await require('./crm-learn').forCustomers(store, l).catch(() => ''), true, l.photoQuote ? [] : await smsAi.newPhotos(store, l), true);
  if (ai.reply && !ai.failed) ai.reply = await require('./crm-double-check').check(l, ai.reply);
  const last = (l.notes || []).find((n) => n.in) || {};
  // AI down: still tell them he is busy, but only if they said something that needs an answer.
  const reply = ai.failed ? (/\?/.test(last.text || '') || String(last.text || '').length > 25 ? BUSY : '') : !noPrice.on(settings, l) && noPrice.hasPrice(l, ai.reply) ? BUSY : safe(l, ai.reply);
  const fresh = await store.get(key, { type: 'json' });
  if (!fresh || answered(fresh)) return 'Fabian answered';
  if (inCount(fresh) !== inCount(l)) { await store.setJSON(`wait/${id}`, w); return 'they are still writing'; }
  if (!reply) return 'nothing to answer';
  const sent = await waLib.send(fresh.wa.phoneId, fresh.wa.id, reply), now = new Date().toISOString();
  // Read again: someone may have written while it was sending.
  const rec = (await store.get(key, { type: 'json' })) || fresh;
  rec.notes = [sent.ok ? { at: now, by: 'AI (text)', text: reply } : { at: now, by: 'WhatsApp', text: `NOT SENT: the customer did not get the AI's reply. ${sent.error}`, out: true }, ...(rec.notes || [])];
  if (sent.ok) {
    rec.aiTook = now;
    if (ai.name && blankName(rec)) rec.name = clean(ai.name, 60);
    if (ai.town && !rec.town) rec.town = clean(ai.town, 60);
  }
  rec.updated = now;
  await store.setJSON(key, rec);
  if (settings.leadAlerts !== 'off' && settings.ownerMobile && settings.smsFrom) {
    const body = `${bizOf(rec) === 'cps' ? 'CPS' : 'GTJ'}: ${sent.ok ? 'the AI stepped in with' : 'NOT ANSWERED:'} ${title(rec) || prettyPhone(rec.phone)}. They wrote: "${String(last.text || '').slice(0, 160)}"${sent.ok ? ` It said: "${reply.slice(0, 200)}"` : ''}\nTake over any time: https://gtajunkandpropertycleanout.ca/crm/#/lead/${id}`;
    try { await sendSms(settings.ownerMobile, body.slice(0, 700), settings.smsFrom); } catch (e) { console.error('step-in alert', e && e.message); }
  }
  return sent.ok ? 'stepped in' : 'send failed';
}

/** Every few minutes: answer the chats Fabian has not got to in 15 minutes. */
async function run(store, settings, now = Date.now()) {
  const out = [], { blobs } = await store.list({ prefix: 'wait/' });
  for (const b of blobs) {
    try {
      const w = await store.get(b.key, { type: 'json' });
      if (!w) continue;
      const age = now - Date.parse(w.since);
      if (age < WAIT_MS) { out.push('waiting'); continue; }
      await store.delete(b.key); // taken, so two runs never answer the same chat
      if (settings.waAiText === 'off' || !(age < STALE_MS)) { out.push('skipped'); continue; }
      out.push(await one(store, settings, b.key.slice(5), w));
    } catch (e) { console.error('step-in', e && e.message); out.push('error'); }
  }
  return out;
}

module.exports = { hold, run, knownCustomer, tookOver, safe, BUSY, WAIT_MS };
