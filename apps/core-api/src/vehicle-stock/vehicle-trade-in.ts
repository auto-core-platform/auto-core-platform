import {
  revenueGroupColumns,
  type RevenueGroupRef,
} from '../finance/default-revenue-groups.helpers.js';
import type { DisplayLanguage } from '../common/i18n/display-language.js';
import {
  vehicleInvoiceDescription,
  type InvoicedVehicle,
} from './vehicle-sale-invoice-texts.js';
import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * Trade-in netting for vehicle sales (AUT-443, phase B).
 *
 * The allowance is the value the dealer credits the buyer for their own car. It reduces what is
 * still open on the sale invoice, not the invoice total, and is the purchase price (cost basis) of
 * the trade-in VehiclePurchase. Margin VAT is still computed on the full sale price: the trade-in value is
 * part of the consideration for the sold vehicle (see vehicle-sale.service finalize).
 */

export const TRADE_IN_ALLOWANCE_INVALID = 'TRADE_IN_ALLOWANCE_INVALID';
export const TRADE_IN_VIN_IS_SOLD_VEHICLE = 'TRADE_IN_VIN_IS_SOLD_VEHICLE';
export const TRADE_IN_FIRST_REGISTRATION_INVALID =
  'TRADE_IN_FIRST_REGISTRATION_INVALID';

export function assertTradeInIsNotSoldVehicle(
  tradeInVin: string,
  soldVin: string | null,
): void {
  if (soldVin && soldVin.trim().toUpperCase() === tradeInVin) {
    throw new UnprocessableEntityException({
      code: TRADE_IN_VIN_IS_SOLD_VEHICLE,
      message: 'The trade-in vehicle cannot be the vehicle being sold.',
    });
  }
}

export function assertTradeInFirstRegistrationNotFuture(
  firstRegistrationDate: Date | undefined,
  now: Date,
): void {
  if (
    firstRegistrationDate &&
    firstRegistrationDate.getTime() > now.getTime()
  ) {
    throw new UnprocessableEntityException({
      code: TRADE_IN_FIRST_REGISTRATION_INVALID,
      message: 'Trade-in first registration cannot be in the future.',
    });
  }
}

export function assertValidTradeInAllowance(
  allowance: Prisma.Decimal,
  salePrice: Prisma.Decimal,
): void {
  if (allowance.lte(0)) {
    throw new UnprocessableEntityException({
      code: TRADE_IN_ALLOWANCE_INVALID,
      message: 'Trade-in allowance must be greater than zero.',
    });
  }
  if (allowance.gt(salePrice)) {
    throw new UnprocessableEntityException({
      code: TRADE_IN_ALLOWANCE_INVALID,
      message: 'Trade-in allowance cannot exceed the sale price.',
    });
  }
}

/** Amount still to pay after the trade-in allowance; the full sale price when there is no trade-in. */
export function netAmountDue(
  salePrice: Prisma.Decimal,
  allowance: Prisma.Decimal | null,
): Prisma.Decimal {
  return allowance === null ? salePrice : salePrice.sub(allowance);
}

/**
 * The trade-in as it is frozen on the invoice snapshot and printed below the total. The description is
 * the car only: the invoice prints it after its own localized label.
 */
export function tradeInOffset(
  purchase: Pick<InvoicedVehicle, 'year' | 'make' | 'model' | 'vin'> & {
    purchase_price: Prisma.Decimal;
  },
  language: DisplayLanguage,
) {
  // The plate and mileage of the car taken in stay off the invoice.
  const { year, make, model, vin } = purchase;
  return {
    description: vehicleInvoiceDescription(
      { year, make, model, vin },
      language,
    ),
    amount: purchase.purchase_price,
  };
}

export type MarginSaleInvoiceLine = {
  description: string;
  quantity: Prisma.Decimal;
  unit_price: Prisma.Decimal;
  tax_rate: Prisma.Decimal;
  line_total: Prisma.Decimal;
  revenue_group_id: number | null;
  revenue_group_name: string | null;
};

/**
 * The invoice line of a margin-scheme vehicle sale, always at the full sale price: a trade-in is a
 * part payment (§ 10 Abs. 2 UStG), so it settles the invoice instead of lowering it.
 */
export function buildMarginSaleInvoiceLines(input: {
  vehicleDescription: string;
  salePrice: Prisma.Decimal;
  taxRate: Prisma.Decimal;
  revenueGroup: RevenueGroupRef | null;
}): MarginSaleInvoiceLine[] {
  return [
    {
      description: input.vehicleDescription,
      quantity: new Prisma.Decimal(1),
      unit_price: input.salePrice,
      tax_rate: input.taxRate,
      line_total: input.salePrice,
      ...revenueGroupColumns(input.revenueGroup),
    },
  ];
}
