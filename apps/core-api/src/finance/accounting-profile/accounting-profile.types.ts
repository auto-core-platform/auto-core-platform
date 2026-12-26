export {
  DEFAULT_DE_PROFILE_CODE,
  DEFAULT_FORMAT_VERSION,
} from './accounting-profile.codes.js';

export const FIXED_SOURCE_CATEGORY_KEYS = {
  LABOR: 'labor',
  MANUAL_LINE: 'manual_line',
  VEHICLE_MARGIN: 'vehicle_margin',
  /** AUT-644: core charge and battery deposit, their refund and the VAT on the old part (DE). */
  CORE_CHARGE: 'core_charge',
  CORE_REFUND: 'core_refund',
  ALTTEIL_VAT: 'altteil_vat',
} as const;

/** AUT-3330: revenue category of a tax-free or not taxable invoice; one mapping per case, at 0 %. */
export const TAX_CASE_CATEGORY_LABELS = {
  IC_SUPPLY: 'Innergemeinschaftliche Lieferung',
  REVERSE_CHARGE: 'Reverse Charge',
  EXPORT: 'Ausfuhr Drittland',
  THIRD_COUNTRY_SERVICE: 'Leistung an Firma im Drittland',
} as const;

export type TaxFreeCase = keyof typeof TAX_CASE_CATEGORY_LABELS;

const TAX_CASE_KEY_PREFIX = 'tax_case:';

export function taxCaseSourceCategoryKey(taxCase: TaxFreeCase): string {
  return `${TAX_CASE_KEY_PREFIX}${taxCase}`;
}

export function taxCaseOfSourceCategoryKey(key: string): TaxFreeCase | null {
  // Old allocations carry no category key.
  if (!key?.startsWith(TAX_CASE_KEY_PREFIX)) return null;
  const taxCase = key.slice(TAX_CASE_KEY_PREFIX.length);
  return Object.hasOwn(TAX_CASE_CATEGORY_LABELS, taxCase)
    ? (taxCase as TaxFreeCase)
    : null;
}

export type AccountingTaxMode = 'STANDARD' | 'MARGIN_SCHEME';

export type AccountingTaxTreatment = 'automatic' | 'manual_bu';

export type AccountingMappingRule = {
  sourceCategoryKey: string;
  sourceCategoryLabel: string;
  taxMode: AccountingTaxMode;
  taxRate: string;
  revenueAccount: string;
  taxTreatment: AccountingTaxTreatment;
  buKey?: string | null;
};

export type SourceCategoryDefinition = {
  key: string;
  label: string;
  taxMode: AccountingTaxMode;
  taxRate: string;
  suggestedRevenueAccount?: string | null;
};

export type ResolvedAccountingAllocation = {
  profileCode: string | null;
  profileVersion: number;
  sourceCategoryKey: string;
  sourceCategoryLabel: string;
  revenueAccount: string;
  debtorAccount: string;
  taxMode: AccountingTaxMode;
  taxRate: string;
  taxTreatment: AccountingTaxTreatment;
  buKey: string | null;
  countryIso: 'AT' | 'DE';
  currency: 'EUR';
};

/** Canonical tax-rate text ("20", "20.0", "20.00" -> "20.00"). */
export function normalizeAccountingTaxRate(value: string): string {
  const parsed = Number(value);
  return value.trim() !== '' && Number.isFinite(parsed)
    ? parsed.toFixed(2)
    : value.trim();
}

/**
 * Normalizes the tax rate of every rule and keeps one rule per
 * (category, tax mode, rate); the last one wins, like an edit overriding an older entry.
 */
export function normalizeAccountingMappingRules(
  rules: AccountingMappingRule[],
): AccountingMappingRule[] {
  const byKey = new Map<string, AccountingMappingRule>();
  for (const rule of rules) {
    const taxRate = normalizeAccountingTaxRate(rule.taxRate);
    byKey.set(`${rule.sourceCategoryKey}|${rule.taxMode}|${taxRate}`, {
      ...rule,
      taxRate,
    });
  }
  return [...byKey.values()];
}

export function revenueGroupSourceCategoryKey(revenueGroupId: number): string {
  return `revenue_group:${revenueGroupId}`;
}
