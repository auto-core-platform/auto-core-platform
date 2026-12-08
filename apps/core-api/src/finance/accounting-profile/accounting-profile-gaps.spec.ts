import { computeAccountingProfileGaps } from './accounting-profile-gaps.js';

const revenueGroups = [
  { id: 1, name: 'Werkstatt', tax_rate: '20', account_number: '4000' },
  { id: 2, name: 'Teile', tax_rate: '20', account_number: '4010' },
];

const baseProfile = {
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
      { code: 'PROFILE_MISSING' },
    ]);
  });

  it('lists inactive profile, missing fields and unmapped categories', () => {
    const gaps = computeAccountingProfileGaps(baseProfile, 'AT', revenueGroups);

    expect(gaps).toContainEqual({ code: 'INACTIVE' });
    expect(gaps).toContainEqual({ code: 'MISSING_FIELD', field: 'chart' });
    expect(gaps).toContainEqual({
      code: 'MISSING_FIELD',
      field: 'firm_number',
    });
    expect(gaps).toContainEqual({
      code: 'MISSING_SOURCE_MAPPINGS',
      count: expect.any(Number),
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
