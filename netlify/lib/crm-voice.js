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
    const used = ((await store.get(key, { type: 'json' })) || {}).chars || 0;
    if (used + t.length > MONTHLY_CAP) return { off: 'monthly free limit reached' };
    const token = await gcal.tokenFor('https://www.googleapis.com/auth/cloud-platform');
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
module.exports = { speak, spoken, MONTHLY_CAP };
