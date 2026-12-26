/**
 * AI booking for GTA Junk texts and WhatsApp (Settings: aiBooking = 'on').
 * The AI collects details, gives a rough published price and asks for a day and time.
 * This file, not the AI, decides whether a price may be sent and whether a job gets booked.
 */
const { listRecords, clean, prettyPhone, digits } = require('./crm-lib');
const gcal = require('./crm-gcal');
const { sendSms } = require('./crm-docs');

const TZ = 'America/Toronto';
const OPEN = 8 * 60, CLOSE = 18 * 60, GAP = 120; // start times 8:00 to 18:00, jobs at least 2 hours apart
const HANDOFF = 'Thanks, I have your details. Fabian will text you back shortly with the price and timing.';

const torontoNow = (d = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' }).format(d); // "2026-12-24 14:05"
const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const sayWhen = (date, time) => new Date(`${date}T${time}:00Z`).toLocaleString('en-CA', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });

function promptFor(now = new Date()) {
  const [date, time] = torontoNow(now).split(' ');
  const weekday = now.toLocaleDateString('en-CA', { timeZone: TZ, weekday: 'long' });
  return `

BOOKING MODE. These rules replace any rule above that conflicts with them.
Right now in Toronto it is ${weekday} ${date}, ${time}.
1. Collect the details first, as above. Also get the job address before booking.
2. Then give a ROUGH price, even if they didn't ask, for ONE item or job type on the published list. Copy the range exactly as listed, like $150-$250, or say "from $495". Say it is a rough price before HST and Fabian confirms the final price. Never work out, add up, discount or change a price. The one exception is moving a heavy item: there, add it up exactly as the MOVING section says and write "from $" and the total.
3. If there are several different items to take away, a move of 4 or more items, the job isn't on the list, the price is unclear, or they want to negotiate: give no price. Say Fabian will text them the price, and set "handoff" true.
4. If they are happy with the rough price, ask what day and time suits them. Jobs start between 8 AM and 6 PM.
5. Set "price_agreed" true only if the customer clearly said yes to the rough price. Set "time_agreed" true only if the customer clearly chose one specific day and one specific start time. "Maybe", "morning" or "sometime next week" is not enough: ask.
6. Never say the job is booked or confirmed. The system checks the calendar and sends the confirmation.
7. If they want to cancel, move a job or talk to a person, say Fabian will text them, and set "handoff" true.
"done" is true only when "handoff" is true.
Add these fields to the JSON object:
"address":"<job address or empty>","rough_price":"<the range or from-price you gave, or empty>","price_agreed":<true or false>,"book_date":"<YYYY-MM-DD or empty>","book_time":"<24-hour HH:MM or empty>","time_agreed":<true or false>,"handoff":<true or false>`;
}

// Every price the AI writes must be one of the published ones, unchanged.
const PRICE = /\$\s?[\d,]+(?:\.\d+)?(?:\s*(?:-|–|—|to)\s*\$?\s?[\d,]+(?:\.\d+)?)?/g;
const norm = (p) => p.replace(/[\s,]/g, '').replace(/–|—|to/g, '-').replace(/-\$?/, '-$');
const pricesIn = (text) => (String(text || '').match(PRICE) || []).map((p) => norm(p.replace(/[,.\s]+$/, '')));
function pricesOk(text, published) {
  const list = new Set(pricesIn(published));
  // Heavy item moves: $99 at home (+$40 an item) or $199 to another address (+$50), up to 3 items, stairs +$40, $65 or $90, longer drive +$50.
  if (/GTA Heavy Item Helper/.test(published)) for (const [first, extra] of [[99, 40], [199, 50]]) for (let i = 0; i < 3; i++) for (const stairs of [0, 40, 65, 90]) { list.add('$' + (first + i * extra + stairs)); if (first === 199) list.add('$' + (first + i * extra + stairs + 50)); }
  const s = String(text || '');
  // "Each extra item is $40", "$50 for every additional item", "a longer drive adds $50": published add-ons, not totals.
  const t = !/GTA Heavy Item Helper/.test(published) ? s : s
    .replace(/((?:extra|additional) item[^.$\n]{0,25})\$(?:40|50)\b(?!\s*-|[.,]\d)/gi, '$1').replace(/\$(?:40|50)\b(?=(?: more| extra)? (?:for |per )?(?:each |every |any )?(?:extra|additional) item)/gi, '')
    .replace(/(longer drive[^.$\n]{0,30})\$50\b(?!\s*-|[.,]\d)/gi, '$1');
  return pricesIn(t).every((p) => list.has(p) && (p.includes('-') || new RegExp(`(from|start\\w*( at)?)\\s+${p.replace('$', '\\$\\s?').replace(/(\d)(?=(\d{3})+$)/g, '$1,?')}\\b`, 'i').test(t)));
}

