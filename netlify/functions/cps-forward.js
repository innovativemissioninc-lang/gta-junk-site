// CPS Hot Tub Movers texting number (365) 517-6300 -> Fabian's 647-204-0632.
// Twilio calls this when someone calls or texts the CPS Twilio number.
//   Voice:  logs the caller on a CPS lead in the CRM, then forwards the call to 647-204-0632.
//   SMS:    forwards the text to 647-204-0632 as "CPS reply from <number>: <text>".
// Customers only ever deal with 647-204-0632; this number exists only because
// carriers let Twilio text from numbers it owns.
const crypto = require('crypto');
const blobs = require('@netlify/blobs');
const smsIn = require('../lib/crm-sms-in.js');
const { getSettings } = require('../lib/crm-docs.js');

// CRM milestone 1 (Dec 2026): every CPS text is also logged on a CPS lead in
// the shared CRM. A CRM problem never stops the forward to Fabian: any error
// is logged and swallowed.
async function logToCrm(event, from, text, media) {
  try {
    if (blobs.connectLambda) blobs.connectLambda(event);
    const store = blobs.getStore({ name: 'crm', consistency: 'strong' });
    const settings = await getSettings(store);
    const d10 = (n) => String(n || '').replace(/\D/g, '').slice(-10);
    const isFabian = [settings.ownerMobile, FABIAN].map(d10).includes(d10(from));
    const own = [settings.smsFrom, settings.alertMobile, '+13655176300'].map(d10);
    // CPS AI texting, set in CRM Settings:
    //   off  - texts are only logged and forwarded
    //   test - the AI answers ONLY Fabian's own phone, as if he were a customer (safe testing)
    //   on   - the AI answers every customer
    const mode = settings.cpsAiText || 'test';
    if (own.includes(d10(from)) || (isFabian && mode !== 'test')) return { note: 'skipped: own number', reply: '' };
    if ((mode === 'on' && !isFabian) || (mode === 'test' && isFabian)) {
      const { reply, lead } = await smsIn.converse(store, settings, { from, text, media, line: 'CPS (365) 517-6300', biz: 'cps' });
      return { note: 'ai ' + lead.id, reply };
    }
    const lead = await smsIn.logText(store, { from, text, media, line: 'CPS (365) 517-6300', biz: 'cps' });
    return { note: 'logged ' + lead.id, reply: '' };
  } catch (e) {
    console.error('cps-forward crm', e && e.message);
    return { note: 'crm error', reply: '' };
  }
}

const FABIAN = '+16472040632';

const xml = (body) => ({
  statusCode: 200,
  headers: { 'Content-Type': 'text/xml' },
  body: `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`,
});

const esc = (s) =>
  String(s || '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));

function validSignature(event, params) {
  const token = process.env.TWILIO_AUTH_TOKEN || process.env.TwilioAUTHToken;
  const sig = event.headers['x-twilio-signature'];
  if (!token || !sig) return false;
  const url = 'https://' + event.headers.host + event.path + (event.rawQuery ? '?' + event.rawQuery : '');
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const expected = crypto.createHmac('sha1', token).update(Buffer.from(data, 'utf-8')).digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(sig);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'POST only' };
  const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString() : event.body || '';
  const params = Object.fromEntries(new URLSearchParams(raw));
  if (!validSignature(event, params)) {
    console.log('cps-forward: bad or missing Twilio signature');
    return { statusCode: 403, body: 'Forbidden' };
  }

  if (params.MessageSid || params.SmsSid) {
    const from = params.From || 'unknown number';
    let text = `CPS reply from ${from}: ${params.Body || ''}`.trim();
    const media = Number(params.NumMedia || 0);
    const mediaUrls = [...Array(media)].map((_, i) => params['MediaUrl' + i]).filter(Boolean);
    if (media > 0) text += ` [${media} photo${media > 1 ? 's' : ''}: ${mediaUrls.join(' ')}]`;
    let reply = '';
    if (/^\+?\d{10,11}$/.test(String(params.From || '').replace(/[^\d+]/g, ''))) {
      const r = await logToCrm(event, params.From, String(params.Body || '').slice(0, 1500), mediaUrls);
      console.log('cps-forward crm:', r.note);
      reply = r.reply;
    }
    // Fabian always gets the customer's text; the AI's answer goes back to the customer.
    if (reply) text += `\n[AI replied: ${reply}]`;
    return xml(`<Message to="${FABIAN}">${esc(text.slice(0, 1500))}</Message>${reply ? `<Message>${esc(reply)}</Message>` : ''}`);
  }

  // Voice call: log it on a CPS lead (the 365 number is on the CPS Facebook call
  // ads from Dec 22 2026), then ring Fabian; caller ID stays the customer's own.
  // Logging never blocks the call: errors are swallowed and time is capped.
  if (/^\+?\d{10,11}$/.test(String(params.From || '').replace(/[^\d+]/g, '')) && String(params.From).replace(/\D/g, '').slice(-10) !== FABIAN.slice(-10)) {
    try {
      if (blobs.connectLambda) blobs.connectLambda(event);
      const store = blobs.getStore({ name: 'crm', consistency: 'strong' });
      await Promise.race([
        smsIn.logCall(store, { from: params.From, line: 'CPS (365) 517-6300', biz: 'cps', source: 'CPS call (365 line: Facebook call ads)' }),
        new Promise((r) => setTimeout(r, 4000)),
      ]);
    } catch (e) { console.error('cps-forward call log', e && e.message); }
  }
  return xml(`<Dial timeout="30">${FABIAN}</Dial>`);
};
