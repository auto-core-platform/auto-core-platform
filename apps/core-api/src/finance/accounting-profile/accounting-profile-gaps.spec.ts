import { describe, expect, it } from 'vitest';
import type { LegalEntityAccountingProfile } from '@prisma/client';
import {
  computeAccountingProfileGaps,
  type AccountingProfileGap,
} from './accounting-profile-gaps.js';
import { toAccountingProfileResponse } from './accounting-profile.mapper.js';

const revenueGroups = [
  { id: 1, name: 'Werkstatt', tax_rate: '20', account_number: '4000' },
  { id: 2, name: 'Teile', tax_rate: '20', account_number: '4010' },
];

const baseProfile: LegalEntityAccountingProfile = {
  id: 'profile-1',
  tenant_id: 'tenant-1',
  legal_entity_id: 'entity-1',
  version: 1,
  fiscal_year_start_month: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  profile_code: 'ACP-RZL-AT-EUR-1',
  is_enabled: false,
  format_version: null,
  chart: null,
  account_length: 5,
  advisor_number: null,
  client_number: null,
  default_debtor_account: '20000',
  serializer_params: {},
  mapping_rules: [],
};

describe('computeAccountingProfileGaps', () => {
  it('reports a missing profile as the only gap', () => {
    expect(computeAccountingProfileGaps(null, 'AT', revenueGroups)).toEqual([
      { code: 'profileMissing' },
    ]);
  });

  it('lists inactive profile, missing fields and unmapped categories', () => {
    const gaps = computeAccountingProfileGaps(baseProfile, 'AT', revenueGroups);

    expect(gaps).toContainEqual({ code: 'inactive' });
    expect(gaps).toContainEqual({ code: 'missingField', field: 'chart' });
    expect(gaps).toContainEqual({
      code: 'missingField',
      field: 'firm_number',
    });
    expect(gaps).toContainEqual({
      code: 'missingSourceMappings',
      count: 5,
    });
    expect(gaps.filter((gap) => gap.field === 'mapping_rules')).toEqual([]);
  });

  it('lists a shared field only once', () => {
    const gaps = computeAccountingProfileGaps(
      { ...baseProfile, account_length: null },
      'AT',
      revenueGroups,
    );

    expect(gaps.filter((gap) => gap.field === 'account_length')).toHaveLength(
      1,
    );
  });
});

// What the settings panel shows comes from the mapper DTO. Rebuild the gap
// list from it and require the readiness gaps to match.
function gapsFromPanelDto(
  dto: ReturnType<typeof toAccountingProfileResponse>,
): AccountingProfileGap[] {
  const gaps: AccountingProfileGap[] = [];
  if (!dto.is_enabled) gaps.push({ code: 'inactive' });
  if (!dto.serializer_released) gaps.push({ code: 'serializerNotReleased' });
  const fields = new Set([
    ...dto.mapping_readiness.missing_fields.filter(
      (field) => field !== 'mapping_rules',
    ),
    ...dto.export_missing_fields,
  ]);
  for (const field of fields) gaps.push({ code: 'missingField', field });
  if (dto.mapping_readiness.unmapped_categories.length > 0) {
    gaps.push({
      code: 'missingSourceMappings',
      count: dto.mapping_readiness.unmapped_categories.length,
    });
  }
  return gaps;
}

describe('readiness gaps equal the settings panel gaps', () => {
  const cases: [string, 'AT' | 'DE', Partial<typeof baseProfile>][] = [
    ['RZL inactive, unmapped', 'AT', {}],
    ['RZL enabled, missing chart only', 'AT', { is_enabled: true }],
    [
      'DATEV without advisor and client number',
      'DE',
      { profile_code: 'ACP-DATEV-DE-EUR-1', is_enabled: true },
    ],
    [
      'BMD inactive, unmapped',
      'AT',
      { profile_code: 'ACP-BMD-AT-EUR-1', account_length: null },
    ],
  ];

  it.each(cases)('%s', (_label, country, patch) => {
    const profile = { ...baseProfile, ...patch };
    const dto = toAccountingProfileResponse(profile, country, revenueGroups);

    expect(
      computeAccountingProfileGaps(profile, country, revenueGroups),
    ).toEqual(gapsFromPanelDto(dto));
  });
});
