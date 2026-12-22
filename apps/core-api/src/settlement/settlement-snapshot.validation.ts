import { UnprocessableEntityException } from '@nestjs/common';
import {
  InvoiceStatus,
  InvoiceTaxMode,
  Prisma,
  type Invoice,
} from '@prisma/client';
import {
  computeInvoiceBalance,
  type InvoiceBalanceInput,
} from '../finance/receivables/invoice-balance.js';
import { isInvoiceSnapshotV2 } from '../invoices/invoice-snapshot-v2.validation.js';
import type { InvoiceSnapshotV2 } from '../invoices/invoice-snapshot-v2.js';
import { SETTLEMENT_ERROR_CODES } from './settlement.constants.js';

const STANDARD_VAT = '20.00';

export function assertSettlementInvoiceSlice(
  invoice: Invoice,
): InvoiceSnapshotV2 {
  if (
    invoice.status !== InvoiceStatus.ISSUED &&
    invoice.status !== InvoiceStatus.FINALIZED
  ) {
    throw settlementNotInSlice(
      'Only ISSUED or FINALIZED invoices can be settled.',
    );
  }
  if (invoice.tax_mode !== InvoiceTaxMode.STANDARD) {
    throw settlementNotInSlice('Only STANDARD tax mode is supported.');
  }
  if (!invoice.currency || invoice.currency !== 'EUR') {
    throw new UnprocessableEntityException({
      code: SETTLEMENT_ERROR_CODES.CURRENCY_UNSUPPORTED,
      message: 'Settlement requires invoice currency EUR.',
    });
  }
  const snapshot = invoice.snapshot;
  if (!isInvoiceSnapshotV2(snapshot)) {
    throw settlementNotInSlice('Settlement requires invoice snapshot v2.');
  }
  assertSnapshotLines(snapshot, invoice.total_gross);
  return snapshot;
}

function assertSnapshotLines(
  snapshot: InvoiceSnapshotV2,
  totalGross: Prisma.Decimal,
): void {
  for (const line of snapshot.items) {
    if (line.tax_rate !== STANDARD_VAT) {
      throw new UnprocessableEntityException({
        code: SETTLEMENT_ERROR_CODES.VAT_CONTAINER_UNSUPPORTED,
        message: 'Only 20.00% STANDARD lines are supported in this slice.',
      });
    }
  }
  const breakdownGross = snapshot.tax_breakdown.reduce(
    (acc, bucket) => acc.add(new Prisma.Decimal(bucket.gross)),
    new Prisma.Decimal(0),
  );
  const snapshotGross = new Prisma.Decimal(snapshot.total_gross);
  const payableGross = breakdownGross.add(snapshot.rounding_amount ?? 0);
  if (!payableGross.equals(totalGross) || !snapshotGross.equals(totalGross)) {
    throw new UnprocessableEntityException({
      code: SETTLEMENT_ERROR_CODES.SETTLEMENT_AMOUNT_MISMATCH,
      message: 'Invoice snapshot gross does not match total_gross.',
    });
  }
}

function settlementNotInSlice(message: string): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: SETTLEMENT_ERROR_CODES.SETTLEMENT_NOT_IN_SLICE,
    message,
  });
}

/**
 * Amount the cash desk collects: the shared outstanding value (same as bank
 * reconciliation). Refuses when nothing is outstanding or when credit notes
 * plus payments exceed the gross (no refund flow). A requested part amount
 * (split payment) must be positive and at most the outstanding value.
 */
export function resolveSettlementAmount(
  invoice: InvoiceBalanceInput,
  requested?: string,
): Prisma.Decimal {
  const balance = computeInvoiceBalance(invoice);
  if (balance.signedBalance.lt(0)) {
    throw nothingOutstanding(
      'Credit notes and payments exceed the invoice total; refunds are not part of settlement.',
    );
  }
  if (balance.outstanding.lte(0)) {
    throw nothingOutstanding('Nothing is outstanding on this invoice.');
  }
  if (requested === undefined || requested === null) return balance.outstanding;
  return assertPartAmount(new Prisma.Decimal(requested), balance.outstanding);
}

function assertPartAmount(
  amount: Prisma.Decimal,
  outstanding: Prisma.Decimal,
): Prisma.Decimal {
  if (amount.lte(0)) {
    throw new UnprocessableEntityException({
      code: SETTLEMENT_ERROR_CODES.SETTLEMENT_AMOUNT_INVALID,
      message: 'The amount must be greater than zero.',
    });
  }
  if (amount.gt(outstanding)) {
    throw new UnprocessableEntityException({
      code: SETTLEMENT_ERROR_CODES.SETTLEMENT_AMOUNT_EXCEEDS_OUTSTANDING,
      message: 'The amount exceeds the open amount.',
    });
  }
  return amount;
}

function nothingOutstanding(message: string): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: SETTLEMENT_ERROR_CODES.SETTLEMENT_NOTHING_OUTSTANDING,
    message,
  });
}
