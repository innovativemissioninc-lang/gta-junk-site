/**
 * One answer per burst (Fabian, Dec 27 2026). WhatsApp delivers ten photos as ten separate messages,
 * all in the same second or two, and the AI used to answer every one of them. Now each message is put in
 * a small queue, wa-in/<business>-<chat>/<time>-<id>. After a short quiet moment the newest message's
 * handler takes everything in the queue, logs it as one note, and the AI answers once.
 */
const crypto = require('crypto');
const docs = require('./crm-docs');
const smsIn = require('./crm-sms-in');
const labels = require('./crm-label');
const notify = require('./crm-notify');
const waLib = require('./crm-whatsapp');
const origins = require('./crm-origin');

const FABIAN = '6472040632';
const TEXT_MS = 4000, MEDIA_MS = 8000; // photos trickle in, so they get longer
const LOCK_MS = 240e3, LEFT_MS = 300e3, MAX_TRIES = 3; // looking at videos takes a while
const scale = () => (process.env.WA_BATCH_SCALE === undefined ? 1 : Number(process.env.WA_BATCH_SCALE));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const safeId = (v) => String(v || '').replace(/[^\w.=-]/g, '_');

// "+16475550001", or '' when it is not a phone number (Meta's user IDs look like "CA.1349...").
const phoneOf = (v) => (/^\+?\d{8,15}$/.test(String(v || '')) ? '+' + String(v).replace(/\D/g, '') : '');
const MEDIA = ['image', 'video', 'document', 'audio'];
const textOf = (m) => {
  if (m.type === 'text') return (m.text && m.text.body) || '';
  if (m.type === 'button') return (m.button && m.button.text) || '';
  if (m.type === 'interactive') return JSON.stringify(m.interactive).slice(0, 300);
  if (['image', 'video', 'document'].includes(m.type)) return (m[m.type] && m[m.type].caption) || `[${m.type} sent on WhatsApp]`;
  if (m.type === 'audio') return '[voice note sent on WhatsApp]';
  if (m.type === 'location') return `[location: ${m.location.latitude},${m.location.longitude}${m.location.address ? ' ' + m.location.address : ''}]`;
  return `[${m.type} message on WhatsApp]`;
};

// Several messages as one: their words in order, and the pictures counted instead of repeated.
function joinText(ms) {
  // An "unsupported" message is what WhatsApp sends ahead of a photo album: ignore it when anything else came.
  const real = ms.filter((m) => m.type !== 'unsupported');
  const use = real.length ? real : ms.slice(-1);
  if (use.length === 1) return textOf(use[0]);
  const words = [], count = {};
  for (const m of use) {
    const cap = MEDIA.includes(m.type) && m[m.type] && m[m.type].caption;
    if (MEDIA.includes(m.type) && !cap) { const k = { image: 'photo', audio: 'voice note' }[m.type] || m.type; count[k] = (count[k] || 0) + 1; }
    else words.push(textOf(m));
  }
  return [...words, ...Object.entries(count).map(([k, n]) => `[${n} ${k}${n > 1 ? 's' : ''} sent on WhatsApp]`)].join('\n');
}

const list = async (store, chat) => (await store.list({ prefix: `wa-in/${chat}/` })).blobs.map((b) => b.key).sort();

// The writing happens in wa-answer, a background function: looking at videos can take longer than a normal one may run.
const sign = (raw) => crypto.createHmac('sha256', 'wa-answer:' + (process.env.META_APP_SECRET || '')).update(raw).digest('hex');
const signed = (raw, sig) => { const a = Buffer.from(sign(raw)), b = Buffer.from(String(sig || '')); return !!process.env.META_APP_SECRET && a.length === b.length && crypto.timingSafeEqual(a, b); };
async function handOn(q) {
  const body = JSON.stringify({ ...q, at: Date.now() });
  try { return (await fetch('https://gtajunkandpropertycleanout.ca/api/wa-answer', { method: 'POST', headers: { 'content-type': 'application/json', 'x-wa-sign': sign(body) }, body })).status === 202; } catch (e) { return false; }
}

/** Put one message in the queue. Returns { chat, key, media }, or null when Meta did not say who sent it. */
async function add(store, { m, c = {}, phoneId, biz }) {
  // The phone number is missing when the customer uses a WhatsApp username: then Meta's ID identifies them.
  const from = phoneOf(m.from) || phoneOf(c.wa_id);
  const uid = m.from_user_id || c.user_id || (m.from && !phoneOf(m.from) ? String(m.from) : '');
  const chatId = from ? from.slice(1) : uid;
  if (!chatId) return null;
  const chat = `${biz}-${safeId(chatId)}`, key = `wa-in/${chat}/${Date.now()}-${safeId(m.id)}`;
  await store.setJSON(key, { m, c, phoneId, biz, from, uid, chatId });
  return { chat, key, media: MEDIA.includes(m.type) || m.type === 'unsupported' };
}

