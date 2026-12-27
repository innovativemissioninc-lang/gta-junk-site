/**
 * GTA Junk and Property Cleanout — SINGLE SOURCE OF PRICING TRUTH
 * ===========================================================================
 * Every published price in the business lives here and nowhere else.
 *
 * WHY THIS FILE EXISTS
 *   Several places used to quote prices independently, and they drifted: a
 *   customer could be shown "$495" on one page and "$1,500 minimum" on another.
 *   Anything that quotes a price now imports from here.
 *
 * THE PRICING MODEL (owner-confirmed, November 2026)
 *   - Junk removal and garage cleanouts are priced by finish level:
 *     The Clear-Out from $495, The Standard Reset from $795,
 *     The Pristine Transformation from $1,195.
 *   - The $1,500 minimum charge applies to ESTATE cleanouts only.
 *   - Specialised project work (hoarding, commercial, demolition, insurance,
 *     pre-listing, pool) keeps its own published ranges.
 *
 * THE GUARANTEE ROCKY MUST NEVER BREAK
 *   Rocky quotes RANGES, never a firm number. The firm number is set in
 *   writing at a free on-site assessment. Every range Rocky gives must carry
 *   that caveat, because a range remembered as a promise is a lost customer.
 *
 * HOW THE HALLUCINATION GUARD WORKS
 *   ALLOWED_FIGURES below is generated from this table. After the model
 *   replies, rocky.js extracts every dollar figure in the reply and checks it
 *   against that set. A figure that is not in the set means the model invented
 *   a price, and the reply is discarded rather than shown. This makes an
 *   invented price structurally impossible rather than merely unlikely.
 */

'use strict';

const ESTATE_MINIMUM = 1500;   // minimum charge for estate cleanouts only
const MINIMUM = ESTATE_MINIMUM;  // kept for older imports; means the ESTATE minimum
const TIERS = [
  { key: 'clear-out', name: 'The Clear-Out', from: 495, what: 'total removal, floor protection, broom-clean finish' },
  { key: 'standard-reset', name: 'The Standard Reset', from: 795, what: 'cleared, cobwebs gone, industrial sweep, surfaces wiped' },
  { key: 'pristine-transformation', name: 'The Pristine Transformation', from: 1195, what: 'degreased, deep-vacuumed, detailed, bare-concrete finish' }
];
const DEPOSIT_PCT = 30;
const PHONE = '(416) 659-5401';
const PHONE_E164 = '+14166595401';
const EMAIL = 'info@gtajunkandpropertycleanout.ca';
const MECP = 'R-004-5477911257';
const LIABILITY = '$2 million';

/**
 * The published service table.
 *
 *   key        stable identifier; the model classifies into this
 *   name       customer-facing service name
 *   low/high   published range in CAD. high === null means "starting at"
 *   range      the exact string Rocky is permitted to say. Pre-rendered so
 *              the model cannot reformat a number into something new.
 *   url        the page to link when this service is matched
 *   drivers    what actually moves the price, in plain language. Rocky uses
 *              these to explain WHY a range is wide instead of guessing.
 *   match      words that indicate this service, for the deterministic
 *              fallback estimator used when no API key is configured.
 */
