/**
 * Heavy item moves (Fabian, Dec 26 2026): when the customer has said yes to the price the AI gave
 * and that nothing else needs moving, the agreement is made ready in the CRM as a DRAFT quote.
 * Nothing is sent: Fabian adds the job day and presses send.
 * The AI only points at the yes. This file checks the price against what we really wrote.
 */
const { clean, listRecords, bizOf, prettyPhone, digits } = require('./crm-lib');
const docs = require('./crm-docs');
const booking = require('./crm-ai-booking');

const CRM = 'https://gtajunkandpropertycleanout.ca/crm/#/doc/';
const OPEN = ['New', 'Contacted', 'Quoted'];

/** ai: the AI's JSON answer to the customer's newest message. Mutates lead (the caller saves it). Returns the draft, or null. Never throws. */
async function prepare(store, settings, lead, ai, published) {
  try {
    if (!ai || ai.move_agreed !== true || bizOf(lead) !== 'gtj' || !OPEN.includes(lead.status || 'New') || (lead.checks || {}).optOut) return null;
    const price = String(ai.move_price || '').replace(/[,\s$]/g, '').replace(/\.00$/, '');
    if (!/^\d{2,4}$/.test(price) || Number(price) < 99 || !booking.pricesOk(`from $${price}`, published)) return null;
    // The newest total we sent this customer must be this one, and they must have answered after it.
    const notes = lead.notes || [], said = notes.findIndex((n) => /^AI \((text|email)\)$/.test(n.by || '') && /\bfrom \$\s?\d/i.test(n.text || ''));
    const totals = said < 0 ? [] : [...String(notes[said].text).matchAll(/\bfrom \$\s?(\d{2,4})\b/gi)].map((m) => m[1]);
    if (totals[totals.length - 1] !== price || !notes.slice(0, said).some((n) => n.in)) return null;

    const mine = (await listRecords(store, 'doc/')).filter((d) => d.leadId === lead.id && d.type === 'quote' && !['Void', 'Declined'].includes(d.status));
    const old = mine.find((d) => d.auto && d.status === 'Draft' && !d.sentAt && !d.createdBy);
    if (mine.length && !old) return null; // Fabian already has a quote going with them
    const job = clean(ai.job || lead.job || 'Move a heavy item', 200);
    if (old && String(old.subtotal) === price && old.items[0] && old.items[0].desc === job) return null;
    const d = await docs.saveDoc(store, {
      ...(old ? { id: old.id } : { type: 'quote' }), kind: 'move', leadId: lead.id, customerName: lead.name || '', customerPhone: lead.phone || '', customerEmail: lead.email || '',
      customerAddress: [lead.address, lead.town].filter(Boolean).join(', '), items: [{ desc: job, qty: 1, price: Number(price) }],
      notes: 'Two movers lift, move and set down the items listed above.\nThe price is for those items only. Each extra item is $40 in the same home or $50 to another address, plus HST, and we get your yes first.'
    }, '', settings);
    d.auto = true; await store.setJSON(`doc/${d.id}`, d);
    lead.quote = price;
    lead.notes = [{ at: new Date().toISOString(), by: 'System', text: `${old ? 'Agreement updated' : 'Agreement ready'}: $${price} + HST. Nothing was sent. Open Quotes, add the job day and send it.`, auto: true }, ...(lead.notes || [])];
    return d;
  } catch (e) { console.error('agree', e && e.message); return null; }
}

async function tellFabian(settings, lead, d) {
  try {
    if (!d || settings.leadAlerts === 'off' || !settings.ownerMobile || !settings.smsFrom) return;
    await docs.sendSms(settings.ownerMobile, ['GTJ: CUSTOMER SAID YES', [lead.name, prettyPhone(digits(lead.phone))].filter(Boolean).join(', '), lead.job, `$${lead.quote} + HST`, lead.timing && `When: ${lead.timing}`,
      'The agreement is ready, not sent. Add the day and send it:', CRM + d.id].filter(Boolean).join('\n').slice(0, 700), settings.smsFrom);
  } catch (e) { console.error('agree text', e && e.message); }
}

module.exports = { prepare, tellFabian };
