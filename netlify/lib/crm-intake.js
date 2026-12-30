/**
 * CRM intake (wrapped by netlify/functions/submission-created.mjs). Runs automatically after every VERIFIED form
 * submission on this site (spam-filtered submissions never reach it).
 * Turns each GTA Junk enquiry into a CRM lead (store "crm").
 *
 * phone-lead.js posts the AI phone agent's calls to the "phone-lead" form, so
 * phone calls arrive here too. Forms that are not customer enquiries
 * (partner-enquiry and partner-referral become partner records/leads) are
 * mapped below. Errors are logged and swallowed: a CRM problem must never
 * break the form email Fabian already gets.
 */
const { addInboundLead, newId, clean, prettyPhone, digits, listRecords } = require('./crm-lib');
const { notifyOwner } = require('./crm-notify');
const { label } = require('./crm-label');
const webPhotos = require('./crm-web-photos');

const SOURCES = {
  'quote-request': 'Website form',
  'fast-quote': 'Photo/video quote',
  'site-assessment': 'Site assessment form',
  'rocky-lead': 'Rocky (website AI)',
  'phone-lead': 'AI phone agent',
  'estate-cleanout-lead': 'Estate cleanout page',
  'hoarding-cleanout-lead': 'Hoarding cleanout page',
  'restoration-debris-lead': 'Restoration page',
  'prelisting-cleanout-lead': 'Pre-listing page',
  'pool-deck-lead': 'Pool/deck page',
  'item-removal-lead': 'Single-item page',
  'ad-quote': 'Ad landing page',
  'demolition-lead': 'Demolition page',
  'commercial-cleanout-lead': 'Commercial cleanout page',
  'partner-referral': 'Partner referral'
};

// Forms on this site that are deliberately not enquiries.
const NOT_LEADS = new Set(['text-lead']);

const ONTARIO = new Set(['416', '647', '437', '942', '905', '289', '365', '742', '519', '226', '548', '382', '705', '249', '683', '613', '343', '753', '807']);

function pick(d, ...keys) {
  for (const k of keys) if (d[k] && String(d[k]).trim() && !/^\(not given\)$/i.test(String(d[k]).trim())) return String(d[k]).trim();
  return '';
}

