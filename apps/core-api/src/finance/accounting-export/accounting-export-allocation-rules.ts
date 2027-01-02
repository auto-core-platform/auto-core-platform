import { isRzlProfileCode } from '../accounting-profile/accounting-profile.codes.js';
import {
  DEFAULT_DATEV_PURCHASE_TAX_KEYS,
  parseAccountingProfileSerializerParams,
  STEUERCODE_KEY_BY_TAX_CASE,
  parseMarginSchemeSerializerParams,
  parseRoundingSerializerParams,
  resolveDatevPurchaseTaxKeys,
  resolveDatevThirdCountryExpenseAccount,
  type BmdSteuercodes,
  type DatevPurchaseTaxKeys,
  type CustomerPaymentSource,
  type MarginSchemeSerializerParams,
  type PurchaseCostTypeAccounts,
  type RzlSteuercodes,
  type SteuercodesByRate,
  type BadDebtTaxAccounts,
} from '../accounting-profile/accounting-profile.serializer-params.js';
import { isBmdProfileCode } from '../accounting-profile/bmd-profile.codes.js';
import { isBmdSafeText } from '../accounting-profile/bmd-text-rules.js';
import { isRzlSafeText } from '../accounting-profile/rzl-text-rules.js';
import type { AccountingExportBlockerCode } from './accounting-export.types.js';
import {
  TAX_CASE_CATEGORY_LABELS,
  taxCaseOfSourceCategoryKey,
  type ResolvedAccountingAllocation,
} from '../accounting-profile/accounting-profile.types.js';
import { BMD_STEUERCODE_KEY_BY_TAX_RATE } from './bmd-format.constants.js';
import { RZL_STEUERCODE_KEY_BY_TAX_RATE } from './rzl-format.constants.js';
import { withRzlFileIssues } from './rzl-fibu-import.checks.js';
import type { ExportFileFormat } from './accounting-export-written-rows.js';
import type { AccountingExportCandidate } from './accounting-export.types.js';
import { DATEV_INPUT_TAX_KEY_BY_RATE } from './datev-format.constants.js';

export type AccountingExportRuleIssue = {
  code: AccountingExportBlockerCode;
  message: string;
};

/**
 * Margin-scheme availability for one profile. `enabled` is the entity's explicit
 * switch (AUT-369) and is only ever true on the DATEV rules. `vatAccount` receives
 * the frozen margin VAT.
 */
export type AccountingExportMarginSchemeRules = {
  enabled: boolean;
  /** True when the entity can switch the scheme on (DATEV); RZL and BMD never book it. */
  switchable: boolean;
  vatAccount: string | null;
  /** Receives the trade-in line of a margin sale (AUT-4361). Absent until set. */
  tradeInAccount?: string;
};

/**
 * Per-profile checks applied to each frozen line allocation. The default
 * (DATEV) rules keep the historical blocker messages unchanged.
 */
