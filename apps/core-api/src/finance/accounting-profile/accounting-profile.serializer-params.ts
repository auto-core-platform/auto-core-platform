import { BadRequestException } from '@nestjs/common';
import type { TaxFreeCase } from './accounting-profile.types.js';
import type { PurchaseCostType } from '@prisma/client';
import { PURCHASE_COST_TYPES } from '../../purchase/purchase-cost-type.js';

/** Steuercode per standard Austrian VAT rate. Values are configured per legal entity, never defaulted. */
export type SteuercodesByRate = {
  vat20?: string | null;
  vat13?: string | null;
  vat10?: string | null;
} & TaxCaseSteuercodes;

/** AUT-3330: Steuercode per tax-free or not taxable case. Without one the document stays blocked. */
export type TaxCaseSteuercodes = {
  icSupply?: string | null;
  reverseCharge?: string | null;
  export?: string | null;
  thirdCountryService?: string | null;
};

export const STEUERCODE_KEY_BY_TAX_CASE: Readonly<
  Record<TaxFreeCase, keyof TaxCaseSteuercodes>
> = {
  IC_SUPPLY: 'icSupply',
  REVERSE_CHARGE: 'reverseCharge',
  EXPORT: 'export',
  THIRD_COUNTRY_SERVICE: 'thirdCountryService',
};

/** RZL Steuercode per standard Austrian VAT rate. */
export type RzlSteuercodes = SteuercodesByRate;

/** BMD tax key (defined per BMD client) per standard Austrian VAT rate. */
export type BmdSteuercodes = SteuercodesByRate;

export type RzlSerializerParams = {
  firmNumber?: string | null;
  costCenterLength?: number | null;
  steuercodes?: RzlSteuercodes;
};

/**
 * Per-entity switch that lifts the margin-scheme export block (AUT-369). Off by
 * default. The VAT account receives the frozen margin VAT; it is configured by
 * the entity admin, never defaulted.
 */
export type MarginSchemeSerializerParams = {
  enabled: boolean;
  vatAccount: string | null;
  /** Account for the trade-in line of a margin sale (AUT-4361). Absent until set. */
  tradeInAccount?: string | null;
};

export type BmdSerializerParams = {
  steuercodes?: BmdSteuercodes;
};

export type DatevPurchaseTaxKeys = {
  intraCommunity19?: string | null;
  intraCommunity7?: string | null;
  reverseCharge19?: string | null;
  reverseCharge7?: string | null;
};

export type DatevSerializerParams = {
  purchaseTaxKeys?: DatevPurchaseTaxKeys;
  thirdCountryExpenseAccount?: string | null;
  /** AUT-4535: write date of supply and tax period into the file. Off by default, stored only when on. */
  writeSupplyPeriod?: boolean;
};

export const DEFAULT_DATEV_PURCHASE_TAX_KEYS: Readonly<
  Record<keyof DatevPurchaseTaxKeys, string>
> = {
  intraCommunity19: '19',
  intraCommunity7: '18',
  reverseCharge19: '94',
  reverseCharge7: '91',
};

/** AUT-4531: bank payments are exported by ACP, or the accounting program books them from the bank statement. */
export const CUSTOMER_PAYMENT_SOURCES = ['ACP', 'BANK_STATEMENT'] as const;
export type CustomerPaymentSource = (typeof CUSTOMER_PAYMENT_SOURCES)[number];

