// Anonymous visit counter for /heavy-item-helper/. Keeps: day, which ad link, steps reached, seconds on screen, phone or computer.
// Never keeps an IP address, a cookie, a browser fingerprint or anything the visitor typed or picked. See /privacy/ section 7.
const STEPS = ['price_button', 'item', 'where', 'stairs', 'when', 'address', 'whatsapp', 'text', 'call', 'email', 'text_me_open', 'text_me_sent'];
const SENT = ['whatsapp', 'text', 'call', 'email', 'text_me_sent'];
const dayOf = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(d);

async function save(store, b, now = new Date()) {
  const id = String(b.id || ''); if (!/^[a-z0-9]{10,24}$/.test(id)) return { status: 400, body: { error: 'id' } };
  const src = String(b.src || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
  const steps = STEPS.filter((s) => Array.isArray(b.steps) && b.steps.includes(s));
  const sec = Math.max(0, Math.min(1800, Math.round(Number(b.sec) || 0)));
  await store.setJSON('v/' + dayOf(now) + '/' + id, { src, steps, sec, phone: !!b.phone });
  return { status: 200, body: { ok: true } };
}

async function report(store, day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { status: 400, body: { error: 'day' } };
  const { blobs } = await store.list({ prefix: 'v/' + day + '/' });
  const rows = (await Promise.all(blobs.slice(0, 2000).map((x) => store.get(x.key, { type: 'json' })))).filter(Boolean);
  const sum = (list) => {
    const t = list.map((r) => r.sec).sort((a, b) => a - b), n = list.length, steps = {};
    STEPS.forEach((s) => { steps[s] = list.filter((r) => r.steps.includes(s)).length; });
    return { visits: n, phones: list.filter((r) => r.phone).length, middle_seconds: n ? t[Math.floor(n / 2)] : 0, left_under_10s: t.filter((x) => x < 10).length, touched_nothing: list.filter((r) => !r.steps.length).length, contacted: list.filter((r) => r.steps.some((s) => SENT.includes(s))).length, steps };
  };
  const by = {}; [...new Set(rows.map((r) => r.src || 'other'))].forEach((s) => { by[s] = sum(rows.filter((r) => (r.src || 'other') === s)); });
  return { status: 200, body: { day, all: sum(rows), by } };
}
module.exports = { save, report, dayOf, STEPS };
