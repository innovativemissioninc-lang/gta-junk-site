/**
 * Quotes and invoices for the GTA Junk CRM.
 * Stored as doc/<id> in the "crm" store. Each doc has a random token; the
 * customer link is /crm/doc/?id=<id>&t=<token> (no login, unguessable).
 */
const crypto = require('crypto');
const { clean } = require('./crm-lib');

const DEFAULT_SETTINGS = {
  businessName: 'GTA Junk and Property Cleanout Inc.',
  phone: '(416) 659-5401',
  email: 'info@gtajunkandpropertycleanout.ca',
  website: 'gtajunkandpropertycleanout.ca',
  address: 'Toronto, ON',
  hstNumber: '',            // e.g. 123456789 RT0001 — HST is only charged when this is set
  hstRate: 13,
  depositPct: 30,
  quoteValidDays: 30,
  paymentInstructions: 'Interac e-Transfer to info@gtajunkandpropertycleanout.ca (auto-deposit), or cash/cheque on completion.',
  quoteTerms: "Price: The price is fixed for the scope described above. Hidden, extra or different items are priced and agreed with you in writing before we remove them. Where a line is priced by the tonne or by the hour, the final amount follows the scale tickets or hours worked and will not be more than 10% over that line unless you agree in writing.\nDeposit: The deposit shown above holds your date and comes off your final bill. We use it to reserve the crew, bins and equipment for your job.\nCancelling: Your rights under the Consumer Protection Act, 2002 come first and nothing here takes them away. After any cancellation period the law gives you, if you cancel we keep only the reasonable costs we have already paid or cannot avoid for your job, such as booked bins, equipment and disposal, and refund the rest.\nYour items: You confirm you own the items, or have the owner's written permission to have them removed. Tell us before we start about anything that must stay. Removed items cannot be brought back.\nHazardous items: Sharps, propane, chemicals, fuel, asbestos, mould and biohazards are not included unless listed above. If we find any, we stop work in that area and talk to you before going further.\nPayment: The balance is due on completion, after you walk the site with us.",
  moveTerms: "Price: The price covers only the items, places and stairs listed above, and it is based on what you told us. Prices are before HST.\nExtras: Each extra item is $40 in the same home, or $50 to another address, up to 3 items in total. Stairs that are not listed are one charge for the whole job: $40 for one flight, $65 for two or $90 for three. A longer drive within the GTA that is not listed is $50 for the trip. HST is added.\nIf something is different: For 4 or more items, an item over about 250 lb, or anything else that is not what you told us, we give you a new price first. We always tell you the new total and get your yes in writing (a text is fine) before we do anything extra. If you say no to an extra, we move only what is listed.\nDeposit: The deposit shown above secures your spot and comes off your final bill.\nCancelling: Your rights under the Consumer Protection Act, 2002 come first and nothing here takes them away. After any cancellation period the law gives you, if you cancel we keep only the reasonable costs we have already paid or cannot avoid for your job, and refund the rest.\nYour items: You confirm you own the items, or have the owner's permission to have them moved. Tell us before we start about anything fragile, loose or already damaged.\nPayment: The balance is due on completion, after you check that the items are where you want them.", // GTA Heavy Item Helper: moving an item, not taking it away
  invoiceTerms: 'Due on receipt. Thank you for choosing GTA Junk and Property Cleanout.',
  reviewUrl: 'https://g.page/r/CWUHyrYovKM_EAI/review',
  smsFrom: '+13655365494',
  ownerMobile: '+16472040632', // customer replies are forwarded here; daily brief goes here
  dailyBrief: 'on',
  cpsAiText: 'test',        // CPS AI texting: off | test (answers only Fabian's own phone) | on (every customer)
  waAiText: 'test',         // WhatsApp AI (both businesses): off | test | on
  emailAi: 'draft',         // answers to emails sent to info@: off | draft (saved in Gmail for Fabian to send) | on (sent)
  aiBooking: 'agreed'       // off | agreed (books what Fabian and the customer agreed in the chat) | on (the AI also gives rough prices and books by itself, GTA Junk)
};

