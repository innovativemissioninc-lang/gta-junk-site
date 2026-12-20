// Hourly: one same-day and one next-day nudge to CPS form leads who never
// replied, daytime only (9 AM-8 PM Toronto), then stop. Does nothing while
// CRM Settings -> "CPS AI texting" is Off.
import { getStore } from '@netlify/blobs';
import intake from '../lib/crm-cps-intake.js';

export default async () => {
  const r = await intake.nudge(getStore({ name: 'crm', consistency: 'strong' }));
  return new Response(JSON.stringify(r));
};

export const config = { schedule: '7 * * * *' };
