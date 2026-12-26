/** A letter, combining mark or digit other than A–Z and 0–9. */
const NON_IDENTIFIER_WORD_CHAR = /(?![A-Za-z0-9])[\p{L}\p{M}\p{N}]/u;

/**
 * Identifier search form (AUT-1447): ASCII letters and digits only, the same set as the generated
 * `catalog_items.sku_search` column (see migration), so it does not depend on the DB locale.
 * Separators (space, dash, slash, dot) are dropped; case is ignored by the insensitive DB filter.
 *
 * Only separators may be dropped: input with a letter or digit outside that set ("öl") is a word, not an
 * identifier, and yields '' so it is not reduced to "l" (AUT-3129). The Inventur line search in core-web
 * (`inventory-count-logic.ts`) does its own separator stripping on the client, without this word rule.
 */
export function normalizeIdentifier(value: string): string {
  if (NON_IDENTIFIER_WORD_CHAR.test(value)) return '';
  return value.replace(/[^A-Za-z0-9]/g, '');
}
