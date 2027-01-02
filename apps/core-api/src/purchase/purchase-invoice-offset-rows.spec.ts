import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchPurchaseInvoiceOffsetRows,
  payWeekOrder,
} from './purchase-invoice-offset-rows.js';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const bill = (id: string, due: string, skonto?: string) => ({
  id,
  due_date: day(due),
  skonto_deadline: skonto ? day(skonto) : null,
});

describe('payWeekOrder (AUT-2768)', () => {
  // Vienna day 2026-12-14.
  const now = new Date('2026-12-14T12:00:00Z');

  it('WHEN bills mix overdue, due and Skonto THEN they are ordered by the next pay date', () => {
    const rows = [
      bill('due-18', '2026-12-18'),
      bill('skonto-16', '2027-01-10', '2026-12-16'),
      bill('overdue', '2026-12-01', '2026-11-20'),
      bill('expired-skonto-due-15', '2026-12-15', '2026-12-10'),
    ];
    expect(payWeekOrder(rows, now, 'asc')).toEqual([
      'overdue',
      'expired-skonto-due-15',
      'skonto-16',
      'due-18',
    ]);
    expect(payWeekOrder(rows, now, 'desc')).toEqual([
      'due-18',
      'skonto-16',
      'expired-skonto-due-15',
      'overdue',
    ]);
  });

  it('WHEN UTC is still on the day before Vienna THEN a Skonto deadline of that UTC day is already over', () => {
    // 2026-12-14 23:30 UTC = 2026-12-15 00:30 Vienna.
    const late = new Date('2026-12-14T23:30:00Z');
    const rows = [
      bill('a', '2026-12-18', '2026-12-14'),
      bill('b', '2026-12-17'),
    ];
    expect(payWeekOrder(rows, late, 'asc')).toEqual(['b', 'a']);
    expect(payWeekOrder(rows, now, 'asc')).toEqual(['a', 'b']);
  });

  it('WHEN two bills share the next date THEN the id decides', () => {
    const rows = [bill('b', '2026-12-15'), bill('a', '2026-12-15')];
    expect(payWeekOrder(rows, now, 'asc')).toEqual(['a', 'b']);
  });
});

describe('fetchPurchaseInvoiceOffsetRows (AUT-2768)', () => {
  const findMany = vi.fn<(args: unknown) => Promise<unknown[]>>();
  const count = vi.fn<() => Promise<number>>();
  const prisma = { purchaseInvoice: { findMany, count } } as never;
  const query = {
    tenantId: 't1',
    where: { tenant_id: 't1' },
    orderBy: [],
    due: 'pay_week' as const,
    sortBy: 'due_date',
    order: 'asc' as const,
    skip: 1,
    take: 1,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    count.mockResolvedValue(7);
  });

  it('WHEN pay_week is sorted by date THEN the page is cut after ordering and loaded in the tenant', async () => {
    findMany
      .mockResolvedValueOnce([
        bill('later', '2001-01-02'),
        bill('first', '2001-01-01'),
      ])
      .mockResolvedValueOnce([{ id: 'later' }]);

    const [rows, total] = await fetchPurchaseInvoiceOffsetRows(prisma, query);

    expect(rows).toEqual([{ id: 'later' }]);
    expect(total).toBe(2);
    expect(findMany.mock.calls[1][0]).toMatchObject({
      where: { id: { in: ['later'] }, tenant_id: 't1' },
      // net and VAT of a list row come from the lines (CSV, AUT-2771).
      include: { lines: expect.anything() },
    });
  });

  it('WHEN another column is sorted THEN the database pages the list', async () => {
    findMany.mockResolvedValue([]);
    const [, total] = await fetchPurchaseInvoiceOffsetRows(prisma, {
      ...query,
      sortBy: 'vendor_invoice_number',
    });
    expect(total).toBe(7);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0]).toMatchObject({ skip: 1, take: 1 });
  });
});

describe('fetchPurchaseInvoiceOffsetRows with the Skonto deadline sort (AUT-2766)', () => {
  it('WHEN pay_week is active THEN the deadline buckets page the list and keep its filter', async () => {
    const findMany = vi.fn<(args: unknown) => Promise<unknown[]>>();
    const count = vi.fn<(args: unknown) => Promise<number>>();
    findMany.mockResolvedValue([{ id: 'running' }]);
    count.mockResolvedValue(1);

    const [, total] = await fetchPurchaseInvoiceOffsetRows(
      { purchaseInvoice: { findMany, count } } as never,
      {
        tenantId: 't1',
        where: { tenant_id: 't1' },
        orderBy: null,
        due: 'pay_week',
        sortBy: 'skonto_deadline',
        order: 'asc',
        skip: 0,
        take: 1,
      },
    );

    expect(total).toBe(3);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0]).toMatchObject({
      where: { AND: [{ tenant_id: 't1' }, expect.anything()] },
      orderBy: [{ skonto_deadline: 'asc' }, { id: 'asc' }],
      include: { lines: expect.anything() },
    });
  });
});