exports.handle = async (body, store) => {
  try {
    const p = body.payload || {};
    const form = p.form_name || (p.data && p.data['form-name']) || '';
    const d = p.data || {};

    if (form === 'partner-enquiry') {
      const now = new Date().toISOString();
      const partner = {
        id: newId('P'), created: now, updated: now,
        type: clean(pick(d, 'partner-type', 'vertical', 'type'), 60) || 'Other',
        name: clean(pick(d, 'name'), 120), company: clean(pick(d, 'company', 'business'), 120),
        phone: prettyPhone(pick(d, 'phone')), email: clean(pick(d, 'email'), 200),
        area: clean(pick(d, 'city', 'town', 'area'), 120),
        stage: 'Interested', lastTouch: now.slice(0, 10), nextTouch: '', referrals: 0,
        notes: [{ at: now, by: 'Website', text: clean(pick(d, 'details', 'notes', 'message'), 3000) || 'Partner enquiry from website form.' }]
      };
      await store.setJSON(`partner/${partner.id}`, partner);
      return { statusCode: 200, body: 'partner saved' };
    }

    if (form === 'partner-referral') {
      // A partner referring a client: the CLIENT becomes the lead; the referrer is
      // matched to an existing partner (by ?ref= link id, email or phone) or added.
      const now = new Date().toISOString();
      const partners = await listRecords(store, 'partner/');
      const rEmail = pick(d, 'referrer_email').toLowerCase(), rPhone = digits(pick(d, 'referrer_phone'));
      let partner = (d.ref && partners.find((p) => p.id === String(d.ref).trim()))
        || (rEmail && partners.find((p) => String(p.email || '').toLowerCase() === rEmail))
        || (rPhone.length === 10 && partners.find((p) => digits(p.phone) === rPhone || digits(p.mobile) === rPhone));
      if (!partner) {
        partner = { id: newId('P'), created: now, type: 'Other', stage: 'Referring', referrals: 0, notes: [],
          name: clean(pick(d, 'referrer_name'), 120), company: clean(pick(d, 'referrer_firm'), 120), phone: prettyPhone(pick(d, 'referrer_phone')), email: rEmail };
        const t = pick(d, 'referrer_type').toLowerCase();
        partner.type = /real estate|realtor/.test(t) ? 'Realtor' : /lawyer|trustee/.test(t) ? 'Estate lawyer' : /property manager|landlord/.test(t) ? 'Property manager' : /restoration/.test(t) ? 'Restoration company' : 'Other';
      }
      const details = [pick(d, 'notes') , pick(d, 'deadline') && `Fixed date: ${pick(d, 'deadline')}`,
        `Referred by ${pick(d, 'referrer_name')}${pick(d, 'referrer_firm') ? ' (' + pick(d, 'referrer_firm') + ')' : ''}, ${pick(d, 'referrer_phone')} ${rEmail}`,
        pick(d, 'referral_preference') && `Referral preference: ${pick(d, 'referral_preference')}`].filter(Boolean).join('\n');
      const res = await addInboundLead(store, { source: 'Partner referral', name: pick(d, 'client_name'), phone: pick(d, 'client_phone'), town: pick(d, 'property'), address: pick(d, 'property'), job: pick(d, 'job_type'), timing: pick(d, 'deadline'), details, note: details, partnerId: partner.id });
      partner.referrals = (partner.referrals || 0) + (res.merged ? 0 : 1);
      partner.stage = 'Referring'; partner.lastTouch = now.slice(0, 10); partner.updated = now;
      partner.notes = [{ at: now, by: 'Website', text: `Referred ${pick(d, 'client_name') || 'a client'} (${pick(d, 'job_type') || 'job'}). Thank them!` }, ...(partner.notes || [])];
      partner.unreadReferral = true;
      await store.setJSON(`partner/${partner.id}`, partner);
      await notifyOwner(store, res.id, { merged: res.merged, source: `referral from ${partner.name || partner.company || 'a partner'}` });
      return { statusCode: 200, body: JSON.stringify(res) };
    }

    if (NOT_LEADS.has(form)) return { statusCode: 200, body: `ignored form ${form}` };
    // A form nobody listed above still becomes a lead: a customer must never be dropped because a new page was added.
    const source = SOURCES[form] || (form && (pick(d, 'phone') || pick(d, 'email')) ? `Website form (${clean(form, 40)})` : '');
    if (!source) return { statusCode: 200, body: `ignored form ${form}` };

    // Robocalls: someone outside Ontario who hung up on the AI without a word is not a lead.
    // The email alert still arrives. A local hang-up stays: that may be a customer to call back.
    if (form === 'phone-lead' && /^Caller hung up without speaking/i.test(pick(d, 'summary'))) {
      const area = digits(pick(d, 'phone', 'caller_id')).slice(-10).slice(0, 3);
      if (!ONTARIO.has(area)) return { statusCode: 200, body: 'silent out-of-area call, no lead' };
    }

    const links = [];
    if (d.conversation) links.push(d.conversation);
    for (const k of ['photos', 'media']) if (d[k] && /^https?:/.test(String(d[k]))) links.push(String(d[k]));

    const details = [
      pick(d, 'details', 'notes', 'message', 'description'),
      pick(d, 'summary', 'conversation_summary') && `Summary: ${pick(d, 'summary', 'conversation_summary')}`,
      pick(d, 'item') && `Item: ${pick(d, 'item')}`,
      pick(d, 'property') && `Property: ${pick(d, 'property')}`,
      pick(d, 'finish-level') && `Finish level: ${pick(d, 'finish-level')}`,
      pick(d, 'caller_id') && `Caller ID: ${pick(d, 'caller_id')}`,
      pick(d, 'call_length') && `Call length: ${pick(d, 'call_length')}`,
      pick(d, 'text_sent') && `Auto-text: ${pick(d, 'text_sent')}`,
      pick(d, 'page') && `Page: ${pick(d, 'page')}`,
      pick(d, 'photo_note') && `Photos: ${pick(d, 'photo_note')}`
    ].filter(Boolean).join('\n');

    const res = await addInboundLead(store, {
      source,
      name: pick(d, 'name'),
      phone: pick(d, 'phone'),
      email: pick(d, 'email'),
      address: pick(d, 'address'),
      town: pick(d, 'town', 'city', 'postal'),
      job: pick(d, 'job', 'service', 'job_type'),
      timing: pick(d, 'timing', 'timeline', 'preferred-date'),
      details,
      note: details,
      links
    });
    if (pick(d, 'photo_set')) {
      let got = 0;
      try { got = await webPhotos.attach(store, res.id, pick(d, 'photo_set')); } catch (e) { console.error('web photos', e && e.message); }
      if (!got) { // never silent: the office must know pictures are missing
        const l = await store.get(`lead/${res.id}`, { type: 'json' });
        if (l) { l.notes = [{ at: new Date().toISOString(), by: 'Website', text: 'The customer sent photos but they did not arrive. Ask them to text the photos.' }, ...(l.notes || [])]; await store.setJSON(`lead/${res.id}`, l); }
      }
    }
    await label(store, res.id); // before the alert, so the text to Fabian says who and what
    await notifyOwner(store, res.id, { merged: res.merged, source });
    return { statusCode: 200, body: JSON.stringify(res) };
  } catch (e) {
    console.error('crm submission-created failed:', e && e.message);
    return { statusCode: 200, body: 'logged' };
  }
};
