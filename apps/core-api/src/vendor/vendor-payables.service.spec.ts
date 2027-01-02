import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { isOverdue, VendorPayablesService } from './vendor-payables.service.js';

const NOW = new Date('2026-12-09T10:00:00.000Z');
const PAST = new Date('2026-11-30T00:00:00.000Z');
const TODAY = new Date('2026-12-09T00:00:00.000Z');
const FUTURE = new Date('2026-12-31T00:00:00.000Z');

function bill(
  over: Partial<{
    vendor_id: string;
    status: string;
    due_date: Date;
    total_amount: string;
    payments: { amount: string; discount_amount: string }[];
  }> = {},
) {
  return {
    vendor_id: 'v1',
    status: 'POSTED',
    due_date: PAST,
    total_amount: '100.00',
    payments: [],
    ...over,
  };
}

/** Bills of the caller's companies, plus those without a company. */
const COMPANY = {
  OR: [{ legal_entity_id: { in: ['le-1'] } }, { legal_entity_id: null }],
};

describe('isOverdue Vienna day cut-off (AUT-2165)', () => {
  it('WHEN it is 00:30 Vienna THEN a bill due yesterday is overdue, a bill due today is not', () => {
    const justAfterViennaMidnight = new Date('2026-12-09T23:30:00.000Z');
    const dueYesterday = bill({
      due_date: new Date('2026-12-09T12:00:00.000Z'),
    });
    const dueToday = bill({ due_date: new Date('2026-12-10T12:00:00.000Z') });

    expect(isOverdue(dueYesterday, justAfterViennaMidnight)).toBe(true);
    expect(isOverdue(dueToday, justAfterViennaMidnight)).toBe(false);
  });
});

