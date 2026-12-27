import type { LegalEntityAccountingProfile } from '@prisma/client';
import { SALES_ORDER_ALLOWED_TAX_RATES_BY_COUNTRY } from '../../sales/helpers/sales-order-update.helpers.js';
import {
  buildRequiredSourceCategories,
  type CoreCategoryNeeds,
} from './accounting-profile-readiness.js';
import { resolveAccountingAllocation } from './accounting-profile.resolver.js';
import {
  FIXED_SOURCE_CATEGORY_KEYS,
  normalizeAccountingTaxRate,
  revenueGroupSourceCategoryKey,
  type SourceCategoryDefinition,
} from './accounting-profile.types.js';

type RevenueGroupRow = {
  id: number;
  name: string;
  tax_rate: { toString(): string };
  account_number: string;
};

/**
 * Categories an invoice line can resolve to: every tax rate of the country for labor, manual lines
 * and the default revenue groups, plus each other revenue group at its own rate.
 */
export function buildIssuanceCategories(
  countryIso: 'AT' | 'DE',
  revenueGroups: RevenueGroupRow[],
  defaultRevenueGroupIds: readonly number[],
  core: CoreCategoryNeeds,
): SourceCategoryDefinition[] {
  const anyRateKeys: string[] = [
    FIXED_SOURCE_CATEGORY_KEYS.LABOR,
    FIXED_SOURCE_CATEGORY_KEYS.MANUAL_LINE,
    ...defaultRevenueGroupIds.map(revenueGroupSourceCategoryKey),
  ];
  const ownRate = buildRequiredSourceCategories(revenueGroups, core).filter(
    (category) => !anyRateKeys.includes(category.key),
  );
  const everyRate = anyRateKeys.flatMap((key) =>
    SALES_ORDER_ALLOWED_TAX_RATES_BY_COUNTRY[countryIso].map((rate) => ({
      key,
      label: key,
      taxMode: 'STANDARD' as const,
      taxRate: normalizeAccountingTaxRate(String(rate)),
      suggestedRevenueAccount: null,
    })),
  );
  return [...everyRate, ...ownRate];
}

/** Tax rates an invoice could carry that the profile cannot book, decided by the issuance resolver. */
export function findUnmappedTaxRates(
  profile: LegalEntityAccountingProfile | undefined,
  countryIso: 'AT' | 'DE',
  categories: SourceCategoryDefinition[],
): string[] {
  const unmapped = categories.filter(
    (category) =>
      !profile ||
      !resolveAccountingAllocation(profile, countryIso, {
        sourceCategoryKey: category.key,
        sourceCategoryLabel: category.label,
        taxMode: category.taxMode,
        taxRate: category.taxRate,
      }),
  );
  return [...new Set(unmapped.map((category) => category.taxRate))];
}
