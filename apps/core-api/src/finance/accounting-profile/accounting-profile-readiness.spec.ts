import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  DEFAULT_AT_PROFILE_CODE,
  DEFAULT_DE_PROFILE_CODE,
} from './accounting-profile.codes.js';
import {
  buildOptionalSourceCategories,
  loadCoreCategoryNeeds,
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
  const group = (id: number, rate: string) => ({
    id,
    name: `Gruppe ${id}`,
    tax_rate: new Prisma.Decimal(rate),
    account_number: '4000',
  });
  const keyed = (categories: { key: string; taxRate: string }[]): string[] =>
    categories.map((c) => `${c.key}:${c.taxRate}`);

  it.each([
    ['AT', '20', ['13.00', '10.00', '0.00']],
    ['DE', '19', ['7.00', '0.00']],
  ] as const)(
    'offers the other %s rates for labor and manual lines, never the required one',
    (country, normalRate, others) => {
      const required = buildRequiredSourceCategories([group(1, normalRate)]);
      const optional = buildOptionalSourceCategories(country, required);

      // The core categories (AUT-644) are offered too; they have their own test below.
      const free = keyed(optional).filter(
        (entry) => !/^(core_|altteil_)/.test(entry),
      );
      expect(free).toEqual([
        ...others.map((rate) => `labor:${rate}`),
        ...others.map((rate) => `manual_line:${rate}`),
        // AUT-3330: one revenue account per tax-free case.
        'tax_case:IC_SUPPLY:0.00',
        'tax_case:REVERSE_CHARGE:0.00',
        'tax_case:EXPORT:0.00',
        'tax_case:THIRD_COUNTRY_SERVICE:0.00',
      ]);
    },
  );

  it('also offers the other rates for the default revenue group of free lines', () => {
    const required = buildRequiredSourceCategories([
      group(1, '20'),
      group(2, '20'),
    ]);
    const optional = buildOptionalSourceCategories('AT', required, [2]);

    expect(
      keyed(optional).filter((entry) => entry.startsWith('revenue_group:')),
    ).toEqual([
      'revenue_group:2:13.00',
      'revenue_group:2:10.00',
      'revenue_group:2:0.00',
    ]);
  });
});

describe('AUT-644 core categories', () => {
  const coreKeys = (countryIso: 'AT' | 'DE', hasCoreParts: boolean) =>
    buildRequiredSourceCategories([], { countryIso, hasCoreParts })
      .map((category) => category.key)
      .filter((key) => key.startsWith('core_') || key === 'altteil_vat');

  it('requires charge and refund accounts, plus Altteil VAT in Germany only', () => {
    expect(coreKeys('AT', true)).toEqual(['core_charge', 'core_refund']);
    expect(coreKeys('DE', true)).toEqual([
      'core_charge',
      'core_refund',
      'altteil_vat',
    ]);
  });

  it('asks nothing of a tenant without exchange parts or batteries', () => {
    expect(coreKeys('DE', false)).toEqual([]);
  });

  it('flags the missing keys for export readiness', () => {
    const readiness = computeAccountingProfileReadiness({
      countryIso: 'AT',
      profileCode: DEFAULT_AT_PROFILE_CODE,
      advisorNumber: null,
      clientNumber: null,
      accountLength: 4,
      defaultDebtorAccount: '20000',
      mappingRules: [],
      requiredSourceCategories: buildRequiredSourceCategories([], {
        countryIso: 'AT',
        hasCoreParts: true,
      }),
    });

    expect(readiness.isReady).toBe(false);
    expect(readiness.unmappedCategories).toEqual(
      expect.arrayContaining(['core_charge', 'core_refund']),
    );
  });
});

describe('AUT-644 core categories for any part line', () => {
  it.each(['AT', 'DE'] as const)(
    '%s: offers them at every rate even without a flagged article',
    (country) => {
      const optional = buildOptionalSourceCategories(
        country,
        buildRequiredSourceCategories([]),
      ).filter((category) => category.key.startsWith('core_'));
      const rates = optional
        .filter((category) => category.key === 'core_charge')
        .map((category) => category.taxRate);

      expect(rates).toEqual(
        expect.arrayContaining(
          country === 'AT' ? ['20.00', '10.00'] : ['19.00', '7.00'],
        ),
      );
      expect(optional.map((category) => category.key)).toContain('core_refund');
    },
  );

  it('counts an existing core line as a need', async () => {
    const none = { findFirst: async () => null };
    const needs = await loadCoreCategoryNeeds(
      {
        catalogItem: none,
        workshopTaskLineItem: { findFirst: async () => ({ id: 'core-1' }) },
        invoiceItem: none,
      },
      'tenant-1',
      'AT',
    );

    expect(needs.hasCoreParts).toBe(true);
  });
});
