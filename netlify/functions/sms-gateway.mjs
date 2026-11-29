// Texts to (416) 659-5401 (Bell eSIM in the owner's Samsung) reach the CRM
// through the "SMS Gateway for Android" app (sms-gate.app, cloud mode):
//   phone receives a text -> app posts a signed "sms:received" webhook here
//   -> AI reply is sent back through the app, FROM the 416 SIM
//   -> one summary to the owner when the AI has the details.
//
// Netlify environment variables (set by the owner in the Netlify dashboard):
//   SMSGATE_USER, SMSGATE_PASS  - from the app's Home tab (Cloud server)
//   SMSGATE_SIGNING_KEY         - app Settings -> Webhooks -> Signing Key
//   SMSGATE_SIM                 - SIM slot of the 416 line (1 or 2)
// One-time setup: open https://gtajunkandpropertycleanout.ca/api/sms-gateway?setup=1
// (registers the webhook with the app's cloud using the variables above).
import crypto from 'node:crypto';
import { getStore } from '@netlify/blobs';
import smsIn from '../lib/crm-sms-in.js';
import lib from '../lib/crm-lib.js';
import docs from '../lib/crm-docs.js';

const API = 'https://api.sms-gate.app/3rdparty/v1';
const HOOK_URL = 'https://gtajunkandpropertycleanout.ca/api/sms-gateway';
const LINE = '(416)';

const auth = () => 'Basic ' + Buffer.from(`${process.env.SMSGATE_USER}:${process.env.SMSGATE_PASS}`).toString('base64');
const configured = () => process.env.SMSGATE_USER && process.env.SMSGATE_PASS && process.env.SMSGATE_SIGNING_KEY && process.env.SMSGATE_SIM;

function validSignature(raw, ts, sig) {
  const key = process.env.SMSGATE_SIGNING_KEY;
  if (!key || !ts || !sig) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const expected = crypto.createHmac('sha256', key).update(raw + ts).digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(String(sig).toLowerCase());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function sendFrom416(to, text) {
  const res = await fetch(`${API}/messages`, {
    method: 'POST',
    headers: { Authorization: auth(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ textMessage: { text }, phoneNumbers: [to], simNumber: Number(process.env.SMSGATE_SIM), ttl: 3600 })
  });
  if (!res.ok) console.error('sms-gateway send', res.status, (await res.text()).slice(0, 200));
  return res.ok;
}

async function setup() {
  if (!configured()) return Response.json({ ok: false, error: 'Add SMSGATE_USER, SMSGATE_PASS, SMSGATE_SIGNING_KEY and SMSGATE_SIM in Netlify first, then redeploy.' }, { status: 400 });
  const list = await fetch(`${API}/webhooks`, { headers: { Authorization: auth() } });
  if (!list.ok) return Response.json({ ok: false, error: 'The app rejected the login (check SMSGATE_USER / SMSGATE_PASS).', status: list.status }, { status: 400 });
  const hooks = await list.json();
  if ((hooks || []).some((h) => h.url === HOOK_URL && h.event === 'sms:received')) return Response.json({ ok: true, note: 'Already connected.' });
  const res = await fetch(`${API}/webhooks`, {
    method: 'POST', headers: { Authorization: auth(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: HOOK_URL, event: 'sms:received' })
  });
  return Response.json({ ok: res.ok, note: res.ok ? 'Connected. Texts to 416 now reach the CRM.' : 'Could not register: ' + (await res.text()).slice(0, 200) });
}

export default async (req) => {
  if (req.method === 'GET') return new URL(req.url).searchParams.get('setup') ? setup() : Response.json({ ok: true, configured: !!configured() });

  const raw = await req.text();
  if (!validSignature(raw, req.headers.get('x-timestamp'), req.headers.get('x-signature'))) return new Response('Forbidden', { status: 403 });
  let ev; try { ev = JSON.parse(raw); } catch { return new Response('bad json', { status: 400 }); }
  if (ev.event !== 'sms:received' || !ev.payload) return Response.json({ skipped: 'event' });
  const p = ev.payload;

  // Only the 416 business SIM; the personal line is never touched.
  if (p.simNumber != null && Number(p.simNumber) !== Number(process.env.SMSGATE_SIM)) return Response.json({ skipped: 'other sim' });
  const from = lib.clean(p.sender || p.phoneNumber || '', 60);
  const text = lib.clean(p.message || p.text || '', 1500);
  const d = lib.digits(from).slice(-10);
  if (d.length < 10 || !text) return Response.json({ skipped: 'not a customer text' });

  const store = getStore({ name: 'crm', consistency: 'strong' });
  const settings = await docs.getSettings(store);
  // Never treat our own lines (365 alerts, the owner's numbers) as customers.
  const own = [settings.smsFrom, settings.ownerMobile, settings.alertMobile, '4166595401'].map((n) => lib.digits(n || '').slice(-10));
  if (own.includes(d)) return Response.json({ skipped: 'own number' });

  const { reply, summary, alertTo } = await smsIn.converse(store, settings, { from, text, line: LINE });
  if (reply) await sendFrom416(from.startsWith('+') ? from : '+1' + d, reply);
  if (summary) await docs.sendSms(alertTo, summary, settings.smsFrom);
  return Response.json({ ok: true });
};

export const config = { path: '/api/sms-gateway', method: ['GET', 'POST'] };
