import { afterEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  billableCustomerName,
  InvoiceBacklogService,
} from './invoice-backlog.service.js';

const company = {
  type: 'COMPANY',
  company_name: 'Muster GmbH',
  first_name: 'Max',
  last_name: 'Muster',
};
const person = {
  type: 'PRIVATE',
  company_name: null,
  first_name: 'Eva',
  last_name: 'Test',
};

interface DeliveryKey {
  recipient_customer_id: string;
  site_id: string;
  delivery_date: Date;
}

interface GroupFilter {
  recipient_customer_id: string;
  site_id: string;
  delivery_date: { gte: Date; lt: Date };
}

const inGroup = (row: DeliveryKey, group: GroupFilter) =>
  row.recipient_customer_id === group.recipient_customer_id &&
  row.site_id === group.site_id &&
  row.delivery_date >= group.delivery_date.gte &&
  row.delivery_date < group.delivery_date.lt;

/** One row per delivery is enough: the service adds the counts up. */
const countedByDay = (deliveries: DeliveryKey[]) =>
  [...deliveries]
    .sort((a, b) => a.delivery_date.getTime() - b.delivery_date.getTime())
    .map(({ recipient_customer_id, site_id, delivery_date }) => ({
      recipient_customer_id,
      site_id,
      delivery_date,
      _count: { _all: 1 },
    }));

function build(overrides?: {
  salesTotal?: number;
  workshopTotal?: number;
  authorizedSites?: string[];
  deliveries?: DeliveryKey[];
}) {
  const deliveries = overrides?.deliveries ?? [];
  const prisma = {
    salesOrder: {
      count: vi.fn().mockResolvedValue(overrides?.salesTotal ?? 1),
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'so-1',
          order_number: 'SO-2026-4',
          updatedAt: new Date('2026-03-01T10:00:00.000Z'),
          customer: company,
        },
      ]),
    },
    workshopOrder: {
      count: vi.fn().mockResolvedValue(overrides?.workshopTotal ?? 1),
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'wo-1',
          order_number: 'WO-2026-0005',
          updatedAt: new Date('2026-03-02T10:00:00.000Z'),
          bill_to_customer: null,
          customer: person,
        },
      ]),
    },
    salesDelivery: {
      count: vi.fn().mockResolvedValue(deliveries.length),
      groupBy: vi.fn().mockResolvedValue(countedByDay(deliveries)),
      findMany: vi.fn(async ({ where }: { where: { OR: GroupFilter[] } }) =>
        deliveries.filter((row) =>
          where.OR.some((group) => inGroup(row, group)),
        ),
      ),
    },
  };
  const tenantContext = { getTenantId: vi.fn().mockResolvedValue('t-1') };
  const siteContext = {
    getSiteId: vi.fn().mockResolvedValue('site-1'),
    listAuthorizedSiteIds: vi
      .fn()
      .mockResolvedValue(overrides?.authorizedSites ?? ['site-1']),
  };
  const service = new InvoiceBacklogService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
  );
  return { service, prisma };
}

