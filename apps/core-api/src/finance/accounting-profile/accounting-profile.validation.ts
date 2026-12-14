import { BadRequestException } from '@nestjs/common';
import {
  ACCOUNT_NUMBER_PATTERN,
  ACCOUNTING_ACCOUNT_NUMBER_INVALID,
} from '../revenue-group.rules.js';
import { assertChartAllowedForProfile } from './accounting-chart-catalog.js';
import {
  isDatevProfileCode,
  isRzlProfileCode,
} from './accounting-profile.codes.js';
import { isAccountingExportReleased } from './accounting-export-release.js';
import { isBmdProfileCode } from './bmd-profile.codes.js';
import {
  mergeAccountingProfileSerializerParams,
  parseMarginSchemeSerializerParams,
  type AccountingProfileSerializerParams,
  type AccountingProfileSerializerParamsInput,
} from './accounting-profile.serializer-params.js';
import {
  type AccountingMappingRule,
  normalizeAccountingMappingRules,
  normalizeAccountingTaxRate,
} from './accounting-profile.types.js';

export function normalizeOptionalString(
  value: string | undefined | null,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function requireStringField(
  value: unknown,
  field: string,
  index: number,
): string {
  if (typeof value !== 'string') {
    throw new BadRequestException(
      `mappingRules[${index}].${field} must be a string`,
    );
  }
  return value;
}

function assertMaxLength(
  field: string,
  value: string | null,
  maxLength: number,
): void {
  if (value !== null && value.length > maxLength) {
    throw new BadRequestException(
      `${field} must be at most ${maxLength} characters`,
    );
  }
}

function assertLedgerAccount(account: string, index: number): void {
  if (ACCOUNT_NUMBER_PATTERN.test(account)) return;
  throw new BadRequestException({
    code: ACCOUNTING_ACCOUNT_NUMBER_INVALID,
    message: `mappingRules[${index}].revenueAccount must be 1 to 9 digits`,
  });
}

function parseMappingRules(value: unknown): AccountingMappingRule[] {
  if (!Array.isArray(value)) {
    throw new BadRequestException('mappingRules must be an array');
  }

  const parsedRules: AccountingMappingRule[] = [];

  for (const [index, entry] of value.entries()) {
    if (typeof entry !== 'object' || entry === null) {
      throw new BadRequestException(`mappingRules[${index}] must be an object`);
    }

    const rule = entry as Record<string, unknown>;
    const taxTreatment = rule.taxTreatment;
    if (taxTreatment !== 'automatic' && taxTreatment !== 'manual_bu') {
      throw new BadRequestException(
        `mappingRules[${index}].taxTreatment must be automatic or manual_bu`,
      );
    }

    const taxMode = rule.taxMode;
    if (taxMode !== 'STANDARD' && taxMode !== 'MARGIN_SCHEME') {
      throw new BadRequestException(
        `mappingRules[${index}].taxMode must be STANDARD or MARGIN_SCHEME`,
      );
    }

    const revenueAccount = normalizeOptionalString(
      typeof rule.revenueAccount === 'string' ? rule.revenueAccount : null,
    );
    if (!revenueAccount) {
      continue;
    }
    assertLedgerAccount(revenueAccount, index);

    const buKey = normalizeOptionalString(
      typeof rule.buKey === 'string' ? rule.buKey : null,
    );
    if (taxTreatment === 'manual_bu' && !buKey) {
      throw new BadRequestException(
        `mappingRules[${index}].buKey is required for manual_bu tax treatment`,
      );
    }
    if (taxTreatment === 'automatic' && buKey) {
      throw new BadRequestException(
        `mappingRules[${index}] cannot set buKey when taxTreatment is automatic`,
      );
    }

    parsedRules.push({
      sourceCategoryKey: requireStringField(
        rule.sourceCategoryKey,
        'sourceCategoryKey',
        index,
      ),
      sourceCategoryLabel: requireStringField(
        rule.sourceCategoryLabel,
        'sourceCategoryLabel',
        index,
      ),
      taxMode,
      taxRate: normalizeAccountingTaxRate(
        requireStringField(rule.taxRate, 'taxRate', index),
      ),
      revenueAccount,
      taxTreatment,
      buKey: taxTreatment === 'manual_bu' ? buKey : null,
    });
  }

  return parsedRules;
}

export type AccountingProfilePatchInput = {
  profileCode?: string | null;
  formatVersion?: string | null;
  chart?: string | null;
  accountLength?: number | null;
  advisorNumber?: string | null;
  clientNumber?: string | null;
  fiscalYearStartMonth?: number | null;
  defaultDebtorAccount?: string | null;
  mappingRules?: AccountingMappingRule[];
  serializerParams?: AccountingProfileSerializerParamsInput;
  isEnabled?: boolean;
};

/** A patch after validation: serializer params are parsed and merged with the stored ones. */
export type ValidatedAccountingProfilePatch = Omit<
  AccountingProfilePatchInput,
  'serializerParams'
> & {
  serializerParams?: AccountingProfileSerializerParams;
};

export type AccountingProfileValidationContext = {
  countryIso: 'AT' | 'DE';
  currentProfileCode: string | null;
  currentChart: string | null;
  currentIsEnabled?: boolean;
  /** Stored serializer params: omitted fields of a patch keep these values. */
  currentSerializerParams?: unknown;
};

function resolveProfileCodeAfterPatch(
  patch: AccountingProfilePatchInput,
  context: AccountingProfileValidationContext,
): string | null {
  if (patch.profileCode !== undefined) {
    return normalizeOptionalString(patch.profileCode);
  }
  return context.currentProfileCode;
}

export function validateAccountingProfilePatch(
  patch: AccountingProfilePatchInput,
  context: AccountingProfileValidationContext,
): ValidatedAccountingProfilePatch {
  const countryIso = context.countryIso;
  const normalized: ValidatedAccountingProfilePatch = {};

  if (patch.profileCode !== undefined) {
    normalized.profileCode = normalizeOptionalString(patch.profileCode);
  }
  if (patch.formatVersion !== undefined) {
    normalized.formatVersion = normalizeOptionalString(patch.formatVersion);
  }
  if (patch.chart !== undefined) {
    normalized.chart = normalizeOptionalString(patch.chart);
  }
  if (patch.advisorNumber !== undefined) {
    normalized.advisorNumber = normalizeOptionalString(patch.advisorNumber);
  }
  if (patch.clientNumber !== undefined) {
    normalized.clientNumber = normalizeOptionalString(patch.clientNumber);
  }
  if (patch.defaultDebtorAccount !== undefined) {
    normalized.defaultDebtorAccount = normalizeOptionalString(
      patch.defaultDebtorAccount,
    );
  }

  if (patch.accountLength !== undefined) {
    if (
      patch.accountLength !== null &&
      (patch.accountLength < 1 || patch.accountLength > 8)
    ) {
      throw new BadRequestException(
        'accountLength must be between 1 and 8 when provided',
      );
    }
    normalized.accountLength = patch.accountLength;
  }

  if (patch.fiscalYearStartMonth !== undefined) {
    if (
      patch.fiscalYearStartMonth !== null &&
      (patch.fiscalYearStartMonth < 1 || patch.fiscalYearStartMonth > 12)
    ) {
      throw new BadRequestException(
        'fiscalYearStartMonth must be between 1 and 12 when provided',
      );
    }
    normalized.fiscalYearStartMonth = patch.fiscalYearStartMonth;
  }

  if (patch.mappingRules !== undefined) {
    normalized.mappingRules = normalizeAccountingMappingRules(
      parseMappingRules(patch.mappingRules),
    );
  }

  if (patch.serializerParams !== undefined) {
    // Validate the state the profile will hold after the save, not the raw patch alone.
    normalized.serializerParams = mergeAccountingProfileSerializerParams(
      context.currentSerializerParams,
      patch.serializerParams,
    );
  }

  const effectiveProfileCode = resolveProfileCodeAfterPatch(patch, context);
  // Only the DATEV export lifts the margin block. RZL and BMD never use the switch, so
  // checking the effective state stops an enabled switch from being kept on those
  // profiles and reactivating later. A patch that carries serializer params decides
  // the state itself, so an explicit null clears it. Otherwise the stored switch holds.
  const effectiveMargin =
    normalized.serializerParams !== undefined
      ? normalized.serializerParams.marginScheme
      : parseMarginSchemeSerializerParams(context.currentSerializerParams);
  if (
    effectiveMargin?.enabled &&
    (isRzlProfileCode(effectiveProfileCode) ||
      isBmdProfileCode(effectiveProfileCode))
  ) {
    throw new BadRequestException(
      'Disable the margin scheme before using the RZL or BMD profile',
    );
  }
  const effectiveChart =
    patch.chart !== undefined
      ? (normalized.chart ?? null)
      : context.currentChart;

  const chartChanged = effectiveChart !== context.currentChart;
  const profileCodeChanged =
    effectiveProfileCode !== context.currentProfileCode;
  if (chartChanged || profileCodeChanged) {
    assertChartAllowedForProfile(effectiveProfileCode, effectiveChart);
  }

  // A serializer switch never keeps the profile enabled: it must be enabled again.
  if (profileCodeChanged && patch.isEnabled === undefined) {
    normalized.isEnabled = false;
  }

  if (patch.isEnabled !== undefined) {
    if (patch.isEnabled) {
      // Enabling needs the release gate, and so does switching an enabled profile to
      // another serializer. Autosaves of an enabled profile on a released serializer
      // must still succeed, e.g. when only the firm number changes.
      const enabling = !context.currentIsEnabled;
      if (
        (enabling || profileCodeChanged) &&
        !isAccountingExportReleased(effectiveProfileCode)
      ) {
        throw new BadRequestException(
          'Accounting export profile cannot be enabled until its serializer is released for this environment.',
        );
      }
      if (isDatevProfileCode(effectiveProfileCode) && countryIso !== 'DE') {
        throw new BadRequestException(
          'DATEV export profile can only be enabled for DE legal entities',
        );
      }
      if (isRzlProfileCode(effectiveProfileCode) && countryIso !== 'AT') {
        throw new BadRequestException(
          'RZL export profile can only be enabled for AT legal entities',
        );
      }
      if (isBmdProfileCode(effectiveProfileCode) && countryIso !== 'AT') {
        throw new BadRequestException(
          'BMD export profile can only be enabled for AT legal entities',
        );
      }
    }
    normalized.isEnabled = patch.isEnabled;
  }

  assertMaxLength('profileCode', normalized.profileCode ?? null, 64);
  assertMaxLength('formatVersion', normalized.formatVersion ?? null, 64);
  assertMaxLength('chart', normalized.chart ?? null, 32);
  assertMaxLength('advisorNumber', normalized.advisorNumber ?? null, 32);
  assertMaxLength('clientNumber', normalized.clientNumber ?? null, 32);
  assertMaxLength(
    'defaultDebtorAccount',
    normalized.defaultDebtorAccount ?? null,
    16,
  );

  return normalized;
}
