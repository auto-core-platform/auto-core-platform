import { createHash } from 'node:crypto';
import type { ParsedCamt053Entry } from './camt053.parser.js';

/** Key stored before AUT-2929: it ended in the position of the entry in the file. */
const POSITION_REF = /^DBIT-\d{4}-\d{2}-\d{2}-\d+\.\d{2}-[A-Z]{3}-\d+(\/.*)?$/;

export const POSITION_REF_PREFIX = 'DBIT-';

/** What a stored row needs to be recognised by its content. */
export interface PositionKeyRow {
  bank_ref: string;
  booking_date: Date;
  is_credit: boolean;
  amount: { toFixed(digits: number): string };
  currency: string;
  remitter_name?: string | null;
  reference_text?: string | null;
}

/** A collective booking joins its payers and purposes in the bank's order. */
function normalized(value: string | null): string {
  return (value ?? '').replace(/\s+/g, ' ').split(' / ').sort().join(' / ');
}

function contentDigest(entry: ParsedCamt053Entry): string {
  const content = JSON.stringify([
    normalized(entry.remitterName),
    normalized(entry.referenceText),
  ]);
  return createHash('sha256').update(content).digest('hex').slice(0, 16);
}

/**
 * AUT-2929: a debit without bank reference is identified by date, amount,
 * payee and purpose, never by its place in the file. Identical bookings are
 * counted, so two equal fees of one day stay two entries.
 */
export function assignFallbackRefs(
  entries: ParsedCamt053Entry[],
  seen: Map<string, number>,
): ParsedCamt053Entry[] {
  return entries.map((entry) => {
    if (!entry.hasFallbackRef) return entry;
    const key = `${POSITION_REF_PREFIX}${entry.bookingDate}-${entry.amount}-${entry.currency}-H${contentDigest(entry)}`;
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);
    return { ...entry, bankRef: `${key}-${occurrence}` };
  });
}

function sameBooking(
  row: PositionKeyRow,
  entry: ParsedCamt053Entry,
  amount: string,
): boolean {
  return (
    !row.is_credit &&
    row.booking_date.toISOString().slice(0, 10) === entry.bookingDate &&
    row.amount.toFixed(2) === amount &&
    row.currency === entry.currency &&
    (row.reference_text ?? null) === entry.referenceText
  );
}

function samePayee(row: PositionKeyRow, entry: ParsedCamt053Entry): boolean {
  return (row.remitter_name ?? null) === entry.remitterName;
}

/**
 * The entries already stored under an old position key. Every stored row
 * accounts for one entry only.
 */
export function storedUnderPositionKey(
  entries: ParsedCamt053Entry[],
  existing: PositionKeyRow[],
): Set<ParsedCamt053Entry> {
  const open = new Set(
    existing.filter((row) => POSITION_REF.test(row.bank_ref)),
  );
  const refs = new Set(existing.map((row) => row.bank_ref));
  const candidates = entries.filter(
    (entry) => entry.hasFallbackRef && !refs.has(entry.bankRef),
  );
  const found = new Set<ParsedCamt053Entry>();
  const claim = (
    entry: ParsedCamt053Entry,
    matches: (row: PositionKeyRow) => boolean,
  ): boolean => {
    const row = [...open].find(matches);
    if (!row) return false;
    open.delete(row);
    found.add(entry);
    return true;
  };

  for (const entry of candidates) {
    claim(
      entry,
      (row) => sameBooking(row, entry, entry.amount) && samePayee(row, entry),
    );
  }
  // A collective booking stored as one row before it was split (AUT-2911).
  const wholeBookings = new Set<object>();
  for (const entry of candidates) {
    const parent = entry.collectiveParent;
    if (!parent || found.has(entry) || wholeBookings.has(parent)) continue;
    const whole = claim(
      entry,
      (row) => sameBooking(row, entry, parent.amount) && samePayee(row, entry),
    );
    if (whole) wholeBookings.add(parent);
  }
  for (const entry of candidates) {
    if (entry.collectiveParent && wholeBookings.has(entry.collectiveParent)) {
      found.add(entry);
    }
  }
  // Older imports read another payee for debits (before AUT-2914).
  for (const entry of candidates) {
    if (found.has(entry)) continue;
    claim(entry, (row) => sameBooking(row, entry, entry.amount));
  }
  return found;
}
