import { Prisma } from '@prisma/client';
import { ensureLegalEntityFinanceSettings } from '../finance/legal-entity-finance-settings.helpers.js';
import {
  calendarYearInTimeZone,
  formatInvoiceNumber,
  resolveSiteTimeZone,
} from '../sales/helpers/invoice-number.helpers.js';
import {
  assertCreditNoteSeriesFree,
  seriesYear,
} from './credit-note-series.helpers.js';

export interface GenerateCreditNoteNumberOptions {
  /** Legal entity whose number series is used. */
  legalEntityId: string;
  siteId?: string | null;
  timeZone?: string;
}

/** The entity's credit note prefix; updating its settings row first takes the row lock of the series. */
export async function lockCreditNotePrefix(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
): Promise<string> {
  const settings = await ensureLegalEntityFinanceSettings(
    tx,
    tenantId,
    legalEntityId,
  );
  // The returned row carries the prefix as committed at that point.
  const { credit_note_prefix: prefix } =
    await tx.legalEntityFinanceSettings.update({
      where: { id: settings.id },
      data: { updatedAt: new Date() },
    });
  return prefix;
}

/**
 * Next credit note number of the legal entity (AUT-2948): own prefix and gap-free series. The entity
 * settings row is updated first, so concurrent allocations (and prefix changes) queue on its row lock.
 */
export async function generateCreditNoteNumber(
  tx: Prisma.TransactionClient,
  tenantId: string,
  creditDate: Date,
  { legalEntityId, siteId, timeZone }: GenerateCreditNoteNumberOptions,
): Promise<string> {
  const year = calendarYearInTimeZone(
    creditDate,
    timeZone ?? (await resolveSiteTimeZone(tx, tenantId, siteId)),
  );
  const prefix = await lockCreditNotePrefix(tx, tenantId, legalEntityId);

  const sequenceYear = seriesYear(prefix, year);
  const sequence = await tx.creditNoteSequence.upsert({
    where: {
      tenant_id_legal_entity_id_year: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        year: sequenceYear,
      },
    },
    update: { current: { increment: 1 } },
    create: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      year: sequenceYear,
      current: 1,
    },
  });

  const creditNumber = formatInvoiceNumber(prefix, year, sequence.current);
  const clashes = await tx.creditNote.count({
    where: { tenant_id: tenantId, credit_number: creditNumber },
  });
  if (clashes > 0) {
    // Names the cause instead of failing on the unique index; the rejection rolls the counter back.
    await assertCreditNoteSeriesFree(tx, tenantId, {
      legalEntityId,
      prefix,
      year,
      nextNumber: sequence.current,
    });
  }
  return creditNumber;
}
