/**
 * GTA Junk CRM API core (wrapped by netlify/functions/crm.mjs) — POST /api/crm  { action, ... }  with  Authorization: Bearer <token>
 *
 * First-time setup: the owner enters the one-time setup code Claude gave
 * Fabian (only its SHA-256 is stored here) plus his name and a PIN. After that
 * the owner adds Marlon, Jerome, etc. from Settings. PINs are stored as scrypt
 * hashes. Five wrong PINs lock that user for 15 minutes.
 * Data lives in Netlify Blobs (store "crm"); see netlify/lib/crm-lib.js.
 */
const crypto = require('crypto');
const { STATUSES, newId, clean, prettyPhone, listRecords, bizOf } = require('./crm-lib');
const docs = require('./crm-docs');
const waLib = require('./crm-whatsapp');
const { runAssistant } = require('./crm-assistant');
const walkthrough = require('./crm-walkthrough');
const labels = require('./crm-label');
const cards = require('./crm-cards');
const shots = require('./crm-shots');
const gcal = require('./crm-gcal');
const dealWatch = require('./crm-deal-watch');
const playbook = require('../../crm/playbook.js');
const crew = require('./crm-crew');
const CHECK_KEYS = new Set([...playbook.STEPS.map((x) => x[0]), 'photosAsked', 'depositAsked', 'followup1', 'followup2', 'followup3', 'payReminders', 'optOut']);

const SETUP_HASH = 'c3851e25789d1e0f7c66a6cca6c814805c8d54da71111caf6dbcaaa7c6e9d69b';
const TOKEN_DAYS = 60;

const LEAD_FIELDS = ['name', 'phone', 'email', 'address', 'town', 'job', 'what', 'details', 'timing', 'source', 'status',
  'quote', 'price', 'visitDate', 'visitTime', 'jobDate', 'jobTime', 'crew', 'followUp', 'partnerId', 'reviewAsked', 'lostReason', 'biz'];
const PARTNER_FIELDS = ['type', 'name', 'title', 'company', 'phone', 'mobile', 'email', 'website', 'address', 'area', 'stage', 'lastTouch', 'nextTouch', 'referrals', 'metBy', 'metAt', 'metWhere'];
const PARTNER_STAGES = ['To visit', 'Card dropped', 'Talked', 'Interested', 'Referring', 'Not a fit'];

const json = (status, obj) => ({ statusCode: status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(obj) });

