import { Prisma } from '@prisma/client';
import {
  DEFAULT_AT_PROFILE_CODE,
  DEFAULT_DE_PROFILE_CODE,
} from './accounting-profile.codes.js';
import {
  buildOptionalSourceCategories,
  buildRequiredSourceCategories,
  computeAccountingProfileReadiness,
} from './accounting-profile-readiness.js';
import type { AccountingMappingRule } from './accounting-profile.types.js';

const baseRule = (
  overrides: Partial<AccountingMappingRule> = {},
): AccountingMappingRule => ({
  sourceCategoryKey: 'revenue_group:1',
  sourceCategoryLabel: 'Parts',
  taxMode: 'STANDARD',
  taxRate: '20.00',
  revenueAccount: '4000',
  taxTreatment: 'automatic',
  buKey: null,
  ...overrides,
});

describe('accounting-profile-readiness', () => {
  it('marks a fully mapped profile as ready', () => {
    const readiness = computeAccountingProfileReadiness({
      countryIso: 'DE',
      profileCode: DEFAULT_DE_PROFILE_CODE,
      advisorNumber: '12345',
      clientNumber: '1',
      accountLength: 4,
      defaultDebtorAccount: '10000',
      mappingRules: [
        baseRule(),
        baseRule({
          sourceCategoryKey: 'labor',
          sourceCategoryLabel: 'Labor',
        }),
        baseRule({
          sourceCategoryKey: 'manual_line',
          sourceCategoryLabel: 'Manual',
        }),
        baseRule({
          sourceCategoryKey: 'vehicle_margin',
          sourceCategoryLabel: 'Margin',
          taxMode: 'MARGIN_SCHEME',
          taxRate: '0.00',
        }),
      ],
      requiredSourceCategories: [
        {
          key: 'revenue_group:1',
          label: 'Parts',
          taxMode: 'STANDARD',
          taxRate: '20.00',
        },
        {
          key: 'labor',
          label: 'Labor',
          taxMode: 'STANDARD',
          taxRate: '20.00',
        },
        {
          key: 'manual_line',
          label: 'Manual',
          taxMode: 'STANDARD',
          taxRate: '20.00',
        },
        {
          key: 'vehicle_margin',
          label: 'Margin',
          taxMode: 'MARGIN_SCHEME',
          taxRate: '0.00',
        },
      ],
    });

    expect(readiness.isReady).toBe(true);
    expect(readiness.missingFields).toEqual([]);
    expect(readiness.unmappedCategories).toEqual([]);
  });

  it('reports missing profile fields and unmapped categories', () => {
    const readiness = computeAccountingProfileReadiness({
      countryIso: 'DE',
      profileCode: DEFAULT_DE_PROFILE_CODE,
      advisorNumber: null,
      clientNumber: null,
      accountLength: null,
      defaultDebtorAccount: null,
      mappingRules: [],
      requiredSourceCategories: [
        {
          key: 'labor',
          label: 'Labor',
          taxMode: 'STANDARD',
          taxRate: '20.00',
        },
      ],
    });

    expect(readiness.isReady).toBe(false);
    expect(readiness.missingFields).toEqual([
      'advisor_number',
      'client_number',
      'account_length',
      'default_debtor_account',
      'mapping_rules',
    ]);
    expect(readiness.unmappedCategories).toEqual(['labor']);
  });

  it('requires manual_bu rules to include a BU key', () => {
    const readiness = computeAccountingProfileReadiness({
      countryIso: 'DE',
      profileCode: DEFAULT_DE_PROFILE_CODE,
      advisorNumber: '12345',
      clientNumber: '1',
      accountLength: 4,
      defaultDebtorAccount: '10000',
      mappingRules: [
        baseRule({
          sourceCategoryKey: 'labor',
          sourceCategoryLabel: 'Labor',
          taxTreatment: 'manual_bu',
          buKey: null,
        }),
      ],
      requiredSourceCategories: [
        {
          key: 'labor',
          label: 'Labor',
          taxMode: 'STANDARD',
          taxRate: '20.00',
        },
      ],
    });

    expect(readiness.isReady).toBe(false);
    expect(readiness.unmappedCategories).toEqual(['labor']);
  });

  it('does not require DATEV advisor numbers for RZL profiles', () => {
    const readiness = computeAccountingProfileReadiness({
      countryIso: 'AT',
      profileCode: DEFAULT_AT_PROFILE_CODE,
      advisorNumber: null,
      clientNumber: null,
      accountLength: 4,
      defaultDebtorAccount: '20000',
      mappingRules: [
        baseRule({
          sourceCategoryKey: 'labor',
          sourceCategoryLabel: 'Labor',
        }),
      ],
      requiredSourceCategories: [
        {
          key: 'labor',
          label: 'Labor',
          taxMode: 'STANDARD',
          taxRate: '20.00',
        },
      ],
    });

    expect(readiness.missingFields).not.toContain('advisor_number');
    expect(readiness.isReady).toBe(true);
  });

  it('treats seeded 20.00 rules as mapping Decimal 20 revenue groups', () => {
    const requiredSourceCategories = buildRequiredSourceCategories([
      {
        id: 1,
        name: 'Parts',
        tax_rate: new Prisma.Decimal('20'),
        account_number: '4000',
      },
    ]);
    expect(requiredSourceCategories[0]?.taxRate).toBe('20.00');

    const readiness = computeAccountingProfileReadiness({
      countryIso: 'DE',
      profileCode: DEFAULT_DE_PROFILE_CODE,
      advisorNumber: '12345',
      clientNumber: '1',
      accountLength: 4,
      defaultDebtorAccount: '10000',
      mappingRules: [
        baseRule({ taxRate: '20.00' }),
        baseRule({ sourceCategoryKey: 'labor', taxRate: '20.0' }),
        baseRule({ sourceCategoryKey: 'manual_line', taxRate: '20' }),
        baseRule({
          sourceCategoryKey: 'vehicle_margin',
          taxMode: 'MARGIN_SCHEME',
          taxRate: '0',
        }),
      ],
      requiredSourceCategories,
    });

    expect(readiness.unmappedCategories).toEqual([]);
    expect(readiness.isReady).toBe(true);
  });
});

describe('buildOptionalSourceCategories', () => {
  const group = {
    id: 1,
    name: 'Teile',
    tax_rate: new Prisma.Decimal('20'),
    account_number: '4000',
  };

  it('offers the other AT rates for labor and manual lines, never the required one', () => {
    const required = buildRequiredSourceCategories([group]);
    const optional = buildOptionalSourceCategories('AT', required);

    expect(
      optional.map((category) => `${category.key}:${category.taxRate}`),
    ).toEqual([
      'labor:13.00',
      'labor:10.00',
      'labor:0.00',
      'manual_line:13.00',
      'manual_line:10.00',
      'manual_line:0.00',
    ]);
  });

  it('offers the DE rates and keeps optional rows out of the readiness check', () => {
    const required = buildRequiredSourceCategories([
      { ...group, tax_rate: new Prisma.Decimal('19') },
    ]);
    const optional = buildOptionalSourceCategories('DE', required);

    expect(optional.map((category) => category.taxRate)).toEqual([
      '7.00',
      '0.00',
      '7.00',
      '0.00',
    ]);
    expect(required.some((category) => category.taxRate === '7.00')).toBe(
      false,
    );
  });
});