const SERVICES = [
  {
    key: 'hoarding',
    name: 'Hoarding and heavy-clutter cleanout',
    low: 4000, high: 12000,
    range: '$4,000 to $12,000+',
    note: 'Tier 1 heavy clutter starts at $4,000. Severe accumulation with blocked access or multi-day scope runs $8,000 to $12,000+.',
    url: '/hoarding-cleanouts/',
    drivers: ['how many levels and rooms are affected', 'whether access and walkways are blocked', 'floor condition underneath', 'whether it is a one-day or multi-day scope', 'discretion requirements'],
    match: ['hoard', 'clutter', 'packed', 'cant walk', "can't walk", 'floor to ceiling', 'accumulat'],
    discreet: true
  },
  {
    key: 'commercial',
    name: 'Commercial cleanout and white-box decommissioning',
    low: 2500, high: 7500,
    range: '$2,500 to $7,500',
    note: 'Covers tenant-default clearing, cubicle and workstation teardown, and removal of fixtures, millwork, partitions, signage and abandoned cabling.',
    url: '/commercial-cleanouts/',
    drivers: ['square footage', 'how much is built in versus loose', 'dock and elevator access', 'after-hours or weekend windows', 'whether the unit must be handed back white-box'],
    match: ['commercial', 'office', 'tenant', 'white box', 'white-box', 'retail', 'warehouse', 'unit', 'lease', 'decommission']
  },
  {
    key: 'estate',
    name: 'Estate complete clearance',
    low: 1500, high: 7000,
    range: '$1,500 to $7,000+',
    note: 'Estate cleanouts carry a $1,500 minimum charge. The Signature finish (deep clean, Keep & Cherish delivery, photographed handover) is an optional add-on priced in writing. Large or multi-level properties, full basements, garages and outbuildings run to $7,000 and beyond.',
    url: '/estate-cleanouts/',
    drivers: ['property size and number of levels', 'how full it is', 'basement, attic and garage access', 'how much needs itemising for the estate file', 'finish level'],
    match: ['estate', 'probate', 'executor', 'passed away', 'passed', 'deceased', 'inherit', 'mother', 'father', 'parent']
  },
  {
    key: 'demolition',
    name: 'Light structural demolition',
    low: 1800, high: 4500,
    range: '$1,800 to $4,500',
    note: 'Detached sheds, garages, sunrooms, porches and small additions, demolished and hauled in one mobilisation. The municipal permit is obtained before work begins and the fee is passed through at cost.',
    url: '/demolition-sheds-garages/',
    drivers: ['footprint and construction type', 'access for the trailer', 'whether the slab and footings come out too', 'whether the structure predates 1990 and needs an asbestos assessment', 'municipal permit fee, passed through at cost'],
    match: ['demolition', 'demo', 'tear down', 'teardown', 'shed', 'garage demo', 'sunroom', 'porch', 'addition', 'knock down', 'carport']
  },
  {
    key: 'insurance',
    name: 'Insurance and restoration debris removal',
    low: 1800, high: null,
    range: 'from $1,800',
    note: 'Heavy material is priced by the tonne with scale tickets supplied, so the invoice reconciles against the weight for the adjuster.',
    url: '/insurance-restoration-cleanouts/',
    drivers: ['tonnage of debris', 'whether it is fire, flood or demolition material', 'how much documentation the adjuster needs', 'site access and continuity of the haul'],
    match: ['insurance', 'restoration', 'adjuster', 'flood', 'fire', 'water damage', 'claim', 'mitigation']
  },
  {
    key: 'prelisting',
    name: 'Pre-sale rip-out and carpet extraction',
    low: 1500, high: 3500,
    range: '$1,500 to $3,500',
    note: 'Carpet, underlay and tack strip pulled to subfloor, dated built-ins and fixtures stripped out, property depersonalised for listing photographs.',
    url: '/pre-listing-cleanouts/',
    drivers: ['square footage of carpet', 'how many built-ins and fixtures come out', 'how much contents is left behind', 'how tight the MLS date is'],
    match: ['listing', 'mls', 'realtor', 'selling', 'sell', 'stage', 'staging', 'carpet', 'pre-sale', 'presale', 'agent']
  },
  {
    key: 'pool',
    name: 'Above-ground pool and deck removal',
    low: 1500, high: 3200,
    range: '$1,500 to $3,200',
    note: 'Includes draining to municipal requirements, dismantling wall, liner and frame, cutting down the surround deck, and hauling the sand base — commonly three to six tonnes.',
    url: '/pool-deck-removal/',
    drivers: ['pool diameter', 'how much surround deck and pergola comes down', 'tonnage of sand base underneath', 'gate and yard access for the trailer'],
    match: ['pool', 'above ground', 'above-ground', 'deck', 'pergola', 'liner']
  },
  {
    key: 'small-load',
    name: 'Small load of light junk',
    low: 195, high: 395,
    range: 'from $195 for up to 10 bags, from $295 for up to 20 bags, or from $395 for up to 30 bags',
    note: 'Light material only: bags, boxes, wood, household junk. Say only the size that fits. Concrete, brick, soil, tile and shingles are heavy and need a photo for a price. Single items from $95.',
    url: '/pricing/#small-loads',
    drivers: ['how many bags', 'what is in them', 'stairs or a long carry', 'the town'],
    match: ['bags', 'bag of', 'few items', 'small load', 'boxes']
  },
  {
    key: 'full-trailer',
    name: 'Full trailer of light junk',
    low: 895, high: null,
    range: 'from $895 for a full trailer of light junk, about 16 cubic yards',
    note: 'Light junk only: furniture, boxes, bags, wood. Ask what the load is made of before giving this price. Concrete, brick, soil, tile, shingles, plaster and drywall are heavy and priced by weight.',
    url: '/pricing/#small-loads',
    drivers: ['what the load is made of', 'how full the trailer is', 'stairs or a long carry'],
    match: ['full trailer', 'trailer load', 'full load', 'truckload', 'full truck']
  },
  {
    key: 'garage',
    name: 'Junk removal and garage cleanouts',
    low: 495, high: null,
    range: 'from $495 for The Clear-Out, $795 for The Standard Reset, or $1,195 for The Pristine Transformation',
    note: 'Priced by finish level. The Clear-Out is total removal with a broom-clean floor; The Standard Reset adds cobwebs, an industrial sweep and a surface wipe; The Pristine Transformation is degreased, detailed, bare-concrete. Built for full-load jobs: packed garages, basements, sheds and whole homes.',
    url: '/services/garage-cleanouts/',
    drivers: ['single, double or triple garage', 'how full it is and how heavy the contents are', 'whether the floor is degreased at the end', 'driveway access'],
    match: ['garage', 'basement', 'attic', 'shed cleanout', 'junk removal', 'junk', 'declutter', 'couch', 'sofa', 'mattress', 'fridge', 'furniture', 'appliance', 'single item', 'one item', 'pickup']
  }
];

