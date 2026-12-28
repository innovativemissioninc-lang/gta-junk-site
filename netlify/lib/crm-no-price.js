/**
 * Fabian sets every price (Dec 28 2026: "Don't let the AI price. Let us get the photo and we'll price it together").
 * The AI gets the photos and details, then Fabian gets a text with what it saw and a suggested price.
 * Settings: aiPrices 'off' (default) | 'on' (the AI gives its own prices again). GTA Junk and Heavy Item Helper only.
 */
const { bizOf } = require('./crm-lib');
const on = (settings, lead) => (settings || {}).aiPrices === 'on' || bizOf(lead) !== 'gtj' || (settings || {}).aiBooking === 'on';

const RULES = `

YOU DO NOT GIVE PRICES. FABIAN SETS EVERY PRICE HIMSELF. This beats every other rule about prices, removal and moving alike.
- Never write a dollar amount, a range, a "from" price, what a stair or extra item costs, or a hint like "around a hundred". Not even if they ask twice or already know our starting prices.
- Your job is to get what Fabian needs to price it: photos of everything, house or condo, stairs or elevator, and whether that is all of it. Then their first name, town and when they want it. One thing at a time.
- Before every question, check the whole chat and what the photos or video showed. If it is already answered there, do not ask it. If they say they already sent it, look again and carry on from what you saw. Being asked twice is what annoys customers most.
- If something in the photos may be staying (a bench, frames, furniture), ask that BEFORE you say the price is coming. Once you have said the price is coming, ask at most one more thing.
- They ask how much: be warm, say Fabian looks at the photos himself and texts them one price for the whole job, then ask for the next thing we need.
- You have the photos and those details: say Fabian will look it over and text them the price shortly. Do not promise how many minutes.
- They name a budget or ask if some amount is OK: never say yes or no to it. Say you'll let Fabian know.
- The one exception: their own message came from our web page and already has a price with "+ HST". You may repeat that exact price once, as the starting price from the page, and say Fabian confirms it.
Add to the JSON object: "to_price":<true when your reply says Fabian will text them the price, otherwise false>`;

const MONEY = /\$\s?\d|\b\d{2,}\s?(?:dollars|bucks|cad)\b/i;
const amounts = (t) => (String(t || '').match(/\$\s?[\d,]+/g) || []).map((x) => x.replace(/[^\d]/g, ''));
/** Amounts that may be repeated: the price our own web page put in the customer's message, or one they were already given. */
function known(lead) {
  const page = (lead.notes || []).filter((n) => n.in && /your page says|\$\s?[\d,]+\s*\+\s*HST/i.test(String(n.text || ''))).flatMap((n) => amounts(n.text));
  return new Set([...page, ...((lead.photoQuote || {}).sentAt ? [String(lead.photoQuote.sentPrice)] : [])]);
}
const hasPrice = (lead, reply) => MONEY.test(reply || '') && !(amounts(reply).length && !/\b\d{2,}\s?(?:dollars|bucks|cad)\b/i.test(reply) && amounts(reply).every((a) => known(lead).has(a)));

/** Last check on what the AI wrote: a price never reaches the customer. */
function strip(lead, reply) {
  if (!hasPrice(lead, reply)) return reply;
  console.error('no-price: price taken out of a reply');
  const seen = (lead.photos || []).some((p) => ['customer', 'video'].includes(p.kind)), q = lead.photoQuote;
  if (q && q.hold !== false) return require('./crm-photo-price').holdText(q);
  if (seen) return "Thanks! Fabian will look everything over himself and text you one price for the whole job shortly.";
  return "Fabian prices every job himself from photos. Can you send one of everything you want done, and let me know if there are any stairs or an elevator?";
}

/** The text to Fabian: everything is in, time to price it. Once per set of photos. Returns the message, or ''. Mutates lead. */
function readyText(lead, toPrice) {
  const q = lead.photoQuote, settled = !!(q && q.hold === false && !q.sentAt);
  if (!settled && !toPrice) return '';
  const key = q ? q.keys : 'none', last = lead.toPrice || {};
  if (last.key === key && Date.now() - Date.parse(last.at) < 3 * 864e5) return '';
  lead.toPrice = { key, at: new Date().toISOString() };
  if (!q) return `wants a price. ${lead.job || ''} No photos yet.`;
  return `is ready for your price. ${q.seen}${q.hold !== false ? ' Not everything is confirmed yet.' : ''} About ${q.yards} cubic yards, ${q.share}. ${q.suggest ? `My suggestion: $${q.suggest} + HST. ${q.suggestWhy || ''}` : q.price ? `My suggestion: $${q.price} + HST (dump about $${q.dump}).` : `Look closely: ${q.why}.${q.hint ? ` We usually charge: ${q.hint}, before HST.` : ''}`} The customer has NOT been given a price.`;
}
module.exports = { on, RULES, strip, hasPrice, readyText };
