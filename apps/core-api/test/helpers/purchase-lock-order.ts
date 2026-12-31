import type { Response, Test } from 'supertest';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { waitForBlockedLock } from './pg-lock-wait.js';

/**
 * Plays a goods receipt or the cancellation of a job that holds the reservation of an order line when `send` starts,
 * and takes the order header once the request waits. A request that already holds the header while it waits for the
 * reservation closes the cycle: Postgres aborts one of the two, so either this rejects or the request answers 500.
 */
export async function sendWhileReceiptHoldsReservation(
  {
    prisma,
    tenantPrisma,
    tenantId,
    purchaseOrderId,
    itemId,
  }: {
    /** Unscoped client: it reads `pg_locks` while the holder's transaction is open. */
    prisma: PrismaService;
    tenantPrisma: PrismaService;
    tenantId: string;
    purchaseOrderId: string;
    itemId: string;
  },
  send: () => Test,
): Promise<Response> {
  let pending: Promise<Response> | undefined;
  await tenantPrisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM parts_reservations
        WHERE tenant_id = ${tenantId} AND purchase_order_item_id = ${itemId}
        FOR UPDATE`;
      pending = send().then((response) => response);
      await waitForBlockedLock(prisma);
      await tx.$queryRaw`
        SELECT id FROM purchase_orders
        WHERE tenant_id = ${tenantId} AND id = ${purchaseOrderId}
        FOR UPDATE`;
    },
    { timeout: 20_000 },
  );
  return pending!;
}
