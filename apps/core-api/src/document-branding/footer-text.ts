/**
 * Footer text of the letterhead: placeholders that follow the legal entity, and the
 * detection/replacement of seller values the entity no longer carries. Pure functions.
 */

export type FooterSeller = {
  name: string;
  address_street: string | null;
  address_line2: string | null;
  address_zip: string | null;
  address_city: string | null;
  vat_id: string | null;
};

/** Legal entity columns a footer is composed from. */
export const FOOTER_SELLER_SELECT = {
  name: true,
  address_street: true,
  address_line2: true,
  address_zip: true,
  address_city: true,
  vat_id: true,
} as const;

/** `{firma}`, `{anschrift}` and `{uid}`; single braces, because `{{` is rejected in themes. */
const PLACEHOLDER = /\{(firma|anschrift|uid)\}/giu;
/** Capturing group: splitting keeps the separators at the odd indices. */
const SEPARATOR = /(\s*[·|•,;–—]\s*)/u;
const UID_PREFIX = /^(uid[:\s]+)/iu;
const UNPRINTABLE = /[\p{Cc}\p{Cf}<>]|\$\{|\{\{|\}\}/gu;

function clean(value: string | null | undefined): string {
  return (value ?? '').replace(UNPRINTABLE, ' ').trim();
}

function zipCity(seller: FooterSeller): string {
  return [clean(seller.address_zip), clean(seller.address_city)]
    .filter(Boolean)
    .join(' ');
}

/** Rewrites every segment; a segment that becomes `null` is dropped with its separator. */
function mapSegments(
  footerText: string,
  rewrite: (segment: string) => string | null,
): string {
  const parts = footerText.split(SEPARATOR);
  let result: string | null = null;
  for (let index = 0; index < parts.length; index += 2) {
    const segment = rewrite(parts[index]);
    if (segment === null) continue;
    result =
      result === null ? segment : `${result}${parts[index - 1]}${segment}`;
  }
  return result ?? '';
}

export function hasFooterPlaceholders(footerText: string): boolean {
  return footerText.search(PLACEHOLDER) !== -1;
}

export function resolveFooterPlaceholders(
  footerText: string,
  seller: FooterSeller,
): string {
  const values: Record<string, string> = {
    firma: clean(seller.name),
    anschrift: [
      clean(seller.address_street),
      clean(seller.address_line2),
      zipCity(seller),
    ]
      .filter(Boolean)
      .join(', '),
    uid: clean(seller.vat_id),
  };
  return mapSegments(footerText, (segment) => {
    let filled = false;
    let empty = false;
    const resolved = segment.replace(PLACEHOLDER, (_match, key: string) => {
      const value = values[key.toLowerCase()];
      if (value) filled = true;
      else empty = true;
      return value;
    });
    // "UID {uid}" without a UID must not leave a dangling label.
    return empty && !filled ? null : resolved;
  });
}

function sellerParts(seller: FooterSeller): string[] {
  return [
    clean(seller.name),
    clean(seller.address_street),
    clean(seller.address_line2),
    zipCity(seller),
    clean(seller.vat_id),
  ];
}

export type SellerHistory = {
  /** The values the entity carries today. */
  current: string[];
  /** Lower-cased former value → today's value of the same field. */
  former: Map<string, string>;
};

/** `changes` are the `before` rows of the entity's update log, newest first; each one rewinds the state. */
export function formerSellerValues(
  current: FooterSeller,
  changes: readonly unknown[],
): SellerHistory {
  const now = sellerParts(current);
  const stillCurrent = new Set(now.map((value) => value.toLowerCase()));
  const former = new Map<string, string>();
  let state = current;
  for (const change of changes) {
    state = rewind(state, change);
    sellerParts(state).forEach((value, index) => {
      const key = value.toLowerCase();
      if (key && !stillCurrent.has(key) && !former.has(key)) {
        former.set(key, now[index]);
      }
    });
  }
  return { current: now.filter(Boolean), former };
}

function rewind(state: FooterSeller, before: unknown): FooterSeller {
  if (before === null || typeof before !== 'object') return state;
  const row = before as Record<string, unknown>;
  const previous = { ...state };
  for (const field of Object.keys(FOOTER_SELLER_SELECT) as Array<
    keyof FooterSeller
  >) {
    const value = row[field];
    if (typeof value === 'string') previous[field] = value;
    else if (value === null && field !== 'name') previous[field] = null;
  }
  return previous;
}

function segmentKey(segment: string): string {
  return segment.replace(UID_PREFIX, '').trim().toLowerCase();
}

function segmentsOf(text: string): string[] {
  return text
    .split(SEPARATOR)
    .filter((_part, index) => index % 2 === 0)
    .map(segmentKey);
}

/** A seller value as the segments it occupies in a footer; `next` is null for a current value. */
type KnownValue = { keys: string[]; next: string | null };
type Claim = { length: number; next: string | null };

/**
 * A value such as "Landstraße 12, Top 4" spans several segments. Longer values claim their
 * segments first and current ones win a tie, so a former value never matches inside them.
 * A former value made up of current ones only (street split into street and supplement) is
 * still correct on a footer and is left out.
 */
function knownValues({ current, former }: SellerHistory): KnownValue[] {
  const known = (value: string, next: string | null) => ({
    keys: segmentsOf(value),
    next,
  });
  const present = byLength(current.map((value) => known(value, null)));
  const outdated = [...former]
    .map(([value, next]) => known(value, next))
    .filter(({ keys }) => !isCovered(keys, present));
  return byLength([...present, ...outdated]);
}

/** Longest first; the sort is stable, so current values stay ahead of former ones. */
function byLength(values: KnownValue[]): KnownValue[] {
  return values
    .filter(({ keys }) => keys.some(Boolean))
    .sort((a, b) => b.keys.length - a.keys.length);
}

function isCovered(keys: string[], values: KnownValue[]): boolean {
  const claimed = [...claimRuns(keys, values).values()];
  return claimed.reduce((sum, { length }) => sum + length, 0) === keys.length;
}

/** Claimed runs of the footer's segments, by the index they start at. */
function claimRuns(keys: string[], values: KnownValue[]): Map<number, Claim> {
  const claims = new Map<number, Claim>();
  const taken = new Set<number>();
  for (const value of values) {
    const { length } = value.keys;
    for (let start = 0; start + length <= keys.length; start += 1) {
      const fits = value.keys.every(
        (key, offset) =>
          key === keys[start + offset] && !taken.has(start + offset),
      );
      if (!fits) continue;
      claims.set(start, { length, next: value.next });
      for (let offset = 0; offset < length; offset += 1) {
        taken.add(start + offset);
      }
    }
  }
  return claims;
}

/** The text of a run: untouched, or the current value of a former one (empty when there is none). */
function runText(parts: string[], start: number, claim?: Claim): string {
  const end = (start + (claim?.length ?? 1)) * 2 - 1;
  if (typeof claim?.next !== 'string') {
    return parts.slice(start * 2, end).join('');
  }
  const prefix = UID_PREFIX.exec(parts[start * 2])?.[1] ?? '';
  return claim.next && `${prefix}${claim.next}`;
}

function replaceOnce(footerText: string, values: KnownValue[]): string {
  const parts = footerText.split(SEPARATOR);
  const claims = claimRuns(segmentsOf(footerText), values);
  const runs: { text: string; separator: string }[] = [];
  for (let start = 0; start * 2 < parts.length;) {
    const claim = claims.get(start);
    const text = runText(parts, start, claim);
    // A replaced value without a successor is dropped with its separator.
    if (text || !claim) {
      runs.push({ text, separator: parts[start * 2 - 1] ?? '' });
    }
    start += claim?.length ?? 1;
  }
  return runs
    .map(({ text, separator }, index) => (index ? separator : '') + text)
    .join('');
}

/**
 * Replaces former values with current ones; free text is never touched. Repeats until the
 * text is stable, so that a replaced footer is never reported again.
 */
export function replaceFormerSellerValues(
  footerText: string,
  history: SellerHistory,
): string {
  const values = knownValues(history);
  let text = footerText;
  for (let pass = segmentsOf(footerText).length; pass > 0; pass -= 1) {
    const next = replaceOnce(text, values);
    if (next === text) break;
    text = next;
  }
  return text;
}
