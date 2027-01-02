import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ReturnSalesDeliveryDto } from './dto/return-sales-delivery.dto.js';
import { originalUnitCost } from './sales-delivery-return.js';
import { SalesDeliveryReturnService } from './sales-delivery-return.service.js';

const d = (value: string | number) => new Prisma.Decimal(value);

const body: ReturnSalesDeliveryDto = {
  delivery_line_id: 'line-1',
  quantity: 1,
  reason: 'Wrong part',
  location_id: 'bin-1',
};

const stored = {
  delivery_line_id: 'line-1',
  quantity: d(1),
  reason: 'Wrong part',
  delivery_line: { delivery: { sales_order_id: 'so-1', site_id: 'site-1' } },
  stock_bookings: [{ inventory_transaction: { location_id: 'bin-1' } }],
};

const returnRow = (id: string, returnedAt: string) => ({
  id,
  quantity: d(1),
  return_date: new Date('2026-07-05T00:00:00.000Z'),
  returned_at: new Date(returnedAt),
  reason: 'Wrong part',
});

const delivery = {
  id: 'delivery-1',
  sales_order_id: 'so-1',
  delivery_number: 'LS-2026-000001',
  delivery_date: new Date('2026-07-04T00:00:00.000Z'),
  picked_up_by: null,
  sales_order: { status: 'DELIVERED' },
  lines: [
    {
      id: 'line-1',
      sales_order_item_id: 'item-1',
      catalog_item_id: 'part-1',
      description: 'Oil filter',
      part_number: 'OF-1',
      unit: 'Stk',
      quantity: d(4),
      net_amount: d('50.00'),
      tax_rate: d(20),
      returns: [
        returnRow('return-1', '2026-07-05T08:00:00.000Z'),
        returnRow('return-2', '2026-07-05T09:00:00.000Z'),
      ],
      invoice_links: [] as object[],
    },
  ],
};

const deadlock = () =>
  new Prisma.PrismaClientKnownRequestError('deadlock detected', {
    code: 'P2034',
    clientVersion: '7.0.0',
  });

/** `$transaction` stands for the whole return; its body is covered by sales-delivery.e2e-spec.ts. */
function setup() {
  const prisma = {
    $transaction: vi.fn().mockResolvedValue(undefined),
    salesDeliveryReturn: { findFirst: vi.fn().mockResolvedValue(null) },
    salesDelivery: { findFirst: vi.fn().mockResolvedValue(delivery) },
    user: {
      findFirst: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUnique: vi.fn().mockResolvedValue({ id: 'user-1' }),
    },
    tenantMember: {
      findFirst: vi.fn().mockResolvedValue({ user_id: 'user-1' }),
    },
  };
  const locations = { findAllOfSite: vi.fn().mockResolvedValue([]) };
  const user = { userId: 'firebase-1', tenantId: 't-1', role: 'SALES' };
  const service = new SalesDeliveryReturnService(
    prisma as any,
    {
      getTenantId: vi.fn().mockResolvedValue('t-1'),
      getAuthenticatedUser: () => user,
    } as any,
    { listAuthorizedSiteIds: vi.fn().mockResolvedValue(['site-1']) } as any,
    {} as any,
    {} as any,
    locations as any,
  );
  return {
    prisma,
    locations,
    service,
    giveBack: (
      change: Partial<ReturnSalesDeliveryDto> = {},
      { key = 'key-1', orderId = 'so-1' } = {},
    ) => service.returnGoods(orderId, { ...body, ...change }, key),
  };
}