function hashPin(pin, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(String(pin), salt, 32).toString('hex') };
}
function pinOk(pin, user) {
  const h = crypto.scryptSync(String(pin), user.salt, 32);
  const b = Buffer.from(user.hash, 'hex');
  return h.length === b.length && crypto.timingSafeEqual(h, b);
}
const userKey = (name) => `user/${String(name).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

async function secret(store) {
  let s = await store.get('config/secret', { consistency: 'strong' });
  if (!s) {
    await store.set('config/secret', crypto.randomBytes(32).toString('hex'), { onlyIfNew: true });
    s = await store.get('config/secret', { consistency: 'strong' });
  }
  return s;
}
async function sign(store, user) {
  const payload = Buffer.from(JSON.stringify({ n: user.name, r: user.role, e: Date.now() + TOKEN_DAYS * 864e5, v: user.ver || 1 })).toString('base64url');
  const mac = crypto.createHmac('sha256', await secret(store)).update(payload).digest('base64url');
  return `${payload}.${mac}`;
}
async function verify(store, token) {
  if (!token || !token.includes('.')) return null;
  const [payload, mac] = token.split('.');
  const want = crypto.createHmac('sha256', await secret(store)).update(payload).digest('base64url');
  if (want.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(mac))) return null;
  const p = JSON.parse(Buffer.from(payload, 'base64url').toString());
  if (p.e < Date.now()) return null;
  const user = await store.get(userKey(p.n), { type: 'json', consistency: 'strong' });
  if (!user || (user.ver || 1) !== p.v) return null; // removed user or PIN changed
  return user;
}
const publicUser = (u) => ({ name: u.name, role: u.role, email: u.email || '', title: u.title || '', phone: u.phone || '' });

exports.verify = verify; // also used by page-tally.mjs
exports.handle = async (event, store) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'POST only' });
  let body;
  try { body = JSON.parse(event.body || '{}'); } catch (e) { return json(400, { error: 'bad json' }); }
  const a = body.action;

  try {
    // ---------- no-auth actions ----------
    if (a === 'status') {
      const { blobs: users } = await store.list({ prefix: 'user/' });
      return json(200, { setupNeeded: users.length === 0 });
    }
    if (a === 'setup') {
      const { blobs: users } = await store.list({ prefix: 'user/' });
      if (users.length) return json(403, { error: 'Already set up. Log in instead.' });
      const code = String(body.code || '').trim().toUpperCase();
      if (crypto.createHash('sha256').update(code).digest('hex') !== SETUP_HASH) return json(403, { error: 'Setup code is wrong.' });
      const name = clean(body.name, 40);
      if (!name || !/^\d{4,8}$/.test(String(body.pin || ''))) return json(400, { error: 'Enter your name and a 4–8 digit PIN.' });
      const user = { name, role: 'owner', ver: 1, ...hashPin(body.pin), fails: 0, lockUntil: 0, created: new Date().toISOString() };
      await store.setJSON(userKey(name), user, { onlyIfNew: true });
      return json(200, { token: await sign(store, user), user: publicUser(user) });
    }
    if (a === 'publicDoc' || a === 'acceptQuote' || a === 'askQuote') {
      const d = await store.get(`doc/${clean(body.id, 60)}`, { type: 'json' });
      if (!d || !body.t || d.token !== String(body.t) || d.status === 'Void') return json(404, { error: 'This link is not valid.' });
      const settings = await docs.getSettings(store);
      // "Ask a question" on the quote page: it lands on the lead and texts Fabian, so a doubt is not a silent no.
      if (a === 'askQuote') {
        const text = clean(body.text, 600);
        if (d.type !== 'quote' || text.length < 3) return json(400, { error: 'Please type your question.' });
        if ((d.asks || 0) >= 5) return json(429, { error: 'Please call or text us and we will sort it out.' });
        const l = d.leadId && await store.get(`lead/${d.leadId}`, { type: 'json' });
        if (!l) return json(404, { error: 'Please call or text us and we will sort it out.' });
        d.asks = (d.asks || 0) + 1; await store.setJSON(`doc/${d.id}`, d);
        const at = new Date().toISOString();
        l.notes = [{ at, by: 'Customer', text: `Asked on quote ${d.id}: "${text}"` }, ...(l.notes || [])]; l.unread = true; l.unreadReply = true; l.updated = at;
        await store.setJSON(`lead/${l.id}`, l);
        await require('./crm-notify').notifyMessage(store, l.id, text, 'Quote question', false, { urgent: true });
        return json(200, { doc: docs.publicDoc(d, settings) });
      }
      if (a === 'acceptQuote') {
        if (d.type !== 'quote') return json(400, { error: 'Not a quote' });
        if (d.status !== 'Accepted') {
          if (clean(body.name, 80).length < 2) return json(400, { error: 'Please type your name to accept.' });
          if (body.owns !== true) return json(400, { error: 'Please confirm the items are yours or you have the owner\'s permission.' });
          const extras = (d.items || []).map((it, i) => [it, i]).filter(([it]) => it.optional);
          if (extras.length) {
            const pick = body.options || {};
            if (extras.some(([, i]) => typeof pick[i] !== 'boolean')) return json(400, { error: 'Please choose yes or no for each optional extra.' });
            extras.forEach(([it, i]) => { it.optional = pick[i] ? 'yes' : 'no'; });
            Object.assign(d, docs.computeTotals(d, settings));
          }
          const said = extras.map(([it]) => ` ${it.optional === 'yes' ? 'YES' : 'NO'} to the extra: ${it.desc} ($${it.qty * it.price} + HST).`).join('');
          d.status = 'Accepted'; d.acceptedAt = new Date().toISOString(); d.acceptedName = clean(body.name, 80);
          // What was agreed, kept as it was: later changes to the terms never touch it.
          d.agreement = { at: d.acceptedAt, name: d.acceptedName, place: clean(body.place, 120), owns: true, startEarly: body.startEarly === true, terms: docs.termsFor(d, settings), total: d.total, deposit: d.deposit, depositPct: d.depositPct == null ? settings.depositPct : d.depositPct, supplier: d.createdBy || '', ...(extras.length ? { items: d.items } : {}) };
          await store.setJSON(`doc/${d.id}`, d);
          const l = d.leadId && await store.get(`lead/${d.leadId}`, { type: 'json' });
          if (l) { if (extras.length) l.quote = String(d.subtotal - (d.discount || 0)); l.notes = [{ at: d.acceptedAt, by: 'Customer', text: `Accepted quote ${d.id} online${d.acceptedName ? ' (' + d.acceptedName + ')' : ''}.${said} ${d.agreement.startEarly ? 'Asked us to start within 10 days.' : 'Did NOT ask to start early: can cancel for a full refund for 10 days.'} Book the job and collect the deposit.` }, ...(l.notes || [])]; l.unread = true; l.followUp = d.acceptedAt.slice(0, 10); l.updated = d.acceptedAt; await store.setJSON(`lead/${l.id}`, l); }
        }
      } else if (d.status === 'Sent' && !d.viewedAt) {
        d.viewedAt = new Date().toISOString(); await store.setJSON(`doc/${d.id}`, d);
        if (d.type === 'quote' && d.leadId) await require('./crm-notify').notifyViewed(store, d);
      }
      return json(200, { doc: docs.publicDoc(d, settings) });
    }
    if (a === 'login') {
      const user = await store.get(userKey(body.name || ''), { type: 'json', consistency: 'strong' });
      if (!user) return json(401, { error: 'Name or PIN is wrong.' });
      if (user.lockUntil > Date.now()) return json(429, { error: 'Too many tries. Wait 15 minutes.' });
      if (!pinOk(body.pin || '', user)) {
        user.fails = (user.fails || 0) + 1;
        if (user.fails >= 5) { user.lockUntil = Date.now() + 15 * 6e4; user.fails = 0; }
        await store.setJSON(userKey(user.name), user);
        return json(401, { error: 'Name or PIN is wrong.' });
      }
      if (user.fails) { user.fails = 0; await store.setJSON(userKey(user.name), user); }
      return json(200, { token: await sign(store, user), user: publicUser(user) });
    }

    // ---------- signed-in actions ----------
    const auth = (event.headers.authorization || event.headers.Authorization || '').replace(/^Bearer\s+/i, '');
    const me = await verify(store, auth);
    if (!me) return json(401, { error: 'Please log in again.' });
    const now = new Date().toISOString();

    // Crew logins: an allow-list, so anything new stays closed to them until it is added on purpose.
    const isCrew = me.role !== 'owner';
    if (isCrew && !crew.ACTIONS.has(a)) return json(403, { error: 'Only the office can do this.' });
    if (a === 'crewUpdate') { const r = await crew.update(store, me, body); return json(r.error ? 400 : 200, r); }
    if (isCrew && a === 'load') return json(200, { me: publicUser(me), leads: (await crew.myJobs(store, me)).map(crew.view), partners: [], users: [], docs: [], statuses: STATUSES, partnerStages: [], settings: {} });
    if (isCrew && a === 'addPhoto' && !(await crew.myJob(store, me, body.leadId))) return json(403, { error: 'That job is not on your list.' });
    if (isCrew && a === 'media' && !(await crew.myJobs(store, me)).some((l) => crew.photosFor(l).some((p) => p.key === body.key))) return json(403, { error: 'Not on your jobs.' });
    if (a === 'clearIssue') {
      const l = await store.get(`lead/${clean(body.leadId, 60)}`, { type: 'json' }); if (!l) return json(404, { error: 'Lead not found' });
      if (l.issue) { l.notes = [{ at: now, by: me.name, text: 'Problem sorted.', auto: true }, ...(l.notes || [])]; delete l.issue; l.updated = now; await store.setJSON(`lead/${l.id}`, l); }
      return json(200, { lead: l });
    }

    if (a === 'load') {
      const [leads, partners, users, allDocs, settings] = await Promise.all([listRecords(store, 'lead/'), listRecords(store, 'partner/'), listRecords(store, 'user/'), listRecords(store, 'doc/'), docs.getSettings(store)]);
      return json(200, { me: publicUser(me), leads, partners, users: users.map(publicUser), statuses: STATUSES, partnerStages: PARTNER_STAGES,
        docs: allDocs.map((d) => ({ ...d, url: docs.docUrl(d) })), settings: { ...settings, estimator: walkthrough.estimatorFrom(settings) } });
    }

    if (a.startsWith('learn')) { // what the AI has learned about the business: his to keep or drop
      if (me.role !== 'owner') return json(403, { error: 'Only the owner can do that.' });
      const learn = require('./crm-learn');
      if (a === 'learnAdd' && !await learn.add(store, { text: body.text, kind: body.kind, by: me.name })) return json(400, { error: 'Type what it should remember.' });
      if (a === 'learnSet' && !await learn.set(store, clean(body.id, 60), { status: body.status, text: body.text })) return json(404, { error: 'Not found' });
      if (a === 'learnReview' && !await require('./crm-wa-batch').handOn({ learn: true, hours: 48 })) return json(500, { error: 'The review did not start. Try again.' });
      const [m, all] = await Promise.all([learn.load(store), listRecords(store, 'lead/')]);
      return json(200, { lessons: m.lessons.filter((l) => l.status !== 'off'), lastReview: m.lastReview || null, score: learn.score(all), prices: learn.hisPrices(all).slice(0, 15) });
    }
    if (a === 'speak') return json(200, await require('./crm-voice').speak(store, body.text));
    if (a === 'hear') return json(200, await require('./crm-voice').hear(store, body));
    if (a === 'assistant') {
      const out = await runAssistant({ store, me, history: body.history, page: body.page });
      if (body.voice && out.reply) { const v = require('./crm-voice'), text = v.firstPart(out.reply), r = await v.speak(store, text); if (r.src) out.first = { text, src: r.src }; }
      return json(200, out);
    }
    if (a === 'sendSms') {
      const to = '+1' + String(body.to || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
      const text = clean(body.body, 1200);
      if (!text) return json(400, { error: 'Type a message first.' });
      // Milestone 1: CPS leads are in the CRM for capture only. Texts from the
      // CRM go out from the GTA Junk number with GTA Junk wording, so they are
      // refused for CPS leads until CPS gets its own number and templates.
      // A reply goes where the customer wrote: WhatsApp customers get WhatsApp, unless "text" was picked on the card.
      let wa = null;
      if (body.leadId) {
        const target = await store.get(`lead/${clean(body.leadId, 60)}`, { type: 'json' });
        if (target && target.wa && (body.via || playbook.channel(target).via) === 'whatsapp') wa = target.wa;
        if (wa && !waLib.windowOpen(target)) return json(400, { error: 'It is over 24 hours since they wrote on WhatsApp, so WhatsApp will not allow it. Not sent. You can send it as a text instead.' });
        if (target && bizOf(target) === 'cps') return json(400, { error: 'CPS texting from the CRM is not set up yet. Text from your own phone (647-204-0632) for now.' });
      }
      const settings = await docs.getSettings(store);
      if (!wa && to.length !== 12) return json(400, { error: 'Need a 10-digit number and a message.' });
      const r = wa ? await waLib.send(wa.phoneId, wa.id, text) : await docs.sendSms(to, text, settings.smsFrom);
      if (!r.ok) return json(502, { error: r.error });
      const note = { at: now, by: me.name, text: `Texted from ${wa ? 'WhatsApp' : prettyPhone(settings.smsFrom)}: "${text}"` };
      for (const [kind, id] of [['lead', body.leadId], ['partner', body.partnerId]]) {
        if (!id) continue;
        const rec = await store.get(`${kind}/${id}`, { type: 'json' });
        if (!rec) continue;
        rec.notes = [note, ...(rec.notes || [])]; rec.updated = now;
        if (kind === 'lead') {
          const day = now.slice(0, 10); rec.checks = rec.checks || {};
          const ck = playbook.PURPOSE_CHECK[body.purpose];
          if (ck) rec.checks[ck] = day;
          if (body.purpose === 'payReminder') rec.checks.payReminders = [rec.checks.payReminders, day].filter(Boolean).join(',');
          if (body.purpose === 'review') rec.reviewAsked = day;
          if (!rec.checks.replied) rec.checks.replied = day;
          if (rec.status === 'New') rec.status = 'Contacted';
          rec.unread = false; rec.unreadReply = false;
          note.out = true;
        } else rec.lastTouch = now.slice(0, 10);
        await store.setJSON(`${kind}/${id}`, rec);
      }
      // A quote/invoice link inside the text marks that document Sent.
      const m = text.match(/\/crm\/doc\/\?id=([A-Z0-9-]+)/);
      if (m) { const d = await store.get(`doc/${m[1]}`, { type: 'json' }); if (d && d.status === 'Draft') { d.status = 'Sent'; d.sentAt = now; await store.setJSON(`doc/${d.id}`, d); } }
      const deal = body.leadId ? await dealWatch.check(store, settings, clean(body.leadId, 60)) : null;
      return json(200, { ok: true, booked: !!deal, via: wa ? 'whatsapp' : 'sms' });
    }
    if (a === 'sendWa') {
      const key = `lead/${clean(body.leadId, 60)}`;
      const text = clean(body.body, 3000);
      const target = await store.get(key, { type: 'json' });
      if (!target || !target.wa) return json(400, { error: 'This customer has not messaged on WhatsApp.' });
      if (!text) return json(400, { error: 'Type a message first.' });
      if (!waLib.windowOpen(target)) return json(400, { error: 'WhatsApp only allows a reply within 24 hours of their last message. Call or text them instead.' });
      const r = await waLib.send(target.wa.phoneId, target.wa.id, text);
      if (!r.ok) return json(502, { error: r.error });
      // Read again: the customer may have written while this was sending.
      const rec = await store.get(key, { type: 'json' });
      // "Texted from ..." tells the AI that Fabian wrote this himself (see ownerWrote).
      rec.notes = [{ at: now, by: me.name, text: `Texted from WhatsApp: "${text}"`, out: true }, ...(rec.notes || [])];
      rec.updated = now; rec.unread = false; rec.unreadReply = false;
      rec.checks = rec.checks || {}; if (!rec.checks.replied) rec.checks.replied = now.slice(0, 10);
      if (rec.status === 'New') rec.status = 'Contacted';
      await store.setJSON(key, rec);
      const deal = await dealWatch.check(store, await docs.getSettings(store), rec.id);
      return json(200, { lead: deal || rec, booked: !!deal });
    }
    if (a === 'photoLook') { // look at a customer's WhatsApp photos again and note the price; sends nothing
      const l = await store.get(`lead/${clean(body.leadId, 60)}`, { type: 'json' }); if (!l) return json(404, { error: 'Lead not found' });
      const was = l.photoQuote || {}; delete l.photoQuote; const note = await require('./crm-photo-price').look(store, l); if (!note) return json(400, { error: 'No customer photos from the last 7 days to look at.' });
      const more = await require('./crm-photo-price').learned(store, l).catch(() => '');
      const rec = (await store.get(`lead/${l.id}`, { type: 'json' })) || l; rec.photoQuote = { ...l.photoQuote, ...(was.sentAt ? { sentAt: was.sentAt, sentPrice: was.sentPrice } : {}) };
      rec.notes = [{ at: now, by: 'Photo check (only you see this)', text: note + more, auto: true }, ...(rec.notes || [])]; rec.updated = now; await store.setJSON(`lead/${rec.id}`, rec);
      return json(200, { note: note + more, look: l.photoQuote });
    }
    if (a === 'walkPrice') { const r = await walkthrough.reprice({ store, walkId: body.walkId, extras: body.extras }); return json(r.error ? 400 : 200, r); }
    if (a === 'walkFrames') { const r = await walkthrough.savePart({ store, up: body.up, part: body.part, frames: body.frames }); return json(r.error ? 400 : 200, r); }
    if (a === 'walkthrough') {
      const r = await walkthrough.analyze({ store, me, leadId: clean(body.leadId, 60), frames: body.frames, up: body.up, parts: body.parts, labels: body.labels, notes: body.notes, checklist: body.checklist, extras: body.extras });
      if (r.error) return json(400, { error: r.error });
      return json(200, r);
    }
    if (a === 'walkMedia') {
      const buf = await store.get(`media/${clean(body.id, 60)}/${parseInt(body.i, 10) || 0}.jpg`, { type: 'arrayBuffer' });
      if (!buf) return json(404, { error: 'Not found' });
      return json(200, { src: 'data:image/jpeg;base64,' + Buffer.from(buf).toString('base64') });
    }
    if (a === 'addPhoto') {
      const l = await store.get(`lead/${clean(body.leadId, 60)}`, { type: 'json' });
      if (!l) return json(404, { error: 'Lead not found' });
      const kind = ['before', 'after', 'problem', 'other', ...(isCrew ? [] : ['customer'])].includes(body.kind) ? body.kind : 'other';
      const data = String(body.data || '');
      if (!data.startsWith('data:image/jpeg;base64,') || data.length > 1500000) return json(400, { error: 'Photo too large or not a JPEG' });
      const key = `media/lead/${l.id}/${kind}-${Date.now()}.jpg`;
      await store.set(key, Buffer.from(data.split(',')[1], 'base64'));
      l.photos = [...(l.photos || []), { key, kind, at: now, by: me.name }].slice(-60);
      l.checks = l.checks || {};
      if (kind === 'before' && !l.checks.beforePhotos) l.checks.beforePhotos = now.slice(0, 10);
      if (kind === 'after' && !l.checks.afterPhotos) l.checks.afterPhotos = now.slice(0, 10);
      l.updated = now;
      await store.setJSON(`lead/${l.id}`, l);
      return json(200, { lead: isCrew ? crew.view(l) : l });
    }
    if (a === 'social') { const r = await require('./crm-social').act(store, me, body); return json(r.error ? 400 : 200, r); }
    if (a === 'askPhoto') { // a photo or screenshot shown to the assistant
      const data = String(body.data || '');
      if (!data.startsWith('data:image/jpeg;base64,') || data.length > 3000000) return json(400, { error: 'Photo too large or not a JPEG' });
      const key = `media/ask/${newId('A')}.jpg`;
      await store.set(key, Buffer.from(data.split(',')[1], 'base64'));
      return json(200, { key });
    }
    if (a === 'media') {
      const key = clean(body.key, 200);
      if (!key.startsWith('media/')) return json(400, { error: 'bad key' });
      const buf = await store.get(key, { type: 'arrayBuffer' });
      if (!buf) return json(404, { error: 'Not found' });
      // Sent in parts: a function response is limited to about 6 MB and customer videos can be bigger.
      const PART = 3 * 1024 * 1024, all = Buffer.from(buf), i = Math.max(0, parseInt(body.part, 10) || 0);
      const mime = waLib.mimeOfKey(key);
      return json(200, { src: `data:${mime};base64,` + all.subarray(i * PART, (i + 1) * PART).toString('base64'), parts: Math.ceil(all.length / PART) || 1, mime });
    }
    if (a === 'walks') {
      const all = await listRecords(store, 'walk/');
      return json(200, { walks: all.filter((w) => !body.leadId || w.leadId === body.leadId).sort((x, y) => y.created.localeCompare(x.created)).slice(0, 20) });
    }
    if (a === 'saveDoc') {
      const input = body.doc || {};
      if (input.leadId && !input.id) {
        const l = await store.get(`lead/${input.leadId}`, { type: 'json' });
        if (l) Object.assign(input, { customerName: l.name, customerPhone: l.phone, customerEmail: l.email, customerAddress: [l.address, l.town].filter(Boolean).join(', '), jobDate: input.jobDate || l.jobDate });
        // Heavy item moves get the bear logo and moving terms by themselves; everything else is GTA Junk.
        if (l && !('kind' in input)) input.kind = playbook.docKind(l, await listRecords(store, 'doc/'));
      }
      const d = await docs.saveDoc(store, input, me.name);
      return json(200, { doc: { ...d, url: docs.docUrl(d) } });
    }
    if (a === 'saveSettings') {
      if (me.role !== 'owner') return json(403, { error: 'Only the owner can change business settings.' });
      const cur = await docs.getSettings(store);
      const next = { ...cur };
      if (body.settings && body.settings.estimator) {
        const e = body.settings.estimator, out = {};
        for (const k of ['minimum', 'estateMinimum', 'hotTubMinimum', 'perYard', 'trailerYards', 'stairsPerFlight', 'longCarry', 'dismantlePerHour', 'heavyPerTonne', 'bobcatPerHour', 'excavatorPerHour', 'binEach', 'vehicleRemoval', 'bigJobYards', 'labourPerHour', 'crewDayPay', 'binCost', 'binTonnes', 'mixBinCost', 'mixBinTonnes', 'extraTonne', 'junkTonnePerYard', 'dumpPerTonne', 'keepPct', 'fullLoad', 'trailerTonnes', 'weightRate']) if (k in e) out[k] = docs.num(e[k]);
        next.estimator = { ...(cur.estimator || {}), ...out };
      }
      if (body.settings && 'ownerMobile' in body.settings) { const d = String(body.settings.ownerMobile).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); body.settings.ownerMobile = d.length === 10 ? '+1' + d : ''; }
      for (const k of Object.keys(docs.DEFAULT_SETTINGS)) if (k in (body.settings || {})) next[k] = ['hstRate', 'depositPct', 'quoteValidDays'].includes(k) ? docs.num(body.settings[k]) : clean(body.settings[k], 5000);
      await store.setJSON('config/settings', next);
      return json(200, { settings: next });
    }

    // What was spent on one ad or source in one month (typed by Fabian), so Results can show cost per booked job.
    if (a === 'saveSpend') {
      if (me.role !== 'owner') return json(403, { error: 'Only the owner can do that.' });
      const month = String(body.month || ''), key = clean(body.key, 160), amount = Math.max(0, docs.num(body.amount));
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !key) return json(400, { error: 'Pick a month first.' });
      const cur = await docs.getSettings(store), spend = { ...(cur.spend || {}) }, id = month + '|' + key;
      if (amount) spend[id] = amount; else delete spend[id];
      await store.setJSON('config/settings', { ...cur, spend });
      return json(200, { spend });
    }

    // Fill in who and what on leads that are still just a number. A few at a time; the app asks again until none are left.
    if (a === 'labelLeads') {
      const todo = (await listRecords(store, 'lead/')).filter(labels.needsLabel).sort((x, y) => y.created.localeCompare(x.created));
      const done = (await Promise.all(todo.slice(0, 6).map((l) => labels.label(store, l.id)))).filter(Boolean);
      return json(200, { leads: done, left: done.length ? todo.length - done.length : 0 });
    }
    if (a === 'saveLead') {
      const input = body.lead || {};
      let lead = input.id ? await store.get(`lead/${input.id}`, { type: 'json' }) : null;
      const isNew = !lead;
      if (isNew) lead = { id: newId('L'), created: now, status: 'New', notes: [], links: [], source: 'Added by ' + me.name };
      const changes = [];
      for (const f of LEAD_FIELDS) {
        if (!(f in input)) continue;
        let v = clean(input[f], f === 'details' ? 6000 : 300);
        if (f === 'phone') v = prettyPhone(v);
        if (f === 'status' && !STATUSES.includes(v)) continue;
        if (f === 'biz') { if (v === 'cps') lead.biz = 'cps'; else delete lead.biz; continue; }
        if (!isNew && (lead[f] || '') !== v && ['status', 'quote', 'price', 'jobDate', 'crew'].includes(f)) changes.push(`${f}: ${lead[f] || '—'} → ${v || '—'}`);
        if (f === 'what' && (lead.what || '') !== v) { if (v) lead.whatSet = true; else delete lead.whatSet; } // his own title stays
        lead[f] = v;
      }
      if (input.checks && typeof input.checks === 'object') {
        lead.checks = lead.checks || {};
        for (const [k, v] of Object.entries(input.checks)) if (CHECK_KEYS.has(k)) { if (v) lead.checks[k] = clean(v, 200); else delete lead.checks[k]; changes.push(`${k}: ${v ? 'done' : 'cleared'}`); }
      }
      if ('depositPaid' in input) { lead.depositPaid = docs.num(input.depositPaid); changes.push(`deposit received: $${lead.depositPaid}`); }
      lead.unread = false; lead.unreadReply = false;
      lead.updated = now;
      if (changes.length) lead.notes.unshift({ at: now, by: me.name, text: changes.join(' · '), auto: true });
      if (isNew) lead.notes.unshift({ at: now, by: me.name, text: 'Lead added.', auto: true });
      // CRM is the master record; Google Calendar mirrors booked jobs.
      const cal = await gcal.syncLead(lead);
      if (cal.action === 'created' || cal.action === 'cancelled') lead.notes.unshift({ at: now, by: 'Calendar', text: cal.action === 'created' ? 'Added to Google Calendar.' : 'Marked CANCELLED in Google Calendar.', auto: true });
      if (cal.action === 'error') lead.notes.unshift({ at: now, by: 'Calendar', text: `Google Calendar not updated (${cal.error}). Use the Add to Google Calendar button.`, auto: true });
      await store.setJSON(`lead/${lead.id}`, lead);
      return json(200, { lead, calendar: cal.action });
    }
    // Connect a WhatsApp account to this CRM (after a number is added or moved at Meta).
    // Which times are taken on Fabian's Google Calendar that day (times only).
    if (a === 'busy') {
      if (me.role !== 'owner') return json(403, { error: 'Only the owner can see the calendar.' });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date || '')) return json(400, { error: 'Pick a day.' });
      return json(200, { connected: gcal.configured(), busy: await gcal.busyOn(body.date) });
    }

    if (a === 'waConnect') {
      if (me.role !== 'owner') return json(403, { error: 'Only the owner can do this.' });
      const id = (v) => String(v || '').replace(/\D/g, '').slice(0, 20);
      // With no IDs it checks GTA Junk's own number (More > WhatsApp link).
      return json(200, await waLib.connect(id(body.phoneId) || waLib.GTJ_ID, id(body.wabaId) || (id(body.phoneId) ? '' : waLib.GTJ_ACCOUNT)));
    }
    // Copy an older WhatsApp chat (from the phone app) onto its lead, so the AI and Fabian see what was said.
    if (a === 'importChat') {
      if (me.role !== 'owner') return json(403, { error: 'Only the owner can import chats.' });
      const key = `lead/${clean(body.leadId, 60)}`;
      const l = await store.get(key, { type: 'json' });
      if (!l) return json(404, { error: 'Lead not found' });
      const have = new Set((l.notes || []).map((n) => n.at + n.text));
      const add = (Array.isArray(body.messages) ? body.messages : []).slice(0, 80).map((m) => {
        const t = clean(m.text, 1500), at = new Date(m.at);
        if (!t || isNaN(at) || at > new Date()) return null;
        return m.from === 'me' ? { at: at.toISOString(), by: `${me.name} (WhatsApp app)`, text: `Texted from WhatsApp app: "${t}"`, out: true } : { at: at.toISOString(), by: 'Customer (WhatsApp app)', text: t, in: true };
      }).filter((n) => n && !have.has(n.at + n.text));
      // Newest first, and messages from the same minute keep the order they were given in.
      l.notes = [...(l.notes || []), ...add.reverse()].sort((x, y) => y.at.localeCompare(x.at));
      if (body.waUser) l.waUser = clean(body.waUser, 60).replace(/^@/, '');
      l.waOld = true;
      await store.setJSON(key, l);
      return json(200, { lead: l, added: add.length });
    }
    if (a === 'note') {
      const key = `${body.kind === 'partner' ? 'partner' : 'lead'}/${body.id}`;
      const rec = await store.get(key, { type: 'json' });
      if (!rec) return json(404, { error: 'Not found' });
      const text = clean(body.text, 3000);
      if (text) rec.notes = [{ at: now, by: me.name, text }, ...(rec.notes || [])];
      if (body.kind === 'partner' && body.touch) rec.lastTouch = now.slice(0, 10);
      rec.unread = false; rec.updated = now;
      await store.setJSON(key, rec);
      return json(200, { record: rec });
    }
    if (a === 'markRead') {
      const rec = await store.get(`lead/${body.id}`, { type: 'json' });
      if (rec && (rec.unread || rec.unreadReply)) { rec.unread = false; rec.unreadReply = false; await store.setJSON(`lead/${body.id}`, rec); }
      return json(200, { ok: true });
    }
    if (a === 'savePartner') {
      const input = body.partner || {};
      let p = input.id ? await store.get(`partner/${input.id}`, { type: 'json' }) : null;
      if (!p) p = { id: newId('P'), created: now, notes: [{ at: now, by: me.name, text: 'Partner added.', auto: true }], referrals: 0 };
      for (const f of PARTNER_FIELDS) {
        if (!(f in input)) continue;
        let v = f === 'referrals' ? Math.max(0, parseInt(input[f], 10) || 0) : clean(input[f], 300);
        if (f === 'phone' || f === 'mobile') v = prettyPhone(v);
        if (f === 'stage' && !PARTNER_STAGES.includes(v)) continue;
        p[f] = v;
      }
      if (input.note) p.notes = [{ at: now, by: me.name, text: clean(input.note, 3000) }, ...(p.notes || [])];
      for (const [i, img] of (input.cardImages || []).slice(0, 2).entries()) {
        if (typeof img !== 'string' || !img.startsWith('data:image/jpeg;base64,') || img.length > 1500000) continue;
        const key = `media/partner/${p.id}/card-${Date.now()}-${i}.jpg`;
        await store.set(key, Buffer.from(img.split(',')[1], 'base64'));
        p.cards = [...(p.cards || []), key].slice(-6);
      }
      if ('unreadReferral' in input) p.unreadReferral = !!input.unreadReferral;
      p.updated = now;
      await store.setJSON(`partner/${p.id}`, p);
      return json(200, { partner: p });
    }

    if (a === 'scanLead') {
      const r = await shots.readShots(body.images, body.text);
      return json(r.error ? 400 : 200, r);
    }
    if (a === 'roughPrice') { const r = await require('./crm-rough-price').rough(store, body); return json(r.error ? 400 : 200, r); } // private to Fabian, sends nothing
    if (a === 'scanCard') {
      const r = await cards.readCard(body.images);
      if (r.error) return json(400, { error: r.error });
      return json(200, r);
    }
    if (a === 'partnerEmailed') {
      const p = await store.get(`partner/${clean(body.id, 60)}`, { type: 'json' });
      if (!p) return json(404, { error: 'Partner not found' });
      const day = now.slice(0, 10);
      p.notes = [{ at: now, by: me.name, text: `${body.kind === 'text' ? 'Texted' : 'Emailed'} ${clean(body.what, 80) || 'a thank-you'} from ${clean(body.from, 120) || me.name}${body.subject ? ': "' + clean(body.subject, 160) + '"' : ''}`, out: true }, ...(p.notes || [])];
      p.lastTouch = day; p.thanked = p.thanked || day;
      if (!p.nextTouch || p.nextTouch <= day) { const x = new Date(day + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + 14); p.nextTouch = x.toISOString().slice(0, 10); }
      if (['To visit', 'Card dropped'].includes(p.stage)) p.stage = 'Talked';
      p.updated = now;
      await store.setJSON(`partner/${p.id}`, p);
      return json(200, { partner: p });
    }
    if (a === 'saveProfile') {
      // Your own email/title/phone for signatures; the owner can set anyone's.
      const target = body.name && me.role === 'owner' ? await store.get(userKey(body.name), { type: 'json' }) : me;
      if (!target) return json(404, { error: 'No such team member' });
      if ('email' in body) { const e = clean(body.email, 120).toLowerCase(); if (e && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(e)) return json(400, { error: 'That email looks wrong.' }); target.email = e; }
      if ('title' in body) target.title = clean(body.title, 60);
      if ('phone' in body) target.phone = prettyPhone(body.phone);
      await store.setJSON(userKey(target.name), target);
      return json(200, { user: publicUser(target) });
    }

    // ---------- team management (owner) ----------
    if (a === 'changePin') {
      if (!pinOk(body.oldPin || '', me)) return json(401, { error: 'Current PIN is wrong.' });
      if (!/^\d{4,8}$/.test(String(body.newPin || ''))) return json(400, { error: 'New PIN must be 4–8 digits.' });
      Object.assign(me, hashPin(body.newPin), { ver: (me.ver || 1) + 1 });
      await store.setJSON(userKey(me.name), me);
      return json(200, { token: await sign(store, me) });
    }
    if (a === 'addUser' || a === 'removeUser') {
      if (me.role !== 'owner') return json(403, { error: 'Only the owner can manage the team.' });
      if (a === 'addUser') {
        const name = clean(body.name, 40);
        if (!name || !/^\d{4,8}$/.test(String(body.pin || ''))) return json(400, { error: 'Enter a name and a 4–8 digit PIN.' });
        const role = body.role === 'owner' ? 'owner' : 'crew';
        const prev = await store.get(userKey(name), { type: 'json' });
        const user = { name, role, ver: ((prev && prev.ver) || 0) + 1, ...hashPin(body.pin), fails: 0, lockUntil: 0, created: now,
          email: clean(body.email, 120).toLowerCase() || (prev && prev.email) || '', title: clean(body.title, 60) || (prev && prev.title) || '', phone: prettyPhone(body.phone) || (prev && prev.phone) || '' };
        await store.setJSON(userKey(name), user);
        return json(200, { user: publicUser(user) });
      }
      if (userKey(body.name) === userKey(me.name)) return json(400, { error: "You can't remove yourself." });
      await store.delete(userKey(body.name));
      return json(200, { ok: true });
    }
    return json(400, { error: 'Unknown action' });
  } catch (e) {
    console.error('crm error', a, e && e.message);
    return json(500, { error: 'Server error. Try again.' });
  }
};
