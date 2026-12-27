import type { LegalEntityAccountingProfile } from '@prisma/client';
import {
  buildOptionalSourceCategories,
  buildRequiredSourceCategories,
  type CoreCategoryNeeds,
  computeAccountingProfileReadiness,
} from './accounting-profile-readiness.js';
import {
  buildIssuanceCategories,
  findUnmappedTaxRates,
} from './accounting-profile-issuance.js';
import { isAccountingExportReleased } from './accounting-export-release.js';
import { computeExportGapFields } from './accounting-profile-export-gaps.js';
import { isDatevProfileCode } from './accounting-profile.codes.js';
import {
  parseAccountingProfileSerializerParams,
  resolveDatevPurchaseTaxKeys,
} from './accounting-profile.serializer-params.js';
import {
  type AccountingMappingRule,
  type SourceCategoryDefinition,
  normalizeAccountingMappingRules,
} from './accounting-profile.types.js';

export type AccountingProfileResponse = {
  id: string;
  tenant_id: string;
  legal_entity_id: string;
  version: number;
  is_enabled: boolean;
  profile_code: string | null;
  format_version: string | null;
  chart: string | null;
  account_length: number | null;
  advisor_number: string | null;
  client_number: string | null;
  fiscal_year_start_month: number | null;
  default_debtor_account: string | null;
  serializer_params: unknown;
  serializer_released: boolean;
  export_missing_fields: string[];
  mapping_rules: AccountingMappingRule[];
  required_source_categories: SourceCategoryDefinition[];
  optional_source_categories: SourceCategoryDefinition[];
  mapping_readiness: {
    is_ready: boolean;
    missing_fields: string[];
    unmapped_categories: string[];
  };
  issuance_unmapped_tax_rates: string[];
};

function parseMappingRules(value: unknown): AccountingMappingRule[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return normalizeAccountingMappingRules(value as AccountingMappingRule[]);
}

export function toAccountingProfileResponse(
  profile: LegalEntityAccountingProfile,
  countryIso: 'AT' | 'DE',
  revenueGroups: {
    id: number;
    name: string;
    tax_rate: { toString(): string };
    account_number: string;
  }[],
  defaultRevenueGroupIds: readonly number[] = [],
  core?: CoreCategoryNeeds,
): AccountingProfileResponse {
  const mappingRules = parseMappingRules(profile.mapping_rules);
  const requiredSourceCategories = buildRequiredSourceCategories(
    revenueGroups,
    core,
  );
  const readiness = computeAccountingProfileReadiness({
    countryIso,
    profileCode: profile.profile_code,
    advisorNumber: profile.advisor_number,
    clientNumber: profile.client_number,
    accountLength: profile.account_length,
    defaultDebtorAccount: profile.default_debtor_account,
    mappingRules,
    requiredSourceCategories,
  });
  const parsedParams = parseAccountingProfileSerializerParams(
    profile.serializer_params,
  );
  const serializerParams =
    countryIso === 'DE' && isDatevProfileCode(profile.profile_code)
      ? {
          ...parsedParams,
          datev: {
            ...parsedParams.datev,
            purchaseTaxKeys: resolveDatevPurchaseTaxKeys(parsedParams),
          },
        }
      : parsedParams;
  const exportMissingFields = computeExportGapFields({
    profileCode: profile.profile_code,
    formatVersion: profile.format_version,
    chart: profile.chart,
    accountLength: profile.account_length,
    defaultDebtorAccount: profile.default_debtor_account,
    serializerParams,
  });

  return {
    id: profile.id,
    tenant_id: profile.tenant_id,
    legal_entity_id: profile.legal_entity_id,
    version: profile.version,
    is_enabled: profile.is_enabled,
    profile_code: profile.profile_code,
    format_version: profile.format_version,
    chart: profile.chart,
    account_length: profile.account_length,
    advisor_number: profile.advisor_number,
    client_number: profile.client_number,
    fiscal_year_start_month: profile.fiscal_year_start_month,
    default_debtor_account: profile.default_debtor_account,
    serializer_params: serializerParams,
    serializer_released: isAccountingExportReleased(profile.profile_code),
    export_missing_fields: exportMissingFields,
    mapping_rules: mappingRules,
    required_source_categories: requiredSourceCategories,
    optional_source_categories: buildOptionalSourceCategories(
      countryIso,
      requiredSourceCategories,
      defaultRevenueGroupIds,
    ),
    mapping_readiness: {
      is_ready: readiness.isReady,
      missing_fields: readiness.missingFields,
      unmapped_categories: readiness.unmappedCategories,
    },
    issuance_unmapped_tax_rates: findUnmappedTaxRates(
      profile,
      countryIso,
      buildIssuanceCategories(
        countryIso,
        revenueGroups,
        [...new Set(defaultRevenueGroupIds)],
        core ?? { countryIso, hasCoreParts: false },
      ),
    ),
  };
}
