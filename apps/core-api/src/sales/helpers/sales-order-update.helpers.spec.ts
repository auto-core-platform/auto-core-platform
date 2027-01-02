import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { DiscountType, Prisma, SalesOrderStatus } from '@prisma/client';
import {
  assertDeliveredOrderUnchanged,
  assertSalesOrderStatusTransition,
  formatSalesOrderItem,
  persistSalesOrderUpdate,
  assertNoDuplicateItemIds,
  prepareReplacementItems,
  reconcileSalesOrderItems,
  resolveSalesOrderTaxPolicy,
  sumSalesOrderItemTotals,
} from './sales-order-update.helpers.js';

const AT_POLICY = { allowedRates: [20, 13, 10, 0], defaultRate: 20 };
const DE_POLICY = { allowedRates: [19, 7, 0], defaultRate: 19 };

describe('resolveSalesOrderTaxPolicy', () => {
  const policyFor = (site: unknown) =>
    resolveSalesOrderTaxPolicy(
      { site: { findFirst: vi.fn().mockResolvedValue(site) } } as never,
      'tenant-1',
      'site-1',
    );

  it('uses the country of the site legal entity', async () => {
    await expect(
      policyFor({ legal_entity: { country_iso: 'DE' } }),
    ).resolves.toEqual(DE_POLICY);
  });

  it('fails instead of falling back when the site is missing or unknown', async () => {
    await expect(policyFor(null)).rejects.toThrow(NotFoundException);
    await expect(
      resolveSalesOrderTaxPolicy({ site: {} } as never, 'tenant-1', null),
    ).rejects.toThrow(UnprocessableEntityException);
  });
});

describe('assertDeliveredOrderUnchanged (AUT-4530)', () => {
  const order = (status: SalesOrderStatus) => ({
    status,
    site_id: 'site-1',
    customer_id: 'cust-1',
    vehicle_id: null,
    bill_to_customer_id: null,
  });
  type Change = Parameters<typeof assertDeliveredOrderUnchanged>[1];
  const check = (status: SalesOrderStatus, dto: Change) => () =>
    assertDeliveredOrderUnchanged(order(status), dto);

  it.each<[string, Change]>([
    ['lines', { items: [] }],
    ['customer', { customer_id: 'cust-2' }],
    ['vehicle', { vehicle_id: 'veh-1' }],
    ['site', { siteId: 'site-2' }],
    ['quote date', { quote_valid_until: '2026-12-31' }],
    ['status', { status: SalesOrderStatus.INVOICED }],
  ])('refuses a changed %s, for a delivered order only', (_name, dto) => {
    expect(check(SalesOrderStatus.DELIVERED, dto)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'SALES_ORDER_ALREADY_DELIVERED',
        }),
      }),
    );
    expect(check(SalesOrderStatus.CONFIRMED, dto)).not.toThrow();
  });

  it('accepts a form that sends the stored values again', () => {
    expect(
      check(SalesOrderStatus.DELIVERED, {
        siteId: 'site-1',
        customer_id: 'cust-1',
        status: SalesOrderStatus.DELIVERED,
      }),
    ).not.toThrow();
  });
});

