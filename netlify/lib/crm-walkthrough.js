/**
 * Video walkthrough estimator for the GTA Junk CRM (internal, for Fabian/crew).
 * The phone extracts still frames from the walkthrough video (Meta glasses or
 * phone camera) and sends them with the estimator's notes. Claude reads the
 * job; THIS FILE does the pricing math from the owner's estimating settings,
 * so the suggestion is consistent and every number is shown as a breakdown
 * the estimator can change before anything goes to the customer.
 */
const crypto = require('crypto');
const { clean, newId } = require('./crm-lib');
const { getSettings, num } = require('./crm-docs');
const materials = require('./crm-materials');

const MODEL = 'claude-sonnet-5-6';
const MAX_FRAMES = 60; // across all the videos of one job

const ESTIMATOR_DEFAULTS = {
  ...materials.DEFAULTS,
  minimum: 495,         // junk removal / garage: The Clear-Out starts at $495
  estateMinimum: 1500,  // minimum charge for estate cleanouts only
  hotTubMinimum: 550,   // hot tub removal from $550
  perYard: 85,          // $ per loose cubic yard removed (labour + loading + haul + disposal)
  trailerYards: 16.5,   // 12 ft x 8 ft trailer, 56 in sides (~448 cu ft level-full)
  stairsPerFlight: 150, // per flight carried, applied once per job
  longCarry: 150,       // carry over ~75 ft / no close parking
  dismantlePerHour: 120,// dismantling / light demo per crew-hour beyond simple removal
  heavyPerTonne: 180,   // soil, concrete, shingles, tile (scale tickets)
  // Big-job extras. 0 = Fabian has not set a rate, so the app asks for the price instead of guessing.
  bobcatPerHour: 120,   // Fabian, Dec 25 2026: rough rate, he can change it
  excavatorPerHour: 0,
  binEach: 1000,        // what the customer pays for one brick/concrete bin, haulage and dumping included (Fabian, Dec 25 2026)
  // His budget uses the HIGHEST published prices, never the cheapest or the average (Fabian, Dec 25 2026). Before HST.
  binCost: 750,         // 14 yd clean brick/concrete/soil bin, flat, dumping included (others $500 to $650)
  mixBinCost: 750,      // 40 yd mixed garbage bin (others from $495)
  mixBinTonnes: 3.5,    // tonnes included in that bin
  extraTonne: 155,      // each tonne over
  junkTonnePerYard: 0.15, // loose garbage, on the heavy side
  dumpPerTonne: 190,    // small jobs taken to a City drop-off in the trailer
  keepPct: 30,          // profit to aim for, share of the price. Our starting point: he can change it
  binTonnes: 10,        // most brick or concrete to put in one bin. Our assumption: he should confirm it with his bin company
  vehicleRemoval: 0,    // camper, trailer, boat or vehicle removal, each
  labourPerHour: 75,    // what Fabian bills per person per hour when he sends two or more
  crewDayPay: 350,      // he pays $250 to $350 a day and budgets the top. His side only, never on a quote
  bigJobYards: 40,      // loose yards from which a job needs more than trailer trips
  confidenceBuffer: { high: 1.0, medium: 1.12, low: 1.25 }
};

