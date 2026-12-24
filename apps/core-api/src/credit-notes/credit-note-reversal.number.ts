import type { Prisma } from '@prisma/client';
import { formatInvoiceNumber } from '../sales/helpers/invoice-number.helpers.js';
import { lockCreditNotePrefix } from './credit-note-number.helpers.js';
import { seriesYear } from './credit-note-series.helpers.js';

/**
 * AUT-2954: next "Storno der Gutschrift" number of the legal entity. It counts on its own next to the
 * credit note series and reads `ST-` plus that series' prefix, so it stays unique per tenant.
 */
export async function generateCreditNoteReversalNumber(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
  year: number,
): Promise<string> {
  const prefix = await lockCreditNotePrefix(tx, tenantId, legalEntityId);
  const key = {
    tenant_id: tenantId,
    legal_entity_id: legalEntityId,
    year: seriesYear(prefix, year),
  };
  // A prefix handed over between entities may have used the next number already: count past it.
  for (;;) {
    const { reversal_current } = await tx.creditNoteSequence.upsert({
      where: { tenant_id_legal_entity_id_year: key },
      update: { reversal_current: { increment: 1 } },
      create: { ...key, reversal_current: 1 },
    });
    const number = formatInvoiceNumber(`ST-${prefix}`, year, reversal_current);
    const taken = await tx.creditNote.count({
      where: { tenant_id: tenantId, reversal_number: number },
    });
    if (taken === 0) return number;
  }
}
