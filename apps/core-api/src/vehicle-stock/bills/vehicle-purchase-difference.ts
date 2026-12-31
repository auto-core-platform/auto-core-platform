import {
  InvoiceTaxMode,
  Prisma,
  VehicleLedgerEntryType,
  VehiclePurchaseTaxBasis,
} from '@prisma/client';
import type { VehicleLedgerService } from '../vehicle-ledger.service.js';
import { loadSiteVatRate } from '../vehicle-sale-vat.js';
import {
  bookingInstant,
  resultEffect,
} from './vehicle-purchase-bill.helpers.js';
import { findSaleOfPurchase } from './vehicle-purchase-bill.queries.js';

export type PurchaseDifference = {
  tenantId: string;
  purchase: {
    id: string;
    vehicle_id: string | null;
    site_id: string | null;
    purchase_price: Prisma.Decimal;
    tax_basis: VehiclePurchaseTaxBasis | null;
  };
  /** Signed gross amount the bill is above the received price. */
  difference: Prisma.Decimal;
  day: string;
  legalEntityId: string;
  notes: string;
  /** AUT-4881: the supplier bill that is exported with the difference in it. */
  purchaseInvoiceId?: string;
  /** Takes the same difference of a cancelled bill back. */
  takeBack?: boolean;
};

/**
 * Counter entries for the difference; the first receipt stays. A car still in stock changes its
 * cost, a sold one moves the difference to the result of that sale, whose tax stays as invoiced.
 */
export async function postPurchaseDifference(
  tx: Prisma.TransactionClient,
  ledger: Pick<VehicleLedgerService, 'append'>,
  input: PurchaseDifference,
): Promise<{ saleId: string | null; taxCheckRequired: boolean }> {
  const { tenantId, purchase, difference } = input;
  const signed = (amount: Prisma.Decimal) =>
    input.takeBack ? amount.negated() : amount;
  const vehicleId = purchase.vehicle_id!;
  const { sale } = await findSaleOfPurchase(
    tx,
    tenantId,
    vehicleId,
    purchase.id,
  );
  const row = {
    vehicleId,
    postingDate: bookingInstant(input.day),
    legalEntityId: input.legalEntityId,
    notes: input.notes,
    purchaseInvoiceId: input.purchaseInvoiceId,
    // Right after the sale: part of the car's later cost, never of that sale's frozen tax.
    createdAt: sale ? new Date(sale.soldAt.getTime() + 1) : undefined,
  };
  await ledger.append(
    {
      ...row,
      entryType: VehicleLedgerEntryType.PURCHASE_CORRECTION,
      amount: signed(difference),
      vehiclePurchaseId: purchase.id,
      keepStockCost: Boolean(sale),
      // The take-back of the sale finds the difference of a supplier bill by its sale.
      vehicleSaleId: input.purchaseInvoiceId ? sale?.id : undefined,
    },
    tx,
  );
  if (sale) {
    await ledger.append(
      {
        ...row,
        entryType: VehicleLedgerEntryType.COST_OF_SALE_CORRECTION,
        amount: signed(
          resultEffect({
            price: purchase.purchase_price,
            difference,
            taxBasis: purchase.tax_basis,
            vatRate: await loadSiteVatRate(tx, tenantId, purchase.site_id!),
          }),
        ),
        vehicleSaleId: sale.id,
      },
      tx,
    );
  }
  return {
    saleId: sale?.id ?? null,
    taxCheckRequired: sale?.taxMode === InvoiceTaxMode.MARGIN_SCHEME,
  };
}
