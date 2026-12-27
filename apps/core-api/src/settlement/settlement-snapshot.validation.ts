import { UnprocessableEntityException } from '@nestjs/common';
import {
  InvoiceStatus,
  InvoiceTaxMode,
  LegalEntityCountry,
  Prisma,
  RksvMode,
  type Invoice,
  type LegalEntity,
} from '@prisma/client';
import {
  computeInvoiceBalance,
  type InvoiceBalanceInput,
} from '../finance/receivables/invoice-balance.js';
import { isInvoiceSnapshotV2 } from '../invoices/invoice-snapshot-v2.validation.js';
import type { InvoiceSnapshotV2 } from '../invoices/invoice-snapshot-v2.js';
import { allowedInvoiceTaxRates } from '../sales/helpers/invoice-item-validation.helpers.js';
import { SETTLEMENT_ERROR_CODES } from './settlement.constants.js';

/** The only rate ACP's own fiscalisation (fiskaly SIGN AT) signs today. */
const ACP_VAT_RATE = 20;

/**
 * Until AUT-4343 workshop drafts fell back to 20% whatever the entity's country,
 * so invoices German companies issued then carry it and must stay payable
 * (AUT-4344).
 */
const FALLBACK_VAT_RATE = 20;

export type SettlementFiscalEntity = Pick<
  LegalEntity,
  'rksv_mode' | 'country_iso'
>;

export type FiscalisationBlocker = 'ACP_COUNTRY' | 'ACP_VAT_RATE';

/**
 * Why ACP's own fiscalisation cannot take a cash or card payment for this
 * invoice; null when it can, or when ACP does not fiscalise for the entity.
 */
export function fiscalisationBlocker(
  snapshot: unknown,
  entity: SettlementFiscalEntity,
): FiscalisationBlocker | null {
  if (entity.rksv_mode !== RksvMode.REQUIRED_ACP_RKSV) return null;
  if (entity.country_iso !== LegalEntityCountry.AT) return 'ACP_COUNTRY';
  if (!isInvoiceSnapshotV2(snapshot)) return null;
  return hasOtherRate(snapshot, [ACP_VAT_RATE]) ? 'ACP_VAT_RATE' : null;
}

export function assertSettlementInvoiceSlice(
  invoice: Invoice,
  entity: SettlementFiscalEntity,
  /**
   * AUT-4499: ACP's cash register refers to the invoice instead of repeating its VAT, so in Austria
   * it takes every rate and the margin scheme.
   */
  { cashRegister = false }: { cashRegister?: boolean } = {},
): InvoiceSnapshotV2 {
  const byReference =
    cashRegister && entity.rksv_mode === RksvMode.REQUIRED_ACP_RKSV;
  if (
    invoice.status !== InvoiceStatus.ISSUED &&
    invoice.status !== InvoiceStatus.FINALIZED
  ) {
    throw settlementNotInSlice(
      'Only ISSUED or FINALIZED invoices can be settled.',
    );
  }
  if (!byReference) assertSupportedTaxMode(invoice.tax_mode, entity);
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
  if (!byReference) {
    assertSupportedVat(snapshot, entity);
  } else if (entity.country_iso !== LegalEntityCountry.AT) {
    throw vatUnsupported();
  }
  assertSnapshotTotals(snapshot, invoice);
  return snapshot;
}

function hasOtherRate(
  snapshot: InvoiceSnapshotV2,
  rates: readonly number[],
): boolean {
  return snapshot.items.some((line) => !rates.includes(Number(line.tax_rate)));
}

/** An external register signs margin invoices itself; ACP's own signing does not (AUT-4483). */
function assertSupportedTaxMode(
  taxMode: InvoiceTaxMode,
  entity: SettlementFiscalEntity,
): void {
  if (
    taxMode === InvoiceTaxMode.MARGIN_SCHEME &&
    entity.rksv_mode === RksvMode.REQUIRED_ACP_RKSV
  ) {
    throw new UnprocessableEntityException({
      code: SETTLEMENT_ERROR_CODES.SETTLEMENT_MARGIN_SCHEME_UNSUPPORTED,
      message:
        'ACP fiscal signing does not support margin scheme invoices; only an external register does.',
    });
  }
}

/** An external register takes the entity's country rates and the fallback (AUT-4344). */
function assertSupportedVat(
  snapshot: InvoiceSnapshotV2,
  entity: SettlementFiscalEntity,
): void {
  const unsupported =
    entity.rksv_mode === RksvMode.REQUIRED_ACP_RKSV
      ? fiscalisationBlocker(snapshot, entity) !== null
      : hasOtherRate(snapshot, [
          ...allowedInvoiceTaxRates(entity.country_iso),
          FALLBACK_VAT_RATE,
        ]);
  if (unsupported) throw vatUnsupported();
}

function vatUnsupported(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: SETTLEMENT_ERROR_CODES.VAT_CONTAINER_UNSUPPORTED,
    message: 'The VAT rate or country is not supported for this payment.',
  });
}

function assertSnapshotTotals(
  snapshot: InvoiceSnapshotV2,
  invoice: Pick<Invoice, 'tax_mode' | 'total_gross'>,
): void {
  const snapshotGross = new Prisma.Decimal(snapshot.total_gross);
  // A margin scheme invoice shows no VAT, so its tax breakdown is empty.
  const payableGross =
    invoice.tax_mode === InvoiceTaxMode.MARGIN_SCHEME
      ? snapshotGross
      : breakdownPayableGross(snapshot);
  const totalGross = invoice.total_gross;
  if (!payableGross.equals(totalGross) || !snapshotGross.equals(totalGross)) {
    throw new UnprocessableEntityException({
      code: SETTLEMENT_ERROR_CODES.SETTLEMENT_AMOUNT_MISMATCH,
      message: 'Invoice snapshot gross does not match total_gross.',
    });
  }
}

function breakdownPayableGross(snapshot: InvoiceSnapshotV2): Prisma.Decimal {
  const breakdownGross = snapshot.tax_breakdown.reduce(
    (acc, bucket) => acc.add(new Prisma.Decimal(bucket.gross)),
    new Prisma.Decimal(0),
  );
  return breakdownGross.add(snapshot.rounding_amount ?? 0);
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
