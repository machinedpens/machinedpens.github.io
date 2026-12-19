import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

/**
 * Normalize a brand string for matching.
 * Returns '' for falsy input.
 * Otherwise: String(s), Unicode NFKD, strip combining diacritics, lowercase,
 * replace '&' with ' and ', replace runs of non-[a-z0-9] with single space, trim.
 */
export function normalizeBrand(s) {
  if (!s) return '';
  return String(s)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // strip combining diacritics
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Load aliases from a JSON file.
 * Expected shape: {"aliases": {"normalized alias": "slug" or null}}
 * Returns Map<normalizedAlias, slug|null>.
 * Keys starting with '_' are ignored. Each key is normalized via normalizeBrand.
 */
export async function loadAliases(file) {
  const content = await readFile(resolve(file), 'utf8');
  const data = JSON.parse(content);
  const map = new Map();
  if (data.aliases && typeof data.aliases === 'object') {
    for (const [key, value] of Object.entries(data.aliases)) {
      if (key.startsWith('_')) continue;
      const normKey = normalizeBrand(key);
      if (normKey) {
        map.set(normKey, value);
      }
    }
  }
  return map;
}

/**
 * Resolve a maker from brand and title using aliases map.
 * Returns {maker, brand, reviewed}.
 * - If brand normalizes to non-empty: exact lookup in aliases (no substring/title fallback).
 *   If found: {maker: slug-or-null, brand: rawBrandTrimmed, reviewed: true}
 *   If not found: {maker: null, brand: rawBrandTrimmed, reviewed: false}
 * - If brand is empty: anchored start-of-title prefix fallback.
 *   Normalize title; consider only aliases with non-null slug string.
 *   Alias matches if normalizedTitle === alias or normalizedTitle.startsWith(alias + ' ').
 *   Choose longest matching alias.
 *   If found: {maker: slug, brand: '', reviewed: true}
 *   Otherwise: {maker: null, brand: '', reviewed: false}
 * - A leading "Pre-Owned"/"Pre Owned"/"Pre-Order" is stripped from the normalized title before prefix matching.
 */
export function resolveMaker(aliases, brand, title) {
  const rawBrandTrimmed = String(brand ?? '').trim();
  const normBrand = normalizeBrand(rawBrandTrimmed);

  if (normBrand) {
    // Exact lookup only
    if (aliases.has(normBrand)) {
      return { maker: aliases.get(normBrand), brand: rawBrandTrimmed, reviewed: true };
    }
    return { maker: null, brand: rawBrandTrimmed, reviewed: false };
  }

  // Brand is empty: anchored start-of-title prefix fallback
  const normTitle = normalizeBrand(title).replace(/^(pre owned|preowned|pre order|preorder) /, '');
  let bestAlias = '';
  let bestSlug = null;

  for (const [alias, slug] of aliases.entries()) {
    if (slug === null || slug === undefined) continue; // only non-null slugs
    if (normTitle === alias || normTitle.startsWith(alias + ' ')) {
      if (alias.length > bestAlias.length) {
        bestAlias = alias;
        bestSlug = slug;
      }
    }
  }

  if (bestAlias) {
    return { maker: bestSlug, brand: '', reviewed: true };
  }
  return { maker: null, brand: '', reviewed: false };
}

/**
 * Validate alias slugs against a set of valid maker slugs.
 * Returns array of non-null slugs from aliases that are NOT in slugSet.
 */
export function validateAliasSlugs(aliases, slugSet) {
  const missing = [];
  for (const slug of aliases.values()) {
    if (slug !== null && slug !== undefined && !slugSet.has(slug)) {
      missing.push(slug);
    }
  }
  return missing;
}
