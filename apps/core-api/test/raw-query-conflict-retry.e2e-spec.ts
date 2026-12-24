import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { runSerializableWithRetry } from '../src/hr/hr-serializable-retry.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { waitForBlockedLock } from './helpers/pg-lock-wait.js';
import { seedInvoiceReadyCustomer } from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  createTenantAwarePrisma,
  createTestTenant,
} from './tenant-test-utils.js';

describe('Raw query conflict is retried (AUT-4380)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    base = app.get<PrismaService>(PrismaService);
    tenantId = (await createTestTenant(base)).tenantId;
    prisma = createTenantAwarePrisma(base, tenantId);
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  it('retries a waiting SELECT … FOR UPDATE after the lock holder commits', async () => {
    const { id } = await seedInvoiceReadyCustomer(prisma, tenantId);
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    let markLocked = () => {};
    const locked = new Promise<void>((resolve) => (markLocked = resolve));
    const holder = prisma.$transaction(
      async (tx) => {
        await tx.customer.update({
          where: { id, tenant_id: tenantId },
          data: { last_name: 'Changed by holder' },
        });
        markLocked();
        await released;
      },
      { timeout: 30_000 },
    );
    await locked;

    const failures: unknown[] = [];
    let attempts = 0;
    const waiter = runSerializableWithRetry(async () => {
      attempts += 1;
      try {
        return await base.$transaction(
          (tx) => tx.$queryRaw<Array<{ last_name: string }>>`
            SELECT last_name FROM customers
            WHERE id = ${id} AND tenant_id = ${tenantId}
            FOR UPDATE`,
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        failures.push(error);
        throw error;
      }
    });
    await waitForBlockedLock(base);
    release();

    await expect(waiter).resolves.toEqual([{ last_name: 'Changed by holder' }]);
    await holder;
    expect(attempts).toBe(2);
    expect(failures).toEqual([expect.objectContaining({ code: 'P2010' })]);
  });

  it('does not retry a raw query with a syntax error', async () => {
    let attempts = 0;
    const run = runSerializableWithRetry(() => {
      attempts += 1;
      return base.$transaction((tx) => tx.$queryRaw`SELEC 1`);
    });

    await expect(run).rejects.toMatchObject({ code: 'P2010' });
    expect(attempts).toBe(1);
  });
});
