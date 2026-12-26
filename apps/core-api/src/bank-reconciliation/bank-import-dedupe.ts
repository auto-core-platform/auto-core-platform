import {
  POSITION_REF_PREFIX,
  storedUnderPositionKey,
  type PositionKeyRow,
} from './bank-fallback-ref.js';
import type { ParsedCamt053Entry } from './camt053.parser.js';

/** What identifies the same booking besides its bank reference. */
type BookingContent = Pick<
  ParsedCamt053Entry,
  'bookingDate' | 'isCredit' | 'amount' | 'currency'
>;

export type ExistingBankBooking = PositionKeyRow;

export interface DedupedEntries {
  entries: ParsedCamt053Entry[];
  duplicateCount: number;
}

function contentKey(booking: BookingContent): string {
  return [
    booking.bookingDate,
    booking.isCredit ? 'C' : 'D',
    booking.amount,
    booking.currency,
  ].join(':');
}

/**
 * Bank references (e.g. camt.053 NtryRef) are only unique within one
 * statement. A booking whose reference is already taken by a different
 * booking is stored under the reference plus its content, so it is never
 * dropped as a duplicate.
 */
export function contentScopedBankRef(
  bankRef: string,
  booking: BookingContent,
): string {
  return `${bankRef}#${contentKey(booking)}`;
}

function bankRefLookupKeys(entries: ParsedCamt053Entry[]): string[] {
  return [
    ...new Set(
      entries.flatMap((e) => [
        e.bankRef,
        contentScopedBankRef(e.bankRef, e),
        ...(e.collectiveParent
          ? [
              e.collectiveParent.bankRef,
              contentScopedBankRef(e.collectiveParent.bankRef, {
                ...e,
                amount: e.collectiveParent.amount,
              }),
            ]
          : []),
      ]),
    ),
  ];
}

/** Stored rows that may be one of the entries: by reference, or by content under an old position key. */
export function bankRefLookupWhere(entries: ParsedCamt053Entry[]) {
  const fallbackDays = [
    ...new Set(
      entries.filter((e) => e.hasFallbackRef).map((e) => e.bookingDate),
    ),
  ];
  return [
    { bank_ref: { in: bankRefLookupKeys(entries) } },
    ...(fallbackDays.length > 0
      ? [
          {
            bank_ref: { startsWith: POSITION_REF_PREFIX },
            booking_date: {
              in: fallbackDays.map((day) => new Date(`${day}T00:00:00.000Z`)),
            },
          },
        ]
      : []),
  ];
}

/** An earlier import stored the whole collective booking as one row. */
function storedAsCollective(
  entry: ParsedCamt053Entry,
  contentsByRef: Map<string, Set<string>>,
): boolean {
  const parent = entry.collectiveParent;
  if (!parent) return false;
  const whole = { ...entry, amount: parent.amount };
  const content = contentKey(whole);
  return [parent.bankRef, contentScopedBankRef(parent.bankRef, whole)].some(
    (ref) => contentsByRef.get(ref)?.has(content),
  );
}

/**
 * Same reference and same content is a duplicate (same or overlapping
 * statement). Same reference with other amount, date, direction or currency is
 * a new booking. Rows imported earlier keep their key.
 */
export function dedupeBankEntries(
  entries: ParsedCamt053Entry[],
  existing: ExistingBankBooking[],
): DedupedEntries {
  const takenRefs = new Set<string>();
  const contentsByRef = new Map<string, Set<string>>();
  const remember = (ref: string, content: string) => {
    takenRefs.add(ref);
    const contents = contentsByRef.get(ref) ?? new Set<string>();
    contents.add(content);
    contentsByRef.set(ref, contents);
  };

  for (const row of existing) {
    remember(
      row.bank_ref,
      contentKey({
        bookingDate: row.booking_date.toISOString().slice(0, 10),
        isCredit: row.is_credit,
        amount: row.amount.toFixed(2),
        currency: row.currency,
      }),
    );
  }

  const storedByContent = storedUnderPositionKey(entries, existing);
  const accepted: ParsedCamt053Entry[] = [];
  for (const entry of entries) {
    const content = contentKey(entry);
    if (storedByContent.has(entry)) {
      // The same booking later in this file is a duplicate too.
      remember(entry.bankRef, content);
      continue;
    }
    const scopedRef = contentScopedBankRef(entry.bankRef, entry);
    if (contentsByRef.get(entry.bankRef)?.has(content)) continue;
    if (storedAsCollective(entry, contentsByRef)) continue;
    if (takenRefs.has(scopedRef)) continue;
    const bankRef = takenRefs.has(entry.bankRef) ? scopedRef : entry.bankRef;
    remember(bankRef, content);
    accepted.push({ ...entry, bankRef });
  }
  return {
    entries: accepted,
    duplicateCount: entries.length - accepted.length,
  };
}
