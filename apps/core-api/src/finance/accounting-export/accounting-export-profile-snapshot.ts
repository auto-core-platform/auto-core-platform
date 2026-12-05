import type { LegalEntityAccountingProfile } from '@prisma/client';
import {
  parseAccountingProfileSerializerParams,
  serializeAccountingProfileSerializerParams,
} from '../accounting-profile/accounting-profile.serializer-params.js';
import {
  computeExportGapFields,
  exportGapLabel,
  exportGapProfileName,
} from '../accounting-profile/accounting-profile-export-gaps.js';
import type {
  AccountingExportBlocker,
  AccountingExportProfileSnapshot,
} from './accounting-export.types.js';

/** Export-only profile gaps (RZL, BMD). Global blockers: they are not tied to one document. */
export function buildProfileExportBlockers(
  profile: LegalEntityAccountingProfile,
): AccountingExportBlocker[] {
  const profileName = exportGapProfileName(profile.profile_code);
  if (!profileName) {
    return [];
  }
  return computeExportGapFields({
    profileCode: profile.profile_code,
    formatVersion: profile.format_version,
    chart: profile.chart,
    accountLength: profile.account_length,
    defaultDebtorAccount: profile.default_debtor_account,
    serializerParams: parseAccountingProfileSerializerParams(
      profile.serializer_params,
    ),
  }).map((field) => ({
    code: 'ACCOUNTING_MAPPING_INCOMPLETE' as const,
    message: `${profileName} export profile is incomplete: ${exportGapLabel(profileName, field)}.`,
  }));
}

export function toProfileSnapshot(
  profile: LegalEntityAccountingProfile,
): AccountingExportProfileSnapshot {
  return {
    version: profile.version,
    profileCode: profile.profile_code,
    formatVersion: profile.format_version,
    chart: profile.chart,
    accountLength: profile.account_length,
    advisorNumber: profile.advisor_number,
    clientNumber: profile.client_number,
    fiscalYearStartMonth: profile.fiscal_year_start_month,
    defaultDebtorAccount: profile.default_debtor_account,
    serializerParams: serializeAccountingProfileSerializerParams(
      parseAccountingProfileSerializerParams(profile.serializer_params),
    ),
    isEnabled: profile.is_enabled,
  };
}
