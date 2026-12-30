import type { Prisma } from '@prisma/client';
import type { Response, Test } from 'supertest';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { waitForBlockedLock } from './pg-lock-wait.js';

/**
 * Plays billing or a mechanic action that holds the task when `send` starts, and takes the site and the order row once
 * the request waits. `NOWAIT` instead of a deadlock: Postgres may abort the request, which can retry and hide it. This
 * rejects when the waiting request already holds one of the two rows.
 */
export async function sendWhileWorkHoldsTask(
  {
    prisma,
    tenantPrisma,
    tenantId,
    workshopOrderId,
  }: {
    /** Unscoped client: it reads `pg_locks` while the holder's transaction is open. */
    prisma: PrismaService;
    tenantPrisma: PrismaService;
    tenantId: string;
    workshopOrderId: string;
  },
  send: () => Test,
  /** Runs in the holder's transaction once the request waits. */
  meanwhile?: (tx: Prisma.TransactionClient) => Promise<unknown>,
): Promise<Response> {
  let pending: Promise<Response> | undefined;
  let answered: Response | undefined;
  await tenantPrisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM workshop_tasks
        WHERE tenant_id = ${tenantId} AND workshop_order_id = ${workshopOrderId}
        ORDER BY id
        FOR UPDATE`;
      pending = send().then((response) => (answered = response));
      await waitForBlockedLock(prisma).catch((error: unknown) => {
        if (!answered) throw error;
        // Without a wait the test shows nothing about the lock order.
        throw new Error(
          `answered ${answered.status} without waiting for the task: ${JSON.stringify(answered.body)}`,
        );
      });
      await tx.$queryRaw`
        SELECT site.id FROM sites AS site
        JOIN workshop_orders AS order_row
          ON order_row.tenant_id = site.tenant_id AND order_row.site_id = site.id
        WHERE site.tenant_id = ${tenantId} AND order_row.id = ${workshopOrderId}
        FOR NO KEY UPDATE OF site NOWAIT`;
      await tx.$queryRaw`
        SELECT id FROM workshop_orders
        WHERE tenant_id = ${tenantId} AND id = ${workshopOrderId}
        FOR UPDATE NOWAIT`;
      await meanwhile?.(tx);
    },
    { timeout: 20_000 },
  );
  return pending!;
}