export type AccountingExportAllocationRules = {
  fileFormat: ExportFileFormat;
  countryIso: 'DE' | 'AT';
  unsupportedCountryMessage: string;
  allowManualBu: boolean;
  marginScheme: AccountingExportMarginSchemeRules;
  roundingAccount?: string;
  roundingSteuercode?: string;
  /** AUT-4550: account for money paid in the customer's name. No default. */
  passThroughAccount?: string;
  novaAccount?: string;
  /** AUT-4237: account of the loss of a bad debt, and of its VAT correction per rate. No default. */
  badDebtLossAccount?: string;
  badDebtTaxAccounts?: BadDebtTaxAccounts;
  stockAdjustmentAccount?: string;
  /** BMD has no approved booking of a negative line on the opposite side (AUT-2942). */
  blocksReversedLines?: boolean;
  /** Second account of a stock adjustment: the inventory account (AUT-2596). */
  stockAdjustmentStockAccount?: string;
  /** DATEV and RZL with an expense account (AUT-1541, AUT-2430); BMD has no incoming-bill layout. Other profiles show their bills as blocked. */
  supportsPurchaseInvoices?: boolean;
  /** AUT-4417: balance account a bought car is posted to. No default. */
  vehiclePurchaseStockAccount?: string;
  /** AUT-4417: creditor account of private sellers. No default. */
  vehiclePurchaseSellerAccount?: string;
  /** AUT-4528: contra account of own preparation work on a stock car. No default. */
  vehicleWorkAccount?: string;
  /** AUT-4528: contra account of external cost on a stock car. No default. */
  vehicleExternalCostAccount?: string;
  /** AUT-4528: account the cost of a sold car is booked to. No default. */
  vehicleCostOfSaleAccount?: string;
  /** AUT-4531: where customer bank payments are booked from. No default: accounting chooses. */
  customerPaymentSource?: CustomerPaymentSource;
  /** AUT-4531: bank or transit account of payments and refunds. */
  customerPaymentAccount?: string;
  /** AUT-4531: clearing account between the two customer accounts of a credit offset. */
  customerOffsetAccount?: string;
  /** P&L account that receives the net of incoming bills (AUT-1541). */
  purchaseExpenseAccount?: string;
  /** AUT-3274: accounts per cost type of bill lines. */
  purchaseCostTypeAccounts?: PurchaseCostTypeAccounts;
  /** DATEV purchase tax keys for IG and RC at 19 % and 7 % (AUT-2885). */
  datevPurchaseTaxKeys?: Record<keyof DatevPurchaseTaxKeys, string | null>;
  /** DATEV expense account for third-country (Drittland) incoming bills (AUT-2885). */
  thirdCountryExpenseAccount?: string | null;
  /** `sourceCategoryKey` of the allocation names the tax case of a tax-free line (AUT-3330). */
  taxRateIssue(
    taxRate: string,
    sourceCategoryKey?: string,
  ): AccountingExportRuleIssue | null;
  /** Whether the profile can book the input tax of an incoming bill at this rate (DATEV: 19/7/0 %; RZL: configured Steuercode). */
  purchaseTaxRateSupported(taxRate: string): boolean;
  /** Whether the profile's file can carry this booking-row text (document number, booking text). */
  textRule(value: string): boolean;
  /** Optional check of a built document against what the export file can carry. */
  candidateCheck?(
    candidate: AccountingExportCandidate,
  ): AccountingExportCandidate;
  /** Optional per-allocation check for text the export file cannot carry. */
  allocationIssue?(
    allocation: ResolvedAccountingAllocation,
  ): AccountingExportRuleIssue | null;
};

/**
 * DATEV rules for DE domestic STANDARD VAT. The margin scheme is off unless the
 * entity enabled it; `marginScheme` carries that switch and its VAT account.
 */
export function buildDatevAllocationRules(
  marginScheme: MarginSchemeSerializerParams | null = null,
): AccountingExportAllocationRules {
  return {
    fileFormat: 'DATEV',
    countryIso: 'DE',
    unsupportedCountryMessage:
      'Only DE domestic STANDARD VAT exports are enabled in slice 1.',
    allowManualBu: true,
    marginScheme: {
      enabled: marginScheme?.enabled === true,
      switchable: true,
      vatAccount: marginScheme?.vatAccount ?? null,
      ...(marginScheme?.tradeInAccount
        ? { tradeInAccount: marginScheme.tradeInAccount }
        : {}),
    },
    datevPurchaseTaxKeys: { ...DEFAULT_DATEV_PURCHASE_TAX_KEYS },
    thirdCountryExpenseAccount: null,
    taxRateIssue: () => null,
    purchaseTaxRateSupported: (taxRate) =>
      DATEV_INPUT_TAX_KEY_BY_RATE.has(Number(taxRate).toFixed(2)),
    // DATEV: quoteDatevField + assertDatevEncodable accept what RZL accepts. Slightly stricter
    // (empty text and the 60-char-truncated original invoice number), so it can only over-block, never throw.
    textRule: isRzlSafeText,
  };
}