describe('sales-order-update.helpers', () => {
  describe('assertSalesOrderStatusTransition', () => {
    it('allows adjacent status transitions', () => {
      expect(() =>
        assertSalesOrderStatusTransition(
          SalesOrderStatus.DRAFT,
          SalesOrderStatus.CONFIRMED,
        ),
      ).not.toThrow();
    });

    it.each([SalesOrderStatus.COMPLETED, SalesOrderStatus.CONFIRMED])(
      'never reaches DELIVERED from %s by a status change (AUT-4530)',
      (status) => {
        expect(() =>
          assertSalesOrderStatusTransition(status, SalesOrderStatus.DELIVERED),
        ).toThrow(BadRequestException);
      },
    );

    it('rejects non-adjacent status transitions', () => {
      expect(() =>
        assertSalesOrderStatusTransition(
          SalesOrderStatus.DRAFT,
          SalesOrderStatus.INVOICED,
        ),
      ).toThrow(BadRequestException);
    });
  });

  describe('formatSalesOrderItem', () => {
    it.each([
      ['a free labor line', {}, true],
      ['a part line, whatever it claims', { catalog_item_id: 'p-1' }, false],
    ])('AUT-4369: stores is_labor for %s', (_name, extra, expected) => {
      const item = formatSalesOrderItem(
        'tenant-1',
        {
          description: 'Work',
          quantity: 1,
          unit_price: 90,
          is_labor: true,
          ...extra,
        },
        DE_POLICY,
      );
      expect(item.is_labor).toBe(expected);
    });

    it('calculates line total and defaults tax rate', () => {
      const item = formatSalesOrderItem(
        'tenant-1',
        {
          catalog_item_id: 'item-1',
          description: 'Oil Filter',
          quantity: 3,
          unit_price: 10,
        },
        AT_POLICY,
      );

      expect(item.total).toEqual(new Prisma.Decimal(30));
      expect(item.tax_rate).toEqual(new Prisma.Decimal(20));
    });

    describe('line discount', () => {
      const discounted = (
        line_discount_type: DiscountType | null,
        line_discount_value: number | null,
      ) =>
        formatSalesOrderItem(
          'tenant-1',
          {
            catalog_item_id: 'item-1',
            description: 'Oil Filter',
            quantity: 3,
            unit_price: 10,
            line_discount_type,
            line_discount_value,
          },
          AT_POLICY,
        );

      it('stores a 10 percent discount and a net line total', () => {
        const item = discounted(DiscountType.PERCENTAGE, 10);
        expect(item.line_discount_type).toBe(DiscountType.PERCENTAGE);
        expect(item.line_discount_value).toEqual(new Prisma.Decimal(10));
        expect(item.total).toEqual(new Prisma.Decimal(27));
      });

      it('stores a flat amount discount', () => {
        expect(discounted(DiscountType.FLAT_AMOUNT, 5).total).toEqual(
          new Prisma.Decimal(25),
        );
      });

      it('has no discount when both fields are null', () => {
        const item = discounted(null, null);
        expect(item.line_discount_type).toBeNull();
        expect(item.line_discount_value).toBeNull();
        expect(item.total).toEqual(new Prisma.Decimal(30));
      });

      it.each([
        ['over 100 percent', DiscountType.PERCENTAGE, 100.01],
        ['flat above the line value', DiscountType.FLAT_AMOUNT, 30.01],
        ['zero', DiscountType.PERCENTAGE, 0],
        ['negative', DiscountType.FLAT_AMOUNT, -1],
        ['type without value', DiscountType.PERCENTAGE, null],
        ['value without type', null, 10],
      ])('rejects %s', (_label, type, value) => {
        expect(() => discounted(type, value)).toThrow(BadRequestException);
      });

      it('accepts exactly 100 percent and a flat amount equal to the line', () => {
        expect(discounted(DiscountType.PERCENTAGE, 100).total).toEqual(
          new Prisma.Decimal(0),
        );
        expect(discounted(DiscountType.FLAT_AMOUNT, 30).total).toEqual(
          new Prisma.Decimal(0),
        );
      });
    });

    const line = (tax_rate?: number, policy = AT_POLICY) =>
      formatSalesOrderItem(
        'tenant-1',
        {
          catalog_item_id: 'item-1',
          description: 'Export part',
          quantity: 1,
          unit_price: 10,
          tax_rate,
        },
        policy,
      );

    it('keeps an explicit 0 rate as 0', () => {
      expect(line(0).tax_rate).toEqual(new Prisma.Decimal(0));
    });

    it('uses the default rate when the rate is missing', () => {
      expect(line(undefined).tax_rate).toEqual(new Prisma.Decimal(20));
    });

    it.each([13, 10])('accepts the allowed rate %d', (rate) => {
      expect(line(rate).tax_rate).toEqual(new Prisma.Decimal(rate));
    });

    it('applies the legal entity country: 19 % fits DE but not AT, 13 % fits AT but not DE', () => {
      expect(line(19, DE_POLICY).tax_rate).toEqual(new Prisma.Decimal(19));
      expect(line(undefined, DE_POLICY).tax_rate).toEqual(
        new Prisma.Decimal(19),
      );
      expect(() => line(19, AT_POLICY)).toThrow(BadRequestException);
      expect(() => line(13, DE_POLICY)).toThrow(BadRequestException);
    });

    it('omitted rate keeps the stored line rate and a resent stored rate stays valid', () => {
      const stored = new Prisma.Decimal(20);
      const item = {
        catalog_item_id: 'item-1',
        description: 'Old DE line',
        quantity: 1,
        unit_price: 10,
      };
      expect(
        formatSalesOrderItem('tenant-1', item, DE_POLICY, stored).tax_rate,
      ).toEqual(stored);
      expect(
        formatSalesOrderItem(
          'tenant-1',
          { ...item, tax_rate: 20 },
          DE_POLICY,
          stored,
        ).tax_rate,
      ).toEqual(stored);
      expect(() =>
        formatSalesOrderItem(
          'tenant-1',
          { ...item, tax_rate: 13 },
          DE_POLICY,
          stored,
        ),
      ).toThrow(BadRequestException);
    });

    it('rejects a rate outside the allowed list with a coded 400', () => {
      expect.assertions(2);
      try {
        line(33);
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toMatchObject({
          code: 'SALES_ORDER_TAX_RATE_NOT_ALLOWED',
        });
      }
    });
  });

  describe('sumSalesOrderItemTotals', () => {
    it('sums item totals', () => {
      const items = [
        formatSalesOrderItem(
          'tenant-1',
          {
            catalog_item_id: 'item-1',
            description: 'A',
            quantity: 2,
            unit_price: 10,
          },
          AT_POLICY,
        ),
        formatSalesOrderItem(
          'tenant-1',
          {
            catalog_item_id: 'item-2',
            description: 'B',
            quantity: 1,
            unit_price: 5,
          },
          AT_POLICY,
        ),
      ];

      expect(sumSalesOrderItemTotals(items)).toEqual(new Prisma.Decimal(25));
    });
  });

  describe('prepareReplacementItems', () => {
    const prisma = {
      catalogItem: {
        count: vi.fn(),
      },
    };

    beforeEach(() => {
      vi.clearAllMocks();
    });

    it('validates catalog items and returns formatted replacement data', async () => {
      prisma.catalogItem.count.mockResolvedValue(1);

      const result = await prepareReplacementItems(
        prisma as never,
        'tenant-1',
        [
          {
            catalog_item_id: 'item-1',
            description: 'Oil Filter',
            quantity: 3,
            unit_price: 10,
            tax_rate: 20,
          },
        ],
        AT_POLICY,
      );

      expect(result.items[0].total).toEqual(new Prisma.Decimal(30));
      expect(result.items[0].catalog_item_id).toBe('item-1');
    });

    it('re-saves a DE order as the web form sends it: new line gets 19, stored 20 % line is kept', async () => {
      prisma.catalogItem.count.mockResolvedValue(2);

      const result = await prepareReplacementItems(
        prisma as never,
        'tenant-1',
        [
          {
            id: 'line-1',
            catalog_item_id: 'item-1',
            description: 'Old',
            quantity: 1,
            unit_price: 10,
          },
          {
            catalog_item_id: 'item-2',
            description: 'New',
            quantity: 1,
            unit_price: 10,
          },
        ],
        DE_POLICY,
        new Map([['line-1', new Prisma.Decimal(20)]]),
      );

      expect(result.items.map((item) => Number(item.tax_rate))).toEqual([
        20, 19,
      ]);
    });

    it('accepts replacement items without catalog_item_id as free lines', async () => {
      const result = await prepareReplacementItems(
        prisma as never,
        'tenant-1',
        [
          {
            description: 'Altbatterie Pfand',
            quantity: 1,
            unit_price: 15,
            tax_rate: 20,
          },
        ],
        AT_POLICY,
      );

      expect(result.items).toHaveLength(1);
      expect(result.items[0].catalog_item_id).toBeNull();
      expect(Number(result.items[0].total)).toBe(15);
    });
  });

  describe('reconcileSalesOrderItems', () => {
    const tx = {
      salesOrderItem: {
        findMany: vi.fn(),
        deleteMany: vi.fn(),
        updateMany: vi.fn(),
        createMany: vi.fn(),
      },
    };
    const make = (id: string, quantity: number) => ({
      ...formatSalesOrderItem(
        'tenant-1',
        {
          catalog_item_id: 'item-1',
          description: 'Oil Filter',
          quantity,
          unit_price: 10,
        },
        AT_POLICY,
      ),
      id,
    });

    const stored = (id: string, quantity: number) => ({
      id,
      position: 0,
      catalog_item_id: 'item-1',
      is_labor: false,
      description: 'Oil Filter',
      quantity: new Prisma.Decimal(quantity),
      unit_price: new Prisma.Decimal(10),
      tax_rate: new Prisma.Decimal(20),
      line_discount_type: null,
      line_discount_value: null,
    });

    beforeEach(() => {
      vi.clearAllMocks();
    });

    it('updates matching ids, inserts new ids and deletes missing ones', async () => {
      tx.salesOrderItem.findMany.mockResolvedValue([
        stored('keep', 2),
        stored('gone', 1),
      ]);
      const release = vi.fn();

      await reconcileSalesOrderItems(tx as never, {
        salesOrderId: 'so-1',
        tenantId: 'tenant-1',
        items: [make('keep', 1), { ...make('new', 1), generatedId: true }],
        releaseLines: release,
      });

      expect(tx.salesOrderItem.deleteMany).toHaveBeenCalledWith({
        where: {
          sales_order_id: 'so-1',
          tenant_id: 'tenant-1',
          id: { in: ['gone'] },
        },
      });
      expect(tx.salesOrderItem.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.salesOrderItem.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'keep',
            sales_order_id: 'so-1',
            tenant_id: 'tenant-1',
          },
        }),
      );
      expect(tx.salesOrderItem.createMany).toHaveBeenCalledWith({
        data: [expect.objectContaining({ id: 'new', sales_order_id: 'so-1' })],
      });
      expect(release).toHaveBeenCalledWith(tx, [
        expect.objectContaining({ id: 'gone' }),
        expect.objectContaining({ id: 'keep' }),
      ]);
    });

    it('skips the update for a line that did not change', async () => {
      tx.salesOrderItem.findMany.mockResolvedValue([stored('keep', 1)]);

      await reconcileSalesOrderItems(tx as never, {
        salesOrderId: 'so-1',
        tenantId: 'tenant-1',
        items: [make('keep', 1)],
      });

      expect(tx.salesOrderItem.updateMany).not.toHaveBeenCalled();
    });

    it('AUT-1629: persists the requested line order for unchanged and new lines', async () => {
      tx.salesOrderItem.findMany.mockResolvedValue([stored('keep', 1)]);

      await reconcileSalesOrderItems(tx as never, {
        salesOrderId: 'so-1',
        tenantId: 'tenant-1',
        items: [{ ...make('new', 1), generatedId: true }, make('keep', 1)],
      });

      expect(tx.salesOrderItem.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'keep' }),
          data: { position: 1 },
        }),
      );
      expect(tx.salesOrderItem.createMany).toHaveBeenCalledWith({
        data: [expect.objectContaining({ id: 'new', position: 0 })],
      });
    });

    it('updates a line when only its discount changed', async () => {
      tx.salesOrderItem.findMany.mockResolvedValue([stored('keep', 1)]);

      await reconcileSalesOrderItems(tx as never, {
        salesOrderId: 'so-1',
        tenantId: 'tenant-1',
        items: [
          {
            ...make('keep', 1),
            line_discount_type: DiscountType.PERCENTAGE,
            line_discount_value: new Prisma.Decimal(10),
          },
        ],
      });

      expect(tx.salesOrderItem.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            line_discount_type: DiscountType.PERCENTAGE,
            line_discount_value: new Prisma.Decimal(10),
          }),
        }),
      );
    });

    it('does not release when quantity grows', async () => {
      tx.salesOrderItem.findMany.mockResolvedValue([stored('keep', 1)]);
      const release = vi.fn();

      await reconcileSalesOrderItems(tx as never, {
        salesOrderId: 'so-1',
        tenantId: 'tenant-1',
        items: [make('keep', 3)],
        releaseLines: release,
      });

      expect(release).not.toHaveBeenCalled();
      expect(tx.salesOrderItem.deleteMany).not.toHaveBeenCalled();
      expect(tx.salesOrderItem.createMany).not.toHaveBeenCalled();
    });

    it('releases every pick of a line whose article is swapped', async () => {
      tx.salesOrderItem.findMany.mockResolvedValue([stored('keep', 1)]);
      const release = vi.fn();

      await reconcileSalesOrderItems(tx as never, {
        salesOrderId: 'so-1',
        tenantId: 'tenant-1',
        items: [{ ...make('keep', 3), catalog_item_id: 'item-2' }],
        releaseLines: release,
      });

      expect(release).toHaveBeenCalledWith(tx, [
        expect.objectContaining({
          id: 'keep',
          nextQuantity: new Prisma.Decimal(0),
        }),
      ]);
    });

    it('rejects an id that belongs to another order with 422', async () => {
      tx.salesOrderItem.findMany.mockResolvedValue([]);

      await expect(
        reconcileSalesOrderItems(tx as never, {
          salesOrderId: 'so-1',
          tenantId: 'tenant-1',
          items: [make('foreign', 1)],
        }),
      ).rejects.toThrow(UnprocessableEntityException);
      expect(tx.salesOrderItem.createMany).not.toHaveBeenCalled();
    });

    it('rejects duplicate ids', () => {
      expect(() =>
        assertNoDuplicateItemIds([{ id: 'a' }, { id: 'a' }]),
      ).toThrow(UnprocessableEntityException);
    });
  });

  describe('persistSalesOrderUpdate', () => {
    const tx = {
      salesOrder: {
        updateMany: vi.fn(),
        findFirst: vi.fn(),
      },
    };

    beforeEach(() => {
      vi.clearAllMocks();
    });

    it('uses guarded status update when status changes', async () => {
      tx.salesOrder.updateMany.mockResolvedValue({ count: 1 });

      await persistSalesOrderUpdate(tx as never, {
        id: 'so-1',
        tenantId: 'tenant-1',
        currentStatus: SalesOrderStatus.DRAFT,
        nextStatus: SalesOrderStatus.CONFIRMED,
        fieldData: { notes: 'Ready' },
      });

      expect(tx.salesOrder.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'so-1',
            tenant_id: 'tenant-1',
            status: SalesOrderStatus.DRAFT,
          },
          data: expect.objectContaining({
            status: SalesOrderStatus.CONFIRMED,
            notes: 'Ready',
          }),
        }),
      );
    });

    it('re-checks on the row that no invoice exists when items, customer or vehicle change (AUT-1613)', async () => {
      // An invoice committed after the pre-check: the guarded write matches no row.
      tx.salesOrder.updateMany.mockResolvedValue({ count: 0 });
      tx.salesOrder.findFirst.mockResolvedValue({
        status: SalesOrderStatus.INVOICED,
      });

      await expect(
        persistSalesOrderUpdate(tx as never, {
          id: 'so-1',
          tenantId: 'tenant-1',
          currentStatus: SalesOrderStatus.COMPLETED,
          currentSiteId: 'site-1',
          fieldData: { customer_id: 'cust-2' },
          touchesContent: true,
        }),
      ).rejects.toMatchObject({
        response: { code: 'SALES_ORDER_INVOICED_LOCKED' },
      });
      expect(tx.salesOrder.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: {
              notIn: [
                SalesOrderStatus.INVOICED,
                SalesOrderStatus.CANCELLED,
                SalesOrderStatus.QUOTE_REJECTED,
                SalesOrderStatus.DELIVERED,
              ],
            },
            invoice: { is: null },
          }),
        }),
      );
    });

    it.each([
      ['cancellation', SalesOrderStatus.CANCELLED, 'SALES_ORDER_CANCELLED'],
      ['handover', SalesOrderStatus.DELIVERED, 'SALES_ORDER_ALREADY_DELIVERED'],
    ])(
      'names the %s when a content write loses against it',
      async (_name, status, code) => {
        tx.salesOrder.updateMany.mockResolvedValue({ count: 0 });
        tx.salesOrder.findFirst.mockResolvedValue({ status });

        await expect(
          persistSalesOrderUpdate(tx as never, {
            id: 'so-1',
            tenantId: 'tenant-1',
            currentStatus: SalesOrderStatus.CONFIRMED,
            currentSiteId: 'site-1',
            fieldData: { customer_id: 'cust-2' },
            touchesContent: true,
          }),
        ).rejects.toMatchObject({
          response: { code },
        });
        expect(tx.salesOrder.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 'so-1', tenant_id: 'tenant-1', site_id: 'site-1' },
          }),
        );
      },
    );

    it('updates fields without status when status is unchanged', async () => {
      tx.salesOrder.updateMany.mockResolvedValue({ count: 1 });

      await persistSalesOrderUpdate(tx as never, {
        id: 'so-1',
        tenantId: 'tenant-1',
        currentStatus: SalesOrderStatus.DRAFT,
        nextStatus: SalesOrderStatus.DRAFT,
        fieldData: { notes: 'Call customer' },
      });

      const data = tx.salesOrder.updateMany.mock.calls[0][0].data as Record<
        string,
        unknown
      >;
      expect(data).not.toHaveProperty('status');
    });

    it('throws conflict when guarded status update is stale', async () => {
      tx.salesOrder.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        persistSalesOrderUpdate(tx as never, {
          id: 'so-1',
          tenantId: 'tenant-1',
          currentStatus: SalesOrderStatus.DRAFT,
          nextStatus: SalesOrderStatus.CONFIRMED,
          fieldData: {},
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('throws not found when field-only update misses the order', async () => {
      tx.salesOrder.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        persistSalesOrderUpdate(tx as never, {
          id: 'so-1',
          tenantId: 'tenant-1',
          currentStatus: SalesOrderStatus.DRAFT,
          fieldData: { notes: 'Missing' },
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