export type AccountingProfileSerializerParams = {
  rzl?: RzlSerializerParams;
  bmd?: BmdSerializerParams;
  datev?: DatevSerializerParams;
  marginScheme?: MarginSchemeSerializerParams;
  roundingAccount?: string;
  roundingSteuercode?: string;
  /** AUT-4550: account for money paid in the customer's name. No default. */
  passThroughAccount?: string;
  /** AUT-4555: account for NoVA. No default. */
  novaAccount?: string;
  /** AUT-4237: account of the loss of a bad debt, and of its VAT correction per rate. No default. */
  badDebtLossAccount?: string;
  badDebtTaxAccounts?: BadDebtTaxAccounts;
  stockAdjustmentAccount?: string;
  stockAdjustmentStockAccount?: string;
  purchaseExpenseAccount?: string;
  /** AUT-3274: accounts per cost type of bill lines; a type without one books on purchaseExpenseAccount. */
  purchaseCostTypeAccounts?: PurchaseCostTypeAccounts;
  /** AUT-4417: vehicle stock account and creditor account of private sellers. */
  vehiclePurchaseStockAccount?: string;
  vehiclePurchaseSellerAccount?: string;
  /** AUT-4528: contra accounts of preparation cost and the cost of sale of vehicles. */
  vehicleWorkAccount?: string;
  vehicleExternalCostAccount?: string;
  vehicleCostOfSaleAccount?: string;
  /** AUT-4531: no default, accounting chooses before the first export with payments. */
  customerPaymentSource?: CustomerPaymentSource;
  customerPaymentAccount?: string;
  customerOffsetAccount?: string;
  /** AUT-2904: one booking row per document line. Off by default (rows are grouped), stored only when on. */
  bookingRowsPerLine?: boolean;
};

/** AUT-4237: one VAT correction account per rate of AT and DE, and one for the VAT of a margin. */
export const BAD_DEBT_TAX_ACCOUNT_KEYS = [
  'vat20',
  'vat19',
  'vat13',
  'vat10',
  'vat7',
  'margin',
] as const;
export type BadDebtTaxAccountKey = (typeof BAD_DEBT_TAX_ACCOUNT_KEYS)[number];
export type BadDebtTaxAccounts = Partial<
  Record<BadDebtTaxAccountKey, string | null>
>;

export type PurchaseCostTypeAccounts = Partial<
  Record<PurchaseCostType, string | null>
>;

/** Request-side shape before parsing: a PATCH may send only some margin fields. */
export type AccountingProfileSerializerParamsInput = {
  rzl?: RzlSerializerParams | null;
  bmd?: BmdSerializerParams | null;
  datev?: DatevSerializerParams | null;
  marginScheme?: Partial<MarginSchemeSerializerParams> | null;
  roundingAccount?: string | null;
  roundingSteuercode?: string | null;
  passThroughAccount?: string | null;
  novaAccount?: string | null;
  badDebtLossAccount?: string | null;
  badDebtTaxAccounts?: BadDebtTaxAccounts | null;
  stockAdjustmentAccount?: string | null;
  stockAdjustmentStockAccount?: string | null;
  purchaseExpenseAccount?: string | null;
  purchaseCostTypeAccounts?: PurchaseCostTypeAccounts | null;
  vehiclePurchaseStockAccount?: string | null;
  vehiclePurchaseSellerAccount?: string | null;
  vehicleWorkAccount?: string | null;
  vehicleExternalCostAccount?: string | null;
  vehicleCostOfSaleAccount?: string | null;
  customerPaymentSource?: CustomerPaymentSource | null;
  customerPaymentAccount?: string | null;
  customerOffsetAccount?: string | null;
  bookingRowsPerLine?: boolean | null;
};

const STEUERCODE_PATTERN = /^[0-9]{1,4}$/;
const MARGIN_VAT_ACCOUNT_PATTERN = /^[0-9]{1,9}$/;

function parseOptionalAccountDigitParam(
  raw: unknown,
  path: string,
): string | undefined {
  if (raw == null) {
    return undefined;
  }
  if (typeof raw !== 'string' || !MARGIN_VAT_ACCOUNT_PATTERN.test(raw)) {
    throw new BadRequestException(`${path} must be 1 to 9 digits`);
  }
  return raw;
}