// O. Reg. 17/05, s. 35 (2): this wording must be on every agreement signed at a customer's home,
// word for word, in 10 point type or larger. Checked on ontario.ca Dec 25 2026. Do not edit it.
const CPA_RIGHTS = "You may cancel this agreement at any time during the period that ends ten (10) days after the day you receive a written copy of the agreement. You do not need to give the supplier a reason for cancelling during this 10-day period.\nIf the supplier does not make delivery within 30 days after the delivery date specified in this agreement or if the supplier does not begin performance of his, her or its obligations within 30 days after the commencement date specified in this agreement, you may cancel this agreement at any time before delivery or commencement of performance. You lose the right to cancel if, after the 30-day period has expired, you agree to accept delivery or authorize commencement of performance.\nIf the delivery date or commencement date is not specified in this agreement and the supplier does not deliver or commence performance within 30 days after the date this agreement is entered into, you may cancel this agreement at any time before delivery or commencement of performance. You lose the right to cancel if, after the 30-day period has expired, you agree to accept delivery or authorize commencement of performance.\nIn addition, there are other grounds that allow you to cancel this agreement. You may also have other rights, duties and remedies at law. For more information, you may contact the Ministry of Consumer and Business Services.\nTo cancel this agreement, you must give notice of cancellation to the supplier, at the address set out in the agreement, by any means that allows you to prove the date on which you gave notice. If no address is set out in the agreement, use any address of the supplier that is on record with the Government of Ontario or the Government of Canada or is known by you.\nIf you cancel this agreement, the supplier has fifteen (15) days to refund any payment you have made and return to you all goods delivered under a trade-in arrangement (or refund an amount equal to the trade-in allowance).\nHowever, if you cancel this agreement after having solicited the goods or services from the supplier and having requested that delivery be made or performance be commenced within ten (10) days after the date this agreement is entered into, the supplier is entitled to reasonable compensation for the goods and services that you received before the earlier of the 11th day after the date this agreement was entered into and the date on which you gave notice of cancellation to the supplier, except goods that can be repossessed by or returned to the supplier.";

async function getSettings(store) {
  const s = await store.get('config/settings', { type: 'json' }).catch(() => null);
  return { ...DEFAULT_SETTINGS, ...(s || {}) };
}

function num(v) { const n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isNaN(n) ? 0 : n; }
const r2 = (n) => Math.round(n * 100) / 100;

// An optional extra on a quote is 'ask' until the customer says 'yes' or 'no'. Only 'yes' counts in the total.
const OPT = ['ask', 'yes', 'no'];
const counted = (it) => !it.optional || it.optional === 'yes';

function computeTotals(doc, settings) {
  const items = (doc.items || []).filter((it) => doc.type === 'quote' || counted(it))
    .map((it) => ({ desc: clean(it.desc, 300), qty: num(it.qty) || 1, price: r2(num(it.price)), ...(doc.type === 'quote' && OPT.includes(it.optional) ? { optional: it.optional } : {}) }))
    .filter((it) => it.desc || it.price);
  const subtotal = r2(items.filter(counted).reduce((s, it) => s + it.qty * it.price, 0));
  const discount = r2(Math.max(0, num(doc.discount)));
  const taxable = Math.max(0, subtotal - discount);
  const taxRate = settings.hstNumber ? num(settings.hstRate) : 0;
  const tax = r2(taxable * taxRate / 100);
  const total = r2(taxable + tax);
  const paid = r2(Math.max(0, num(doc.paid)));
  const deposit = doc.type === 'quote' ? r2(total * num(doc.depositPct == null ? settings.depositPct : doc.depositPct) / 100) : 0;
  return { items, subtotal, discount, taxRate, tax, total, paid, balance: r2(total - paid), deposit };
}