const PROMPT = `You are the estimating assistant for GTA Junk and Property Cleanout, a premium junk removal, estate/property/garage/hoarding (non-biohazard) cleanout and light demolition company in Toronto. You are looking at still frames from the OWNER'S OWN walkthrough video of a customer's job (filmed on Meta glasses or a phone), plus his spoken/typed notes. There may be several videos of the same job: each picture says which video it is from and when. Look at every video. They often overlap or show the same pile from another side, so count each thing once, and add up the areas that are different. Your read goes into an internal quote that he will check and edit before the customer sees it.

Return ONLY one JSON object, no markdown:
{
  "job_type": "junk removal" | "estate cleanout" | "garage cleanout" | "basement cleanout" | "hoarding cleanout" | "commercial cleanout" | "light demolition" | "hot tub removal" | "other",
  "areas": ["short names of the rooms/areas seen, e.g. basement, garage, backyard shed"],
  "items": [{"label": "plain item or group", "quantity": <int>, "bulk": "small"|"medium"|"large"}],
  "cubic_yards": <number, loose volume of everything to remove, what you can see plus what the notes say>,
  "materials": [{"type": ${materials.typeList}, "yards": <number, loose cubic yards of this material>, "where": "short place name", "how": "what you saw and how you sized it, e.g. '15 contractor bags of wood scraps, about 3 cu yd'"}] (EVERYTHING that is going, light and heavy, split by what it is made of. The yards must add up to cubic_yards. Each pile once),
  "heavy": [{"what": "red brick" | "concrete" | "block" | "patio stone" | "soil" | "shingles" | "tile" | "other", "where": "short place name", "how": "how you sized it, e.g. 'pile about 6 ft x 4 ft x 2 ft, next to a 4 ft fence' or 'about 300 loose bricks'", "tonnes": <number>}] (every pile of heavy material you can see, one entry each, the same pile only once; empty if none),
  "heavy_tonnes": <number, the total of the list above, else 0>,
  "heavy_low": <number, the least it could be>, "heavy_high": <number, the most it could be, counting parts you cannot see>,
  "stairs_flights": <int, flights the crew must carry down/up, from frames or notes>,
  "long_carry": <true|false, long walk to the truck, no driveway access, laneway, condo elevator>,
  "dismantle_hours": <number, crew-hours of dismantling/demolition beyond simple carry-out, else 0>,
  "equipment": [{"type": "bobcat" | "excavator", "hours": <number>}] (only when piles of brick, concrete, soil or debris are too big or heavy to load by hand, else empty),
  "bins": <int, roll-off bins this really needs because of the weight or volume, else 0. Clean brick/concrete and mixed garbage go in separate bins>,
  "vehicles": ["campers, trailers, boats, vehicles or sheds-on-wheels that may have to go, else empty. Plain name only, like 'camper trailer': no plate numbers, no comments"],
  "crew_size": <int, 2-4>,
  "onsite_hours": <number, total hours on site for that crew incl. loading and a broom sweep>,
  "hazards": ["visible or mentioned: paint/solvents, propane, chemicals, fuel, suspected asbestos, mould, biohazard/sharps/pest waste"],
  "confidence": "high"|"medium"|"low",
  "missing": ["what you could not see that could change the price, e.g. 'far side of garage', 'what's inside closets'"],
  "scope_for_quote": "3-6 short lines in plain English for the customer's written quote: what's being removed, from where, what's included (loading, haul-away, disposal/recycling/donation, broom sweep), and anything excluded (e.g. items they are keeping). The customer reads this: be polite and neutral. No prices, no plate numbers, no names, no remarks about people living there, and never the word hoarding.",
  "summary_for_owner": "2-3 sentences for the owner: the job, volume in trailer loads, main time drivers, risks."
}
Materials: name what each pile is really made of, because the price depends on weight. Look at bag shape (rubble bags are small, lumpy and sit flat; clothes or wood bags are tall and pointy), colour, dust, broken edges, water stains. Wet or rained-on wood, drywall or soil uses the wet type. Gypsum board is drywall; lath with a hard thick coat is plaster. If you cannot see inside a bag or a covered pile, choose the most likely type, set confidence to low, and put "what is in the bags" in missing. A full 42-gallon contractor bag is about 0.2 cubic yards. Never call something light just because it is in bags.
Heavy material: the owner cannot weigh it, so working out the tonnes is your job. Never leave it blank and never ask him for it. Size each pile against something of known size in the picture (a standard red brick is 8 x 4 x 2.5 inches, a concrete block 16 x 8 x 8, a pallet 48 x 40, a door 80 high, a fence panel 4 to 6 ft, a tire about 26 across), then convert. Weights: loose brick or broken concrete about 1.2 tonnes per cubic yard, neatly stacked brick about 1.5, solid concrete 1.8, one red brick about 2 kg, one concrete block about 16 kg, a 2 ft x 2 ft patio stone about 40 kg, damp soil 1.3 per cubic yard, shingles about 0.4 per cubic yard loose. Piles are usually cones or slopes, not boxes: take about half of length x width x height. A pile seen through a fence or partly buried widens the low-high range; say so in "how". Brick or concrete the owner says is staying does not count.
Volume reference: fridge ~0.7 yd³, 3-seat sofa ~1.5, queen mattress+box ~1, pickup bed heaped ~3, single-car garage packed to shoulder height ~15-20, our 12 ft x 8 ft trailer with 56-inch sides holds ~16.5 loose yd³ level-full. Report what is really there; don't pad (pricing adds its own buffer) and don't lowball. The ticked checklist items can carry the owner's own answers after a colon (what stays, access, parking, timing): treat them like his notes, use them in the scope, and do not list something as missing once he has answered it. Trust the owner's notes over the frames when they conflict (e.g. "there's a second room just like this"). If biohazard, sharps, trauma or heavy pest waste is involved, list it in hazards: the company does not do that work.`;