/** Things this business is registered and insured to do — and the things it is not. */
const REFUSALS = [
  {
    key: 'hottub',
    match: ['hot tub', 'hottub', 'jacuzzi', 'swim spa', 'spa removal'],
    reply: 'Hot tubs are handled by our sister company, CPS Hot Tub Movers. Call or text 647-204-0632 or visit cpshottubmovers.ca and they will give you a flat-rate price from photos. If there is anything else to clear while we are there, I can help with that.'
  },
  {
    key: 'hazardous',
    match: ['asbestos', 'paint', 'solvent', 'chemical', 'propane', 'pesticide', 'fuel', 'oil drum', 'mercury', 'pcb'],
    reply: 'Our Ministry of the Environment registration (' + MECP + ') covers non-hazardous waste only, so we cannot transport paint, solvents, chemicals, propane, fuel or asbestos-containing material. Everything else in the load is fair game — we clear around it and point you to the right drop-off for that one item. Where a designated substance survey is required under the OHSA, abatement goes to a licensed abatement contractor and we handle the clearance after.'
  },
  {
    key: 'biohazard',
    match: ['biohazard', 'bio hazard', 'needle', 'sharps', 'feces', 'faeces', 'urine', 'blood', 'animal waste', 'dead animal', 'crime scene', 'decomposition', 'mould remediation', 'mold remediation'],
    reply: 'Confirmed biohazard is outside what we are registered to transport, so I will not pretend otherwise. We refer that to a licensed remediation contractor, and we come in after clearance to handle the volume — which is usually where the cost sits anyway. If you are not sure whether what you are looking at counts, book the walkthrough and Fabian will tell you straight.'
  },
  {
    key: 'electrical',
    match: ['disconnect the electrical', 'electrical disconnect', 'panel', 'breaker', 'hardwire', 'hard wire', 'rewire'],
    reply: 'Electrical disconnection needs an ESA-licensed electrical contractor, which we are not. Once an electrician has isolated it, the removal is ours.'
  }
];

/* --------------------------------------------------------------------------
 * THE HALLUCINATION GUARD
 * Every dollar figure Rocky is permitted to utter. Generated from the table
 * above plus the handful of non-service figures that legitimately appear in
 * conversation, so the two can never drift apart.
 * ------------------------------------------------------------------------ */
function figureVariants(n) {
  const plain = String(n);
  const grouped = n.toLocaleString('en-CA');
  return [plain, grouped];
}

const EXTRA_FIGURES = [
  95,      // single items
  295,     // small load, up to 20 bags
  8000,    // hoarding Tier 2 floor
  1500,    // the estate minimum, quoted in its own right
  795,     // The Standard Reset
  1195,    // The Pristine Transformation
  620,     // video estimate: Clear-Out range top
  950,     // video estimate: Standard Reset range top
  2        // "$2 million in commercial general liability"
];

const ALLOWED_FIGURES = new Set();
for (const s of SERVICES) {
  for (const n of [s.low, s.high]) {
    if (n != null) figureVariants(n).forEach(v => ALLOWED_FIGURES.add(v));
  }
}
for (const n of EXTRA_FIGURES) figureVariants(n).forEach(v => ALLOWED_FIGURES.add(v));

/**
 * Returns the list of dollar figures in `text` that this business has never
 * published. An empty array means the reply is safe to show.
 *
 * Sentence punctuation is stripped before comparison: "from $550, or from
 * $900 with the deck" is a published sentence, and an earlier version of this
 * function flagged it because the match swallowed the comma. Malformed digit
 * grouping ("$5,00") is treated as unapproved rather than normalised away,
 * because a mangled number in a price is not something to paper over.
 */
const WELL_FORMED = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/;

function unapprovedFigures(text) {
  const found = String(text || '').match(/\$\s?[\d][\d,]*(?:\.\d+)?/g) || [];
  const bad = [];
  for (const raw of found) {
    let token = raw.replace(/^\$\s?/, '').replace(/[.,]+$/, '');
    if (!WELL_FORMED.test(token)) { bad.push(raw); continue; }
    token = token.replace(/\.00$/, '');
    if (!ALLOWED_FIGURES.has(token)) bad.push(raw);
  }
  return bad;
}

/** Deterministic classifier. Used by the no-API-key fallback and to pre-tag intent. */
function classify(text) {
  const t = (text || '').toLowerCase();
  let best = null, bestScore = 0;
  for (const s of SERVICES) {
    let score = 0;
    for (const m of s.match) if (t.includes(m)) score += m.length;
    if (score > bestScore) { bestScore = score; best = s; }
  }
  return bestScore > 0 ? best : null;
}

/** Any refusal triggered by this text, or null. */
function refusalFor(text) {
  const t = (text || '').toLowerCase();
  for (const r of REFUSALS) {
    for (const m of r.match) if (t.includes(m)) return r;
  }
  return null;
}

module.exports = {
  MINIMUM, ESTATE_MINIMUM, TIERS, DEPOSIT_PCT, PHONE, PHONE_E164, EMAIL, MECP, LIABILITY,
  SERVICES, REFUSALS, ALLOWED_FIGURES,
  unapprovedFigures, classify, refusalFor
};