export const DATEV_ALLOCATION_RULES: AccountingExportAllocationRules =
  buildDatevAllocationRules();

/**
 * Wording, text rule and tax keys per AT profile. RZL keeps the candidate step's
 * default manual BU blocker.
 */
const AT_STANDARD_VAT_PROFILES = {
  RZL: {
    article: 'an',
    textRule: isRzlSafeText,
    textHint: 'Use plain text without ; or quotes.',
    manualBuPerAllocation: false,
    steuercodeKeyByRate: RZL_STEUERCODE_KEY_BY_TAX_RATE,
  },
  BMD: {
    article: 'a',
    textRule: isBmdSafeText,
    textHint: 'Use plain printable ASCII without ; or quotes.',
    manualBuPerAllocation: true,
    steuercodeKeyByRate: BMD_STEUERCODE_KEY_BY_TAX_RATE,
  },
} as const;

/**
 * AT STANDARD VAT only, rate-based Steuercodes, no DATEV BU keys. Zero-rate
 * lines are blocked on purpose: exempt, reverse-charge and intra-community
 * treatments are deferred, and ACP never infers them from a zero rate.
 *
 * BMD manual BU keys pass the candidate step and are blocked per allocation with
 * the BMD wording.
 */
function buildAtStandardVatRules(
  name: keyof typeof AT_STANDARD_VAT_PROFILES,
  steuercodes: SteuercodesByRate,
): AccountingExportAllocationRules {
  const profile = AT_STANDARD_VAT_PROFILES[name];
  return {
    fileFormat: name,
    countryIso: 'AT',
    unsupportedCountryMessage: `Only AT STANDARD VAT allocations can be exported with the ${name} profile.`,
    allowManualBu: profile.manualBuPerAllocation,
    blocksReversedLines: name === 'BMD',
    textRule: profile.textRule,
    // No approved RZL or BMD posting for margin-scheme documents: the switch never lifts them.
    marginScheme: { enabled: false, switchable: false, vatAccount: null },
    allocationIssue(allocation) {
      if (
        profile.manualBuPerAllocation &&
        allocation.taxTreatment === 'manual_bu'
      ) {
        return {
          code: 'ACCOUNTING_MAPPING_INCOMPLETE',
          message: `Manual BU keys are not used by the ${name} profile. Use automatic tax treatment.`,
        };
      }
      const accounts = [
        ['Revenue account', allocation.revenueAccount],
        ['Debtor account', allocation.debtorAccount],
      ] as const;
      for (const [label, account] of accounts) {
        if (!profile.textRule(account)) {
          return {
            code: 'ACCOUNTING_MAPPING_INCOMPLETE',
            message: `${label} ${account} cannot be written to ${profile.article} ${name} file. ${profile.textHint}`,
          };
        }
      }
      return null;
    },
    purchaseTaxRateSupported(taxRate) {
      if (name !== 'RZL') {
        return false;
      }
      const key = profile.steuercodeKeyByRate.get(Number(taxRate).toFixed(2));
      return Boolean(key && steuercodes[key]?.trim());
    },
    taxRateIssue(taxRate, sourceCategoryKey) {
      const normalized = Number(taxRate).toFixed(2);
      const taxCase = taxCaseOfSourceCategoryKey(sourceCategoryKey ?? '');
      if (taxCase) {
        return steuercodes[STEUERCODE_KEY_BY_TAX_CASE[taxCase]]?.trim()
          ? null
          : {
              code: 'ACCOUNTING_MAPPING_INCOMPLETE',
              message: `The ${name} Steuercode for ${TAX_CASE_CATEGORY_LABELS[taxCase]} is not configured.`,
            };
      }
      if (normalized === '0.00') {
        return {
          code: 'UNSUPPORTED_EXPORT_TAX_MODE',
          message: `Zero-rate VAT has no approved ${name} Steuercode in this profile version. Exempt, reverse-charge and intra-community treatments are deferred.`,
        };
      }
      const key = profile.steuercodeKeyByRate.get(normalized);
      if (!key) {
        return {
          code: 'UNSUPPORTED_EXPORT_TAX_MODE',
          message: `VAT rate ${normalized}% has no ${name} Steuercode in this profile version.`,
        };
      }
      if (!steuercodes[key]?.trim()) {
        return {
          code: 'ACCOUNTING_MAPPING_INCOMPLETE',
          message: `The ${name} Steuercode for ${normalized}% VAT is not configured.`,
        };
      }
      return null;
    },
  };
}

