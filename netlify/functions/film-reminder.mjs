// Every 15 minutes: text Fabian "before you touch anything, film it" when a booked job starts.
// Turn off in CRM Settings -> "Film first text".
import { getStore } from '@netlify/blobs';
import film from '../lib/crm-film.js';

export default async () => {
  const r = await film.run(getStore({ name: 'crm', consistency: 'strong' }));
  if (r.errors) console.error('film reminder', r.errors.join('; '));
  return new Response(JSON.stringify(r));
};

export const config = { schedule: '*/15 * * * *' };
