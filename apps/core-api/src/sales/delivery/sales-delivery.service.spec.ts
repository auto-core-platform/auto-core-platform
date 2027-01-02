import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { orderAlreadyDelivered } from '../helpers/sales-order-cancel.helpers.js';
import { SalesDeliveryService } from './sales-delivery.service.js';

const stored = {
  id: 'delivery-1',
  sales_order_id: 'so-1',
  site_id: 'site-1',
  delivery_number: 'LS-2026-000001',
  delivery_date: new Date('2026-07-04T00:00:00.000Z'),
  picked_up_by: 'Anna',
};
const answer = {
  id: 'delivery-1',
  sales_order_id: 'so-1',
  delivery_number: 'LS-2026-000001',
  delivery_date: '2026-07-04',
  picked_up_by: 'Anna',
};

const deadlock = () =>
  new Prisma.PrismaClientKnownRequestError('deadlock detected', {
    code: 'P2034',
    clientVersion: '7.0.0',
  });

/** `$transaction` stands for the whole handover; its body is covered by sales-delivery.e2e-spec.ts. */
function setup() {
  const prisma = {
    $transaction: vi.fn().mockResolvedValue(stored),
    salesDelivery: { findFirst: vi.fn().mockResolvedValue(null) },
    user: { findFirst: vi.fn(), findUnique: vi.fn() },
    tenantMember: {
      findFirst: vi.fn().mockResolvedValue({ user_id: 'user-1' }),
    },
  };
  const user = { userId: 'firebase-1', tenantId: 't-1', role: 'SALES' };
  prisma.user.findFirst.mockResolvedValue({ id: 'user-1' });
  prisma.user.findUnique.mockResolvedValue({ id: 'user-1' });
  const service = new SalesDeliveryService(
    prisma as any,
    {
      getTenantId: vi.fn().mockResolvedValue('t-1'),
      getAuthenticatedUser: () => user,
    } as any,
    { listAuthorizedSiteIds: vi.fn().mockResolvedValue(['site-1']) } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  return {
    prisma,
    handOver: (key: string | undefined = 'key-1', orderId = 'so-1') =>
      service.handOver(orderId, {}, key),
  };
}

describe('SalesDeliveryService (AUT-4530)', () => {
  it.each(['', '   '])('refuses the empty key "%s"', async (key) => {
    const { prisma, handOver } = setup();
    await expect(handOver(key)).rejects.toMatchObject({
      response: { code: 'IDEMPOTENCY_KEY_REQUIRED' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('answers a repeated key with the stored delivery and books nothing', async () => {
    const { prisma, handOver } = setup();
    prisma.salesDelivery.findFirst.mockResolvedValue(stored);

    await expect(handOver()).resolves.toEqual(answer);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses the key of another order', async () => {
    const { prisma, handOver } = setup();
    prisma.salesDelivery.findFirst.mockResolvedValue(stored);

    await expect(handOver('key-1', 'so-2')).rejects.toMatchObject({
      response: { code: 'IDEMPOTENCY_KEY_REUSED' },
    });
  });

  it('hides a delivery of a site the user may not see', async () => {
    const { prisma, handOver } = setup();
    prisma.salesDelivery.findFirst.mockResolvedValue({
      ...stored,
      site_id: 'site-2',
    });

    await expect(handOver()).rejects.toBeInstanceOf(NotFoundException);
  });

  it('answers a parallel second click with the delivery of the first one', async () => {
    const { prisma, handOver } = setup();
    prisma.$transaction.mockRejectedValue(orderAlreadyDelivered());
    prisma.salesDelivery.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValue(stored);

    await expect(handOver()).resolves.toEqual(answer);
  });

  it('keeps the refusal when another key handed the order over', async () => {
    const { prisma, handOver } = setup();
    prisma.$transaction.mockRejectedValue(orderAlreadyDelivered());

    await expect(handOver()).rejects.toMatchObject({
      response: { code: 'SALES_ORDER_ALREADY_DELIVERED' },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('repeats the whole transaction after two deadlocks', async () => {
    const { prisma, handOver } = setup();
    prisma.$transaction
      .mockRejectedValueOnce(deadlock())
      .mockRejectedValueOnce(deadlock());

    await expect(handOver()).resolves.toEqual(answer);
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
  });

  it('answers with its own code after three deadlocks', async () => {
    const { prisma, handOver } = setup();
    prisma.$transaction.mockRejectedValue(deadlock());

    await expect(handOver()).rejects.toMatchObject({
      response: { code: 'SALES_ORDER_HANDOVER_CONCURRENT' },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
  });
});