export function parseRoundingSerializerParams(
  value: unknown,
): Pick<
  AccountingProfileSerializerParams,
  | 'roundingAccount'
  | 'roundingSteuercode'
  | 'passThroughAccount'
  | 'novaAccount'
  | 'badDebtLossAccount'
  | 'badDebtTaxAccounts'
  | 'stockAdjustmentAccount'
  | 'stockAdjustmentStockAccount'
  | 'purchaseExpenseAccount'
  | 'purchaseCostTypeAccounts'
  | 'vehiclePurchaseStockAccount'
  | 'vehiclePurchaseSellerAccount'
  | 'vehicleWorkAccount'
  | 'vehicleExternalCostAccount'
  | 'vehicleCostOfSaleAccount'
  | 'customerPaymentSource'
  | 'customerPaymentAccount'
  | 'customerOffsetAccount'
  | 'bookingRowsPerLine'
> {
  if (!isPlainObject(value)) return {};
  const roundingAccount = parseOptionalAccountDigitParam(
    value.roundingAccount,
    'serializerParams.roundingAccount',
  );
  const passThroughAccount = parseOptionalAccountDigitParam(
    value.passThroughAccount,
    'serializerParams.passThroughAccount',
  );
  const novaAccount = parseOptionalAccountDigitParam(
    value.novaAccount,
    'serializerParams.novaAccount',
  );
  const stockAdjustmentAccount = parseOptionalAccountDigitParam(
    value.stockAdjustmentAccount,
    'serializerParams.stockAdjustmentAccount',
  );
  const stockAdjustmentStockAccount = parseOptionalAccountDigitParam(
    value.stockAdjustmentStockAccount,
    'serializerParams.stockAdjustmentStockAccount',
  );
  const purchaseExpenseAccount = parseOptionalAccountDigitParam(
    value.purchaseExpenseAccount,
    'serializerParams.purchaseExpenseAccount',
  );
  const vehiclePurchaseStockAccount = parseOptionalAccountDigitParam(
    value.vehiclePurchaseStockAccount,
    'serializerParams.vehiclePurchaseStockAccount',
  );
  const vehiclePurchaseSellerAccount = parseOptionalAccountDigitParam(
    value.vehiclePurchaseSellerAccount,
    'serializerParams.vehiclePurchaseSellerAccount',
  );
  const vehicleWorkAccount = parseOptionalAccountDigitParam(
    value.vehicleWorkAccount,
    'serializerParams.vehicleWorkAccount',
  );
  const vehicleExternalCostAccount = parseOptionalAccountDigitParam(
    value.vehicleExternalCostAccount,
    'serializerParams.vehicleExternalCostAccount',
  );
  const vehicleCostOfSaleAccount = parseOptionalAccountDigitParam(
    value.vehicleCostOfSaleAccount,
    'serializerParams.vehicleCostOfSaleAccount',
  );
  const steuercode = parseSteuercodeValue(
    value.roundingSteuercode,
    'serializerParams.roundingSteuercode',
  );
  return {
    ...(roundingAccount ? { roundingAccount } : {}),
    ...(steuercode === null ? {} : { roundingSteuercode: steuercode }),
    ...(passThroughAccount ? { passThroughAccount } : {}),
    ...(novaAccount ? { novaAccount } : {}),
    ...parseBadDebtAccounts(value),
    ...(stockAdjustmentAccount ? { stockAdjustmentAccount } : {}),
    ...(stockAdjustmentStockAccount ? { stockAdjustmentStockAccount } : {}),
    ...(purchaseExpenseAccount ? { purchaseExpenseAccount } : {}),
    ...parsePurchaseCostTypeAccounts(value.purchaseCostTypeAccounts),
    ...(vehiclePurchaseStockAccount ? { vehiclePurchaseStockAccount } : {}),
    ...(vehiclePurchaseSellerAccount ? { vehiclePurchaseSellerAccount } : {}),
    ...(vehicleWorkAccount ? { vehicleWorkAccount } : {}),
    ...(vehicleExternalCostAccount ? { vehicleExternalCostAccount } : {}),
    ...(vehicleCostOfSaleAccount ? { vehicleCostOfSaleAccount } : {}),
    ...parseCustomerPaymentParams(value),
    ...parseBookingRowsPerLineSwitch(value.bookingRowsPerLine),
  };
}

