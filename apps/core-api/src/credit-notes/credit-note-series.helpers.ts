import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { normalizeNumberPrefix } from '../finance/finance-invoice-prefix.helpers.js';
import {
  formatInvoiceNumber,
  resolvePrefixYear,
} from '../sales/helpers/invoice-number.helpers.js';

export const CREDIT_NOTE_PREFIX_INVALID_CODE = 'CREDIT_NOTE_PREFIX_INVALID';
export const CREDIT_NOTE_PREFIX_IN_USE_CODE = 'CREDIT_NOTE_PREFIX_IN_USE';
export const CREDIT_NOTE_NUMBER_ALREADY_USED_CODE =
  'CREDIT_NOTE_NUMBER_ALREADY_USED';

export interface CreditNoteSeriesPosition {
  legalEntityId: string;
  prefix: string;
  year: number;
  nextNumber: number;
}

export function normalizeCreditNotePrefix(prefix: string): string {
  return normalizeNumberPrefix(prefix, {
    code: CREDIT_NOTE_PREFIX_INVALID_CODE,
    field: 'credit_note_prefix',
  });
}

/** Returns the settings update with a trimmed, validated `credit_note_prefix` (unchanged when absent). */
export function withNormalizedCreditNotePrefix<
  T extends { credit_note_prefix?: string },
>(data: T): T {
  return data.credit_note_prefix === undefined
    ? data
    : {
        ...data,
        credit_note_prefix: normalizeCreditNotePrefix(data.credit_note_prefix),
      };
}

/**
 * Rejects a save after which the entity's invoices and credit notes would share a prefix. The stored-row
 * checks cannot see this when one request sets both.
 */
export function assertSeriesPrefixesDistinct(
  current: { invoice_prefix: string; credit_note_prefix: string },
  next: { invoicePrefix?: string; creditNotePrefix?: string },
): void {
  const invoice = next.invoicePrefix ?? current.invoice_prefix;
  const creditNote = next.creditNotePrefix ?? current.credit_note_prefix;
  const unchanged =
    invoice === current.invoice_prefix &&
    creditNote === current.credit_note_prefix;
  if (unchanged || invoice !== creditNote) return;
  throw new ConflictException({
    code: CREDIT_NOTE_PREFIX_IN_USE_CODE,
    message: 'Invoices and credit notes cannot use the same prefix.',
  });
}

/** Counter year of a series: the calendar year for a `{YYYY}` prefix, else 0. */
export function seriesYear(prefix: string, year: number): number {
  return prefix.includes('{YYYY}') ? year : 0;
}

/** Credit numbers are unique per tenant: no other entity and no invoice series may use the prefix. */
export async function assertCreditNotePrefixFree(
  db: Pick<Prisma.TransactionClient, 'legalEntityFinanceSettings'>,
  tenantId: string,
  legalEntityId: string,
  prefix: string,
): Promise<void> {
  const clash = await db.legalEntityFinanceSettings.findFirst({
    where: {
      tenant_id: tenantId,
      OR: [
        { credit_note_prefix: prefix, legal_entity_id: { not: legalEntityId } },
        { invoice_prefix: prefix },
      ],
    },
    select: { id: true },
  });
  if (clash) {
    throw new ConflictException({
      code: CREDIT_NOTE_PREFIX_IN_USE_CODE,
      message:
        'This credit note prefix is already used by another number series.',
    });
  }
}

/** Rejects a series that would run into an already issued credit number of the tenant. */
export async function assertCreditNoteSeriesFree(
  db: Pick<Prisma.TransactionClient, 'creditNote'>,
  tenantId: string,
  { legalEntityId, prefix, year, nextNumber }: CreditNoteSeriesPosition,
): Promise<void> {
  const resolved = resolvePrefixYear(prefix, year);
  const issued = await db.creditNote.findMany({
    where: { tenant_id: tenantId, credit_number: { startsWith: resolved } },
    select: { credit_number: true },
  });
  const taken = issued
    .map((note) => (note.credit_number ?? '').slice(resolved.length))
    // Written like a series writes it: padded to 4 digits.
    .filter((digits) => digits === String(Number(digits)).padStart(4, '0'))
    .map(Number)
    .filter((value) => value >= nextNumber);
  if (taken.length === 0) return;
  const first = formatInvoiceNumber(prefix, year, Math.min(...taken));
  const free = Math.max(...taken) + 1;
  throw new ConflictException({
    code: CREDIT_NOTE_NUMBER_ALREADY_USED_CODE,
    message: `Credit note number ${first} is already used. Free from ${free}.`,
    takenNumber: first,
    nextFreeNumber: String(free),
    legalEntityId,
  });
}

/** Number the next credit note of the entity gets in the counter of `year` (0: prefix without year). */
export async function nextCreditNoteNumber(
  db: Pick<Prisma.TransactionClient, 'creditNoteSequence'>,
  tenantId: string,
  legalEntityId: string,
  year: number,
): Promise<number> {
  const sequence = await db.creditNoteSequence.findFirst({
    where: { tenant_id: tenantId, legal_entity_id: legalEntityId, year },
    select: { current: true },
  });
  return (sequence?.current ?? 0) + 1;
}
