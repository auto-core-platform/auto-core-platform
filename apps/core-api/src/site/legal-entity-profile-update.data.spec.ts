import { describe, expect, it } from 'vitest';
import { buildLegalEntityProfileUpdateData } from './legal-entity-profile-update.data.js';

type Args = Parameters<typeof buildLegalEntityProfileUpdateData>;

const build = (dto: Record<string, unknown>) =>
  buildLegalEntityProfileUpdateData({} as Args[0], dto, {});

describe('buildLegalEntityProfileUpdateData shop supplies', () => {
  it('maps only the shop supplies fields that were sent', () => {
    expect(
      build({ shopSuppliesEnabled: true, shopSuppliesPercent: 5 }),
    ).toMatchObject({
      shop_supplies_enabled: true,
      shop_supplies_percent: 5,
    });
    expect(build({ shopSuppliesEnabled: true })).not.toHaveProperty(
      'shop_supplies_percent',
    );
  });

  it('clears percent, cap and revenue group with null / blank', () => {
    expect(
      build({
        shopSuppliesPercent: null,
        shopSuppliesCapNet: null,
        shopSuppliesRevenueGroup: '  ',
      }),
    ).toMatchObject({
      shop_supplies_percent: null,
      shop_supplies_cap_net: null,
      shop_supplies_revenue_group: null,
    });
  });
});

describe('buildLegalEntityProfileUpdateData printed service advisor (AUT-4906)', () => {
  it('stores the switch only when it was sent', () => {
    expect(build({ printServiceAdvisor: false })).toMatchObject({
      print_service_advisor: false,
    });
    expect(build({})).not.toHaveProperty('print_service_advisor');
  });
});

describe('buildLegalEntityProfileUpdateData repair order (AUT-4909)', () => {
  it('stores the setting only when it was sent', () => {
    expect(build({ repairOrderRequirement: 'REQUIRED' })).toMatchObject({
      repair_order_requirement: 'REQUIRED',
    });
    expect(build({})).not.toHaveProperty('repair_order_requirement');
  });
});

describe('buildLegalEntityProfileUpdateData core value taxation', () => {
  const update = (country_iso: 'AT' | 'DE', atCoreValueTaxation?: boolean) =>
    buildLegalEntityProfileUpdateData(
      { country_iso } as Args[0],
      { atCoreValueTaxation },
      {},
    );

  it('stores the switch for an Austrian entity only when sent', () => {
    expect(update('AT', true)).toMatchObject({ at_core_value_taxation: true });
    expect(update('AT')).not.toHaveProperty('at_core_value_taxation');
  });

  it('refuses to switch it on for a German entity', () => {
    expect(() => update('DE', true)).toThrow('Austrian setting');
  });
});
