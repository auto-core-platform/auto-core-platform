import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { resolvePrefixYear } from '../sales/helpers/invoice-number.helpers.js';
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
 * Highest number carried by an issued invoice of this series, 0 without one. Invoice numbers are
 * unique per tenant, so every invoice with the resolved prefix counts, whoever issued it.
 */
async function highestIssuedNumber(
  tx: Prisma.TransactionClient,
  series: InvoiceSeries,
): Promise<number> {
  const prefix = resolvePrefixYear(series.prefix, series.sequenceYear);
  const invoices = await tx.invoice.findMany({
    where: {
      tenant_id: series.tenantId,
      invoice_number: { startsWith: prefix },
    },
    select: { invoice_number: true },
  });
  return invoices.reduce((highest, { invoice_number }) => {
    const rest = invoice_number?.startsWith(prefix)
      ? invoice_number.slice(prefix.length)
      : '';
    return /^\d+$/.test(rest) ? Math.max(highest, Number(rest)) : highest;
  }, 0);
}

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
  const highest = await highestIssuedNumber(tx, series);
  const counter = await tx.invoiceSequence.findFirst({
    where: scope,
    select: { current: true },
  });
  return { scope, highest, counter };
}

async function writeCounter(
  tx: Prisma.TransactionClient,
  { scope, counter }: Awaited<ReturnType<typeof lockSeries>>,
  current: number,
): Promise<void> {
  if (counter) {
    await tx.invoiceSequence.updateMany({ where: scope, data: { current } });
  } else {
    await tx.invoiceSequence.create({ data: { ...scope, current } });
  }
}

/** Sets the next number; it may go down again, but never to or below an issued invoice. */
export async function setNextInvoiceNumber(
  tx: Prisma.TransactionClient,
  series: InvoiceSeries,
  nextNumber: number,
): Promise<void> {
  const locked = await lockSeries(tx, series);
  if (nextNumber <= locked.highest) {
    throw new ConflictException({
      code: INVOICE_NEXT_NUMBER_TOO_LOW_CODE,
      message: `next_invoice_number (${nextNumber}) must be greater than the highest issued invoice number (${locked.highest}) for ${series.sequenceYear}.`,
      highestIssued: String(locked.highest),
    });
  }
  await writeCounter(tx, locked, nextNumber - 1);
}

/**
 * After a prefix change: a counter that was lowered must not run into numbers already issued
 * with the prefix it now uses.
 */
export async function raiseCounterAboveIssued(
  tx: Prisma.TransactionClient,
  series: InvoiceSeries,
): Promise<void> {
  const locked = await lockSeries(tx, series);
  if (locked.highest > (locked.counter?.current ?? 0)) {
    await writeCounter(tx, locked, locked.highest);
  }
}
