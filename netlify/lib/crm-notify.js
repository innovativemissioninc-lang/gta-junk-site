/**
 * Lead alerts: every new lead (or a returning customer) that reaches the CRM
 * texts the owner's cell from the business texting number, with a link that
 * opens the lead in the CRM. Email alerts come from the inbox itself
 * (Netlify form notification -> info@, or the customer's own email).
 * Turn off with Settings: leadAlerts = 'off'.
 */
const { getSettings, sendSms } = require('./crm-docs');
const { bizOf } = require('./crm-lib');
const { who: whoIs, title, blankName } = require('../../crm/playbook.js');

const CRM = 'https://gtajunkandpropertycleanout.ca/crm/#/lead/';

async function notifyOwner(store, leadId, { merged, source } = {}) {
  try {
    const settings = await getSettings(store);
    if (settings.leadAlerts === 'off' || !settings.ownerMobile || !settings.smsFrom) return { skipped: true };
    const l = await store.get('lead/' + leadId, { type: 'json' });
    if (!l) return { skipped: true };
    const who = [whoIs(l) !== l.phone && !/^No name/.test(whoIs(l)) ? whoIs(l) : '', l.phone, l.email].filter(Boolean).join(', ') || 'no contact given';
    const what = [l.what && l.job && !l.job.toLowerCase().includes(l.what.toLowerCase()) ? `${l.what}: ${l.job}` : l.job || l.what, l.town].filter(Boolean).join(' – ');
    const tag = bizOf(l) === 'cps' ? 'CPS' : 'GTJ';
    const head = merged ? `${tag}: ${whoIs(l)} came back via ${source || l.source}` : `${tag} NEW LEAD (${source || l.source})`;
    const body = `${head}\n${who}${what ? '\n' + what : ''}${l.timing ? '\nWhen: ' + l.timing : ''}\nOpen: ${CRM}${l.id}`.slice(0, 600);
    return await sendSms(settings.ownerMobile, body, settings.smsFrom);
  } catch (e) { console.error('notifyOwner', e && e.message); return { ok: false }; }
}

// A customer message nobody has answered (AI off, paused or failed). At most one alert per lead every 3 minutes.
// confirmed: the customer accepted Fabian's price or time, so it skips the 3-minute limit.
// urgent: a question the AI left for him, also right away. missing: what still has to be agreed before the job can be booked.
async function notifyMessage(store, leadId, text, line = 'WhatsApp', confirmed = false, { urgent = false, missing = [] } = {}) {
  try {
    const settings = await getSettings(store);
    if (settings.leadAlerts === 'off' || !settings.ownerMobile || !settings.smsFrom) return { skipped: true };
    const l = await store.get('lead/' + leadId, { type: 'json' });
    if (!l || (!confirmed && !urgent && l.msgAlertAt && Date.now() - Date.parse(l.msgAlertAt) < 3 * 60e3)) return { skipped: true };
    l.msgAlertAt = new Date().toISOString();
    await store.setJSON('lead/' + leadId, l);
    const body = `${bizOf(l) === 'cps' ? 'CPS' : 'GTJ'} ${confirmed ? 'CUSTOMER CONFIRMED:' : line.toUpperCase() + ' from'} ${title(l)}: ${String(text).slice(0, 300)}${missing.length ? `\nTo book it, still agree on: ${missing.join(', ')}` : ''}\nReply: ${CRM}${l.id}`;
    return await sendSms(settings.ownerMobile, body, settings.smsFrom);
  } catch (e) { console.error('notifyMessage', e && e.message); return { ok: false }; }
}

// The customer opened the quote for the first time: the best minute to call.
async function notifyViewed(store, d) {
  try {
    const settings = await getSettings(store);
    if (settings.leadAlerts === 'off' || !settings.ownerMobile || !settings.smsFrom) return { skipped: true };
    const l = await store.get('lead/' + d.leadId, { type: 'json' });
    if (!l) return { skipped: true };
    return await sendSms(settings.ownerMobile, `${bizOf(l) === 'cps' ? 'CPS' : 'GTJ'}: ${title(l)} just opened your quote ($${d.total}). Good time to call${l.phone ? ': ' + l.phone : '.'}\nOpen: ${CRM}${l.id}`, settings.smsFrom);
  } catch (e) { console.error('notifyViewed', e && e.message); return { ok: false }; }
}

// The AI has collected the job details: time for Fabian to review and price it.
async function notifyReady(settings, l, aiDown) {
  try {
    if (settings.leadAlerts === 'off' || !settings.ownerMobile || !settings.smsFrom) return { skipped: true };
    const named = !blankName(l);
    const photos = (l.photos || []).filter((p) => p.kind === 'customer' || p.kind === 'video').length;
    const body = [`${bizOf(l) === 'cps' ? 'CPS' : 'GTJ'}: ${aiDown ? 'AI IS DOWN, reply yourself' : 'READY TO REVIEW AND PRICE'}`,
      [named ? l.name : '', l.phone].filter(Boolean).join(', '), l.job && `Job: ${l.job}`, l.town && `Town: ${l.town}`, l.photoQuote && l.photoQuote.sentAt && `Price given: $${l.photoQuote.sentPrice} + HST`, l.timing && `When: ${l.timing}`,
      `Photos: ${photos || 'none yet'}`, `Open: ${CRM}${l.id}`].filter(Boolean).join('\n').slice(0, 700);
    return await sendSms(settings.ownerMobile, body, settings.smsFrom);
  } catch (e) { console.error('notifyReady', e && e.message); return { ok: false }; }
}

module.exports = { notifyViewed, notifyOwner, notifyMessage, notifyReady };
