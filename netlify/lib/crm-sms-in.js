/**
 * Customer texts to the GTA Junk texting number (Twilio) land here:
 *  1. logged on the matching CRM lead (or a new lead is created), flagged
 *     "texted back" so it shows at the top of Today;
 *  2. forwarded to the owner's cell so nothing is missed on the road.
 * STOP/UNSUBSCRIBE marks the lead opted-out (Twilio also blocks further texts).
 */
const crypto = require('crypto');
const { clean, digits, prettyPhone, listRecords, newId } = require('./crm-lib');
const { getSettings } = require('./crm-docs');
const smsAi = require('./crm-sms-ai');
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

// Log one customer text on the matching lead (or a new lead). Returns the lead.
async function logText(store, { from, text, media = [], line = '' }) {
  const now = new Date().toISOString();
  const d = digits(from);

  const leads = await listRecords(store, 'lead/');
  let lead = leads.filter((l) => digits(l.phone) === d).sort((a, b) => (b.updated || b.created).localeCompare(a.updated || a.created))[0];
  if (!lead) {
    lead = { id: newId('L'), created: now, status: 'New', source: 'Text message', name: prettyPhone(from), phone: prettyPhone(from), notes: [], links: [], checks: {} };
  }
  lead.notes = [{ at: now, by: 'Customer (text' + (line ? ' to ' + line : '') + ')', text: text + (media.length ? `\n[${media.length} photo${media.length > 1 ? 's' : ''}]` : ''), in: true }, ...(lead.notes || [])];
  if (media.length) lead.links = [...(lead.links || []), ...media].slice(-20);
  lead.unread = true; lead.unreadReply = true; lead.updated = now;
  if (/^\s*(stop|unsubscribe|cancel|end|quit)\s*$/i.test(text)) { lead.checks = { ...(lead.checks || {}), optOut: now.slice(0, 10) }; lead.unreadReply = false; }
  await store.setJSON(`lead/${lead.id}`, lead);
  return lead;
}

async function handle({ url, params, signature, store }) {
  if (!validSignature(url, params, signature)) return { status: 403, body: 'Forbidden' };
  const settings = await getSettings(store);
  const from = params.From || '';
  const d = digits(from);
  const text = clean(params.Body, 1500);
  const media = [...Array(Number(params.NumMedia || 0))].map((_, i) => params['MediaUrl' + i]).filter(Boolean);
  const lead = await logText(store, { from, text, media });
  const msgs = [];

  // AI replies right away and keeps the conversation going (not after STOP, and
  // not while Fabian is texting this customer himself from the CRM).
  const optedOut = lead.checks && lead.checks.optOut;
  let reply = '', paused = false;
  if (!optedOut && d.length >= 10) {
    if (smsAi.ownerActive(lead)) paused = true;
    else {
      const ai = await smsAi.aiReply(lead);
      reply = ai.reply;
      const now = new Date().toISOString();
      const isBlank = (v) => !v || v === lead.phone || v === '(no name)';
      if (ai.name && isBlank(lead.name)) lead.name = clean(ai.name, 60);
      if (ai.town && !lead.town) lead.town = clean(ai.town, 60);
      if (ai.job) lead.job = clean(ai.job, 200);
      if (ai.timing) lead.timing = clean(ai.timing, 100);
      lead.notes = [{ at: now, by: ai.fallback ? 'Auto-reply (text)' : 'AI (text)', text: reply }, ...(lead.notes || [])];
      lead.updated = now;
      await store.setJSON(`lead/${lead.id}`, lead);
      msgs.push(`<Message>${xmlEsc(reply)}</Message>`);
    }
  }

  // Alert Fabian on every text, with what the AI said and a link to the lead.
  const owner = settings.ownerMobile;
  if (owner && settings.leadAlerts !== 'off') {
    const who = `${lead.name && lead.name !== lead.phone ? lead.name + ' ' : ''}${prettyPhone(from)}`;
    const alert = [`GTJ TEXT from ${who}${lead.town ? ' (' + lead.town + ')' : ''}:`, `"${text}"${media.length ? ' [' + media.length + ' photo(s)]' : ''}`,
      paused ? 'AI paused (you texted them recently). Reply from the CRM.' : reply ? `AI replied: "${reply}"` : '',
      `Open: ${CRM}${lead.id}`].filter(Boolean).join('\n').slice(0, 1500);
    msgs.push(`<Message to="${xmlEsc(owner)}">${xmlEsc(alert)}</Message>`);
  }
  return { status: 200, body: `<?xml version="1.0" encoding="UTF-8"?><Response>${msgs.join('')}</Response>` };
}

module.exports = { handle, validSignature, logText };
