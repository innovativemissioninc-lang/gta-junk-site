/**
 * Heavy Item Helper page: the customer picks the items, types a cell number and taps "Text me my price".
 * We make (or update) the CRM lead and text them first from the business texting number.
 * Their answers arrive on /api/sms-in, where the text AI carries on.
 * Nothing the visitor types decides the wording or the price: both are worked out here.
 */
const crypto = require('crypto');
const { clean, digits, newId, listRecords, prettyPhone } = require('./crm-lib');
const { logText } = require('./crm-sms-in');
const docs = require('./crm-docs');
const notify = require('./crm-notify');
const origins = require('./crm-origin');

const ITEMS = { couch: 'a couch', bed: 'a bed', dresser: 'a dresser', fridge: 'a fridge', washer: 'a washer or dryer', treadmill: 'a treadmill', tv: 'a TV', box: 'a heavy item' };
const { tripOf, LONG } = require('./crm-trip');
const STAIRS = [0, 40, 65, 90];
const SOON = { asap: 'as soon as possible', this: 'this week', next: 'next week', flex: 'flexible' };
const LIMITS = { ip: 5, phone: 3, all: 80 }; // a day

const list = (a) => (a.length < 2 ? a[0] || 'a heavy item' : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);

/** What they asked for and the starting price. price 0 = Fabian prices it. */
function read(body) {
  const keys = [...new Set(Array.isArray(body.items) ? body.items : [])].filter((k) => Object.prototype.hasOwnProperty.call(ITEMS, k));
  const away = body.where === 'away', lift = body.stairs === 'lift', fl = [1, 2, 3].includes(Number(body.stairs)) ? Number(body.stairs) : 0;
  const asks = keys.includes('treadmill') || keys.includes('box'), heavy = asks && ['heavy', 'unsure'].includes(body.weight) ? body.weight : '';
  const spot = (v) => clean(String(v || '').replace(/[\r\n<>]+/g, ' ').replace(/https?:\S+|www\.\S+/gi, ''), 90);
  const from = spot(body.from), to = away ? spot(body.to) : '';
  const trip = away ? tripOf(from, to) : '';
  const price = heavy === 'heavy' || keys.length > 3 || trip === 'out' ? 0 : (away ? 199 : 99) + Math.max(0, keys.length - 1) * (away ? 50 : 40) + STAIRS[fl] + (trip === 'long' ? LONG : 0);
  const other = clean(String(body.other || '').replace(/[^\p{L}\p{N} ,.'’-]+/gu, ' '), 60), items = list(keys.map((k) => ITEMS[k])), stairs = lift ? 'an elevator' : fl ? `${fl} flight${fl > 1 ? 's' : ''} of stairs` : 'no stairs';
  return { keys, items, other: keys.includes('box') ? other : '', away, stairs, heavy, from, to, trip, price, soon: Object.prototype.hasOwnProperty.call(SOON, body.soon) ? SOON[body.soon] : '' };
}

const nameOf = (v) => { const n = String(v || '').trim().split(/\s+/)[0] || ''; return /^[\p{L}'’-]{2,30}$/u.test(n) ? n.charAt(0).toUpperCase() + n.slice(1) : ''; };

function texts(r, name) {
  const customer = [`Hi, I need ${r.items} moved ${r.away ? 'to another address' : 'inside my home'}.`, r.away ? [r.from && `Pickup: ${r.from}.`, r.to && `Drop-off: ${r.to}.`].filter(Boolean).join(' ') : r.from && `Address: ${r.from}.`,
    `Access: ${r.stairs}.`, r.other && `The other item: ${r.other}.`, r.heavy === 'heavy' ? 'It is over 250 lb.' : r.heavy ? 'Not sure how heavy it is.' : '', r.soon && (r.soon === 'flexible' ? 'I am flexible on when.' : `I need it ${r.soon}.`), name && `My name is ${name}.`, r.price ? `The page says from $${r.price} + HST.` : 'The page says you will price it.'].filter(Boolean).join(' ');
  const n = r.keys.length, sure = r.price && !r.heavy && !r.keys.includes('box'), only = n > 1 ? 'those are the only items' : "that's the only item";
  const reply = [`Hi${name ? ' ' + name : ''}! This is the AI assistant at GTA Heavy Item Helper, part of GTA Junk.`, `Got it: ${r.items}, ${r.away ? 'going to another address' : 'inside your home'}, ${r.stairs}.`,
    r.price ? `That starts from $${r.price} + HST${r.trip === 'long' ? ', with the longer drive included' : r.away && !r.trip ? ' for a short trip (a longer drive in the GTA adds $50)' : ''}${sure ? `. That price is good as long as ${only}. ${n < 3 ? `Each extra item is $${r.away ? 50 : 40}.` : 'Anything extra changes the price.'}` : ', and Fabian confirms the price before we come.'}` : 'This one needs a quick look, so Fabian will text you the price.',
    r.keys.includes('box') ? 'You can send a photo here too.' : '', r.soon && (r.soon === 'flexible' ? "You're flexible on timing, so Fabian will text you our availability shortly." : `You need it ${r.soon}, so Fabian will text you our availability shortly.`),
    r.price ? 'To secure your spot, we take a 30% deposit.' : '',
    sure ? (n > 1 ? 'Are those the only items you need moved?' : 'Is that the only item you need moved?') : '',
    name ? (r.soon ? '' : 'How soon do you need it?') : r.soon ? "What's your first name?" : "What's your first name, and how soon do you need it?", 'Reply STOP to opt out.'].filter(Boolean).join(' ');
  return { customer, reply };
}

async function under(store, key, max) {
  const n = Number((await store.get(key, { type: 'json' }).catch(() => null)) || 0);
  if (n >= max) return false;
  await store.setJSON(key, n + 1);
  return true;
}

async function handle({ body, ip, store }) {
  const out = (status, b) => ({ status, body: b });
  if (body.website) return out(200, { ok: true }); // hidden box: only robots fill it
  const d = digits(body.phone).replace(/^1(?=\d{10}$)/, '');
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(d)) return out(400, { error: 'phone' });
  const settings = await docs.getSettings(store);
  const own = [settings.smsFrom, settings.phone, '4166595401'].map((n) => digits(n || '').slice(-10));
  if (own.includes(d)) return out(400, { error: 'phone' });
  if (!settings.smsFrom) return out(503, { error: 'off' });

  const day = new Date().toISOString().slice(0, 10), h = (v) => crypto.createHash('sha256').update(v + day).digest('hex').slice(0, 24);
  if (!(await under(store, `limit/move/${day}/ip-${h(String(ip || 'none'))}`, LIMITS.ip)) || !(await under(store, `limit/move/${day}/ph-${h(d)}`, LIMITS.phone)) || !(await under(store, `limit/move/${day}/all`, LIMITS.all))) return out(429, { error: 'limit' });

  const r = read(body), name = nameOf(body.name), t = texts(r, name);
  // A number that opted out is never texted, even if it is typed in again.
  const known = (await listRecords(store, 'lead/')).filter((l) => digits(l.phone).slice(-10) === d);
  const optedOut = known.some((l) => l.checks && l.checks.optOut), fresh = !known.some((l) => (l.biz || 'gtj') === 'gtj');
  const lead = await logText(store, { from: '+1' + d, text: t.customer, line: 'the Heavy Item Helper page' });
  const now = new Date().toISOString();
  if (fresh) lead.source = 'Heavy Item Helper page';
  origins.stamp(lead, origins.fromLink(body.tags));
  if (name && (!lead.name || digits(lead.name) === digits(lead.phone))) lead.name = name;
  if (r.from && !lead.address) lead.address = r.from;
  if (r.soon) lead.timing = r.soon;
  if (!lead.job) lead.job = `Move ${r.items} ${r.away ? 'to another address' : 'inside the home'}`;
  lead.checks = { ...(lead.checks || {}), smsAsked: now };
  let sent = { ok: false, error: 'opted out' };
  if (!optedOut) sent = await docs.sendSms('+1' + d, t.reply, settings.smsFrom).catch((e) => ({ ok: false, error: e.message }));
  lead.notes = [sent.ok ? { at: now, by: 'AI (text)', text: t.reply } : { at: now, by: 'System', text: `The automatic text did not go out (${clean(sent.error, 160)}). Please contact them yourself.`, auto: true }, ...(lead.notes || [])];
  lead.updated = now;
  await store.setJSON(`lead/${lead.id}`, lead);
  try { await notify.notifyOwner(store, lead.id, { merged: !fresh, source: 'Heavy Item Helper page' }); } catch (e) { console.error('move alert', e && e.message); }
  return sent.ok ? out(200, { ok: true, from: prettyPhone(settings.smsFrom) }) : out(502, { error: 'send' });
}

module.exports = { handle, read, texts };
