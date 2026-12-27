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

function build(overrides?: {
  salesTotal?: number;
  workshopTotal?: number;
  authorizedSites?: string[];
}) {
  const prisma = {
    salesOrder: {
      count: jest.fn().mockResolvedValue(overrides?.salesTotal ?? 1),
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'so-1',
          order_number: 'SO-2026-4',
          updatedAt: new Date('2026-03-01T10:00:00.000Z'),
          customer: company,
        },
      ]),
    },
    workshopOrder: {
      count: jest.fn().mockResolvedValue(overrides?.workshopTotal ?? 1),
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'wo-1',
          order_number: 'WO-2026-0005',
          updatedAt: new Date('2026-03-02T10:00:00.000Z'),
          bill_to_customer: null,
          customer: person,
        },
      ]),
    },
  };
  const tenantContext = { getTenantId: jest.fn().mockResolvedValue('t-1') };
  const siteContext = {
    getSiteId: jest.fn().mockResolvedValue('site-1'),
    listAuthorizedSiteIds: jest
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
