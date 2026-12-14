import { LegalEntityCountry } from '@prisma/client';
import { SALES_ORDER_ALLOWED_TAX_RATES_BY_COUNTRY } from '../sales/helpers/sales-order-update.helpers.js';

export const REVENUE_GROUP_TAX_RATE_INVALID = 'REVENUE_GROUP_TAX_RATE_INVALID';
/** Shared by revenue groups and accounting-profile mapping rules. */
export const ACCOUNTING_ACCOUNT_NUMBER_INVALID =
  'ACCOUNTING_ACCOUNT_NUMBER_INVALID';
export const REVENUE_GROUP_ACCOUNT_SHARED_TAX_RATE =
  'REVENUE_GROUP_ACCOUNT_SHARED_TAX_RATE';

/** Ledger account: digits only, 1 to 9 characters (same rule as the purchase export). */
export const ACCOUNT_NUMBER_PATTERN = /^[0-9]{1,9}$/;

/**
 * VAT rates a revenue group may carry: the union of the rates of every country the tenant has a legal entity in
 * (AT 0/10/13/20, DE 0/7/19). A tenant without legal entities gets the union of all supported countries.
 */
export function allowedRevenueGroupTaxRates(
  countries: readonly LegalEntityCountry[],
): number[] {
  const scope = countries.length
    ? countries
    : Object.values(LegalEntityCountry);
  const rates = new Set(
    scope.flatMap(
      (country) => SALES_ORDER_ALLOWED_TAX_RATES_BY_COUNTRY[country],
    ),
  );
  return [...rates].sort((a, b) => a - b);
}
