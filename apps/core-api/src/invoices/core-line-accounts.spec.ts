import { Prisma } from '@prisma/client';
import {
  resolveLineCategory,
  resolveRefundAllocation,
} from './invoice-snapshot-v2.helpers.js';

const params = (lineKind: string | null) =>
  ({
    invoice: { tax_mode: 'STANDARD', workshop_order_id: 'wo-1' },
    item: {
      line_kind: lineKind,
      tax_rate: new Prisma.Decimal(19),
      catalog_item_id: 'cat-1',
      revenue_group_name: null,
    },
    catalogItem: { revenue_group: { id: 7, name: 'Parts' } },
    workshopLineType: 'FEE',
  }) as unknown as Parameters<typeof resolveLineCategory>[0];

describe('AUT-644 accounting categories', () => {
  it.each([
    ['CORE_CHARGE', 'core_charge'],
    ['BATTERY_DEPOSIT', 'core_charge'],
    ['ALTTEIL_VAT', 'altteil_vat'],
  ])('%s uses its own key, not the part revenue group', (kind, key) => {
    expect(resolveLineCategory(params(kind)).sourceCategoryKey).toBe(key);
  });

  it('keeps the category of an exchange part and of ordinary lines', () => {
    for (const kind of ['PART_EXCHANGE', 'STANDARD', null]) {
      expect(resolveLineCategory(params(kind)).sourceCategoryKey).toBe(
        'revenue_group:7',
      );
    }
  });

  it('freezes a refund account for deposit lines only', () => {
    const withProfile = (kind: string | null) =>
      ({
        ...params(kind),
        seller: { country_iso: 'DE' },
        profile: {
          profile_code: 'ACP-DATEV-DE-EUR-1',
          version: 1,
          default_debtor_account: '10000',
          mapping_rules: [
            {
              sourceCategoryKey: 'core_refund',
              sourceCategoryLabel: 'Refund',
              taxMode: 'STANDARD',
              taxRate: '19.00',
              revenueAccount: '8406',
              taxTreatment: 'automatic',
              buKey: null,
            },
          ],
        },
      }) as unknown as Parameters<typeof resolveRefundAllocation>[0];

    expect(
      resolveRefundAllocation(withProfile('CORE_CHARGE'))?.revenueAccount,
    ).toBe('8406');
    expect(resolveRefundAllocation(withProfile(null))).toBeUndefined();
  });
});
