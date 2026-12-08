/**
 * Identifier search form (AUT-1447): letters and digits only. Separators (space, dash, slash, dot)
 * are dropped; case is ignored by the insensitive DB filter. Matches `sku_search` (see migration).
 */
export function normalizeIdentifier(value: string): string {
  return value.replace(/[^\p{L}\p{N}]/gu, '');
}
