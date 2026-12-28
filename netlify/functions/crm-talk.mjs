// A live voice call with the CRM assistant. The answer comes back piece by piece, already spoken,
// so it starts talking while the rest is still being written. One JSON object per line:
// { say, src } a piece to play, { end: { reply, pending, docs, changed } } when it is done.
import { getStore } from '@netlify/blobs';
import core from '../lib/crm-core.js';
import assistant from '../lib/crm-assistant.js';
import lib from '../lib/crm-lib.js';
import gcal from '../lib/crm-gcal.js';
import voice from '../lib/crm-voice.js';

const MODEL = 'claude-sonnet-5-6'; // quicker to start talking; typed questions stay on Opus

export default async (req) => {
  if (req.method !== 'POST') return new Response('{"error":"POST only"}', { status: 405 });
  const store = getStore({ name: 'crm', consistency: 'strong' });
  const me = await core.verify(store, (req.headers.get('authorization') || '').replace(/^Bearer /, ''));
  if (!me) return new Response('{"error":"Please log in"}', { status: 401, headers: { 'Content-Type': 'application/json' } });
  let body; try { body = await req.json(); } catch (e) { return new Response('{"error":"bad json"}', { status: 400 }); }
  if (body.warm) { await Promise.all([lib.listRecords(store, 'lead/'), gcal.tokenFor('https://www.googleapis.com/auth/cloud-platform')]).catch(() => {}); return new Response(null, { status: 204 }); }
  const enc = new TextEncoder(), t0 = Date.now();
  const stream = new ReadableStream({
    async start(ctl) {
      const send = (o) => { try { ctl.enqueue(enc.encode(JSON.stringify({ ...o, ms: Date.now() - t0 }) + '\n')); } catch (e) { /* he hung up */ } };
      let buf = '', n = 0, line = Promise.resolve(); // spoken pieces leave in order, each one prepared as soon as it is written
      const piece = (text) => { n++; const src = voice.speak(store, text).then((r) => r.src || '').catch(() => ''); line = line.then(async () => send({ say: text, src: await src })); };
      const cut = (all) => { for (;;) { const p = voice.nextPiece(buf, n, all); if (!p) return; buf = buf.slice(p.used); if (p.text) piece(p.text); } };
      try {
        const out = await assistant.runAssistant({ store, me, history: body.history, page: body.page, model: body.model === 'opus' ? undefined : MODEL, onText: (t) => { buf += t; cut(false); }, onPause: () => cut(true) });
        cut(true); if (!n && out.reply) piece(out.reply.slice(0, 600)); await line; send({ end: out });
      } catch (e) { console.error('talk', e && e.message); await line; send({ error: 'The assistant had a problem. Try again.' }); }
      ctl.close();
    }
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } });
};

export const config = { path: '/api/crm-talk' };
