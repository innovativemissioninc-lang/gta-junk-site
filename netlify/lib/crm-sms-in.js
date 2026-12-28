/**
 * Customer texts to the GTA Junk texting number (Twilio) land here:
 *  1. logged on the matching CRM lead (or a new lead is created), flagged
 *     "texted back" so it shows at the top of Today;
 *  2. forwarded to the owner's cell so nothing is missed on the road.
 * STOP/UNSUBSCRIBE marks the lead opted-out (Twilio also blocks further texts).
 */
const crypto = require('crypto');
const { clean, digits, prettyPhone, listRecords, newId, bizOf } = require('./crm-lib');
const origins = require('./crm-origin');
const { getSettings } = require('./crm-docs');
const smsAi = require('./crm-sms-ai');
const agree = require('./crm-agree');
const booking = require('./crm-ai-booking');
const dealWatch = require('./crm-deal-watch');
const notify = require('./crm-notify');
const { blankName } = require('./crm-label');
const stepIn = require('./crm-step-in');
const photoPrice = require('./crm-photo-price');
const noPrice = require('./crm-no-price');
const doubleCheck = require('./crm-double-check');
const learn = require('./crm-learn');
const CRM = 'https://gtajunkandpropertycleanout.ca/crm/#/lead/';

function validSignature(url, params, sig) {
  const token = process.env.TWILIO_AUTH_TOKEN || process.env.TwilioAUTHToken;
  if (!token || !sig) return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const expected = crypto.createHmac('sha1', token).update(Buffer.from(data, 'utf-8')).digest('base64');
  const a = Buffer.from(expected), b = Buffer.from(sig);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const xmlEsc = (s) => String(s || '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));

// The lead for this customer: by WhatsApp ID, then phone, then WhatsApp username (saved from an
// old chat, before we knew the ID). A customer without a phone number never matches a lead without one.
function matchLead(leads, { from, wa, biz = 'gtj' }) {
  const d = digits(from), mine = leads.filter((l) => bizOf(l) === biz).sort((a, b) => (b.updated || b.created).localeCompare(a.updated || a.created));
  const u = String((wa && wa.username) || '').toLowerCase();
  return (wa && wa.uid && mine.find((l) => l.wa && l.wa.uid === wa.uid))
    || (d.length >= 8 && mine.find((l) => digits(l.phone) === d))
    || (u && mine.find((l) => !(l.wa && l.wa.uid) && String(l.waUser || '').toLowerCase() === u)) || null;
}
const findWaLead = async (store, who) => matchLead(await listRecords(store, 'lead/'), who);

// Log one customer text on the matching lead (or a new lead). Returns the lead.
// biz: 'gtj' (default) or 'cps'. A text only lands on a lead of the same business.
async function logText(store, { from, text, media = [], line = '', biz = 'gtj', photos = [], wa = null }) {
  const now = new Date().toISOString();
  let lead = matchLead(await listRecords(store, 'lead/'), { from, wa, biz });
  if (!lead) {
    lead = { id: newId('L'), ...(biz === 'cps' ? { biz: 'cps' } : {}), created: now, status: 'New', source: biz === 'cps' ? 'CPS text message' : 'Text message', name: prettyPhone(from) || (wa && (wa.name || (wa.username && '@' + wa.username))) || '(no name)', phone: prettyPhone(from), notes: [], links: [], checks: {} };
  }
  lead.notes = [{ at: now, by: 'Customer (text' + (line ? ' to ' + line : '') + ')', text: text + (media.length ? `\n[${media.length} photo${media.length > 1 ? 's' : ''}]` : ''), in: true }, ...(lead.notes || [])];
  if (media.length) lead.links = [...(lead.links || []), ...media].slice(-20);
  if (photos.length) lead.photos = [...(lead.photos || []), ...photos].slice(-60);
  if (wa) { const { name, origin, ...chat } = wa; origins.stamp(lead, origin); if (name) lead.waName = name; lead.wa = { ...(lead.wa || {}), ...chat }; if (wa.username) lead.waUser = wa.username; }
  lead.unread = true; lead.unreadReply = true; lead.updated = now;
  if (/^\s*(stop|unsubscribe|cancel|end|quit)\s*$/i.test(text)) { lead.checks = { ...(lead.checks || {}), optOut: now.slice(0, 10) }; lead.unreadReply = false; }
  await store.setJSON(`lead/${lead.id}`, lead);
  return lead;
}

// A phone call to a business line (Dec 22 2026): the CPS (365) number is shown
// on the CPS Facebook call ads, so a call there is logged as a CPS lead.
async function logCall(store, { from, line = '', biz = 'cps', source = 'CPS phone call' }) {
  const now = new Date().toISOString();
  const d = digits(from);
  const leads = await listRecords(store, 'lead/');
  let lead = leads.filter((l) => digits(l.phone) === d && bizOf(l) === biz).sort((a, b) => (b.updated || b.created).localeCompare(a.updated || a.created))[0];
  if (!lead) {
    lead = { id: newId('L'), ...(biz === 'cps' ? { biz: 'cps' } : {}), created: now, status: 'New', source, name: prettyPhone(from), phone: prettyPhone(from), notes: [], links: [], checks: {} };
  }
  lead.notes = [{ at: now, by: 'Phone call', text: `Called ${line || 'the business line'} (forwarded to Fabian's cell)`, in: true }, ...(lead.notes || [])];
  lead.unread = true; lead.updated = now;
  await store.setJSON(`lead/${lead.id}`, lead);
  return lead;
}

// How the forwarded call ended, added to the lead that logCall just made. Never makes a lead.
async function logCallResult(store, { from, biz = 'cps', text }) {
  const d = digits(from);
  if (d.length < 10) return null;
  const leads = await listRecords(store, 'lead/');
  const lead = leads.filter((l) => digits(l.phone) === d && bizOf(l) === biz).sort((a, b) => (b.updated || b.created).localeCompare(a.updated || a.created))[0];
  if (!lead) return null;
  const now = new Date().toISOString();
  lead.notes = [{ at: now, by: 'Phone call', text }, ...(lead.notes || [])];
  lead.updated = now;
  await store.setJSON(`lead/${lead.id}`, lead);
  return lead;
}

// Summary email to Fabian via the hidden "text-lead" form (Netlify emails form
// submissions to the inbox; the CRM intake ignores this form, so no duplicate lead).
async function emailSummary(fields) {
  try {
    const res = await fetch('https://gtajunkandpropertycleanout.ca/', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ 'form-name': 'text-lead', ...fields }).toString()
    });
    if (!res.ok) console.error('text-lead email', res.status);
  } catch (e) { console.error('text-lead email', e && e.message); }
}

