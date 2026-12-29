/* GTA Junk CRM — job playbook.
 * One source of truth for "what needs doing for each customer, and when",
 * used by the phone app (Today / lead checklist) and by the daily brief text.
 * Loaded in the browser (window.GTJPlaybook) and in Netlify functions (require).
 *
 * lead.checks = { key: 'YYYY-MM-DD' } records steps already done. Some steps
 * are also read from quotes/invoices (sent, accepted, paid).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GTJPlaybook = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // Who is this and what do they want: "Fabian, fridge move in Toronto".
  const phoneish = (n) => { const t = String(n || '').trim(); return !t || /^@/.test(t) || /^\(?no name\)?$/i.test(t) || /^(whatsapp|text|caller|unknown|customer)?[\s()+\-.\d]*$/i.test(t); };
  const blankName = (l) => phoneish(l.name);
  const who = (l) => !blankName(l) ? l.name.trim() : (!phoneish(l.waName) && /\p{L}{2}/u.test(l.waName) ? l.waName.trim() : '') || l.phone || (l.name && !/no name/i.test(l.name) ? l.name : '') || 'No name or number';
  const shortTown = (l) => String(l.town || '').split(/[,.;(]/)[0].trim().slice(0, 28);
  const shortJob = (l) => { if (l.what) return l.what; const j = String(l.job || '').split(/[:;.(]|, /)[0].trim(); return j.length > 42 ? j.slice(0, 40).replace(/\s+\S*$/, '') + '…' : j; };
  const lower = (t) => /^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t;
  const title = (l) => { const j = shortJob(l), t = shortTown(l); return who(l) + (j ? ', ' + lower(j) : '') + (t ? (j ? ' in ' : ', ') + t : ''); };
  const nm1 = (l) => who(l) + (shortJob(l) ? ` (${lower(shortJob(l))})` : '');

  'use strict';
  const JUNK = 'GTA Junk and Property Cleanout';

  const STEPS = [
    // [key, stage, label]
    ['replied', 'Lead', 'Replied to the enquiry'],
    ['walkthrough', 'Estimate', 'Walkthrough / photos documented'],
    ['quoteSent', 'Estimate', 'Written quote sent'],
    ['accepted', 'Estimate', 'Quote accepted'],
    ['deposit', 'Booking', 'Deposit received'],
    ['bookingSent', 'Booking', 'Booking confirmation texted'],
    ['reminderSent', 'Job day', 'Day-before reminder sent'],
    ['onWaySent', 'Job day', '"On the way" text sent'],
    ['beforePhotos', 'Job day', 'Before photos taken'],
    ['afterPhotos', 'Job day', 'After photos taken'],
    ['signoff', 'Job day', 'Walked the site with the customer'],
    ['invoiceSent', 'Payment', 'Invoice sent'],
    ['paid', 'Payment', 'Paid in full'],
    ['reviewAsked', 'After', 'Review requested'],
    ['thanksSent', 'After', 'Thank-you + referral ask'],
    ['nurture30', 'After', '30-day check-in'],
    ['nurture180', 'After', '6-month check-in']
  ];

  const first = (n) => { const f = String(n || '').trim().split(/\s+/)[0]; return f && !/^\(/.test(f) ? f : 'there'; };
  const money = (n) => '$' + Number(n || 0).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const dayName = (d, today) => { if (!d) return 'your booked day'; if (d === today) return 'today'; if (d === addDays(today, 1)) return 'tomorrow'; return new Date(d + 'T12:00:00Z').toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }); };

  /** Merge stored checks with what the documents show. */
  function stateOf(l, docs) {
    const c = Object.assign({}, l.checks || {});
    const mine = (docs || []).filter((d) => d.leadId === l.id && d.status !== 'Void');
    const q = mine.filter((d) => d.type === 'quote').sort((a, b) => b.created.localeCompare(a.created))[0];
    const inv = mine.filter((d) => d.type === 'invoice').sort((a, b) => b.created.localeCompare(a.created))[0];
    if (q && q.sentAt && !c.quoteSent) c.quoteSent = q.sentAt.slice(0, 10);
    if (q && q.acceptedAt && !c.accepted) c.accepted = q.acceptedAt.slice(0, 10);
    if (inv && inv.sentAt && !c.invoiceSent) c.invoiceSent = inv.sentAt.slice(0, 10);
    if (inv && inv.status === 'Paid' && !c.paid) c.paid = (inv.updated || inv.created).slice(0, 10);
    if (l.reviewAsked && !c.reviewAsked) c.reviewAsked = l.reviewAsked;
    if (!c.replied && ['Contacted', 'Quoted', 'Booked', 'Done'].includes(l.status)) c.replied = (l.updated || l.created || '').slice(0, 10);
    if (!c.accepted && ['Booked', 'Done'].includes(l.status) && c.quoteSent) c.accepted = c.quoteSent;
    return { c, quote: q, invoice: inv };
  }

  // Which company is this job: 'move' = GTA Heavy Item Helper, '' = GTA Junk. The newest quote or invoice wins, then the page they came from, then the words.
  const moveWords = (l) => { const t = `${l.job || ''} ${l.what || ''}`; return /\b(move|moved|moving)\b/i.test(t) && !/remov|clean|junk|haul|dispos|dump|tak(e|en|ing) away|get rid|mov(e|ing)[ -]?(out|in)\b/i.test(t); };
  function docKind(l, docs) {
    const last = (docs || []).filter((d) => d.leadId === l.id && !['Void', 'Declined'].includes(d.status) && d.kind !== undefined).sort((a, b) => String(b.created).localeCompare(String(a.created)))[0];
    if (last) return last.kind;
    if ((l.biz || 'gtj') !== 'gtj') return '';
    return moveWords(l) || (l.source === 'Heavy Item Helper page' && !l.job) ? 'move' : '';
  }

  /** Professional message templates. ctx: { me, settings, today } */
  function message(kind, l, st, ctx) {
    const mv = docKind(l, [st.quote, st.invoice].filter(Boolean)) === 'move', BIZ = mv ? 'GTA Heavy Item Helper (by GTA Junk)' : JUNK;
    const s = ctx.settings || {}, me = ctx.me || 'the team', n = first(l.name);
    const q = st.quote, inv = st.invoice;
    const sign = `\n– ${me}, ${BIZ}`;
    const when = `${dayName(l.jobDate, ctx.today)}${l.jobTime ? ' at ' + l.jobTime : ''}`;
    const pay = s.paymentInstructions || 'Interac e-Transfer or cash on completion.';
    const T = {
      reply: `Hi ${n}, thanks for reaching out to ${BIZ}${l.job ? ' about ' + String(l.job).toLowerCase() : ''}. To give you a fixed price fast, could you text a few photos or a short video of everything that's going and where it is? If it's a bigger job, we're happy to come by for a free walkthrough.${sign}`,
      photos: `Hi ${n}, just following up from ${BIZ}. When you have a minute, send a few photos or a quick video and your address, and we'll have a fixed written price back to you the same day. Or pick a time and we'll come take a look.${sign}`,
      quote: q && q.kind === 'move' ? `Hi ${n}, here is your agreement for the move: ${money(q.total)}${q.tax ? ' including HST' : ' plus HST'} for the items listed. You can review and sign it here: ${q.url || ''}${sign}` : q ? `Hi ${n}, thank you for walking us through the job. Your fixed price is ${money(q.total)}${q.tax ? ' including HST' : ' plus HST'}, all-in: labour, loading, haul-away and disposal. You can review and accept it here: ${q.url || ''}${sign}` : '',
      followup1: `Hi ${n}, just checking you received your quote from ${BIZ}${q ? ' (' + money(q.total) + ')' : ''}. Happy to answer any questions or adjust the scope. ${q && q.url ? 'You can accept it here: ' + q.url : ''}${sign}`,
      followup2: `Hi ${n}, our schedule for the next couple of weeks is filling up. If you'd like to lock in a date for your job, just reply here or accept the quote${q && q.url ? ': ' + q.url : ''} and we'll get you booked.${sign}`,
      followup3: `Hi ${n}, last check-in from ${BIZ} about your quote. If the timing isn't right or plans changed, no problem at all, just let us know. We're here whenever you need us.${sign}`,
      deposit: `Hi ${n}, thank you for choosing ${BIZ}! To lock in your date, the ${(q && q.depositPct) || s.depositPct || 30}% deposit is ${q ? money(q.deposit) : '$___'}. ${pay} Once it's in, we'll confirm your booking right away.${sign}`,
      booking: `Hi ${n}, you're booked with ${BIZ} for ${when}${l.address ? ' at ' + l.address : ''}. Our crew will text when we're on the way. If anything changes, just reply here.${sign}`,
      reminder: `Hi ${n}, a friendly reminder that ${BIZ} is booked for ${when}. Please make sure we can park close by and that anything staying is set aside or marked. See you then!${sign}`,
      onway: `Hi ${n}, the ${BIZ} crew is on the way and should arrive in about 30 minutes.${sign}`,
      invoice: inv ? `Hi ${n}, thank you for having us! Your invoice for ${money(inv.balance)} is here: ${inv.url || ''}. ${pay}${sign}` : '',
      payReminder: inv ? `Hi ${n}, a friendly reminder that invoice ${inv.id} for ${money(inv.balance)} is still open. You can view it here: ${inv.url || ''}. ${pay} Thank you!${sign}` : '',
      review: mv ? `Hi ${n}, thank you again for choosing ${BIZ}. If you were happy with the move, a quick Google review helps our small local team a lot. A line about what we moved makes it even more useful: ${s.reviewUrl || ''}${sign}` : `Hi ${n}, thank you again for choosing ${BIZ}. If you were happy with the job, a quick Google review helps our small local team a lot${l.town ? ', and it helps your neighbours in ' + l.town + ' find us' : ''}. A line about what we cleared out makes it even more useful: ${s.reviewUrl || ''}${sign}`,
      thanks: `Hi ${n}, hope you're enjoying the extra space! If a friend, neighbour or family member ever needs a cleanout, we'd be grateful for the referral, and we'll look after them the same way.${sign}`,
      nurture30: `Hi ${n}, ${me} from ${BIZ} here. Just checking in a month after your job. If anything else needs to go (garage, shed, yard waste), we're one text away. Reply STOP to opt out.`,
      nurture180: `Hi ${n}, it's ${BIZ}. Spring/fall cleanouts are a great time to clear the garage, basement or yard. If you need a hand, just reply and we'll get you a quick price. Reply STOP to opt out.`
    };
    return T[kind] || '';
  }

  /** All open to-dos, most urgent first. */
  function tasks(leads, docs, partners, ctx) {
    const today = ctx.today, now = ctx.nowMs || Date.now();
    const out = [];
    const add = (l, key, title, due, pri, action, why) => (l && (l.checks || {}).optOut && action.kind === 'sms') ? null : out.push({ id: l ? l.id + ':' + key : key, leadId: l ? l.id : '', name: l ? l.name : '', key, title, due, overdue: due && due < today, pri, action, why: why || '' });
    for (const l of leads || []) {
      if (l.status === 'Lost') continue;
      // Milestone 1: CPS leads get one to-do (reply from your own phone) and
      // none of the GTA Junk texts, which carry GTA Junk wording and number.
      if (l.biz === 'cps') {
        if (l.unreadReply) add(l, 'replyIn', `CPS: ${nm1(l)} texted`, today, -1, { kind: 'go', href: `#/lead/${l.id}`, label: 'Open' });
        else if (l.status === 'New') add(l, 'replied', `CPS: reply to ${nm1(l)}`, today, 0, { kind: 'go', href: `#/lead/${l.id}`, label: 'Call or text' }, 'New CPS lead');
        continue;
      }
      const st = stateOf(l, docs), c = st.c;
      const ageMin = (now - Date.parse(l.created || now)) / 6e4;
      const days = (d) => d ? Math.round((Date.parse(today) - Date.parse(d)) / 864e5) : 0;
      if (l.unreadReply) add(l, 'replyIn', `${nm1(l)} texted back`, today, -1, { kind: 'go', href: `#/lead/${l.id}`, label: 'Read & reply' });
      if (needsPrice(l, st)) { add(l, 'priceIt', `Give ${nm1(l)} a price`, today, -1, { kind: 'go', href: `#/lead/${l.id}`, label: 'See photos' }, 'Sent photos and is waiting for your price'); continue; }
      if (l.status === 'New' && !c.replied) { add(l, 'replied', `Reply to ${nm1(l)}`, today, ageMin > 15 ? 0 : 1, { kind: 'sms', purpose: 'reply' }, ageMin > 15 ? `Waiting ${ageMin > 90 ? Math.round(ageMin / 60) + ' h' : Math.round(ageMin) + ' min'} — reply within 15 minutes wins jobs` : 'New lead'); continue; }
      if (['New', 'Contacted'].includes(l.status) && !c.walkthrough && !c.quoteSent && !st.quote) {
        const due = addDays(c.replied || today, 1);
        if (due <= today && !c.photosAsked) add(l, 'photosAsked', `Get photos or book a walkthrough: ${nm1(l)}`, due, 2, { kind: 'sms', purpose: 'photos' });
        continue;
      }
      if (!['Booked', 'Done'].includes(l.status) && (c.walkthrough || st.quote) && !c.quoteSent) {
        add(l, 'quoteSent', `Send the quote to ${nm1(l)}`, c.walkthrough || today, 0, st.quote && st.quote.auto ? { kind: 'go', href: `#/doc/${st.quote.id}`, label: 'Add the day' } : st.quote ? { kind: 'sms', purpose: 'quote' } : { kind: 'go', href: `#/doc/new?lead=${l.id}&type=quote`, label: 'Write quote' }, 'Quotes sent the same day win far more jobs');
        continue;
      }
      if (c.quoteSent && !c.accepted && !['Booked', 'Done'].includes(l.status)) {
        const d = days(c.quoteSent);
        if (d >= 14) add(l, 'close', `No answer on ${who(l)}'s quote for ${d} days`, today, 3, { kind: 'go', href: `#/lead/${l.id}`, label: 'Call or mark Lost' });
        else if (d >= 10 && !c.followup3) add(l, 'followup3', `Last follow-up: ${nm1(l)}`, addDays(c.quoteSent, 10), 2, { kind: 'sms', purpose: 'followup3' });
        else if (d >= 5 && !c.followup2) add(l, 'followup2', `Follow up on quote: ${nm1(l)}`, addDays(c.quoteSent, 5), 2, { kind: 'sms', purpose: 'followup2' });
        else if (d >= 2 && !c.followup1) add(l, 'followup1', `Follow up on quote: ${nm1(l)}`, addDays(c.quoteSent, 2), 1, { kind: 'sms', purpose: 'followup1' });
        continue;
      }
      if (c.accepted && !c.deposit && l.status !== 'Done') {
        if (!c.depositAsked) add(l, 'depositAsked', `Request the deposit from ${nm1(l)}`, c.accepted, 0, { kind: 'sms', purpose: 'deposit' }, 'Quote accepted');
        else add(l, 'deposit', `Deposit from ${nm1(l)}: received?`, addDays(c.depositAsked, 1), 1, { kind: 'check', key: 'deposit', label: 'Deposit received' });
      }
      if (c.accepted && l.status !== 'Booked' && l.status !== 'Done') { add(l, 'book', `Book a date for ${nm1(l)}`, c.accepted, 1, { kind: 'go', href: `#/lead/${l.id}`, label: 'Set date' }); continue; }
      if (l.status === 'Booked') {
        if (!l.jobDate) { add(l, 'book', `Set the job date for ${nm1(l)}`, today, 1, { kind: 'go', href: `#/lead/${l.id}`, label: 'Set date' }); continue; }
        if (!c.bookingSent) add(l, 'bookingSent', `Confirm the booking with ${nm1(l)}`, today, 1, { kind: 'sms', purpose: 'booking' });
        if (l.jobDate === addDays(today, 1) && !c.reminderSent) add(l, 'reminderSent', `Day-before reminder: ${nm1(l)}`, today, 1, { kind: 'sms', purpose: 'reminder' });
        if (l.jobDate === today) {
          if (!c.onWaySent) add(l, 'onWaySent', `Text ${who(l)} when you're on the way`, today, 1, { kind: 'sms', purpose: 'onway' });
          if (!c.beforePhotos) add(l, 'beforePhotos', `Before photos at ${who(l)}'s`, today, 1, { kind: 'go', href: `#/lead/${l.id}`, label: 'Add photos' });
        }
        if (l.jobDate <= today) add(l, 'finish', `Finish ${who(l)}'s job: after photos, walk the site, mark Done`, l.jobDate, 1, { kind: 'go', href: `#/lead/${l.id}`, label: 'Open job' });
        continue;
      }
      if (l.status === 'Done') {
        const doneDay = c.signoff || (l.updated || '').slice(0, 10) || today;
        if (!st.invoice) add(l, 'invoice', `Send ${who(l)}'s invoice`, doneDay, 0, { kind: 'go', href: `#/doc/new?lead=${l.id}&type=invoice`, label: 'Make invoice' }, 'Invoice the same day the job is done');
        else if (!c.invoiceSent) add(l, 'invoiceSent', `Text ${nm1(l)} the invoice`, doneDay, 0, { kind: 'sms', purpose: 'invoice' });
        else if (!c.paid) {
          const d = days(c.invoiceSent), n = (c.payReminders || '').split(',').filter(Boolean).length;
          const next = [3, 7, 14][n];
          if (next !== undefined && d >= next) add(l, 'payReminder', `Payment reminder #${n + 1}: ${nm1(l)} (${money(st.invoice.balance)})`, addDays(c.invoiceSent, next), n ? 0 : 1, { kind: 'sms', purpose: 'payReminder' });
          else if (next === undefined && d >= 21) add(l, 'payCall', `Call ${nm1(l)} about the overdue invoice (${d} days)`, today, 0, { kind: 'go', href: `#/lead/${l.id}`, label: 'Call' });
          add(l, 'paid', `${nm1(l)}: payment received?`, addDays(c.invoiceSent, 1), 2, { kind: 'check', key: 'paid', label: 'Mark paid' });
        }
        const hasAfter = (l.photos || []).some((p) => p.kind === 'after'), so = (l.social || {}).status;
        if (hasAfter && c.photoOk !== 'no' && days(doneDay) <= 60) {
          if (!c.photoOk) add(l, 'photoOk', `Can we show ${who(l)}'s photos? Ask, then make the posts`, doneDay, 2, { kind: 'go', href: `#/lead/${l.id}?share=1`, label: 'Open' });
          else if (!so) add(l, 'postJob', `Turn ${who(l)}'s job into posts`, doneDay, 2, { kind: 'go', href: `#/lead/${l.id}?share=1`, label: 'Make posts' });
          else if (so === 'draft') add(l, 'postJob', `Check the posts for ${who(l)}'s job`, doneDay, 2, { kind: 'go', href: `#/lead/${l.id}?share=1`, label: 'Check' });
        }
        if (!c.reviewAsked) add(l, 'reviewAsked', `Ask ${nm1(l)} for a Google review`, doneDay, 1, { kind: 'sms', purpose: 'review' });
        else if (!c.thanksSent && days(c.reviewAsked) >= 3) add(l, 'thanksSent', `Thank-you + referral ask: ${nm1(l)}`, addDays(c.reviewAsked, 3), 2, { kind: 'sms', purpose: 'thanks' });
        else if (c.thanksSent && !c.nurture30 && days(doneDay) >= 30) add(l, 'nurture30', `30-day check-in: ${nm1(l)}`, addDays(doneDay, 30), 3, { kind: 'sms', purpose: 'nurture30' });
        else if (c.nurture30 && !c.nurture180 && days(doneDay) >= 180) add(l, 'nurture180', `6-month check-in: ${nm1(l)}`, addDays(doneDay, 180), 3, { kind: 'sms', purpose: 'nurture180' });
      }
    }
    for (const p of partners || []) {
      const nm = p.name || p.company;
      if (p.unreadReferral) out.push({ id: p.id + ':refThanks', partnerId: p.id, name: nm, key: 'refThanks', title: `${nm} sent you a referral. Say thank you`, due: today, overdue: false, pri: 0, action: { kind: 'go', href: `#/partner/${p.id}`, label: 'Thank them' } });
      if (p.metAt && !p.thanked) out.push({ id: p.id + ':thanks', partnerId: p.id, name: nm, key: 'partnerThanks', title: `Send ${nm} a thank-you for meeting`, due: p.metAt, overdue: p.metAt < today, pri: 1, action: { kind: 'go', href: `#/partner/${p.id}?email=1`, label: 'Email' } });
    }
    for (const p of partners || []) if (p.nextTouch && p.nextTouch <= today && !p.unreadReferral) out.push({ id: p.id + ':visit', partnerId: p.id, name: p.name || p.company, key: 'visit', title: `Visit or call ${p.name || p.company}`, due: p.nextTouch, overdue: p.nextTouch < today, pri: 3, action: { kind: 'go', href: `#/partner/${p.id}`, label: 'Log visit' } });
    return out.sort((a, b) => (a.pri - b.pri) || String(a.due).localeCompare(String(b.due)));
  }

  /** Which check a text with this purpose completes. */
  const PURPOSE_CHECK = { reply: 'replied', photos: 'photosAsked', quote: 'quoteSent', followup1: 'followup1', followup2: 'followup2', followup3: 'followup3', deposit: 'depositAsked', booking: 'bookingSent', reminder: 'reminderSent', onway: 'onWaySent', invoice: 'invoiceSent', review: 'reviewAsked', thanks: 'thanksSent', nurture30: 'nurture30', nurture180: 'nurture180' };

  /** Results by where leads came from. month 'YYYY-MM' (by the day the lead came in, Toronto time) or '' for all. */
  const sourceOf = (l) => (l.origin && l.origin.via ? l.origin.via + (l.origin.ad ? ': ' + l.origin.ad : '') : /^added by /i.test(l.source || '') || !l.source ? 'Not recorded' : l.source);
  const monthOf = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Toronto' }).slice(0, 7);
  function results(leads, docs, month, spend) {
    const cash = (v) => Number(String(v == null ? '' : v).replace(/[^0-9.]/g, '')) || 0, rows = {};
    const row = (k) => rows[k] || (rows[k] = { key: k, leads: 0, quoted: 0, booked: 0, done: 0, paid: 0, spend: 0 });
    for (const l of leads || []) {
      if (!l.created || (month && monthOf(l.created) !== month)) continue;
      const r = row(sourceOf(l)), mine = (docs || []).filter((d) => d.leadId === l.id && d.status !== 'Void');
      const inv = mine.filter((d) => d.type === 'invoice'), booked = ['Booked', 'Done'].includes(l.status);
      r.leads++;
      if (booked || l.status === 'Quoted' || chatPrice(l) || mine.some((d) => d.type === 'quote' && d.status !== 'Draft')) r.quoted++;
      if (booked) r.booked++;
      if (l.status === 'Done') r.done++;
      r.paid += inv.length ? inv.reduce((s, d) => s + cash(d.paid), 0) : l.status === 'Done' ? Math.max(cash(l.price), cash(l.depositPaid)) : cash(l.depositPaid);
    }
    for (const [id, v] of Object.entries(spend || {})) { const i = id.indexOf('|'); if (!month || id.slice(0, i) === month) row(id.slice(i + 1)).spend += Number(v) || 0; }
    return Object.values(rows).map((r) => ({ ...r, perBooked: r.spend && r.booked ? r.spend / r.booked : 0 })).sort((a, b) => b.paid - a.paid || b.booked - a.booked || b.leads - a.leads);
  }

  /** Quotes still waiting for a yes, oldest first, and why jobs were lost. Money = the quote before HST. */
  /** The last price a customer was given in a chat (by Fabian or the AI), not a "from $" price, and what they said after. */
  function chatPrice(l) {
    const N = l.notes || [];
    for (let i = 0; i < N.length; i++) {
      const n = N[i]; if (n.in || !(n.out || /^AI \(/.test(n.by || '') || /^Texted from /.test(String(n.text || '')))) continue;
      const txt = String(n.text || '').replace(/^Texted from [^:]+: /, ''), num = (x) => Number(x.replace(/[^\d]/g, '')), fair = (x) => x >= 40 && x <= 20000;
      const all = txt.match(/(?:\b(?:from|starts? at|starting at)\s+)?\$\s?\d[\d,]*/gi) || [], from = all.filter((x) => !/^\$/.test(x)).map(num).filter(fair);
      // The AI's "from $99" is the price list, not a quote. It only counts when the customer turned it down.
      const soft = /^AI \(/.test(n.by || '') && from.length > 0, got = soft ? from.slice(0, 1) : all.filter((x) => /^\$/.test(x)).map(num).filter(fair);
      if (!got.length) continue;
      const after = N.slice(0, i).filter((x) => x.in).map((x) => String(x.text || '')).join(' ');
      const no = /too (much|hig|expensive)|way hig|price too|hight|no (sorry|thank)|cancel (the )?job|other options|found (someone|somebody)|already (got|have) (it|someone)/i.test(after);
      if (soft && !no) return null;
      return { amount: got[got.length - 1], day: String(n.at || '').slice(0, 10), no };
    }
    return null;
  }
  /** Sent photos and nobody has given a price yet. */
  const needsPrice = (l, st) => ['New', 'Contacted'].includes(l.status) && (l.biz || 'gtj') === 'gtj' && (l.photos || []).some((p) => ['customer', 'video'].includes(p.kind)) && !st.quote && !st.c.quoteSent && !Number(String(l.quote || '').replace(/[^0-9.]/g, '')) && !chatPrice(l);
  const LOST_WHY = ['Price too high', 'Went with someone else', 'Stopped answering', 'Changed their mind', 'Not a job we do'];
  function pipeline(leads, docs, month, today) {
    const cash = (v) => Number(String(v == null ? '' : v).replace(/[^0-9.]/g, '')) || 0, waiting = [], saidNo = [], noPriceYet = [], lost = {}; let quoted = 0, booked = 0, jobs = 0, earned = 0, lostN = 0, lostAsked = 0;
    for (const l of leads || []) {
      const st = stateOf(l, docs), sent = !!st.c.quoteSent || (st.quote && st.quote.status !== 'Draft'), won = ['Booked', 'Done'].includes(l.status), cp = chatPrice(l), chat = cp && ['New', 'Contacted'].includes(l.status);
      if (needsPrice(l, st)) noPriceYet.push(l);
      if (chat && cp.no) saidNo.push({ id: l.id, l, amount: cp.amount });
      else if (l.status === 'Quoted' || chat) {
        const day = (chat && cp.day) || st.c.quoteSent || String((st.quote && (st.quote.sentAt || st.quote.created)) || l.updated || l.created || '').slice(0, 10);
        waiting.push({ id: l.id, l, amount: cash(st.quote ? st.quote.subtotal : 0) || (chat ? cp.amount : 0) || cash(l.quote) || (cp ? cp.amount : 0), days: day ? Math.max(0, Math.round((Date.parse(today) - Date.parse(day)) / 864e5)) : 0 });
      }
      if (!l.created || (month && monthOf(l.created) !== month)) continue;
      if (won || l.status === 'Quoted' || chat || (l.status === 'Lost' && (sent || cp || cash(l.quote)))) { quoted++; if (won) booked++; }
      if (l.status === 'Done' && cash(l.price)) { jobs++; earned += cash(l.price); }
      if (l.status === 'Lost') { lostN++; if (l.lostReason) { lostAsked++; lost[l.lostReason] = (lost[l.lostReason] || 0) + 1; } }
    }
    waiting.sort((a, b) => b.days - a.days || b.amount - a.amount);
    return { waiting, saidNo, noPriceYet, total: waiting.reduce((s, w) => s + w.amount, 0), noPrice: waiting.filter((w) => !w.amount).length, quoted, booked, rate: quoted ? Math.round(booked / quoted * 100) : null, avgJob: jobs ? earned / jobs : 0, jobs, lostN, lostAsked, lost: Object.entries(lost).sort((a, b) => b[1] - a[1]) };
  }

  /** Where a reply should go: the channel the customer last wrote on. open = WhatsApp still allows a reply (24 hours). */
  function channel(l) {
    if (!l || !l.wa) return { via: 'sms', open: false };
    const last = (l.notes || []).find((n) => n.in && /^Customer \(text/.test(n.by || ''));
    return { via: last && !/whatsapp/i.test(last.by) ? 'sms' : 'whatsapp', open: Date.now() - Date.parse(l.wa.last) < 864e5 };
  }

  return { channel, sourceOf, results, pipeline, chatPrice, LOST_WHY, who, title, blankName, shortJob, shortTown, STEPS, stateOf, docKind, message, tasks, PURPOSE_CHECK, addDays };
});
