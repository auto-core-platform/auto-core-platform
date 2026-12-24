import type { INestApplication } from '@nestjs/common';
import { stopInlineImportWorkers } from '../src/import/import-dispatch.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { cleanupTestTenantGraph } from './tenant-test-utils.js';

/**
 * Gracefully shuts down a NestJS test application and disconnects Prisma.
 *
 * Call this in the `afterAll()` hook of every e2e spec. The sequence matters:
 * 1. Stop inline import retries: one that fires later uses the closed pool and fails the next spec file.
 * 2. Disconnect Prisma explicitly to drain the connection pool.
 * 3. Close the NestJS app to stop HTTP / WebSocket servers and run OnModuleDestroy hooks.
 *
 * If `prisma` is not provided (e.g. the spec uses a file-only test fixture),
 * only `app.close()` is called.
 */
/** Per-spec tenant graph cleanup for isolated e2e tenants (AUT-466+). */
export async function cleanupE2eTenantGraph(
  prisma: PrismaService,
  tenantId: string,
): Promise<void> {
  await cleanupTestTenantGraph(prisma, tenantId).catch(() => undefined);
}

export async function teardownTestApp(
  app: INestApplication,
  prisma?: PrismaService | { $disconnect: () => Promise<void> },
): Promise<void> {
  try {
    await stopInlineImportWorkers();
    if (prisma) {
      await prisma.$disconnect();
    }
  } finally {
    await app.close();
  }
}
