import { buildLegalEntityProfileUpdateData } from './legal-entity-profile-update.data.js';

type Args = Parameters<typeof buildLegalEntityProfileUpdateData>;

const build = (dto: Record<string, unknown>) =>
  buildLegalEntityProfileUpdateData(
    {} as Args[0],
    dto,
    {},
  );

describe('buildLegalEntityProfileUpdateData shop supplies', () => {
  it('maps only the shop supplies fields that were sent', () => {
    expect(build({ shopSuppliesEnabled: true, shopSuppliesPercent: 5 })).toMatchObject({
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
