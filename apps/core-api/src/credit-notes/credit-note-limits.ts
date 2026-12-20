import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  InvoiceSnapshotV2,
  InvoiceSnapshotV2TaxBucket,
} from '../invoices/invoice-snapshot-v2.js';

const rateKey = (rate: string) => new Prisma.Decimal(rate).toFixed(2);

/**
 * A credit note may never refund more than the invoice, per VAT rate: with a negative line on the invoice the
 * rate bucket is smaller than its positive lines, so crediting only the positive lines is refused. Each bucket
 * of this credit must also keep the sign of the original bucket, so a negative line cannot be credited alone.
 */
export function assertCreditWithinInvoiceTotals(input: {
  originalSnapshot: InvoiceSnapshotV2;
  taxBreakdown: readonly InvoiceSnapshotV2TaxBucket[];
  priorCreditTaxBuckets: readonly InvoiceSnapshotV2TaxBucket[];
}): void {
  const priorNet = new Map<string, Prisma.Decimal>();
  for (const bucket of input.priorCreditTaxBuckets) {
    const key = rateKey(bucket.rate);
    priorNet.set(
      key,
      (priorNet.get(key) ?? new Prisma.Decimal(0)).add(bucket.net),
    );
  }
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
    const total = (priorNet.get(key) ?? new Prisma.Decimal(0)).add(net);
    const withinLimit = original.gte(0)
      ? net.gte(0) && total.lte(original)
      : net.lte(0) && total.gte(original);
    if (!withinLimit) {
      throw new ConflictException({
        code: 'CREDIT_LIMIT_EXCEEDED',
        message:
          'Credit amount exceeds the invoice amount for this VAT rate. Include the negative line to credit it.',
      });
    }
  }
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
