import { UnprocessableEntityException } from '@nestjs/common';
import {
  CustomerType,
  Prisma,
  VehicleInventoryRole,
  VehiclePurchaseSellerType,
  VehiclePurchaseTaxBasis,
  VehicleTaxScheme,
} from '@prisma/client';

/**
 * AUT-3579: which tax scheme a stock vehicle is sold under, decided by how it was bought.
 * Margin scheme (§ 24 UStG / § 25a dUStG) needs a purchase without deductible VAT; new and demo cars,
 * purchases with shown VAT and tax-free EU deliveries are sold with standard VAT and never switch back.
 */
export const VEHICLE_TAX_ERRORS = {
  basisMissing: 'VEHICLE_PURCHASE_TAX_BASIS_MISSING',
  basisMismatch: 'VEHICLE_PURCHASE_TAX_BASIS_MISMATCH',
  invoiceMissing: 'VEHICLE_PURCHASE_SELLER_INVOICE_MISSING',
} as const;

export type PurchaseTaxFacts = {
  seller_type: VehiclePurchaseSellerType;
  customer_type: CustomerType | null;
  inventory_role: VehicleInventoryRole;
  tax_basis: VehiclePurchaseTaxBasis | null;
};

const BASES_WITH_REQUIRED_INVOICE: ReadonlySet<VehiclePurchaseTaxBasis> =
  new Set([
    VehiclePurchaseTaxBasis.EXEMPT_NO_VAT,
    VehiclePurchaseTaxBasis.EU_TAX_FREE,
  ]);

const STANDARD_BASES: ReadonlySet<VehiclePurchaseTaxBasis> = new Set([
  VehiclePurchaseTaxBasis.VAT_SHOWN,
  VehiclePurchaseTaxBasis.EU_TAX_FREE,
]);

export function isNewOrDemo(
  role: VehicleInventoryRole | null | undefined,
): boolean {
  return (
    role === VehicleInventoryRole.NEW || role === VehicleInventoryRole.DEMO
  );
}

/** Vendors and business customers are businesses; only they are asked how the sale to us was taxed. */
export function isBusinessSeller(
  facts: Pick<PurchaseTaxFacts, 'seller_type' | 'customer_type'>,
): boolean {
  return (
    facts.seller_type === VehiclePurchaseSellerType.VENDOR ||
    facts.customer_type === CustomerType.COMPANY
  );
}

/** The given answer; a private seller needs none. Null: a business seller has not answered. */
export function effectiveTaxBasis(
  facts: PurchaseTaxFacts,
): VehiclePurchaseTaxBasis | null {
  if (facts.tax_basis) return facts.tax_basis;
  return isBusinessSeller(facts)
    ? null
    : VehiclePurchaseTaxBasis.PRIVATE_SELLER;
}

/** Refuses to complete a purchase (or to confirm it later) without a fitting answer. */
export function assertPurchaseTaxAnswer(
  facts: PurchaseTaxFacts & { seller_invoice_number: string | null },
): VehiclePurchaseTaxBasis {
  const basis = effectiveTaxBasis(facts);
  if (basis === null) {
    throw new UnprocessableEntityException({
      code: VEHICLE_TAX_ERRORS.basisMissing,
      message: 'The tax type of a purchase from a business is required.',
    });
  }
  const privateAnswer = basis === VehiclePurchaseTaxBasis.PRIVATE_SELLER;
  if (privateAnswer === isBusinessSeller(facts)) {
    throw new UnprocessableEntityException({
      code: VEHICLE_TAX_ERRORS.basisMismatch,
      message: 'The tax type does not fit the seller.',
    });
  }
  if (
    BASES_WITH_REQUIRED_INVOICE.has(basis) &&
    !facts.seller_invoice_number?.trim()
  ) {
    throw new UnprocessableEntityException({
      code: VEHICLE_TAX_ERRORS.invoiceMissing,
      message: "The seller's invoice number is required for this tax type.",
    });
  }
  return basis;
}

export function purchaseTaxScheme(
  role: VehicleInventoryRole,
  basis: VehiclePurchaseTaxBasis,
): VehicleTaxScheme {
  return isNewOrDemo(role) || STANDARD_BASES.has(basis)
    ? VehicleTaxScheme.STANDARD
    : VehicleTaxScheme.MARGIN;
}

/** The scheme of a stock vehicle; rows without one are margin stock, new and demo cars never are. */
export function vehicleTaxScheme(vehicle: {
  inventory_role: VehicleInventoryRole | null;
  tax_scheme: VehicleTaxScheme | null;
}): VehicleTaxScheme {
  if (isNewOrDemo(vehicle.inventory_role)) return VehicleTaxScheme.STANDARD;
  return vehicle.tax_scheme ?? VehicleTaxScheme.MARGIN;
}

/** VAT contained in a gross amount. */
export function vatInGross(
  gross: Prisma.Decimal,
  ratePercent: Prisma.Decimal,
): Prisma.Decimal {
  return gross.sub(
    gross
      .mul(100)
      .div(ratePercent.add(100))
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
  );
}

/** Input VAT we deducted on the purchase: only a purchase with shown VAT has any. */
export function deductibleInputVat(
  purchasePrice: Prisma.Decimal | null,
  basis: VehiclePurchaseTaxBasis | null | undefined,
  ratePercent: Prisma.Decimal,
): Prisma.Decimal {
  return basis === VehiclePurchaseTaxBasis.VAT_SHOWN && purchasePrice
    ? vatInGross(purchasePrice, ratePercent)
    : new Prisma.Decimal(0);
}
