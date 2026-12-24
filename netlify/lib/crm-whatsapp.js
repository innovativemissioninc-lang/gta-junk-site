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

async function send(phoneId, to, text) {
  if (!process.env.WA_TOKEN) return { ok: false, error: 'WhatsApp is not connected yet.' };
  try {
    const res = await fetch(`${GRAPH}/${encodeURIComponent(phoneId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.WA_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body: String(text).slice(0, 4000) } })
    });
    if (res.ok) return { ok: true };
    const raw = await res.text();
    console.error('whatsapp send', res.status, raw.slice(0, 200));
    let msg = ''; try { msg = JSON.parse(raw).error.message; } catch (e) {}
    return { ok: false, error: `WhatsApp did not send it: ${msg || res.status}` };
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

module.exports = { send, windowOpen, saveMedia, mimeOfKey };
