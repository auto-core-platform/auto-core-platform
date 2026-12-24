import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  VehiclePurchaseStatus,
  VehicleTaxScheme,
} from '@prisma/client';
import {
  effectiveTaxBasis,
  vehicleTaxScheme,
  type PurchaseTaxFacts,
} from './vehicle-tax.js';

export const VEHICLE_SALE_TAX_UNCONFIRMED =
  'VEHICLE_SALE_TAX_BASIS_UNCONFIRMED';
export const VEHICLE_SALE_STANDARD_TRADE_IN =
  'VEHICLE_SALE_STANDARD_TRADE_IN_UNSUPPORTED';
export const VEHICLE_SALE_WAIVER_NOT_APPLICABLE =
  'VEHICLE_SALE_MARGIN_WAIVER_NOT_APPLICABLE';

type Db = Pick<Prisma.TransactionClient, 'vehiclePurchase'>;

export type SalePurchaseTax = {
  purchaseId: string;
  facts: PurchaseTaxFacts;
};

/**
 * Tax facts of the latest received purchase of the car standing at the sale's site; null for imported stock. The site
 * is the car's, not the purchase's: a move leaves the purchase at the site that received it.
 */
export async function loadSalePurchaseTax(
  db: Db,
  tenantId: string,
  vehicleId: string,
  siteId: string,
): Promise<SalePurchaseTax | null> {
  const purchase = await db.vehiclePurchase.findFirst({
    where: {
      tenant_id: tenantId,
      vehicle_id: vehicleId,
      vehicle: { tenant_id: tenantId, site_id: siteId },
      status: VehiclePurchaseStatus.RECEIVED,
    },
    orderBy: [{ received_at: 'desc' }, { createdAt: 'desc' }],
    select: {
      id: true,
      seller_type: true,
      inventory_role: true,
      tax_basis: true,
      customer: { select: { type: true } },
    },
  });
  if (!purchase) return null;
  return {
    purchaseId: purchase.id,
    facts: {
      seller_type: purchase.seller_type,
      customer_type: purchase.customer?.type ?? null,
      inventory_role: purchase.inventory_role,
      tax_basis: purchase.tax_basis,
    },
  };
}

/** A purchase from a business without a stored answer blocks the sale until it is confirmed. */
export function isTaxUnconfirmed(purchase: SalePurchaseTax | null): boolean {
  return purchase !== null && effectiveTaxBasis(purchase.facts) === null;
}

export function assertTaxConfirmed(purchase: SalePurchaseTax | null): void {
  if (isTaxUnconfirmed(purchase)) {
    throw new UnprocessableEntityException({
      code: VEHICLE_SALE_TAX_UNCONFIRMED,
      message: 'Confirm the tax type of the purchase before the sale.',
      purchaseId: purchase!.purchaseId,
    });
  }
}

/** Standard VAT applies to standard stock and to a waived margin sale. */
export function isStandardSale(
  vehicle: Parameters<typeof vehicleTaxScheme>[0],
  marginWaived: boolean,
): boolean {
  return (
    marginWaived || vehicleTaxScheme(vehicle) === VehicleTaxScheme.STANDARD
  );
}

/** Only margin stock can waive the margin scheme. */
export function assertWaiverApplicable(
  vehicle: Parameters<typeof vehicleTaxScheme>[0],
): void {
  if (vehicleTaxScheme(vehicle) !== VehicleTaxScheme.MARGIN) {
    throw new ConflictException({
      code: VEHICLE_SALE_WAIVER_NOT_APPLICABLE,
      message: 'The vehicle is already sold with standard VAT.',
    });
  }
}

/** The invoice cannot yet net a trade-in against a sale with shown VAT. */
export function assertNoTradeInOnStandardSale(
  standard: boolean,
  tradeInPurchaseId: string | null,
): void {
  if (standard && tradeInPurchaseId) {
    throw new UnprocessableEntityException({
      code: VEHICLE_SALE_STANDARD_TRADE_IN,
      message: 'A trade-in cannot be netted on a sale with standard VAT.',
    });
  }
}
