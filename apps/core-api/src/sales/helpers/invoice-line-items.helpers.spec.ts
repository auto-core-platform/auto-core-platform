import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { DiscountType, Prisma } from '@prisma/client';
import {
  assertInvoiceHasItems,
  buildFormattedInvoiceItems,
  buildInvoiceDueDate,
} from './invoice-line-items.helpers.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { fakePrisma } from './prisma-fake.spec.support.js';

describe('invoice-line-items.helpers', () => {
  const prisma = {
    catalogItem: {
      findMany: vi.fn(),
    },
    workshopTaskLineItem: {
      findMany: vi.fn(),
    },
  };
  const scoped =
    fakePrisma<Pick<PrismaService, 'catalogItem' | 'workshopTaskLineItem'>>(
      prisma,
    );

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.workshopTaskLineItem.findMany.mockResolvedValue([]);
  });

  describe('AUT-4369: revenue group of lines without a part on a draft edit', () => {
    const stored = {
      description: 'Felge richten',
      unit_price: new Prisma.Decimal(90),
      catalog_item_id: null,
      revenue_group_id: 4,
      revenue_group_name: 'Arbeit',
    };
    const manual = { id: 9, name: 'Sonstiges' };
    const build = async (description: string, unitPrice: number) =>
      (
        await buildFormattedInvoiceItems(
          scoped,
          'tenant-1',
          [{ description, quantity: 1, unitPrice, taxRate: 20 }],
          { existingItems: [stored], defaultRevenueGroup: manual },
        )
      ).formattedItems[0];

    it.each([
      ['unchanged', 'Felge richten', 90, 4],
      ['repriced', 'Felge richten', 100, 4],
      ['renamed', 'Felge richten und wuchten', 90, 4],
      ['replaced by another line', 'Pfand', 5, 9],
    ])('keeps or drops the group of a %s line', async (_case, description, price, id) => {
      expect((await build(description, price)).revenue_group_id).toBe(id);
    });
  });

  it('rejects empty item lists', () => {
    expect(() => assertInvoiceHasItems([])).toThrow(BadRequestException);
  });

  it('builds due dates using the default window', () => {
    const fromDate = new Date('2026-01-01T00:00:00.000Z');
    const dueDate = buildInvoiceDueDate(fromDate);

    expect(dueDate.toISOString()).toBe('2026-01-15T00:00:00.000Z');
  });

  it('calculates totals and snapshots revenue groups', async () => {
    prisma.catalogItem.findMany.mockResolvedValue([
      {
        id: 'catalog-1',
        revenue_group: { name: 'Parts', tax_rate: 19 },
      },
    ]);

    const result = await buildFormattedInvoiceItems(scoped, 'tenant-1', [
      {
        catalogItemId: 'catalog-1',
        description: 'Oil filter',
        quantity: 2,
        unitPrice: 10,
        taxRate: 20,
      },
      {
        description: 'Labor',
        quantity: 1,
        unitPrice: 50,
        taxRate: 0,
      },
    ]);

    expect(result.totalNet.toFixed(2)).toBe('70.00');
    expect(result.totalTax.toFixed(2)).toBe('4.00');
    expect(result.totalGross.toFixed(2)).toBe('74.00');
    expect(result.formattedItems).toEqual([
      expect.objectContaining({
        catalog_item_id: 'catalog-1',
        revenue_group_name: 'Parts',
      }),
      expect.objectContaining({
        catalog_item_id: undefined,
        revenue_group_name: null,
      }),
    ]);
  });

  it('AUT-2595: stores the revenue group id; manual lines take the default group', async () => {
    prisma.catalogItem.findMany.mockResolvedValue([
      {
        id: 'catalog-1',
        revenue_group: { id: 7, name: 'Teile 20%', tax_rate: 20 },
      },
    ]);

    const result = await buildFormattedInvoiceItems(
      scoped,
      'tenant-1',
      [
        {
          catalogItemId: 'catalog-1',
          description: 'Oil filter',
          quantity: 1,
          unitPrice: 10,
          taxRate: 20,
        },
        { description: 'Pfand', quantity: 1, unitPrice: 5, taxRate: 20 },
      ],
      { defaultRevenueGroup: { id: 9, name: 'Sonstiges 20%' } },
    );

    expect(result.formattedItems).toEqual([
      expect.objectContaining({
        revenue_group_id: 7,
        revenue_group_name: 'Teile 20%',
      }),
      expect.objectContaining({
        revenue_group_id: 9,
        revenue_group_name: 'Sonstiges 20%',
      }),
    ]);
  });

  it('AUT-2376: keeps an explicit 0 % rate on a catalog item whose revenue group is 20 %', async () => {
    prisma.catalogItem.findMany.mockResolvedValue([
      {
        id: 'catalog-1',
        revenue_group: { name: 'Parts', tax_rate: new Prisma.Decimal(20) },
      },
    ]);

    const result = await buildFormattedInvoiceItems(scoped, 'tenant-1', [
      {
        catalogItemId: 'catalog-1',
        description: 'Oil filter',
        quantity: 1,
        unitPrice: 100,
        taxRate: 0,
      },
    ]);

    expect(result.formattedItems[0].tax_rate).toEqual(new Prisma.Decimal(0));
    expect(result.formattedItems[0].revenue_group_name).toBe('Parts');
    expect(result.totalGross.toFixed(2)).toBe('100.00');
  });

  it('AUT-1629: numbers formatted lines by their payload index', async () => {
    prisma.catalogItem.findMany.mockResolvedValue([]);

    const result = await buildFormattedInvoiceItems(
      scoped,
      'tenant-1',
      ['E', 'D', 'C', 'B', 'A'].map((description) => ({
        description,
        quantity: 1,
        unitPrice: 1,
        taxRate: 20,
      })),
    );

    expect(
      result.formattedItems.map((item) => [item.description, item.position]),
    ).toEqual([
      ['E', 0],
      ['D', 1],
      ['C', 2],
      ['B', 3],
      ['A', 4],
    ]);
  });

  it('AUT-2540 scenario 4: removing and adding lines keeps positions gap-free in payload order', async () => {
    prisma.catalogItem.findMany.mockResolvedValue([]);
    const line = (description: string) => ({
      description,
      quantity: 1,
      unitPrice: 1,
      taxRate: 20,
    });
    const positions = async (names: string[]) =>
      (
        await buildFormattedInvoiceItems(scoped, 'tenant-1', names.map(line))
      ).formattedItems.map((item) => [item.description, item.position]);

    expect(await positions(['A', 'B', 'C'])).toEqual([
      ['A', 0],
      ['B', 1],
      ['C', 2],
    ]);
    expect(await positions(['A', 'C'])).toEqual([
      ['A', 0],
      ['C', 1],
    ]);
    expect(await positions(['A', 'X', 'C', 'D'])).toEqual([
      ['A', 0],
      ['X', 1],
      ['C', 2],
      ['D', 3],
    ]);
  });

  it('Scenario 2: computes Prisma.Decimal totals matching snapshot for 1.5 x 12.99 and 2 x 10.03 at 20%', async () => {
    const result = await buildFormattedInvoiceItems(scoped, 'tenant-1', [
      {
        description: 'Part A',
        quantity: 1.5,
        unitPrice: 12.99,
        taxRate: 20,
      },
      {
        description: 'Part B1',
        quantity: 1,
        unitPrice: 10.03,
        taxRate: 20,
      },
      {
        description: 'Part B2',
        quantity: 1,
        unitPrice: 10.03,
        taxRate: 20,
      },
    ]);

    expect(result.totalNet.toFixed(2)).toBe('39.55');
    expect(result.totalTax.toFixed(2)).toBe('7.91');
    expect(result.totalGross.toFixed(2)).toBe('47.46');
  });

  it('passes workshopTaskLineItemId through to formatted invoice items', async () => {
    prisma.workshopTaskLineItem.findMany.mockResolvedValue([{ id: 'wtl-abc' }]);

    const result = await buildFormattedInvoiceItems(scoped, 'tenant-1', [
      {
        workshopTaskLineItemId: 'wtl-abc',
        description: 'Labor',
        quantity: 1,
        unitPrice: 100,
        taxRate: 0,
      },
    ]);

    expect(result.formattedItems[0]).toEqual(
      expect.objectContaining({
        workshop_task_line_item_id: 'wtl-abc',
        tax_rate: new Prisma.Decimal(0),
      }),
    );
  });

  it('rejects an unknown workshop line id', async () => {
    prisma.workshopTaskLineItem.findMany.mockResolvedValue([]);

    await expect(
      buildFormattedInvoiceItems(scoped, 'tenant-1', [
        {
          workshopTaskLineItemId: 'wtl-unknown',
          description: 'Labor',
          quantity: 1,
          unitPrice: 100,
          taxRate: 0,
        },
      ]),
    ).rejects.toThrow(
      'Workshop line item wtl-unknown not found or belongs to another tenant',
    );
  });

  it('AUT-2424: rejects a workshop line of another order and saves nothing', async () => {
    prisma.workshopTaskLineItem.findMany
      .mockResolvedValueOnce([{ id: 'wtl-other' }])
      .mockResolvedValueOnce([]);

    await expect(
      buildFormattedInvoiceItems(
        scoped,
        'tenant-1',
        [
          {
            workshopTaskLineItemId: 'wtl-other',
            description: 'Labor',
            quantity: 1,
            unitPrice: 100,
            taxRate: 0,
          },
        ],
        { workshopOrderId: 'wo-own' },
      ),
    ).rejects.toMatchObject({
      response: { code: 'INVOICE_LINE_ORDER_MISMATCH' },
    });
    expect(prisma.workshopTaskLineItem.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workshop_task: { workshop_order_id: 'wo-own' },
        }),
      }),
    );
  });

  it('rejects a workshop line id that belongs to another tenant', async () => {
    prisma.workshopTaskLineItem.findMany.mockResolvedValue([]);

    await expect(
      buildFormattedInvoiceItems(scoped, 'tenant-1', [
        {
          workshopTaskLineItemId: '00000000-0000-4000-8000-00000000f0re',
          description: 'Labor',
          quantity: 1,
          unitPrice: 100,
          taxRate: 0,
        },
      ]),
    ).rejects.toThrow(/not found or belongs to another tenant/);
  });

  it('rejects catalog items that are missing from the tenant', async () => {
    prisma.catalogItem.findMany.mockResolvedValue([]);

    await expect(
      buildFormattedInvoiceItems(scoped, 'tenant-1', [
        {
          catalogItemId: 'missing',
          description: 'Unknown part',
          quantity: 1,
          unitPrice: 10,
          taxRate: 20,
        },
      ]),
    ).rejects.toThrow(
      'Catalog item missing not found or belongs to another tenant',
    );
  });

  it('keeps the other same-catalog line discount when one line description changes', async () => {
    prisma.catalogItem.findMany.mockResolvedValue([
      {
        id: 'catalog-1',
        revenue_group: { name: 'Parts', tax_rate: new Prisma.Decimal(20) },
      },
    ]);

    const result = await buildFormattedInvoiceItems(
      scoped,
      'tenant-1',
      [
        {
          catalogItemId: 'catalog-1',
          description: 'Filter A edited',
          quantity: 1,
          unitPrice: 100,
          taxRate: 20,
        },
        {
          catalogItemId: 'catalog-1',
          description: 'Filter B',
          quantity: 1,
          unitPrice: 100,
          taxRate: 20,
        },
      ],
      {
        existingItems: [
          {
            catalog_item_id: 'catalog-1',
            workshop_task_line_item_id: null,
            description: 'Filter A',
            line_discount_type: DiscountType.PERCENTAGE,
            line_discount_value: new Prisma.Decimal(10),
          },
          {
            catalog_item_id: 'catalog-1',
            workshop_task_line_item_id: null,
            description: 'Filter B',
            line_discount_type: DiscountType.PERCENTAGE,
            line_discount_value: new Prisma.Decimal(25),
          },
        ],
      },
    );

    expect(result.formattedItems[0].line_discount_type).toBeNull();
    expect(result.formattedItems[0].line_discount_value).toBeNull();
    expect(result.formattedItems[1].line_discount_type).toBe(
      DiscountType.PERCENTAGE,
    );
    expect(result.formattedItems[1].line_discount_value).toEqual(
      new Prisma.Decimal(25),
    );
  });

  it('does not let a manual line steal a catalog line discount with the same description', async () => {
    const result = await buildFormattedInvoiceItems(
      scoped,
      'tenant-1',
      [
        {
          description: 'Shared description',
          quantity: 1,
          unitPrice: 100,
          taxRate: 20,
        },
      ],
      {
        existingItems: [
          {
            catalog_item_id: 'catalog-1',
            workshop_task_line_item_id: null,
            description: 'Shared description',
            line_discount_type: DiscountType.PERCENTAGE,
            line_discount_value: new Prisma.Decimal(15),
          },
        ],
      },
    );

    expect(result.formattedItems[0].line_discount_type).toBeNull();
    expect(result.formattedItems[0].line_discount_value).toBeNull();
  });

  describe('shop supplies line on a draft invoice', () => {
    const labor = {
      description: 'Arbeit',
      quantity: 1,
      unitPrice: 100,
      taxRate: 20,
    };
    const existingItems = [
      {
        catalog_item_id: null,
        workshop_task_line_item_id: null,
        description: 'Kleinmaterial',
        is_shop_supplies: true,
      },
    ];

    it('keeps the flag and recomputes totals when the surcharge amount is edited', async () => {
      const result = await buildFormattedInvoiceItems(
        scoped,
        'tenant-1',
        [labor, { ...labor, description: 'Kleinmaterial', unitPrice: 8 }],
        { existingItems },
      );

      expect(result.formattedItems.map((i) => i.is_shop_supplies)).toEqual([
        false,
        true,
      ]);
      expect(result.totalNet).toEqual(new Prisma.Decimal(108));
      expect(result.totalGross).toEqual(new Prisma.Decimal('129.6'));
    });

    it('drops the surcharge from the totals when the line is removed', async () => {
      const result = await buildFormattedInvoiceItems(
        scoped,
        'tenant-1',
        [labor],
        { existingItems },
      );

      expect(result.formattedItems).toHaveLength(1);
      expect(result.formattedItems[0].is_shop_supplies).toBe(false);
      expect(result.totalNet).toEqual(new Prisma.Decimal(100));
      expect(result.totalGross).toEqual(new Prisma.Decimal(120));
    });
  });

  // AUT-3985: 7 x 35.00 agreed incl. VAT; 7 x 29.17 net + 20 % alone would be 245.03.
  it.each([
    ['an unchanged line keeps', 29.17, 20, '35', 245],
    ['a changed net price drops', 30, 20, undefined, 252],
    ['a changed tax rate drops', 29.17, 10, undefined, 224.61],
  ])(
    '%s the price incl. VAT when a draft is saved',
    async (_case, unitPrice, taxRate, kept, gross) => {
      const result = await buildFormattedInvoiceItems(
        scoped,
        'tenant-1',
        [{ description: 'Leihwagen', quantity: 7, unitPrice, taxRate }],
        {
          existingItems: [
            {
              description: 'Leihwagen',
              unit_price: new Prisma.Decimal(29.17),
              tax_rate: new Prisma.Decimal(20),
              gross_unit_price: new Prisma.Decimal(35),
            },
          ],
        },
      );

      expect(result.formattedItems[0].gross_unit_price).toEqual(
        kept === undefined ? null : new Prisma.Decimal(kept),
      );
      expect(Number(result.totalGross)).toBe(gross);
    },
  );
});
