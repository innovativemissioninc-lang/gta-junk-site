/**
 * Google Calendar sync for booked jobs (both businesses).
 *
 * When a lead is Booked with a job date, the CRM creates (or updates) one event
 * on Fabian's Google Calendar and keeps its id on the lead (gcalEventId), so a
 * reschedule moves the same event instead of making a second one. A booking
 * that is moved off Booked (Lost, back to Quoted) is renamed "CANCELLED", never
 * deleted. Events go on Fabian's calendar only: no guests, no invitations, so
 * Google never emails the customer.
 *
 * Setup (Fabian, once; keys never go in code or chat):
 *  1. Netlify -> Site configuration -> Environment variables, scope Functions:
 *       GCAL_SERVICE_ACCOUNT  = the whole service-account JSON key file
 *       GCAL_CALENDAR_ID      = the calendar to write to (e.g. his Gmail address)
 *  2. Google Calendar -> Settings -> that calendar -> Share with specific people
 *     -> add the service account's client_email -> "Make changes to events".
 * Not set up? Booking still works; the app keeps its one-tap
 * "Add to Google Calendar" button.
 */
const crypto = require('crypto');

const TZ = 'America/Toronto';
const SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const DEFAULT_HOURS = 2;
const cache = {}; // one token per permission

function account() {
  try {
    const sa = JSON.parse(process.env.GCAL_SERVICE_ACCOUNT || '');
    if (sa.client_email && sa.private_key && process.env.GCAL_CALENDAR_ID) return sa;
  } catch (e) { /* not set up */ }
  return null;
}
const configured = () => !!account();

async function accessToken(sa, scope = SCOPE) {
  const cached = cache[scope] || {};
  if (cached.token && cached.exp > Date.now() + 60e3) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }).toString()
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error('Google sign-in failed: ' + (j.error_description || j.error || res.status));
  cache[scope] = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return j.access_token;
}

function addHour(date, time, hours) {
  const [h, m] = time.split(':').map(Number);
  const total = h * 60 + m + hours * 60;
  const dayShift = Math.floor(total / 1440);
  const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + dayShift);
  const mm = total % 1440;
  return { date: d.toISOString().slice(0, 10), time: `${String(Math.floor(mm / 60)).padStart(2, '0')}:${String(mm % 60).padStart(2, '0')}` };
}

/** The event for a booked lead. Exported for tests. */
function eventFor(l, cancelled) {
  const tag = l.biz === 'cps' ? 'CPS' : 'GTJ';
  const money = (v) => (v ? '$' + String(v).replace(/^\$/, '') : '');
  const summary = `${cancelled ? 'CANCELLED - ' : ''}${tag}: ${l.name || 'Customer'}${l.job ? ' - ' + l.job : ''}`.slice(0, 200);
  const description = [
    l.phone && `Phone: ${l.phone}`,
    l.job && `Job: ${l.job}`,
    l.quote && `Price: ${money(l.quote)}`,
    l.crew && `Crew: ${l.crew}`,
    l.details && `\n${String(l.details).slice(0, 1500)}`,
    `\nCRM: https://gtajunkandpropertycleanout.ca/crm/#/lead/${l.id}`
  ].filter(Boolean).join('\n');
  const ev = { summary, description, location: [l.address, l.town].filter(Boolean).join(', '), reminders: { useDefault: true }, status: 'confirmed' };
  const time = /^\d{2}:\d{2}$/.test(l.jobTime || '') ? l.jobTime : '';
  if (time) {
    const end = addHour(l.jobDate, time, DEFAULT_HOURS);
    ev.start = { dateTime: `${l.jobDate}T${time}:00`, timeZone: TZ };
    ev.end = { dateTime: `${end.date}T${end.time}:00`, timeZone: TZ };
  } else {
    const next = new Date(l.jobDate + 'T12:00:00Z'); next.setUTCDate(next.getUTCDate() + 1);
    ev.start = { date: l.jobDate }; ev.end = { date: next.toISOString().slice(0, 10) };
  }
  return ev;
}

/**
 * Bring the calendar in line with the lead. Mutates lead.gcalEventId / gcalSynced.
 * Returns { action, error? }. Never throws: a calendar problem must not stop a save.
 */