function parseBadDebtAccounts(
  value: Record<string, unknown>,
): Pick<
  AccountingProfileSerializerParams,
  'badDebtLossAccount' | 'badDebtTaxAccounts'
> {
  const loss = parseOptionalAccountDigitParam(
    value.badDebtLossAccount,
    'serializerParams.badDebtLossAccount',
  );
  const tax = parseAccountMap(
    value.badDebtTaxAccounts,
    BAD_DEBT_TAX_ACCOUNT_KEYS,
    'serializerParams.badDebtTaxAccounts',
  );
  return {
    ...(loss ? { badDebtLossAccount: loss } : {}),
    ...(tax ? { badDebtTaxAccounts: tax } : {}),
  };
}

function parseBookingRowsPerLineSwitch(
  raw: unknown,
): Pick<AccountingProfileSerializerParams, 'bookingRowsPerLine'> {
  if (raw !== undefined && raw !== null && typeof raw !== 'boolean') {
    throw new BadRequestException(
      'serializerParams.bookingRowsPerLine must be a boolean',
    );
  }
  return raw === true ? { bookingRowsPerLine: true } : {};
}

/** Reads only the switch, so a broken block elsewhere never affects the rows. */
export function isBookingRowsPerLine(value: unknown): boolean {
  return isPlainObject(value) && value.bookingRowsPerLine === true;
}

function parseCustomerPaymentParams(
  value: Record<string, unknown>,
): Pick<
  AccountingProfileSerializerParams,
  'customerPaymentSource' | 'customerPaymentAccount' | 'customerOffsetAccount'
> {
  const source = value.customerPaymentSource;
  if (source != null && !isCustomerPaymentSource(source)) {
    throw new BadRequestException(
      'serializerParams.customerPaymentSource must be ACP or BANK_STATEMENT',
    );
  }
  const paymentAccount = parseOptionalAccountDigitParam(
    value.customerPaymentAccount,
    'serializerParams.customerPaymentAccount',
  );
  const offsetAccount = parseOptionalAccountDigitParam(
    value.customerOffsetAccount,
    'serializerParams.customerOffsetAccount',
  );
  return {
    ...(source ? { customerPaymentSource: source } : {}),
    ...(paymentAccount ? { customerPaymentAccount: paymentAccount } : {}),
    ...(offsetAccount ? { customerOffsetAccount: offsetAccount } : {}),
  };
}

function isCustomerPaymentSource(
  value: unknown,
): value is CustomerPaymentSource {
  return (CUSTOMER_PAYMENT_SOURCES as readonly unknown[]).includes(value);
}

function parseMarginScheme(value: unknown): MarginSchemeSerializerParams {
  if (!isPlainObject(value)) {
    throw new BadRequestException(
      'serializerParams.marginScheme must be an object',
    );
  }
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') {
    throw new BadRequestException(
      'serializerParams.marginScheme.enabled must be a boolean',
    );
  }
  if (
    value.vatAccount !== undefined &&
    value.vatAccount !== null &&
    typeof value.vatAccount !== 'string'
  ) {
    throw new BadRequestException(
      'serializerParams.marginScheme.vatAccount must be a string',
    );
  }

  const enabled = value.enabled === true;
  const vatAccount =
    typeof value.vatAccount === 'string' ? value.vatAccount.trim() : '';
  if (enabled && vatAccount.length === 0) {
    throw new BadRequestException(
      'serializerParams.marginScheme.vatAccount is required when margin export is enabled',
    );
  }
  if (vatAccount.length > 0 && !MARGIN_VAT_ACCOUNT_PATTERN.test(vatAccount)) {
    throw new BadRequestException(
      'serializerParams.marginScheme.vatAccount must be 1 to 9 digits',
    );
  }
  return {
    enabled,
    vatAccount: vatAccount || null,
    ...parseMarginTradeInAccount(value.tradeInAccount),
  };
}

function parseMarginTradeInAccount(
  raw: unknown,
): Pick<MarginSchemeSerializerParams, 'tradeInAccount'> {
  const tradeInAccount = parseOptionalAccountDigitParam(
    raw,
    'serializerParams.marginScheme.tradeInAccount',
  );
  return tradeInAccount ? { tradeInAccount } : {};
}