describe('VendorPayablesService (AUT-1841)', () => {
  let service: VendorPayablesService;
  const prisma = {
    vendor: { findFirst: vi.fn() },
    purchaseInvoice: {
      findMany: vi.fn(),
      count: vi.fn(),
      aggregate: vi.fn(),
    },
    vendorCreditNote: { findMany: vi.fn() },
    site: { findMany: vi.fn() },
  };

  beforeEach(async () => {
    vi.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        VendorPayablesService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: TenantContextService,
          useValue: { getTenantId: vi.fn().mockResolvedValue('t1') },
        },
        {
          provide: SiteContextService,
          useValue: { listAuthorizedSiteIds: () => Promise.resolve(['s1']) },
        },
      ],
    }).compile();
    service = module.get(VendorPayablesService);
    prisma.vendor.findFirst.mockResolvedValue({ id: 'v1' });
    prisma.site.findMany.mockResolvedValue([{ legal_entity_id: 'le-1' }]);
    prisma.vendorCreditNote.findMany.mockResolvedValue([]);
    prisma.purchaseInvoice.aggregate.mockResolvedValue({
      _sum: { total_amount: null },
    });
  });

  it('subtracts the open supplier credit and lists a vendor that only has credit (AUT-2779)', async () => {
    prisma.purchaseInvoice.findMany.mockResolvedValue([
      bill({ total_amount: '100.00' }),
    ]);
    prisma.vendorCreditNote.findMany.mockResolvedValue([
      {
        vendor_id: 'v1',
        total_amount: '60.00',
        offsets: [{ amount: '10.00', discount_amount: '0' }],
      },
      { vendor_id: 'v2', total_amount: '25.00', offsets: [] },
    ]);

    await expect(service.byVendor(NOW)).resolves.toEqual([
      expect.objectContaining({
        vendor_id: 'v1',
        open_amount: '50.00',
        credit_amount: '50.00',
        open_count: 1,
      }),
      expect.objectContaining({
        vendor_id: 'v2',
        open_amount: '-25.00',
        credit_amount: '25.00',
        open_count: 0,
      }),
    ]);
  });

  it('sums open and overdue over all posted bills, minus payments and Skonto', async () => {
    prisma.purchaseInvoice.findMany.mockResolvedValue([
      bill({ total_amount: '763.20' }),
      bill({
        total_amount: '200.00',
        due_date: FUTURE,
        payments: [{ amount: '50.00', discount_amount: '10.00' }],
      }),
      bill({ total_amount: '40.00', due_date: TODAY }),
    ]);
    await expect(service.forVendor('v1', NOW)).resolves.toEqual({
      open_amount: '943.20',
      credit_amount: '0.00',
      overdue_amount: '763.20',
      open_count: 3,
      overdue_count: 1,
    });
    expect(prisma.purchaseInvoice.findMany.mock.calls[0][0].where).toEqual({
      tenant_id: 't1',
      status: 'POSTED',
      reverses_invoice_id: null,
      reversals: { none: { status: { not: 'CANCELLED' } } },
      vendor_id: 'v1',
      ...COMPANY,
    });
    expect(
      prisma.vendorCreditNote.findMany.mock.calls[0][0].where,
    ).toMatchObject(COMPANY);
  });

  it('is zero for a vendor without open bills (empty state)', async () => {
    prisma.purchaseInvoice.findMany.mockResolvedValue([]);
    await expect(service.forVendor('v1', NOW)).resolves.toEqual({
      open_amount: '0.00',
      credit_amount: '0.00',
      overdue_amount: '0.00',
      open_count: 0,
      overdue_count: 0,
    });
  });

  it('ignores fully settled posted bills', async () => {
    prisma.purchaseInvoice.findMany.mockResolvedValue([
      bill({ payments: [{ amount: '100.00', discount_amount: '0.00' }] }),
    ]);
    const result = await service.forVendor('v1', NOW);
    expect(result.open_count).toBe(0);
  });

  it('404s for a vendor of another tenant', async () => {
    prisma.vendor.findFirst.mockResolvedValue(null);
    await expect(service.forVendor('v9', NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.listInvoices('v9', {}, NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.vendor.findFirst.mock.calls[0][0].where).toEqual({
      id: 'v9',
      tenant_id: 't1',
    });
  });

  it('groups per vendor for the list columns', async () => {
    prisma.purchaseInvoice.findMany.mockResolvedValue([
      bill(),
      bill({ vendor_id: 'v2', due_date: FUTURE, total_amount: '10.00' }),
    ]);
    await expect(service.byVendor(NOW)).resolves.toEqual([
      {
        vendor_id: 'v1',
        open_amount: '100.00',
        credit_amount: '0.00',
        overdue_amount: '100.00',
        open_count: 1,
        overdue_count: 1,
      },
      {
        vendor_id: 'v2',
        open_amount: '10.00',
        credit_amount: '0.00',
        overdue_amount: '0.00',
        open_count: 1,
        overdue_count: 0,
      },
    ]);
  });

  describe('listInvoices', () => {
    const row = (over: object) => ({
      id: 'i1',
      invoice_number: 'ER-1',
      vendor_invoice_number: 'X-1',
      invoice_date: PAST,
      reverses_invoice_id: null,
      reversals: [],
      ...bill(),
      ...over,
    });

    it('pages with total and marks open amount and overdue', async () => {
      prisma.purchaseInvoice.findMany.mockResolvedValue([
        row({ id: 'a' }),
        row({ id: 'b', status: 'PAID' }),
        row({ id: 'c', status: 'DRAFT' }),
        row({ id: 'd', reversals: [{ id: 'rev-1' }] }),
        row({ id: 'e', reverses_invoice_id: 'a' }),
      ]);
      prisma.purchaseInvoice.count.mockResolvedValue(23);
      const page = await service.listInvoices(
        'v1',
        { page: 3, pageSize: 10 },
        NOW,
      );
      expect(page.meta).toEqual({
        total: 23,
        page: 3,
        pageSize: 10,
        pageCount: 3,
      });
      expect(page.data.map((r) => [r.id, r.open_amount, r.is_overdue])).toEqual(
        [
          ['a', '100.00', true],
          ['b', '0.00', false],
          ['c', '0.00', false],
          // A reversed bill and its counter-entry are settled, even past their due date (AUT-2878).
          ['d', '0.00', false],
          ['e', '0.00', false],
        ],
      );
      const args = prisma.purchaseInvoice.findMany.mock.calls[0][0];
      expect(args.skip).toBe(20);
      expect(args.take).toBe(10);
      expect(args.where).toEqual({
        tenant_id: 't1',
        vendor_id: 'v1',
        ...COMPANY,
      });
    });

    it('openOnly filters to posted bills', async () => {
      prisma.purchaseInvoice.findMany.mockResolvedValue([]);
      prisma.purchaseInvoice.count.mockResolvedValue(0);
      const page = await service.listInvoices('v1', { openOnly: true }, NOW);
      expect(page.data).toEqual([]);
      expect(prisma.purchaseInvoice.count.mock.calls[0][0].where).toEqual({
        tenant_id: 't1',
        vendor_id: 'v1',
        ...COMPANY,
        status: 'POSTED',
        reverses_invoice_id: null,
        reversals: { none: { status: { not: 'CANCELLED' } } },
      });
    });

    it('applies number search and period to page, count and sum, and returns the sum', async () => {
      prisma.purchaseInvoice.findMany.mockResolvedValue([]);
      prisma.purchaseInvoice.count.mockResolvedValue(2);
      prisma.purchaseInvoice.aggregate.mockResolvedValue({
        _sum: { total_amount: '1234.5' },
      });
      const page = await service.listInvoices(
        'v1',
        { search: ' RE-47 ', from: '2026-03-01', to: '2026-03-31' },
        NOW,
      );
      expect(page.total_amount_sum).toBe('1234.50');
      const where = {
        tenant_id: 't1',
        vendor_id: 'v1',
        ...COMPANY,
        AND: [
          {
            OR: [
              {
                vendor_invoice_number: {
                  contains: 'RE-47',
                  mode: 'insensitive',
                },
              },
              { invoice_number: { contains: 'RE-47', mode: 'insensitive' } },
              { number_search: { contains: 'RE47', mode: 'insensitive' } },
            ],
          },
        ],
        invoice_date: {
          gte: new Date('2026-03-01T00:00:00.000Z'),
          lt: new Date('2026-04-01T00:00:00.000Z'),
        },
      };
      expect(prisma.purchaseInvoice.findMany.mock.calls[0][0].where).toEqual(
        where,
      );
      expect(prisma.purchaseInvoice.count.mock.calls[0][0].where).toEqual(
        where,
      );
      expect(prisma.purchaseInvoice.aggregate.mock.calls[0][0].where).toEqual({
        AND: [where, { status: { in: ['POSTED', 'PAID'] } }],
      });
    });

    it('ignores a value that is no date and returns a zero sum for no match', async () => {
      prisma.purchaseInvoice.findMany.mockResolvedValue([]);
      prisma.purchaseInvoice.count.mockResolvedValue(0);
      const page = await service.listInvoices(
        'v1',
        { search: '  ', from: '2026-02-31', to: 'x' },
        NOW,
      );
      expect(page.total_amount_sum).toBe('0.00');
      expect(prisma.purchaseInvoice.count.mock.calls[0][0].where).toEqual({
        tenant_id: 't1',
        vendor_id: 'v1',
        ...COMPANY,
      });
    });
  });
});
