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
function textParts(value: string | null): string[] {
  return (value ?? '').replace(/\s+/g, ' ').split(' / ').sort();
}

function normalized(value: string | null): string {
  return textParts(value).join(' / ');
}

/** Before AUT-2928 every non-UTF-8 letter was stored as U+FFFD. */
function samePart(stored: string, parsed: string): boolean {
  const letters = [...parsed];
  const storedLetters = [...stored];
  return (
    storedLetters.length === letters.length &&
    storedLetters.every((c, i) => c === '\uFFFD' || c === letters[i])
  );
}

function sameText(stored: string | null, parsed: string | null): boolean {
  const open = textParts(parsed);
  const storedParts = textParts(stored);
  return (
    storedParts.length === open.length &&
    storedParts.every((part) => {
      const index = open.findIndex((other) => samePart(part, other));
      if (index >= 0) open.splice(index, 1);
      return index >= 0;
    })
  );
}

/** Before AUT-2911 a collective booking kept the purpose of one payment only. */
function samePurpose(
  stored: string | null,
  entry: ParsedCamt053Entry,
): boolean {
  if (sameText(stored, entry.referenceText)) return true;
  return (
    (entry.collectiveCount ?? 0) > 1 &&
    stored !== null &&
    textParts(entry.referenceText).some((part) => samePart(stored, part))
  );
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
    samePurpose(row.reference_text ?? null, entry)
  );
}

function samePayee(row: PositionKeyRow, entry: ParsedCamt053Entry): boolean {
  return sameText(row.remitter_name ?? null, entry.remitterName);
}

/**
 * The entries already stored under an old position key. Every stored row
 * accounts for one booking only; the same key in two statements of one file is
 * one booking.
 */
export function storedUnderPositionKey(
  entries: ParsedCamt053Entry[],
  existing: PositionKeyRow[],
): Set<ParsedCamt053Entry> {
  const open = new Set(
    existing.filter((row) => POSITION_REF.test(row.bank_ref)),
  );
  const refs = new Set(existing.map((row) => row.bank_ref));
  const candidates = [
    ...new Map(
      entries
        .filter((entry) => entry.hasFallbackRef && !refs.has(entry.bankRef))
        .map((entry) => [entry.bankRef, entry]),
    ).values(),
  ];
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
  // A collective booking stored as one row before it was split (AUT-2911),
  // first with the same payee, then with any (debits before AUT-1322).
  const wholeBookings = new Set<object>();
  for (const payeeMatches of [samePayee, () => true]) {
    for (const entry of candidates) {
      const parent = entry.collectiveParent;
      if (!parent || found.has(entry) || wholeBookings.has(parent)) continue;
      const whole = claim(
        entry,
        (row) =>
          sameBooking(row, entry, parent.amount) && payeeMatches(row, entry),
      );
      if (whole) wholeBookings.add(parent);
    }
  }
  for (const entry of candidates) {
    if (entry.collectiveParent && wholeBookings.has(entry.collectiveParent)) {
      found.add(entry);
    }
  }
  // Older imports read another payee for debits (before AUT-1322).
  for (const entry of candidates) {
    if (found.has(entry)) continue;
    claim(entry, (row) => sameBooking(row, entry, entry.amount));
  }
  return found;
}