/** Unset keys are left out, so an empty map is not stored at all. */
function parseAccountMap<Key extends string>(
  value: unknown,
  keys: readonly Key[],
  path: string,
): Partial<Record<Key, string>> | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isPlainObject(value)) {
    throw new BadRequestException(`${path} must be an object`);
  }
  const accounts: Partial<Record<Key, string>> = {};
  for (const key of keys) {
    const account = parseOptionalAccountDigitParam(
      value[key],
      `${path}.${key}`,
    );
    if (account) accounts[key] = account;
  }
  return Object.keys(accounts).length === 0 ? undefined : accounts;
}

function parsePurchaseCostTypeAccounts(
  value: unknown,
): Pick<AccountingProfileSerializerParams, 'purchaseCostTypeAccounts'> {
  const accounts = parseAccountMap(
    value,
    PURCHASE_COST_TYPES,
    'serializerParams.purchaseCostTypeAccounts',
  );
  return accounts ? { purchaseCostTypeAccounts: accounts } : {};
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseSteuercodeValue(raw: unknown, path: string): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== 'string') {
    throw new BadRequestException(`${path} must be a string`);
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (!STEUERCODE_PATTERN.test(trimmed)) {
    throw new BadRequestException(`${path} must be 1 to 4 digits`);
  }
  return trimmed;
}

function parseSteuercodes(value: unknown, path: string): SteuercodesByRate {
  if (value === undefined || value === null) {
    return { vat20: null, vat13: null, vat10: null };
  }
  if (!isPlainObject(value)) {
    throw new BadRequestException(`${path} must be an object`);
  }
  return {
    vat20: parseSteuercodeValue(value.vat20, `${path}.vat20`),
    vat13: parseSteuercodeValue(value.vat13, `${path}.vat13`),
    vat10: parseSteuercodeValue(value.vat10, `${path}.vat10`),
    ...parseTaxCaseSteuercodes(value, path),
  };
}

/** Only configured cases are stored, so profiles without tax-free invoices keep their stored shape. */
function parseTaxCaseSteuercodes(
  value: Record<string, unknown>,
  path: string,
): TaxCaseSteuercodes {
  const codes: TaxCaseSteuercodes = {};
  for (const key of Object.values(STEUERCODE_KEY_BY_TAX_CASE)) {
    const code = parseSteuercodeValue(value[key], `${path}.${key}`);
    if (code !== null) codes[key] = code;
  }
  return codes;
}

function assertFirmNumberLength(firmNumber: string | null): void {
  if (firmNumber && firmNumber.length > 32) {
    throw new BadRequestException(
      'serializerParams.rzl.firmNumber must be at most 32 characters',
    );
  }
}

function assertCostCenterLength(costCenterLength: number | null): void {
  if (
    costCenterLength !== null &&
    (costCenterLength < 1 || costCenterLength > 16)
  ) {
    throw new BadRequestException(
      'serializerParams.rzl.costCenterLength must be between 1 and 16',
    );
  }
}

function parseRzlSerializerParams(value: unknown): RzlSerializerParams {
  if (!isPlainObject(value)) {
    throw new BadRequestException('serializerParams.rzl must be an object');
  }

  const firmNumber =
    typeof value.firmNumber === 'string' ? value.firmNumber.trim() : null;
  const costCenterLength =
    typeof value.costCenterLength === 'number' ? value.costCenterLength : null;
  assertFirmNumberLength(firmNumber);
  assertCostCenterLength(costCenterLength);

  return {
    firmNumber: firmNumber || null,
    costCenterLength,
    steuercodes: parseSteuercodes(
      value.steuercodes,
      'serializerParams.rzl.steuercodes',
    ),
  };
}

function parseBmdSerializerParams(value: unknown): BmdSerializerParams {
  if (!isPlainObject(value)) {
    throw new BadRequestException('serializerParams.bmd must be an object');
  }

  return {
    steuercodes: parseSteuercodes(
      value.steuercodes,
      'serializerParams.bmd.steuercodes',
    ),
  };
}

