// Every 3 minutes: WhatsApp chats Fabian has not answered within 15 minutes get a reply from the AI.
import { getStore } from '@netlify/blobs';
import stepIn from '../lib/crm-step-in.js';
import docs from '../lib/crm-docs.js';
import batch from '../lib/crm-wa-batch.js';

export default async () => {
  const store = getStore({ name: 'crm', consistency: 'strong' });
  const left = await batch.sweep(store, Date.now(), batch.handOn); // messages whose first try failed
  if (left.length) { console.log('wa-queue', left.join(', ')); return new Response(left.join(', ')); }
  const out = await stepIn.run(store, await docs.getSettings(store));
  if (out.length) console.log('wa-step-in', out.join(', '));
  return new Response(out.join(', ') || 'none');
};

export const config = { schedule: '*/3 * * * *' };
