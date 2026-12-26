import type { LegalEntityCountry } from '@prisma/client';
import { SALES_ORDER_ALLOWED_TAX_RATES_BY_COUNTRY } from '../../sales/helpers/sales-order-update.helpers.js';
import { isDatevProfileCode } from './accounting-profile.codes.js';
import {
  type AccountingMappingRule,
  type SourceCategoryDefinition,
  FIXED_SOURCE_CATEGORY_KEYS,
  TAX_CASE_CATEGORY_LABELS,
  taxCaseSourceCategoryKey,
  type TaxFreeCase,
  normalizeAccountingTaxRate,
} from './accounting-profile.types.js';

export type AccountingProfileReadinessInput = {
  countryIso: LegalEntityCountry;
  profileCode: string | null;
  advisorNumber: string | null;
  clientNumber: string | null;
  accountLength: number | null;
  defaultDebtorAccount: string | null;
  mappingRules: AccountingMappingRule[];
  requiredSourceCategories: SourceCategoryDefinition[];
};

export type AccountingProfileReadiness = {
  isReady: boolean;
  missingFields: string[];
  unmappedCategories: string[];
};

function hasMappingForCategory(
  rules: AccountingMappingRule[],
  category: SourceCategoryDefinition,
): boolean {
  return rules.some(
    (rule) =>
      rule.sourceCategoryKey === category.key &&
      rule.taxMode === category.taxMode &&
      normalizeAccountingTaxRate(rule.taxRate) ===
        normalizeAccountingTaxRate(category.taxRate) &&
      rule.revenueAccount.trim().length > 0 &&
      (rule.taxTreatment === 'automatic' ||
        (rule.taxTreatment === 'manual_bu' && Boolean(rule.buKey?.trim()))),
  );
}

export function computeAccountingProfileReadiness(
  input: AccountingProfileReadinessInput,
): AccountingProfileReadiness {
  const missingFields: string[] = [];
  const unmappedCategories: string[] = [];

  if (isDatevProfileCode(input.profileCode)) {
    if (!input.advisorNumber?.trim()) {
      missingFields.push('advisor_number');
    }
    if (!input.clientNumber?.trim()) {
      missingFields.push('client_number');
    }
  }
  if (input.accountLength === null || input.accountLength < 1) {
    missingFields.push('account_length');
  }
  if (!input.defaultDebtorAccount?.trim()) {
    missingFields.push('default_debtor_account');
  }

  for (const category of input.requiredSourceCategories) {
    if (!hasMappingForCategory(input.mappingRules, category)) {
      unmappedCategories.push(category.key);
    }
  }

  if (unmappedCategories.length > 0) {
    missingFields.push('mapping_rules');
  }

  return {
    isReady: missingFields.length === 0,
    missingFields,
    unmappedCategories,
  };
}

export function buildRequiredSourceCategories(
  revenueGroups: {
    id: number;
    name: string;
    tax_rate: { toString(): string };
    account_number: string;
  }[],
): SourceCategoryDefinition[] {
  const revenueCategories = revenueGroups.map((group) => ({
    key: `revenue_group:${group.id}`,
    label: group.name,
    taxMode: 'STANDARD' as const,
    taxRate: normalizeAccountingTaxRate(group.tax_rate.toString()),
    suggestedRevenueAccount: group.account_number,
  }));

  const fixedCategories: SourceCategoryDefinition[] = [
    {
      key: FIXED_SOURCE_CATEGORY_KEYS.LABOR,
      label: 'Arbeit/Werkstattleistungen',
      taxMode: 'STANDARD',
      taxRate: normalizeAccountingTaxRate(
        revenueGroups[0]?.tax_rate.toString() ?? '20.00',
      ),
      suggestedRevenueAccount: null,
    },
    {
      key: FIXED_SOURCE_CATEGORY_KEYS.MANUAL_LINE,
      label: 'Manuelle Positionen',
      taxMode: 'STANDARD',
      taxRate: normalizeAccountingTaxRate(
        revenueGroups[0]?.tax_rate.toString() ?? '20.00',
      ),
      suggestedRevenueAccount: null,
    },
    {
      key: FIXED_SOURCE_CATEGORY_KEYS.VEHICLE_MARGIN,
      label: 'Fahrzeug (Differenzbesteuerung)',
      taxMode: 'MARGIN_SCHEME',
      taxRate: '0.00',
      suggestedRevenueAccount: null,
    },
  ];

  return [...revenueCategories, ...fixedCategories];
}

/**
 * Free lines can carry every tax rate of the country (AT 20/13/10/0, DE 19/7/0). Only the normal rate is
 * required (see buildRequiredSourceCategories); the other rates are optional rows, so an invoice line
 * with 10 % can be mapped in the UI. Covered: labor, manual lines and the revenue groups that are the
 * tenant default for labor, fees or manual lines (AUT-2595: those lines resolve to `revenue_group:<id>`).
 */
export function buildOptionalSourceCategories(
  countryIso: LegalEntityCountry,
  requiredCategories: SourceCategoryDefinition[],
  defaultRevenueGroupIds: readonly number[] = [],
): SourceCategoryDefinition[] {
  const required = new Set(
    requiredCategories.map((category) => `${category.key}|${category.taxRate}`),
  );
  const defaultKeys = new Set(
    defaultRevenueGroupIds.map((id) => `revenue_group:${id}`),
  );
  const bases = requiredCategories.filter(
    (category) =>
      category.key === FIXED_SOURCE_CATEGORY_KEYS.LABOR ||
      category.key === FIXED_SOURCE_CATEGORY_KEYS.MANUAL_LINE ||
      defaultKeys.has(category.key),
  );
  const optional: SourceCategoryDefinition[] = [];
  for (const base of bases) {
    for (const rate of SALES_ORDER_ALLOWED_TAX_RATES_BY_COUNTRY[countryIso]) {
      const taxRate = normalizeAccountingTaxRate(String(rate));
      if (!required.has(`${base.key}|${taxRate}`)) {
        optional.push({
          key: base.key,
          label: base.label,
          taxMode: 'STANDARD',
          taxRate,
          suggestedRevenueAccount: null,
        });
      }
    }
  }
  return [...optional, ...taxCaseCategories()];
}

/** AUT-3330: optional rows, only needed by entities that issue tax-free invoices. */
function taxCaseCategories(): SourceCategoryDefinition[] {
  return (Object.keys(TAX_CASE_CATEGORY_LABELS) as TaxFreeCase[]).map(
    (taxCase) => ({
      key: taxCaseSourceCategoryKey(taxCase),
      label: TAX_CASE_CATEGORY_LABELS[taxCase],
      taxMode: 'STANDARD' as const,
      taxRate: '0.00',
      suggestedRevenueAccount: null,
    }),
  );
}
