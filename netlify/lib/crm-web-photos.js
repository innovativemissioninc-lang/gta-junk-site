/**
 * Photos customers add to a website form (Fabian, Dec 30 2026).
 * Netlify Forms dropped them: a file box that takes several files arrives empty, and big phone
 * photos go over its 8 MB limit. So /assets/form-photos.js shrinks each one and sends it here first,
 * and the form carries only a set number. crm-intake.js then puts the photos on the lead.
 */
const crypto = require('crypto');
const SET = /^[a-z0-9]{20,40}$/, MAX = 1500000, PER_SET = 24;
const LIMITS = { ip: 80, all: 1500 }; // a day

async function save({ body, ip, store }) {
  const out = (status, b) => ({ status, body: b });
  const set = String(body.set || ''), n = Number(body.n), data = String(body.data || '');
  if (!SET.test(set) || !Number.isInteger(n) || n < 0 || n >= PER_SET) return out(400, { error: 'set' });
  if (!data || data.length > MAX * 1.37) return out(413, { error: 'size' });
  const buf = Buffer.from(data, 'base64');
  if (buf.length < 500 || buf.length > MAX || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return out(400, { error: 'jpeg' });
  const day = new Date().toISOString().slice(0, 10);
  const h = crypto.createHash('sha256').update(String(ip || 'none') + day).digest('hex').slice(0, 24);
  for (const [key, max] of [[`limit/photo/${day}/ip-${h}`, LIMITS.ip], [`limit/photo/${day}/all`, LIMITS.all]]) {
    const used = Number((await store.get(key, { type: 'json' }).catch(() => null)) || 0);
    if (used >= max) return out(429, { error: 'limit' });
    await store.setJSON(key, used + 1);
  }
  await store.set(`media/web/${set}/${String(n).padStart(2, '0')}.jpg`, buf);
  return out(200, { ok: true });
}

/** Put a set of photos on a lead. Returns how many were added. */
async function attach(store, leadId, set) {
  if (!SET.test(String(set || ''))) return 0;
  const { blobs } = await store.list({ prefix: `media/web/${set}/` });
  const l = await store.get(`lead/${leadId}`, { type: 'json' });
  if (!l || !blobs.length) return 0;
  const have = new Set((l.photos || []).map((p) => p.key)), at = new Date().toISOString();
  const add = blobs.map((b) => b.key).sort().filter((k) => !have.has(k)).map((key) => ({ key, kind: 'customer', at, by: 'Customer (website)' }));
  l.photos = [...(l.photos || []), ...add].slice(-60);
  await store.setJSON(`lead/${leadId}`, l);
  return add.length;
}
module.exports = { save, attach };
