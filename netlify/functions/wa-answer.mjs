// Writes the WhatsApp answer in the background (up to 15 minutes): waits for the customer to finish
// sending, looks at the photos and videos, prices the job and replies once. Started by whatsapp.mjs only.
import { getStore } from '@netlify/blobs';
import learn from '../lib/crm-learn.js';
import batch from '../lib/crm-wa-batch.js';

export default async (req) => {
  const raw = await req.text();
  if (!batch.signed(raw, req.headers.get('x-wa-sign'))) { console.error('wa-answer: not signed'); return; }
  const q = JSON.parse(raw);
  if (Math.abs(Date.now() - q.at) > 3 * 60e3) return;
  const store = getStore({ name: 'crm', consistency: 'strong' });
  if (q.learn) { try { console.log('learn', JSON.stringify(await learn.review(store, Date.now(), q.hours || 24))); } catch (e) { console.error('learn', e && e.message); } return; }
  try { const r = q.now ? await batch.take(store, q.chat) : await batch.settle(store, q); if (r) console.log('wa-answer', r); } catch (e) { console.error('wa-answer', e && e.message); }
};

export const config = { path: '/api/wa-answer', method: 'POST', background: true };
