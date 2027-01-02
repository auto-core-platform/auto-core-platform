import { describe, expect, it } from 'vitest';
import type { LegalEntityAccountingProfile } from '@prisma/client';
import { toAccountingProfileResponse } from './accounting-profile.mapper.js';

const rule = (sourceCategoryKey: string, taxRate: string) => ({
  sourceCategoryKey,
  sourceCategoryLabel: sourceCategoryKey,
  taxMode: 'STANDARD',
  taxRate,
  revenueAccount: '4000',
  taxTreatment: 'automatic',
  buKey: null,
});

function profileMapping(
  rates: string[],
  debtorAccount: string | null = '20000',
): LegalEntityAccountingProfile {
  return {
    id: 'profile-1',
    tenant_id: 'tenant-1',
    legal_entity_id: 'entity-1',
    version: 1,
    is_enabled: false,
    profile_code: null,
    format_version: null,
    chart: null,
    account_length: 4,
    advisor_number: null,
    client_number: null,
    fiscal_year_start_month: null,
    default_debtor_account: debtorAccount,
    serializer_params: {},
    mapping_rules: [
      ...rates.flatMap((rate) => [
        rule('labor', rate),
        rule('manual_line', rate),
      ]),
      { ...rule('vehicle_margin', '0.00'), taxMode: 'MARGIN_SCHEME' },
    ],
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}

const unmapped = (
  profile: LegalEntityAccountingProfile,
  country: 'AT' | 'DE',
) =>
  toAccountingProfileResponse(profile, country, []).issuance_unmapped_tax_rates;

describe('accounting profile issuance_unmapped_tax_rates (AUT-3399)', () => {
  it('names the other Austrian rates when only 20 % is mapped', () => {
    expect(unmapped(profileMapping(['20.00']), 'AT')).toEqual([
      '13.00',
      '10.00',
      '0.00',
    ]);
  });

  it('names the German rates when only 20 % is mapped', () => {
    expect(unmapped(profileMapping(['20.00']), 'DE')).toEqual([
      '19.00',
      '7.00',
      '0.00',
    ]);
  });

  it('is empty once every rate of the country has an account', () => {
    expect(
      unmapped(profileMapping(['20.00', '13.00', '10.00', '0.00']), 'AT'),
    ).toEqual([]);
  });

  it('lists every rate while the debtor account is missing', () => {
    expect(unmapped(profileMapping(['19.00', '7.00', '0.00'], null), 'DE')).toContain(
      '19.00',
    );
  });
});
