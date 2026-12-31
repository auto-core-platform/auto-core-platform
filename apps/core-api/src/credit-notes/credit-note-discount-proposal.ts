import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { InvoiceSnapshotV2TaxBucket } from '../invoices/invoice-snapshot-v2.js';
import type { IssuedInvoiceSnapshot } from '../invoices/invoice-snapshot-v3.js';
import {
  allocateCreditLineAmounts,
  allocateCreditNetAmount,
  computeRemainingLineBalances,
  type OriginalLineSnapshot,
  type PriorCreditLine,
} from './credit-note-allocation.js';
import {
  distributeCreditDiscount,
  fromCents,
  type CreditDistributionUnit,
} from './credit-note-distribution.js';
import {
  assertCreditRefundsMoney,
  assertCreditWithinInvoiceTotals,
} from './credit-note-limits.js';
import {
  applyOriginalLineSigns,
  computeCreditNoteTaxSummary,
  originalLineSigns,
} from './credit-note-snapshot.js';

type TaxLine = { tax_rate: string; net: string; tax: string; gross: string };

const rateKey = (rate: string) => new Prisma.Decimal(rate).toFixed(2);

function sumBuckets(
  buckets: readonly InvoiceSnapshotV2TaxBucket[],
  rate: string,
): Prisma.Decimal {
  return buckets
    .filter((bucket) => rateKey(bucket.rate) === rate)
    .reduce((total, bucket) => total.add(bucket.net), new Prisma.Decimal(0));
}

/**
 * The total discount of a credit note spread over the open, positive lines that are not credited by quantity.
 * Every figure comes from the same tax summary that books the draft, so preview and draft agree to the cent.
 */
export function proposeCreditDiscount(input: {
  unit: CreditDistributionUnit;
  value: Prisma.Decimal;
  originalSnapshot: IssuedInvoiceSnapshot;
  originalLines: OriginalLineSnapshot[];
  priorCredits: PriorCreditLine[];
  quantityLines: ReadonlyArray<{
    originalItemId: string;
    quantity: Prisma.Decimal;
  }>;
  priorCreditTaxBuckets: readonly InvoiceSnapshotV2TaxBucket[];
}) {
  const { originalSnapshot, priorCredits, priorCreditTaxBuckets } = input;
  if (input.value.lte(0) || (input.unit === 'PERCENT' && input.value.gt(100))) {
    throw new BadRequestException({
      code: 'CREDIT_AMOUNT_INVALID',
      message: 'The discount must be above zero and at most 100 percent.',
    });
  }
  const items = new Map(originalSnapshot.items.map((item) => [item.id, item]));
  const originals = new Map(input.originalLines.map((line) => [line.id, line]));
  const remaining = computeRemainingLineBalances(
    input.originalLines,
    priorCredits,
  );

  const toTaxLine = (
    id: string,
    amounts: Parameters<typeof applyOriginalLineSigns>[1],
  ): TaxLine => {
    const item = items.get(id)!;
    const signed = applyOriginalLineSigns(item, amounts);
    return {
      tax_rate: item.tax_rate,
      net: signed.net.toFixed(2),
      tax: signed.tax.toFixed(2),
      gross: signed.gross.toFixed(2),
    };
  };
  const byQuantity = input.quantityLines.map((line) =>
    toTaxLine(
      line.originalItemId,
      allocateCreditLineAmounts({
        original: originals.get(line.originalItemId)!,
        creditQuantity: line.quantity,
        priorCredits,
      }),
    ),
  );
  const byAmount = (netByLine: Iterable<[string, Prisma.Decimal]>) =>
    [...netByLine]
      .filter(([, net]) => net.gt(0))
      .map(([id, netAmount]) =>
        toTaxLine(
          id,
          allocateCreditNetAmount({
            original: originals.get(id)!,
            netAmount,
            taxRate: new Prisma.Decimal(items.get(id)!.tax_rate),
            priorCredits,
          }),
        ),
      );
  const summarize = (lineSnapshots: TaxLine[]) =>
    computeCreditNoteTaxSummary({
      originalSnapshot,
      lineSnapshots,
      isFullCredit: false,
      priorCreditTaxBuckets,
    });

  const taken = new Set(input.quantityLines.map((line) => line.originalItemId));
  const candidates = originalSnapshot.items.flatMap((item) => {
    const balance = remaining.get(item.id);
    if (!balance || taken.has(item.id) || originalLineSigns(item).money < 0) {
      return [];
    }
    if (balance.quantity.lte(0) || balance.net.lte(0)) return [];
    return [
      {
        originalItemId: item.id,
        rate: rateKey(item.tax_rate),
        cap: balance.net,
      },
    ];
  });

  const shares = distributeCreditDiscount({
    unit: input.unit,
    value: input.value,
    candidates,
    rateLimit: (rate) => {
      const bucket = originalSnapshot.tax_breakdown.find(
        (entry) => rateKey(entry.rate) === rate,
      );
      if (!bucket) return null;
      return new Prisma.Decimal(bucket.net)
        .sub(sumBuckets(priorCreditTaxBuckets, rate))
        .sub(
          byQuantity
            .filter((line) => rateKey(line.tax_rate) === rate)
            .reduce(
              (total, line) => total.add(line.net),
              new Prisma.Decimal(0),
            ),
        );
    },
    grossOf: (rate, netCents) =>
      summarize([
        ...byQuantity.filter((line) => rateKey(line.tax_rate) === rate),
        ...byAmount([...netCents].map(([id, cents]) => [id, fromCents(cents)])),
      ])
        .totalGross.mul(100)
        .toNumber(),
  });

  if (shares.length === 0) {
    throw new BadRequestException({
      code: 'CREDIT_AMOUNT_INVALID',
      message: 'The discount rounds to zero on every line.',
    });
  }

  const total = summarize([
    ...byQuantity,
    ...byAmount(shares.map((s) => [s.originalItemId, s.netAmount])),
  ]);
  assertCreditRefundsMoney({ net: total.totalNet, gross: total.totalGross });
  assertCreditWithinInvoiceTotals({
    originalSnapshot,
    taxBreakdown: total.taxBreakdown,
    priorCreditTaxBuckets,
    totals: { net: total.totalNet, gross: total.totalGross },
  });
  const quantityOnly = summarize(byQuantity);

  return {
    lines: shares.map((share) => ({
      originalItemId: share.originalItemId,
      netAmount: share.netAmount.toFixed(2),
    })),
    discountNet: total.totalNet.sub(quantityOnly.totalNet).toFixed(2),
    discountGross: total.totalGross.sub(quantityOnly.totalGross).toFixed(2),
    eligibleNet: candidates
      .reduce((sum, c) => sum.add(c.cap), new Prisma.Decimal(0))
      .toFixed(2),
    totalGross: total.totalGross.toFixed(2),
  };
}
