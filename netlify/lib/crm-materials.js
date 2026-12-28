/**
 * What a load is made of, what it weighs, and what to charge (Fabian, Dec 27 2026).
 * He can not weigh a load at the door, so the AI names each material and its size
 * from photos, and THIS FILE turns that into tonnes, trailer trips and a price.
 * Weights are rough, loose-loaded, and lean heavy on purpose.
 */
const MATERIALS = {
  household:  { name: 'Household junk', t: 0.13 },
  furniture:  { name: 'Furniture', t: 0.1 },
  appliances: { name: 'Appliances', t: 0.13 },
  wood:       { name: 'Wood', t: 0.15 },
  yard_waste: { name: 'Branches and yard waste', t: 0.15 },
  carpet:     { name: 'Carpet', t: 0.15 },
  metal:      { name: 'Scrap metal', t: 0.15 },
  wet_wood:   { name: 'Wet wood', t: 0.3 },
  reno_mix:   { name: 'Mixed renovation debris', t: 0.25 },
  drywall:    { name: 'Drywall', t: 0.25 },
  wet_drywall:{ name: 'Wet drywall', t: 0.45 },
  plaster:    { name: 'Plaster and lath', t: 0.6, heavy: true },
  shingles:   { name: 'Shingles', t: 0.5, heavy: true },
  tile:       { name: 'Tile', t: 0.7, heavy: true },
  brick:      { name: 'Brick', t: 1.1, heavy: true },
  soil:       { name: 'Dry soil', t: 1.1, heavy: true },
  concrete:   { name: 'Concrete', t: 1.25, heavy: true },
  gravel:     { name: 'Gravel', t: 1.35, heavy: true },
  wet_soil:   { name: 'Wet soil', t: 1.4, heavy: true }
};
const DEFAULTS = {
  fullLoad: 895,       // full trailer of light junk
  trailerTonnes: 3.27, // 10,000 lb total less the 2,800 lb trailer = 7,200 lb
  weightRate: 270      // $ per tonne above what light junk weighs: covers a $190 a tonne dump and leaves about 30%
};
const LIGHT = 0.15; // tonnes per yard already covered by the light junk price
const n = (v) => { const x = parseFloat(String(v == null ? '' : v).replace(/[^0-9.]/g, '')); return isFinite(x) ? x : 0; };
const r1 = (v) => Math.round(v * 10) / 10;

/** Space price for light junk (Fabian, Dec 27): small load 195, quarter trailer 250, third 350, half 500, full 895. */
function spacePrice(yards, est) {
  const T = n(est.trailerYards) || 16.5, full = n(est.fullLoad) || DEFAULTS.fullLoad;
  if (yards <= 0) return 0;
  if (yards > T + 0.01) return Math.floor(yards / T) * full + (yards % T > 0.3 ? spacePrice(yards % T, est) : 0);
  const steps = [[2, 195], [T / 4, 250], [T / 3, 350], [T / 2, 500], [T, full]];
  if (yards <= 2) return 195;
  for (let i = 1; i < steps.length; i++) { const [y0, p0] = steps[i - 1], [y1, p1] = steps[i]; if (yards <= y1 + 0.01) return Math.round((p0 + (p1 - p0) * (yards - y0) / (y1 - y0)) / 5) * 5; }
  return full;
}

