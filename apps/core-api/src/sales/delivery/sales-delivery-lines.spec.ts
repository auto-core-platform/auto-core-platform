import { describe, expect, it } from 'vitest';
import { DiscountType, Prisma } from '@prisma/client';
import {
  freezeDeliveryLines,
  type OrderLineToFreeze,
} from './sales-delivery-lines.js';

const d = (value: string) => new Prisma.Decimal(value);

const line = (
  id: string,
  quantity: string,
  unitPrice: string,
  extra: Partial<OrderLineToFreeze> = {},
): OrderLineToFreeze => ({
  id,
  catalog_item_id: 'filter',
  is_labor: false,
  description: 'Oil filter',
  quantity: d(quantity),
  unit_price: d(unitPrice),
  line_discount_type: null,
  line_discount_value: null,
  tax_rate: d('20'),
  catalog_item: { sku: 'OF-1', unit: 'Stk' },
  ...extra,
});

const freeze = (...items: OrderLineToFreeze[]) =>
  freezeDeliveryLines(items, {
    tenantId: 'tenant-1',
    deliveryId: 'delivery-1',
    catalogGroups: new Map([['filter', { id: 7, name: 'Teile 20 %' }]]),
    defaultGroups: { labor: { id: 8, name: 'Arbeit 20 %' } },
  });

describe('freezeDeliveryLines (AUT-4530)', () => {
  it('rounds the net of every line half up to cents', () => {
    const nets = freeze(
      line('a', '4', '12.50'),
      line('b', '2', '80.00', {
        line_discount_type: DiscountType.PERCENTAGE,
        line_discount_value: d('10'),
      }),
      line('c', '3', '0.33'),
    ).map((row) => row.net_amount.toFixed(2));

    expect(nets).toEqual(['50.00', '144.00', '0.99']);
  });

  it('keeps part number, unit, price, VAT rate, revenue group and position', () => {
    const [part, labor] = freeze(
      line('a', '1', '10'),
      line('b', '1', '90', {
        catalog_item_id: null,
        catalog_item: null,
        is_labor: true,
        description: 'Fitting',
      }),
    );

    expect(part).toMatchObject({
      tenant_id: 'tenant-1',
      delivery_id: 'delivery-1',
      sales_order_item_id: 'a',
      catalog_item_id: 'filter',
      position: 0,
      part_number: 'OF-1',
      unit: 'Stk',
      unit_price: d('10'),
      tax_rate: d('20'),
      revenue_group_id: 7,
      revenue_group_name: 'Teile 20 %',
    });
    expect(labor).toMatchObject({
      position: 1,
      is_labor: true,
      part_number: null,
      unit: null,
      revenue_group_id: 8,
    });
    expect(part.id).not.toBe(labor.id);
  });
});
