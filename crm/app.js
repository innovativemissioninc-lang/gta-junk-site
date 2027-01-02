/* GTA Junk CRM — single-page phone app. Data: POST /api/crm (see netlify/functions/crm.js). */
(function () {
  'use strict';
  const API = '/api/crm';
  const REVIEW_URL = 'https://g.page/r/CWUHyrYovKM_EAI/review';
  const CPS_REVIEW_URL = 'https://search.google.com/local/writereview?placeid=ChIJBUJI4QI7K4gRq96IR6ALX9k';
  const BIZ = 'GTA Junk and Property Cleanout';
  const PARTNER_TYPES = ['Realtor', 'Estate lawyer', 'Property manager', 'Restoration company', 'Senior living / downsizing', 'Contractor / builder', 'Storage facility', 'Other'];
  const S = { token: null, me: null, leads: [], partners: [], users: [], docs: [], settings: {}, statuses: [], stages: [], filter: 'Open', pfilter: 'All', q: '', pq: '', loaded: 0, chat: [], speak: true, busy: false };
  try { S.chat = JSON.parse(sessionStorage.getItem('gtjcrm_chat') || '[]'); } catch (e) {}
  const $app = document.getElementById('app');

  try { S.token = localStorage.getItem('gtjcrm_token'); } catch (e) {}

  // ---------- utils ----------
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const digits = (s) => String(s || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  const e164 = (s) => { const d = digits(s); return d.length === 10 ? '+1' + d : ''; };
  const first = (n) => { const f = String(n || '').trim().split(/\s+/)[0]; return /^\p{L}/u.test(f) && !/^whatsapp$/i.test(f) ? f : 'there'; };
  const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
  const fmtDay = (d) => { if (!d) return ''; const t = today(); if (d === t) return 'Today'; if (d === addDays(t, 1)) return 'Tomorrow'; if (d === addDays(t, -1)) return 'Yesterday'; return new Date(d + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' }); };
  const ago = (iso) => { if (!iso) return ''; const m = Math.round((Date.now() - Date.parse(iso)) / 6e4); if (m < 1) return 'just now'; if (m < 60) return m + ' min ago'; const h = Math.round(m / 60); if (h < 24) return h + ' h ago'; const d = Math.round(h / 24); return d + ' d ago'; };
  const money = (v) => { const n = parseFloat(String(v).replace(/[^0-9.]/g, '')); return isNaN(n) ? '' : '$' + n.toLocaleString('en-CA', { maximumFractionDigits: 0 }); };
  const isOpen = (l) => !['Done', 'Lost'].includes(l.status);
  function toast(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2200); }

  async function api(action, data = {}) {
    const res = await fetch(action === 'photoLook' ? '/api/crm-look' : API, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: 'Bearer ' + S.token } : {}) }, body: JSON.stringify({ action, ...data }) });
    const out = await res.json().catch(() => ({ error: 'Network problem' }));
    if (res.status === 401 && !['login', 'setup'].includes(action)) { logout(); throw new Error(out.error || 'Please log in'); }
    if (!res.ok) throw new Error(out.error || 'Something went wrong');
    return out;
  }
  async function load(quiet) {
    const d = await api('load');
    Object.assign(S, { me: d.me, leads: d.leads, partners: d.partners, users: d.users, docs: (d.docs || []).sort((a, b) => b.created.localeCompare(a.created)), settings: d.settings || {}, statuses: d.statuses, stages: d.partnerStages, loaded: Date.now() });
    S.leads.sort((a, b) => (b.updated || b.created).localeCompare(a.updated || a.created));
    S.partners.sort((a, b) => (a.nextTouch || '9999').localeCompare(b.nextTouch || '9999'));
    if (!quiet) render(); else softRefresh();
    nameLeads();
  }
  // Leads that are still just a phone number get a name, job and town from what the customer said.
  async function nameLeads() {
    if (S.naming || !S.me || isCrew() || !S.leads.some((l) => !l.labeledAt)) return;
    S.naming = true;
    try { for (let i = 0; i < 12; i++) { const r = await api('labelLeads'); (r.leads || []).forEach((l) => upsert(S.leads, l)); if ((r.leads || []).length) softRefresh(); if (!r.left) break; } } catch (e) {}
    setTimeout(() => { S.naming = false; }, 10 * 60e3); // not again for a while if some could not be read
  }
  function logout() { stopLive(); if (S.panel) closePanel(); S.token = null; S.me = null; S.chat = []; S.leads = []; S.partners = []; S.docs = []; S.pics = {}; try { sessionStorage.removeItem('gtjcrm_chat'); } catch (e) {} try { localStorage.removeItem('gtjcrm_token'); } catch (e) {} renderLogin(); }
  const lead = (id) => S.leads.find((l) => l.id === id);
  const partner = (id) => S.partners.find((p) => p.id === id);
  function upsert(list, rec) { const i = list.findIndex((x) => x.id === rec.id); if (i >= 0) list[i] = rec; else list.unshift(rec); }

  // ---------- message templates ----------
  const T = {
    reply: (l) => `Hi ${first(l.name)}, it's ${S.me.name} from ${BIZ}. Thanks for reaching out${l.job ? ' about ' + l.job.toLowerCase() : ''}. Could you text a few photos or a short video of everything that's going? We'll send you a fixed price before anything moves.`,
    quote: (l) => `Hi ${first(l.name)}, your price${l.job ? ' for ' + l.job.toLowerCase() : ''} is ${money(l.quote) || '$___'} all-in: labour, loading, hauling and disposal. Reply YES and we'll lock in a time that works for you.`,
    booked: (l) => `Hi ${first(l.name)}, you're booked with ${BIZ} for ${l.jobDate ? fmtDay(l.jobDate) : '___'}${l.jobTime ? ' at ' + l.jobTime : ''}. Our crew will text you when we're on the way. Thank you!`,
    followup: (l) => `Hi ${first(l.name)}, just checking in from ${BIZ}. Still need a hand${l.job ? ' with ' + l.job.toLowerCase() : ''}? Happy to answer any questions or find a time that suits you.`,
    review: (l) => `Hi ${first(l.name)}, thank you for choosing ${BIZ}! When you have a minute, an honest Google review helps our small local team a lot. This opens the review box: ${REVIEW_URL}`,
    reviewCps: (l) => `Hi ${first(l.name)}, thank you for choosing CPS Hot Tub Movers! When you have a minute, an honest Google review helps our small local team a lot. This opens the review box: ${CPS_REVIEW_URL}`
  };
  const smsHref = (phone, body) => `sms:${e164(phone) || ''}?&body=${encodeURIComponent(body)}`;

  // ---------- layout ----------
  const isCrew = () => !!S.me && S.me.role !== 'owner';
  function shell(title, body, opts = {}) {
    const newCount = S.leads.filter((l) => l.unread).length;
    const tab = (id, ic, label, badge) => `<button data-go="#/${id}" class="${opts.tab === id ? 'on' : ''}"><span class="ic">${ic}</span>${label}${badge ? `<span class="badge">${badge}</span>` : ''}</button>`;
    $app.innerHTML = `
      <header class="top">${opts.back ? `<button class="back" data-back>‹</button>` : '<img class="hlogo" src="/assets/logo-badge.svg" alt="GTA Junk">'}<h1>${esc(title)}</h1>${opts.hbtn || ''}${opts.tab !== 'more' && !isCrew() ? '<button class="gear" data-go="#/more" aria-label="Settings">⚙️</button>' : ''}</header>
      <main>${body}</main>
      ${opts.fab ? `<button class="fab" data-go="${opts.fab}" ${opts.fab === '#/shot' ? 'data-newshot' : ''} aria-label="Add">+</button>` : ''}
      ${isCrew() ? `<nav class="tabs three">${tab('calendar', '📅', 'My jobs')}<button data-talk class="mic-tab ${opts.tab === 'ask' ? 'on' : ''}"><span class="mic-ic">🎙️</span>Assistant</button>${tab('more', '👤', 'Me')}</nav>` : `<nav class="tabs">${tab('today', '☀️', 'Today')}${tab('leads', '📋', 'Leads', newCount)}<button data-talk class="mic-tab ${opts.tab === 'ask' ? 'on' : ''}"><span class="mic-ic">🎙️</span>Assistant</button>${tab('calendar', '📅', 'Schedule')}${tab('partners', '🤝', 'Partners')}</nav>`}`;
    document.title = (newCount ? `(${newCount}) ` : '') + 'GTJ CRM';
  }
  const who = (l) => window.GTJPlaybook.who(l), leadTitle = (l) => window.GTJPlaybook.title(l);
  function leadCard(l) {
    const meta = [who(l) !== l.phone ? l.phone : '', l.job && l.what ? l.job : ''].filter(Boolean).join(' · ') || l.source || '';
    const when = l.status === 'Booked' && l.jobDate ? fmtDay(l.jobDate) + (l.jobTime ? ', ' + clock(l.jobTime) : '')
      : l.visitDate && l.visitDate >= today() && isOpen(l) ? 'Visit ' + fmtDay(l.visitDate)
      : l.followUp && isOpen(l) ? (l.followUp <= today() ? '<span class="overdue">Follow up</span>' : 'Follow up ' + fmtDay(l.followUp)) : ago(l.created);
    return `<div class="card lrow s-edge-${esc(l.status)}" data-go="#/lead/${l.id}"><div class="row"><div class="grow"><div class="title">${l.unread ? '<span class="dot" title="New message"></span> ' : ''}${esc(leadTitle(l))}${l.biz === 'cps' ? ' <span class="biz-cps">CPS</span>' : ''}</div><div class="muted small one">${esc(meta)}</div></div><div class="lside"><span class="pill s-${esc(l.status)}">${esc(l.status)}</span><div class="muted small">${when}</div></div></div></div>`;
  }
  function partnerCard(p) {
    const due = p.nextTouch && p.nextTouch <= today();
    return `<div class="card" data-go="#/partner/${p.id}"><div class="row"><div class="grow"><div class="title">${esc(p.name || p.company)}</div><div class="muted small">${esc([p.type, p.company && p.name ? p.company : '', p.area].filter(Boolean).join(' · '))}</div></div><div style="text-align:right"><span class="pill">${esc(p.stage || 'To visit')}</span><div class="muted small" style="margin-top:4px">${p.nextTouch ? (due ? '<span class="overdue">Next: ' + fmtDay(p.nextTouch) + '</span>' : 'Next: ' + fmtDay(p.nextTouch)) : p.referrals ? p.referrals + ' referrals' : ''}</div></div></div></div>`;
  }

  // ---------- views ----------
  // ---------- playbook (crm/playbook.js) ----------
  const PB = window.GTJPlaybook;
  const docsWithUrl = () => S.docs;
  const pbCtx = () => ({ today: today(), settings: S.settings, me: S.me.name, nowMs: Date.now() });
  const allTasks = () => PB.tasks(S.leads, docsWithUrl(), S.partners, pbCtx());
  function pbText(purpose, l) { return PB.message(purpose, l, PB.stateOf(l, docsWithUrl()), pbCtx()); }
  async function setCheck(l, key, value, extra) {
    const r = await api('saveLead', { lead: { id: l.id, checks: { [key]: value === undefined ? today() : value }, ...(extra || {}) } });
    upsert(S.leads, r.lead); return r.lead;
  }
  async function doTask(t) {
    const l = lead(t.leadId); const a = t.action;
    if (a.kind === 'go') return go(a.href);
    if (a.kind === 'sms') { if (!l.phone && PB.channel(l).via !== 'whatsapp') { toast('Add a phone number first'); return go('#/lead/' + l.id); } return confirmSend({ to: l.phone, who: l.name, leadId: l.id, purpose: a.purpose, body: pbText(a.purpose, l) }, () => render()); }
    if (a.kind === 'check') {
      if (a.key === 'deposit') return depositPrompt(l);
      if (a.key === 'paid') { const inv = PB.stateOf(l, S.docs).invoice; if (inv) return go('#/doc/' + inv.id); }
      await setCheck(l, a.key); toast('Done ✓'); render();
    }
  }
  async function depositPrompt(l) {
    const q = PB.stateOf(l, S.docs).quote;
    const v = prompt(`Deposit received from ${l.name}? Amount ($):`, q ? q.deposit.toFixed(2) : '');
    if (v === null) return;
    await setCheck(l, 'deposit', today(), { depositPaid: v });
    toast('Deposit recorded ✓'); render();
  }
  const taskCard = (t) => `<div class="card task ${t.pri === 0 || t.overdue ? 'urgent' : ''}"><div class="row"><div class="grow"><div class="title" style="white-space:normal">${esc(t.title)}</div><div class="muted small">${t.overdue ? '<span class="overdue">Overdue · </span>' : ''}${esc(t.why || (t.due ? fmtDay(t.due) : ''))}</div></div>
    <button class="btn small-btn" data-task="${esc(t.id)}">${t.action.kind === 'sms' ? '💬 Text' : t.action.kind === 'check' ? '✓ ' + esc(t.action.label) : esc(t.action.label || 'Open')}</button></div></div>`;

  function viewToday() {
    const t = today();
    const newL = S.leads.filter((l) => l.status === 'New');
    const due = S.leads.filter((l) => isOpen(l) && l.followUp && l.followUp <= t && l.status !== 'New');
    const jobsT = S.leads.filter((l) => l.status === 'Booked' && l.jobDate === t);
    const jobsTm = S.leads.filter((l) => l.status === 'Booked' && l.jobDate === addDays(t, 1));
    const quoted = S.leads.filter((l) => l.status === 'Quoted');
    const pDue = S.partners.filter((p) => p.nextTouch && p.nextTouch <= t);
    const doneNoReview = S.leads.filter((l) => l.status === 'Done' && !l.reviewAsked);
    const monthStart = t.slice(0, 7);
    const won = S.leads.filter((l) => l.status === 'Done' && (l.updated || '').slice(0, 7) === monthStart);
    const revenue = won.reduce((s, l) => s + (parseFloat(String(l.price || l.quote).replace(/[^0-9.]/g, '')) || 0), 0);
    const sec = (title, arr, fn) => arr.length ? `<h2>${title}</h2><div class="list">${arr.map(fn).join('')}</div>` : '';
    shell(`Hi ${S.me.name}`, `
      <div class="stats">
        <div class="stat ${newL.length ? 'hot' : ''}" data-filter="New"><b>${newL.length}</b><span>New leads</span></div>
        <div class="stat ${due.length ? 'hot' : ''}" data-filter="Follow-up"><b>${due.length}</b><span>Follow-ups due</span></div>
        <div class="stat" data-go="#/calendar"><b>${jobsT.length}</b><span>Jobs today</span></div>
        <div class="stat"><b>${money(revenue) || '$0'}</b><span>Done this month (${won.length})</span></div>
      </div>
      ${S.leads.filter((l) => l.issue).map((l) => `<div class="card issue" data-go="#/lead/${l.id}"><div class="title">⚠️ ${esc(l.issue.by)}: ${esc(l.job || l.name)}</div><div>${esc(l.issue.text)}</div><div class="muted small">${ago(l.issue.at)} · tap to open</div></div>`).join('')}
      ${newL.length ? `<h2 class="gh">New leads <b>${newL.length}</b><small>Newest first</small></h2><div class="list rows">${freshFirst(newL).slice(0, 4).map(leadCard).join('')}</div>${newL.length > 4 ? `<button class="btn full ghost" data-filter="New" style="margin:0 0 10px">See all ${newL.length} new leads</button>` : ''}` : ''}
      <button class="btn full" data-go="#/shot" data-newshot style="margin-bottom:6px">➕ New lead: paste a message or add photos</button>
      <button class="btn full ghost" data-go="#/walk" data-newwalk style="margin-bottom:6px">🎥 New photo or video estimate</button>
      ${(() => { const ts = allTasks(); S.tasks = ts; return ts.length ? `<h2>To do now (${ts.length})</h2><div class="list">${ts.slice(0, 25).map(taskCard).join('')}</div>` : '<div class="empty">Nothing waiting. Every customer is up to date ✓</div>'; })()}
      ${sec('Jobs today', jobsT, leadCard)}
      ${sec('Jobs tomorrow', jobsTm, leadCard)}
      ${sec('Quotes waiting on customer', quoted, leadCard)}
    `, { tab: 'today', fab: '#/shot' });
  }

  // Leads list: one row of tabs, then short groups in the order they need you.
  const LEAD_TABS = ['New', 'Open', 'Booked', 'Done', 'Lost', 'All'];
  // Newest first: the lead that just came in is on top. New = nobody has got back to them yet.
  const freshFirst = (ls) => ls.filter((l) => l.status === 'New').sort((a, b) => String(b.created).localeCompare(String(a.created)));
  const isToday = (l) => Date.now() - Date.parse(l.created) < 864e5;
  function viewLeads() {
    const t = today(), q = S.q.toLowerCase(), qd = S.q.replace(/\D/g, '');
    const isDue = (l) => isOpen(l) && l.followUp && l.followUp <= t;
    const inTab = (l, f) => f === 'All' || (f === 'Open' ? isOpen(l) && l.status !== 'Booked' : f === 'Follow-up' ? isDue(l) : l.status === f);
    const mine = S.leads.filter((l) => !S.biz || (l.biz === 'cps' ? 'cps' : 'gtj') === S.biz);
    // A search looks through every lead, whatever tab is open.
    const list = q ? mine.filter((l) => [l.name, l.waName, l.phone, l.town, l.job, l.address, l.email, l.source].join(' ').toLowerCase().includes(q) || (qd.length > 2 && digits(l.phone).includes(qd))) : mine.filter((l) => inTab(l, S.filter));
    const byJob = (a, b) => ((a.jobDate || '9999') + (a.jobTime || '99')).localeCompare((b.jobDate || '9999') + (b.jobTime || '99'));
    let groups;
    if (q) groups = [['Results', list]];
    else if (S.filter === 'Open') {
      const left = new Set(list), take = (fn) => { const g = list.filter((l) => left.has(l) && fn(l)); g.forEach((l) => left.delete(l)); return g; };
      const fresh = (l) => Date.now() - Date.parse(l.created) < 4 * 864e5;
      const old = take((l) => l.status === 'New' && !fresh(l)); // still marked New after 4 days: kept, but out of the way
      groups = [['New', take((l) => l.status === 'New')], ['Your turn', take((l) => l.unread || isDue(l)), 'New message, or follow-up due'], ['Quote sent', take((l) => l.status === 'Quoted')], ['In touch', take(() => true)], ['Older, still marked New', old, '', 'fold']];
    } else if (S.filter === 'Booked') {
      const b = [...list].sort(byJob);
      groups = [['Date passed', b.filter((l) => l.jobDate && l.jobDate < t), 'Done? Open it and close it off'], ['Coming up', b.filter((l) => !l.jobDate || l.jobDate >= t)]];
    } else if (S.filter === 'New') {
      const n = freshFirst(list);
      groups = [['Just came in', n.filter(isToday), 'Last 24 hours'], ['Not contacted yet', n.filter((l) => !isToday(l)), 'Newest first']];
    } else groups = [['', list]];
    const body = groups.filter((g) => g[1].length).map(([h, g, sub, fold]) => fold ? `<details class="fold" ${S.oldOpen ? 'open' : ''} id="oldl"><summary>${h} (${g.length})</summary><div class="list rows">${g.map(leadCard).join('')}</div></details>` : `${h ? `<h2 class="gh">${h} <b>${g.length}</b>${sub ? `<small>${sub}</small>` : ''}</h2>` : ''}<div class="list rows">${g.map(leadCard).join('')}</div>`).join('');
    const extra = LEAD_TABS.includes(S.filter) ? '' : `<button class="chip on" data-filter="Open">${esc(S.filter)} ✕</button>`;
    shell('Leads', `
      <div class="findbar"><input class="search" id="q" placeholder="Search name, phone, town" value="${esc(S.q)}"><button class="iconbtn" data-go="#/shot" data-newshot aria-label="New lead: paste a message or add photos">📋</button></div>
      <div class="ltabs">${LEAD_TABS.map((f) => `<button class="${!q && S.filter === f ? 'on' : ''}" data-filter="${f}">${f}${['New', 'Open', 'Booked'].includes(f) ? ` <i>${mine.filter((l) => inTab(l, f)).length}</i>` : ''}</button>`).join('')}</div>
      <div class="bizrow">${extra}<select id="bizsel" aria-label="Business">${[['', 'Both businesses'], ['gtj', 'GTA Junk only'], ['cps', 'CPS only']].map(([v, n]) => `<option value="${v}" ${(S.biz || '') === v ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      ${body || `<div class="empty">${S.filter === 'New' && !q ? 'No new leads waiting. You got back to everyone ✓' : 'No leads here.'}</div>`}
    `, { tab: 'leads', fab: '#/shot' });
    const ol = document.getElementById('oldl'); if (ol) ol.ontoggle = () => { S.oldOpen = ol.open; };
    document.getElementById('bizsel').onchange = (e) => { S.biz = e.target.value; viewLeads(); };
    const qi = document.getElementById('q');
    qi.addEventListener('input', () => { S.q = qi.value; const pos = qi.selectionStart; viewLeads(); const n = document.getElementById('q'); n.focus(); n.setSelectionRange(pos, pos); });
  }

  // ---------- calendar ----------
  const gcalLink = (l) => {
    const d = (l.jobDate || '').replace(/-/g, ''); const t = (l.jobTime || '09:00').replace(':', '') + '00';
    const [h, m] = (l.jobTime || '09:00').split(':').map(Number); const end = String((h + 3) % 24).padStart(2, '0') + String(m).padStart(2, '0') + '00';
    const p = new URLSearchParams({ action: 'TEMPLATE', text: `${l.biz === 'cps' ? 'CPS' : 'GTJ'}: ${l.name}${l.job ? ' – ' + l.job : ''}`, dates: `${d}T${t}/${d}T${end}`, ctz: 'America/Toronto', location: [l.address, l.town].filter(Boolean).join(', '), details: `${l.phone || ''}\n${l.details || ''}\nQuote: ${money(l.quote)}` });
    return 'https://calendar.google.com/calendar/render?' + p.toString();
  };
  const reminderText = (l) => `Hi ${first(l.name)}, a reminder from ${BIZ}: we're booked for ${fmtDay(l.jobDate).replace('Tomorrow', 'tomorrow').replace('Today', 'today')}${l.jobTime ? ' at ' + l.jobTime : ''}${l.address ? ' at ' + l.address : ''}. Reply here if anything has changed. See you then!`;
  // One day at a time: pick a day on the week strip, see that day's jobs and visits. Nothing else.
  const clock = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? `${(+m[1] % 12) || 12}:${m[2]} ${+m[1] < 12 ? 'AM' : 'PM'}` : 'Any time'; };
  function stopsOn(d) {
    const out = [];
    for (const l of S.leads) {
      if (l.jobDate === d && ['Booked', 'Done'].includes(l.status)) out.push({ l, kind: 'job', time: l.jobTime || '' });
      if (l.visitDate === d && l.status !== 'Lost') out.push({ l, kind: 'visit', time: l.visitTime || '' });
    }
    return out.sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
  }
  const CREW_ST = { onway: '🚚 On the way', arrived: '📍 Arrived', problem: '⚠️ Problem' };
  const crewTag = (l) => l.issue ? '<span class="tag bad">⚠️ Problem</span>' : l.status !== 'Done' && l.crewLog && l.crewLog[0] && CREW_ST[l.crewLog[0].kind] ? `<span class="tag live-tag">${CREW_ST[l.crewLog[0].kind]}</span>` : '';
  function stopCard({ l, kind, time }) {
    const addr = [l.address, l.town].filter(Boolean).join(', '), done = kind === 'job' && l.status === 'Done';
    return `<div class="card stop ${kind} ${done ? 'done' : ''}" data-go="#/lead/${l.id}"><div class="stime">${clock(time)}</div><div class="grow"><div class="title">${esc(l.what || l.job || who(l))}</div><div class="muted small">${esc(l.what || l.job ? who(l) : '')}</div>
      <div class="small">${addr ? '📍 ' + esc(addr) : '<span class="overdue">No address yet</span>'}</div>
      <div class="tags"><span class="tag">${kind === 'visit' ? 'Site visit' : done ? '✓ Done' : 'Job'}</span>${l.biz === 'cps' ? '<span class="tag">CPS</span>' : ''}${l.crew && !isCrew() ? `<span class="tag">👷 ${esc(l.crew)}</span>` : ''}${crewTag(l)}</div></div><span class="chev">›</span></div>`;
  }
  // ---------- crew screens: their own jobs only, no prices (the server never sends them) ----------
  function viewCrewJob(id) {
    const l = lead(id); if (!l) return go('#/calendar');
    const ph = e164(l.phone), addr = [l.address, l.town].filter(Boolean).join(', '), log = l.crewLog || [], did = (k) => log.some((x) => x.kind === k), done = l.status === 'Done';
    const pics = (k) => (l.photos || []).filter((p) => p.kind === k).length;
    shell(l.job || l.name, `
      <div class="card"><div class="title">${fmtDay(l.jobDate)} · ${clock(l.jobTime)}</div><div>${esc(l.name)}${l.biz === 'cps' ? ' <span class="biz-cps">CPS</span>' : ''}</div><div class="muted">${addr ? '📍 ' + esc(addr) : 'No address yet. Ask the office.'}</div>${l.details ? `<p style="white-space:pre-wrap;margin:10px 0 0">${esc(l.details)}</p>` : ''}</div>
      <div class="actions" style="grid-template-columns:repeat(2,1fr)"><a class="act ${addr ? '' : 'dis'}" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addr)}" target="_blank" rel="noopener"><span class="ic">🧭</span>Directions</a><a class="act ${ph ? '' : 'dis'}" href="tel:${ph}"><span class="ic">📞</span>Call customer</a></div>
      <button class="btn full" id="ctalk" style="margin-bottom:4px">🎙️ Talk about this job</button>
      ${done ? '<div class="card stop done"><b>✓ This job is finished</b></div>' : `<div class="steps">
        <button class="btn full ${did('onway') ? 'ghost' : ''}" id="cway">🚚 ${did('onway') ? 'On the way sent ✓' : 'On our way'}</button>
        <button class="btn full ${did('arrived') ? 'ghost' : did('onway') ? '' : 'ghost'}" id="carr">📍 ${did('arrived') ? 'Arrived ✓' : 'We’re here'}</button></div>`}
      <div class="btns two-up"><label class="btn ghost">📷 Before${pics('before') ? ` (${pics('before')})` : ''}<input type="file" accept="image/*" multiple data-cp="before" hidden></label><label class="btn ghost">📷 After${pics('after') ? ` (${pics('after')})` : ''}<input type="file" accept="image/*" multiple data-cp="after" hidden></label></div>
      ${done ? '' : '<button class="btn full dark" id="cdone" style="margin-top:10px">✓ Job finished</button>'}
      <button class="btn full warn" id="cprob" style="margin-top:10px">⚠️ Report a problem</button>
      <h2>Job notes</h2><div class="card"><button class="btn ghost full" id="cnote">📝 Add a note</button>${jobLog(l)}</div>
    `, { tab: 'calendar', back: true });
    const sheet = (title, inner, okText, run) => {
      const w = document.createElement('div'); w.className = 'sheet-bg'; w.innerHTML = `<div class="sheet"><div class="title">${title}</div>${inner}<div class="btns"><button class="btn" id="shOk">${okText}</button><button class="btn ghost" id="shNo">Cancel</button></div></div>`; document.body.appendChild(w);
      w.querySelector('#shNo').onclick = () => w.remove();
      w.querySelector('#shOk').onclick = async (e) => { e.target.disabled = true; try { const r = await api('crewUpdate', { leadId: l.id, ...run(w) }); upsert(S.leads, r.lead); w.remove(); toast(r.customerTexted ? 'Customer texted ✓' : r.ownerTexted ? 'Office told ✓' : 'Saved ✓'); viewCrewJob(l.id); } catch (err) { toast(err.message); e.target.disabled = false; } };
    };
    const on = (i, f) => { const b = document.getElementById(i); if (b) b.onclick = f; };
    on('cway', () => sheet(`Text ${esc(l.name)} that you’re on the way?`, '<label class="f">Minutes away (optional)</label><input class="in" id="shMin" inputmode="numeric" placeholder="20">', 'Send text', (w) => ({ kind: 'onway', minutes: w.querySelector('#shMin').value })));
    on('carr', async () => { try { const r = await api('crewUpdate', { leadId: l.id, kind: 'arrived' }); upsert(S.leads, r.lead); toast('Saved ✓'); viewCrewJob(l.id); } catch (e) { toast(e.message); } });
    on('ctalk', talkHere);
    on('cnote', () => sheet('Add a job note', '<textarea class="in" rows="4" id="shNote" placeholder="What you see, access, damage already there, what was left…"></textarea>', 'Save note', (w) => ({ kind: 'note', text: w.querySelector('#shNote').value })));
    on('cdone', () => sheet('Is this job finished?', `<p class="muted">${pics('after') ? 'The office will be told.' : 'No after photos yet. Add them first if you can.'}</p>`, 'Yes, finished', () => ({ kind: 'done' })));
    on('cprob', () => sheet('What’s the problem?', '<textarea class="in" rows="4" id="shTxt" placeholder="What happened, and who needs a call?"></textarea><p class="muted small">This texts the office right away.</p>', 'Send to office', (w) => ({ kind: 'problem', text: w.querySelector('#shTxt').value })));
    $app.querySelectorAll('[data-cp]').forEach((inp) => inp.onchange = async () => {
      const files = [...inp.files].slice(0, 12); if (!files.length) return; toast('Saving photos…'); let ok = 0;
      for (const f of files) { try { const r = await api('addPhoto', { leadId: l.id, kind: inp.dataset.cp, data: await frameFromPhoto(f) }); upsert(S.leads, r.lead); ok++; } catch (e) { toast(e.message); } }
      if (ok) toast(`${ok} photo${ok > 1 ? 's' : ''} saved ✓`); viewCrewJob(l.id);
    });
  }
  function viewCrewMe() {
    shell('Me', `<h2>How to do a job</h2><div class="card howto"><ol><li><b>Before you leave:</b> open the job and tap <b>On our way</b>. The customer gets a text.</li><li><b>When you pull up:</b> tap <b>We’re here</b>. Take <b>Before</b> photos: the items, the way in, and any damage already there.</li><li><b>Say what you see:</b> tap <b>Talk about this job</b> and just talk. It saves your notes on that job.</li><li><b>Something wrong?</b> Extra items, no access, damage or a price question: tap <b>Report a problem</b> or say it. Wait to hear from the office before doing extra work.</li><li><b>When you finish:</b> take <b>After</b> photos, say if anything was left, then tap <b>Job finished</b>.</li></ol><div class="muted small">Never give a customer a price. The office does that.</div></div><div class="card"><div class="title">${esc(S.me.name)}</div><div class="muted">Crew</div><div class="btns"><button class="btn ghost" id="refresh">↻ Refresh</button><button class="btn ghost" id="logout">Log out</button></div></div>`, { tab: 'more' });
    document.getElementById('refresh').onclick = () => load().then(() => toast('Up to date ✓')).catch((e) => toast(e.message));
    document.getElementById('logout').onclick = logout;
  }
  function viewCalendar() {
    const t = today(), day = S.calDay || t;
    const sunday = addDays(day, -new Date(day + 'T12:00:00').getDay());
    const week = Array.from({ length: 7 }, (_, i) => addDays(sunday, i));
    const stops = stopsOn(day);
    const past = S.leads.filter((l) => l.status === 'Booked' && l.jobDate && l.jobDate < t);
    const undated = S.leads.filter((l) => l.status === 'Booked' && !l.jobDate);
    const calls = [...S.leads.filter((l) => isOpen(l) && l.status !== 'Booked' && l.followUp === day && l.visitDate !== day).map(leadCard), ...S.partners.filter((p) => p.nextTouch === day).map(partnerCard)];
    const fold = (title, cards) => cards.length && !isCrew() ? `<details class="fold"><summary>${title}</summary><div class="list">${cards.join('')}</div></details>` : '';
    const dt = (d, o) => new Date(d + 'T12:00:00').toLocaleDateString('en-CA', o);
    shell(isCrew() ? 'My jobs' : 'Schedule', `
      <div class="wkhead"><button class="btn ghost" data-cal="-7" aria-label="Week before">‹</button><label class="mon">${dt(day, { month: 'long', year: 'numeric' })} ▾<input type="date" id="calDay" value="${day}" aria-label="Pick a date"></label>${day !== t ? '<button class="btn ghost" id="calToday">Today</button>' : ''}<button class="btn ghost" data-cal="7" aria-label="Week after">›</button></div>
      <div class="wk">${week.map((d) => `<button class="wd ${d === day ? 'on' : ''} ${d === t ? 'now' : ''}" data-day="${d}"><span>${dt(d, { weekday: 'short' }).slice(0, 3)}</span><b>${+d.slice(8)}</b><i class="${stopsOn(d).length ? 'has' : ''}"></i></button>`).join('')}</div>
      <h2>${fmtDay(day)}${stops.length ? ` · ${stops.length} stop${stops.length > 1 ? 's' : ''}` : ''}</h2>
      ${stops.map(stopCard).join('') || '<div class="empty">Nothing booked this day</div>'}
      ${fold(`Follow-ups (${calls.length})`, calls)}
      ${fold(`Past jobs to mark Done (${past.length})`, past.map(leadCard))}
      ${fold(`Booked, no date yet (${undated.length})`, undated.map(leadCard))}
    `, { tab: 'calendar' });
    const go = (d) => { S.calDay = d; viewCalendar(); };
    $app.querySelectorAll('[data-cal]').forEach((b) => b.onclick = () => go(addDays(day, +b.dataset.cal)));
    $app.querySelectorAll('[data-day]').forEach((b) => b.onclick = () => go(b.dataset.day));
    const ct = document.getElementById('calToday'); if (ct) ct.onclick = () => go(t);
    const pick = document.getElementById('calDay'); pick.onchange = (e) => go(e.target.value || t); pick.onclick = () => { try { pick.showPicker(); } catch (e) {} };
  }

  // ---------- where a message goes: the channel the customer wrote on, with a way to switch ----------
  function route(msg) {
    const l = msg.leadId && S.leads.find((x) => x.id === msg.leadId), c = PB.channel(l), phone = String(msg.to || '').replace(/\D/g, '').length >= 10;
    const via = msg.via || (c.via === 'whatsapp' && !c.open && phone ? 'sms' : c.via);
    return { via, wa: !!(l && l.wa), open: c.open, phone, late: c.via === 'whatsapp' && !c.open,
      btn: via === 'whatsapp' ? 'Send on WhatsApp' : 'Send as text', to: via === 'whatsapp' ? 'WhatsApp' : 'text to ' + (msg.to || '') };
  }
  const routeNote = (r) => `${r.late && r.via === 'sms' ? '<div class="small muted">They wrote on WhatsApp, but WhatsApp only allows a reply within 24 hours. This will go as a text from the 365 number.</div>' : ''}${r.wa && r.open && r.phone ? `<button class="linkbtn" data-via="${r.via === 'whatsapp' ? 'sms' : 'whatsapp'}">${r.via === 'whatsapp' ? 'Send as a text instead' : 'Send on WhatsApp instead'}</button>` : ''}`;

  // ---------- send a message to a customer (always confirmed) ----------
  function confirmSend(msg, onSent) {
    const wrap = document.createElement('div'); wrap.className = 'sheet-bg';
    wrap.innerHTML = `<div class="sheet"><div class="title">Message ${esc(msg.who || msg.to)}</div><div class="muted small" id="smsTo"></div>
      <textarea class="in" rows="6" id="smsBody">${esc(msg.body)}</textarea><div id="smsRoute"></div><div class="btns"><button class="btn" id="smsSend"></button><button class="btn ghost" id="smsCancel">Cancel</button></div></div>`;
    document.body.appendChild(wrap);
    let r = route(msg);
    const paint = () => { wrap.querySelector('#smsTo').textContent = r.via === 'whatsapp' ? 'On WhatsApp, where they wrote to you' : 'As a text from the 365 number to ' + msg.to; wrap.querySelector('#smsRoute').innerHTML = routeNote(r); wrap.querySelector('#smsSend').textContent = r.btn; const sw = wrap.querySelector('[data-via]'); if (sw) sw.onclick = () => { r = route({ ...msg, via: sw.dataset.via }); paint(); }; };
    paint();
    wrap.querySelector('#smsCancel').onclick = () => wrap.remove();
    wrap.querySelector('#smsSend').onclick = async (e) => {
      e.target.disabled = true;
      try { const out = await api('sendSms', { ...msg, via: r.via, body: wrap.querySelector('#smsBody').value }); wrap.remove(); toast(out.booked ? 'Sent ✓ Job booked' : r.via === 'whatsapp' ? 'Sent on WhatsApp ✓' : 'Text sent ✓'); load(true).catch(() => {}); if (onSent) onSent(); }
      catch (err) { toast(err.message); e.target.disabled = false; }
    };
  }

  // ---------- assistant ----------
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  function saveChat() { try { sessionStorage.setItem('gtjcrm_chat', JSON.stringify(S.chat.slice(-30))); } catch (e) {} }
  // One audio player, unlocked by the tap on the mic, so replies can play without another tap.
  const player = new Audio();
  const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
  let endSpeech = null; // finishes whatever is being said right now
  function hush() { player.pause(); if (window.speechSynthesis) speechSynthesis.cancel(); if (endSpeech) endSpeech(); }
  // The phone's own best voice, for when the natural voice is not available.
  function phoneVoice() {
    const score = (v) => (/natural|neural|online|enhanced|premium/i.test(v.name) ? 8 : 0) + (/google/i.test(v.name) ? 4 : 0) + (/en[-_]CA/i.test(v.lang) ? 2 : /en[-_](US|GB)/i.test(v.lang) ? 1 : 0);
    return speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang)).sort((x, y) => score(y) - score(x))[0] || null;
  }
  // Short first piece so it starts talking quickly; the rest is fetched while that plays.
  // "1 p.m." is not the end of a sentence: without this the voice stops in the middle.
  const plainAbbr = (t) => String(t).replace(/\b([aApP])\.\s?[mM]\.(?=(\s+[A-Z])?)/g, (m, l, next) => l.toUpperCase() + 'M' + (next ? '.' : '')).replace(/\b(St|Rd|Ave|Dr|Mr|Mrs|Ms|Blvd|approx|vs|No)\.(?=\s)/g, '$1');
  function speechParts(text) {
    const out = []; let cur = '';
    for (const x of (plainAbbr(text).match(/[^.!?]+(?:[.!?]+(?=\s|$)|[.!?]+|$)/g) || [plainAbbr(text)])) { cur += x; if (/[.!?]\s*$/.test(cur) && cur.trim().length >= (out.length ? 220 : 25)) { out.push(cur.trim()); cur = ''; } }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  function voiceSrc(text) {
    if (S.voiceOff > Date.now()) return Promise.resolve('');
    return api('speak', { text }).then((r) => { if (r.src) return r.src; S.voiceOff = Date.now() + 5 * 60e3; return ''; }).catch(() => '');
  }
  // ---------- the open microphone ----------
  // One microphone stays on for the whole conversation, like a phone call: no beeps, no turning on and off.
  // It notices when you start and stop talking, even over its own voice, and sends just those words to be read.
  let M = null;
  function wavOf(chunks, rate) {
    let n = 0; for (const c of chunks) n += c.length;
    const all = new Float32Array(n); n = 0; for (const c of chunks) { all.set(c, n); n += c.length; }
    const step = rate / 16000, len = Math.floor(all.length / step), pcm = new Int16Array(len);
    for (let i = 0; i < len; i++) { const a = Math.floor(i * step), b = Math.max(a + 1, Math.floor((i + 1) * step)); let v = 0; for (let k = a; k < b; k++) v += all[k]; pcm[i] = Math.max(-1, Math.min(1, v / (b - a))) * 32767; }
    const bytes = new Uint8Array(pcm.buffer); let str = ''; for (let i = 0; i < bytes.length; i += 32768) str += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
    return { audio: btoa(str), seconds: len / 16000 };
  }
  async function openMic(onStart, onSpeech) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const ac = S.ac, src = ac.createMediaStreamSource(stream), proc = ac.createScriptProcessor(2048, 1, 1), mute = ac.createGain(); mute.gain.value = 0;
    const ms = 2048 / ac.sampleRate * 1000;
    const m = { stream, floor: 0.004, echo: 0, echoN: 0, pre: [], buf: null, voiced: 0, recent: [], quiet: 0, idle: 0, close() { proc.onaudioprocess = null; src.disconnect(); proc.disconnect(); mute.disconnect(); stream.getTracks().forEach((t) => t.stop()); } };
    proc.onaudioprocess = (e) => {
      const f = new Float32Array(e.inputBuffer.getChannelData(0)); let p = 0; for (const v of f) p += v * v; const rms = Math.sqrt(p / f.length);
      if (S.picking) return;
      if (!S.talking) { m.echo = 0; m.echoN = 0; }
      if (S.talking && !S.filling && m.echoN < 10 && !m.buf) { m.echoN++; m.echo = Math.max(m.echo, rms); m.known = m.echo; m.pre.push(f); if (m.pre.length > 12) m.pre.shift(); return; } // learns how loud its own voice comes back
      // During a quick "okay" he may just be going on with his sentence, so it listens as closely as ever.
      const need = S.filling ? Math.max(0.015, m.floor * 3, Math.min(0.06, (m.known || 0) * 1.5)) : S.talking ? Math.max(0.03, m.floor * 3, m.echo * 2) : Math.max(0.01, m.floor * 3);
      if (!m.buf) {
        m.pre.push(f); if (m.pre.length > 12) m.pre.shift(); // half a second kept, so the first word is never lost
        const loud = rms > need; m.recent.push(loud); if (m.recent.length > 6) m.recent.shift();
        if (!loud) { m.floor = rms < m.floor ? m.floor * 0.8 + rms * 0.2 : Math.min(0.05, m.floor * 1.01 + 0.00002); }
        if (m.recent.filter(Boolean).length >= (S.talking ? 4 : 3)) { m.buf = m.pre; m.pre = []; m.recent = []; m.voiced = 3; m.quiet = 0; m.idle = 0; onStart(); }
        else if ((m.idle += ms) > (document.hidden ? 120e3 : 600e3) && !S.busy && !S.talking) stopLive('Stopped listening. Tap the mic to talk again');
        return;
      }
      m.buf.push(f);
      if (rms > Math.max(0.008, m.floor * 2.2)) { m.voiced++; m.quiet = 0; m.early = null; } else m.quiet += ms;
      if (m.quiet > 350 && !m.early && m.voiced >= 5) m.early = hearNow(wavOf(m.buf, ac.sampleRate)); // start reading his words while making sure he is done
      if (m.quiet > 700 || m.buf.length * ms > 50e3) { const b = m.buf, v = m.voiced, e = m.early; m.buf = null; m.early = null; m.recent = []; onSpeech(v >= 5 ? e || hearNow(wavOf(b, ac.sampleRate)) : null); }
    };
    src.connect(proc); proc.connect(mute); mute.connect(ac.destination);
    return m;
  }
  const hearNow = (w) => api('hear', { audio: w.audio, seconds: w.seconds, hints: S.leads.slice(0, 60).map((l) => l.name).filter((n) => n && !/\d/.test(n)) }).catch((e) => ({ missed: true }));
  // He started talking: go quiet right away. If it turns out to be a cough or a truck, carry on where it stopped.
  function heardStart() {
    S.userOn = true; // nothing is said over him, even if an answer is ready
    if (S.talking) { S.held = true; player.pause(); if (window.speechSynthesis && speechSynthesis.speaking) hush(); }
    if (!S.busy) liveState('hear');
  }
  function resumeTalk() { S.userOn = false; if (S.held) { S.held = false; if (S.talking) { liveState(S.busy ? 'think' : 'speak'); player.play().catch(() => hush()); return; } } if (!S.busy) liveState('listen'); }
  let hearing = Promise.resolve();
  // Little words while it is talking ("yeah", "okay") mean go on: it picks up where it stopped.
  const GO_ON = /^((mm+[- ]?hmm*|m+h+m+|uh[- ]?huh|yeah|yep|yes|okay|ok|right|sure|i see|got it|gotcha|exactly|true|cool|nice)[,.! ]*){1,3}$/i;
  function heardSpeech(w) {
    if (!w) return resumeTalk();
    if (!S.busy && !S.held) liveState('think');
    hearing = hearing.then(async () => {
      let t = ''; const r = await w;
      if (r.off) { S.userOn = false; S.hearOff = Date.now() + 10 * 60e3; closeMic(); hush(); if (S.live) { toast('Switched to your phone’s own listening'); liveListen(); } return; }
      if (r.missed) toast('I missed that, say it again'); else t = (r.text || '').trim();
      if (!S.live) return;
      if (!t || ((S.held || S.busy) && GO_ON.test(t))) return resumeTalk();
      S.userOn = false;
      if (S.held || S.talking || S.busy) { S.held = false; hush(); }
      if (GOODBYE.test(t)) { if (S.panel) closePanel(); return stopLive('Okay, stopped listening'); }
      t = ((S.carry || '') + ' ' + t).trim(); S.carry = '';
      if (UNFINISHED.test(t)) { S.carry = t; const box = document.getElementById('say'); if (box) box.value = t; if (!S.busy) liveState('listen'); return; }
      if (S.busy) { S.next = ((S.next || '') + ' ' + t).trim(); return; } // said more while it was thinking
      setTimeout(() => ask(t, true), 0);
    });
  }
  function closeMic() { if (M) { M.close(); M = null; } S.held = false; S.userOn = false; S.carry = ''; }
  // Reads a reply aloud. Resolves when it has finished, or was cut off by hush().
  function say(text, first) {
    const parts = speechParts(text), srcs = [];
    const get = (i) => { if (i < parts.length && !srcs[i]) srcs[i] = i === 0 && first && first.text === parts[0] ? Promise.resolve(first.src) : voiceSrc(parts[i]); return srcs[i]; };
    return sayFrom(async (i) => { if (i >= parts.length) return null; const src = await get(i); get(i + 1); return { say: parts[i], src }; });
  }
  // Plays pieces one after the other; the next one may still be on its way. Gives back what he really heard.
  async function sayFrom(piece) {
    if (!S.speak) return { heard: '', cut: false };
    hush(); S.held = false;
    let cut = false, stopPart = null, wake, heard = ''; const cutWait = new Promise((r) => { wake = r; });
    const cutAll = () => { cut = true; wake(null); if (stopPart) stopPart(); };
    endSpeech = cutAll;
    for (let i = 0; !cut; i++) {
      const p = await Promise.race([piece(i), cutWait]); if (cut || !p) break;
      while (S.userOn && !cut) await Promise.race([new Promise((r) => setTimeout(r, 60)), cutWait]); // he is talking: wait
      if (cut) break;
      S.filling = !!p.filler;
      if (!S.talking) { S.talking = true; if (S.live) liveState('speak'); }
      await new Promise((done) => {
        let guard = 0;
        const end = () => { clearTimeout(guard); stopPart = null; player.onended = player.onerror = null; done(); };
        stopPart = end; guard = setTimeout(end, 90e3);
        const phone = () => {
          if (!window.speechSynthesis) return end();
          const u = new SpeechSynthesisUtterance(p.say.replace(/https?:\/\/\S+/g, 'the link').replace(/[*_#`]/g, '')); const v = phoneVoice();
          if (v) u.voice = v; u.lang = v ? v.lang : 'en-CA'; u.onend = u.onerror = end; speechSynthesis.speak(u);
        };
        if (!p.src) return phone();
        player.onended = end; player.onerror = phone; player.src = p.src; if (S.held) return; player.play().catch(() => { if (stopPart === end && !S.held) phone(); });
      });
      S.filling = false; if (!p.filler) heard += ' ' + p.say;
    }
    if (endSpeech === cutAll) { endSpeech = null; S.talking = false; S.filling = false; }
    return { heard: heard.trim(), cut };
  }
  // On a call the answer arrives in pieces, already spoken, while the rest is still being written.
  async function talkStream(payload, onPiece) {
    const res = await fetch('/api/crm-talk', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + S.token }, body: JSON.stringify(payload) });
    if (!res.ok || !res.body) throw new Error('talk ' + res.status);
    const rd = res.body.getReader(), dec = new TextDecoder(); let buf = '', out = null;
    for (;;) {
      const { done, value } = await rd.read(); if (value) buf += dec.decode(value, { stream: true });
      let i; while ((i = buf.indexOf('\n')) >= 0) { const o = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (o.say) onPiece(o); else if (o.end) out = o.end; else if (o.error) throw new Error(o.error); }
      if (done) break;
    }
    if (!out) throw new Error('The answer stopped halfway');
    return out;
  }

  // ---------- hands-free conversation: it listens, answers out loud, then listens again ----------
  const LIVE_TEXT = { listen: 'Listening… just talk', think: 'Thinking…', speak: 'Speaking', hear: 'I hear you…' };
  const askPage = () => (location.hash || '').startsWith('#/ask');
  const onAsk = () => askPage() || !!S.panel; // the conversation is on screen
  // The assistant opens over the page he is on: the lead stays open behind it, untouched.
  function panelBody() {
    let p = document.getElementById('askpanel');
    if (!p) {
      p = document.createElement('div'); p.id = 'askpanel'; p.innerHTML = '<div class="aphead"><b></b><button id="apHide" aria-label="Hide">Hide ▾</button></div><div class="apbody"></div>'; document.body.appendChild(p);
      p.querySelector('#apHide').onclick = closePanel;
    }
    const [, view, id] = (location.hash || '').split('/'), l = view === 'lead' && lead(id);
    p.querySelector('b').textContent = l ? '🎙️ ' + (l.name || 'This job') : '🎙️ Assistant';
    return p.querySelector('.apbody');
  }
  function closePanel() { S.panel = false; const p = document.getElementById('askpanel'); if (p) p.remove(); drawBar(); }
  function openPanel() { S.needTap = false; if (!askPage()) S.panel = true; viewAssistant(); drawBar(); }
  function talk() { openPanel(); if (!S.live && !S.busy) startLive(); }
  // The conversation goes with him to every page: a small call bar sits above the tabs.
  function refreshAsk() { if (onAsk()) viewAssistant(); drawBar(); }
  function drawBar() {
    let bar = document.getElementById('livebar'); const show = S.live && !onAsk();
    document.body.classList.toggle('in-call', !!show);
    if (!show) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement('div'); bar.id = 'livebar'; bar.innerHTML = '<button id="lbOpen"><i></i><span></span></button><button id="lbEnd">Hang up</button>'; document.body.appendChild(bar);
      bar.querySelector('#lbOpen').onclick = openPanel; bar.querySelector('#lbEnd').onclick = () => stopLive();
    }
    bar.className = S.liveState || ''; bar.querySelector('span').textContent = S.needTap ? 'Tap here to check and send' : { listen: 'Listening…', hear: 'I hear you…', think: 'Thinking…', speak: 'Speaking' }[S.liveState] || 'On a call';
  }
  function liveState(st) {
    S.liveState = st; drawBar(); const el = document.getElementById('live'); if (el) el.textContent = (LIVE_TEXT[st] || '') + (st === 'speak' ? (M ? '. Just talk to cut in' : '. Tap the button to cut in') : '');
    const mic = document.getElementById('mic'); if (mic) { mic.className = 'micbtn on ' + st; mic.textContent = st === 'speak' ? '✋' : '■'; }
  }
  async function startLive() {
    if (!Rec && !navigator.mediaDevices) return toast('Use the mic on your keyboard to talk');
    if (S.busy) return;
    hush(); S.live = true; S.speak = true; S.quiet = 0; S.next = '';
    try { S.ac = S.ac || new (window.AudioContext || window.webkitAudioContext)(); S.ac.resume(); } catch (e) {}
    player.src = SILENCE; player.play().catch(() => {});
    try { S.wake = await navigator.wakeLock.request('screen'); } catch (e) {}
    refreshAsk();
    // Wake everything up while he takes a breath, so the first answer is quick too.
    fetch('/api/crm-talk', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + S.token }, body: '{"warm":true}' }).catch(() => {});
    if (!S.fill) { S.fill = { quick: [], long: [] }; (async () => { for (const [k, t] of [['quick', 'Okay.'], ['long', 'One second.'], ['quick', 'Right.'], ['quick', 'Alright.'], ['quick', 'Hmm.'], ['quick', 'Got you.'], ['long', 'Almost there.']]) { const src = await voiceSrc(t); if (!src) { if (!S.fill.quick.length) S.fill = null; return; } S.fill[k].push({ say: t, src }); } })(); }
    if (S.ac && navigator.mediaDevices && !(S.hearOff > Date.now())) {
      try {
        const [m, ok] = await Promise.all([openMic(heardStart, heardSpeech), S.hearOk || api('hear', { check: true }).then((r) => !r.off).catch(() => false)]);
        if (ok && S.live) { S.hearOk = true; M = m; m.idle = 0; m.buf = null; } else { m.close(); if (!ok) S.hearOff = Date.now() + 10 * 60e3; }
      } catch (e) { if (e && e.name === 'NotAllowedError') return stopLive('Allow the microphone for this app'); }
    }
    if (S.live) liveListen();
  }
  function stopLive(msg) {
    if (!S.live) return;
    S.live = false; S.liveState = ''; closeMic();
    if (S.rec) { const r = S.rec; S.rec = null; r.onend = r.onresult = r.onerror = null; try { r.abort(); } catch (e) {} }
    hush(); if (S.wake) { S.wake.release().catch(() => {}); S.wake = null; }
    if (msg) toast(msg);
    refreshAsk();
  }
  const GOODBYE = /^((ok(ay)?|alright|all right|yeah|thanks?( you)?|perfect|great|cool)[,.! ]+)*(stop( listening)?|that'?(s| will be| ll be) (all|it)( for now)?|(good ?)?bye([, ]+(good ?)?bye)*|we'?re done|i'?m done|hang up|(close|end|stop|finish) (the |this |our )?(conversation|call|chat))( now| please)?[.! ]*$/i;
  // Stopped on "and", "um", "for the"...: he is still thinking, so keep listening.
  const UNFINISHED = /\b(and|or|but|so|because|um+|uh+|like|the|a|an|to|for|with|at|on|in|of|is|my|his|her|their)$/i;
  function liveListen(carry) {
    carry = typeof carry === 'string' ? carry : '';
    if (!S.live || S.busy || S.rec) return;
    if (M) { if (S.ac.state !== 'running') S.ac.resume(); return liveState(M.buf ? 'hear' : 'listen'); }
    if (!Rec) return stopLive('Use the mic on your keyboard to talk');
    liveState('listen');
    const r = new Rec(); S.rec = r; r.lang = 'en-CA'; r.interimResults = true; r.continuous = false;
    let heard = '';
    r.onresult = (e) => { heard = ''; for (const res of e.results) heard += res[0].transcript; const box = document.getElementById('say'); if (box) box.value = (carry + ' ' + heard).trim(); };
    r.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { S.rec = null; stopLive('Allow the microphone for this app'); } };
    r.onend = () => {
      if (S.rec !== r) return; S.rec = null; if (!S.live) return;
      const t = (carry + ' ' + heard.trim()).trim();
      if (heard.trim() && UNFINISHED.test(t)) return liveListen(t);
      if (!t) { if (++S.quiet >= 8) return stopLive('Stopped listening. Tap the mic to talk again'); return setTimeout(liveListen, 250); }
      S.quiet = 0; if (GOODBYE.test(t)) { if (S.panel) closePanel(); return stopLive('Okay, stopped listening'); }
      ask(t, true);
    };
    try { r.start(); } catch (e) { S.rec = null; setTimeout(() => liveListen(carry), 600); }
  }
  function bubble(m, i) {
    if (m.role === 'user') return `<div class="bub me">${(m.photos || []).map((k) => S.pics && S.pics[k] ? `<img class="bpic" src="${S.pics[k]}" alt="Photo you sent">` : '<div>📷 Photo</div>').join('')}${esc(m.text)}</div>`;
    const cards = (m.pending || []).map((p, j) => p.done ? `<div class="pcard done">✓ ${p.done === 'sent' ? 'Sent to' : 'Cancelled:'} ${esc(p.who || p.to)}</div>` :
      `<div class="pcard"><div class="small muted">To <b>${esc(p.who || p.to)}</b> · ${esc(p.kind === 'onway' ? 'text to ' + p.to : route(p).to)}</div><textarea class="in" rows="4" data-pb="${i}-${j}" ${p.kind === 'onway' ? 'readonly' : ''}>${esc(p.body)}</textarea>${p.kind === 'onway' ? '' : routeNote(route(p)).replace('data-via=', `data-pv="${i}-${j}" data-via=`)}
       <div class="btns"><button class="btn" data-psend="${i}-${j}">${p.kind === 'onway' ? 'Send' : route(p).btn}</button><button class="btn ghost" data-pcancel="${i}-${j}">Cancel</button></div></div>`).join('');
    const docs = (m.docs || []).map((d) => `<a class="btn ghost small-btn" href="${esc(d.link)}" target="_blank" rel="noopener">📄 Open ${d.type} ${esc(d.id)} (${money(d.total)})</a>`).join(' ');
    return `<div class="bub bot">${esc(m.text)}${docs ? '<div class="btns">' + docs + '</div>' : ''}</div>${cards}`;
  }
  function viewAssistant() {
    const tips = isCrew() ? ["What's my next job?", "We're on our way, 20 minutes", "We're here", "There's a problem with this job", "We're finished"] : ["What's on tomorrow?", 'Book Sarah for Tuesday at 9', 'Quote Sarah $2,400 for the basement and garage', 'Job done for Sarah, send the invoice', 'Text Tom we are 20 minutes away', 'Who do I need to follow up with?'];
    const html = `
      <div id="chat" class="chat">${S.chat.length ? S.chat.map(bubble).join('') : `<div class="empty">Tap the mic and talk, like:<br><br>${tips.map((t) => `<button class="chip" data-tip="${esc(t)}">${esc(t)}</button>`).join(' ')}</div>`}
      ${S.busy ? '<div class="bub bot typing">Working on it…</div>' : ''}</div>
      ${S.live ? `<div class="live"><span id="live">${LIVE_TEXT[S.liveState] || ''}</span><button class="linkbtn" id="liveEnd">End conversation</button></div>` : ''}
      <div class="composer">${isCrew() ? '' : '<button class="btn ghost" data-go="#/walk" data-newwalk title="Video estimate" style="padding:12px">🎥</button>'}<label class="btn ghost" title="Send a photo or screenshot" style="padding:12px">📷<input type="file" accept="image/*" multiple id="apic" hidden></label><button class="micbtn ${S.live ? 'on ' + (S.liveState || '') : ''}" id="mic" aria-label="${S.live ? 'Stop or cut in' : 'Start talking'}">${S.live ? (S.liveState === 'speak' ? '✋' : '■') : '🎙️'}</button>
        <textarea class="in grow" id="say" rows="1" placeholder="${Rec ? 'Tap the mic or type…' : 'Type, or use your keyboard mic…'}"></textarea><button class="btn" id="go">➤</button></div>
      <div class="row small muted" style="justify-content:space-between;margin-top:6px"><label><input type="checkbox" id="spk" ${S.speak ? 'checked' : ''}> Read replies out loud</label>${S.chat.length ? '<button class="linkbtn" id="clr">New conversation</button>' : ''}</div>
    `;
    const root = S.panel ? panelBody() : $app; const typed = document.getElementById('say') ? document.getElementById('say').value : '';
    if (S.panel) root.innerHTML = html; else shell('Assistant', html, { tab: 'ask' });
    const box = document.getElementById('say'), chat = document.getElementById('chat');
    if (typed && !S.busy) box.value = typed;
    if (S.panel) root.scrollTop = root.scrollHeight; else { chat.scrollTop = chat.scrollHeight; window.scrollTo(0, document.body.scrollHeight); }
    document.getElementById('go').onclick = () => ask(box.value);
    const pic = document.getElementById('apic');
    pic.onclick = () => { S.picking = Date.now(); };
    pic.addEventListener('cancel', () => { S.picking = 0; if (S.live) liveListen(); });
    pic.onchange = () => sendPhotos([...pic.files], box.value);
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(box.value); } });
    document.getElementById('spk').onchange = (e) => { S.speak = e.target.checked; if (!S.speak) hush(); };
    const clr = document.getElementById('clr'); if (clr) clr.onclick = () => { S.chat = []; saveChat(); viewAssistant(); };
    root.querySelectorAll('[data-tip]').forEach((b) => b.onclick = () => { box.value = b.dataset.tip; box.focus(); });
    document.getElementById('mic').onclick = () => { if (!S.live) return startLive(); if (S.liveState === 'speak') return hush(); stopLive(); };
    const le = document.getElementById('liveEnd'); if (le) le.onclick = () => stopLive();
    root.querySelectorAll('[data-psend]').forEach((b) => b.onclick = async () => {
      const [i, j] = b.dataset.psend.split('-').map(Number); const p = S.chat[i].pending[j];
      b.disabled = true; const via = p.kind === 'onway' ? 'sms' : route(p).via;
      try { if (p.kind === 'onway') await api('crewUpdate', { leadId: p.leadId, kind: 'onway', minutes: p.minutes }); else await api('sendSms', { ...p, via, body: root.querySelector(`[data-pb="${i}-${j}"]`).value }); p.done = 'sent'; saveChat(); toast(via === 'whatsapp' ? 'Sent on WhatsApp ✓' : 'Text sent ✓'); load(true).catch(() => {}); viewAssistant(); }
      catch (err) { toast(err.message); b.disabled = false; }
    });
    root.querySelectorAll('[data-pv]').forEach((b) => b.onclick = () => { const [i, j] = b.dataset.pv.split('-').map(Number), p = S.chat[i].pending[j]; p.body = root.querySelector(`[data-pb="${i}-${j}"]`).value; p.via = b.dataset.via; saveChat(); viewAssistant(); });
    root.querySelectorAll('[data-pcancel]').forEach((b) => b.onclick = () => { const [i, j] = b.dataset.pcancel.split('-').map(Number); S.chat[i].pending[j].done = 'cancelled'; saveChat(); viewAssistant(); });
  }
  function listen(box, onDone) {
    if (S.live) stopLive(); // one user of the microphone at a time
    if (!Rec) return toast('Use the mic on your keyboard to talk');
    if (S.rec) { S.rec.stop(); return; }
    hush();
    const r = new Rec(); S.rec = r; r.lang = 'en-CA'; r.interimResults = true; r.continuous = false;
    let finalText = '';
    r.onerror = (e) => { if (e.error === 'not-allowed') toast('Allow the microphone for this app'); };
    const base = onDone ? box.value.trim() : '';
    r.onresult = (e) => { let t = ''; for (const res of e.results) { t += res[0].transcript; if (res.isFinal) finalText = t; } box.value = (base ? base + ' ' : '') + t; };
    r.onend = () => { S.rec = null; S.listening = false; const t = (onDone ? box.value : (finalText || box.value)).trim(); if (onDone) { onDone(t); const m = document.getElementById('wmic'); if (m) { m.classList.remove('on'); m.textContent = '🎙️'; } return; } if (t) ask(t, true); else viewAssistant(); };
    S.listening = true; r.start();
    const mic = document.getElementById(onDone ? 'wmic' : 'mic'); if (mic) { mic.classList.add('on'); mic.textContent = '■'; }
  }
  // Photos or screenshots for the assistant: big enough to read the text in a screenshot.
  async function askPhoto(file) {
    const img = new Image(); img.src = URL.createObjectURL(file); await once(img, 'load');
    const k = Math.min(1, 1568 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(img.src); return c.toDataURL('image/jpeg', 0.8);
  }
  async function sendPhotos(files, text) {
    S.picking = 0; if (!files.length) return;
    if (S.busy) { toast('One second, still working on the last one'); return; }
    hush(); toast('Sending the photo…');
    const keys = []; S.pics = S.pics || {};
    try { for (const f of files.slice(0, 4)) { const data = await askPhoto(f); const r = await api('askPhoto', { data }); keys.push(r.key); S.pics[r.key] = data; } }
    catch (err) { toast('That photo did not go through: ' + err.message); if (S.live) liveListen(); return; }
    ask(String(text || '').trim() || (keys.length > 1 ? 'Here are some photos.' : 'Here is a photo.'), true, keys);
  }
  async function ask(text, spoken, photos) {
    text = String(text || '').trim(); if (!text || S.busy) return;
    hush();
    S.chat.push({ role: 'user', text, ...(photos && photos.length ? { photos } : {}) }); S.busy = true; if (S.live) S.liveState = 'think'; S.needTap = false; saveChat(); refreshAsk();
    if (S.rec) { const r = S.rec; S.rec = null; try { r.abort(); } catch (e) {} }
    const live = S.live, note = (m) => (m.unheard ? '\n[The user did not hear this reply. Include what matters from it in your next one.]' : m.cutAt ? `\n[He cut in after hearing: "${m.cutAt}"]` : '');
    const payload = { history: S.chat.map((m) => ({ role: m.role, text: m.text + note(m), photos: m.photos })), page: onAsk() && S.jobPage && Date.now() - S.jobPage.at < 20 * 60e3 ? S.jobPage.hash : location.hash };
    const q = []; let ended = false, ring = () => {}, speaking = null, r = null, msg;
    const push = (p) => { q.push(p); ring(); };
    if (live) speaking = sayFrom(async (i) => { while (q.length <= i && !ended) await new Promise((ok) => { ring = ok; }); return q[i] || null; });
    // A quick word right away, like a person would, instead of dead air. A long look-up gets a second one.
    const fill = (list) => { const l = (S.fill || {})[list] || []; if (live && S.busy && !S.next && !S.userOn && l.length && !q.some((p) => !p.filler)) push({ ...l[(S.fillN = (S.fillN || 0) + 1) % l.length], filler: true }); };
    const wait = setTimeout(() => fill('quick'), 600), wait2 = setTimeout(() => fill('long'), 5000);
    try {
      if (live) { try { r = await talkStream(payload, push); } catch (e) { if (q.some((p) => !p.filler)) throw e; } }
      if (!r) { r = await api('assistant', { ...payload, voice: !!(live && !(S.voiceOff > Date.now())) }); if (live) speechParts(r.reply).forEach((t, i) => push({ say: t, src: i === 0 && r.first && r.first.text === t ? r.first.src : '' })); }
      msg = { role: 'assistant', text: r.reply, pending: r.pending || [], docs: r.docs || [] }; S.needTap = !!(r.pending || []).length && !onAsk();
      if (r.changed && (r.changed.leads || r.changed.partners) || (r.docs || []).length) load(true).catch(() => {});
    } catch (err) { msg = { role: 'assistant', text: 'Sorry: ' + err.message }; if (live) push({ say: 'Sorry, that did not work. Try again.', src: '' }); }
    S.chat.push(msg); clearTimeout(wait); clearTimeout(wait2); ended = true; ring();
    S.busy = false; if (S.live && !S.talking && !S.userOn) S.liveState = 'speak'; saveChat(); refreshAsk();
    const spokeEnd = (o) => { if (o && o.cut && S.live) { if (o.heard) msg.cutAt = o.heard.slice(-300); else msg.unheard = true; saveChat(); } };
    // He said more before the answer was finished: that goes next, and the thread is kept.
    if (S.live && S.next) { hush(); spokeEnd(await speaking); const more = S.next; S.next = ''; return ask(more, true); }
    if (live) spokeEnd(await speaking); else if (msg.text && (S.live || onAsk())) await say(msg.text);
    if (S.live) liveListen();
  }

  // ---------- video walkthrough estimate ----------
  const once = (el, ev) => new Promise((res, rej) => { const ok = () => { cleanup(); res(); }; const bad = () => { cleanup(); rej(new Error('This video format could not be read on this phone.')); }; const cleanup = () => { el.removeEventListener(ev, ok); el.removeEventListener('error', bad); }; el.addEventListener(ev, ok); el.addEventListener('error', bad); });
  function toJpeg(src, w, h) { const max = 1024, k = Math.min(1, max / Math.max(w, h)); const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.66); }
  // One picture about every 3 seconds, so a longer video gets more pictures.
  const WALK_MAX = 60, mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const within = (p, ms, msg) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(msg)), ms))]);
  async function framesFromVideo(file, onStep) {
    const url = URL.createObjectURL(file); const v = document.createElement('video');
    try {
      v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto'; v.src = url;
      await within(once(v, 'loadedmetadata'), 20000, 'This video took too long to open.');
      try { await within(v.play(), 3000, ''); v.pause(); } catch (e) {}
      const dur = v.duration && isFinite(v.duration) ? v.duration : 30, n = Math.min(30, Math.max(6, Math.ceil(dur / 3))), out = [];
      for (let i = 0; i < n; i++) {
        const t = Math.max(0, Math.min(dur - 0.1, dur * (i + 0.5) / n));
        try {
          const seen = once(v, 'seeked'); v.currentTime = t; await within(seen, 8000, 'slow'); await new Promise((r) => setTimeout(r, 60));
          if (v.videoWidth) out.push({ src: toJpeg(v, v.videoWidth, v.videoHeight), t });
        } catch (e) { if (e.message !== 'slow') throw e; }
        if (onStep) onStep(i + 1, n);
      }
      if (!out.length) throw new Error('No pictures could be read from this video.');
      return { frames: out, seconds: Math.round(dur) };
    } finally { URL.revokeObjectURL(url); }
  }
  // Every video keeps a fair share of the pictures when there are more than the AI can take at once.
  function walkPick(clips) {
    const total = clips.reduce((s, c) => s + c.frames.length, 0), k = Math.min(1, WALK_MAX / Math.max(1, total)); let vid = 0; const out = [];
    const quota = clips.map((c) => Math.max(1, Math.floor(c.frames.length * k)));
    while (quota.reduce((a, b) => a + b, 0) > WALK_MAX) quota[quota.indexOf(Math.max(...quota))]--;
    const want = Math.min(WALK_MAX, total); // hand out what rounding left over
    for (let i = 0, left = want - quota.reduce((x, y) => x + y, 0); left > 0 && i < 500; i++) { const c = i % clips.length; if (quota[c] < clips[c].frames.length) { quota[c]++; left--; } }
    const videos = clips.filter((c) => !c.photos).length;
    clips.forEach((c, ci) => { if (!c.photos) vid++; const q = quota[ci];
      for (let i = 0; i < q; i++) { const f = c.frames[Math.floor((i + 0.5) * c.frames.length / q)]; out.push({ src: f.src, label: c.photos ? 'photo' : `video ${vid} of ${videos}, at ${mmss(f.t)}` }); } });
    return out;
  }
  async function sendWalk(W, body, onStep) {
    const pick = walkPick(W.clips), parts = [[]]; let size = 0;
    for (const p of pick) { if (size + p.src.length > 3e6 && parts[parts.length - 1].length) { parts.push([]); size = 0; } parts[parts.length - 1].push(p.src); size += p.src.length; }
    const up = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
    for (let i = 0; i < parts.length; i++) { onStep(`Sending pictures… ${i + 1} of ${parts.length}`); try { await api('walkFrames', { up, part: i, frames: parts[i] }); } catch (e) { await api('walkFrames', { up, part: i, frames: parts[i] }); } }
    onStep(`Looking at all ${pick.length} pictures… (up to a minute)`);
    return api('walkthrough', { ...body, up, parts: parts.length, labels: pick.map((p) => p.label) });
  }
  async function frameFromPhoto(file) { const img = new Image(); img.src = URL.createObjectURL(file); await once(img, 'load'); const d = toJpeg(img, img.naturalWidth, img.naturalHeight); URL.revokeObjectURL(img.src); return d; }
  const WALK_CHECKS = ['Filmed every room/area, inside closets and corners', 'Customer showed what STAYS (marked or set aside)', 'Stairs, elevator, door widths, carry distance to the truck', 'Where the truck and trailer can park', 'Heavy items: concrete, soil, appliances, pianos, hot tub', 'Asked about paint, chemicals, propane, anything hazardous', 'Timing: when they need it done, deadlines (closing, move-out)', 'Who decides and who will be home on the day'];
  // Ticking is not enough for these: the AI needs the answer.
  const WALK_ASK = { 1: 'What stays? e.g. bricks by the wall, two bikes', 2: 'e.g. 5 steps, gate 40 inches wide', 3: 'e.g. truck in the lane, bin on the driveway', 6: 'e.g. first week of January', 7: 'e.g. the owner decides, the son will be home' };
  const walkChecklist = (W) => WALK_CHECKS.map((c, i) => ((W.checks || {})[i] ? '✓ ' : '✗ ') + c + ((W.ans || {})[i] ? ': ' + W.ans[i] : '')).join('; ');
  function viewWalk() {
    const qs = new URLSearchParams((location.hash.split('?')[1] || ''));
    const W = S.walk || (S.walk = { leadId: qs.get('lead') || '', clips: [], notes: '', result: null, busy: '' });
    if (qs.get('lead') && W.leadId !== qs.get('lead') && !W.clips.length) W.leadId = qs.get('lead');
    const l = lead(W.leadId), nFr = W.clips.reduce((s, c) => s + c.frames.length, 0); let vno = 0;
    const opts = '<option value="">— choose customer —</option><option value="__new">+ New customer</option>' + S.leads.filter((x) => isOpen(x) || x.id === W.leadId).map((x) => `<option value="${x.id}" ${x.id === W.leadId ? 'selected' : ''}>${esc(x.name)}${x.town ? ' · ' + esc(x.town) : ''}</option>`).join('');
    const r = W.result;
    shell('Photo or video estimate', `
      <label class="f">Customer</label><select class="in" id="wlead">${opts}</select>
      <div id="newc" style="display:${W.leadId === '__new' ? 'block' : 'none'}"><div class="two"><div><label class="f">Name</label><input class="in" id="nc_name" data-nc="name" value="${esc((W.nc || {}).name)}"></div><div><label class="f">Phone</label><input class="in" id="nc_phone" data-nc="phone" type="tel" value="${esc((W.nc || {}).phone)}"></div></div><label class="f">Address</label><input class="in" id="nc_addr" data-nc="addr" value="${esc((W.nc || {}).addr)}"></div>
      <div id="wprev" style="margin-top:12px"></div>
      <h2>1 · Photos or video</h2>
      <div class="muted small">Meta glasses: open the Meta AI app → import the video to your phone's gallery, then pick it here. Phone videos and photos work too. Pick as many videos as you need: short ones for each area work best. The video stays on your phone; only still frames are sent.</div>
      ${l && (l.photos || []).some((p) => /\.jpg$/.test(p.key)) && !W.clips.some((c) => c.photos) ? `<div class="btns"><button class="btn full" type="button" id="wlead_pics">📷 Use ${esc(first(l.name))}’s photos (${Math.min(20, l.photos.filter((p) => /\.jpg$/.test(p.key)).length)})</button></div>` : ''}<div class="btns"><label class="btn dark">🎥 ${W.clips.some((c) => !c.photos) ? 'Add more videos' : 'Choose videos'}<input type="file" accept="video/*" multiple id="wvid" hidden></label><label class="btn ghost">📷 Add photos<input type="file" accept="image/*" multiple id="wpic" hidden></label>${nFr ? '<button class="btn ghost" id="wclear">Clear all</button>' : ''}</div>
      ${W.busy ? `<div class="card muted" id="wbusy">${esc(W.busy)}</div>` : ''}
      ${W.clips.map((c, i) => { if (!c.photos) vno++; return `<div class="clip"><div class="row"><b class="grow">${c.photos ? 'Photos' : 'Video ' + vno + ' · ' + mmss(c.sec)} <span class="muted small">${c.frames.length} picture${c.frames.length === 1 ? '' : 's'}</span></b><button class="linkbtn" type="button" data-rmclip="${i}">Remove</button></div><div class="thumbs strip">${c.frames.map((f) => `<img src="${f.src}" alt="">`).join('')}</div></div>`; }).join('')}
      ${nFr ? `<div class="muted small">${nFr > WALK_MAX ? `${nFr} pictures. The AI looks at ${WALK_MAX} of them, spread evenly over every video.` : `${nFr} pictures ready. The AI looks at all of them.`}</div>` : ''}
      <h2>2 · Make sure you covered</h2>
      <div class="card checklist">${WALK_CHECKS.map((c, i) => `<label class="ck ${(W.checks || {})[i] ? 'done' : ''}"><input type="checkbox" data-wc="${i}" ${(W.checks || {})[i] ? 'checked' : ''} hidden><span class="box">${(W.checks || {})[i] ? '✓' : ''}</span><span class="grow">${c}</span></label>${WALK_ASK[i] ? `<input class="in ans" data-wa="${i}" ${(W.checks || {})[i] ? '' : 'hidden'} placeholder="${WALK_ASK[i]}" value="${esc((W.ans || {})[i] || '')}">` : ''}`).join('')}</div>
      <h2>3 · Notes</h2>
      <div class="composer" style="position:static;padding:0"><button class="micbtn" id="wmic" aria-label="Talk">🎙️</button><textarea class="in grow" id="wnotes" rows="3" placeholder="What the customer said: what goes, what stays, stairs, parking, timing, anything the camera missed">${esc(W.notes)}</textarea></div>
      ${walkExtras(W)}
      <div class="btns"><button class="btn full" id="wgo" ${nFr < 1 || W.busy ? 'disabled' : ''}>⚡ Get estimate</button></div>
      ${r ? walkResult(r, l) : ''}
    `, { tab: 'leads', back: true });
    const sel = document.getElementById('wlead');
    sel.onchange = () => { W.leadId = sel.value; W.result = null; viewWalk(); };
    const notes = document.getElementById('wnotes'); notes.oninput = () => { W.notes = notes.value; };
    $app.querySelectorAll('[data-wc]').forEach((cb) => cb.onchange = () => { W.checks = W.checks || {}; W.checks[cb.dataset.wc] = cb.checked; const row = cb.closest('.ck'); row.classList.toggle('done', cb.checked); row.querySelector('.box').textContent = cb.checked ? '✓' : ''; const a = $app.querySelector(`[data-wa="${cb.dataset.wc}"]`); if (a) { a.hidden = !cb.checked; if (cb.checked && !a.value) a.focus(); } });
    $app.querySelectorAll('[data-wa]').forEach((i) => i.oninput = () => { W.ans = W.ans || {}; W.ans[i.dataset.wa] = i.value; });
    $app.querySelectorAll('[data-nc]').forEach((i) => i.oninput = () => { W.nc = W.nc || {}; W.nc[i.dataset.nc] = i.value; });
    document.getElementById('wmic').onclick = () => listen(notes, (t) => { W.notes = t; });
    const clr = document.getElementById('wclear'); if (clr) clr.onclick = () => { W.clips = []; W.result = null; viewWalk(); };
    const busy = (t) => { W.busy = t; const c = document.getElementById('wbusy'); if (c) c.textContent = t; };
    $app.querySelectorAll('[data-rmclip]').forEach((b) => b.onclick = () => { W.clips.splice(+b.dataset.rmclip, 1); W.result = null; viewWalk(); });
    document.getElementById('wvid').onchange = async (e) => {
      const files = [...e.target.files]; if (!files.length) return;
      W.notes = notes.value; W.busy = 'Reading videos…'; viewWalk(); const bad = [];
      for (let k = 0; k < files.length; k++) {
        const at = files.length > 1 ? `video ${k + 1} of ${files.length}` : 'video';
        try { const out = await framesFromVideo(files[k], (i, n) => busy(`Reading ${at}… ${Math.round(i / n * 100)}%`)); W.clips.push({ sec: out.seconds, frames: out.frames }); }
        catch (err) { bad.push(files.length > 1 ? 'Video ' + (k + 1) : err.message); }
      }
      W.busy = ''; W.result = null; if ((location.hash || '').startsWith('#/walk')) viewWalk();
      if (bad.length) toast(files.length > 1 ? bad.join(', ') + ' could not be read. The others are in.' : bad[0]);
    };
    const lp = document.getElementById('wlead_pics'); if (lp) lp.onclick = async () => {
      const keys = l.photos.filter((p) => /\.jpg$/.test(p.key)).slice(-20).map((p) => p.key); W.notes = notes.value; W.busy = 'Getting the photos…'; viewWalk();
      const ph = { photos: true, frames: [] };
      for (const key of keys) { try { const r = await api('media', { key }); const bits = [r.src]; for (let i = 1; i < (r.parts || 1); i++) bits.push((await api('media', { key, part: i })).src); ph.frames.push({ src: await frameFromPhoto(new Blob(bits.map((b) => Uint8Array.from(atob(b.split(',')[1]), (c) => c.charCodeAt(0))), { type: 'image/jpeg' })), t: 0 }); } catch (err) {} }
      if (ph.frames.length) W.clips.push(ph); else toast('Those photos could not be opened.');
      W.busy = ''; W.result = null; if ((location.hash || '').startsWith('#/walk')) viewWalk();
    };
    document.getElementById('wpic').onchange = async (e) => {
      const files = [...e.target.files].slice(0, 30); if (!files.length) return;
      W.notes = notes.value; W.busy = 'Adding photos…'; viewWalk();
      let ph = W.clips.find((c) => c.photos); if (!ph) { ph = { photos: true, frames: [] }; W.clips.push(ph); }
      for (const f of files) { try { ph.frames.push({ src: await frameFromPhoto(f), t: 0 }); } catch (err) {} }
      if (!ph.frames.length) W.clips.splice(W.clips.indexOf(ph), 1);
      W.busy = ''; W.result = null; viewWalk();
    };
    // An estimate made earlier can be opened again without the videos, with today's rules and rates.
    const prev = document.getElementById('wprev');
    if (prev && l && !W.result) api('walks', { leadId: l.id }).then((r) => {
      const last = (r.walks || [])[0]; if (!last || !document.getElementById('wprev') || W.result) return;
      prev.innerHTML = `<button class="btn ghost full" type="button">↩ Open the last estimate (${new Date(last.created).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}, $${Number(last.price.subtotal).toLocaleString('en-CA')})</button>`;
      prev.querySelector('button').onclick = async () => { try { const o = await api('walkPrice', { walkId: last.id, extras: last.extras || {} }); W.result = o.walk; W.x = { ...(o.walk.extras || {}) }; W.notes = W.notes || o.walk.notes || ''; viewWalk(); const h = document.getElementById('west'); if (h) h.scrollIntoView(); } catch (e) { toast(e.message); } };
    }).catch(() => {});
    W.x = W.x || {};
    $app.querySelectorAll('[data-x]').forEach((i) => i.oninput = () => { W.x[i.dataset.x] = i.value; });
    document.getElementById('wx').ontoggle = (e) => { W.xOpen = e.target.open; };
    const wai = document.getElementById('wai'); if (wai) wai.onclick = () => { ['heavy', 'heavyUnit', 'bins', 'binPrice', 'bobcatHours', 'bobcatRate', 'excavatorHours', 'excavatorRate', 'loads'].forEach((k) => { delete W.x[k]; }); document.getElementById('wre').click(); };
    const re = document.getElementById('wre'); if (re) re.onclick = async () => {
      re.disabled = true; W.notes = notes.value;
      try { const out = await api('walkPrice', { walkId: W.result.id, extras: W.x }); W.result = out.walk; W.xOpen = true; const y = window.scrollY; viewWalk(); window.scrollTo(0, y); toast('New price: $' + out.walk.price.subtotal.toLocaleString('en-CA')); }
      catch (err) { toast(err.message); re.disabled = false; }
    };
    document.getElementById('wgo').onclick = async () => {
      W.notes = notes.value;
      try {
        if (W.leadId === '__new') {
          const name = document.getElementById('nc_name').value.trim(); if (!name) return toast('Add the customer name');
          const x = await api('saveLead', { lead: { name, phone: document.getElementById('nc_phone').value, address: document.getElementById('nc_addr').value, source: 'Site visit / walkthrough', status: 'Contacted' } });
          upsert(S.leads, x.lead); W.leadId = x.lead.id;
        }
        const missed = W.clips.every((c) => c.photos) ? [] : WALK_CHECKS.map((c, i) => !(W.checks || {})[i] ? c : i === 1 && !(W.ans || {})[1] ? 'You ticked what STAYS, but did not say what it is' : '').filter(Boolean);
        if (missed.length && !confirm(`Not covered yet:\n• ${missed.join('\n• ')}\n\nGet the estimate anyway?`)) return;
        W.busy = 'Sending pictures…'; viewWalk();
        const out = await sendWalk(W, { leadId: W.leadId, notes: W.notes, extras: W.x, checklist: walkChecklist(W) }, busy);
        W.result = out.walk; W.busy = ''; load(true).catch(() => {}); viewWalk();
        say(`About ${Math.round(out.walk.read.cubic_yards)} cubic yards. ${out.walk.price.bigJob ? `This is a big job: ${out.walk.price.bigJob.reasons.join(', ')}. ${out.walk.price.bigJob.unpriced.length ? `${out.walk.price.subtotal} dollars covers the labour and hauling only. You still need to add ${out.walk.price.bigJob.unpriced.length} extra${out.walk.price.bigJob.unpriced.length > 1 ? 's' : ''}.` : `Suggested price ${out.walk.price.subtotal} dollars before HST.`}` : `Suggested price ${out.walk.price.subtotal} dollars before HST.`}`);
      } catch (err) { W.busy = ''; toast(err.message); viewWalk(); }
    };
    if (r) bindWalkResult(r, l);
  }
  // Heavy material, machines, bins, truckloads. Blank = the AI decides; a number here always wins.
  function walkExtras(W) {
    const x = W.x || (W.x = {}), e = S.settings.estimator || {}, rd = (W.result || {}).read || {};
    const ai = (v, u) => v ? `AI: ${v}${u || ''}` : '0'; const hrs = (t) => (rd.equipment || []).filter((q) => q.type === t).reduce((s, q) => s + (+q.hours || 0), 0);
    const inp = (k, ph) => `<input class="in" inputmode="decimal" data-x="${k}" value="${esc(x[k] || '')}" placeholder="${esc(ph)}">`;
    const rate = (v) => v ? '$' + v : 'Price?';
    return `<details class="fold xtra" ${W.xOpen ? 'open' : ''} id="wx"><summary>🧱 Change the brick, bobcat or bin numbers (optional)</summary><div class="card">
      <div class="small" style="margin-bottom:4px"><b>You don’t need to fill this in.</b> The AI works out the tonnes, the bins and the machine time from your videos. Type a number only if you know better.</div>
      <label class="f">Concrete, brick or soil</label><div class="two"><div>${inp('heavy', ai(rd.heavy_tonnes, ' t'))}</div><div><select class="in" data-x="heavyUnit"><option value="tonnes">tonnes</option><option value="yards" ${x.heavyUnit === 'yards' ? 'selected' : ''}>cubic yards</option></select></div></div>
      <label class="f">Bobcat: hours × $ per hour</label><div class="two"><div>${inp('bobcatHours', ai(hrs('bobcat'), ' h'))}</div><div>${inp('bobcatRate', rate(e.bobcatPerHour))}</div></div>
      <label class="f">Excavator: hours × $ per hour</label><div class="two"><div>${inp('excavatorHours', ai(hrs('excavator'), ' h'))}</div><div>${inp('excavatorRate', rate(e.excavatorPerHour))}</div></div>
      <label class="f">Bins: how many × $ each</label><div class="two"><div>${inp('bins', ai(rd.bins))}</div><div>${inp('binPrice', rate(e.binEach))}</div></div>
      <div class="two"><div><label class="f">Trailer loads</label>${inp('loads', rd.cubic_yards ? 'AI: ' + (Math.ceil(rd.cubic_yards / (e.trailerYards || 16.5) * 10) / 10) : 'AI decides')}</div><div><label class="f">Camper / trailer removal $</label>${inp('vehiclePrice', rate(e.vehicleRemoval))}</div></div>
      <div class="muted small">Type 0 for none.</div>${W.result && ['heavy', 'bins', 'binPrice', 'bobcatHours', 'bobcatRate', 'excavatorHours', 'excavatorRate', 'loads'].some((k) => String(x[k] || '').trim()) ? '<div class="btns"><button class="btn ghost full" id="wai" type="button">↺ Use the AI’s numbers instead</button></div>' : ''}
      ${W.result ? '<div class="btns"><button class="btn dark full" id="wre">↻ Update the price</button></div>' : ''}</div></details>`;
  }
  // Brick and concrete: what the AI saw, pile by pile, and how it got to the tonnes.
  function walkHeavy(rd, x) {
    const t = +rd.heavy_tonnes || 0, piles = (rd.heavy || []).filter((h) => h && +h.tonnes > 0), mine = String(x.heavy || '').trim();
    if (!t && !piles.length) return '';
    const sum = piles.length ? Math.round(piles.reduce((s, h) => s + +h.tonnes, 0) * 10) / 10 : t, range = +rd.heavy_high > +rd.heavy_low ? ` (could be ${+rd.heavy_low} to ${+rd.heavy_high})` : '';
    return `<div class="heavybox"><b>🧱 AI’s guess: about ${sum} tonnes${range}</b>${piles.map((h) => `<div class="row small"><span class="grow">${esc(h.what)}, ${esc(h.where || '')}<br><span class="muted">${esc(h.how || '')}</span></span><b>${+h.tonnes} t</b></div>`).join('')}${mine ? `<div class="small overdue">You typed ${esc(mine)} ${x.heavyUnit === 'yards' ? 'cubic yards' : 'tonnes'}, so your number is used.</div>` : ''}</div>`;
  }
  // What the load is made of, what it weighs, and if the trailer can carry it.
  const tonLb = (t) => `${t} t (${(Math.round(t * 22.046) * 100).toLocaleString('en-CA')} lb)`;
  function walkLoad(d) {
    const cap = +(S.settings.estimator || {}).trailerTonnes || 3.27, pct = Math.round((d.tonnes - (d.binTonnes || 0)) / cap * 100);
    return `<div class="heavybox"><b>⚖️ About ${tonLb(d.tonnes)}</b><div class="small">${d.trips > 1 ? `🚚 ${d.trips} trailer trips` : d.trips === 1 ? `🚚 Fits in one trip, ${pct}% of the weight limit` : ''}${d.bins ? `${d.trips ? ' + ' : ''}🗑️ ${d.bins} bin${d.bins > 1 ? 's' : ''}` : ''}</div>${d.rows.map((m) => `<div class="row small"><span class="grow"><b>${esc(m.name)}</b>${m.where ? ', ' + esc(m.where) : ''}<br><span class="muted">${esc(m.how)}</span></span><span style="text-align:right"><b>${m.yards} yd</b><br>${Math.round(m.tonnes * 10) / 10 || 0.1} t</span></div>`).join('')}<div class="muted small">A rough guess from the pictures. You check it before it goes out.</div></div>`;
  }
  function walkResult(w, l) {
    const rd = w.read, p = w.price;
    const list = (arr) => (arr || []).map((x) => `<li>${esc(typeof x === 'string' ? x : `${x.quantity > 1 ? x.quantity + ' × ' : ''}${x.label}`)}</li>`).join('');
    const big = p.bigJob;
    const cam = p.lines.some((x) => x.key === 'vehicle' && x.needsPrice);
    return `<h2 id="west">4 · Estimate</h2>
      ${big ? `<div class="card issue"><div class="title">⚠️ Big job, not a truck-load price</div><div>${esc(big.reasons.join(' · '))}</div>${big.unpriced.length ? `<div style="margin-top:6px"><b>Not in the price yet:</b> ${esc(big.unpriced.join('; '))}. Put a price on the line below.</div>` : ''}</div>` : ''}
      <div class="card"><div class="title">$${p.subtotal.toLocaleString('en-CA')} <span class="muted small">before HST · ${esc(p.confidence)} confidence</span></div>
        <p class="small" style="margin:6px 0">${esc(rd.summary_for_owner || '')}</p>
        ${p.load ? walkLoad(p.load) : walkHeavy(rd, w.extras || {})}${(p.notes || []).map((t) => `<p class="small muted" style="margin:6px 0">ℹ️ ${esc(t)}</p>`).join('')}<dl class="kv"><dt>Job</dt><dd>${esc(rd.job_type || '')}</dd><dt>Volume</dt><dd>~${Math.round(rd.cubic_yards)} cu yd${rd.heavy_tonnes ? ' + ' + rd.heavy_tonnes + ' t heavy' : ''}</dd><dt>Crew</dt><dd>${esc(rd.crew_size)} people · ~${esc(rd.onsite_hours)} h on site</dd><dt>Access</dt><dd>${rd.stairs_flights ? rd.stairs_flights + ' flight(s) of stairs' : 'No stairs'}${rd.long_carry ? ', long carry' : ''}</dd></dl>
        ${(rd.hazards || []).length ? `<div class="overdue small" style="margin-top:8px">⚠️ ${esc(rd.hazards.join(', '))}</div>` : ''}
        ${(rd.missing || []).length ? `<details class="more"><summary>Confirm before sending (${rd.missing.length})</summary><ul class="small">${list(rd.missing)}</ul></details>` : ''}
        <details class="more"><summary>Items seen (${(rd.items || []).length})</summary><ul class="small">${list(rd.items)}</ul></details></div>
      <label class="f">How the price adds up (only you see this)</label>
      <div id="wrows">${p.lines.map((it, i) => `<div class="itemrow ${it.needsPrice ? 'need' : ''}" data-row="${i}" data-key="${esc(it.key || '')}"><input class="in" data-k="desc" value="${esc(it.desc)}"><input class="in qty" data-k="qty" inputmode="decimal" value="${esc(it.qty)}"><input class="in price" data-k="price" inputmode="decimal" value="${it.needsPrice ? '' : esc(it.price)}" ${it.needsPrice ? 'placeholder="Price?"' : ''}><span></span></div>`).join('')}</div>
      <div class="muted small" id="wtot"></div>
      ${cam ? '<div class="muted small">No price on the camper: it stays off the quote, and the quote says it is not included.</div>' : ''}
      ${walkSide(w)}
      <h2>5 · What the customer sees</h2>
      <label class="f">One line on the quote</label><input class="in" id="wline" value="${esc(custLine(w, l))}">
      <label class="ck" style="border:0"><input type="checkbox" id="wall" hidden><span class="box"></span><span class="grow">Show the customer every line instead</span></label>
      <div class="card" id="wsee"></div>
      <label class="f">Deposit %</label><input class="in" id="wdep" inputmode="decimal" style="max-width:120px" value="${big ? 50 : esc(S.settings.depositPct || 30)}">
      <label class="f">Scope on the quote</label><textarea class="in" id="wscope" rows="5">${esc(rd.scope_for_quote || '')}</textarea>
      <div class="btns"><button class="btn full" id="wsend" ${l ? '' : 'disabled'}>📄 Create quote & text ${esc(l ? first(l.name) : 'customer')}</button>
        <button class="btn dark full" id="wsendinv" ${l ? '' : 'disabled'}>🧾 Create invoice & text ${esc(l ? first(l.name) : 'customer')}</button>
        <button class="btn ghost" id="wask">🎙️ Talk it over with the assistant</button>
        ${l ? `<button class="btn ghost" data-go="#/lead/${l.id}">Open lead</button>` : ''}</div>
      <div class="muted small">Suggested from your estimating rates (⚙️ → Estimating rates). Check the price before sending.</div>`;
  }
  const JOBNAME = { 'hoarding cleanout': 'Property cleanup', other: 'Property cleanup', 'light demolition': 'Light demolition and removal' };
  const custLine = (w, l) => { const j = String(w.read.job_type || 'other').toLowerCase(), n = JOBNAME[j] || j[0].toUpperCase() + j.slice(1), a = l && (l.address || l.town); return `${n}${a ? ' at ' + a : ''}: labour, equipment, loading, haul-away and disposal`; };
  // His side of the job: what it costs him and what he keeps. Never sent to a customer.
  // Garbage bins and dumping, budgeted at the highest prices around.
  function dumpBudget(rd, e) {
    const y = +rd.cubic_yards || 0, t = Math.round(y * (e.junkTonnePerYard || 0.15) * 10) / 10;
    if (y < 25) return { cost: Math.round(t * (e.dumpPerTonne || 190)), how: `about ${t} t to the dump in your trailer, at $${e.dumpPerTonne || 190} a tonne` };
    const n = Math.ceil(y / 40), over = Math.max(0, Math.round((t - n * (e.mixBinTonnes || 3.5)) * 10) / 10);
    return { cost: Math.round(n * (e.mixBinCost || 750) + over * (e.extraTonne || 155)), how: `${n} × 40-yard bin at $${e.mixBinCost || 750}, about ${t} t${over ? `, ${over} t over at $${e.extraTonne || 155}` : ''}` };
  }
  function walkSide(w) {
    const rd = w.read, x = w.extras || {}, e = S.settings.estimator || {}, line = (k) => { const q = w.price.lines.find((v) => v.key === k); return q ? q.qty * q.price : 0; }, dump = dumpBudget(w.price.read || rd, e), nb = (w.price.lines.find((v) => v.key === 'bins') || {}).qty || 0;
    if (w.price.load) { dump.cost = w.price.load.dump; dump.how = `about ${Math.round((w.price.load.tonnes - (w.price.load.binTonnes || 0)) * 10) / 10} t to the dump in your trailer, at $${e.dumpPerTonne || 190} a tonne`; }
    const f = (k, label, v, hint) => `<div><label class="f">${label}</label><input class="in" inputmode="decimal" data-c="${k}" value="${esc(x[k] !== undefined && x[k] !== '' ? x[k] : v)}">${hint ? `<div class="muted small">${esc(hint)}</div>` : ''}</div>`;
    return `<h2>What you keep</h2><div class="card" id="wside"><div class="two">${f('cPeople', 'People', rd.crew_size || 2)}${f('cDays', 'Days', w.price.load ? Math.max(0.25, Math.ceil(((+rd.onsite_hours || 2) + 1.5) / 9 * 4) / 4) : Math.max(1, Math.ceil((+rd.onsite_hours || 4) / 9)), w.price.load ? 'part of a day, with driving' : '')}</div>
      <div class="two">${f('cPay', 'Pay per person per day $', e.crewDayPay || 350)}${f('cMach', 'Bobcat / machine $', line('bobcat') + line('excavator') || 0)}</div>
      ${f('cBins', 'Brick bins cost you $', nb * (e.binCost || 750), nb ? `${nb} × $${e.binCost || 750}, dumping included` : 'none needed')}
      ${f('cMix', 'Garbage bins and dumping $', dump.cost, dump.how)}
      <div class="two">${f('cDump', 'Gas, trailer, other $', '')}${f('cKeep', 'Profit you want %', e.keepPct || 30)}</div>
      <div id="wkeep" style="margin-top:10px"></div><div class="muted small">Only you see this. Bins use the highest price we found, so you have room. Change the days to compare one day with two.</div></div>`;
  }
  function bindWalkResult(w, l) {
    const n = (v) => parseFloat(String(v).replace(/[^0-9.]/g, '')) || 0;
    const rows = () => [...$app.querySelectorAll('#wrows .itemrow')].map((r) => ({ key: r.dataset.key, desc: r.querySelector('[data-k=desc]').value, qty: n(r.querySelector('[data-k=qty]').value) || 1, price: n(r.querySelector('[data-k=price]').value) }));
    const tot = () => { const s = rows().reduce((a, it) => a + it.qty * it.price, 0); const h = S.settings.hstNumber ? +S.settings.hstRate || 13 : 0; document.getElementById('wtot').textContent = `Subtotal ${money(s)}${h ? ` · with HST $${(s * (1 + h / 100)).toFixed(2)}` : ''} · deposit ${n(document.getElementById('wdep').value)}% = ${money(s * (1 + h / 100) * (n(document.getElementById('wdep').value)) / 100)}`; };
    // The customer gets one price for the whole job. A camper or vehicle is a separate line, or left out if it has no price.
    const all = document.getElementById('wall');
    const custItems = () => {
      const rs = rows().filter((r) => r.desc && r.price);
      if (all.checked) return rs.map(({ desc, qty, price }) => ({ desc, qty, price }));
      const own = rs.filter((r) => r.key === 'vehicle'), rest = rs.filter((r) => r.key !== 'vehicle'), sum = Math.round(rest.reduce((s, r) => s + r.qty * r.price, 0) * 100) / 100;
      return [...(sum ? [{ desc: document.getElementById('wline').value.trim() || custLine(w, l), qty: 1, price: sum }] : []), ...own.map(({ desc, qty, price }) => ({ desc, qty, price }))];
    };
    const leftOut = () => rows().filter((r) => r.key === 'vehicle' && r.desc && !r.price).map((r) => r.desc.replace(/^Remove\s+/i, ''));
    const scope = () => { const t = document.getElementById('wscope').value.trim(), o = leftOut().filter((v) => !t.toLowerCase().includes(v.toLowerCase())); return t + (o.length ? `\nNot included: ${o.join(', ')}. We can price ${o.length > 1 ? 'them' : 'it'} separately.` : ''); };
    const see = () => {
      document.getElementById('wsee').innerHTML = custItems().map((i) => `<div class="row" style="padding:4px 0"><span class="grow">${esc(i.desc)}</span><b>${money(i.qty * i.price)}</b></div>`).join('') + (leftOut().length ? `<div class="muted small">Not included: ${esc(leftOut().join(', '))}</div>` : '');
      const c = (k) => n((document.querySelector(`[data-c="${k}"]`) || {}).value), rs = rows(), tl = rs.reduce((s, r) => s + r.qty * r.price, 0), people = c('cPeople'), days = c('cDays');
      const wages = people * days * c('cPay'), cost = wages + c('cBins') + c('cMix') + c('cMach') + c('cDump'), safe = cost * 1.1, keep = tl - safe;
      const pct = Math.min(80, c('cKeep')), goal = Math.ceil(safe / (1 - pct / 100) / 50) * 50;
      const extra = rs.filter((r) => ['bins', 'bobcat', 'excavator', 'vehicle'].includes(r.key)).reduce((s, r) => s + r.qty * r.price, 0), labour = people * days * 8 * ((S.settings.estimator || {}).labourPerHour || 75);
      const el = document.getElementById('wkeep'); if (el) el.innerHTML = `<div class="row"><span class="grow">Your costs, with 10% to be safe</span><b>${money(safe)}</b></div><div class="row"><span class="grow"><b>You keep, before tax</b></span><b class="${keep <= 0 ? 'overdue' : ''}" style="font-size:20px">${keep < 0 ? '-' : ''}${money(Math.abs(keep)) || '$0'}</b></div>${goal > tl + 25 ? `<div class="small" style="margin-top:8px">To keep ${pct}%, charge <b>${money(goal)}</b>.</div><button class="btn ghost full" type="button" id="wgoal" style="margin-top:6px">Use ${money(goal)}</button>` : `<div class="small" style="margin-top:8px">That is ${tl ? Math.round(keep / tl * 100) : 0}% of the price ✓</div>`}${tl - extra < labour ? `<div class="overdue small">Price looks low: ${people} people for ${days} day${days === 1 ? '' : 's'} at your hourly rate is ${money(labour)} for the labour alone.</div>` : ''}`;
      const g = document.getElementById('wgoal'); if (g) g.onclick = () => { const v = $app.querySelector('[data-key=volume] [data-k=price]'); if (!v) return; v.value = Math.round((n(v.value) + goal - tl) * 100) / 100; see(); tot(); toast('Price is now ' + money(goal) + ' before HST'); };
    };
    $app.querySelectorAll('[data-c]').forEach((i) => { i.oninput = () => { S.walk.x[i.dataset.c] = i.value; see(); }; });
    all.onchange = () => { const b = all.closest('.ck'); b.classList.toggle('done', all.checked); b.querySelector('.box').textContent = all.checked ? '✓' : ''; document.getElementById('wline').disabled = all.checked; see(); };
    document.getElementById('wline').addEventListener('input', see); $app.querySelector('#wrows').addEventListener('input', see); see();
    tot(); $app.querySelector('#wrows').addEventListener('input', tot); document.getElementById('wdep').addEventListener('input', tot);
    document.getElementById('wask').onclick = () => {
      S.chat.push({ role: 'user', text: `I just did a video walkthrough${l ? ' for ' + l.name + ' (lead ' + l.id + ')' : ''}. The read: ${w.read.summary_for_owner} About ${Math.round(w.read.cubic_yards)} cu yd, ${w.read.crew_size} crew, ${w.read.onsite_hours} h. Suggested lines: ${rows().map((r) => r.desc + ' $' + r.qty * r.price).join('; ')}. Help me finalize the price and quote.` });
      saveChat(); go('#/ask'); ask(S.chat.pop().text);
    };
    const sendAs = (type, btn) => { if (btn && l) btn.onclick = async () => {
      const open = [...$app.querySelectorAll('#wrows .itemrow.need')].filter((r) => r.dataset.key !== 'vehicle' && r.querySelector('[data-k=desc]').value.trim() && !n(r.querySelector('[data-k=price]').value));
      if (open.length) { open[0].querySelector('[data-k=price]').focus(); return toast('Put a price on: ' + open[0].querySelector('[data-k=desc]').value); }
      const items = custItems();
      if (!items.length) return toast('Add a price');
      btn.disabled = true;
      try {
        const r = await api('saveDoc', { doc: { type, leadId: l.id, items, ...(type === 'quote' ? { depositPct: document.getElementById('wdep').value } : {}), notes: scope() } });
        upsert(S.docs, r.doc);
        api('saveLead', { lead: { id: l.id, quote: String(r.doc.subtotal), ...(['New', 'Contacted'].includes(l.status) ? { status: 'Quoted', followUp: addDays(today(), 1) } : {}) } }).then((x) => upsert(S.leads, x.lead)).catch(() => {});
        confirmSend({ to: l.phone, who: l.name, leadId: l.id, purpose: type, body: type === 'invoice' ? `Hi ${first(l.name)}, it’s GTA Junk and Property Cleanout. Here is your invoice for ${money(r.doc.total)}${r.doc.tax ? ' including HST' : ''}: ${r.doc.url}` : `Hi ${first(l.name)}, thanks for walking us through the job. Your fixed price is ${money(r.doc.total)}${r.doc.tax ? ' including HST' : ' plus HST'}, all-in: labour, loading, haul-away and disposal. A ${r.doc.depositPct}% deposit locks in your date. Review and accept here: ${r.doc.url}` }, () => { S.walk = null; go('#/doc/' + r.doc.id); });
      } catch (err) { toast(err.message); }
      btn.disabled = false;
    }; };
    sendAs('quote', document.getElementById('wsend')); sendAs('invoice', document.getElementById('wsendinv'));
  }

  // ---------- quotes & invoices ----------
  function docsFor(l) { return S.docs.filter((d) => d.leadId === l.id); }
  const docBiz = (d) => d.kind === 'move' ? 'GTA Heavy Item Helper (by GTA Junk)' : BIZ;
  function viewDoc(id) {
    const qs = new URLSearchParams((location.hash.split('?')[1] || ''));
    const isNew = id && id.startsWith('new');
    const l0 = isNew ? lead(qs.get('lead')) : null;
    let d = isNew ? { type: qs.get('type') === 'invoice' ? 'invoice' : 'quote', leadId: l0 ? l0.id : '', items: [], discount: 0, paid: 0, notes: '' } : S.docs.find((x) => x.id === id);
    if (!d) return go('#/leads');
    if (isNew && d.type === 'invoice' && l0) {
      const q = S.docs.find((x) => x.leadId === l0.id && x.type === 'quote' && x.status !== 'Void');
      if (q) { d.items = q.items.filter((x) => !x.optional || x.optional === 'yes').map((x) => ({ ...x })); d.discount = q.discount || 0; d.notes = q.notes || ''; }
      if (l0.depositPaid) d.paid = l0.depositPaid;
      else if (l0.price || l0.quote) d.items = [{ desc: l0.job || 'Junk removal and cleanout', qty: 1, price: parseFloat(String(l0.price || l0.quote).replace(/[^0-9.]/g, '')) || 0 }];
    }
    if (isNew && d.type === 'quote' && l0 && !d.items.length) d.items = [{ desc: l0.job || 'Junk removal and cleanout', qty: 1, price: parseFloat(String(l0.quote).replace(/[^0-9.]/g, '')) || '' }];
    if (!d.items.length) d.items = [{ desc: '', qty: 1, price: '' }];
    const l = lead(d.leadId) || l0 || {};
    const hst = S.settings.hstNumber ? +S.settings.hstRate || 13 : 0;
    const rowHtml = (it, i) => `<div class="itemrow" data-row="${i}"><input class="in" placeholder="Description" value="${esc(it.desc)}" data-k="desc"><input class="in qty" inputmode="decimal" value="${esc(it.qty)}" data-k="qty"><input class="in price" inputmode="decimal" placeholder="$" value="${esc(it.price)}" data-k="price"><button class="linkbtn" data-delrow="${i}">✕</button>${d.type === 'quote' ? `<label class="small" style="grid-column:1/-1;display:flex;gap:8px;align-items:center;margin-bottom:6px"><input type="checkbox" data-k="opt" data-v="${esc(it.optional || '')}" ${it.optional ? 'checked' : ''}> Optional extra: the customer picks yes or no${it.optional === 'yes' ? ' (said yes)' : it.optional === 'no' ? ' (said no)' : ''}</label>` : ''}</div>`;
    shell(`${d.type === 'quote' ? 'Quote' : 'Invoice'} ${isNew ? '' : d.id}`, `
      <div class="card"><div class="title">${esc(l.name || d.customerName || '')}</div><div class="muted small">${esc([l.phone, l.address, l.town].filter(Boolean).join(' · '))}</div>${isNew ? '' : `<div class="small" style="margin-top:6px"><span class="pill">${esc(d.status)}</span> ${d.viewedAt ? '· viewed by customer' : ''} ${d.acceptedAt ? '· accepted ' + fmtDay(d.acceptedAt.slice(0, 10)) : ''}</div>`}</div>
      ${d.auto && d.status === 'Draft' ? '<div class="card"><b>They said yes. This is ready for you.</b><div class="small">Check the price, add the job day, save, then send it.</div></div>' : ''}
      ${d.type === 'quote' ? `<label class="f">Job day (goes on the agreement)</label><input class="in" type="date" id="dday" value="${esc(d.jobDate || '')}">` : ''}
      ${true ? `<label class="f">What kind of job? (sets the logo and the terms)</label><select class="in" id="dkind"><option value="">Taking things away or a cleanout</option><option value="move" ${(isNew ? l0 && PB.docKind(l0, S.docs) : d.kind) === 'move' ? 'selected' : ''}>Moving a heavy item</option></select>` : ''}
      <label class="f">Line items (before HST)</label><div id="rows">${d.items.map(rowHtml).join('')}</div>
      <button class="linkbtn" id="addrow">+ Add line</button>
      <div class="two"><div><label class="f">Discount ($)</label><input class="in" id="disc" inputmode="decimal" value="${esc(d.discount || '')}"></div>${d.type === 'invoice' ? `<div><label class="f">Already paid / deposit ($)</label><input class="in" id="paid" inputmode="decimal" value="${esc(d.paid || '')}"></div>` : `<div><label class="f">Deposit %</label><input class="in" id="dpct" inputmode="decimal" value="${esc(d.depositPct == null ? S.settings.depositPct || 30 : d.depositPct)}"></div>`}</div>
      <label class="f">${d.type === 'quote' ? 'Scope — what\'s included, access, exclusions' : 'Notes'}</label><textarea class="in" id="dnotes">${esc(d.notes || '')}</textarea>
      <div class="card totals" id="tot"></div>
      ${!S.settings.hstNumber ? '<div class="muted small">No HST number in Settings, so HST is not added. Add it under ⚙️ → Business settings once you are registered.</div>' : ''}
      <div class="btns"><button class="btn full" id="dsave">${isNew ? 'Create ' + d.type : 'Save changes'}</button></div>
      ${isNew ? '' : `<h2>Send</h2><div class="btns">
        <button class="btn dark" id="dtext">💬 Text link to customer</button>
        <a class="btn ghost" href="${esc(d.url)}" target="_blank" rel="noopener">👁 Open</a>
        <button class="btn ghost" id="dcopy">🔗 Copy link</button>
        ${l.email ? `<a class="btn ghost" href="mailto:${esc(l.email)}?subject=${encodeURIComponent((d.type === 'quote' ? 'Your quote ' : 'Invoice ') + d.id + ' – ' + docBiz(d))}&body=${encodeURIComponent('Hi ' + first(l.name) + ',\n\n' + (d.type === 'quote' ? 'Here is your written quote' : 'Thank you for choosing us. Here is your invoice') + ': ' + d.url + '\n\n' + S.me.name + '\n' + docBiz(d) + '\n(416) 659-5401')}">✉️ Email</a>` : ''}
        ${d.type === 'invoice' && d.status !== 'Paid' ? '<button class="btn ghost" id="dpaid">💵 Mark paid in full</button>' : ''}
        ${d.type === 'quote' && l.id ? `<button class="btn ghost" data-go="#/doc/new?lead=${l.id}&type=invoice">🧾 Make invoice from this</button>` : ''}
        <button class="btn ghost" id="dvoid">Void</button></div>`}
    `, { tab: 'leads', back: true });
    const readItems = () => [...$app.querySelectorAll('.itemrow')].map((r) => { const o = r.querySelector('[data-k=opt]'); return { desc: r.querySelector('[data-k=desc]').value, qty: r.querySelector('[data-k=qty]').value, price: r.querySelector('[data-k=price]').value, ...(o && o.checked ? { optional: o.dataset.v || 'ask' } : {}) }; });
    const n = (v) => parseFloat(String(v).replace(/[^0-9.]/g, '')) || 0;
    const calc = () => {
      const items = readItems().filter((it) => !it.optional || it.optional === 'yes'); const sub = items.reduce((s, it) => s + (n(it.qty) || 1) * n(it.price), 0);
      const disc = n(document.getElementById('disc').value); const tax = Math.round((sub - disc) * hst) / 100; const tot = sub - disc + tax;
      const paid = d.type === 'invoice' ? n((document.getElementById('paid') || {}).value) : 0;
      const dep = d.type === 'quote' ? tot * n((document.getElementById('dpct') || {}).value) / 100 : 0;
      document.getElementById('tot').innerHTML = `<dl class="kv"><dt>Subtotal</dt><dd>${money(sub)}</dd>${disc ? `<dt>Discount</dt><dd>−${money(disc)}</dd>` : ''}${hst ? `<dt>HST ${hst}%</dt><dd>$${tax.toFixed(2)}</dd>` : ''}<dt><b>Total</b></dt><dd><b>$${tot.toFixed(2)}</b></dd>${d.type === 'quote' ? `<dt>Deposit ${n((document.getElementById('dpct') || {}).value)}%</dt><dd>$${dep.toFixed(2)}</dd>` : ''}${paid ? `<dt>Paid</dt><dd>−$${paid.toFixed(2)}</dd><dt><b>Balance</b></dt><dd><b>$${(tot - paid).toFixed(2)}</b></dd>` : ''}</dl>`;
    };
    const main = $app.querySelector('main'); calc(); main.addEventListener('input', calc);
    document.getElementById('addrow').onclick = () => { const items = readItems(); items.push({ desc: '', qty: 1, price: '' }); document.getElementById('rows').innerHTML = items.map(rowHtml).join(''); calc(); };
    main.addEventListener('click', (e) => { const b = e.target.closest('[data-delrow]'); if (!b) return; const items = readItems(); items.splice(+b.dataset.delrow, 1); if (!items.length) items.push({ desc: '', qty: 1, price: '' }); document.getElementById('rows').innerHTML = items.map(rowHtml).join(''); calc(); });
    const save = async (extra = {}) => {
      const items = readItems().filter((it) => it.desc || n(it.price)).map((it) => ({ desc: it.desc, qty: n(it.qty) || 1, price: n(it.price), ...(it.optional ? { optional: it.optional } : {}) }));
      if (!items.length) { toast('Add at least one line with a price'); return null; }
      const r = await api('saveDoc', { doc: { id: isNew ? undefined : d.id, type: d.type, leadId: d.leadId, items, discount: n(document.getElementById('disc').value), paid: d.type === 'invoice' ? n((document.getElementById('paid') || {}).value) : 0, notes: document.getElementById('dnotes').value, ...(d.type === 'quote' ? { depositPct: document.getElementById('dpct').value, jobDate: document.getElementById('dday').value } : {}), kind: document.getElementById('dkind').value, ...extra } });
      upsert(S.docs, r.doc);
      if (l.id) {
        const patch = d.type === 'quote' ? { quote: String(r.doc.subtotal - (r.doc.discount || 0)), ...(['New', 'Contacted'].includes(l.status) ? { status: 'Quoted', followUp: l.followUp || addDays(today(), 2) } : {}) } : { price: String(r.doc.subtotal - (r.doc.discount || 0)), ...(l.status !== 'Done' ? { status: 'Done' } : {}) };
        api('saveLead', { lead: { id: l.id, ...patch } }).then((x) => upsert(S.leads, x.lead)).catch(() => {});
      }
      return r.doc;
    };
    document.getElementById('dsave').onclick = async (e) => { e.target.disabled = true; try { const doc = await save(); if (doc) { toast('Saved ✓'); go('#/doc/' + doc.id, isNew); } } catch (err) { toast(err.message); } e.target.disabled = false; };
    if (isNew) return;
    document.getElementById('dtext').onclick = () => d.auto && d.status === 'Draft' && !d.jobDate ? toast('Add the job day and save first') : confirmSend({ to: l.phone || d.customerPhone, who: l.name || d.customerName, leadId: l.id, purpose: d.type,
      body: d.type === 'quote' ? `Hi ${first(l.name)}, here's your written quote from ${docBiz(d)}: ${money(d.total)}${d.tax ? ' including HST' : ''}. You can review and accept it here: ${d.url}${d.deposit ? ` A ${d.depositPct}% deposit ($${(+d.deposit).toFixed(2)}) secures your spot.` : ''}` : `Hi ${first(l.name)}, thank you for choosing ${docBiz(d)}! Here's your invoice for ${money(d.balance)}: ${d.url}` }, () => load(true).then(() => viewDoc(d.id)).catch(() => {}));
    document.getElementById('dcopy').onclick = () => { navigator.clipboard.writeText(d.url).then(() => toast('Link copied')).catch(() => toast(d.url)); };
    const dp = document.getElementById('dpaid'); if (dp) dp.onclick = async () => { if (!confirm(`Mark ${d.id} paid in full (${money(d.total)})?`)) return; const doc = await save({ paid: d.total, status: 'Paid' }); if (doc) { toast('Marked paid'); viewDoc(doc.id); } };
    document.getElementById('dvoid').onclick = async () => { if (!confirm('Void this ' + d.type + '? The customer link will stop working.')) return; const doc = await save({ status: 'Void' }); if (doc) { toast('Voided'); viewDoc(doc.id); } };
  }

  const LOG = { onway: '🚚 On the way', arrived: '📍 Arrived', done: '✓ Finished', problem: '⚠️ Problem', note: '📝' };
  const jobLog = (l) => (l.crewLog || []).length ? l.crewLog.map((x) => `<div class="note"><div class="meta">${esc(x.by || '')} · ${new Date(x.at).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}</div><p>${LOG[x.kind] || ''}${x.text ? (x.kind === 'note' ? ' ' : ': ') + esc(x.text) : ''}</p></div>`).join('') : '<div class="muted small" style="margin-top:8px">No job notes yet.</div>';
  const talkHere = () => talk();
  function leadFacts(l) {
    const addr = [l.address, l.town].filter(Boolean).join(', ');
    const whenLine = l.visitDate && l.visitDate >= today() && l.status !== 'Booked' ? '🔎 Site visit ' + fmtDay(l.visitDate) + (l.visitTime ? ', ' + clock(l.visitTime) : '') : l.jobDate ? '🚚 ' + fmtDay(l.jobDate) + (l.jobTime ? ', ' + clock(l.jobTime) : '') : '';
    const amount = money(l.price || l.quote);
    return `${whenLine ? `<span>${whenLine}</span>` : ''}<span>${addr ? '📍 ' + esc(addr) : '📍 <b class="overdue">No address yet</b>'}</span>${amount ? `<span>💵 ${amount}</span>` : ''}${l.crew ? `<span>👷 ${esc(l.crew)}</span>` : ''}`;
  }
  function viewLead(id) {
    const isNew = id === 'new';
    const l = isNew ? { id: '', name: '', phone: '', status: 'New', notes: [], links: [], source: 'Added by ' + S.me.name } : lead(id);
    if (!l) return go('#/leads');
    if (!isNew && l.unread) { S.freshMsg = l.id; l.unread = false; api('markRead', { id: l.id }).catch(() => {}); }
    const ph = e164(l.phone);
    const cps = l.biz === 'cps';
    const addr = [l.address, l.town].filter(Boolean).join(', ');
    const partnerOpts = '<option value="">— none —</option>' + S.partners.map((p) => `<option value="${p.id}" ${l.partnerId === p.id ? 'selected' : ''}>${esc(p.name || p.company)}${p.company && p.name ? ' (' + esc(p.company) + ')' : ''}</option>`).join('');
    const crewOpts = '<option value="">—</option>' + S.users.map((u) => `<option ${l.crew === u.name ? 'selected' : ''}>${esc(u.name)}</option>`).join('') + (l.crew && !S.users.some((u) => u.name === l.crew) ? `<option selected>${esc(l.crew)}</option>` : '');
    const tpl = (key, label) => `<a class="btn ghost" href="${smsHref(l.phone, T[key](l))}" data-tpl="${key}">${label}</a>`;
    const f = (name, label, type = 'text', extra = '') => `<label class="f">${label}</label><input class="in" name="${name}" type="${type}" value="${esc(l[name] || '')}" ${extra}>`;
    // Four tabs, one thing at a time. The page opens where the work is: a new message opens Messages.
    const hasMsg = !isNew && S.freshMsg === l.id; S.freshMsg = null;
    S.leadTab = S.leadTab && S.leadTab.id === l.id ? S.leadTab : { id: l.id, tab: hasMsg ? 'msg' : 'job' };
    const tabNow = S.leadTab.tab, nDocs = isNew || cps ? 0 : docsFor(l).length, nPh = (l.photos || []).length;
    const pane = (k, html) => `<section class="pane" data-pane="${k}" ${tabNow === k ? '' : 'hidden'}>${html}</section>`;
    const formHtml = `
      <form id="lf">
        <label class="f">Status</label>
        <div class="seg" id="fseg">${S.statuses.map((s) => `<button type="button" class="${l.status === s ? 'on' : ''}" data-status="${s}">${s}</button>`).join('')}</div>
        <input type="hidden" name="status" value="${esc(l.status)}">
        <label class="f">Business</label><select class="in" name="biz"><option value="gtj" ${cps ? '' : 'selected'}>GTA Junk</option><option value="cps" ${cps ? 'selected' : ''}>CPS Hot Tub Movers</option></select>
        <div class="two"><div>${f('name', 'Name', 'text', 'required')}</div><div>${f('what', 'Short title', 'text', 'placeholder="Fridge move"')}</div></div>
        <div class="two"><div>${f('phone', 'Phone', 'tel')}</div><div>${f('email', 'Email', 'email')}</div></div>
        ${f('address', 'Address')}
        <div class="two"><div>${f('town', 'Town')}</div><div>${f('job', 'Job')}</div></div>
        <label class="f">Details</label><textarea class="in" name="details">${esc(l.details || '')}</textarea>
        <div class="two"><div>${f('quote', 'Quote ($)', 'text', 'inputmode="decimal"')}</div><div>${f('price', 'Final price ($)', 'text', 'inputmode="decimal"')}</div></div>
        <div class="two"><div>${f('visitDate', 'Site visit date', 'date')}</div><div>${f('visitTime', 'Site visit time', 'time')}</div></div>
        <div class="two"><div>${f('jobDate', 'Job date', 'date')}</div><div>${f('jobTime', 'Job time', 'time')}</div></div>
        <div class="two"><div><label class="f">Crew lead</label><select class="in" name="crew">${crewOpts}</select></div><div>${f('followUp', 'Follow up on', 'date')}</div></div>
        <label class="f">Referred by partner</label><select class="in" name="partnerId">${partnerOpts}</select>
        ${l.status === 'Lost' ? f('lostReason', 'Why lost?') : ''}
        ${isNew ? f('source', 'Source (e.g. Phone call, Referral, Walk-up)') : ''}
        <div class="btns"><button class="btn full" type="submit">${isNew ? 'Add lead' : 'Save'}</button></div>
      </form>`;
    shell(isNew ? 'New lead' : who(l), isNew ? `<button class="btn full ghost" data-go="#/shot" data-newshot style="margin-bottom:8px">📋 Let the AI fill this in: paste, photos or screenshots</button>${formHtml}` : `
      ${l.issue ? `<div class="card issue"><div class="title">⚠️ Problem from ${esc(l.issue.by)}</div><div>${esc(l.issue.text)}</div><div class="muted small">${ago(l.issue.at)}</div><div class="btns"><button class="btn dark" type="button" id="fixed">Mark sorted</button></div></div>` : ''}
      <div class="lhead"><div class="row"><div class="grow"><div class="ljob">${esc(l.what || l.job || 'No job written yet')}</div>${cps ? '<span class="biz-cps">CPS</span>' : ''}</div><select id="stsel" class="pill s-${esc(l.status)}" aria-label="Status">${S.statuses.map((s) => `<option ${l.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
        <div class="lfacts">${leadFacts(l)}</div></div>
      <div class="actions">
        <a class="act ${ph ? '' : 'dis'}" href="tel:${ph}"><span class="ic">📞</span>Call</a>
        <a class="act ${ph ? '' : 'dis'}" href="${smsHref(l.phone, '')}"><span class="ic">💬</span>Text</a>
        ${l.wa ? '<a class="act" href="javascript:void 0" id="wago"><span class="ic">🟢</span>WhatsApp</a>' : `<a class="act ${ph ? '' : 'dis'}" href="https://wa.me/${ph.replace('+', '')}" target="_blank" rel="noopener"><span class="ic">🟢</span>WhatsApp</a>`}
        <a class="act ${addr ? '' : 'dis'}" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addr)}" target="_blank" rel="noopener"><span class="ic">🧭</span>Directions</a>
      </div>
      ${(() => { const mine = (S.tasks || allTasks()).filter((t) => t.leadId === l.id); return mine.length ? `<div class="list next"><div class="nlabel">Next step</div>${taskCard(mine[0])}</div>${mine.length > 1 ? `<details class="fold tight"><summary>${mine.length - 1} more to do</summary><div class="list">${mine.slice(1).map(taskCard).join('')}</div></details>` : ''}` : ''; })()}
      <div class="ptabs" role="tablist">${[['job', 'Job', ''], ['photos', 'Photos', nPh || ''], ['msg', 'Messages', ''], ...(cps ? [] : [['money', 'Quotes', nDocs || '']]), ['info', 'Details', '']].map(([k, n, c]) => `<button type="button" role="tab" data-ptab="${k}" class="${tabNow === k ? 'on' : ''}">${n}${c ? ` <i>${c}</i>` : ''}</button>`).join('')}</div>
      ${pane('job', `
      <h2>Job notes</h2>
      <div class="card" id="jobfile">${l.details ? `<p style="white-space:pre-wrap;margin:0 0 10px">${esc(l.details)}</p>` : ''}
        <textarea class="in" id="jn" rows="2" placeholder="Gate code, parking, what stays, what you found…"></textarea>
        <div class="btns"><button class="btn" type="button" id="jnadd">Add job note</button><button class="btn ghost" type="button" id="jtalk">🎙️ Talk about this job</button></div>
        <div class="muted small">The crew on this job sees these notes. They don’t see prices.</div>
        <div id="jnlist">${jobLog(l)}</div></div>
      ${cps ? `<div class="card cps-note"><b>CPS lead.</b> For now, call or text from your own phone (647-204-0632), then set the status here. CPS texts, checklist, quotes and invoices come in the next steps.</div>` : `
      <details class="fold"><summary>Job checklist</summary>
      <div class="card checklist">${(() => { const st = PB.stateOf(l, S.docs); let stage = ''; return PB.STEPS.map(([k, sg, label]) => { const done = st.c[k]; const h = sg !== stage ? `<div class="stage">${sg}</div>` : ''; stage = sg; return `${h}<div class="ck ${done ? 'done' : ''}" data-ck="${k}"><span class="box">${done ? '✓' : ''}</span><span class="grow">${label}${k === 'deposit' && l.depositPaid ? ' ($' + l.depositPaid + ')' : ''}</span><span class="muted small">${done ? fmtDay(done) : ''}</span></div>`; }).join(''); })()}</div>
      <div class="muted small">Tap a step to tick it off (or untick it). Texts, quotes and invoices tick themselves.</div></details>`}
      `)}
      ${pane('photos', `
      <h2>Photos and videos${nPh ? ' <b>' + nPh + '</b>' : ''}</h2>
      ${nPh ? '' : '<div class="card muted">No photos yet. Anything the customer sends on WhatsApp or by text shows up here by itself.</div>'}
      <div class="thumbs" id="pthumbs">${(l.photos || []).slice(-60).reverse().map((p) => `<div class="pth" data-key="${esc(p.key)}"><span>${esc(p.kind)}</span></div>`).join('')}</div>
      ${S.me.role === 'owner' && (l.photos || []).some((p) => ['customer', 'video'].includes(p.kind)) ? (() => { const n = (l.notes || []).find((x) => /^Photo check/.test(x.by || '')); return `<h2>What the AI sees</h2><div class="card">${n ? `<div>${esc(n.text)}</div>` : '<div class="muted">Not looked at yet.</div>'}<div class="muted small" style="margin-top:8px">Only you see this. The customer never does.</div><div class="btns" style="margin-top:8px"><button class="btn ghost small-btn" type="button" id="relook">${n ? 'Look again' : 'Look at the photos'}</button></div></div>`; })() : ''}
      <h2>Add photos</h2>
      <div class="btns"><label class="btn ghost">📷 Before<input type="file" accept="image/*" capture="environment" multiple data-photo="before" hidden></label><label class="btn ghost">📷 After<input type="file" accept="image/*" capture="environment" multiple data-photo="after" hidden></label><label class="btn ghost">📎 Other<input type="file" accept="image/*" multiple data-photo="other" hidden></label></div>
      ${cps ? '' : shareCard(l)}
      `)}
      ${pane('msg', `
      ${(() => { const c = (l.photos || []).filter((p) => ['customer', 'video'].includes(p.kind)).slice(-12).reverse(); return c.length ? `<h2>Photos they sent <b>${(l.photos || []).filter((p) => ['customer', 'video'].includes(p.kind)).length}</b></h2><div class="thumbs strip" style="padding-bottom:4px">${c.map((p) => `<div class="pth" data-key="${esc(p.key)}" style="width:104px;height:104px;flex:none"></div>`).join('')}</div><div class="btns" style="margin-bottom:6px"><button class="btn ghost small-btn" type="button" id="allph">See all photos</button></div>` : ''; })()}
      ${l.status === 'Booked' && l.jobDate && !cps && ph ? '<div class="btns" style="margin:0 0 10px"><button class="btn ghost" type="button" id="remind">💬 Text a reminder</button></div>' : ''}
      ${(l.wa || l.waOld) ? (() => { const left = l.wa ? Date.parse(l.wa.last) + 864e5 - Date.now() : 0; return `<h2 id="wabox">WhatsApp</h2>
      <div class="card">${(l.notes || []).filter((n) => n.in || n.out || /^(AI|Auto-reply) \(text\)$/.test(n.by)).slice(0, 12).reverse().map((n) => `<div class="note ${n.in ? 'msg-in' : 'msg-out'}"><div class="meta">${esc(n.by)} · ${new Date(n.at).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}</div><p>${esc(n.text)}</p></div>`).join('')}
        ${left > 0 ? `<textarea class="in" id="watext" rows="3" placeholder="Write your WhatsApp reply"></textarea><div class="btns"><button class="btn" id="wasend" type="button">Send on WhatsApp</button></div><div class="muted small">You can reply for another ${left > 36e5 ? Math.floor(left / 36e5) + ' h' : Math.ceil(left / 6e4) + ' min'}. The AI reads what you write and won’t repeat it.</div>` : !l.wa ? '<div class="muted small">Copied from your phone. The reply box opens here as soon as they message the business number again.</div>' : '<div class="muted small">More than 24 hours since their last message, so WhatsApp won\'t allow a reply here. Call or text them instead.</div>'}</div>`; })() : ''}
      ${cps ? (ph ? `<h2>When the job is done</h2><div class="btns">${tpl('reviewCps', '⭐ Text the CPS review link')}</div><div class="muted small">Opens your own texting app with the message ready. You press send.</div>` : '') : `
      <h2>Text ${esc(first(l.name))} from the business number</h2>
      <div class="btns">${[['reply', 'First reply'], ['quote', 'Quote'], ['deposit', 'Deposit'], ['booking', 'Booking'], ['reminder', 'Reminder'], ['onway', 'On the way'], ['invoice', 'Invoice'], ['payReminder', 'Payment reminder'], ['review', '⭐ Review'], ['thanks', 'Thanks + referral']].filter(([k]) => pbText(k, l)).map(([k, t]) => `<button class="btn ghost small-btn" data-pb="${k}">${t}</button>`).join('')}<button class="btn ghost small-btn" data-pb="">✏️ Write your own</button></div>
      ${(l.checks || {}).optOut ? '<div class="overdue small">This customer replied STOP. Don\'t text them again.</div>' : ''}
`}
      <h2>Office notes & history</h2><div class="muted small">Only the office sees these.</div>
      <div class="card"><textarea class="in" id="nt" placeholder="Add a note (what they said, access, items, etc.)"></textarea><div class="btns"><button class="btn dark" id="addnote">Add note</button></div></div>
      ${(l.notes || []).map((n) => `<div class="note ${n.auto ? 'auto' : ''} ${n.in ? 'msg-in' : ''} ${n.out ? 'msg-out' : ''}"><div class="meta">${n.in ? '📩 ' : n.out ? '📤 ' : ''}${esc(n.by)} · ${new Date(n.at).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}</div><p>${esc(n.text)}</p></div>`).join('')}
      `)}
      ${cps ? '' : pane('money', `
      
      <div class="list">${docsFor(l).map((d) => `<div class="card" data-go="#/doc/${d.id}"><div class="row"><div class="grow"><div class="title">${d.type === 'quote' ? '📄 Quote' : '🧾 Invoice'} ${esc(d.id)}</div><div class="muted small">${fmtDay(d.created.slice(0, 10))}${d.viewedAt ? ' · viewed' : ''}</div></div><div style="text-align:right"><b>${money(d.total)}</b><div><span class="pill">${esc(d.status)}</span></div></div></div></div>`).join('') || '<div class="empty">No quotes or invoices yet.</div>'}</div>
      <div class="btns"><button class="btn" data-go="#/walk?lead=${l.id}" data-newwalk>🎥 Photo or video estimate</button><button class="btn dark" data-go="#/doc/new?lead=${l.id}&type=quote">📄 New quote</button><button class="btn dark" data-go="#/doc/new?lead=${l.id}&type=invoice">🧾 New invoice</button></div>
      `)}
      ${pane('info', `<div class="hasstatus">${formHtml}</div>
      <h2>Where it came from</h2><div class="card"><dl class="kv"><dt>Source</dt><dd>${esc(l.source)}</dd>${l.origin ? `<dt>Came from</dt><dd>${esc(PB.sourceOf(l))}</dd>` : ''}<dt>Came in</dt><dd>${new Date(l.created).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}</dd>${l.email ? `<dt>Email</dt><dd><a href="mailto:${esc(l.email)}">${esc(l.email)}</a></dd>` : ''}${l.timing ? `<dt>Timing</dt><dd>${esc(l.timing)}</dd>` : ''}${l.status === 'Booked' && l.jobDate ? `<dt>Calendar</dt><dd>${l.gcalLink ? `<a href="${esc(l.gcalLink)}" target="_blank" rel="noopener">✅ On Google Calendar</a>` : `<a href="${gcalLink(l)}" target="_blank" rel="noopener">📅 Add to Google Calendar</a>`}</dd>` : ''}${(l.links || []).map((u, i) => `<dt>${i ? '' : 'Links'}</dt><dd><a href="${esc(u)}" target="_blank" rel="noopener">${esc(/elevenlabs/.test(u) ? 'Call recording & transcript' : 'Open attachment')}</a></dd>`).join('')}</dl></div>
      `)}
    `, { tab: 'leads', back: true });
    if (!isNew) {
      const show = (k) => { S.leadTab = { id: l.id, tab: k }; $app.querySelectorAll('[data-pane]').forEach((x) => { x.hidden = x.dataset.pane !== k; }); $app.querySelectorAll('[data-ptab]').forEach((x) => x.classList.toggle('on', x.dataset.ptab === k)); };
      S.showLeadTab = show; const ap = document.getElementById('allph'); if (ap) ap.onclick = () => { show('photos'); document.querySelector('.ptabs').scrollIntoView({ block: 'center' }); };
      const rl = document.getElementById('relook'); if (rl) rl.onclick = async () => {
        rl.disabled = true; rl.textContent = 'Looking… about 20 seconds';
        try { const r = await api('photoLook', { leadId: l.id }); rl.closest('.card').firstElementChild.textContent = r.note; l.notes = [{ at: new Date().toISOString(), by: 'Photo check (only you see this)', text: r.note, auto: true }, ...(l.notes || [])]; } catch (e) { toast(e.message); }
        rl.disabled = false; rl.textContent = 'Look again';
      };
      $app.querySelectorAll('[data-ptab]').forEach((b) => { b.onclick = () => show(b.dataset.ptab); });
      // Status at the top saves on its own. Booked needs a date and Lost can take a reason, so those open Details.
      document.getElementById('stsel').onchange = (e) => {
        const st = e.target.value, fm = document.getElementById('lf');
        fm.querySelector(`[data-status="${st}"]`).click();
        if (st === 'Lost') {
          document.getElementById('whylost')?.remove();
          e.target.closest('.lhead').insertAdjacentHTML('afterend', `<div class="card" id="whylost"><div class="title">Why did we lose it?</div><div class="btns" style="margin-top:8px">${PB.LOST_WHY.map((w) => `<button type="button" class="btn ghost small-btn" data-why="${esc(w)}">${esc(w)}</button>`).join('')}<button type="button" class="btn ghost small-btn" data-why="">Skip</button></div></div>`);
          document.querySelectorAll('[data-why]').forEach((b) => { b.onclick = () => { let i = fm.querySelector('[name=lostReason]'); if (!i) { i = document.createElement('input'); i.type = 'hidden'; i.name = 'lostReason'; fm.append(i); } if (b.dataset.why) i.value = b.dataset.why; fm.requestSubmit(); }; });
          return;
        }
        document.getElementById('whylost')?.remove();
        if (st === 'Booked' && !fm.jobDate.value) { show('info'); fm.jobDate.scrollIntoView({ block: 'center' }); return toast('Pick the job date, then tap Save'); }
        fm.requestSubmit();
      };
    }

    const form = document.getElementById('lf');
    S.formBase = { id: l.id, v: Object.fromEntries(new FormData(form)) };
    form.querySelectorAll('[data-status]').forEach((b) => b.addEventListener('click', () => {
      form.status.value = b.dataset.status;
      form.querySelectorAll('[data-status]').forEach((x) => x.classList.toggle('on', x === b));
      if (b.dataset.status === 'Quoted' && !form.followUp.value) form.followUp.value = addDays(today(), 2);
      if (b.dataset.status === 'Contacted' && !form.followUp.value) form.followUp.value = addDays(today(), 1);
    }));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      if (data.status === 'Booked' && !data.jobDate) return toast('Add the job date first');
      if (data.status === 'Done' && !data.price && data.quote) data.price = data.quote;
      const btn = form.querySelector('[type=submit]'); btn.disabled = true;
      try { const r = await api('saveLead', { lead: { id: l.id || undefined, ...data } }); upsert(S.leads, r.lead); toast(r && r.calendar === 'created' ? 'Saved and added to Google Calendar' : r && r.calendar === 'error' ? 'Saved. Google Calendar did not update' : 'Saved'); if (isNew) go('#/lead/' + r.lead.id, true); else viewLead(r.lead.id); }
      catch (err) { toast(err.message); btn.disabled = false; const ss = document.getElementById('stsel'); if (ss && ss.value !== l.status) { ss.value = l.status; form.querySelector(`[data-status="${l.status}"]`).click(); } }
    });
    if (isNew) return;
    const fx = document.getElementById('fixed'); if (fx) fx.onclick = async () => { try { const r = await api('clearIssue', { leadId: l.id }); upsert(S.leads, r.lead); toast('Sorted ✓'); viewLead(l.id); } catch (e) { toast(e.message); } };
    const rem = document.getElementById('remind'); if (rem) rem.onclick = () => confirmSend({ to: l.phone, who: l.name, leadId: l.id, purpose: 'reminder', body: reminderText(l) });
    const wago = document.getElementById('wago'); if (wago) wago.onclick = (e) => { e.preventDefault(); S.showLeadTab('msg'); document.getElementById('wabox').scrollIntoView({ behavior: 'smooth' }); };
    const wasend = document.getElementById('wasend'); if (wasend) wasend.onclick = async () => {
      const t = document.getElementById('watext').value.trim(); if (!t) return toast('Type a message first');
      if ((l.checks || {}).optOut && !confirm(l.name + ' asked for no more messages. Send anyway?')) return;
      wasend.disabled = true;
      try { const r = await api('sendWa', { leadId: l.id, body: t }); upsert(S.leads, r.lead); toast(r.booked ? 'Sent ✓ Job booked' : 'Sent on WhatsApp ✓'); viewLead(l.id); } catch (err) { toast(err.message); wasend.disabled = false; }
    };
    document.getElementById('jtalk').onclick = talkHere;
    document.getElementById('jnadd').onclick = async (e) => { const b = document.getElementById('jn'); if (!b.value.trim()) return toast('Write the note first'); e.target.disabled = true; try { const r = await api('crewUpdate', { leadId: l.id, kind: 'note', text: b.value }); upsert(S.leads, r.lead); b.value = ''; document.getElementById('jnlist').innerHTML = jobLog(r.lead); toast('Job note saved ✓'); } catch (err) { toast(err.message); } e.target.disabled = false; };
    document.getElementById('addnote').addEventListener('click', async () => {
      const t = document.getElementById('nt').value.trim(); if (!t) return;
      try { const r = await api('note', { id: l.id, text: t }); upsert(S.leads, r.record); viewLead(l.id); } catch (err) { toast(err.message); }
    });
    $app.querySelectorAll('[data-pb]').forEach((b) => b.onclick = () => {
      if (!ph && PB.channel(l).via !== 'whatsapp') return toast('Add a phone number first');
      if ((l.checks || {}).optOut && !confirm(l.name + ' opted out of texts. Send anyway?')) return;
      confirmSend({ to: l.phone, who: l.name, leadId: l.id, purpose: b.dataset.pb || 'other', body: b.dataset.pb ? pbText(b.dataset.pb, l) : '' }, () => viewLead(l.id));
    });
    $app.querySelectorAll('[data-ck]').forEach((row) => row.onclick = async () => {
      const k = row.dataset.ck, st = PB.stateOf(l, S.docs);
      if (k === 'deposit' && !st.c.deposit) return depositPrompt(l).then(() => viewLead(l.id));
      if (['quoteSent', 'accepted', 'invoiceSent', 'paid'].includes(k) && !(l.checks || {})[k] && st.c[k]) return toast('Set by the quote/invoice');
      try { await setCheck(l, k, st.c[k] ? '' : today()); viewLead(l.id); } catch (err) { toast(err.message); }
    });
    $app.querySelectorAll('[data-photo]').forEach((inp) => inp.onchange = async () => {
      const files = [...inp.files].slice(0, 12); if (!files.length) return;
      toast(`Saving ${files.length} photo${files.length > 1 ? 's' : ''}…`);
      for (const f of files) { try { const data = await frameFromPhoto(f); const r = await api('addPhoto', { leadId: l.id, kind: inp.dataset.photo, data }); upsert(S.leads, r.lead); } catch (err) { toast(err.message); } }
      toast('Photos saved ✓'); viewLead(l.id);
    });
    wireShare(l);
    const thumbs = [...$app.querySelectorAll('.pth')];
    const media = async (key) => {
      S.mediaCache = S.mediaCache || {}; if (S.mediaCache[key]) return S.mediaCache[key];
      const r = await api('media', { key }); let src = r.src;
      if (r.parts > 1) { const bits = [r.src]; for (let i = 1; i < r.parts; i++) bits.push((await api('media', { key, part: i })).src);
        src = URL.createObjectURL(new Blob(bits.map((b) => Uint8Array.from(atob(b.split(',')[1]), (c) => c.charCodeAt(0))), { type: r.mime })); }
      return (S.mediaCache[key] = src);
    };
    const openMedia = (html) => { const w = window.open(); if (w) w.document.write(html); };
    (async () => { for (const t of thumbs) {
      const key = t.dataset.key, video = /\.(mp4|3gp)$/.test(key), audio = /\.(ogg|mp3|m4a|aac|amr)$/.test(key);
      if (video || audio) { t.classList.add('pth-play'); t.onclick = async () => { toast('Loading…'); try { const src = await media(key); const box = document.createElement('div'); box.className = 'sheet-bg'; box.innerHTML = `<div class="sheet"><${video ? 'video' : 'audio'} controls autoplay playsinline src="${src}" style="width:100%;max-height:70vh"></${video ? 'video' : 'audio'}><div class="btns"><button class="btn ghost" type="button">Close</button></div></div>`; box.querySelector('button').onclick = () => box.remove(); document.body.appendChild(box); } catch (e) { toast(e.message); } }; continue; }
      try { const r = await media(key); t.style.backgroundImage = `url(${r})`; t.onclick = () => openMedia(`<img src="${r}" style="max-width:100%">`); } catch (e) {} } })();
  }

  // ---------- after the job: photos into posts. Nothing is posted until the owner approves. ----------
  const PLACE = [['instagram', 'Instagram'], ['facebook', 'Facebook'], ['google', 'Google post'], ['youtubeTitle', 'YouTube title'], ['youtube', 'YouTube description']];
  function shareCard(l) {
    const after = (l.photos || []).filter((p) => p.kind === 'after').length, ok = (l.checks || {}).photoOk, s = l.social;
    if (l.status !== 'Done' || isCrew()) return '';
    const box = (html) => `<h2 id="share">Show this job off</h2><div class="card">${html}</div>`;
    if (ok === 'no') return box('<div class="muted">The customer said no to showing their photos, so there are no posts for this job.</div><div class="btns"><button class="btn ghost" type="button" data-so="yes">They changed their mind: yes</button></div>');
    if (!after) return box('<div class="muted">Add an after photo above, and the AI can turn this job into posts for Instagram, Facebook, Google and YouTube.</div>');
    if (ok !== 'yes') return box(`<b>Is ${esc(first(l.name))} OK with us showing the photos?</b><div class="muted small" style="margin:4px 0 8px">We never show their name, address or faces.</div><div class="btns"><button class="btn" type="button" data-so="yes">Yes, they said OK</button><button class="btn ghost" type="button" data-so="no">They said no</button>${e164(l.phone) ? '<button class="btn ghost" type="button" data-so="ask">💬 Text and ask</button>' : ''}</div>`);
    if (!s) return box('<b>Turn this job into posts</b><div class="muted small" style="margin:4px 0 8px">The AI looks at the before and after photos and writes the posts. You check them first.</div><div class="btns"><button class="btn full" type="button" data-so="write">✨ Write the posts</button></div>');
    const pics = `<div class="thumbs strip">${s.photos.map((k) => `<div class="pth" data-key="${esc(k)}" style="width:84px;height:84px;flex:none"><span>${esc(((l.photos || []).find((p) => p.key === k) || {}).kind || '')}</span>${s.status === 'draft' && s.photos.length > 1 ? `<button type="button" class="pth-x" data-drop="${esc(k)}" aria-label="Leave this photo out">✕</button>` : ''}</div>`).join('')}</div>`;
    const hide = (s.hide || []).filter((h) => s.photos.includes(h.key)), hid = hide.length ? `<div class="small" style="margin:10px 0"><b>Will be blurred or cropped before posting:</b> ${esc([...new Set(hide.map((h) => h.what))].join(', '))}</div>` : '';
    if (s.status !== 'draft') return box(`<b>${s.status === 'posted' ? 'Posted ✓' : 'Approved. Waiting to go out.'}</b>${pics}${hid}<div class="small" style="margin-top:8px">${['instagram', 'facebook', 'google', 'youtube'].map((p) => { const d = (s.done || {})[p], n = { instagram: 'Instagram', facebook: 'Facebook', google: 'Google', youtube: 'YouTube' }[p]; return d ? (d.link ? `<a href="${esc(d.link)}" target="_blank" rel="noopener">✓ ${n}</a>` : '✓ ' + n) : `<span class="muted">${n}: ${p === 'youtube' ? 'not set up yet' : 'waiting'}</span>`; }).join(' · ')}</div>${s.status === 'ready' && !s.done ? '<div class="btns"><button class="btn ghost" type="button" data-so="undo">Take back and edit</button></div>' : ''}`);
    return box(`<b>Check the posts</b>${pics}${hid}${s.note ? `<div class="overdue small">${esc(s.note)}</div>` : ''}
      ${PLACE.map(([k, n]) => `<label class="f">${n}</label>${k === 'youtubeTitle' ? `<input class="in" data-post="${k}" value="${esc(s.posts[k])}">` : `<textarea class="in" rows="${k === 'youtube' ? 4 : 6}" data-post="${k}">${esc(s.posts[k])}</textarea>`}`).join('')}
      <div class="btns"><button class="btn full" type="button" data-so="approve">👍 Approve these posts</button><button class="btn ghost" type="button" data-so="save">Save for later</button><button class="btn ghost" type="button" data-so="write">↻ Write again</button></div>
      <div class="muted small">Approving means they go out on the next posting day. Nothing goes out before that.</div>`);
  }
  function wireShare(l) {
    const posts = () => Object.fromEntries([...$app.querySelectorAll('[data-post]')].map((x) => [x.dataset.post, x.value]));
    const run = async (b, op, extra, done) => { b.disabled = true; const was = b.textContent; if (op === 'write') b.textContent = 'Looking at the photos…'; try { const r = await api('social', { leadId: l.id, op, ...extra }); upsert(S.leads, r.lead); toast(done); viewLead(l.id); const h = document.getElementById('share'); if (h) h.scrollIntoView({ block: 'start' }); } catch (err) { toast(err.message); b.disabled = false; b.textContent = was; } };
    $app.querySelectorAll('[data-drop]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); run(b, 'save', { posts: posts(), photos: l.social.photos.filter((k) => k !== b.dataset.drop) }, 'Photo left out'); });
    $app.querySelectorAll('[data-so]').forEach((b) => b.onclick = () => {
      const k = b.dataset.so;
      if (k === 'ask') return confirmSend({ to: l.phone, who: l.name, leadId: l.id, purpose: 'other', body: `Hi ${first(l.name)}, it's ${BIZ}. Would it be OK if we show the before and after photos of your job online? We never show your name, address or any faces. Just reply yes or no.` }, () => viewLead(l.id));
      if (k === 'yes' || k === 'no') return run(b, 'consent', { ok: k === 'yes' }, 'Saved ✓');
      if (k === 'write') { if (l.social && !confirm('Write new posts? What is there now will be replaced.')) return; return run(b, 'write', {}, 'Posts written. Check them.'); }
      if (k === 'undo') return run(b, 'undo', {}, 'Back to draft');
      run(b, k, { posts: posts() }, k === 'approve' ? 'Approved ✓' : 'Saved ✓');
    });
    if (S.wantShare) { S.wantShare = false; S.showLeadTab('photos'); const h = document.getElementById('share'); if (h) setTimeout(() => h.scrollIntoView({ block: 'start' }), 50); }
  }

  // ---------- partner outreach: thank-you emails, referral link, card scan ----------
  const SITE = 'https://gtajunkandpropertycleanout.ca';
  function referLink(p) {
    const q = new URLSearchParams({ ref: p.id });
    if (p.name) q.set('rn', p.name); if (p.company) q.set('rf', p.company); if (p.email) q.set('re', p.email); if (p.phone || p.mobile) q.set('rp', p.phone || p.mobile);
    return `${SITE}/partners/?${q.toString()}#refer`;
  }
  function signature() {
    const me = S.me || {};
    return [`${me.name}${me.title ? ', ' + me.title : ''}`, BIZ, [me.phone && `Cell ${me.phone}`, 'Office (416) 659-5401'].filter(Boolean).join(' · '), [me.email, 'gtajunkandpropertycleanout.ca'].filter(Boolean).join(' · ')].join('\n');
  }
  const PITCH = {
    'Storage facility': 'When a unit is abandoned or goes to lien sale, we can clear it quickly: everything loaded, hauled away, donated or recycled where possible, and the unit left broom-clean and ready to rent again. We also help tenants who are moving out and need a hand emptying their unit.',
    'Estate lawyer': 'We help executors and families clear estate properties with care: we set aside documents, photos and valuables, donate what we can, and leave the home broom-clean and ready to list. Executors get a fixed written price up front and updates as we go, and we are fully insured.',
    'Realtor': 'We clear homes before listing photos and after closing: furniture, garages, basements and sheds, done fast and on your timeline, with a fixed written price so there are no surprises for your clients.',
    'Property manager': 'We handle tenant turnovers, abandoned belongings, storage lockers and common-area clean-outs, on short notice, with a fixed price and a clean invoice for your records.',
    'Restoration company': 'We remove non-hazardous debris, contents and damaged materials after water or fire losses, quickly, so your crews can start sooner, with photos and invoices that work for insurance files.',
    'Senior living / downsizing': 'We help families and residents through downsizing and move-outs with patience and respect: sorting, donating, and clearing the suite or home so it is ready on the date you need.',
    'Contractor / builder': 'We handle light demolition and debris removal (decks, sheds, interiors) so your crews can focus on the build.',
    'Other': 'We clear homes, garages, basements, estates and commercial spaces across the GTA, with a fixed written price and a white-glove crew.'
  };
  function thankYouEmail(p, kind) {
    const n = first(p.name);
    if (kind === 'referral') {
      return { subject: `Thank you for the referral – ${BIZ}`, body: `Hi ${n},\n\nThank you for referring a client to us, we really appreciate your trust. We'll take good care of them and keep you posted.\n\nAny time someone else needs a hand, this link takes a minute: ${referLink(p)}\n\nThanks again,\n${signature()}` };
    }
    return {
      subject: `Great meeting you today – ${BIZ}`,
      body: `Hi ${n},\n\nThank you for taking a moment to meet with me today${p.company ? ' at ' + p.company : ''}. ${PITCH[p.type] || PITCH.Other}\n\nIf a client or tenant ever needs a property cleared, you can send them our way here (it takes a minute): ${referLink(p)}\nOr just call or text me directly.\n\nWe look forward to working with you.\n\n${signature()}\n\nIf you'd rather not hear from us, just reply and let me know.`
    };
  }
  function emailSheet(p, kind, onDone) {
    if (!p.email) return toast('No email for this contact. Add it first.');
    const mine = (S.me || {}).email;
    const d = thankYouEmail(p, kind);
    const wrap = document.createElement('div'); wrap.className = 'sheet-bg';
    wrap.innerHTML = `<div class="sheet"><div class="title">Email ${esc(p.name || p.company)}</div><div class="muted small">To ${esc(p.email)}${mine ? ' · from ' + esc(mine) : ''}</div>
      <input class="in" id="emSub" style="margin-top:10px" value="${esc(d.subject)}"><textarea class="in" rows="11" id="emBody">${esc(d.body)}</textarea>
      ${mine ? '' : '<div class="overdue small" style="margin-top:6px">Add your work email in ⚙️ → My profile so this sends from your address.</div>'}
      <div class="btns">${mine ? `<button class="btn" id="emGmail">Send from ${esc(mine)}</button>` : ''}<button class="btn ghost" id="emMail">Open in mail app</button><button class="btn ghost" id="emX">Cancel</button></div></div>`;
    document.body.appendChild(wrap);
    const out = () => ({ su: wrap.querySelector('#emSub').value, body: wrap.querySelector('#emBody').value });
    const done = async (via) => { try { const r = await api('partnerEmailed', { id: p.id, kind: 'email', what: kind === 'referral' ? 'a referral thank-you' : 'a thank-you for meeting', from: mine || via, subject: out().su }); upsert(S.partners, r.partner); } catch (e) {} wrap.remove(); toast('Logged ✓ Next follow-up in 14 days'); if (onDone) onDone(); };
    wrap.querySelector('#emX').onclick = () => wrap.remove();
    const g = wrap.querySelector('#emGmail');
    if (g) g.onclick = () => { const o = out(); window.open(`https://mail.google.com/mail/?authuser=${encodeURIComponent(mine)}&view=cm&fs=1&to=${encodeURIComponent(p.email)}&su=${encodeURIComponent(o.su)}&body=${encodeURIComponent(o.body)}`, '_blank'); setTimeout(() => done('Gmail'), 400); };
    wrap.querySelector('#emMail').onclick = () => { const o = out(); location.href = `mailto:${encodeURIComponent(p.email)}?subject=${encodeURIComponent(o.su)}&body=${encodeURIComponent(o.body)}`; setTimeout(() => done('mail app'), 400); };
  }
  function viewScan() {
    const C = S.scan || (S.scan = { imgs: [], card: null, note: '', busy: '' });
    const c = C.card;
    const fld = (k, label, type = 'text') => `<label class="f">${label}</label><input class="in" data-cf="${k}" type="${type}" value="${esc((c || {})[k] || '')}">`;
    shell('Scan business card', `
      <div class="btns"><label class="btn dark">📷 ${C.imgs.length ? 'Retake front' : 'Photo of card'}<input type="file" accept="image/*" capture="environment" id="cfront" hidden></label>${C.imgs.length ? '<label class="btn ghost">📷 Add back<input type="file" accept="image/*" capture="environment" id="cback" hidden></label>' : ''}</div>
      ${C.imgs.length ? `<div class="thumbs" style="grid-template-columns:repeat(2,1fr)">${C.imgs.map((s) => `<img src="${s}" alt="Business card photo" style="aspect-ratio:auto;object-fit:contain;background:#fff">`).join('')}</div>` : '<div class="muted small" style="margin-top:8px">Lay the card flat in good light and fill the frame.</div>'}
      ${C.busy ? `<div class="card muted">${esc(C.busy)}</div>` : ''}
      ${c ? `<h2>Check the details</h2>
        <label class="f">Type</label><select class="in" data-cf="type">${PARTNER_TYPES.map((t) => `<option ${c.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select>
        <div class="two"><div>${fld('name', 'Name')}</div><div>${fld('title', 'Title')}</div></div>
        ${fld('company', 'Company')}
        <div class="two"><div>${fld('phone', 'Phone', 'tel')}</div><div>${fld('mobile', 'Cell', 'tel')}</div></div>
        <div class="two"><div>${fld('email', 'Email', 'email')}</div><div>${fld('website', 'Website')}</div></div>
        ${fld('address', 'Address')}
        ${c.notes ? `<div class="muted small" style="margin-top:6px">Also on card: ${esc(c.notes)}</div>` : ''}
        <h2>Notes from the visit</h2>
        <div class="composer" style="position:static;padding:0"><button class="micbtn" id="wmic" aria-label="Talk">🎙️</button><textarea class="in grow" id="cnote" rows="3" placeholder="Who you met, what they said, how many units/estates a month…">${esc(C.note)}</textarea></div>
        <div class="btns"><button class="btn full" id="csave">Save partner & write thank-you</button></div>` : ''}
    `, { tab: 'partners', back: true });
    const read = async (file, back) => {
      try { const d = await frameFromPhoto(file); if (back) C.imgs[1] = d; else C.imgs = [d]; } catch (e) { return toast(e.message); }
      C.busy = 'Reading the card…'; viewScan();
      try { const r = await api('scanCard', { images: C.imgs }); C.card = { ...(C.card || {}), ...Object.fromEntries(Object.entries(r.card).filter(([, v]) => v)) }; if (r.card.confidence === 'low') toast('Hard to read: check every field'); }
      catch (err) { toast(err.message); if (!C.card) C.card = { type: 'Other' }; }
      C.busy = ''; viewScan();
    };
    const fr = document.getElementById('cfront'); if (fr) fr.onchange = () => fr.files[0] && read(fr.files[0], false);
    const bk = document.getElementById('cback'); if (bk) bk.onchange = () => bk.files[0] && read(bk.files[0], true);
    $app.querySelectorAll('[data-cf]').forEach((i) => i.oninput = i.onchange = () => { C.card[i.dataset.cf] = i.value; });
    const note = document.getElementById('cnote'); if (note) note.oninput = () => { C.note = note.value; };
    const mic = document.getElementById('wmic'); if (mic) mic.onclick = () => listen(note, (t) => { C.note = t; });
    const sv = document.getElementById('csave');
    if (sv) sv.onclick = async () => {
      const card = C.card;
      if (!card.name && !card.company) return toast('Add a name or company');
      const dup = S.partners.find((x) => (card.email && x.email && x.email.toLowerCase() === card.email.toLowerCase()) || (card.phone && x.phone && digits(x.phone) === digits(card.phone) && digits(card.phone).length === 10));
      if (dup && !confirm(`${dup.name || dup.company} is already in your partners. Add this card as a new partner anyway?`)) return go('#/partner/' + dup.id);
      sv.disabled = true;
      try {
        const r = await api('savePartner', { partner: { ...card, stage: 'Talked', metBy: S.me.name, metAt: today(), lastTouch: today(), nextTouch: addDays(today(), 14), note: `Met in person by ${S.me.name}.${C.note ? ' ' + C.note : ''}`, cardImages: C.imgs } });
        upsert(S.partners, r.partner); S.scan = null;
        go('#/partner/' + r.partner.id, true);
        if (r.partner.email) emailSheet(r.partner, 'meet', () => viewPartner(r.partner.id));
        else if (r.partner.mobile || r.partner.phone) toast('Saved. No email on the card. Use "Text thank-you".');
      } catch (err) { toast(err.message); sv.disabled = false; }
    };
  }

  // ---------- lead from screenshots ----------
  // Text must stay readable, so the width is kept and long screenshots are cut into pieces.
  async function shotPieces(file) {
    const img = new Image(); const url = URL.createObjectURL(file); img.src = url;
    try { await once(img, 'load'); } catch (e) { URL.revokeObjectURL(url); throw new Error('That file is not a picture this phone can open.'); }
    const cut = (sy, sh, k, q) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(sh * k)); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, sy, img.naturalWidth, sh, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', q); };
    const W = img.naturalWidth, H = img.naturalHeight, k = Math.min(1, (W > H ? 1500 : 1000) / W), step = Math.round(1450 / k), lap = Math.round(80 / k), pieces = [];
    for (let y = 0; y < H; y += step - lap) { pieces.push(cut(y, Math.min(step, H - y), k, 0.78)); if (y + step >= H) break; }
    const keep = cut(0, H, Math.min(1, 1800 / Math.max(W, H)), 0.7);
    URL.revokeObjectURL(url); return { pieces, keep };
  }
  function viewShot() {
    const C = S.shot || (S.shot = { files: [], photos: [], text: '', mine: {}, run: 0, lead: null, busy: '', price: null, pbusy: false });
    const c = C.lead;
    const fld = (k, label, type = 'text', extra = '') => `<label class="f">${label}</label><input class="in" data-sf="${k}" type="${type}" value="${esc((c || {})[k] || '')}" ${extra}>`;
    const hits = c && c.biz ? S.leads.filter((x) => (x.biz === 'cps' ? 'cps' : 'gtj') === c.biz && ((digits(c.phone).length === 10 && digits(x.phone) === digits(c.phone)) || (c.email && x.email && x.email.toLowerCase() === c.email.toLowerCase()))) : [];
    const same = hits.find(isOpen) || null, past = same ? null : hits[0] || null; // a finished customer coming back is a new lead
    const missing = c ? [!c.phone && !c.email && 'a phone number or email', !c.name && 'a name', !c.job && 'the job'].filter(Boolean) : [];
    const pics = (list, attr, what) => list.length ? `<div class="thumbs">${list.map((x, i) => `<div class="pth" style="background-image:url(${x.keep || x});background-size:cover;background-position:top"><button class="shot-x" ${attr}="${i}" aria-label="Remove ${what} ${i + 1}">✕</button></div>`).join('')}</div>` : '';
    const P = C.price;
    shell('New lead', `
      <label class="f" for="stext">Paste the customer's message</label>
      <textarea class="in" id="stext" rows="${c ? 3 : 6}" placeholder="Paste the text, WhatsApp, email or ad reply here. The AI fills in the rest.">${esc(C.text)}</textarea>
      <div class="btns"><button class="btn ghost" id="spaste" style="flex:1">📋 Paste</button><button class="btn" style="flex:1" id="sread" ${C.text.trim() || C.files.length || C.photos.length ? '' : 'disabled'}>✨ ${c ? 'Read it again' : 'Fill it in'}</button></div>
      <div class="btns"><label class="btn ghost" style="flex:1;padding-inline:8px">📷 Photos<input type="file" accept="image/*" multiple id="pfile" hidden></label><label class="btn ghost" style="flex:1;padding-inline:8px">📸 Screenshots<input type="file" accept="image/*" multiple id="sfile" hidden></label></div>
      ${C.photos.length ? `<div class="muted small" style="margin-top:8px">Photos of the job</div>${pics(C.photos, 'data-pdel', 'photo')}` : ''}
      ${C.files.length ? `<div class="muted small" style="margin-top:8px">Screenshots, read as one customer</div>${pics(C.files, 'data-sdel', 'screenshot')}` : ''}
      ${!c && !C.busy ? '<button class="btn full ghost" data-go="#/lead/new" style="margin-top:14px">Type it in myself</button>' : ''}
      ${C.busy ? `<div class="card muted" role="status">${esc(C.busy)}</div>` : ''}
      ${c && !C.busy ? `<h2>Rough price</h2><div class="card" id="sprice">${C.pbusy ? '<div class="muted" role="status">Working out a price…</div>' : P && P.error ? `<div class="muted small">${esc(P.error)}</div>` : P ? `
          ${P.seen ? `<div>${esc(P.seen)}</div>` : ''}
          ${P.options.length ? `<div class="muted small" style="margin:8px 0 2px">Tap one to use it as the quote. Before HST.</div><div class="popts">${P.options.map((o) => `<button type="button" class="popt ${String(c.quote) === String(o.price) ? 'on' : ''}" data-popt="${o.price}" aria-pressed="${String(c.quote) === String(o.price)}"><b>$${o.price.toLocaleString('en-CA')}</b><span>${esc(o.label)}</span></button>`).join('')}</div>` : `<div style="margin-top:6px"><b>This one is yours to price</b>${P.why ? `: ${esc(P.why)}` : ''}.</div>`}
          ${P.how ? `<div class="muted small" style="margin-top:8px">${esc(P.how)}</div>` : ''}
          ${P.watch.length ? `<div class="small" style="margin-top:8px"><b>Not in the price, watch for:</b> ${esc(P.watch.join('; '))}.</div>` : ''}
          ${P.ask.length ? `<div class="small" style="margin-top:8px"><b>Ask them:</b><br>${P.ask.map((x) => '• ' + esc(x)).join('<br>')}</div>` : ''}` : ''}
          ${C.pbusy ? '' : '<button type="button" class="btn ghost" id="sreprice" style="margin-top:10px">↻ Work it out again</button>'}</div>
        <div class="muted small" style="margin-top:6px">Only you see this price.</div>
        <h2>Check the details</h2>
        ${c.confidence === 'low' || c.warning ? `<div class="card overdue small">${esc(c.warning || 'This one was hard to read. Check every field.')}</div>` : ''}
        ${same ? `<div class="card"><div class="title" style="white-space:normal">${esc(same.name)} is already in the CRM</div><div class="muted small">${esc([same.phone, same.job, same.status].filter(Boolean).join(' · '))}</div></div>` : past ? `<div class="card muted small">Past lead: ${esc([past.name, past.job, past.status].filter(Boolean).join(' · '))}. This will be saved as a new one.</div>` : ''}
        <label class="f">Business</label><select class="in" data-sf="biz"><option value="" ${c.biz ? '' : 'selected'}>Choose the business</option><option value="gtj" ${c.biz === 'gtj' ? 'selected' : ''}>GTA Junk</option><option value="cps" ${c.biz === 'cps' ? 'selected' : ''}>CPS Hot Tub Movers</option></select>
        ${fld('name', 'Name')}
        <div class="two"><div>${fld('phone', 'Phone', 'tel')}</div><div>${fld('email', 'Email', 'email')}</div></div>
        ${fld('address', 'Address')}
        <div class="two"><div>${fld('town', 'Town')}</div><div>${fld('job', 'Job')}</div></div>
        <label class="f">Details</label><textarea class="in" rows="5" data-sf="details">${esc(c.details)}</textarea>
        ${fld('timing', 'When they want it')}
        <label class="f">Status</label><select class="in" data-sf="status">${['New', 'Contacted', 'Quoted', 'Booked'].map((x) => `<option ${c.status === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
        <div class="two"><div>${fld('jobDate', 'Job date', 'date')}</div><div>${fld('jobTime', 'Job time', 'time')}</div></div>
        <div class="two"><div>${fld('quote', 'Quote ($)', 'text', 'inputmode="decimal"')}</div><div>${fld('source', 'Source')}</div></div>
        ${missing.length ? `<div class="muted small" style="margin-top:8px">Not found: ${missing.join(', ')}.</div>` : ''}
        <div class="btns">${same ? `<button class="btn full" id="sadd">Add to ${esc(same.name)}</button><button class="btn full ghost" id="ssave">Save as a new lead</button>` : '<button class="btn full" id="ssave">Save lead</button>'}</div>
        <div class="muted small" style="margin-top:6px">Nothing is saved until you tap the button, and nothing is sent to the customer.</div>` : ''}
    `, { tab: 'leads', back: true });
    const show = () => { if ((location.hash || '').startsWith('#/shot') && S.shot === C) viewShot(); };
    const some = () => C.text.trim() || C.files.length || C.photos.length;
    // Everything sent to the AI: the photos first, then the screenshots, within the server's limit.
    const pack = (max) => { const all = [...C.photos, ...C.files.flatMap((x) => x.pieces)], out = []; let size = 0; for (const p of all) { if (out.length >= max || size + p.length > 4800000) break; out.push(p); size += p.length; } return { out, cut: out.length < all.length }; };
    const price = async (run) => {
      C.pbusy = true; show(); let res;
      try { res = (await api('roughPrice', { text: C.text, images: pack(10).out, biz: C.lead && C.lead.biz })).price; } catch (err) { res = { error: err.message }; }
      if (run !== C.run) return; C.price = res; C.pbusy = false; show();
    };
    const read = async () => {
      const run = ++C.run; C.pbusy = false;
      if (!some()) { C.lead = null; C.price = null; C.mine = {}; C.busy = ''; return show(); }
      const p = pack(8);
      C.busy = 'Reading it and filling in the details…'; show();
      let got;
      try { got = (await api('scanLead', { images: p.out, text: C.text })).lead; if (p.cut) got.warning = 'Not every picture was read, because there are too many. ' + (got.warning || ''); }
      catch (err) { if (run !== C.run) return; toast(err.message); got = C.lead || { biz: '', status: 'New', details: C.text, confidence: 'low', warning: 'It could not be read. Type the details in, or try again.' }; }
      if (run !== C.run) return;
      C.lead = { ...got, ...C.mine }; // what he typed or picked himself stays
      C.busy = ''; show(); price(run);
    };
    const add = async (list, photo) => {
      const key = photo ? 'photos' : 'files', max = photo ? 10 : 6;
      list = [...list].filter((x) => /^image\//.test(x.type) || /\.(heic|heif)$/i.test(x.name || '')).slice(0, Math.max(0, max - C[key].length));
      if (!list.length) return toast(C[key].length >= max ? `${max} is the limit` : 'Choose a picture');
      C.busy = 'Opening…'; show();
      for (const x of list) { try { C[key].push(photo ? await frameFromPhoto(x) : await shotPieces(x)); } catch (e) { toast(e.message || 'That file is not a picture this phone can open.'); } }
      read();
    };
    const inp = document.getElementById('sfile'), pin = document.getElementById('pfile');
    [inp, pin].forEach((i) => { i.disabled = !!C.busy; }); inp.onchange = () => add(inp.files); pin.onchange = () => add(pin.files, true);
    const box = document.getElementById('stext'), go1 = document.getElementById('sread');
    box.oninput = () => { C.text = box.value; go1.disabled = !some() || !!C.busy; };
    box.onpaste = (e) => { if (((e.clipboardData || {}).files || []).length) return; setTimeout(() => { C.text = box.value; if (C.text.trim().length > 15) read(); }, 50); };
    if (C.busy) go1.disabled = true; go1.onclick = () => read();
    document.getElementById('spaste').onclick = async () => {
      try { const t = (await navigator.clipboard.readText()).trim(); if (!t) return toast('Nothing copied yet'); C.text = C.text.trim() && !C.text.includes(t) ? C.text.trim() + '\n' + t : t; read(); }
      catch (e) { box.focus(); toast('Press and hold in the box, then tap Paste'); }
    };
    S.shotPaste = (e) => { const fs = [...((e.clipboardData || {}).files || [])]; if (fs.length && !C.busy) { e.preventDefault(); add(fs, e.target === box); } };
    [['[data-sdel]', 'files', 'sdel'], ['[data-pdel]', 'photos', 'pdel']].forEach(([q, k, d]) => $app.querySelectorAll(q).forEach((b) => b.onclick = () => { if (C.busy) return; C[k].splice(+b.dataset[d], 1); read(); }));
    $app.querySelectorAll('[data-popt]').forEach((b) => b.onclick = () => { c.quote = C.mine.quote = b.dataset.popt; const y = scrollY; show(); scrollTo(0, y); });
    const rp = document.getElementById('sreprice'); if (rp) rp.onclick = () => price(C.run);
    $app.querySelectorAll('[data-sf]').forEach((i) => { i.oninput = () => { c[i.dataset.sf] = C.mine[i.dataset.sf] = i.value; }; i.onchange = () => { c[i.dataset.sf] = C.mine[i.dataset.sf] = i.value; if (['biz', 'phone', 'email'].includes(i.dataset.sf)) show(); }; });
    const save = async (into) => {
      if (!c.biz) return toast('Choose the business first');
      if (!c.name && !c.phone && !c.email && !c.job && !c.details) return toast('Add a name, a phone number or the job first');
      if (c.status === 'Booked' && !c.jobDate) return toast('Add the job date first');
      $app.querySelectorAll('#ssave,#sadd').forEach((b) => { b.disabled = true; });
      const src = C.files.length ? (c.source ? c.source + ' (screenshot)' : 'Screenshot') : c.source || (C.text.trim() ? 'Pasted message' : 'Photos');
      try {
        let id;
        if (into) {
          // Existing customer: fill blanks only; everything read goes in a note.
          const fill = { id: into.id };
          for (const k of ['email', 'address', 'town', 'job', 'details', 'timing', 'quote']) if (!into[k] && c[k]) fill[k] = c[k];
          if (/^\(no name\)$/.test(into.name || '') && c.name) fill.name = c.name;
          if (c.status === 'Booked' && c.jobDate && confirm(`Book ${into.name} for ${fmtDay(c.jobDate)}${c.jobTime ? ' at ' + c.jobTime : ''}?`)) Object.assign(fill, { status: 'Booked', jobDate: c.jobDate, jobTime: c.jobTime || '' });
          upsert(S.leads, (await api('saveLead', { lead: fill })).lead); id = into.id;
        } else {
          const f = {}; for (const k of ['biz', 'name', 'phone', 'email', 'address', 'town', 'job', 'details', 'timing', 'status', 'jobDate', 'jobTime', 'quote']) f[k] = c[k] || '';
          f.name = f.name || '(no name)'; f.source = src;
          const r = await api('saveLead', { lead: f }); upsert(S.leads, r.lead); id = r.lead.id;
        }
        S.shot = null;
        // The lead is safe now; the note and pictures are extras, so a failure here only warns.
        let lost = 0;
        const facts = [['Job', c.job], ['Details', c.details], ['When', c.timing], ['Address', [c.address, c.town].filter(Boolean).join(', ')], ['Price', c.quote && '$' + c.quote]].filter((x) => x[1]).map((x) => `${x[0]}: ${x[1]}`).join('\n');
        try { upsert(S.leads, (await api('note', { id, text: `From ${src}.${into && facts ? '\n' + facts : ''}` })).record); } catch (e) { lost++; }
        if (C.text.trim()) try { upsert(S.leads, (await api('note', { id, text: `The customer's message:\n${C.text.trim()}` })).record); } catch (e) { lost++; }
        if (P && !P.error && (P.options.length || P.why)) try { upsert(S.leads, (await api('note', { id, text: `Rough price (only you see this): ${P.options.length ? P.options.map((o) => `${o.label} $${o.price}`).join(', ') + ' + HST.' : 'yours to price, ' + P.why + '.'} ${P.how}${P.watch.length ? ` Watch for: ${P.watch.join('; ')}.` : ''}${P.ask.length ? ` Ask: ${P.ask.join(' ')}` : ''}` })).record); } catch (e) { lost++; }
        for (const [k, d] of [...C.photos.map((x) => ['customer', x]), ...C.files.map((x) => ['other', x.keep])]) { try { upsert(S.leads, (await api('addPhoto', { leadId: id, kind: k, data: d })).lead); } catch (e) { lost++; } }
        toast(lost ? 'Saved, but a photo or note could not be added' : into ? 'Added ✓' : 'Lead saved ✓');
        go('#/lead/' + id, true);
      } catch (err) { toast(err.message); $app.querySelectorAll('#ssave,#sadd').forEach((b) => { b.disabled = false; }); }
    };
    const sv = document.getElementById('ssave'); if (sv) sv.onclick = () => save(null);
    const ad = document.getElementById('sadd'); if (ad) ad.onclick = () => save(same);
  }
  document.addEventListener('paste', (e) => { if ((location.hash || '').startsWith('#/shot') && S.shotPaste) S.shotPaste(e); });

  function viewPartners() {
    const q = S.pq.toLowerCase();
    const list = S.partners.filter((p) => (S.pfilter === 'All' || p.stage === S.pfilter || p.type === S.pfilter || (S.pfilter === 'Due' && p.nextTouch && p.nextTouch <= today())) && (!q || [p.name, p.company, p.area, p.type, p.phone].join(' ').toLowerCase().includes(q)));
    const refCount = (p) => S.leads.filter((l) => l.partnerId === p.id).length;
    shell('Referral partners', `
      <button class="btn full" data-go="#/scan" style="margin-bottom:10px">📇 Scan a business card</button>
      <input class="search" id="pq" placeholder="Search realtors, lawyers, property managers…" value="${esc(S.pq)}">
      <div class="chips">${['All', 'Due', ...S.stages, ...PARTNER_TYPES.slice(0, 3)].map((f) => `<button class="chip ${S.pfilter === f ? 'on' : ''}" data-pfilter="${f}">${f}</button>`).join('')}</div>
      <div class="muted small" style="margin:0 2px 10px">${S.partners.length} partners · ${S.partners.filter((p) => p.stage === 'Referring').length} referring · ${S.leads.filter((l) => l.partnerId).length} referred leads</div>
      <div class="list">${list.map((p) => partnerCard({ ...p, referrals: Math.max(p.referrals || 0, refCount(p)) })).join('') || '<div class="empty">No partners yet. Add the realtors, estate lawyers and property managers you visit.</div>'}</div>
    `, { tab: 'partners', fab: '#/partner/new' });
    const qi = document.getElementById('pq');
    qi.addEventListener('input', () => { S.pq = qi.value; const pos = qi.selectionStart; viewPartners(); const n = document.getElementById('pq'); n.focus(); n.setSelectionRange(pos, pos); });
  }

  function viewPartner(id) {
    id = String(id || '').split('?')[0];
    const isNew = id === 'new';
    const p = isNew ? { stage: 'To visit', type: 'Realtor', notes: [] } : partner(id);
    if (!p) return go('#/partners');
    const ph = e164(p.phone);
    const refs = S.leads.filter((l) => l.partnerId === p.id);
    const f = (name, label, type = 'text') => `<label class="f">${label}</label><input class="in" name="${name}" type="${type}" value="${esc(p[name] || '')}">`;
    const thanks = `Hi ${first(p.name)}, it's ${S.me.name} from ${BIZ}. Thanks again for the referral, we really appreciate it. Anything your clients need cleared out, we're one text away.`;
    shell(isNew ? 'New partner' : (p.name || p.company), `
      ${isNew ? '' : `<div class="actions">
        <a class="act ${ph ? '' : 'dis'}" href="tel:${ph}"><span class="ic">📞</span>Call</a>
        <a class="act ${ph ? '' : 'dis'}" href="${smsHref(p.phone, '')}"><span class="ic">💬</span>Text</a>
        <a class="act ${p.email ? '' : 'dis'}" href="mailto:${esc(p.email || '')}"><span class="ic">✉️</span>Email</a>
        <a class="act ${p.address ? '' : 'dis'}" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(p.address || '')}" target="_blank" rel="noopener"><span class="ic">🧭</span>Directions</a>
      </div>`}
      <form id="pf">
        <label class="f">Stage</label>
        <div class="seg">${S.stages.map((s) => `<button type="button" class="${p.stage === s ? 'on' : ''}" data-stage="${s}">${s}</button>`).join('')}</div>
        <input type="hidden" name="stage" value="${esc(p.stage)}">
        <label class="f">Type</label><select class="in" name="type">${PARTNER_TYPES.map((t) => `<option ${p.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select>
        <div class="two"><div>${f('name', 'Contact name')}</div><div>${f('title', 'Title')}</div></div>
        ${f('company', 'Company / office')}
        <div class="two"><div>${f('phone', 'Phone', 'tel')}</div><div>${f('mobile', 'Cell', 'tel')}</div></div>
        <div class="two"><div>${f('email', 'Email', 'email')}</div><div>${f('website', 'Website')}</div></div>
        ${f('address', 'Office address')}
        <div class="two"><div>${f('area', 'Area')}</div><div>${f('nextTouch', 'Next visit / call', 'date')}</div></div>
        <div class="btns"><button class="btn full" type="submit">${isNew ? 'Add partner' : 'Save'}</button></div>
      </form>
      ${isNew ? '' : `
      ${p.unreadReferral ? `<div class="card task urgent"><div class="title" style="white-space:normal">🎉 ${esc(p.name || p.company)} sent you a referral</div><div class="btns"><button class="btn small-btn" data-pem="referral">✉️ Thank-you email</button><button class="btn ghost small-btn" data-ptext="referral">💬 Thank-you text</button><button class="btn ghost small-btn" id="refseen">Done</button></div></div>` : ''}
      <h2>Stay in touch</h2>
      <div class="btns"><button class="btn small-btn" data-pem="meet">✉️ Thank-you email</button><button class="btn ghost small-btn" data-ptext="meet">💬 Text from business number</button><button class="btn ghost small-btn" id="copyref">🔗 Copy their referral link</button></div>
      <div class="muted small" style="margin-top:6px">${p.metBy ? `Met by ${esc(p.metBy)} ${p.metAt ? fmtDay(p.metAt) : ''}. ` : ''}${p.thanked ? 'Thank-you sent ' + fmtDay(p.thanked) + '.' : 'No thank-you sent yet.'}</div>
      ${(p.cards || []).length ? `<div class="thumbs" style="grid-template-columns:repeat(2,1fr)">${p.cards.map((k) => `<div class="pth" data-key="${esc(k)}" style="aspect-ratio:1.75"><span>card</span></div>`).join('')}</div>` : ''}
      <h2>Log a visit or call</h2>
      <div class="card"><textarea class="in" id="pn" placeholder="e.g. Dropped 10 cards + Rocky flyer, met Sarah at front desk. Has 2 estates listing in spring."></textarea>
        <label class="f">Next touch</label><div class="seg">${[['+7 days', 7], ['+14 days', 14], ['+30 days', 30]].map(([t, n]) => `<button type="button" data-next="${n}">${t}</button>`).join('')}</div>
        <div class="btns"><button class="btn dark" id="logtouch">Save visit/call</button></div></div>
      ${refs.length ? `<h2>Referred leads (${refs.length})</h2><div class="list">${refs.map(leadCard).join('')}</div>` : ''}
      <h2>History</h2>
      ${(p.notes || []).map((n) => `<div class="note ${n.auto ? 'auto' : ''} ${n.out ? 'msg-out' : ''}"><div class="meta">${esc(n.by)} · ${new Date(n.at).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}</div><p>${esc(n.text)}</p></div>`).join('')}`}
    `, { tab: 'partners', back: true });
    const form = document.getElementById('pf');
    form.querySelectorAll('[data-stage]').forEach((b) => b.addEventListener('click', () => { form.stage.value = b.dataset.stage; form.querySelectorAll('[data-stage]').forEach((x) => x.classList.toggle('on', x === b)); }));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      if (!data.name && !data.company) return toast('Add a name or company');
      try { const r = await api('savePartner', { partner: { id: p.id || undefined, ...data } }); upsert(S.partners, r.partner); toast(r && r.calendar === 'created' ? 'Saved and added to Google Calendar' : r && r.calendar === 'error' ? 'Saved. Google Calendar did not update' : 'Saved'); if (isNew) go('#/partner/' + r.partner.id, true); else viewPartner(p.id); }
      catch (err) { toast(err.message); }
    });
    if (isNew) return;
    const textBody = (kind) => kind === 'referral' ? `Hi ${first(p.name)}, it's ${S.me.name} from ${BIZ}. Thank you so much for the referral, we really appreciate it and we'll take great care of them.` : `Hi ${first(p.name)}, it's ${S.me.name} from ${BIZ}. Great meeting you today! If a client or tenant ever needs a property cleared, send them our way: ${referLink(p)}`;
    const clearRef = async () => { if (p.unreadReferral) { const r = await api('savePartner', { partner: { id: p.id, unreadReferral: false } }); upsert(S.partners, r.partner); } };
    $app.querySelectorAll('[data-pem]').forEach((b) => b.onclick = () => emailSheet(p, b.dataset.pem, async () => { if (b.dataset.pem === 'referral') await clearRef().catch(() => {}); viewPartner(p.id); }));
    $app.querySelectorAll('[data-ptext]').forEach((b) => b.onclick = () => { const to = p.mobile || p.phone; if (!to) return toast('No phone number'); confirmSend({ to, who: p.name || p.company, partnerId: p.id, purpose: 'partner', body: textBody(b.dataset.ptext) }, async () => { await api('partnerEmailed', { id: p.id, kind: 'text', what: b.dataset.ptext === 'referral' ? 'a referral thank-you' : 'a thank-you for meeting', from: 'business number' }).then((r) => upsert(S.partners, r.partner)).catch(() => {}); if (b.dataset.ptext === 'referral') await clearRef().catch(() => {}); viewPartner(p.id); }); });
    document.getElementById('copyref').onclick = () => { const u = referLink(p); navigator.clipboard.writeText(u).then(() => toast('Referral link copied')).catch(() => toast(u)); };
    const rs = document.getElementById('refseen'); if (rs) rs.onclick = () => clearRef().then(() => viewPartner(p.id));
    (async () => { for (const t of $app.querySelectorAll('.pth')) { try { const r = (S.mediaCache && S.mediaCache[t.dataset.key]) || (await api('media', { key: t.dataset.key })).src; (S.mediaCache = S.mediaCache || {})[t.dataset.key] = r; t.style.backgroundImage = `url(${r})`; t.onclick = () => { const w = window.open(); if (w) w.document.write(`<img src="${r}" style="max-width:100%">`); }; } catch (e) {} } })();
    if (/[?&]email=1/.test(location.hash) && p.email) { history.replaceState(null, '', '#/partner/' + p.id); emailSheet(p, 'meet', () => viewPartner(p.id)); }
    let nextDays = 14;
    $app.querySelectorAll('[data-next]').forEach((b) => b.addEventListener('click', () => { nextDays = +b.dataset.next; $app.querySelectorAll('[data-next]').forEach((x) => x.classList.toggle('on', x === b)); }));
    document.getElementById('logtouch').addEventListener('click', async () => {
      const t = document.getElementById('pn').value.trim() || 'Visit/call logged.';
      try {
        await api('note', { kind: 'partner', id: p.id, text: t, touch: true });
        const stage = p.stage === 'To visit' ? 'Card dropped' : p.stage;
        const r = await api('savePartner', { partner: { id: p.id, nextTouch: addDays(today(), nextDays), stage } });
        upsert(S.partners, r.partner); toast('Logged'); viewPartner(p.id);
      } catch (err) { toast(err.message); }
    });
  }

  // ---------- results: which ads and sources turn into paid jobs ----------
  function viewResults() {
    if (S.me.role !== 'owner') return go('#/more', true);
    const t = today(), prev = new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 2, 1)).toISOString().slice(0, 7), m = S.rmonth == null ? t.slice(0, 7) : S.rmonth;
    const rows = PB.results(S.leads, S.docs, m, S.settings.spend), sum = (k) => rows.reduce((s, r) => s + r[k], 0), tag = (v, l) => `<button class="chip ${m === v ? 'on' : ''}" data-rm-month="${v}">${l}</button>`;
    shell('Results', `<div class="chips">${tag(t.slice(0, 7), 'This month')}${tag(prev, 'Last month')}${tag('', 'All time')}</div>
      <div class="card"><div class="title">${sum('leads')} leads · ${sum('booked')} booked · ${money(sum('paid'))} paid</div><p class="muted small">Leads count in the month they came in. Paid is what you marked as paid on invoices. With no invoice, it is the price on a finished job, or the deposit.</p></div>
      ${(() => { const p = PB.pipeline(S.leads, S.docs, m, t); return `${p.noPriceYet.length ? `<h2>Waiting for your price <b>${p.noPriceYet.length}</b></h2><div class="list">${p.noPriceYet.slice(0, 8).map((l) => `<div class="card" data-go="#/lead/${l.id}"><div class="row"><div class="grow"><div class="title">${esc(PB.who(l))}</div><div class="muted small">${esc(PB.shortJob(l) || '')}</div></div><b class="overdue">No price yet</b></div></div>`).join('')}</div>` : ''}<h2>Quotes waiting for a yes</h2>
      <div class="card"><div class="title">${p.waiting.length ? `${money(p.total) || '$0'} in ${p.waiting.length} quote${p.waiting.length === 1 ? '' : 's'}` : 'No quotes waiting'}</div>${p.noPrice ? `<p class="muted small" style="margin:4px 0 0">${p.noPrice} of them ha${p.noPrice === 1 ? 's' : 've'} no price saved.</p>` : ''}</div>
      ${p.waiting.length ? `<div class="list">${p.waiting.slice(0, 8).map((w) => `<div class="card" data-go="#/lead/${w.id}"><div class="row"><div class="grow"><div class="title">${esc(PB.who(w.l))}</div><div class="muted small">${esc(PB.shortJob(w.l) || '')}</div></div><div style="text-align:right"><b>${w.amount ? money(w.amount) : 'No price'}</b><div class="small ${w.days > 4 ? 'overdue' : 'muted'}">${w.days ? w.days + (w.days === 1 ? ' day' : ' days') : 'Today'}</div></div></div></div>`).join('')}</div>${p.waiting.length > 8 ? `<button class="btn ghost full" data-filter="Open" style="margin-bottom:10px">See the other ${p.waiting.length - 8}</button>` : ''}` : ''}
      ${p.saidNo.length ? `<h2>Said the price is too high <b>${p.saidNo.length}</b></h2><p class="muted small" style="margin:0 2px 8px">Offer less work for less money, or set them to Lost.</p><div class="list">${p.saidNo.slice(0, 8).map((w) => `<div class="card" data-go="#/lead/${w.id}"><div class="row"><div class="grow"><div class="title">${esc(PB.who(w.l))}</div><div class="muted small">${esc(PB.shortJob(w.l) || '')}</div></div><b>${money(w.amount)}</b></div></div>`).join('')}</div>` : ''}
      <h2>How we are closing</h2>
      <div class="card"><dl class="kv"><dt>Quotes that became jobs</dt><dd><b>${p.rate == null ? 'None yet' : `${p.booked} of ${p.quoted} (${p.rate}%)`}</b></dd><dt>Average finished job</dt><dd>${p.jobs ? money(p.avgJob) : 'None yet'}</dd><dt>Lost</dt><dd>${p.lostN}</dd></dl>
        ${p.lostN ? (p.lost.length ? `<div class="muted small" style="margin-top:8px">Why we lost them</div>${p.lost.map(([k, n]) => `<div class="row" style="padding:3px 0"><div class="grow">${esc(k)}</div><b>${n}</b></div>`).join('')}` : '') + (p.lostN > p.lostAsked ? `<div class="muted small" style="margin-top:6px">${p.lostN - p.lostAsked} with no reason saved.</div>` : '') : ''}</div>
      <h2>Where leads come from</h2>`; })()}
      <div class="list">${rows.map((r) => `<div class="card"><div class="title" style="white-space:normal">${esc(r.key)}</div><dl class="kv"><dt>Leads</dt><dd>${r.leads}</dd><dt>Quoted</dt><dd>${r.quoted}</dd><dt>Booked</dt><dd>${r.booked}</dd><dt>Paid</dt><dd>${money(r.paid)}</dd>${r.spend ? `<dt>Ad spend</dt><dd>${money(r.spend)}</dd><dt>Cost per booked job</dt><dd><b>${r.perBooked ? money(r.perBooked) : 'No booked job yet'}</b></dd>` : ''}</dl>
        ${m && / ad(:|$)|lead form/i.test(r.key) ? `<label class="f">Spent on this ad this month ($)</label><div class="btns"><input class="in" inputmode="decimal" data-spend="${esc(r.key)}" value="${r.spend || ''}"><button class="btn ghost" data-spendsave="${esc(r.key)}">Save</button></div>` : ''}</div>`).join('') || '<div class="empty">No leads in this time.</div>'}</div>`, { tab: 'more', back: true });
    $app.querySelectorAll('[data-rm-month]').forEach((b) => { b.onclick = () => { S.rmonth = b.dataset.rmMonth; viewResults(); }; });
    $app.querySelectorAll('[data-spendsave]').forEach((b) => { b.onclick = async () => { try { const el = [...$app.querySelectorAll('[data-spend]')].find((x) => x.dataset.spend === b.dataset.spendsave); const r = await api('saveSpend', { month: m, key: b.dataset.spendsave, amount: el.value }); S.settings.spend = r.spend; toast('Saved'); viewResults(); } catch (e) { toast(e.message); } }; });
  }

  // ---------- what the AI has learned: he keeps or drops each lesson ----------
  async function viewLearn(d) {
    if (S.me.role !== 'owner') return go('#/more', true);
    if (!d) { shell('What the AI has learned', '<div class="card muted">Loading…</div>', { tab: 'more', back: true }); try { d = await api('learnGet'); } catch (e) { return toast(e.message); } }
    if (!(location.hash || '').startsWith('#/learn')) return;
    const K = { pricing: 'Pricing', talking: 'Talking to customers', business: 'The business' }, fresh = d.lessons.filter((l) => l.status === 'new'), kept = d.lessons.filter((l) => l.status === 'on'), sc = d.score, r = d.lastReview;
    shell('What the AI has learned', `
      <div class="card"><div class="title">${sc.compared ? `Its price was close to yours on ${sc.close} of ${sc.compared} jobs` : 'Learning how you price'}</div><p class="muted" style="margin:4px 0 0">${sc.ready ? 'It is ready to try pricing small jobs by itself. Tell Claude when you want that on.' : 'It suggests a price only you see, then compares it with what you charge. When it is close on 8 out of 10 over at least 20 jobs, it is ready to price by itself.'}</p></div>
      ${fresh.length ? `<h2>New: keep or drop <b>${fresh.length}</b></h2>${fresh.map((l) => `<div class="card"><div>${esc(l.text)}</div><div class="muted small" style="margin-top:4px">${K[l.kind]} · ${esc(l.by)}</div><div class="btns" style="margin-top:8px"><button class="btn dark small-btn" data-keep="${l.id}">Keep</button><button class="btn ghost small-btn" data-drop="${l.id}">Drop</button></div></div>`).join('')}` : ''}
      <h2>It remembers</h2>${kept.length ? kept.map((l) => `<div class="card" style="display:flex;gap:10px;align-items:center"><div style="flex:1">${esc(l.text)}<div class="muted small">${K[l.kind]}</div></div><button class="btn ghost small-btn" data-drop="${l.id}">Drop</button></div>`).join('') : '<div class="card muted">Nothing yet. Tell the assistant "remember that…" or type it below.</div>'}
      <div class="card"><label class="f">Teach it something</label><textarea class="in" id="ltext" placeholder="Offer a second option before lowering a price"></textarea><div class="btns" style="margin-top:8px"><select class="in" id="lkind" style="width:auto">${Object.entries(K).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><button class="btn dark" id="ladd">Remember</button></div></div>
      <h2>Daily review</h2><div class="card"><p class="muted" style="margin:0">${r ? `${fmtDay(r.at.slice(0, 10))}: read ${r.chats} chat${r.chats === 1 ? '' : 's'}. ${esc(r.summary || '')}` : 'Every evening it reads the day’s chats and suggests what to do better.'}</p><div class="btns" style="margin-top:8px"><button class="btn ghost small-btn" id="lrev">Review now</button></div></div>
      ${d.prices.length ? `<h2>How you priced lately</h2>${d.prices.map((p) => `<div class="card" data-go="#/lead/${p.id}"><div>${esc(p.job || p.seen || 'Job')}</div><div class="muted small" style="margin-top:4px">You said ${p.prices.map((x) => '$' + x).join(', then ')}${p.suggested ? ` · AI thought $${p.suggested}` : ''} · ${esc(p.outcome)}</div></div>`).join('')}` : ''}`, { tab: 'more', back: true });
    const act = async (a, x) => { try { viewLearn(await api(a, x)); } catch (e) { toast(e.message); } };
    $app.querySelectorAll('[data-keep]').forEach((b) => { b.onclick = () => act('learnSet', { id: b.dataset.keep, status: 'on' }); });
    $app.querySelectorAll('[data-drop]').forEach((b) => { b.onclick = () => act('learnSet', { id: b.dataset.drop, status: 'off' }); });
    document.getElementById('ladd').onclick = () => act('learnAdd', { text: document.getElementById('ltext').value, kind: document.getElementById('lkind').value });
    document.getElementById('lrev').onclick = async (e) => {
      const b = e.target, was = (d.lastReview || {}).at; b.disabled = true; b.textContent = 'Reading the chats… about a minute';
      try { await api('learnReview'); for (let i = 0; i < 24; i++) { await new Promise((ok) => setTimeout(ok, 5000)); const n = await api('learnGet'); if ((n.lastReview || {}).at !== was) return viewLearn(n); } toast('Still reading, look again in a minute'); } catch (err) { toast(err.message); }
      b.disabled = false; b.textContent = 'Review now';
    };
  }

  function viewMore() {
    const owner = S.me.role === 'owner';
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    shell('More', `
      <div class="card"><div class="title">${esc(S.me.name)}</div><div class="muted">${owner ? 'Owner' : 'Crew'} · ${S.leads.length} leads · ${S.partners.length} partners</div>
        <div class="btns"><button class="btn ghost" id="refresh">↻ Refresh</button><button class="btn ghost" id="logout">Log out</button></div></div>
      ${standalone ? '' : `<div class="card"><div class="title">📲 Install on your phone</div><p class="muted">iPhone: tap Share → <b>Add to Home Screen</b>. Android: tap ⋮ → <b>Install app</b> (or Add to Home screen). It then opens like a normal app.</p>${S.installEvt ? '<button class="btn" id="install">Install now</button>' : ''}</div>`}
      ${owner ? '<div class="card" data-go="#/results"><div class="title">📊 Results</div><p class="muted">Quotes waiting, how often they become jobs, and which ads pay.</p></div>' : ''}
      ${owner ? '<div class="card" data-go="#/learn"><div class="title">🧠 What the AI has learned</div><p class="muted">Its lessons, how close its prices are to yours, and the daily review.</p></div>' : ''}
      ${owner ? `<h2>Credits and billing</h2><div class="card"><p class="muted" style="margin:0 0 6px">The CRM runs on these accounts. Tap one to see what is left or add money.</p>${[
        ['https://platform.claude.com/settings/billing', '🤖 Claude AI', 'WhatsApp, text and email replies, photo prices, estimates, Rocky'],
        ['https://console.twilio.com/us1/billing/manage-billing/billing-overview', '💬 Twilio', 'Text messages and the two (365) numbers'],
        ['https://elevenlabs.io/app/subscription', '📞 ElevenLabs', 'The AI that answers the phone'],
        ['https://app.netlify.com/teams', '🌐 Netlify', 'Hosts the website and this CRM'],
        ['https://business.facebook.com/billing_hub/payment_settings?asset_id=844229148318911', '📣 Meta ads', 'Facebook and Instagram ads']
      ].map(([u, n, d]) => `<a href="${u}" target="_blank" rel="noopener" style="display:block;padding:10px 0;border-top:1px solid var(--line);color:inherit;text-decoration:none"><b>${n}</b> <span class="muted">›</span><div class="muted small">${d}</div></a>`).join('')}</div>` : ''}
      <h2>Export</h2>
      <div class="btns"><button class="btn ghost" data-csv="leads">Leads (CSV)</button><button class="btn ghost" data-csv="partners">Partners (CSV)</button></div>
      ${owner ? `<h2>Team</h2>
      <div class="card">${S.users.map((u) => `<div class="row" style="padding:6px 0"><div class="grow">${esc(u.name)} <span class="muted small">${u.role}${u.email ? ' · ' + esc(u.email) : ''}</span></div><button class="btn ghost small-btn" data-prof="${esc(u.name)}">Email/title</button>${u.name !== S.me.name ? `<button class="btn ghost small-btn" data-rm="${esc(u.name)}">Remove</button>` : ''}</div>`).join('')}
        <form id="uf"><div class="two"><div><label class="f">Name</label><input class="in" name="name" required></div><div><label class="f">PIN (4–8 digits)</label><input class="in" name="pin" inputmode="numeric" pattern="\\d{4,8}" required></div></div>
        <div class="two"><div><label class="f">Work email</label><input class="in" name="email" type="email"></div><div><label class="f">Title</label><input class="in" name="title"></div></div>
        <label class="f">Cell</label><input class="in" name="phone" type="tel">
        <label class="f">Role</label><select class="in" name="role"><option value="crew">Crew</option><option value="owner">Owner (can manage team)</option></select>
        <div class="btns"><button class="btn dark" type="submit">Add / reset team member</button></div></form></div>` : ''}
      ${owner ? `<h2>WhatsApp link</h2>
      <div class="card"><div class="muted small">If you sign in to WhatsApp again or change phones, customers' messages can stop reaching the CRM. Tap to check.</div>
        <div class="btns"><button class="btn dark" type="button" id="waLink">Check WhatsApp link</button></div><div id="waLinkOut" role="status"></div></div>
      <h2>Business settings (quotes & invoices)</h2>
      <form id="bs" class="card">
        ${[['businessName', 'Business name'], ['phone', 'Phone'], ['email', 'Email'], ['website', 'Website'], ['address', 'Address on documents'], ['hstNumber', 'HST number (leave blank if not registered)']].map(([k, t]) => `<label class="f">${t}</label><input class="in" name="${k}" value="${esc(S.settings[k] || '')}">`).join('')}
        <div class="two"><div><label class="f">HST %</label><input class="in" name="hstRate" inputmode="decimal" value="${esc(S.settings.hstRate)}"></div><div><label class="f">Deposit %</label><input class="in" name="depositPct" inputmode="decimal" value="${esc(S.settings.depositPct)}"></div></div>
        <label class="f">Quote valid for (days)</label><input class="in" name="quoteValidDays" inputmode="numeric" value="${esc(S.settings.quoteValidDays)}">
        <label class="f">How customers pay (shown on invoices)</label><textarea class="in" name="paymentInstructions">${esc(S.settings.paymentInstructions || '')}</textarea>
        <label class="f">Quote terms (junk removal and cleanouts)</label><textarea class="in" name="quoteTerms">${esc(S.settings.quoteTerms || '')}</textarea>
        <label class="f">Quote terms (moving a heavy item)</label><textarea class="in" name="moveTerms">${esc(S.settings.moveTerms || '')}</textarea>
        <label class="f">Invoice terms</label><textarea class="in" name="invoiceTerms">${esc(S.settings.invoiceTerms || '')}</textarea>
        <div class="two"><div><label class="f">Your cell (replies forwarded + morning brief)</label><input class="in" name="ownerMobile" type="tel" value="${esc(S.settings.ownerMobile || '')}"></div><div><label class="f">Morning to-do text</label><select class="in" name="dailyBrief"><option value="on" ${S.settings.dailyBrief === 'on' ? 'selected' : ''}>On (7:30 AM)</option><option value="off" ${S.settings.dailyBrief !== 'on' ? 'selected' : ''}>Off</option></select></div></div>
        <label class="f">Film first text (when a booked job starts)</label><select class="in" name="filmReminder"><option value="on" ${S.settings.filmReminder !== 'off' ? 'selected' : ''}>On</option><option value="off" ${S.settings.filmReminder === 'off' ? 'selected' : ''}>Off</option></select>
        <label class="f">CPS AI texting (answers CPS texts, texts new CPS form leads first)</label><select class="in" name="cpsAiText">${[['off', 'Off'], ['test', 'Test: answers only your own phone'], ['on', 'On: answers every customer']].map(([v, t]) => `<option value="${v}" ${(S.settings.cpsAiText || 'test') === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
        <label class="f">WhatsApp AI (answers WhatsApp chats for CPS and GTA Junk)</label><select class="in" name="waAiText">${[['off', 'Off'], ['test', 'Test: answers only your own phone'], ['on', 'On: answers every customer']].map(([v, t]) => `<option value="${v}" ${(S.settings.waAiText || 'test') === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
        <label class="f">Email AI (answers customers who email info@)</label><select class="in" name="emailAi">${[['off', 'Off: only adds them to the CRM'], ['draft', 'Draft: writes the answer in Gmail, you send it'], ['on', 'On: sends the answer']].map(([v, t]) => `<option value="${v}" ${(S.settings.emailAi || 'draft') === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
        <label class="f">AI booking (puts the job in the CRM and your Google Calendar)</label><select class="in" name="aiBooking">${[['off', 'Off'], ['agreed', 'When you and the customer agree on price, day and time in the chat'], ['on', 'Also let the AI give rough prices and book by itself (GTA Junk)']].map(([v, t]) => `<option value="${v}" ${(S.settings.aiBooking || 'agreed') === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
        <label class="f">Google review link</label><input class="in" name="reviewUrl" value="${esc(S.settings.reviewUrl || '')}">
        <div class="btns"><button class="btn dark" type="submit">Save business settings</button></div></form>
      <h2>Estimating rates (video estimates)</h2>
      <form id="er" class="card"><div class="two">${[['minimum', 'Junk/garage minimum $'], ['estateMinimum', 'Estate minimum $'], ['hotTubMinimum', 'Hot tub from $'], ['perYard', '$ per cubic yard'], ['stairsPerFlight', 'Stairs $ per flight'], ['longCarry', 'Long carry $'], ['dismantlePerHour', 'Dismantle/demo $ per crew-hour'], ['heavyPerTonne', 'Heavy materials $ per tonne'], ['bobcatPerHour', 'Bobcat $ per hour'], ['excavatorPerHour', 'Excavator $ per hour'], ['binEach', 'Brick bin: you charge $'], ['binCost', 'Brick bin: costs you $'], ['binTonnes', 'Most tonnes in one brick bin'], ['mixBinCost', '40-yard garbage bin: costs you $'], ['mixBinTonnes', 'Tonnes included in it'], ['extraTonne', 'Each extra tonne $'], ['keepPct', 'Profit you want %'], ['labourPerHour', 'You bill per person per hour $'], ['crewDayPay', 'Crew pay per person per day $'], ['vehicleRemoval', 'Camper/trailer removal $'], ['trailerYards', 'Trailer size (cu yd)'], ['fullLoad', 'Full trailer, light junk $'], ['trailerTonnes', 'Most tonnes in your trailer'], ['weightRate', 'Heavy load: $ per extra tonne']].map(([k, t]) => `<div><label class="f">${t}</label><input class="in" name="${k}" inputmode="decimal" value="${esc((S.settings.estimator || {})[k])}"></div>`).join('')}</div>
        <div class="muted small">The AI measures the job; these rates turn it into a price. Starting values are placeholders, so set them to your real numbers.</div>
        <div class="btns"><button class="btn dark" type="submit">Save rates</button></div></form>` : ''}
      <h2>My profile (email signature)</h2>
      <form id="mp" class="card"><div class="two"><div><label class="f">Work email</label><input class="in" name="email" type="email" value="${esc(S.me.email || '')}" placeholder="you@gtajunkandpropertycleanout.ca"></div><div><label class="f">Title</label><input class="in" name="title" value="${esc(S.me.title || '')}" placeholder="Owner"></div></div>
        <label class="f">Cell on your signature</label><input class="in" name="phone" type="tel" value="${esc(S.me.phone || '')}">
        <div class="btns"><button class="btn dark" type="submit">Save profile</button></div></form>
      <h2>Change my PIN</h2>
      <form id="cp" class="card"><div class="two"><div><label class="f">Current PIN</label><input class="in" name="oldPin" type="password" inputmode="numeric" required></div><div><label class="f">New PIN</label><input class="in" name="newPin" type="password" inputmode="numeric" pattern="\\d{4,8}" required></div></div><div class="btns"><button class="btn dark" type="submit">Change PIN</button></div></form>
      <p class="muted small">Leads arrive automatically from the website forms, Rocky, and the AI phone line. Last sync ${ago(new Date(S.loaded).toISOString())}.</p>
    `, { tab: 'more' });
    document.getElementById('refresh').onclick = () => load().then(() => toast('Updated'));
    document.getElementById('logout').onclick = logout;
    const ib = document.getElementById('install'); if (ib) ib.onclick = () => { S.installEvt.prompt(); S.installEvt = null; };
    $app.querySelectorAll('[data-csv]').forEach((b) => b.onclick = () => csv(b.dataset.csv));
    $app.querySelectorAll('[data-prof]').forEach((b) => b.onclick = async () => {
      const u = S.users.find((x) => x.name === b.dataset.prof) || {};
      const email = prompt(`${u.name}'s work email:`, u.email || ''); if (email === null) return;
      const title = prompt(`${u.name}'s title (shown on emails):`, u.title || ''); if (title === null) return;
      const phone = prompt(`${u.name}'s cell (shown on emails):`, u.phone || ''); if (phone === null) return;
      try { const r = await api('saveProfile', { name: u.name, email, title, phone }); Object.assign(u, r.user); if (u.name === S.me.name) Object.assign(S.me, r.user); toast(r && r.calendar === 'created' ? 'Saved and added to Google Calendar' : r && r.calendar === 'error' ? 'Saved. Google Calendar did not update' : 'Saved'); viewMore(); } catch (err) { toast(err.message); }
    });
    $app.querySelectorAll('[data-rm]').forEach((b) => b.onclick = async () => { if (!confirm('Remove ' + b.dataset.rm + ' from the CRM?')) return; try { await api('removeUser', { name: b.dataset.rm }); await load(); } catch (e) { toast(e.message); } });
    const uf = document.getElementById('uf');
    if (uf) uf.onsubmit = async (e) => { e.preventDefault(); try { await api('addUser', Object.fromEntries(new FormData(uf))); toast('Team member saved'); await load(true); viewMore(); } catch (err) { toast(err.message); } };
    const wl = document.getElementById('waLink');
    if (wl) wl.onclick = async () => {
      const o = document.getElementById('waLinkOut'); wl.disabled = true; o.textContent = 'Checking…';
      try {
        const r = await api('waConnect'), p = r.phone || {};
        // Meta won't let the CRM read its on/off switch for messages, so the last real message is the proof.
        const last = S.leads.map((l) => (l.wa || {}).last).filter(Boolean).sort().pop();
        o.textContent = p.error ? `The CRM cannot reach your WhatsApp number. Meta says: ${p.error}` : `The CRM can reach ${p.display_phone_number || 'your number'}. Last customer message received: ${last ? new Date(last).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' }) : 'none yet'}. If customers wrote after that, messages are not coming through: send a "hi" from another phone and tap Refresh at the top.`;
      } catch (err) { o.textContent = err.message; }
      wl.disabled = false;
    };
    const bs = document.getElementById('bs');
    if (bs) bs.onsubmit = async (e) => { e.preventDefault(); try { const r = await api('saveSettings', { settings: Object.fromEntries(new FormData(bs)) }); S.settings = r.settings; toast('Settings saved'); } catch (err) { toast(err.message); } };
    const er = document.getElementById('er');
    if (er) er.onsubmit = async (e) => { e.preventDefault(); try { const r = await api('saveSettings', { settings: { estimator: Object.fromEntries(new FormData(er)) } }); S.settings = { ...S.settings, ...r.settings, estimator: { ...S.settings.estimator, ...(r.settings.estimator || {}) } }; toast('Rates saved'); } catch (err) { toast(err.message); } };
    const mp = document.getElementById('mp');
    mp.onsubmit = async (e) => { e.preventDefault(); try { const r = await api('saveProfile', Object.fromEntries(new FormData(mp))); Object.assign(S.me, r.user); const u = S.users.find((x) => x.name === r.user.name); if (u) Object.assign(u, r.user); toast('Profile saved'); } catch (err) { toast(err.message); } };
    const cp = document.getElementById('cp');
    cp.onsubmit = async (e) => { e.preventDefault(); try { const r = await api('changePin', Object.fromEntries(new FormData(cp))); S.token = r.token; try { localStorage.setItem('gtjcrm_token', r.token); } catch (x) {} toast('PIN changed'); cp.reset(); } catch (err) { toast(err.message); } };
  }

  function csv(kind) {
    const rows = kind === 'leads' ? S.leads : S.partners;
    const cols = kind === 'leads' ? ['created', 'status', 'name', 'phone', 'email', 'address', 'town', 'job', 'source', 'quote', 'price', 'visitDate', 'visitTime', 'jobDate', 'jobTime', 'crew', 'followUp', 'reviewAsked', 'details'] : ['created', 'stage', 'type', 'name', 'company', 'phone', 'email', 'address', 'area', 'lastTouch', 'nextTouch', 'referrals'];
    const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const text = [cols.join(','), ...rows.map((r) => cols.map((c) => q(r[c])).join(','))].join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = `gtj-${kind}-${today()}.csv`; a.click();
  }

  // ---------- login ----------
  async function renderLogin() {
    let setup = false;
    try { setup = (await api('status')).setupNeeded; } catch (e) {}
    $app.innerHTML = `<div class="login"><img class="logo wide" src="/assets/logo-horizontal-light.svg" alt="GTA Junk and Property Cleanout"><h1>CRM</h1><p>${setup ? 'First-time setup' : 'Log in with your name and PIN'}</p>
      <form id="lg">${setup ? '<label class="f">Setup code</label><input class="in" name="code" autocomplete="off" required>' : ''}
      <label class="f">Your name</label><input class="in" name="name" autocomplete="username" required value="${esc((() => { try { return localStorage.getItem('gtjcrm_name') || ''; } catch (e) { return ''; } })())}">
      <label class="f">${setup ? 'Choose a PIN (4–8 digits)' : 'PIN'}</label><input class="in" name="pin" type="password" inputmode="numeric" autocomplete="current-password" required>
      <div class="err" id="err"></div><button class="btn full" type="submit">${setup ? 'Set up' : 'Log in'}</button></form></div>`;
    const f = document.getElementById('lg');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(f));
      try {
        const r = await api(setup ? 'setup' : 'login', data);
        S.token = r.token; try { localStorage.setItem('gtjcrm_token', r.token); localStorage.setItem('gtjcrm_name', data.name); } catch (x) {}
        await load(true); go('#/today', true);
      } catch (err) { document.getElementById('err').textContent = err.message; }
    };
  }

  // ---------- router ----------
  function go(hash, replace) { if (replace) history.replaceState(null, '', hash); else location.hash = hash; render(); }
  function render() {
    if (!S.token) return renderLogin();
    if (!S.me) return load();
    if (/^#\/lead\/[^?]+\?share=1$/.test(location.hash)) { S.wantShare = true; history.replaceState(null, '', location.hash.split('?')[0]); }
    const [, view, id] = (location.hash || '#/today').split('/');
    window.scrollTo(0, 0);
    if (view === 'lead' && id !== 'new') S.jobPage = { hash: location.hash, at: Date.now() }; else if (view !== 'ask') S.jobPage = null;
    if (isCrew()) return view === 'ask' ? viewAssistant() : view === 'lead' ? viewCrewJob(id) : view === 'more' ? viewCrewMe() : viewCalendar();
    if (view === 'leads') return viewLeads();
    if (view === 'lead') return viewLead(id);
    if (view === 'jobs' || view === 'calendar') return viewCalendar();
    if (view === 'ask') return viewAssistant();
    if (view === 'doc') return viewDoc(id);
    if ((view || '').startsWith('walk')) return viewWalk();
    if (view === 'partners') return viewPartners();
    if (view === 'partner') return viewPartner(id);
    if (view === 'scan') return viewScan();
    if (view === 'shot') return viewShot();
    if (view === 'more') return viewMore();
    if (view === 'results') return viewResults();
    if (view === 'learn') return viewLearn();
    return viewToday();
  }
  // The assistant may change the lead that is open on screen. Boxes he has not touched take the new value,
  // so pressing Save later can never put the old one back. Boxes he is editing are left alone.
  function syncLeadForm() {
    const form = document.getElementById('lf'), l = lead((location.hash || '').split('/')[2]); if (!form || !l || !S.formBase || S.formBase.id !== l.id) return;
    for (const k of Object.keys(S.formBase.v)) {
      const el = form.elements[k]; if (!el) continue; const now = String(l[k] || (k === 'biz' ? 'gtj' : ''));
      if (el.value !== S.formBase.v[k] || now === S.formBase.v[k]) continue;
      el.value = now; S.formBase.v[k] = el.value;
      if (k === 'status') form.querySelectorAll('[data-status]').forEach((x) => x.classList.toggle('on', x.dataset.status === now));
    }
    const facts = $app.querySelector('.lfacts'), ss = document.getElementById('stsel'); if (facts) facts.innerHTML = leadFacts(l);
    if (ss && ss.value !== l.status && document.activeElement !== ss) { ss.value = l.status; ss.className = 'pill s-' + l.status; }
  }
  function softRefresh() {
    // Re-render list views after a background sync; leave forms alone so typing isn't lost.
    const v = (location.hash || '#/today').split('/')[1] || 'today';
    syncLeadForm();
    const list = document.getElementById('jnlist'), open = v === 'lead' && lead((location.hash || '').split('/')[2]);
    if (list && open) list.innerHTML = jobLog(open); // new job notes show without touching what he is typing
    if (isCrew() && v === 'lead' && open && !document.querySelector('.sheet-bg')) { const y = window.scrollY; viewCrewJob(open.id); window.scrollTo(0, y); return; }
    if (['today', 'leads', 'calendar', 'partners'].includes(v) && !document.activeElement.matches('input,textarea,select')) render();
  }
  window.addEventListener('hashchange', () => { if (S.panel) closePanel(); if (askPage()) S.needTap = false; else if (!S.live) hush(); render(); drawBar(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) {
      // The photo picker covers the app for a moment: pause, don't hang up.
      if (S.picking && Date.now() - S.picking < 3000) { if (S.rec) { const r = S.rec; S.rec = null; try { r.abort(); } catch (e) {} } return; }
      if (!M) stopLive(); // the phone's own listening can't run in the background; the open mic can
    } else if (S.live && !S.picking) { if (S.ac && S.ac.state !== 'running') S.ac.resume(); try { navigator.wakeLock.request('screen').then((w) => { if (S.live) S.wake = w; else w.release(); }).catch(() => {}); } catch (e) {} }
    else if (S.live && S.picking) setTimeout(() => { if (S.picking) { S.picking = 0; liveListen(); } }, 2500); });
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-talk]')) return talk();
    const g = e.target.closest('[data-go]'); if (g) { e.preventDefault(); if (g.hasAttribute('data-newwalk')) S.walk = null; if (g.hasAttribute('data-newshot')) S.shot = null; return go(g.dataset.go); }
    if (e.target.closest('[data-back]')) return history.length > 1 ? history.back() : go('#/today');
    const bz = e.target.closest('[data-biz]'); if (bz) { S.biz = bz.dataset.biz; return viewLeads(); }
    const fl = e.target.closest('[data-filter]'); if (fl) { S.filter = fl.dataset.filter; S.q = ''; return location.hash === '#/leads' ? viewLeads() : go('#/leads'); }
    const tk = e.target.closest('[data-task]'); if (tk) { const t = (S.tasks || allTasks()).find((x) => x.id === tk.dataset.task); if (t) doTask(t).catch((err) => toast(err.message)); return; }
    const pf = e.target.closest('[data-pfilter]'); if (pf) { S.pfilter = pf.dataset.pfilter; return viewPartners(); }
  });
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.installEvt = e; });
  setInterval(() => { if (S.me && document.visibilityState === 'visible') load(true).catch(() => {}); }, 60000);
  document.addEventListener('visibilitychange', () => { if (S.me && document.visibilityState === 'visible' && Date.now() - S.loaded > 15000) load(true).catch(() => {}); });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/crm/sw.js', { scope: '/crm/' }).catch(() => {});
  render();
})();