describe('SalesDeliveryReturnService (AUT-4534)', () => {
  it('refuses an empty key', async () => {
    const { prisma, giveBack } = setup();
    await expect(giveBack({}, { key: ' ' })).rejects.toMatchObject({
      response: { code: 'IDEMPOTENCY_KEY_REQUIRED' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('answers with the open amounts and the returns, newest first', async () => {
    const { giveBack } = setup();

    await expect(giveBack()).resolves.toEqual({
      id: 'delivery-1',
      sales_order_id: 'so-1',
      delivery_number: 'LS-2026-000001',
      delivery_date: '2026-07-04',
      picked_up_by: null,
      lines: [
        {
          id: 'line-1',
          sales_order_item_id: 'item-1',
          description: 'Oil filter',
          part_number: 'OF-1',
          unit: 'Stk',
          quantity: '4',
          returned_quantity: '2',
          open_quantity: '2',
          open_net: '25.00',
          books_stock: true,
        },
      ],
      returns: ['return-2', 'return-1'].map((id) => ({
        id,
        delivery_line_id: 'line-1',
        quantity: '1',
        return_date: '2026-07-05',
        reason: 'Wrong part',
      })),
      open_net: '25.00',
      open_gross: '30.00',
      invoice: null,
      return_offered: true,
    });
  });

  it('names the collective invoice of the delivery (AUT-4537)', async () => {
    const { prisma, giveBack } = setup();
    const [line] = delivery.lines;
    const link = (number: number, day: number, releasedBy: string | null) => ({
      invoice: { id: `invoice-${number}`, invoice_number: `R-${number}` },
      createdAt: new Date(Date.UTC(2026, 7, day)),
      released_by_credit_note_id: releasedBy,
      invoice_item: { credit_note_items: [{ quantity: d(1) }] },
    });
    const billed = {
      ...delivery,
      sales_order: { status: 'INVOICED' },
      lines: [
        // Credited in full on the first invoice, so it stayed there after the billing error.
        { ...line, id: 'line-2', invoice_links: [link(1, 1, null)] },
        {
          ...line,
          invoice_links: [link(1, 1, 'credit-note-1'), link(2, 5, null)],
        },
      ],
    };
    prisma.salesDelivery.findFirst.mockResolvedValue(billed);

    await expect(giveBack()).resolves.toMatchObject({
      invoice: { id: 'invoice-2', invoice_number: 'R-2' },
      // Credited goods are no return before billing.
      lines: [
        { returned_quantity: '2', open_quantity: '1' },
        { returned_quantity: '2', open_quantity: '0' },
      ],
    });

    prisma.salesDelivery.findFirst.mockResolvedValue({
      ...billed,
      sales_order: { status: 'DELIVERED' },
    });
    await expect(giveBack()).resolves.toMatchObject({ invoice: null });
  });

  it.each([
    ['the same reason', stored],
    ['a reason an erasure has cleared', { ...stored, reason: null }],
  ])('books nothing for a repeated key with %s', async (_name, row) => {
    const { prisma, giveBack } = setup();
    prisma.salesDeliveryReturn.findFirst.mockResolvedValue(row);

    await expect(giveBack()).resolves.toMatchObject({ id: 'delivery-1' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['line', { delivery_line_id: 'line-2' }],
    ['quantity', { quantity: 2 }],
    ['reason', { reason: 'Too much' }],
    ['bin', { location_id: 'bin-2' }],
    ['missing bin', { location_id: undefined }],
  ])('refuses a used key with another value: %s', async (_name, change) => {
    const { prisma, giveBack } = setup();
    prisma.salesDeliveryReturn.findFirst.mockResolvedValue(stored);

    await expect(giveBack(change)).rejects.toMatchObject({
      response: { code: 'IDEMPOTENCY_KEY_REUSED' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses the key of another order', async () => {
    const { prisma, giveBack } = setup();
    prisma.salesDeliveryReturn.findFirst.mockResolvedValue(stored);

    await expect(giveBack({}, { orderId: 'so-2' })).rejects.toMatchObject({
      response: { code: 'IDEMPOTENCY_KEY_REUSED' },
    });
  });

  it('hides a return of a site the user may not see', async () => {
    const { prisma, giveBack } = setup();
    prisma.salesDeliveryReturn.findFirst.mockResolvedValue({
      ...stored,
      delivery_line: {
        delivery: { sales_order_id: 'so-1', site_id: 'site-2' },
      },
    });

    await expect(giveBack()).rejects.toBeInstanceOf(NotFoundException);
  });

  it('answers with the delivery when the commit went through but its answer was lost', async () => {
    const { prisma, giveBack } = setup();
    prisma.$transaction.mockRejectedValue(new Error('connection lost'));
    prisma.salesDeliveryReturn.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValue(stored);

    await expect(giveBack()).resolves.toMatchObject({ id: 'delivery-1' });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('answers with its own code after three deadlocks', async () => {
    const { prisma, giveBack } = setup();
    prisma.$transaction.mockRejectedValue(deadlock());

    await expect(giveBack()).rejects.toMatchObject({
      response: { code: 'SALES_DELIVERY_RETURN_CONCURRENT' },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
  });

  it('reads the bins of the site of the delivery, only within the authorized sites', async () => {
    const { prisma, locations, service } = setup();
    prisma.salesDelivery.findFirst.mockResolvedValueOnce({ site_id: 'site-1' });

    await service.returnBins('so-1');
    expect(prisma.salesDelivery.findFirst.mock.calls[0][0].where).toEqual({
      tenant_id: 't-1',
      sales_order_id: 'so-1',
      site_id: { in: ['site-1'] },
    });
    expect(locations.findAllOfSite).toHaveBeenCalledWith('site-1');

    prisma.salesDelivery.findFirst.mockResolvedValueOnce(null);
    await expect(service.returnBins('so-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('originalUnitCost (AUT-4534)', () => {
  const booking = (quantity: number, cost: string | null) => ({
    quantity: d(quantity),
    cost_basis: cost === null ? null : d(cost),
  });

  it('is the cost of the handover, also from several bins', () => {
    expect(
      originalUnitCost([booking(-3, '4.5'), booking(-1, '4.5')])?.toFixed(4),
    ).toBe('4.5000');
  });

  it('stays unknown when a booking has no cost', () => {
    expect(
      originalUnitCost([booking(-3, '4.5'), booking(-1, null)]),
    ).toBeNull();
  });

  it('refuses an article line without a booking', () => {
    expect(() => originalUnitCost([])).toThrow('no stock booking');
  });
});
