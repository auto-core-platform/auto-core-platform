import type { Response, Test } from 'supertest';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { waitForBlockedLock } from './pg-lock-wait.js';

interface LockOrderScope {
  /** Unscoped client: it reads `pg_locks` while the holder's transaction is open. */
  prisma: PrismaService;
  tenantPrisma: PrismaService;
  tenantId: string;
  siteId: string;
}

/**
 * Plays an invoice issue (`lockCommitmentContext`) that holds the site when `send` starts, and takes the finance
 * settings once the request waits. A request that already holds the finance settings while it waits for the site
 * closes the cycle: Postgres aborts one of the two, so either this rejects or the request answers 500.
 */
export async function sendWhileIssueHoldsSite(
  { prisma, tenantPrisma, tenantId, siteId }: LockOrderScope,
  send: () => Test,
): Promise<Response> {
  let pending: Promise<Response> | undefined;
  await tenantPrisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM sites
        WHERE tenant_id = ${tenantId} AND id = ${siteId}
        FOR NO KEY UPDATE`;
      pending = send().then((response) => response);
      await waitForBlockedLock(prisma);
      await tx.$queryRaw`
        SELECT id FROM finance_settings
        WHERE tenant_id = ${tenantId}
        FOR UPDATE`;
    },
    { timeout: 20_000 },
  );
  return pending!;
}

/**
 * Plays an order intake that has taken its number (finance settings row) when `send` starts, and then inserts its
 * row, whose foreign key check needs `FOR KEY SHARE` on the site.
 */
export async function sendWhileIntakeHoldsSettings(
  { prisma, tenantPrisma, tenantId, siteId }: LockOrderScope,
  send: () => Test,
): Promise<Response> {
  let pending: Promise<Response> | undefined;
  await tenantPrisma.$transaction(
    async (tx) => {
      await tx.financeSettings.update({
        where: { tenant_id: tenantId },
        data: { next_workshop_order_number: { increment: 1 } },
      });
      pending = send().then((response) => response);
      await waitForBlockedLock(prisma);
      await tx.$queryRaw`
        SELECT id FROM sites
        WHERE tenant_id = ${tenantId} AND id = ${siteId}
        FOR KEY SHARE`;
    },
    { timeout: 20_000 },
  );
  return pending!;
}