/** After the quiet moment: only the newest message's handler goes on. */
async function settle(store, { chat, key, media }) {
  await wait((media ? MEDIA_MS : TEXT_MS) * scale());
  const keys = await list(store, chat);
  if (!keys.includes(key) || keys[keys.length - 1] !== key) return ''; // already taken, or a newer one will answer
  return take(store, chat);
}

async function take(store, chat) {
  const lock = `wa-lock/${chat}`;
  // Another answer for this chat is still being written: let it finish, so two never overwrite each other.
  for (let i = 0; i < 200; i++) {
    const l = await store.get(lock, { type: 'json' });
    if (!l || Date.now() - l.at > LOCK_MS) break;
    if (i === 199) return 'busy, left for later';
    await wait(1000 * scale());
  }
  await store.setJSON(lock, { at: Date.now() });
  try {
    const keys = await list(store, chat);
    const items = (await Promise.all(keys.map(async (key) => ({ key, ...(await store.get(key, { type: 'json' }) || {}) })))).filter((x) => x.m);
    if (!items.length) return '';
    const done = () => Promise.all(items.map((x) => store.delete(x.key)));
    try {
      const out = await answer(store, items, async () => (await list(store, chat)).some((k) => !keys.includes(k)));
      await done();
      return out;
    } catch (e) {
      const tries = Math.max(...items.map((x) => x.tries || 0)) + 1;
      if (tries >= MAX_TRIES) await done();
      else await Promise.all(items.map(({ key, ...x }) => store.setJSON(key, { ...x, tries })));
      throw e;
    }
  } finally { await store.delete(lock).catch(() => {}); }
}

async function answer(store, items, moreComing) {
  const settings = await docs.getSettings(store), mode = settings.waAiText || 'test';
  const top = items[items.length - 1], { phoneId, biz, from, uid, chatId } = top;
  const profile = (items.map((x) => (x.c || {}).profile).filter(Boolean).pop()) || {};
  const referral = (items.find((x) => x.m.referral) || { m: {} }).m.referral;
  const isFabian = from.replace(/\D/g, '').slice(-10) === FABIAN;
  const text = joinText(items.map((x) => x.m)).slice(0, 1500);
  // Remember which WhatsApp chat this is, so Fabian can answer it from the CRM.
  const wa = { phoneId, id: chatId, last: new Date().toISOString(), ...(uid ? { uid } : {}), ...(profile.username ? { username: String(profile.username).replace(/^@/, '').slice(0, 60) } : {}), ...(profile.name ? { name: String(profile.name).slice(0, 60) } : {}), ...(referral ? { origin: origins.fromWhatsApp(referral) } : {}) };
  const photos = [];
  for (let i = 0; i < items.length; i += 4) photos.push(...(await Promise.all(items.slice(i, i + 4).map((x) => waLib.saveMedia(store, x.m)))).filter(Boolean));
  const before = await smsIn.findWaLead(store, { from, wa, biz });
  const n = items.length > 1 ? ` (${items.length} messages)` : '';
  if (!((mode === 'on' && !isFabian) || (mode === 'test' && isFabian))) {
    // Off, or a real customer while in test mode: log it on the lead only. Fabian answers in the app.
    if (isFabian && mode !== 'test') return '';
    const lead = await smsIn.logText(store, { from, text, line: 'WhatsApp', biz, photos, wa });
    await labels.label(store, lead.id); // name, job and town from the chat, even while the AI is not answering
    if (!before) await notify.notifyOwner(store, lead.id, { merged: false, source: 'WhatsApp' });
    else if (!isFabian) await notify.notifyMessage(store, lead.id, text);
    return `logged ${lead.id}${n}`;
  }
  const { reply, lead, alerted, superseded } = await smsIn.converse(store, settings, { from, text, line: 'WhatsApp', biz, photos, wa, moreComing });
  const sent = reply ? await waLib.send(phoneId, chatId, reply) : { ok: false };
  // From here on nothing may throw: a retry would answer the customer twice.
  try {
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
      else if (!sent.ok && !alerted && !superseded) await notify.notifyMessage(store, lead.id, text);
    }
  } catch (e) { console.error('whatsapp after send', e && e.message); }
  return `ai ${lead.id}${n}${reply ? ' replied' : superseded ? ' waiting, more came in' : ' quiet'}`;
}

/** Every few minutes: one chat whose messages were left behind because a try failed. */
async function sweep(store, now = Date.now(), hand = null) {
  const newest = {};
  for (const b of (await store.list({ prefix: 'wa-in/' })).blobs) {
    const [, chat, name] = b.key.split('/');
    newest[chat] = Math.max(newest[chat] || 0, parseInt(name, 10) || 0);
  }
  const chat = Object.keys(newest).find((k) => now - newest[k] > LEFT_MS);
  if (!chat) return [];
  if (hand && await hand({ chat, now: true })) return ['handed on'];
  try { return [`left behind: ${await take(store, chat)}`]; } catch (e) { console.error('wa-queue', e && e.message); return ['error']; }
}

module.exports = { handOn, signed, add, settle, take, sweep, phoneOf, textOf, joinText };
