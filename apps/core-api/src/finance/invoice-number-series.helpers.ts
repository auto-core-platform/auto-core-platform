import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  listIssuedSeriesNumbers,
  resolvePrefixYear,
} from '../sales/helpers/invoice-number.helpers.js';
import { INVOICE_NEXT_NUMBER_TOO_LOW_CODE } from './finance-invoice-prefix.helpers.js';

export type InvoiceSeries = {
  tenantId: string;
  legalEntityId: string;
  /** Settings row of the legal entity; its row lock serialises invoice issuing. */
  settingsId: string;
  /** Prefix the settings row holds now; written back unchanged to lock the row. */
  storedPrefix: string;
  prefix: string;
  /** Counter year: the calendar year for a `{YYYY}` prefix, else 0. */
  sequenceYear: number;
};

/**
 * Takes the lock invoice issuing takes, then reads the highest issued number and the counter, so
 * no invoice can be numbered between this read and the counter write (AUT-3469).
 */
async function lockSeries(tx: Prisma.TransactionClient, series: InvoiceSeries) {
  await tx.legalEntityFinanceSettings.update({
    where: { id: series.settingsId },
    data: { invoice_prefix: series.storedPrefix },
  });
  const scope = {
    tenant_id: series.tenantId,
    legal_entity_id: series.legalEntityId,
    year: series.sequenceYear,
  };
  const counter = await tx.invoiceSequence.findFirst({
    where: scope,
    select: { current: true },
  });
  const issued = await listIssuedSeriesNumbers(
    tx,
    series.tenantId,
    resolvePrefixYear(series.prefix, series.sequenceYear),
    counter?.current,
  );
  const highest = issued.reduce((max, value) => Math.max(max, value), 0);
  return { scope, highest, counter };
}

/**
 * Sets the next number; with an unchanged prefix it may go down again, but never to or below an
 * issued invoice. A new prefix is checked by `assertInvoiceSeriesFree` (AUT-3468).
 */
export async function setNextInvoiceNumber(
  tx: Prisma.TransactionClient,
  series: InvoiceSeries,
  nextNumber: number,
): Promise<void> {
  const { scope, highest, counter } = await lockSeries(tx, series);
  if (series.prefix === series.storedPrefix && nextNumber <= highest) {
    throw new ConflictException({
      code: INVOICE_NEXT_NUMBER_TOO_LOW_CODE,
      message: `next_invoice_number (${nextNumber}) must be greater than the highest issued invoice number (${highest}) for ${series.sequenceYear}.`,
      highestIssued: String(highest),
    });
  }
  const current = nextNumber - 1;
  if (counter) {
    await tx.invoiceSequence.updateMany({ where: scope, data: { current } });
  } else {
    await tx.invoiceSequence.create({ data: { ...scope, current } });
  }
}
