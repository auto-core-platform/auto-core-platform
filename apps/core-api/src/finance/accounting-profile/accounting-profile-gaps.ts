import type { LegalEntityAccountingProfile } from '@prisma/client';
import { isAccountingExportReleased } from './accounting-export-release.js';
import { computeExportGapFields } from './accounting-profile-export-gaps.js';
import {
  buildRequiredSourceCategories,
  computeAccountingProfileReadiness,
} from './accounting-profile-readiness.js';
import { parseAccountingProfileSerializerParams } from './accounting-profile.serializer-params.js';
import { normalizeAccountingMappingRules } from './accounting-profile.types.js';

export const ACCOUNTING_PROFILE_GAP_CODES = [
  'PROFILE_MISSING',
  'INACTIVE',
  'SERIALIZER_NOT_RELEASED',
  'MISSING_FIELD',
  'MISSING_SOURCE_MAPPINGS',
] as const;

export type AccountingProfileGapCode =
  (typeof ACCOUNTING_PROFILE_GAP_CODES)[number];

export type AccountingProfileGap = {
  code: AccountingProfileGapCode;
  /** Set for MISSING_FIELD: the profile field key, as in `export_missing_fields`. */
  field?: string;
  /** Set for MISSING_SOURCE_MAPPINGS: number of source categories without revenue account. */
  count?: number;
};

type GapProfile = Pick<
  LegalEntityAccountingProfile,
  | 'profile_code'
  | 'is_enabled'
  | 'format_version'
  | 'chart'
  | 'account_length'
  | 'advisor_number'
  | 'client_number'
  | 'default_debtor_account'
  | 'serializer_params'
  | 'mapping_rules'
>;

/**
 * Every reason the profile cannot produce an export. Same inputs as the
 * settings panel (`mapping_readiness` and `export_missing_fields`), so both
 * screens name the same gaps.
 */
export function computeAccountingProfileGaps(
  profile: GapProfile | null,
  countryIso: 'AT' | 'DE',
  revenueGroups: {
    id: number;
    name: string;
    tax_rate: { toString(): string };
    account_number: string;
  }[],
): AccountingProfileGap[] {
  if (!profile) {
    return [{ code: 'PROFILE_MISSING' }];
  }
  const gaps: AccountingProfileGap[] = [];
  if (!profile.is_enabled) {
    gaps.push({ code: 'INACTIVE' });
  }
  if (!isAccountingExportReleased(profile.profile_code)) {
    gaps.push({ code: 'SERIALIZER_NOT_RELEASED' });
  }

  const mappingRules = Array.isArray(profile.mapping_rules)
    ? normalizeAccountingMappingRules(profile.mapping_rules as never)
    : [];
  const readiness = computeAccountingProfileReadiness({
    countryIso,
    profileCode: profile.profile_code,
    advisorNumber: profile.advisor_number,
    clientNumber: profile.client_number,
    accountLength: profile.account_length,
    defaultDebtorAccount: profile.default_debtor_account,
    mappingRules,
    requiredSourceCategories: buildRequiredSourceCategories(revenueGroups),
  });
  const exportFields = computeExportGapFields({
    profileCode: profile.profile_code,
    formatVersion: profile.format_version,
    chart: profile.chart,
    accountLength: profile.account_length,
    defaultDebtorAccount: profile.default_debtor_account,
    serializerParams: parseAccountingProfileSerializerParams(
      profile.serializer_params,
    ),
  });

  const fields = new Set<string>();
  for (const field of [...readiness.missingFields, ...exportFields]) {
    if (field !== 'mapping_rules') {
      fields.add(field);
    }
  }
  for (const field of fields) {
    gaps.push({ code: 'MISSING_FIELD', field });
  }
  if (readiness.unmappedCategories.length > 0) {
    gaps.push({
      code: 'MISSING_SOURCE_MAPPINGS',
      count: readiness.unmappedCategories.length,
    });
  }
  return gaps;
}
