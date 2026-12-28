/**
 * Natural voice for the CRM assistant: Google Text-to-Speech (Chirp 3 HD), signed in with the same
 * Google service account as the calendar. The first 1 million characters a month are free, so this
 * stops at 900,000 and the app goes back to the phone's own voice: it can never run up a bill.
 * ElevenLabs is not used here on purpose: its credits are shared with the AI phone line.
 */
const gcal = require('./crm-gcal');
const MONTHLY_CAP = 900000, MAX = 900;
const VOICE = 'en-US-Chirp3-HD-Charon';

// What is read aloud: no links, markdown or emoji.
const spoken = (t) => String(t || '').replace(/https?:\/\/\S+/g, 'the link').replace(/[*_#`>|]/g, '').replace(/\p{Extended_Pictographic}/gu, '').replace(/\s+/g, ' ').trim().slice(0, MAX);

// Returns { src } (an mp3) or { off: reason }. Never throws: no voice must never mean no answer.
async function speak(store, text) {
  const t = spoken(text);
  if (!t) return { off: 'nothing to say' };
  const key = 'voice-use/' + new Date().toISOString().slice(0, 7);
  try {
    const [rec, token] = await Promise.all([store.get(key, { type: 'json' }), gcal.tokenFor('https://www.googleapis.com/auth/cloud-platform')]);
    const used = (rec || {}).chars || 0;
    if (used + t.length > MONTHLY_CAP) return { off: 'monthly free limit reached' };
    if (!token) return { off: 'not set up' };
    // Counted before the call, so a failure can only make the limit safer.
    await store.setJSON(key, { chars: used + t.length });
    const res = await fetch('https://texttospeech.googleapis.com/v1/text:synthesize', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: { text: t }, voice: { languageCode: 'en-US', name: VOICE }, audioConfig: { audioEncoding: 'MP3' } })
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.audioContent) { const e = (j.error && j.error.message) || String(res.status); console.error('voice', e.slice(0, 200)); return { off: e.slice(0, 200) }; }
    return { src: 'data:audio/mpeg;base64,' + j.audioContent };
  } catch (e) { console.error('voice', e && e.message); return { off: 'voice service problem' }; }
}
// Same split as the app: a short first piece, so the reply and its first words travel together.
const plainAbbr = (t) => String(t).replace(/\b([aApP])\.\s?[mM]\.(?=(\s+[A-Z])?)/g, (m, l, next) => l.toUpperCase() + 'M' + (next ? '.' : '')).replace(/\b(St|Rd|Ave|Dr|Mr|Mrs|Ms|Blvd|approx|vs|No)\.(?=\s)/g, '$1');
function firstPart(raw) {
  const text = plainAbbr(raw);
  let cur = '';
  for (const x of (String(text).match(/[^.!?]+(?:[.!?]+(?=\s|$)|[.!?]+|$)/g) || [String(text)])) { cur += x; if (/[.!?]\s*$/.test(cur) && cur.trim().length >= 25) break; }
  return cur.trim();
}

// The next piece that can be spoken from an answer still being written: one sentence to start, longer ones after.
// Returns { text, used } or null when there is not enough yet. all: nothing more is coming.
function nextPiece(buf, n, all) {
  const min = n ? 40 : 8, re = /[.!?]+["')]*(?=\s)|\n+/g; let m;
  while ((m = re.exec(buf))) {
    const end = m.index + m[0].length, head = buf.slice(0, end);
    if (/\b(St|Rd|Ave|Dr|Mr|Mrs|Ms|Blvd|approx|vs|No|[ap]\.m|[ap])\.$/i.test(head) || head.trim().length < min) continue;
    return { text: head.trim(), used: end };
  }
  return all && buf.trim() ? { text: buf.trim(), used: buf.length } : null;
}

/**
 * Listening: Google Speech-to-Text v1. The first 60 minutes a month are free; this stops at 55
 * and the app goes back to the phone's own listening. Only the words said are sent, never silence.
 */
const HEAR_CAP = 55 * 60;
async function hear(store, body) {
  const check = !!body.check;
  const audio = check ? Buffer.alloc(16000).toString('base64') : String(body.audio || '');
  if (!audio || audio.length > 2600000) return { text: '' };
  const secs = Math.ceil(audio.length * 0.75 / 32000);
  const key = 'voice-use/hear-' + new Date().toISOString().slice(0, 7);
  try {
    const [rec, token] = await Promise.all([store.get(key, { type: 'json' }), gcal.tokenFor('https://www.googleapis.com/auth/cloud-platform')]);
    const used = (rec || {}).secs || 0;
    if (used + secs > HEAR_CAP) return { off: 'monthly free limit reached' };
    if (!token) return { off: 'not set up' };
    await store.setJSON(key, { secs: used + secs });
    const hints = ['GTA Junk', 'CPS Hot Tub Movers', 'cleanout', 'site visit', 'hot tub', 'Davenport', 'Etobicoke', 'Scarborough', 'Markham', 'Vaughan', 'Mississauga', ...(Array.isArray(body.hints) ? body.hints.slice(0, 60).map((h) => String(h).slice(0, 60)) : [])];
    const res = await fetch('https://speech.googleapis.com/v1/speech:recognize', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: { encoding: 'LINEAR16', sampleRateHertz: 16000, languageCode: 'en-US', model: 'latest_long', enableAutomaticPunctuation: true, speechContexts: [{ phrases: hints }] }, audio: { content: audio } })
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { const e = (j.error && j.error.message) || String(res.status); console.error('hear', e.slice(0, 200)); return { off: e.slice(0, 200) }; }
    return { text: (j.results || []).map((r) => ((r.alternatives || [])[0] || {}).transcript || '').join(' ').replace(/\s+/g, ' ').trim() };
  } catch (e) { console.error('hear', e && e.message); return { off: 'listening service problem' }; }
}
module.exports = { nextPiece, speak, spoken, firstPart, hear, MONTHLY_CAP, HEAR_CAP };