function parseDatevPurchaseTaxKeys(value: unknown): DatevPurchaseTaxKeys {
  if (value === undefined || value === null) {
    return {};
  }
  if (!isPlainObject(value)) {
    throw new BadRequestException(
      'serializerParams.datev.purchaseTaxKeys must be an object',
    );
  }
  const keys: DatevPurchaseTaxKeys = {};
  if (value.intraCommunity19 !== undefined) {
    keys.intraCommunity19 = parseSteuercodeValue(
      value.intraCommunity19,
      'serializerParams.datev.purchaseTaxKeys.intraCommunity19',
    );
  }
  if (value.intraCommunity7 !== undefined) {
    keys.intraCommunity7 = parseSteuercodeValue(
      value.intraCommunity7,
      'serializerParams.datev.purchaseTaxKeys.intraCommunity7',
    );
  }
  if (value.reverseCharge19 !== undefined) {
    keys.reverseCharge19 = parseSteuercodeValue(
      value.reverseCharge19,
      'serializerParams.datev.purchaseTaxKeys.reverseCharge19',
    );
  }
  if (value.reverseCharge7 !== undefined) {
    keys.reverseCharge7 = parseSteuercodeValue(
      value.reverseCharge7,
      'serializerParams.datev.purchaseTaxKeys.reverseCharge7',
    );
  }
  return keys;
}

function parseDatevSerializerParams(value: unknown): DatevSerializerParams {
  if (!isPlainObject(value)) {
    throw new BadRequestException('serializerParams.datev must be an object');
  }
  const thirdCountryExpenseAccount = parseOptionalAccountDigitParam(
    value.thirdCountryExpenseAccount,
    'serializerParams.datev.thirdCountryExpenseAccount',
  );
  const purchaseTaxKeys =
    value.purchaseTaxKeys !== undefined && value.purchaseTaxKeys !== null
      ? parseDatevPurchaseTaxKeys(value.purchaseTaxKeys)
      : undefined;
  return {
    ...(purchaseTaxKeys !== undefined ? { purchaseTaxKeys } : {}),
    thirdCountryExpenseAccount: thirdCountryExpenseAccount ?? null,
    ...parseDatevSupplyPeriodSwitch(value.writeSupplyPeriod),
  };
}

function parseDatevSupplyPeriodSwitch(
  raw: unknown,
): Pick<DatevSerializerParams, 'writeSupplyPeriod'> {
  if (raw !== undefined && raw !== null && typeof raw !== 'boolean') {
    throw new BadRequestException(
      'serializerParams.datev.writeSupplyPeriod must be a boolean',
    );
  }
  return raw === true ? { writeSupplyPeriod: true } : {};
}

/** Reads only the switch, so a broken RZL or BMD block never affects the DATEV file. */
export function isDatevSupplyPeriodEnabled(value: unknown): boolean {
  return (
    isPlainObject(value) &&
    isPlainObject(value.datev) &&
    value.datev.writeSupplyPeriod === true
  );
}

/**
 * Effective DATEV purchase tax keys: unset keys use the suggested defaults (19/18/94/91),
 * while explicitly cleared keys (null) stay null and block export.
 */
export function resolveDatevPurchaseTaxKeys(
  value: unknown,
): Record<keyof DatevPurchaseTaxKeys, string | null> {
  const parsed =
    isPlainObject(value) && value.datev !== undefined && value.datev !== null
      ? parseDatevSerializerParams(value.datev)
      : undefined;
  const keys = parsed?.purchaseTaxKeys;
  return {
    intraCommunity19:
      keys?.intraCommunity19 === undefined
        ? DEFAULT_DATEV_PURCHASE_TAX_KEYS.intraCommunity19
        : keys.intraCommunity19,
    intraCommunity7:
      keys?.intraCommunity7 === undefined
        ? DEFAULT_DATEV_PURCHASE_TAX_KEYS.intraCommunity7
        : keys.intraCommunity7,
    reverseCharge19:
      keys?.reverseCharge19 === undefined
        ? DEFAULT_DATEV_PURCHASE_TAX_KEYS.reverseCharge19
        : keys.reverseCharge19,
    reverseCharge7:
      keys?.reverseCharge7 === undefined
        ? DEFAULT_DATEV_PURCHASE_TAX_KEYS.reverseCharge7
        : keys.reverseCharge7,
  };
}

