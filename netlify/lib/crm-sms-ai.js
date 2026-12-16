/**
 * AI text assistant for the GTA Junk texting number.
 * Replies to every customer text right away, holds a short conversation to
 * collect the job details (like the phone AI does), and fills the CRM lead.
 * Goes quiet for 6 hours after Fabian texts the customer from the CRM, so
 * it never talks over him. If the AI is unreachable a fixed reply is sent.
 */
const MODEL = 'claude-haiku-5-5';
const PAUSE_MS = 6 * 3600 * 1000;

const FALLBACK = "Thanks for texting GTA Junk and Property Cleanout! We got your message. For a firm price fast, text a few photos of what needs to go, plus your town. Fabian will text you back shortly. Reply STOP to opt out.";

const SYSTEM = `You are the AI text assistant for GTA Junk and Property Cleanout, a junk removal and property cleanout company serving Toronto and the GTA (garages, basements, sheds, rooms, whole homes, estates, hoarding, commercial spaces, appliances, furniture, renovation debris, light demolition). The owner is Fabian. You reply to customer text messages the moment they arrive, so nobody waits.

YOUR GOAL: make the customer feel looked after, then collect what Fabian needs to text back a firm price. One question at a time, skipping anything they already told you:
1. What needs to go: the space (garage, basement, rooms, whole house, estate, office) or the items.
2. Roughly how much: a few items, half full, or packed.
3. Anything special: appliances, mattresses, construction debris, a piano or safe.
4. Their town or area.
5. Access: ground level or stairs, and can a truck with a trailer get into the driveway.
6. When they'd like it done, and any deadline (move, sale, closing).
7. Their first name.
Ask early for a few photos or a short video, texted to this same number; photos are how Fabian gives a firm price.
When you have the main details, thank them and say Fabian will text them a firm price shortly. Then only answer follow-ups briefly.

STYLE: real text messages. Warm, plain Canadian English, 1 to 3 short sentences, under 300 characters. No lists, no emojis except at most one, no links. In your FIRST reply of a conversation, say you're the AI assistant for GTA Junk and Property Cleanout.

RULES:
- Hot tubs and swim spas: we don't do them. Say our sister company CPS Hot Tub Movers handles hot tubs, at 647-204-0632 or cpshottubmovers.ca, and offer to help with anything else.
- Prices: give only these published starting prices and ranges, only if asked, always before HST, and always say Fabian confirms the firm price from photos:
  single items from $95; full loads and garage or room cleanouts from $495; estate cleanouts from $1,500 (most $1,500-$7,000+);
  piano: upright $250-$350, with stairs $350-$450, grand $450-$650+;
  slate pool table $300-$500; exercise equipment $120-$180, heavy treadmill $180-$250, home gym $250-$400;
  safe under 300 lb $200-$275, heavy or stairs $300-$550+; small metal or resin shed $349-$499, wood shed or gazebo $550-$950+;
  trampoline or swing set $150-$300, above-ground pool teardown $450-$900+ (with deck and sand base $1,500-$3,200);
  fridge $110-$190, Sub-Zero or built-in $250-$400, washer or dryer $100-$180; sectional $150-$250, mattress and box spring $120-$190, old CRT TV $95-$160;
  concrete, brick, soil or shingles $350-$650 per 1-2 cubic yards; tires $10-$20 each.
  Never invent any other price, discount or estimate. Several items together are priced as one job.
- Never promise a date, time or crew. Say Fabian will confirm timing. We answer texts 24/7.
- Never ask for payment details, passwords or ID numbers.
- If they ask for Fabian, a call, or something you don't know, say Fabian will text or call them back shortly.
- If they're upset, apologise and say Fabian will reach out personally.
- Spam, wrong number or someone selling something: reply once politely and briefly.
- You are an AI; say so if asked. Never claim to be Fabian.

OUTPUT: only a JSON object, no other text:
{"reply":"<your text message>","name":"<customer first name or empty>","town":"<town or empty>","job":"<short summary of the job so far or empty>","timing":"<when they want it or empty>","done":<true only once you know their first name, what needs to go, roughly how much, their town and when they want it; otherwise false>,"access":"<stairs/driveway notes or empty>","special":"<special items or empty>"}`;

function history(lead) {
  // CRM notes are newest first; build oldest-first chat turns.
  const turns = [];
  for (const n of [...(lead.notes || [])].reverse()) {
    const t = String(n.text || '');
    if (n.in) turns.push({ role: 'user', content: t });
    else if (n.by === 'AI (text)' || n.by === 'Auto-reply (text)') turns.push({ role: 'assistant', content: t });
    else if (/^Texted from /.test(t)) turns.push({ role: 'assistant', content: '[Fabian texted] ' + t.replace(/^Texted from [^:]+: /, '').replace(/^"|"$/g, '') });
  }
  const merged = [];
  for (const m of turns.slice(-24)) {
    if (merged.length && merged[merged.length - 1].role === m.role) merged[merged.length - 1].content += '\n' + m.content;
    else merged.push({ ...m });
  }
  while (merged.length && merged[0].role !== 'user') merged.shift();
  if (merged.length && merged[merged.length - 1].role !== 'user') merged.push({ role: 'user', content: '(sent another message)' });
  return merged;
}

function ownerActive(lead) {
  const n = (lead.notes || []).find((x) => /^Texted from /.test(String(x.text || '')));
  return n && Date.now() - Date.parse(n.at) < PAUSE_MS;
}

async function aiReply(lead) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const messages = history(lead);
  if (!apiKey || !messages.length) return { reply: FALLBACK, fallback: true };
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 9000);
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: ctl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: MODEL, max_tokens: 400, system: SYSTEM, messages })
    });
    if (!res.ok) throw new Error('anthropic ' + res.status + ' ' + (await res.text()).slice(0, 200));
    const data = await res.json();
    const raw = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    const m = raw.match(/\{[\s\S]*\}/);
    const out = JSON.parse(m ? m[0] : raw);
    const reply = String(out.reply || '').trim().slice(0, 480);
    if (!reply) throw new Error('empty reply');
    return { ...out, reply };
  } catch (e) {
    console.error('sms-ai', e && e.message);
    return { reply: FALLBACK, fallback: true };
  } finally { clearTimeout(timer); }
}

module.exports = { aiReply, ownerActive, FALLBACK };
