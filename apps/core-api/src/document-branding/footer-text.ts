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
    zipCity(seller),
    clean(seller.vat_id),
  ];
}

/**
 * Lower-cased former value → today's value of the same field. `changes` are the
 * `before` rows of the entity's update log, newest first; each one rewinds the state.
 */
export function formerSellerValues(
  current: FooterSeller,
  changes: readonly unknown[],
): Map<string, string> {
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
  return former;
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

/** Replaces whole segments that hold a former value; free text is never touched. */
export function replaceFormerSellerValues(
  footerText: string,
  former: ReadonlyMap<string, string>,
): string {
  return mapSegments(footerText, (segment) => {
    const prefix = UID_PREFIX.exec(segment)?.[1] ?? '';
    const next = former.get(segment.slice(prefix.length).trim().toLowerCase());
    if (next === undefined) return segment;
    return next ? `${prefix}${next}` : null;
  });
}
