/**
 * Filming reminder: when a booked job starts, text the owner "before you touch anything, film it".
 * Jobs with no start time get one text at 8:00 AM. Each job is texted once; a new time texts again.
 */
const { getSettings, sendSms } = require('./crm-docs');
const { listRecords, clean } = require('./crm-lib');
const TZ = 'America/Toronto';
const LATE = 30; // minutes after the start that it is still worth sending

function torontoNow(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, mins: Number(p.hour) * 60 + Number(p.minute) };
}
const minsOf = (t) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(t || '') ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : null);
const title = (l) => clean([l.name && !/^\(no name\)$/i.test(l.name) ? l.name : '', l.job, l.town].filter(Boolean).join(', '), 90) || 'Booked job';

/** Jobs whose reminder is due now. */
function due(leads, now) {
  const jobs = leads.filter((l) => l.status === 'Booked' && l.jobDate === now.day);
  const inWindow = (start) => now.mins >= start && now.mins < start + LATE;
  return {
    timed: jobs.filter((l) => minsOf(l.jobTime) !== null && inWindow(minsOf(l.jobTime))),
    untimed: inWindow(8 * 60) ? jobs.filter((l) => minsOf(l.jobTime) === null) : []
  };
}

async function run(store, date = new Date(), send = sendSms) {
  const now = torontoNow(date);
  if (now.mins < 5 * 60) return { sent: 0, why: 'night' };
  const settings = await getSettings(store);
  if (settings.filmReminder === 'off' || !settings.ownerMobile) return { sent: 0, why: 'off' };
  const d = due(await listRecords(store, 'lead/'), now);
  const key = (l) => `film/${now.day}/${l.id}-${(l.jobTime || 'day').replace(':', '')}`;
  const fresh = async (list) => { const out = []; for (const l of list) if (!(await store.get(key(l)))) out.push(l); return out; };
  const texts = [];
  for (const l of await fresh(d.timed)) texts.push({ jobs: [l], body: `FILM FIRST. Before you touch anything, film it. Ten seconds of the mess, then the trailer, then the clean space.\nJob: ${title(l)}` });
  const un = await fresh(d.untimed);
  if (un.length) texts.push({ jobs: un, body: `FILM FIRST today. Before you touch anything, film it.\n${un.length === 1 ? 'This job has' : 'These jobs have'} no start time in the CRM:\n${un.slice(0, 6).map((l) => '- ' + title(l)).join('\n')}\nAdd a time and you get this text when the job starts.` });
  let sent = 0; const errors = [];
  for (const t of texts) {
    // Mark first, so an overlapping run can't text twice; unmark if the text fails.
    for (const l of t.jobs) await store.set(key(l), '1');
    const r = await send(settings.ownerMobile, t.body, settings.smsFrom).catch((e) => ({ ok: false, error: e.message }));
    if (r.ok) sent++; else { errors.push(r.error); for (const l of t.jobs) await store.delete(key(l)).catch(() => {}); }
  }
  return { sent, ...(errors.length ? { errors } : {}) };
}
module.exports = { run, due, torontoNow };
