// Every evening (8:40 PM Toronto in winter): the AI reads the day's customer chats and suggests what to do better.
// The reading runs in the background function, because it can take longer than a scheduled one may.
import batch from '../lib/crm-wa-batch.js';

export default async () => new Response((await batch.handOn({ learn: true })) ? 'started' : 'not started');

export const config = { schedule: '40 1 * * *' };
