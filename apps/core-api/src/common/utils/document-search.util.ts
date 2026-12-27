/** Shared matching rules for searching document lists (AUT-3331). */

/** Numbers are compared without spaces, hyphens and case: `re 2026 0077` equals `RE-2026-0077`. */
export function compactDocumentNumber(value: string): string {
  return value.replace(/[\s-]+/g, '').toLowerCase();
}

/**
 * LIKE pattern (`r%e%2%…`) that preselects numbers containing the compact search; the caller confirms each hit with
 * {@link compactDocumentNumber}. Null for input that is no number: short digit runs are already found as typed.
 */
export function compactNumberPattern(search: string): string | null {
  const compact = compactDocumentNumber(search);
  const looksLikeNumber =
    /^[a-z0-9/]{4,40}$/.test(compact) &&
    /\d/.test(compact) &&
    (/[a-z]/.test(compact) || compact.length >= 6);
  return looksLikeNumber ? [...compact].join('%') : null;
}

/** `20.12.2026` or `2026-12-20` as the UTC midnight of that day (the form of `@db.Date` columns), else null. */
export function parseSearchDate(search: string): Date | null {
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(search);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(search);
  const parts = german
    ? [german[3], german[2], german[1]]
    : iso
      ? [iso[1], iso[2], iso[3]]
      : null;
  if (!parts) return null;
  const [year, month, day] = parts.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date
    : null;
}
