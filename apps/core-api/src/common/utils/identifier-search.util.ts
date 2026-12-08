/**
 * Identifier search form (AUT-1447): ASCII letters and digits only, the same set as the generated
 * `catalog_items.sku_search` column (see migration), so it does not depend on the DB locale.
 * Separators (space, dash, slash, dot) are dropped; case is ignored by the insensitive DB filter.
 * The Inventur line search in core-web (`inventory-count-logic.ts`) mirrors this on the client.
 */
export function normalizeIdentifier(value: string): string {
  return value.replace(/[^A-Za-z0-9]/g, '');
}
