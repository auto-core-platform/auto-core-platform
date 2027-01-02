import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CreditNoteStatus, Prisma } from '@prisma/client';
import { BAD_DEBT_LEDGER_REASONS } from '../finance/receivables/invoice-balance.js';
import type { InvoiceSnapshotV2TaxBucket } from '../invoices/invoice-snapshot-v2.js';
import type { IssuedInvoiceSnapshot } from '../invoices/invoice-snapshot-v3.js';

const ZERO = new Prisma.Decimal(0);
const rateKey = (rate: string) => new Prisma.Decimal(rate).toFixed(2);

function limitExceeded(message: string) {
  return new ConflictException({ code: 'CREDIT_LIMIT_EXCEEDED', message });
}

function sumBuckets(
  buckets: readonly InvoiceSnapshotV2TaxBucket[],
  key: 'net' | 'gross',
): Prisma.Decimal {
  return buckets.reduce((acc, bucket) => acc.add(bucket[key]), ZERO);
}

/** Sum of prior credit net per VAT rate. */
function priorNetByRate(
  buckets: readonly InvoiceSnapshotV2TaxBucket[],
): Map<string, Prisma.Decimal> {
  const byRate = new Map<string, Prisma.Decimal>();
  for (const bucket of buckets) {
    const key = rateKey(bucket.rate);
    byRate.set(key, (byRate.get(key) ?? ZERO).add(bucket.net));
  }
  return byRate;
}

/** The credit bucket keeps the sign of the original bucket and stays within it, prior credits included. */
function bucketWithinLimit(
  original: Prisma.Decimal,
  net: Prisma.Decimal,
  total: Prisma.Decimal,
): boolean {
  return original.gte(0)
    ? net.gte(0) && total.lte(original)
    : net.lte(0) && total.gte(original);
}

/**
 * A credit note may never refund more than the invoice: per VAT rate (a bucket with a negative line is smaller
 * than its positive lines, so a negative line cannot be credited alone) and in total (a negative line of another
 * rate that is left out would otherwise slip through the per-rate check).
 */
export function assertCreditWithinInvoiceTotals(input: {
  originalSnapshot: IssuedInvoiceSnapshot;
  taxBreakdown: readonly InvoiceSnapshotV2TaxBucket[];
  priorCreditTaxBuckets: readonly InvoiceSnapshotV2TaxBucket[];
  totals?: { net: Prisma.Decimal; gross: Prisma.Decimal };
}): void {
  const prior = priorNetByRate(input.priorCreditTaxBuckets);
  const originalByRate = new Map(
    input.originalSnapshot.tax_breakdown.map((bucket) => [
      rateKey(bucket.rate),
      new Prisma.Decimal(bucket.net),
    ]),
  );

  for (const bucket of input.taxBreakdown) {
    const key = rateKey(bucket.rate);
    const original = originalByRate.get(key);
    if (original === undefined) continue;
    const net = new Prisma.Decimal(bucket.net);
    const total = (prior.get(key) ?? ZERO).add(net);
    if (!bucketWithinLimit(original, net, total)) {
      throw limitExceeded(
        'Credit amount exceeds the invoice amount for this VAT rate. Include the negative line to credit it.',
      );
    }
  }

  if (input.totals && input.originalSnapshot.tax_breakdown.length > 0) {
    const { net, gross } = input.totals;
    const priorBuckets = input.priorCreditTaxBuckets;
    if (
      sumBuckets(priorBuckets, 'net')
        .add(net)
        .gt(input.originalSnapshot.total_net) ||
      sumBuckets(priorBuckets, 'gross')
        .add(gross)
        .gt(input.originalSnapshot.total_gross)
    ) {
      throw limitExceeded(
        'Credit amount exceeds the invoice amount. Include the negative line to credit it.',
      );
    }
  }
}

/**
 * AUT-2915: a rest written off as Skonto/Kleinbetrag already lowered revenue and VAT. Crediting it again would
 * lower both twice, so the bank allocation has to be undone first.
 */
export async function assertCreditLeavesWriteOff(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    invoice: { id: string; total_gross: Prisma.Decimal };
    creditGross: Prisma.Decimal;
  },
): Promise<void> {
  const { tenantId, invoice } = input;
  // AUT-4237: a bad debt corrected VAT per rate already, which the totals below cannot tell apart.
  const badDebt = await tx.invoiceWriteOff.aggregate({
    where: {
      tenant_id: tenantId,
      invoice_id: invoice.id,
      reversed_on: null,
      reason: { in: [...BAD_DEBT_LEDGER_REASONS] },
    },
    _sum: { amount: true },
  });
  if (badDebt._sum.amount?.gt(0)) {
    throw new ConflictException({
      code: 'CREDIT_BLOCKED_BY_BAD_DEBT',
      message:
        'Part of this invoice is written off as bad debt. Take the write-off back before crediting it.',
    });
  }
  const writtenOff = await tx.invoiceWriteOff.aggregate({
    where: { tenant_id: tenantId, invoice_id: invoice.id, reversed_on: null },
    _sum: { amount: true },
  });
  if (!writtenOff._sum.amount) return;
  const credited = await tx.creditNote.aggregate({
    where: {
      tenant_id: tenantId,
      original_invoice_id: invoice.id,
      status: CreditNoteStatus.FINALIZED,
    },
    _sum: { total_gross: true },
  });
  const total = input.creditGross
    .plus(writtenOff._sum.amount)
    .plus(credited._sum.total_gross ?? 0);
  if (total.gt(invoice.total_gross)) {
    throw limitExceeded(
      'Part of this invoice is written off. Take the write-off back before crediting it (Skonto or small amount: undo the bank allocation).',
    );
  }
}

/** AUT-3338: the down payments covered the whole invoice, so nothing is left to pay on it. */
export function isFullyPrepaid(
  snapshot: Pick<IssuedInvoiceSnapshot, 'down_payments' | 'total_gross'>,
): boolean {
  return (
    !!snapshot.down_payments?.length &&
    new Prisma.Decimal(snapshot.total_gross).isZero()
  );
}

/** A credit note must refund money: a selection that only holds negative lines would charge the customer. */
export function assertCreditRefundsMoney(totals: {
  net: Prisma.Decimal;
  gross: Prisma.Decimal;
}): void {
  if (totals.net.lte(0) && totals.gross.lte(0)) {
    throw new UnprocessableEntityException({
      code: 'NEGATIVE_LINE_CREDIT_UNSUPPORTED',
      message:
        'A negative line cannot be credited on its own. Select at least one positive line.',
    });
  }
}