export function buildRzlAllocationRules(
  steuercodes: RzlSteuercodes,
): AccountingExportAllocationRules {
  return buildAtStandardVatRules('RZL', steuercodes);
}

/**
 * BMD: the RZL rules with BMD tax keys. Text must be printable ASCII (spec A4).
 * Margin scheme and zero-rate stay blocked per ADR-0023; see bmd-accounting-export.md.
 */
export function buildBmdAllocationRules(
  steuercodes: BmdSteuercodes,
): AccountingExportAllocationRules {
  return buildAtStandardVatRules('BMD', steuercodes);
}

/** Incoming bills are supported once the profile names the account that receives their net. */
function withPurchaseSupport(
  rules: AccountingExportAllocationRules,
): AccountingExportAllocationRules {
  return rules.purchaseExpenseAccount
    ? { ...rules, supportsPurchaseInvoices: true }
    : rules;
}

/** DATEV rules plus the configured rounding, stock-adjustment, purchase expense and vehicle accounts. */
function withAccountParams(
  rules: AccountingExportAllocationRules,
  params: ReturnType<typeof parseRoundingSerializerParams>,
): AccountingExportAllocationRules {
  // The parser already leaves unset accounts out; the steuercode is not an account of the DATEV rules.
  const accounts = { ...params };
  delete accounts.roundingSteuercode;
  return Object.keys(accounts).length === 0
    ? rules
    : withPurchaseSupport({ ...rules, ...accounts });
}

/** Rules for a profile code and its stored serializer params (null or unknown codes keep DATEV rules). */
export function allocationRulesForProfile(
  profileCode: string | null,
  serializerParams: unknown,
): AccountingExportAllocationRules {
  const rounding = parseRoundingSerializerParams(serializerParams);
  if (isBmdProfileCode(profileCode)) {
    const { bmd } = parseAccountingProfileSerializerParams(serializerParams);
    return { ...buildBmdAllocationRules(bmd?.steuercodes ?? {}), ...rounding };
  }
  if (!isRzlProfileCode(profileCode)) {
    const marginScheme = parseMarginSchemeSerializerParams(serializerParams);
    const baseRules = marginScheme
      ? buildDatevAllocationRules(marginScheme)
      : DATEV_ALLOCATION_RULES;
    const hasDatevParams =
      typeof serializerParams === 'object' &&
      serializerParams !== null &&
      !Array.isArray(serializerParams) &&
      (serializerParams as Record<string, unknown>).datev != null;
    const rules = hasDatevParams
      ? {
          ...baseRules,
          datevPurchaseTaxKeys: resolveDatevPurchaseTaxKeys(serializerParams),
          thirdCountryExpenseAccount:
            resolveDatevThirdCountryExpenseAccount(serializerParams),
        }
      : baseRules;
    return withAccountParams(rules, rounding);
  }
  const { rzl } = parseAccountingProfileSerializerParams(serializerParams);
  const steuercodes = rzl?.steuercodes ?? {};
  return withPurchaseSupport({
    ...buildRzlAllocationRules(steuercodes),
    ...rounding,
    candidateCheck: (candidate) => withRzlFileIssues(candidate, steuercodes),
  });
}
