import type { Response, Test } from 'supertest';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { waitForBlockedLock } from './pg-lock-wait.js';

/**
 * Plays a dunning approval or a payment that holds the finance settings when `send` starts, and takes the invoice
 * row once the request waits. A request that already holds the invoice while it waits for the finance settings
 * closes the cycle: Postgres aborts one of the two, so either this rejects or the request answers 500.
 */
export async function sendWhileDunningHoldsSettings(
  {
    prisma,
    tenantPrisma,
    tenantId,
    invoiceId,
  }: {
    /** Unscoped client: it reads `pg_locks` while the holder's transaction is open. */
    prisma: PrismaService;
    tenantPrisma: PrismaService;
    tenantId: string;
    invoiceId: string;
  },
  send: () => Test,
): Promise<Response> {
  let pending: Promise<Response> | undefined;
  await tenantPrisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM finance_settings
        WHERE tenant_id = ${tenantId}
        FOR UPDATE`;
      pending = send().then((response) => response);
      await waitForBlockedLock(prisma);
      await tx.$queryRaw`
        SELECT id FROM invoices
        WHERE tenant_id = ${tenantId} AND id = ${invoiceId}
        FOR UPDATE`;
    },
    { timeout: 20_000 },
  );
  return pending!;
}