// Core conversation step for one incoming customer text, on either line.
// Returns { reply, summary, lead }; the caller sends the reply. The summary is emailed here.
async function converse(store, settings, { from, text, media = [], line = '', biz = 'gtj', photos: waPhotos = [], wa = null, moreComing = null }) {
  const d = digits(from);
  const lead = await logText(store, { from, text, media, line, biz, photos: waPhotos, wa });
  const tag = biz === 'cps' ? 'CPS' : 'GTJ';
  const optedOut = lead.checks && lead.checks.optOut;
  // The AI hands over once it has sent Fabian the summary (3 days), or while he is texting the customer from the CRM.
  const told = !!lead.summarySent && Date.now() - Date.parse(lead.summarySent) < 3 * 864e5;
  // Photos and videos are looked at first: what is there, how much, and a price made to win the job (Fabian, Dec 27).
  const seenNote = line === 'WhatsApp' && !optedOut ? await photoPrice.look(store, lead) : '';
  const canPrice = line === 'WhatsApp' && biz === 'gtj' && settings.aiBooking !== 'on' && !stepIn.knownCustomer(lead);
  // One price for the whole job: it waits until everything they want gone has been seen (Fabian, Dec 28).
  if (canPrice && lead.photoQuote) await photoPrice.scope(lead);
  const aiPrices = noPrice.on(settings, lead); // off: Fabian sets every price (Dec 28)
  const priced = canPrice && aiPrices && !!(lead.photoQuote && lead.photoQuote.price);
  const handedOver = told && !priced;
  // On WhatsApp the AI does not go silent (Fabian, Dec 24): it reads what he wrote and keeps helping around it.
  const aiBooks = biz === 'gtj' && settings.aiBooking === 'on';
  const withFabian = line === 'WhatsApp' && !(aiBooks && lead.status === 'Booked') && !!(handedOver || stepIn.knownCustomer(lead));
  // Someone he is dealing with, or a past customer: he gets 15 minutes to answer first (Fabian, Dec 25).
  // Once the AI has stepped in, it carries on until he writes again.
  const taking = withFabian && stepIn.tookOver(lead);
  const held = withFabian && !taking && stepIn.knownCustomer(lead);
  const booksJobs = aiBooks && !withFabian;
  // Already booked: questions, moves and cancellations go to Fabian. The AI never changes a booking.
  const alreadyBooked = booksJobs && lead.status === 'Booked';
  let booked = null, confirmed = false, deal = null, missing = [];
  // Fabian is in this chat: see if this message settles the price, day and time (read alongside the AI's answer, so nobody waits longer).
  const dealRead = !optedOut && dealWatch.watching(settings, lead) ? dealWatch.detect(JSON.parse(JSON.stringify(lead))) : null;
  const ownerMsgs = (l) => (l.notes || []).filter((n) => /^Texted from /.test(String(n.text || ''))).length;
  const ownerBefore = ownerMsgs(lead);
  const learned = seenNote ? photoPrice.learned(store, lead).catch(() => '') : '';
  let aiRan = false, ready = null, superseded = false, priceYes = false, pricePush = false, toPrice = '';
  let reply = '', aiDone = false, aiFallback = false, aiExtra = {};
  if (!optedOut && (d.length >= 10 || (wa && wa.uid)) && !alreadyBooked && (withFabian || (!handedOver && !smsAi.ownerActive(lead)))) {
    aiRan = true;
    // Only when that look failed does the chat AI get the pictures themselves.
    const looks = line === 'WhatsApp' && !lead.photoQuote ? await smsAi.newPhotos(store, lead) : [];
    const mode = taking ? smsAi.STEP_IN : withFabian ? smsAi.WITH_FABIAN : booksJobs ? booking.promptFor() : '';
    // Wait for both before reading the lead again, so nothing Fabian types meanwhile is overwritten.
    const [ai] = await Promise.all([smsAi.aiReply(lead, (line === 'WhatsApp' ? photoPrice.promptFor(lead, canPrice, aiPrices) : '') + mode + (aiPrices ? '' : noPrice.RULES) + await learn.forCustomers(store, lead).catch(() => ''), withFabian, looks, line === 'WhatsApp'), dealRead]);
    // Before it goes out, the AI checks that it is not asking for something they already told or showed us (Fabian, Dec 28).
    if (ai.reply && !ai.fallback && !held) ai.reply = await doubleCheck.check(lead, ai.reply);
    // Fabian may have written while the AI was thinking: keep his message, and let his answer stand alone.
    const fresh = await store.get(`lead/${lead.id}`, { type: 'json' });
    const wroteNow = !!fresh && (fresh.notes || []).filter((n) => /^Texted from /.test(String(n.text || ''))).length > (lead.notes || []).filter((n) => /^Texted from /.test(String(n.text || ''))).length;
    if (fresh) { lead.notes = fresh.notes; lead.photos = fresh.photos; lead.status = fresh.status; lead.checks = fresh.checks; }
    // They sent more while the AI was thinking: say nothing now, the next round answers all of it once.
    superseded = !!moreComing && await moreComing();
    reply = superseded || wroteNow || held ? '' : taking ? stepIn.safe(lead, ai.reply) : ai.reply; confirmed = !superseded && withFabian && ai.confirmed === true; aiDone = !withFabian && !told && ai.done === true; aiFallback = !!ai.fallback;
    aiExtra = { special: clean(ai.special || '', 120), access: clean(ai.access || '', 120) };
    if (seenNote) lead.notes = [{ at: new Date().toISOString(), by: 'Photo check (only you see this)', text: seenNote + (await learned), auto: true }, ...(lead.notes || [])];
    if (canPrice && lead.photoQuote && !ai.fallback) {
      if (reply && aiPrices) reply = photoPrice.check(lead, reply, booking.pricesOk, smsAi.GTJ_SYSTEM);
      const q = lead.photoQuote;
      if (!superseded && !wroteNow && q.sentAt) { priceYes = ai.price_yes === true; pricePush = ai.price_push === true; }
      if (aiPrices && photoPrice.gave(lead, reply)) { q.sentAt = new Date().toISOString(); q.sentPrice = q.price; lead.aiPrice = `$${q.price}`; lead.quote = String(q.price); }
    }
    if (!aiPrices) {
      if (reply && noPrice.hasPrice(lead, reply)) reply = withFabian ? stepIn.BUSY : noPrice.strip(lead, reply);
      if (!withFabian && !ai.fallback && !superseded && !wroteNow) toPrice = noPrice.readyText(lead, ai.to_price === true);
    } else if (biz === 'gtj' && !withFabian && !booksJobs && !ai.fallback) reply = photoPrice.early(lead, reply);
    if (ai.optout === true) lead.checks = { ...(lead.checks || {}), optOut: new Date().toISOString().slice(0, 10) };
    const now = new Date().toISOString();
    if (ai.name && blankName(lead)) lead.name = clean(ai.name, 60);
    if (ai.what && !lead.whatSet) lead.what = clean(ai.what, 60);
    if (ai.town && !lead.town) lead.town = clean(ai.town, 60);
    if (ai.job) lead.job = clean(ai.job, 200);
    if (ai.timing) lead.timing = clean(ai.timing, 100);
    if (booksJobs && !ai.fallback && !ai.failed && !wroteNow && !superseded) {
      booked = await booking.step(store, settings, lead, ai, smsAi.GTJ_SYSTEM);
      reply = booked.reply; aiDone = !!(booked.booked || booked.handoff);
    }
    if (!withFabian && !booksJobs && !ai.fallback && !ai.failed && !wroteNow && !superseded) ready = await agree.prepare(store, settings, lead, ai, smsAi.GTJ_SYSTEM);
    if (reply && line === 'WhatsApp') reply = reply.replace(/(?<!\*)\b30% deposit\b(?!\*)/i, '*$&*'); // WhatsApp shows *this* in bold
    if (reply) lead.notes = [{ at: now, by: ai.fallback ? 'Auto-reply (text)' : 'AI (text)', text: reply }, ...(lead.notes || [])];
    lead.updated = now;
  }
  if (dealRead && !(booked && booked.booked)) {
    const found = await dealRead;
    if (found && found.deal !== true && Array.isArray(found.missing)) missing = ['price', 'day', 'start time'].filter((k) => found.missing.includes(k));
    const fresh = !aiRan || (found && found.deal === true) ? await store.get(`lead/${lead.id}`, { type: 'json' }) : null;
    if (fresh && !aiRan) { lead.notes = fresh.notes; lead.photos = fresh.photos; lead.status = fresh.status; lead.checks = fresh.checks; }
    if (found && found.deal === true) {
      if (fresh && ownerMsgs(fresh) === ownerBefore) {
        lead.status = fresh.status;
        const draft = reply ? lead.notes[0] : null;
        if (draft) lead.notes = lead.notes.slice(1);
        deal = await dealWatch.apply(store, lead, found);
        if (deal) { reply = dealWatch.customerText(lead); confirmed = false; aiDone = false; aiFallback = false; lead.notes = [{ at: new Date().toISOString(), by: 'AI (text)', text: reply }, ...lead.notes]; }
        else if (draft) lead.notes = [draft, ...lead.notes];
      }
    }
  }
  // One summary to Fabian when the AI has the details (or right away if the AI is down).
  let summary = '';
  if (settings.leadAlerts !== 'off' && reply && (aiDone || aiFallback)) {
    const photos = (lead.links || []).length + (lead.photos || []).filter((p) => p.kind === 'customer' || p.kind === 'video').length;
    summary = [aiFallback ? `${tag} TEXT (AI offline, reply yourself)` : `${tag} ${booked && booked.booked ? 'JOB BOOKED' : 'TEXT LEAD READY'}`,
      `Name: ${lead.name && lead.name !== lead.phone ? lead.name : 'not given'}`,
      `Phone: ${prettyPhone(from) || lead.phone || 'hidden, reply on WhatsApp from the CRM'}`,
      line ? `Texted: ${line}` : '',
      lead.town ? `Town: ${lead.town}` : '',
      lead.job ? `Job: ${lead.job}` : (aiFallback ? `Said: "${text}"` : ''),
      aiExtra.special ? `Special: ${aiExtra.special}` : '',
      aiExtra.access ? `Access: ${aiExtra.access}` : '',
      priced && lead.photoQuote.sentAt ? `Price given: $${lead.photoQuote.sentPrice} + HST` : '',
      lead.timing ? `When: ${lead.timing}` : '',
      `Photos: ${photos || 'none yet'}`,
      `Open: ${CRM}${lead.id}`].filter(Boolean).join('\n').slice(0, 1500);
    if (!aiFallback) lead.summarySent = new Date().toISOString();
    await emailSummary({ subject: summary.split('\n')[0], name: lead.name !== lead.phone ? lead.name || '' : '', phone: prettyPhone(from),
      town: lead.town || '', job: lead.job || '', timing: lead.timing || '', summary, crm_link: CRM + lead.id });
  }
  await store.setJSON(`lead/${lead.id}`, lead);
  if (ready) await agree.tellFabian(settings, lead, ready);
  // WhatsApp chats are not on Fabian's phone, so also text him when the AI has the details and the job is his to price.
  if (summary && line === 'WhatsApp' && !(booked && booked.booked)) await notify.notifyReady(settings, lead, aiFallback);
  if (booked && booked.booked) await booking.tellFabian(settings, lead, booked.onCal);
  if (alreadyBooked && !optedOut) await notify.notifyMessage(store, lead.id, text, line || 'text');
  if (toPrice) await notify.notifyMessage(store, lead.id, toPrice, line || 'text', false, { urgent: true });
  if (priceYes) await notify.notifyMessage(store, lead.id, `said yes to $${lead.photoQuote.sentPrice} + HST. "${text.slice(0, 200)}" Confirm the time with them.`, line, true);
  else if (pricePush) await notify.notifyMessage(store, lead.id, `wants a lower price than $${lead.photoQuote.sentPrice}. "${text.slice(0, 200)}"`, line, false, { urgent: true });
  // He is in this chat, so he hears about every answer. A confirmation always gets through at once.
  if (deal) await dealWatch.tellFabian(settings, lead, deal);
  else if (withFabian && !optedOut && !superseded) await notify.notifyMessage(store, lead.id, text, line, confirmed, { urgent: !reply && /\?/.test(text), missing: confirmed ? missing : [] });
  if (held && !deal && !optedOut) await stepIn.hold(store, lead);
  return { reply, summary, lead, alerted: withFabian, superseded: superseded && !reply };
}

async function handle({ url, params, signature, store }) {
  if (!validSignature(url, params, signature)) return { status: 403, body: 'Forbidden' };
  const settings = await getSettings(store);
  const text = clean(params.Body, 1500);
  const media = [...Array(Number(params.NumMedia || 0))].map((_, i) => params['MediaUrl' + i]).filter(Boolean);
  const { reply } = await converse(store, settings, { from: params.From || '', text, media });
  const msgs = [];
  if (reply) msgs.push(`<Message>${xmlEsc(reply)}</Message>`);
  return { status: 200, body: `<?xml version="1.0" encoding="UTF-8"?><Response>${msgs.join('')}</Response>` };
}

module.exports = { findWaLead, logCall, logCallResult, handle, converse, validSignature, logText };