describe('InvoiceBacklogService (AUT-1594)', () => {
  it('lists completed orders without invoice and sums the totals', async () => {
    const { service } = build();
    await expect(service.findBillableOrders()).resolves.toEqual({
      sales_order_total: 1,
      workshop_order_total: 1,
      total: 2,
      sales_orders: [
        {
          id: 'so-1',
          order_number: 'SO-2026-4',
          customer_name: 'Muster GmbH',
          completed_at: '2026-03-01T10:00:00.000Z',
        },
      ],
      workshop_orders: [
        {
          id: 'wo-1',
          order_number: 'WO-2026-0005',
          customer_name: 'Eva Test',
          completed_at: '2026-03-02T10:00:00.000Z',
        },
      ],
      unbilled_delivery_total: 0,
    });
  });

  it('scopes both queries to tenant and the active site only, not every authorized site', async () => {
    const { service, prisma } = build({
      authorizedSites: ['site-1', 'site-2'],
    });
    await service.findBillableOrders();
    expect(prisma.salesOrder.findMany.mock.calls[0][0].where).toEqual({
      tenant_id: 't-1',
      site_id: 'site-1',
      status: 'COMPLETED',
      invoice: { is: null },
    });
    expect(prisma.workshopOrder.findMany.mock.calls[0][0].where).toEqual({
      tenant_id: 't-1',
      site_id: 'site-1',
      status: 'COMPLETED',
      purpose: 'CUSTOMER_REPAIR',
      invoices: { none: { fully_credited_at: null } },
    });
    expect(prisma.salesOrder.count.mock.calls[0][0].where).toEqual(
      prisma.salesOrder.findMany.mock.calls[0][0].where,
    );
  });

  describe('unbilled deliveries (AUT-4530)', () => {
    afterEach(() => vi.useRealTimers());

    const deliveryLine = (
      net: string,
      quantity = 1,
      returned: number[] = [],
    ) => ({
      quantity: new Prisma.Decimal(quantity),
      net_amount: new Prisma.Decimal(net),
      tax_rate: new Prisma.Decimal(20),
      returns: returned.map((pieces) => ({
        quantity: new Prisma.Decimal(pieces),
      })),
      invoice_links: [],
    });
    const delivery = (
      day: string,
      nets: string[],
      extra: Record<string, unknown> = {},
    ) => ({
      recipient_customer_id: 'c-1',
      recipient_customer: company,
      site_id: 'site-1',
      site: { name: 'Wien', timezone: 'Europe/Vienna' },
      delivery_date: new Date(`${day}T00:00:00.000Z`),
      lines: nets.map((net) => deliveryLine(net)),
      ...extra,
    });

    it('groups by recipient, site and month with the VAT once per rate', async () => {
      // 1 March, 00:30 in Vienna: February is over there, although UTC still has the 28th.
      vi.useFakeTimers({ now: new Date('2026-02-28T23:30:00.000Z') });
      const { service } = build({
        deliveries: [
          delivery('2026-02-10', ['0.33', '0.33']),
          delivery('2026-02-20', ['0.33']),
          delivery('2026-02-11', ['10.00'], {
            site_id: 'site-2',
            site: { name: 'Graz', timezone: 'Europe/Vienna' },
          }),
          delivery('2026-03-01', ['5.00']),
          delivery('2026-02-12', ['1.00'], {
            recipient_customer_id: 'c-2',
            recipient_customer: person,
          }),
        ],
      });

      const result = await service.findUnbilledDeliveries();

      expect(result).toMatchObject({ page: 1, page_count: 1, group_count: 4 });
      expect(result.groups[0]).toEqual({
        recipient_customer_id: 'c-1',
        customer_name: 'Muster GmbH',
        site_id: 'site-1',
        site_name: 'Wien',
        month: '2026-02',
        delivery_count: 2,
        net: '0.99',
        gross: '1.19',
        oldest_delivery_date: '2026-02-10',
        age_days: 19,
        month_finished: true,
      });
      expect(
        result.groups.map((row) => [
          row.customer_name,
          row.site_name,
          row.month,
          row.month_finished,
        ]),
      ).toEqual([
        ['Muster GmbH', 'Wien', '2026-02', true],
        ['Muster GmbH', 'Graz', '2026-02', true],
        ['Eva Test', 'Wien', '2026-02', true],
        ['Muster GmbH', 'Wien', '2026-03', false],
      ]);
    });

    it('only counts them for the open orders and loads no delivery (AUT-4540)', async () => {
      const { service, prisma } = build({
        deliveries: [
          delivery('2026-02-10', ['1.00']),
          delivery('2026-02-11', ['1.00']),
        ],
      });

      const result = await service.findBillableOrders();

      expect(result.unbilled_delivery_total).toBe(2);
      // They are not part of the orders the active site can invoice.
      expect(result.total).toBe(2);
      expect(prisma.salesDelivery.groupBy).not.toHaveBeenCalled();
      expect(prisma.salesDelivery.findMany).not.toHaveBeenCalled();
    });

    it('shows group 51 on page 2 and the last page for a later one (AUT-4540)', async () => {
      const { service } = build({
        deliveries: Array.from({ length: 51 }, (_, index) =>
          delivery('2026-02-10', ['1.00'], {
            recipient_customer_id: `c-${index + 1}`,
          }),
        ),
      });

      const first = await service.findUnbilledDeliveries(1);
      const last = await service.findUnbilledDeliveries(7);

      expect(first.groups).toHaveLength(50);
      expect(first).toMatchObject({ page: 1, page_count: 2, group_count: 51 });
      expect(last).toMatchObject({ page: 2, page_count: 2, group_count: 51 });
      expect(last.groups.map((row) => row.recipient_customer_id)).toEqual([
        'c-51',
      ]);
    });

    it('answers one empty page without reading deliveries when nothing is open', async () => {
      const { service, prisma } = build();
      await expect(service.findUnbilledDeliveries()).resolves.toEqual({
        groups: [],
        page: 1,
        page_count: 1,
        group_count: 0,
      });
      expect(prisma.salesDelivery.findMany).not.toHaveBeenCalled();
    });

    it('counts only what is still open after a return (AUT-4534)', async () => {
      const { service } = build({
        deliveries: [
          delivery('2026-02-10', [], {
            lines: [
              deliveryLine('10.00', 3, [1]),
              deliveryLine('5.00', 1, [1]),
            ],
          }),
        ],
      });

      const { groups } = await service.findUnbilledDeliveries();

      expect(groups).toEqual([
        expect.objectContaining({ net: '6.67', gross: '8.00' }),
      ]);
    });

    it('reads every authorized site and only orders that are still delivered', async () => {
      const { service, prisma } = build({
        authorizedSites: ['site-1', 'site-2'],
        deliveries: [delivery('2026-02-10', ['1.00'])],
      });
      const where = {
        tenant_id: 't-1',
        site_id: { in: ['site-1', 'site-2'] },
        sales_order: { status: 'DELIVERED' },
      };
      await service.findBillableOrders();
      await service.findUnbilledDeliveries();
      const { count, groupBy, findMany } = prisma.salesDelivery;
      expect(count.mock.calls[0][0].where).toEqual(where);
      expect(groupBy.mock.calls[0][0].where).toEqual(where);
      expect(findMany.mock.calls[0][0].where).toMatchObject(where);
    });
  });

  it('returns zero totals when nothing is open', async () => {
    const { service } = build({ salesTotal: 0, workshopTotal: 0 });
    const result = await service.findBillableOrders();
    expect(result.total).toBe(0);
  });

  it('formats company and private customer names', () => {
    expect(billableCustomerName(company)).toBe('Muster GmbH');
    expect(billableCustomerName(person)).toBe('Eva Test');
    expect(billableCustomerName(null)).toBe('');
  });
});