// '' when the slot can be booked, otherwise why not.
async function slotProblem(store, lead, date, time, now = new Date()) {
  const d = new Date(`${date}T12:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(d) || d.toISOString().slice(0, 10) !== date || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return 'unclear';
  if (`${date} ${time}` <= torontoNow(now) || d - now > 180 * 864e5) return 'date';
  if (mins(time) < OPEN || mins(time) > CLOSE) return 'hours';
  const all = (await listRecords(store, 'lead/')).filter((l) => l.id !== lead.id);
  const same = all.filter((l) => l.status === 'Booked' && l.jobDate === date);
  // Site visits take Fabian's time too.
  if (all.some((l) => !['Lost', 'Done', 'Completed'].includes(l.status) && l.visitDate === date && /^\d{2}:\d{2}$/.test(l.visitTime || '') && Math.abs(mins(l.visitTime) - mins(time)) < GAP)) return 'clash';
  if (same.some((l) => /^\d{2}:\d{2}$/.test(l.jobTime || '') && Math.abs(mins(l.jobTime) - mins(time)) < GAP)) return 'clash';
  // His Google Calendar: jobs he typed in himself. Each counts as at least 2 hours.
  const busy = await gcal.busyOn(date, lead.gcalEventId);
  if (busy && busy.some((b) => mins(time) < Math.max(b.end, b.start + GAP) && b.start < mins(time) + GAP)) return 'clash';
  if (same.some((l) => !/^\d{2}:\d{2}$/.test(l.jobTime || ''))) return 'untimed';
  return busy ? '' : 'calendar';
}

const ASK = {
  unclear: 'What day and start time work best for you? We start jobs between 8 AM and 6 PM.',
  date: "That time won't work on our end. What other day and time suits you?",
  hours: 'We start jobs between 8 AM and 6 PM. What time in that window works for you?',
  clash: "We already have a job around that time. Is there another time or day that works?"
};

/** Check the AI's answer and book when everything is agreed. Mutates lead. Returns { reply, booked, handoff }. */
async function step(store, settings, lead, ai, published) {
  const handoff = { reply: HANDOFF, handoff: true };
  const offered = lead.aiPrice; // a price given in an EARLIER message, so the customer has seen it
  if (!pricesOk(ai.reply, published)) return handoff;
  if (ai.address && !lead.address) lead.address = clean(ai.address, 300);
  if (ai.handoff === true) return { reply: ai.reply, handoff: true };
  const inReply = pricesIn(ai.reply);
  if (inReply.length === 1) lead.aiPrice = inReply[0].includes('-') ? inReply[0] : `from ${inReply[0]}`;

  if (offered && ai.price_agreed === true && ai.time_agreed === true) {
    const date = clean(ai.book_date, 10), time = clean(ai.book_time, 5);
    const problem = await slotProblem(store, lead, date, time);
    if (problem === 'untimed' || problem === 'calendar') return handoff;
    if (problem) return { reply: ASK[problem] };
    const now = new Date().toISOString();
    Object.assign(lead, { status: 'Booked', jobDate: date, jobTime: time, aiBooked: now, aiPrice: offered });
    lead.details = [lead.details, `Rough price given by text: ${offered} + HST. Final price to be confirmed.`].filter(Boolean).join('\n');
    const cal = await gcal.syncLead(lead);
    const onCal = ['created', 'updated'].includes(cal.action);
    lead.notes = [{ at: now, by: 'AI booking', text: `Booked for ${sayWhen(date, time)}. Rough price ${offered} + HST. ${onCal ? 'Added to Google Calendar.' : 'NOT on Google Calendar yet: use the Add to Google Calendar button.'}`, auto: true }, ...(lead.notes || [])];
    return { booked: true, onCal, reply: `You're booked for ${sayWhen(date, time)}. The rough price is ${offered} plus HST, and Fabian confirms the final price. If anything changes, just message us here.` };
  }
  // The AI must never tell a customer they are booked when they are not.
  if (/\b(you're|you are|it's|that's|is|are)\s+(now\s+|all\s+)*(booked|confirmed|locked in)\b|\ball set for\b/i.test(ai.reply)) return handoff;
  return { reply: ai.reply };
}

async function tellFabian(settings, lead, onCal) {
  if (!settings.ownerMobile || !settings.smsFrom) return;
  const body = [`GTJ BOOKED: ${lead.name || prettyPhone(digits(lead.phone))}`, sayWhen(lead.jobDate, lead.jobTime), lead.job, [lead.address, lead.town].filter(Boolean).join(', '),
    `Rough price ${lead.aiPrice} + HST`, onCal ? 'On your Google Calendar.' : 'NOT on your calendar. Open it and tap Add to Google Calendar.', `https://gtajunkandpropertycleanout.ca/crm/#/lead/${lead.id}`].filter(Boolean).join('\n').slice(0, 700);
  try { await sendSms(settings.ownerMobile, body, settings.smsFrom); } catch (e) { console.error('booking text', e && e.message); }
}

module.exports = { promptFor, step, tellFabian, slotProblem, sayWhen, pricesOk, torontoNow };