export function resolveDatevThirdCountryExpenseAccount(
  value: unknown,
): string | null {
  if (
    !isPlainObject(value) ||
    value.datev === undefined ||
    value.datev === null
  ) {
    return null;
  }
  return (
    parseDatevSerializerParams(value.datev).thirdCountryExpenseAccount ?? null
  );
}

export function parseAccountingProfileSerializerParams(
  value: unknown,
): AccountingProfileSerializerParams {
  if (value === undefined || value === null) {
    return {};
  }
  if (!isPlainObject(value)) {
    throw new BadRequestException('serializerParams must be an object');
  }

  const parsed: AccountingProfileSerializerParams =
    parseRoundingSerializerParams(value);
  if (value.marginScheme !== undefined && value.marginScheme !== null) {
    parsed.marginScheme = parseMarginScheme(value.marginScheme);
  }
  if (value.rzl !== undefined && value.rzl !== null) {
    parsed.rzl = parseRzlSerializerParams(value.rzl);
  }
  if (value.bmd !== undefined && value.bmd !== null) {
    parsed.bmd = parseBmdSerializerParams(value.bmd);
  }
  if (value.datev !== undefined && value.datev !== null) {
    parsed.datev = parseDatevSerializerParams(value.datev);
  }
  return parsed;
}

/**
 * Reads only the margin switch. The DATEV export checks the switch and must not fail
 * on RZL or BMD blocks it never uses, so those blocks are not parsed here.
 */
export function parseMarginSchemeSerializerParams(
  value: unknown,
): MarginSchemeSerializerParams | null {
  if (
    !isPlainObject(value) ||
    value.marginScheme === undefined ||
    value.marginScheme === null
  ) {
    return null;
  }
  return parseMarginScheme(value.marginScheme);
}

export function serializeAccountingProfileSerializerParams(
  value: AccountingProfileSerializerParams,
): Record<string, unknown> {
  const serialized: Record<string, unknown> =
    parseRoundingSerializerParams(value);
  if (value.rzl) {
    serialized.rzl = {
      firmNumber: value.rzl.firmNumber ?? null,
      costCenterLength: value.rzl.costCenterLength ?? null,
      steuercodes: parseSteuercodes(
        value.rzl.steuercodes,
        'serializerParams.rzl.steuercodes',
      ),
    };
  }
  if (value.bmd) {
    serialized.bmd = {
      steuercodes: parseSteuercodes(
        value.bmd.steuercodes,
        'serializerParams.bmd.steuercodes',
      ),
    };
  }
  if (value.datev) {
    const keys = value.datev.purchaseTaxKeys
      ? parseDatevPurchaseTaxKeys(value.datev.purchaseTaxKeys)
      : undefined;
    serialized.datev = {
      ...(keys !== undefined ? { purchaseTaxKeys: keys } : {}),
      thirdCountryExpenseAccount:
        value.datev.thirdCountryExpenseAccount ?? null,
      ...parseDatevSupplyPeriodSwitch(value.datev.writeSupplyPeriod),
    };
  }
  // Default-off margin settings are not written, so default profiles keep their stored JSON.
  const margin = value.marginScheme;
  if (margin?.enabled || margin?.vatAccount || margin?.tradeInAccount) {
    serialized.marginScheme = {
      enabled: margin.enabled,
      vatAccount: margin.vatAccount ?? null,
      ...(margin.tradeInAccount
        ? { tradeInAccount: margin.tradeInAccount }
        : {}),
    };
  }
  return serialized;
}

