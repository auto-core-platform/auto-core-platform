import { Prisma } from '@prisma/client';
import type { ShopSuppliesSettings } from './shop-supplies.helpers.js';
import type { LineTaxContext } from './line-tax-rate.js';

/** An Austrian legal entity without revenue groups. */
export const AT_LINE_TAX: LineTaxContext = {
  countryRate: new Prisma.Decimal(20),
  country: 'AT',
  defaults: {},
};

export function atEstimatePricing(
  shopSupplies: ShopSuppliesSettings | null = null,
) {
  return { tax: AT_LINE_TAX, shopSupplies };
}