// Settings saved before Nov 2026 stored minimum = 1500 for every job. The
// $1,500 minimum is now estate-only, so read an old saved 1500 as the estate
// minimum and fall back to the $495 Clear-Out floor for everything else.
function estimatorFrom(settings) {
  const saved = { ...((settings && settings.estimator) || {}) };
  if (Number(saved.minimum) === 1500 && saved.estateMinimum == null) { delete saved.minimum; saved.estateMinimum = 1500; }
  const est = { ...ESTIMATOR_DEFAULTS, ...saved };
  est.confidenceBuffer = { ...ESTIMATOR_DEFAULTS.confidenceBuffer, ...(saved.confidenceBuffer || {}) };
  return est;
}

const SMALL_LOADS = [[2, 195], [4, 295], [6, 395]]; // up to 10, 20 and 30 bags
const YARD_TONNES = 1.2; // loose broken concrete / brick, rough
// A quote line must never carry a plate number or an internal remark.
const plain = (v) => clean(v, 120).replace(/\([^)]*\)/g, '').replace(/[,;–-]?\s*(licen[cs]e\s+)?plate\b.*$/i, '').replace(/[,;–-]?\s*(removal\s+)?(not|un)\s*-?confirmed.*$/i, '').replace(/\s+/g, ' ').replace(/[\s,;–-]+$/, '').trim();
const given = (v) => v !== undefined && v !== null && String(v).trim() !== '';
// Everyday loads (up to about two trailers): priced from what it is made of. Estates, hoarding, demolition,
// machines, vehicles and very big jobs keep the full estimate below, because the work is more than a load.
function loadPrice(read, est, x, conf) {
  const list = Array.isArray(read.materials) ? read.materials.map((m) => ({ ...m })) : [], jt = String(read.job_type || '').toLowerCase();
  if (!list.length || /estate|hoard|commercial|demolition|hot tub/.test(jt) || (Array.isArray(read.vehicles) && read.vehicles.length) || (Array.isArray(read.equipment) && read.equipment.some((e) => num(e && e.hours) > 0))) return null;
  if (['bobcatHours', 'excavatorHours', 'vehiclePrice', 'bins'].some((k) => given(x[k]) && num(x[k]) > 0)) return null;
  const isHeavy = (m) => !!(materials.MATERIALS[m.type] || {}).heavy;
  let use = list;
  if (given(x.heavy)) { // his own number for the heavy stuff
    const first = list.find(isHeavy) || { type: 'concrete', where: '' }, d = materials.MATERIALS[first.type].t, tonnes = x.heavyUnit === 'yards' ? num(x.heavy) * d : num(x.heavy);
    use = list.filter((m) => !isHeavy(m)); if (tonnes) use.push({ ...first, tonnes, yards: tonnes / d, how: 'your number' });
  }
  if (given(x.loads)) { const y = use.reduce((s, m) => s + num(m.yards), 0) || 1, k = num(x.loads) * est.trailerYards / y; use = use.map((m) => ({ ...m, yards: num(m.yards) * k, tonnes: m.tonnes ? num(m.tonnes) * k : undefined })); }
  if (use.reduce((s, m) => s + num(m.yards), 0) >= (num(est.bigJobYards) || 40)) return null;
  const p = materials.priceLoad(use, est, est.confidenceBuffer[conf] || 1.12, given(x.bins)); if (!p) return null;
  // One light item: the published single-item price, and the published stairs price for an item ($40, $65, $90).
  const things = (Array.isArray(read.items) ? read.items : []).reduce((s, i) => s + Math.max(1, num(i && i.quantity) || 1), 0), fl = Math.max(0, Math.round(num(read.stairs_flights)));
  if (things === 1 && p.yards <= 3 && !p.rows.some((m) => m.heavy)) {
    const one = [{ desc: `Remove ${clean(String(read.items[0].label || read.items[0]), 80)}`, qty: 1, price: 95, key: 'volume' }];
    if (fl) one.push({ desc: `Stairs (${fl} flight${fl > 1 ? 's' : ''})`, qty: 1, price: fl === 1 ? 40 : fl === 2 ? 65 : 90, key: 'stairs' });
    return { lines: one, bigJob: null, notes: ['One item, so this is your "from $95" price. Raise it if it is far, very big, or has to come apart.', ...p.notes], load: p, subtotal: one.reduce((s, l) => s + l.price, 0), buffer: 1, confidence: conf };
  }
  const lines = [{ desc: `Removal, loading, haul-away and disposal${read.areas && read.areas.length ? ' – ' + read.areas.join(', ') : ''} (approx. ${p.yards < 10 ? p.yards : Math.round(p.yards)} cu yd)`, qty: 1, price: p.price, key: 'volume' }];
  if (p.bins) lines.push({ desc: `Roll-off bin${p.bins > 1 ? 's' : ''} for heavy material (${p.bins})`, qty: p.bins, price: num(given(x.binPrice) ? x.binPrice : est.binEach) || ESTIMATOR_DEFAULTS.binEach, key: 'bins' });
  const flights = Math.max(0, Math.round(num(read.stairs_flights))), dh = Math.max(0, num(read.dismantle_hours));
  if (flights) lines.push({ desc: `Stair carry (${flights} flight${flights > 1 ? 's' : ''})`, qty: 1, price: est.stairsPerFlight * flights, key: 'stairs' });
  if (read.long_carry) lines.push({ desc: 'Long carry / limited truck access', qty: 1, price: est.longCarry, key: 'carry' });
  if (dh) lines.push({ desc: 'Dismantling / light demolition', qty: Math.round(dh * 2) / 2, price: est.dismantlePerHour, key: 'dismantle' });
  return { lines, bigJob: null, notes: p.notes, load: p, subtotal: lines.reduce((s, l) => s + l.qty * l.price, 0), buffer: est.confidenceBuffer[conf] || 1.12, confidence: conf };
}
// x = what the owner typed in "Heavy stuff, equipment and bins". Anything he fills in beats the AI's read.
function priceFrom(read0, est, x = {}) {
  const read = { ...read0 };
  if (given(x.loads)) read.cubic_yards = Math.round(num(x.loads) * est.trailerYards * 10) / 10;
  // The AI lists each pile: the total is the sum of the list, so the two can never disagree.
  const piles = (Array.isArray(read.heavy) ? read.heavy : []).filter((h) => h && num(h.tonnes) > 0);
  if (piles.length) read.heavy_tonnes = Math.round(piles.reduce((s, h) => s + num(h.tonnes), 0) * 10) / 10;
  if (given(x.heavy)) read.heavy_tonnes = Math.round(num(x.heavy) * (x.heavyUnit === 'yards' ? YARD_TONNES : 1) * 10) / 10;
  const conf = ['high', 'medium', 'low'].includes(read.confidence) ? read.confidence : 'medium';
  const byMaterial = loadPrice(read, est, x, conf); if (byMaterial) return byMaterial;
  const yards = Math.max(0, num(read.cubic_yards));
  const lines = [];
  const volume = Math.round(yards * est.perYard * (est.confidenceBuffer[conf] || 1.12));
  lines.push({ desc: `Removal, loading, haul-away and disposal${read.areas && read.areas.length ? ' – ' + read.areas.join(', ') : ''} (approx. ${Math.round(yards)} cu yd${yards >= est.trailerYards * 0.5 ? ', ' + (Math.ceil(yards / est.trailerYards * 10) / 10) + ' trailer loads' : ''})`, qty: 1, price: volume, key: 'volume' });
  const flights = Math.max(0, Math.round(num(read.stairs_flights)));
  if (flights) lines.push({ desc: `Stair carry (${flights} flight${flights > 1 ? 's' : ''})`, qty: 1, price: est.stairsPerFlight * flights, key: 'stairs' });
  if (read.long_carry) lines.push({ desc: 'Long carry / limited truck access', qty: 1, price: est.longCarry, key: 'carry' });
  const dh = Math.max(0, num(read.dismantle_hours));
  if (dh) lines.push({ desc: 'Dismantling / light demolition', qty: Math.round(dh * 2) / 2, price: est.dismantlePerHour, key: 'dismantle' });
  const t = Math.max(0, num(read.heavy_tonnes));
  // A bin price already covers dumping what is in it, so brick in a bin is not charged again by weight.
  // From 1.5 tonnes it gets its own bin, one per binTonnes. Less than that rides in the trailer, by weight.
  const cap = num(est.binTonnes) || 10, heavyBins = t >= 1.5 ? Math.ceil(t / cap) : 0, notes = [];
  const binsWanted = Math.max(0, Math.round(num(given(x.bins) ? x.bins : heavyBins || (t ? 0 : read.bins))));
  const binRate = given(x.binPrice) ? x.binPrice : num(est.binEach) || ESTIMATOR_DEFAULTS.binEach;
  if (t && binsWanted) notes.push(`About ${Math.round(t * 10) / 10} tonnes of brick, concrete or soil: ${binsWanted} bin${binsWanted > 1 ? 's' : ''} at $${num(binRate)}${binsWanted > 1 ? ' each' : ''}, dumping included, so nothing extra by weight.`);
  if (binsWanted && !given(x.heavy) && !given(x.bins) && num(read.heavy_high) > cap * binsWanted) notes.push(`It could be as much as ${num(read.heavy_high)} tonnes. That would need ${Math.ceil(num(read.heavy_high) / cap)} bins, so tell the customer before the extra one.`);
  if (binsWanted > Math.max(1, heavyBins)) notes.push('More than one bin: the price per cubic yard already includes dumping, so check that the extra bin is not charged twice.');
  if (t && !binsWanted) lines.push({ desc: 'Heavy materials by the tonne (scale tickets provided)', qty: Math.round(t * 10) / 10, price: est.heavyPerTonne, key: 'heavy' });
  // Big-job extras: priced from the owner's rates, or left open for him to fill in. Never guessed.
  const extras = [];
  const extra = (desc, qty, rate, key) => { extras.push(desc); lines.push({ desc, qty, price: num(rate) || 0, key, ...(num(rate) ? {} : { needsPrice: true }) }); };
  const aiHours = (t) => (Array.isArray(read.equipment) ? read.equipment : []).filter((e) => e && e.type === t).reduce((s, e) => s + num(e.hours), 0);
  const machines = [['bobcat', 'Bobcat with operator', est.bobcatPerHour], ['excavator', 'Excavator with operator', est.excavatorPerHour]]
    .map(([k, name, rate]) => ({ k, name, hours: Math.max(0, Math.round(num(given(x[k + 'Hours']) ? x[k + 'Hours'] : aiHours(k)) * 2) / 2), rate: given(x[k + 'Rate']) ? x[k + 'Rate'] : rate })).filter((m) => m.hours > 0);
  const bins = Math.min(20, binsWanted);
  const vehicles = (Array.isArray(read.vehicles) ? read.vehicles : []).map(plain).filter(Boolean).slice(0, 4);
  if (given(x.vehiclePrice) && num(x.vehiclePrice) && !vehicles.length) vehicles.push('camper / trailer');
  for (const m of machines) extra(`${m.name} (${m.hours} hour${m.hours === 1 ? '' : 's'})`, m.hours, m.rate, m.k);
  if (bins) extra(`Roll-off bin${bins > 1 ? 's' : ''} for heavy or bulk material (${bins})`, bins, binRate, 'bins');
  for (const v of vehicles) extra(`Remove ${v}`, 1, given(x.vehiclePrice) ? x.vehiclePrice : est.vehicleRemoval, 'vehicle');
  const reasons = [];
  if (yards >= (num(est.bigJobYards) || 40)) reasons.push(`about ${Math.round(yards)} cubic yards`);
  if (num(read.heavy_tonnes) >= 2) reasons.push(`about ${Math.round(num(read.heavy_tonnes) * 10) / 10} tonnes of heavy material`);
  for (const m of machines) reasons.push(`${m.k} for ${m.hours} h`); if (bins) reasons.push(`needs ${bins} bin${bins > 1 ? 's' : ''}`); if (vehicles.length) reasons.push(vehicles.join(', '));
  const bigJob = reasons.length ? { reasons, unpriced: lines.filter((l) => l.needsPrice).map((l) => l.desc) } : null;
  let subtotal = lines.reduce((s, l) => s + l.qty * l.price, 0);
  const jt = String(read.job_type || '').toLowerCase();
  // Small loads of light stuff (Dec 26 2026): 10 bags is about 2 cubic yards. Heavy material, vehicles and bins keep the full minimum.
  const small = yards > 0 && !(num(read.heavy_tonnes) > 0) && !vehicles.length && !bins && SMALL_LOADS.find(([max]) => yards <= max);
  const floor = jt.includes('estate') ? [num(est.estateMinimum) || 1500, 'estate cleanout minimum']
    : jt.includes('hot tub') ? [num(est.hotTubMinimum) || 550, 'hot tub removal starting price']
    : small ? [small[1], 'small load starting price'] : [num(est.minimum) || 495, 'Clear-Out starting price'];
  if (subtotal < floor[0]) {
    lines[0].price += floor[0] - subtotal; lines[0].note = `raised to the $${floor[0]} ${floor[1]}`;
    subtotal = floor[0];
  }
  // Round the headline to a clean number (nearest $25) by adjusting the main line.
  const rounded = subtotal === floor[0] ? subtotal : Math.ceil(subtotal / 25) * 25;
  lines[0].price += rounded - subtotal;
  return { lines, bigJob, notes, subtotal: rounded, buffer: est.confidenceBuffer[conf] || 1.12, confidence: conf };
}