/** An unsent switch keeps the stored value; `false` switches off. */
function mergeSupplyPeriodSwitch(
  current: DatevSerializerParams | undefined,
  patch: DatevSerializerParams,
): Pick<DatevSerializerParams, 'writeSupplyPeriod'> {
  return {
    writeSupplyPeriod: patch.writeSupplyPeriod ?? current?.writeSupplyPeriod,
  };
}

/**
 * A profile PATCH replaces the RZL, BMD and margin blocks it carries. An omitted
 * block keeps the stored one, and an explicit `null` clears it. Inside the margin
 * block, omitted fields keep their stored value. A RZL-only save must not switch
 * the margin scheme off, and a VAT-account-only patch must not disable it.
 */
function mergeDatevSerializerParams(
  current: DatevSerializerParams | undefined,
  patch: DatevSerializerParams | null | undefined,
): DatevSerializerParams | null | undefined {
  if (patch === undefined) return current;
  if (patch === null) return null;
  const purchaseTaxKeys =
    patch.purchaseTaxKeys === undefined
      ? current?.purchaseTaxKeys
      : patch.purchaseTaxKeys === null
        ? undefined
        : {
            ...current?.purchaseTaxKeys,
            // A DTO instance can carry unsent keys as undefined; null still clears.
            ...Object.fromEntries(
              Object.entries(patch.purchaseTaxKeys).filter(
                ([, key]) => key !== undefined,
              ),
            ),
          };
  return {
    purchaseTaxKeys,
    thirdCountryExpenseAccount:
      patch.thirdCountryExpenseAccount === undefined
        ? current?.thirdCountryExpenseAccount
        : patch.thirdCountryExpenseAccount,
    ...mergeSupplyPeriodSwitch(current, patch),
  };
}

function mergeAccountAndRoundingFields(
  current: AccountingProfileSerializerParams,
  patch: AccountingProfileSerializerParamsInput,
): Record<string, unknown> {
  const keys = [
    'roundingAccount',
    'roundingSteuercode',
    'passThroughAccount',
    'novaAccount',
    'badDebtLossAccount',
    'badDebtTaxAccounts',
    'stockAdjustmentAccount',
    'stockAdjustmentStockAccount',
    'purchaseExpenseAccount',
    'purchaseCostTypeAccounts',
    'vehiclePurchaseStockAccount',
    'vehiclePurchaseSellerAccount',
    'vehicleWorkAccount',
    'vehicleExternalCostAccount',
    'vehicleCostOfSaleAccount',
    'customerPaymentSource',
    'customerPaymentAccount',
    'customerOffsetAccount',
    'bookingRowsPerLine',
  ] as const;
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    result[key] = patch[key] === undefined ? current[key] : patch[key];
  }
  return result;
}

export function mergeAccountingProfileSerializerParams(
  stored: unknown,
  patch: AccountingProfileSerializerParamsInput,
): AccountingProfileSerializerParams {
  const current = parseAccountingProfileSerializerParams(stored);
  const {
    bmd: patchBmd,
    datev: patchDatev,
    marginScheme: patchMargin,
    rzl: patchRzl,
  } = patch;
  const merged: Record<string, unknown> = {
    rzl: patchRzl === undefined ? current.rzl : patchRzl,
    bmd: patchBmd === undefined ? current.bmd : patchBmd,
    datev: mergeDatevSerializerParams(current.datev, patchDatev),
    ...mergeAccountAndRoundingFields(current, patch),
  };
  if (
    patchMargin !== null &&
    (patchMargin !== undefined || current.marginScheme !== undefined)
  ) {
    merged.marginScheme = {
      enabled: patchMargin?.enabled ?? current.marginScheme?.enabled ?? false,
      vatAccount:
        patchMargin?.vatAccount !== undefined
          ? patchMargin.vatAccount
          : (current.marginScheme?.vatAccount ?? null),
      tradeInAccount:
        patchMargin?.tradeInAccount !== undefined
          ? patchMargin.tradeInAccount
          : current.marginScheme?.tradeInAccount,
    };
  }
  return parseAccountingProfileSerializerParams(merged);
}