/** list: [{type, yards, tonnes?, where, how}]. Returns the price of loading, hauling and dumping it. */
function priceLoad(list, est, buffer = 1, noBin = false) {
  const e = { ...DEFAULTS, ...est }, T = n(e.trailerYards) || 16.5, cap = n(e.trailerTonnes) || DEFAULTS.trailerTonnes, rate = n(e.weightRate) || DEFAULTS.weightRate;
  const rows = (Array.isArray(list) ? list : []).map((m) => {
    const type = MATERIALS[m && m.type] ? m.type : 'household', d = MATERIALS[type];
    let yards = n(m && m.yards), tonnes = n(m && m.tonnes) || yards * d.t; if (!yards && tonnes) yards = tonnes / d.t;
    return { type, name: d.name, heavy: !!d.heavy, yards: r1(yards), tonnes: Math.round(tonnes * 100) / 100, where: String((m && m.where) || '').slice(0, 80), how: String((m && m.how) || '').slice(0, 160) };
  }).filter((m) => m.yards > 0);
  if (!rows.length) return null;
  const seen = rows.reduce((s, m) => s + m.yards, 0), tSeen = rows.reduce((s, m) => s + m.tonnes, 0);
  // Room for what a photo does not show, but a load that fits one trailer stays one trailer.
  const b = Math.max(1, buffer), yards = seen <= T ? Math.min(T, seen * b) : seen * b, tonnes = tSeen * b;
  // Too much brick, concrete, tile or soil for one legal trip: a bin takes it, dumping included.
  const hv = rows.filter((m) => m.heavy), tHeavy = hv.reduce((s, m) => s + m.tonnes, 0), yHeavy = hv.reduce((s, m) => s + m.yards, 0);
  const bins = !noBin && tHeavy > cap * 1.05 ? Math.ceil(tHeavy / (n(e.binTonnes) || 10)) : 0;
  const over = Math.max(0, (bins ? tonnes - tHeavy * b : tonnes) - (bins ? seen - yHeavy : seen) * b * LIGHT);
  let price = spacePrice(yards, e) + over * rate;
  // A load heavier than light junk never goes out below cost: half a day for two people plus the dump, and 10% to be safe.
  const dump = Math.round((bins ? tonnes - tHeavy * b : tonnes) * (n(e.dumpPerTonne) || 190)), cost = Math.round(((n(e.crewDayPay) || 350) + dump) * 1.1);
  if (over > 0.05) price = Math.max(price, cost);
  // Published: concrete, brick, soil or shingles are $350 to $650 for one to two cubic yards.
  if (rows.every((m) => m.heavy) && seen <= 2) price = Math.min(650, Math.max(350, price));
  else if (rows.some((m) => m.heavy)) price = Math.max(350, price);
  const inTrailer = bins ? tSeen - tHeavy : tSeen, yTrailer = bins ? seen - yHeavy : seen;
  const trips = inTrailer < 0.05 ? 0 : Math.max(1, Math.ceil(yTrailer / T - 0.05), Math.ceil(inTrailer / cap - 0.02));
  const top = rows.slice().sort((x, y) => y.tonnes - x.tonnes)[0], fits = MATERIALS[top.type].t * T > cap ? cap / MATERIALS[top.type].t : 0, notes = [];
  if (fits && top.tonnes > tSeen * 0.5) notes.push(`${top.name} is heavy: your trailer can legally carry about ${r1(fits)} cubic yards of it, ${fits / T < 0.3 ? 'so only a layer on the floor' : `about ${Math.round(fits / T * 100)}% full`}.`);
  if (bins) notes.push(`About ${r1(tHeavy)} tonnes of ${hv.map((m) => m.name.toLowerCase()).join(', ')} is too heavy for one trailer trip, so the price uses ${bins} bin${bins > 1 ? 's' : ''}, dumping included.`);
  if (trips > 1) notes.push(`About ${r1(inTrailer)} tonnes and ${r1(yTrailer)} cubic yards: that is ${trips} trailer trips.`);
  else if (!bins && tSeen > cap * 0.85) notes.push(`Close to the limit: about ${r1(tSeen)} of the ${r1(cap)} tonnes your trailer can carry.`);
  if (dump > price * 0.5) notes.push(`The dump could take about $${dump} of this, so the photo has to be right.${rows.every((m) => ['concrete', 'brick', 'soil', 'wet_soil', 'gravel'].includes(m.type)) ? ' A yard that takes clean concrete, brick or soil is usually cheaper.' : ''}`);
  if (price < cost && rows.every((m) => m.heavy)) notes.push(`At $${n(e.dumpPerTonne) || 190} a tonne this could cost you about $${cost}, more than the price. Only take it if you know a cheaper place to dump it.`);
  return { rows, yards: r1(seen), tonnes: r1(tSeen), bins, binTonnes: bins ? r1(tHeavy) : 0, trips, dump, price: Math.ceil(price / 5) * 5, notes };
}
/** For prompts: "household, wood, ..." */
const typeList = Object.keys(MATERIALS).map((k) => `"${k}"`).join(' | ');
module.exports = { MATERIALS, DEFAULTS, priceLoad, spacePrice, typeList };