// Many pictures do not fit in one request, so the phone sends them in parts first.
const partKey = (up, i) => `walkup/${up}/${i}`;
async function savePart({ store, up, part, frames }) {
  const id = clean(up, 40), i = Math.floor(num(part));
  if (!/^[a-z0-9]{8,40}$/i.test(id) || i < 0 || i > 39) return { error: 'Bad upload.' };
  const list = (frames || []).filter((f) => typeof f === 'string' && f.startsWith('data:image/jpeg;base64,'));
  if (!list.length) return { error: 'No pictures in that part.' };
  await store.setJSON(partKey(id, i), list);
  return { ok: true, saved: list.length };
}
async function loadParts(store, up, parts) {
  const id = clean(up, 40), n = Math.min(40, Math.floor(num(parts))); if (!/^[a-z0-9]{8,40}$/i.test(id)) return [];
  const got = await Promise.all(Array.from({ length: n }, (_, i) => store.get(partKey(id, i), { type: 'json' })));
  if (got.some((g) => !g)) return null;
  await Promise.all(got.map((_, i) => store.delete(partKey(id, i)).catch(() => {})));
  return got.flat();
}

// Same walkthrough, new numbers from the owner: no AI call, so it is instant and free.
async function reprice({ store, walkId, extras }) {
  const key = `walk/${clean(walkId, 60)}`, walk = await store.get(key, { type: 'json' });
  if (!walk) return { error: 'Estimate not found. Run it again.' };
  walk.extras = extras || {}; walk.price = priceFrom(walk.read, estimatorFrom(await getSettings(store)), walk.extras);
  await store.setJSON(key, walk);
  return { walk };
}