async function syncLead(l) {
  const sa = account();
  if (!sa) return { action: 'off' };
  const booked = l.status === 'Booked' && /^\d{4}-\d{2}-\d{2}$/.test(l.jobDate || '');
  if (!booked && !l.gcalEventId) return { action: 'none' };
  try {
    const token = await accessToken(sa);
    const base = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(process.env.GCAL_CALENDAR_ID)}/events`;
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    if (!booked) {
      // Never delete: mark the existing event cancelled so Fabian sees it changed.
      if (!l.jobDate) return { action: 'none' };
      const res = await fetch(`${base}/${encodeURIComponent(l.gcalEventId)}?sendUpdates=none`, { method: 'PATCH', headers, body: JSON.stringify({ summary: eventFor(l, true).summary }) });
      return res.ok ? { action: 'cancelled' } : { action: 'error', error: `Calendar ${res.status}` };
    }
    const ev = eventFor(l, false);
    if (l.gcalEventId) {
      const res = await fetch(`${base}/${encodeURIComponent(l.gcalEventId)}?sendUpdates=none`, { method: 'PUT', headers, body: JSON.stringify(ev) });
      const put = res.ok ? await res.json().catch(() => ({})) : {};
      if (res.ok && put.status !== 'cancelled') { l.gcalSynced = new Date().toISOString(); return { action: 'updated' }; }
      if (!res.ok && res.status !== 404 && res.status !== 410) return { action: 'error', error: `Calendar ${res.status}` };
      // Event was deleted in Google Calendar: make a new one.
    }
    const res = await fetch(`${base}?sendUpdates=none`, { method: 'POST', headers, body: JSON.stringify(ev) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.id) return { action: 'error', error: `Calendar ${res.status}: ${(j.error && j.error.message) || ''}`.trim() };
    l.gcalEventId = j.id; l.gcalLink = j.htmlLink || ''; l.gcalSynced = new Date().toISOString();
    return { action: 'created' };
  } catch (e) {
    console.error('gcal', e && e.message);
    return { action: 'error', error: e && e.message };
  }
}

// A sign-in token for another Google service, or '' when the service account is not set up.
const tokenFor = async (scope) => { const sa = account(); return sa ? accessToken(sa, scope) : ''; };

/**
 * Times already taken on Fabian's calendar that day, as [{ start, end }] in minutes after midnight.
 * Includes jobs he typed in himself. Leaves out all-day items, repeating reminders (bills), cancelled jobs,
 * anything marked Free, and skipId (the job being moved). null = the calendar could not be read.
 */
async function busyOn(date, skipId) {
  const sa = account();
  if (!sa) return [];
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 6000);
  try {
    const token = await accessToken(sa);
    const next = new Date(date + 'T12:00:00Z'); next.setUTCDate(next.getUTCDate() + 1);
    const q = new URLSearchParams({ singleEvents: 'true', timeZone: TZ, maxResults: '100', timeMin: `${date}T00:00:00Z`, timeMax: `${next.toISOString().slice(0, 10)}T06:00:00Z` });
    const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(process.env.GCAL_CALENDAR_ID)}/events?${q}`, { headers: { Authorization: `Bearer ${token}` }, signal: ctl.signal });
    if (!res.ok) throw new Error('Calendar ' + res.status);
    const j = await res.json();
    if (!Array.isArray(j.items)) throw new Error('Calendar: no list');
    const min = (s) => Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16));
    return j.items.filter((e) => e.id !== skipId && e.status !== 'cancelled' && e.transparency !== 'transparent' && !e.recurringEventId && !/^CANCELLED/i.test(e.summary || '')
      && e.start && e.start.dateTime && e.end && e.end.dateTime && e.start.dateTime.slice(0, 10) <= date && e.end.dateTime.slice(0, 16) > `${date}T00:00`)
      .map((e) => ({ start: e.start.dateTime.slice(0, 10) < date ? 0 : min(e.start.dateTime), end: e.end.dateTime.slice(0, 10) > date ? 1440 : min(e.end.dateTime) }));
  } catch (e) { console.error('gcal busy', e && e.message); return null; } finally { clearTimeout(timer); }
}

module.exports = { tokenFor, syncLead, eventFor, configured, busyOn };
