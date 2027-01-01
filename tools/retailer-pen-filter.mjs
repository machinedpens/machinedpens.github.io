// Retailer listings: keep only pens whose maker is on the Maker Map.
// Used by tools/check-restocks.mjs for every watch flagged retailer: true.
//
// A listing is kept when:
//   - its maker resolves to an on-map maker (checker "maker" field, brand/vendor via aliases,
//     or the title prefix), or the existing collaboration rule attributes it to an on-map maker;
//   - it is a pen: not a knife, part, refill, clip, case, pencil or gift card, and it does not
//     merely mention a maker as compatible ("fits Tactile Turn").
// Anything unknown or conflicting is dropped.

const PEN_WORD = /\bpens?\b|\bballpoints?\b|\brollerballs?\b|\bfountain\b|\btibolt\b|\btickler\b|\bbotliner\b|\btechliner\b/i;
const COMPAT = /\b(?:fits|fit for|compatible with|compatibility|designed for|made for|for use with|refill for|replacement for)\b/i;
// Knife / blade words only count when the title is not a pen ("Heretic Knives ... Pen" is a collab pen).
const KNIFE = /\b(?:knife|knives|balisong|blade)\b/i;
// Parts and accessories sold on their own.
const PART = /\b(?:refills?|replacements?|spare|spares|pocket clips?|clips? only|pen cases?|pouch(?:es)?|pen sleeves?|pen holders?|pen stands?|notebooks?|journals?|keychains?|flashlights?)\b/i;

export function isNonPenListing(title, productType) {
  const t = String(title || '');
  const type = String(productType || '').toLowerCase();
  if (type && /knife|blade|accessor|part|refill|notebook|journal/.test(type) && !/\bpen\b/.test(type)) return true;
  if (COMPAT.test(t)) return true;
  if (/\bgift[\s-]?cards?\b|\be[\s-]?gifts?\b/i.test(t)) return true;
  const isPen = PEN_WORD.test(t);
  if (/\bpencils?\b/i.test(t) && !isPen) return true;
  if (!isPen && (KNIFE.test(t) || PART.test(t))) return true;
  return false;
}

// policy: from loadPolicy() (tools/map-only.mjs). Returns true when the listing may be kept.
export function keepRetailerListing(policy, item, watch) {
  if (!policy || !policy.ready) return false;
  const title = item.product || item.product_name || item.name || '';
  if (isNonPenListing(title, item.product_type)) return false;
  const r = policy.resolve(item, watch);
  return !!(r && r.status === 'on');
}
