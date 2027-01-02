/**
 * WhatsApp Cloud API helpers shared by the webhook (whatsapp.mjs) and the CRM (crm-core.js).
 * The token lives only in Netlify (WA_TOKEN).
 */
const GRAPH = 'https://graph.facebook.com/v21.0';
const DAY = 864e5;
const MAX_MEDIA = 20 * 1024 * 1024;
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/3gpp': '3gp', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/amr': 'amr' };
const MIME = Object.fromEntries(Object.entries(EXT).map(([m, e]) => [e, m]));
const mimeOfKey = (key) => MIME[String(key).split('.').pop()] || 'image/jpeg';

// Meta's "try again" errors: service unavailable, unknown error, rate or overload.
const TRANSIENT = [1, 2, 131000, 131016, 133004];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Customers with a WhatsApp username can hide their number. Meta then gives an ID like
// "CA.1349...", which is written to with "recipient" instead of "to".
const address = (to) => (/^\d+$/.test(String(to)) ? { to } : { recipient_type: 'individual', recipient: to });

// Retries twice when Meta itself is having a short outage.
async function send(phoneId, to, text) {
  phoneId = current(phoneId);
  let r;
  for (const pause of [0, 1200, 2500]) {
    if (pause) await wait(pause * (Number(process.env.WA_RETRY_SCALE) || 1));
    r = await sendOnce(phoneId, to, text);
    if (r.ok || !r.transient) return r;
  }
  return { ok: false, error: 'WhatsApp is having a short outage on Meta\'s side, so this was not sent. Wait a minute and try again.' };
}

async function sendOnce(phoneId, to, text) {
  if (!process.env.WA_TOKEN) return { ok: false, error: 'WhatsApp is not connected yet.' };
  try {
    const res = await fetch(`${GRAPH}/${encodeURIComponent(phoneId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.WA_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', ...address(to), type: 'text', text: { body: String(text).slice(0, 4000) } })
    });
    if (res.ok) return { ok: true };
    const raw = await res.text();
    console.error('whatsapp send', res.status, raw.slice(0, 200));
    let err = {}; try { err = JSON.parse(raw).error || {}; } catch (e) {}
    const msg = err.message;
    return { ok: false, transient: err.is_transient === true || TRANSIENT.includes(err.code), error: `WhatsApp did not send it: ${msg || res.status}` };
  } catch (e) { console.error('whatsapp send', e && e.message); return { ok: false, error: 'WhatsApp could not be reached. Try again.' }; }
}

// WhatsApp allows a free-form reply only within 24 hours of the customer's last message.
const windowOpen = (lead) => !!(lead && lead.wa && Date.now() - Date.parse(lead.wa.last) < DAY);

// Save a customer's photo, video or voice note in the CRM. Never throws: a failed
// download must not lose the message itself. Returns the photo record, or null.
async function saveMedia(store, m) {
  const part = m && m[m.type];
  if (!part || !part.id || !['image', 'video', 'audio'].includes(m.type)) return null;
  const auth = { headers: { Authorization: `Bearer ${process.env.WA_TOKEN}` } };
  try {
    const meta = await fetch(`${GRAPH}/${encodeURIComponent(part.id)}`, auth);
    if (!meta.ok) throw new Error('lookup ' + meta.status);
    const info = await meta.json();
    const ext = EXT[String(info.mime_type || part.mime_type || '').split(';')[0].trim()];
    if (!ext || Number(info.file_size || 0) > MAX_MEDIA) return null;
    const file = await fetch(info.url, auth);
    if (!file.ok) throw new Error('download ' + file.status);
    const buf = Buffer.from(await file.arrayBuffer());
    if (!buf.length || buf.length > MAX_MEDIA) return null;
    const key = `media/wa/${String(m.id).replace(/[^\w-]/g, '_').slice(-80)}.${ext}`;
    await store.set(key, buf);
    return { key, kind: m.type === 'image' ? 'customer' : m.type === 'video' ? 'video' : 'voice', at: new Date().toISOString(), by: 'Customer (WhatsApp)' };
  } catch (e) { console.error('whatsapp media', e && e.message); return null; }
}

// Meta gives a number a new ID when it is linked again (Jan 2 2027, after Fabian signed in again on
// his phone). Older chats still hold the old ID, so replies to them go out through the new one.
const GTJ_ID = '1600190639833597';
const GTJ_ACCOUNT = '1844990026810244';
const OLD_GTJ_IDS = ['1676882842164399'];
const current = (id) => (OLD_GTJ_IDS.includes(String(id)) ? GTJ_ID : id);

// Ask Meta to send a WhatsApp account's messages to this app, and report what the token can see.
// Never returns the token.
async function connect(phoneId, wabaId) {
  const call = async (path, method = 'GET') => {
    try {
      const r = await fetch(`${GRAPH}/${path}`, { method, headers: { Authorization: `Bearer ${process.env.WA_TOKEN}` } });
      const j = await r.json().catch(() => ({}));
      return j.error ? { error: `${j.error.code}: ${j.error.message}` } : j;
    } catch (e) { return { error: 'could not reach Meta' }; }
  };
  const out = { phone: await call(`${phoneId}?fields=display_phone_number,verified_name,status,platform_type,is_on_biz_app`) };
  // Meta hides some details on numbers linked from the phone app; the basics still show whether we can reach it.
  if (out.phone.error) out.phone = { ...await call(`${phoneId}?fields=display_phone_number,verified_name`), detail: out.phone.error };
  if (wabaId) {
    out.subscribe = await call(`${wabaId}/subscribed_apps`, 'POST');
    out.apps = await call(`${wabaId}/subscribed_apps`);
    out.numbers = await call(`${wabaId}/phone_numbers?fields=id,display_phone_number,status`);
  }
  return out;
}

module.exports = { GTJ_ID, GTJ_ACCOUNT, connect, send, windowOpen, saveMedia, mimeOfKey };
