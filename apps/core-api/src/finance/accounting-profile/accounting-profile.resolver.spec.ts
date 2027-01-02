import { describe, expect, it } from 'vitest';
import type { LegalEntityAccountingProfile } from '@prisma/client';
import { resolveAccountingAllocation } from './accounting-profile.resolver.js';

const baseProfile = (
  overrides: Partial<LegalEntityAccountingProfile> = {},
): LegalEntityAccountingProfile => ({
  id: 'profile-1',
  tenant_id: 'tenant-1',
  legal_entity_id: 'entity-1',
  version: 1,
  is_enabled: false,
  profile_code: 'ACP-DATEV-DE-EUR-1',
  format_version: 'EXTF-700-Buchungsstapel-13',
  chart: null,
  account_length: 4,
  advisor_number: '12345',
  client_number: '1',
  fiscal_year_start_month: 1,
  default_debtor_account: '10000',
  serializer_params: {},
  mapping_rules: [
    {
      sourceCategoryKey: 'revenue_group:1',
      sourceCategoryLabel: 'Parts',
      taxMode: 'STANDARD',
      taxRate: '20.00',
      revenueAccount: '4000',
      taxTreatment: 'automatic',
      buKey: null,
    },
  ],
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

describe('accounting-profile.resolver', () => {
  it('resolves a mapped revenue group allocation', () => {
    const allocation = resolveAccountingAllocation(baseProfile(), 'DE', {
      sourceCategoryKey: 'revenue_group:1',
      sourceCategoryLabel: 'Parts',
      taxMode: 'STANDARD',
      taxRate: '20.00',
      revenueGroupId: 1,
    });

    expect(allocation).toEqual({
      profileCode: 'ACP-DATEV-DE-EUR-1',
      profileVersion: 1,
      sourceCategoryKey: 'revenue_group:1',
      sourceCategoryLabel: 'Parts',
      revenueAccount: '4000',
      debtorAccount: '10000',
      taxMode: 'STANDARD',
      taxRate: '20.00',
      taxTreatment: 'automatic',
      buKey: null,
      countryIso: 'DE',
      currency: 'EUR',
    });
  });

  it('returns null when mapping is missing', () => {
    const allocation = resolveAccountingAllocation(baseProfile(), 'DE', {
      sourceCategoryKey: 'labor',
      sourceCategoryLabel: 'Labor',
      taxMode: 'STANDARD',
      taxRate: '20.00',
    });

    expect(allocation).toBeNull();
  });

  it.each(['20', '20.0', '20.00'])(
    'matches the stored 20.00 rule for tax rate %s',
    (taxRate) => {
      const allocation = resolveAccountingAllocation(baseProfile(), 'DE', {
        sourceCategoryKey: 'revenue_group:1',
        sourceCategoryLabel: 'Parts',
        taxMode: 'STANDARD',
        taxRate,
        revenueGroupId: 1,
      });

      expect(allocation?.revenueAccount).toBe('4000');
      expect(allocation?.taxRate).toBe('20.00');
    },
  );

  it('matches a rule stored as "20" against an invoice rate of 20.00', () => {
    const allocation = resolveAccountingAllocation(
      baseProfile({
        mapping_rules: [
          {
            sourceCategoryKey: 'revenue_group:1',
            sourceCategoryLabel: 'Parts',
            taxMode: 'STANDARD',
            taxRate: '20',
            revenueAccount: '4000',
            taxTreatment: 'automatic',
            buKey: null,
          },
        ],
      }),
      'DE',
      {
        sourceCategoryKey: 'revenue_group:1',
        sourceCategoryLabel: 'Parts',
        taxMode: 'STANDARD',
        taxRate: '20.00',
        revenueGroupId: 1,
      },
    );

    expect(allocation?.revenueAccount).toBe('4000');
  });

  it('prefers the last of duplicate rules that differ only in tax-rate text', () => {
    const rule = (taxRate: string, revenueAccount: string) => ({
      sourceCategoryKey: 'revenue_group:1',
      sourceCategoryLabel: 'Parts',
      taxMode: 'STANDARD' as const,
      taxRate,
      revenueAccount,
      taxTreatment: 'automatic' as const,
      buKey: null,
    });
    const allocation = resolveAccountingAllocation(
      baseProfile({
        mapping_rules: [rule('20', '4000'), rule('20.00', '4100')],
      }),
      'DE',
      {
        sourceCategoryKey: 'revenue_group:1',
        sourceCategoryLabel: 'Parts',
        taxMode: 'STANDARD',
        taxRate: '20.00',
        revenueGroupId: 1,
      },
    );

    expect(allocation?.revenueAccount).toBe('4100');
  });
});
