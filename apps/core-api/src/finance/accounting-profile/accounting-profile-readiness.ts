import { CORE_VAT_LINE_KINDS } from '../../invoices/core-lines.js';
import type { LegalEntityCountry, Prisma } from '@prisma/client';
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
  core?: CoreCategoryNeeds,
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

  return [
    ...revenueCategories,
    ...fixedCategories,
    ...coreSourceCategories(core),
  ];
}

/** Needed once the tenant has flagged parts, or any order or invoice already carries a core line. */
export async function loadCoreCategoryNeeds(
  db: {
    catalogItem: {
      findFirst(args: Prisma.CatalogItemFindFirstArgs): PromiseLike<unknown>;
    };
    workshopTaskLineItem: {
      findFirst(
        args: Prisma.WorkshopTaskLineItemFindFirstArgs,
      ): PromiseLike<unknown>;
    };
    invoiceItem: {
      findFirst(args: Prisma.InvoiceItemFindFirstArgs): PromiseLike<unknown>;
    };
  },
  tenantId: string,
  countryIso: LegalEntityCountry,
): Promise<CoreCategoryNeeds> {
  const coreLine = {
    where: {
      tenant_id: tenantId,
      line_kind: { in: [...CORE_VAT_LINE_KINDS] },
    },
    select: { id: true },
  };
  const found = await Promise.all([
    db.catalogItem.findFirst({
      where: {
        tenant_id: tenantId,
        OR: [{ is_exchange_part: true }, { is_starter_battery: true }],
      },
      select: { id: true },
    }),
    db.workshopTaskLineItem.findFirst(coreLine),
    db.invoiceItem.findFirst(coreLine),
  ]);
  return { countryIso, hasCoreParts: found.some(Boolean) };
}

/** AUT-644: required only once the tenant has exchange parts, batteries or core lines. */
export type CoreCategoryNeeds = {
  countryIso: LegalEntityCountry;
  hasCoreParts: boolean;
};

function coreCategoryBases(
  countryIso: LegalEntityCountry,
): SourceCategoryDefinition[] {
  const isDe = countryIso === 'DE';
  const category = (key: string, label: string): SourceCategoryDefinition => ({
    key,
    label,
    taxMode: 'STANDARD',
    taxRate: isDe ? '19.00' : '20.00',
    suggestedRevenueAccount: null,
  });
  return [
    category(FIXED_SOURCE_CATEGORY_KEYS.CORE_CHARGE, 'Altteilpfand'),
    category(
      FIXED_SOURCE_CATEGORY_KEYS.CORE_REFUND,
      'Altteilpfand Rückzahlung',
    ),
    ...(isDe
      ? [
          category(
            FIXED_SOURCE_CATEGORY_KEYS.ALTTEIL_VAT,
            'Umsatzsteuer auf Altteile',
          ),
        ]
      : []),
  ];
}

function coreSourceCategories(
  needs: CoreCategoryNeeds | undefined,
): SourceCategoryDefinition[] {
  return needs?.hasCoreParts ? coreCategoryBases(needs.countryIso) : [];
}

/**
 * Free lines can carry every tax rate of the country (AT 20/13/10/0, DE 19/7/0). Only the normal rate is
 * required (see buildRequiredSourceCategories); the other rates are optional rows, so an invoice line
 * with 10 % can be mapped in the UI. Covered: labor, manual lines and the revenue groups that are the
 * tenant default for labor, fees or manual lines (AUT-2595: those lines resolve to `revenue_group:<id>`).
 * AUT-644: a core charge can be put on any part line and follows its rate, so the core categories are
 * always offered at every rate; Altteil VAT exists at 19 % only.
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
  const core = coreCategoryBases(countryIso);
  const altteil: string = FIXED_SOURCE_CATEGORY_KEYS.ALTTEIL_VAT;
  const bases = [
    ...requiredCategories.filter(
      (category) =>
        category.key === FIXED_SOURCE_CATEGORY_KEYS.LABOR ||
        category.key === FIXED_SOURCE_CATEGORY_KEYS.MANUAL_LINE ||
        defaultKeys.has(category.key),
    ),
    ...core.filter((category) => category.key !== altteil),
  ];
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
  const altteilBase = core.find((category) => category.key === altteil);
  if (altteilBase && !required.has(`${altteil}|${altteilBase.taxRate}`)) {
    optional.push(altteilBase);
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
