import { BadRequestException } from '@nestjs/common';
import type { LegalEntityAccountingProfile } from '@prisma/client';
import {
  buildRequiredSourceCategories,
  computeAccountingProfileReadiness,
} from './accounting-profile-readiness.js';
import {
  computeExportGapFields,
  exportGapProfileName,
} from './accounting-profile-export-gaps.js';
import { parseAccountingProfileSerializerParams } from './accounting-profile.serializer-params.js';
import type { AccountingMappingRule } from './accounting-profile.types.js';
import type { ValidatedAccountingProfilePatch } from './accounting-profile.validation.js';

function parseStoredMappingRules(value: unknown): AccountingMappingRule[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value as AccountingMappingRule[];
}

export function assertProfileReadyForEnablement(
  existing: LegalEntityAccountingProfile,
  patch: ValidatedAccountingProfilePatch,
  countryIso: 'AT' | 'DE',
  revenueGroups: {
    id: number;
    name: string;
    tax_rate: { toString(): string };
    account_number: string;
  }[],
): void {
  const mergedMappingRules =
    patch.mappingRules ?? parseStoredMappingRules(existing.mapping_rules);
  const mergedProfileCode =
    patch.profileCode !== undefined ? patch.profileCode : existing.profile_code;

  const readiness = computeAccountingProfileReadiness({
    countryIso,
    profileCode: mergedProfileCode,
    advisorNumber:
      patch.advisorNumber !== undefined
        ? patch.advisorNumber
        : existing.advisor_number,
    clientNumber:
      patch.clientNumber !== undefined
        ? patch.clientNumber
        : existing.client_number,
    accountLength:
      patch.accountLength !== undefined
        ? patch.accountLength
        : existing.account_length,
    defaultDebtorAccount:
      patch.defaultDebtorAccount !== undefined
        ? patch.defaultDebtorAccount
        : existing.default_debtor_account,
    mappingRules: mergedMappingRules,
    requiredSourceCategories: buildRequiredSourceCategories(revenueGroups),
  });

  if (!readiness.isReady) {
    const label = exportGapProfileName(mergedProfileCode) ?? 'DATEV';
    throw new BadRequestException(
      `Accounting profile mapping must be complete before enabling ${label} export`,
    );
  }

  assertExportConfigComplete(existing, patch, mergedProfileCode);
}

function assertExportConfigComplete(
  existing: LegalEntityAccountingProfile,
  patch: ValidatedAccountingProfilePatch,
  mergedProfileCode: LegalEntityAccountingProfile['profile_code'],
): void {
  const exportGapProfile = exportGapProfileName(mergedProfileCode);
  if (exportGapProfile) {
    const missingFields = computeExportGapFields({
      profileCode: mergedProfileCode,
      formatVersion:
        patch.formatVersion !== undefined
          ? patch.formatVersion
          : existing.format_version,
      chart: patch.chart !== undefined ? patch.chart : existing.chart,
      accountLength:
        patch.accountLength !== undefined
          ? patch.accountLength
          : existing.account_length,
      defaultDebtorAccount:
        patch.defaultDebtorAccount !== undefined
          ? patch.defaultDebtorAccount
          : existing.default_debtor_account,
      serializerParams:
        patch.serializerParams ??
        parseAccountingProfileSerializerParams(existing.serializer_params),
    });
    if (missingFields.length > 0) {
      throw new BadRequestException(
        `${exportGapProfile} export configuration is incomplete: ${missingFields.join(', ')}`,
      );
    }
  }
}