async function analyze({ store, me, leadId, frames, up, parts, labels, notes, checklist, extras }) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return { error: 'The Anthropic API key is missing on Netlify.' };
  if (up) { frames = await loadParts(store, up, parts); if (!frames) return { error: 'Some pictures did not arrive. Tap Get estimate again.' }; }
  const imgs = (frames || []).filter((f) => typeof f === 'string' && f.startsWith('data:image/jpeg;base64,')).slice(0, MAX_FRAMES);
  if (!imgs.length) return { error: 'Add at least one photo or video.' };
  const lead = leadId ? await store.get(`lead/${leadId}`, { type: 'json' }) : null;
  const settings = await getSettings(store);
  const est = estimatorFrom(settings);

  const content = [];
  imgs.forEach((d, i) => {
    content.push({ type: 'text', text: `Picture ${i + 1} of ${imgs.length}${Array.isArray(labels) && labels[i] ? ' - ' + clean(labels[i], 80) : ''}` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: d.split(',')[1] } });
  });
  content.push({ type: 'text', text: `Owner's notes: ${clean(notes, 3000) || '(none)'}\nWalkthrough checklist the owner confirmed: ${clean(checklist, 1800) || '(none)'}\nCustomer: ${lead ? `${lead.name}, ${[lead.address, lead.town].filter(Boolean).join(', ')}. Lead details: ${clean(lead.details, 800)}. Job notes: ${clean((lead.crewLog || []).filter((x) => x.kind === 'note').map((x) => x.text).join(' | '), 1500) || '(none)'}` : 'not linked'}` });

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, max_tokens: 9000, system: PROMPT, messages: [{ role: 'user', content }] })
  });
  if (!res.ok) { console.error('walkthrough api', res.status, (await res.text()).slice(0, 300)); return { error: 'The AI could not read the video right now. Try again.' }; }
  const data = await res.json();
  const text = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  let read;
  try { read = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch (e) { return { error: 'The AI answer was unreadable. Try again.' }; }

  if (!num(read.cubic_yards) && !num(read.heavy_tonnes) && !(read.materials || []).some((m) => num(m && m.yards)) && !(read.items || []).length && !(read.vehicles || []).length) return { error: 'I could not see anything to haul in those pictures. Add a clearer photo of the pile.' };
  const price = priceFrom(read, est, extras || {});
  const now = new Date().toISOString();
  const id = newId('W');
  // Keep up to 6 frames as a record for the crew (small JPEGs).
  const keep = imgs.filter((_, i) => i % Math.ceil(imgs.length / 6) === 0).slice(0, 6);
  for (let i = 0; i < keep.length; i++) await store.set(`media/${id}/${i}.jpg`, Buffer.from(keep[i].split(',')[1], 'base64'));
  const walk = { id, created: now, by: me.name, leadId: leadId || '', notes: clean(notes, 3000), checklist: clean(checklist, 1800), read, price, extras: extras || {}, frames: keep.length, seen: imgs.length, token: crypto.randomBytes(8).toString('hex') };
  await store.setJSON(`walk/${id}`, walk);

  if (lead) {
    const hz = (read.hazards || []).length ? ` Hazards: ${read.hazards.join(', ')}.` : '';
    lead.notes = [{ at: now, by: `${me.name} (video estimate)`, text: `Video walkthrough: ${read.summary_for_owner || ''} ~${Math.round(num(read.cubic_yards))} cu yd, ${read.crew_size || 3} crew ~${read.onsite_hours || '?'} h. Suggested $${price.subtotal} before HST (${price.confidence} confidence).${price.bigJob ? ` BIG JOB: ${price.bigJob.reasons.join(', ')}.${price.bigJob.unpriced.length ? ` NOT in that price: ${price.bigJob.unpriced.join('; ')}.` : ''}` : ''}${hz}` }, ...(lead.notes || [])];
    if (!lead.job && read.job_type) lead.job = read.job_type;
    lead.checks = { ...(lead.checks || {}), walkthrough: now.slice(0, 10) };
    if (lead.status === 'New') lead.status = 'Contacted';
    lead.walkDoc = clean(checklist, 1800);
    lead.updated = now;
    await store.setJSON(`lead/${lead.id}`, lead);
  }
  return { walk };
}

module.exports = { analyze, savePart, reprice, priceFrom, estimatorFrom, ESTIMATOR_DEFAULTS };
