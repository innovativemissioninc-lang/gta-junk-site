/**
 * Where a lead came from, down to the ad (Dec 26 2026, Fabian: track every lead from ad to paid job).
 * WhatsApp ad chats carry Meta's own "referral"; page forms carry the tags in the ad's link.
 * The first origin a lead arrives with is kept. No cookies and nothing about the person: only the ad's name.
 */
const txt = (v, n = 100) => String(v == null ? '' : v).replace(/[<>\r\n\t]+/g, ' ').trim().slice(0, n);

/** Meta's referral on a WhatsApp message that began from an ad or post. */
function fromWhatsApp(ref) {
  if (!ref || typeof ref !== 'object') return null;
  const ad = txt(ref.headline) || txt(ref.body, 60), id = txt(ref.source_id, 40);
  if (!ad && !id) return null;
  return { via: ref.source_type === 'post' ? 'Facebook/Instagram post' : 'Facebook/Instagram ad', ad, id };
}

/** Link tags on a page: utm_source, utm_medium, utm_campaign, utm_content; gclid or fbclid only as yes/no. */
function fromLink(t) {
  if (!t || typeof t !== 'object') return null;
  const src = txt(t.source, 40).toLowerCase(), paid = /cpc|ppc|paid|ad/i.test(txt(t.medium, 30)), ad = [txt(t.campaign, 60), txt(t.content, 60)].filter(Boolean).join(' / ');
  if (t.g === true || (/google/.test(src) && paid)) return { via: 'Google ad', ad, id: '' };
  if (/^(fb|ig|facebook|instagram|meta)/.test(src) || t.f === true) return { via: paid ? 'Facebook/Instagram ad' : 'Facebook/Instagram link', ad, id: '' };
  return src ? { via: src, ad, id: '' } : null;
}

function stamp(lead, origin) {
  if (lead && origin && !lead.origin) lead.origin = { ...origin, at: new Date().toISOString() };
  return lead;
}
module.exports = { fromWhatsApp, fromLink, stamp };
