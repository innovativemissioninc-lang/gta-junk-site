/**
 * CPS AI intake: the first text to a new CPS form lead, and the follow-up nudges.
 *
 * Flow (Nova's spec, Dec 20, 2026): a customer leaves name + mobile on a short
 * Facebook lead form -> the CRM makes a CPS lead -> within a minute the CPS
 * number (365) 517-6300 texts them (AI disclosed, one question) -> their
 * replies are answered by the CPS text assistant (crm-sms-ai, via cps-forward)
 * -> Fabian gets one summary and sends the flat price.
 * No reply: one nudge the same day (3 h later, daytime only), one the next day, then stop.
 *
 * CRM Settings -> "CPS AI texting": Off | Test (only Fabian's own phone) | On.
 * Wording approved by Fabian Dec 20, 2026.
 */
const { prettyPhone, digits, listRecords } = require('./crm-lib');
const { getSettings, sendSms } = require('./crm-docs');

const CPS_FROM = process.env.CPS_SMS_FROM || '+13655176300';
const first = (n) => String(n || '').trim().split(/\s+/)[0] || '';

const OPENER = (name) => `Hi${first(name) ? ' ' + first(name) : ''}, this is the AI assistant for CPS Hot Tub Movers. Thanks for reaching out! What are you looking to move, and from which city to which city? Reply STOP to opt out.`;
const NUDGE_1 = (name) => `Hi${first(name) ? ' ' + first(name) : ''}, just checking in from CPS Hot Tub Movers. If you still need something moved, tell us what it is and where it's going, and Fabian will text you one flat price.`;
const NUDGE_2 = () => `Last note from CPS Hot Tub Movers: whenever you're ready, text us here or call 647-204-0632. Have a great day!`;

// Toronto hour, so nudges never go out at night.
const torontoHour = (d = new Date()) => Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', hour: 'numeric', hourCycle: 'h23' }).format(d));
const daytime = (d) => { const h = torontoHour(d); return h >= 9 && h < 20; };

async function text(store, lead, body, kind) {
  const r = await sendSms(prettyPhone(lead.phone).replace(/\D/g, '').replace(/^1?(\d{10})$/, '+1$1'), body, CPS_FROM);
  const now = new Date().toISOString();
  lead.notes = [{ at: now, by: 'AI (text)', text: r.ok ? body : `${kind} not sent: ${r.error}`, auto: !r.ok }, ...(lead.notes || [])];
  lead.intake = { ...(lead.intake || {}), [kind]: now };
  lead.updated = now;
  await store.setJSON(`lead/${lead.id}`, lead);
  return r;
}

/** First text to a new CPS form lead. Returns { sent, reason }. */
async function start(store, leadId) {
  const settings = await getSettings(store);
  const mode = settings.cpsAiText || 'test';
  if (mode === 'off') return { sent: false, reason: 'CPS AI texting is off' };
  const lead = await store.get(`lead/${leadId}`, { type: 'json' });
  if (!lead || lead.biz !== 'cps') return { sent: false, reason: 'not a CPS lead' };
  if (mode === 'test' && digits(lead.phone).slice(-10) !== digits(settings.ownerMobile || '+16472040632').slice(-10)) return { sent: false, reason: 'test mode: only texts your own phone' };
  if (digits(lead.phone).length < 10) return { sent: false, reason: 'no mobile number' };
  if (lead.checks && lead.checks.optOut) return { sent: false, reason: 'opted out' };
  if (lead.intake && lead.intake.opener) return { sent: false, reason: 'already texted' };
  // They already texted us themselves: the assistant is talking to them already.
  if ((lead.notes || []).some((n) => n.in)) return { sent: false, reason: 'customer already in conversation' };
  const r = await text(store, lead, OPENER(lead.name), 'opener');
  return { sent: r.ok, reason: r.ok ? '' : r.error };
}

/** Hourly: nudge CPS form leads who never replied. Returns counts. */
async function nudge(store, now = new Date()) {
  const settings = await getSettings(store);
  const mode = settings.cpsAiText || 'test';
  if (mode === 'off' || !daytime(now)) return { off: true };
  const own = digits(settings.ownerMobile || '+16472040632').slice(-10);
  const leads = (await listRecords(store, 'lead/')).filter((l) => l.biz === 'cps' && l.intake && l.intake.opener);
  let sent = 0;
  for (const l of leads) {
    const replied = (l.notes || []).some((n) => n.in && n.at > l.intake.opener);
    if (mode === 'test' && digits(l.phone).slice(-10) !== own) continue;
    if (replied || (l.checks && l.checks.optOut) || (l.status || 'New') !== 'New') continue; // Fabian has moved it on: he has it
    const age = now - Date.parse(l.intake.opener);
    if (!l.intake.nudge1 && age >= 3 * 3600e3) { await text(store, l, NUDGE_1(l.name), 'nudge1'); sent++; }
    else if (l.intake.nudge1 && !l.intake.nudge2 && age >= 22 * 3600e3) { await text(store, l, NUDGE_2(l.name), 'nudge2'); sent++; }
  }
  return { sent };
}

module.exports = { start, nudge, OPENER, NUDGE_1, NUDGE_2, daytime };
