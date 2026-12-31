import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CreditNoteStatus, Prisma } from '@prisma/client';
import type { InvoiceSnapshotV2Margin } from '../invoices/invoice-snapshot-v2.js';
import type { IssuedInvoiceSnapshot } from '../invoices/invoice-snapshot-v3.js';
import {
  marginVatGross,
  taxPurchasePriceOfSale,
} from '../vehicle-stock/vehicle-cost.js';
import { isMarginSchemeSnapshot } from './credit-note-snapshot.js';

/**
 * AUT-2947: credit notes of margin-scheme (Differenzbesteuerung) invoices. Allowed are the full credit and a
 * gross price reduction. The document shows no VAT; the margin VAT the note takes back is computed here and
 * frozen in the note's `margin.margin_tax`, which the revenue report and the accounting export read.
 */

const ZERO = new Prisma.Decimal(0);

export function unsupportedMarginCredit() {
  return new UnprocessableEntityException({
    code: 'UNSUPPORTED_TAX_PROFILE',
    message:
      'Margin-scheme invoices only support a full credit or a price reduction.',
  });
}

/** A margin draft credits the whole rest, or only amounts; quantities cannot be split. */
export function assertMarginDraftLines(
  draftLines: ReadonlyArray<{ netAmount?: Prisma.Decimal }>,
  isFullCredit: boolean,
): void {
  if (isFullCredit) return;
  if (draftLines.some((line) => line.netAmount === undefined)) {
    throw unsupportedMarginCredit();
  }
}

/**
 * Margin VAT one price reduction takes back: VAT on (sale price - earlier reductions - purchase price) minus
 * the same after this one, never below zero and never more than what is left of the invoiced tax. Invoices of
 * the old calculation profile keep their old error: only this difference is computed with the purchase price.
 */
export function marginReductionTax(input: {
  salePrice: Prisma.Decimal;
  purchasePrice: Prisma.Decimal;
  taxRate: Prisma.Decimal;
  priorReductions: Prisma.Decimal;
  reduction: Prisma.Decimal;
  remainingTax: Prisma.Decimal;
}): Prisma.Decimal {
  const priceBefore = input.salePrice.sub(input.priorReductions);
  const taxAt = (price: Prisma.Decimal) =>
    marginVatGross(price, input.purchasePrice, input.taxRate);
  return Prisma.Decimal.min(
    taxAt(priceBefore).sub(taxAt(priceBefore.sub(input.reduction))),
    input.remainingTax,
  );
}

type MarginCreditInvoice = {
  id: string;
  vehicle_id: string | null;
  vehicle_sale_id: string | null;
};

async function loadPurchasePrice(
  db: Prisma.TransactionClient,
  tenantId: string,
  invoice: MarginCreditInvoice,
  margin: InvoiceSnapshotV2Margin,
): Promise<Prisma.Decimal> {
  if (margin.purchase_price) return new Prisma.Decimal(margin.purchase_price);
  const price =
    invoice.vehicle_id && invoice.vehicle_sale_id
      ? taxPurchasePriceOfSale(
          await db.vehicleLedgerEntry.findMany({
            where: { tenant_id: tenantId, vehicle_id: invoice.vehicle_id },
          }),
          invoice.vehicle_sale_id,
        )
      : null;
  if (price === null) {
    throw new UnprocessableEntityException({
      code: 'CREDIT_MARGIN_PURCHASE_PRICE_MISSING',
      message:
        'No purchase price is recorded for this vehicle, so the margin VAT of a price reduction cannot be computed.',
    });
  }
  return price;
}

async function loadPriorMarginCredits(
  db: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
  excludeCreditNoteId?: string,
) {
  const credits = await db.creditNote.findMany({
    where: {
      tenant_id: tenantId,
      original_invoice_id: invoiceId,
      status: CreditNoteStatus.FINALIZED,
      ...(excludeCreditNoteId ? { id: { not: excludeCreditNoteId } } : {}),
    },
    select: { total_gross: true, snapshot: true },
  });
  // AUT-2915: a standing write-off is a price reduction that already took its share of the margin VAT.
  const writtenOff = await db.invoiceWriteOff.aggregate({
    where: { tenant_id: tenantId, invoice_id: invoiceId, reversed_on: null },
    _sum: { amount: true, tax: true },
  });
  return credits.reduce(
    (sum, credit) => {
      const snapshot = credit.snapshot as {
        margin?: InvoiceSnapshotV2Margin;
      } | null;
      return {
        gross: sum.gross.add(credit.total_gross),
        tax: sum.tax.add(snapshot?.margin?.margin_tax ?? 0),
      };
    },
    {
      gross: writtenOff._sum.amount ?? ZERO,
      tax: writtenOff._sum.tax ?? ZERO,
    },
  );
}

/**
 * Margin facts of the credit note to be built; null for other invoices. Rejects credits above the rest of the
 * invoice (with a trade-in the rest is smaller than the vehicle line).
 */
export async function resolveMarginCredit(
  db: Prisma.TransactionClient,
  input: {
    tenantId: string;
    invoice: MarginCreditInvoice;
    originalSnapshot: IssuedInvoiceSnapshot;
    gross: Prisma.Decimal;
    isFullCredit: boolean;
    excludeCreditNoteId?: string;
  },
): Promise<InvoiceSnapshotV2Margin | null> {
  const { originalSnapshot, gross, isFullCredit } = input;
  if (!isMarginSchemeSnapshot(originalSnapshot)) return null;
  const margin = originalSnapshot.margin;
  if (!margin) {
    if (isFullCredit) return null;
    throw unsupportedMarginCredit();
  }

  const prior = await loadPriorMarginCredits(
    db,
    input.tenantId,
    input.invoice.id,
    input.excludeCreditNoteId,
  );
  if (prior.gross.add(gross).gt(originalSnapshot.total_gross)) {
    throw new ConflictException({
      code: 'CREDIT_LIMIT_EXCEEDED',
      message: 'Credit amount exceeds the remaining balance.',
    });
  }

  const remainingTax = Prisma.Decimal.max(
    new Prisma.Decimal(margin.margin_tax).sub(prior.tax),
    ZERO,
  );
  const tax = isFullCredit
    ? remainingTax
    : marginReductionTax({
        // The vehicle line; a trade-in line is negative.
        salePrice: originalSnapshot.items.reduce(
          (sum, item) => sum.add(Prisma.Decimal.max(item.gross, ZERO)),
          ZERO,
        ),
        purchasePrice: await loadPurchasePrice(
          db,
          input.tenantId,
          input.invoice,
          margin,
        ),
        taxRate: new Prisma.Decimal(margin.tax_rate),
        priorReductions: prior.gross,
        reduction: gross,
        remainingTax,
      });
  return { ...margin, margin_tax: tax.toFixed(2) };
}
