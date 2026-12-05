import { type Prisma } from '@prisma/client';
import { serializeAccountingProfileSerializerParams } from './accounting-profile.serializer-params.js';
import type {
  AccountingProfilePatchInput,
  ValidatedAccountingProfilePatch,
} from './accounting-profile.validation.js';
import type { UpdateAccountingProfileDto } from './dto/accounting-profile.dto.js';

export function buildAccountingProfileUpdateData(
  patch: ValidatedAccountingProfilePatch,
): Prisma.LegalEntityAccountingProfileUpdateManyMutationInput {
  const updateData: Prisma.LegalEntityAccountingProfileUpdateManyMutationInput =
    {
      version: { increment: 1 },
    };

  if (patch.profileCode !== undefined) {
    updateData.profile_code = patch.profileCode;
  }
  if (patch.formatVersion !== undefined) {
    updateData.format_version = patch.formatVersion;
  }
  if (patch.chart !== undefined) {
    updateData.chart = patch.chart;
  }
  if (patch.accountLength !== undefined) {
    updateData.account_length = patch.accountLength;
  }
  if (patch.advisorNumber !== undefined) {
    updateData.advisor_number = patch.advisorNumber;
  }
  if (patch.clientNumber !== undefined) {
    updateData.client_number = patch.clientNumber;
  }
  if (patch.fiscalYearStartMonth !== undefined) {
    updateData.fiscal_year_start_month = patch.fiscalYearStartMonth;
  }
  if (patch.defaultDebtorAccount !== undefined) {
    updateData.default_debtor_account = patch.defaultDebtorAccount;
  }
  if (patch.mappingRules !== undefined) {
    updateData.mapping_rules = patch.mappingRules;
  }
  if (patch.serializerParams !== undefined) {
    // Already merged with the stored params by validateAccountingProfilePatch.
    updateData.serializer_params = serializeAccountingProfileSerializerParams(
      patch.serializerParams,
    ) as Prisma.InputJsonValue;
  }
  if (patch.isEnabled !== undefined) {
    updateData.is_enabled = patch.isEnabled;
  }
  return updateData;
}

export function toProfilePatchInput(
  dto: UpdateAccountingProfileDto,
): AccountingProfilePatchInput {
  return {
    profileCode: dto.profileCode,
    formatVersion: dto.formatVersion,
    chart: dto.chart,
    accountLength: dto.accountLength,
    advisorNumber: dto.advisorNumber,
    clientNumber: dto.clientNumber,
    fiscalYearStartMonth: dto.fiscalYearStartMonth,
    defaultDebtorAccount: dto.defaultDebtorAccount,
    mappingRules: dto.mappingRules,
    serializerParams: dto.serializerParams,
    isEnabled: dto.isEnabled,
  };
}