function docNumber(type) {
  const d = new Date(Date.now() - 5 * 36e5).toISOString().slice(2, 10).replace(/-/g, '');
  return `${type === 'quote' ? 'Q' : 'INV'}-${d}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

const isSame = (before, doc) => { const [items, , disc, notes, dep] = JSON.parse(before); const k = (a) => JSON.stringify((a || []).map((i) => [clean(i.desc, 300), num(i.qty) || 1, num(i.price), i.optional || ''])); return k(items) === k(doc.items) && num(disc) === num(doc.discount) && notes === (doc.notes || '') && num(dep) === num(doc.depositPct); };

/** Create or update a quote/invoice. Returns the saved doc. */
async function saveDoc(store, input, by, settings) {
  settings = settings || await getSettings(store);
  const now = new Date().toISOString();
  let doc = input.id ? await store.get(`doc/${input.id}`, { type: 'json' }) : null;
  if (!doc) {
    const type = input.type === 'invoice' ? 'invoice' : 'quote';
    const id = docNumber(type);
    doc = { id, type, token: crypto.randomBytes(12).toString('base64url'), created: now, status: 'Draft', createdBy: by };
  }
  const before = JSON.stringify([doc.items, doc.subtotal, doc.discount || 0, doc.notes || '', doc.depositPct]);
  for (const f of ['leadId', 'customerName', 'customerPhone', 'customerEmail', 'customerAddress', 'notes', 'jobDate']) if (f in input) doc[f] = clean(input[f], f === 'notes' ? 2000 : 300);
  for (const f of ['items', 'discount', 'paid']) if (f in input) doc[f] = input[f];
  if (doc.type === 'quote') doc.depositPct = 'depositPct' in input && String(input.depositPct).trim() !== '' ? Math.min(100, Math.max(0, num(input.depositPct))) : doc.depositPct == null ? num(settings.depositPct) : doc.depositPct;
  if ('kind' in input && !doc.acceptedAt) doc.kind = input.kind === 'move' ? 'move' : '';
  if ('status' in input && ['Draft', 'Sent', 'Accepted', 'Declined', 'Paid', 'Void'].includes(input.status)) doc.status = input.status;
  if (doc.type === 'quote' && !doc.validUntil) doc.validUntil = new Date(Date.now() + settings.quoteValidDays * 864e5).toISOString().slice(0, 10);
  Object.assign(doc, computeTotals(doc, settings));
  // Changing an accepted quote means the customer has to agree again: the old "yes" was for other terms.
  if (doc.type === 'quote' && doc.acceptedAt && !['Void', 'Declined'].includes(doc.status) && JSON.stringify([doc.items, doc.subtotal, doc.discount || 0, doc.notes || '', doc.depositPct]) !== before && !isSame(before, doc)) {
    doc.pastAcceptances = [...(doc.pastAcceptances || []), doc.agreement || { at: doc.acceptedAt, name: doc.acceptedName }].slice(-10);
    doc.status = 'Sent'; delete doc.acceptedAt; delete doc.acceptedName; delete doc.agreement;
    doc.items = doc.items.map((it) => (it.optional ? { ...it, optional: 'ask' } : it)); // and choose the extras again
    Object.assign(doc, computeTotals(doc, settings));
  }
  if (!doc.createdBy && by) doc.createdBy = by; // an agreement the AI made ready is Fabian's once he has saved it
  doc.updated = now;
  await store.setJSON(`doc/${doc.id}`, doc);
  return doc;
}

function docUrl(doc, origin) {
  return `${origin || 'https://gtajunkandpropertycleanout.ca'}/crm/doc/?id=${encodeURIComponent(doc.id)}&t=${doc.token}`;
}

const termsFor = (doc, settings) => (doc.kind === 'move' ? settings.moveTerms : settings.quoteTerms);

/** What the customer may see (no internal fields). */
function publicDoc(doc, settings) {
  const pick = ['id', 'type', 'status', 'created', 'validUntil', 'customerName', 'customerAddress', 'notes', 'jobDate', 'items', 'subtotal', 'discount', 'taxRate', 'tax', 'total', 'paid', 'balance', 'deposit', 'acceptedAt', 'acceptedName', 'createdBy', 'kind'];
  const out = Object.fromEntries(pick.filter((k) => k in doc).map((k) => [k, doc[k]]));
  out.business = {
    name: settings.businessName, phone: settings.phone, email: settings.email, website: settings.website, address: settings.address,
    hstNumber: settings.hstNumber, depositPct: doc.depositPct == null ? settings.depositPct : doc.depositPct,
    terms: doc.agreement ? doc.agreement.terms : doc.type === 'quote' ? termsFor(doc, settings) : doc.kind === 'move' ? String(settings.invoiceTerms).replace('GTA Junk and Property Cleanout', 'GTA Heavy Item Helper') : settings.invoiceTerms, // accepted quotes keep the terms that were accepted
    payment: settings.paymentInstructions
  };
  if (doc.type === 'quote') out.rights = CPA_RIGHTS;
  if (doc.agreement) out.agreement = { place: doc.agreement.place, startEarly: doc.agreement.startEarly };
  return out;
}

async function sendSms(to, body, from) {
  const sid = process.env.TWILIO_ACCOUNT_SID || process.env.TwilioSSID;
  const token = process.env.TWILIO_AUTH_TOKEN || process.env.TwilioAUTHToken;
  if (!sid || !token) return { ok: false, error: 'Texting is not set up (Twilio keys missing).' };
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ To: to, From: from, Body: body }).toString()
  });
  if (res.ok) return { ok: true };
  const err = await res.json().catch(() => ({}));
  return { ok: false, error: `Text failed: ${err.message || res.status}` };
}

module.exports = { termsFor, CPA_RIGHTS, DEFAULT_SETTINGS, getSettings, computeTotals, saveDoc, docUrl, publicDoc, sendSms, num };
