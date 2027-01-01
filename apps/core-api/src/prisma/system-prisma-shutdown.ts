import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { waitForRunningCronJobs } from '../scheduler/cron-job-advisory-lock.js';
import { releaseCronJobLockPool } from '../scheduler/cron-job-lock-pool.js';
import { releaseSharedRuntimePool } from './shared-pg-pool.js';

/** Gives back the database connections of one `SystemPrismaService`. */
export async function closeSystemPrismaConnections(): Promise<void> {
  await waitForRunningCronJobs();
  await releaseSharedRuntimePool();
  await releaseCronJobLockPool();
}

/**
 * Belongs next to every `SystemPrismaService` in a module's providers. It is not a method of that service, because the
 * members of the service are an allowlist that may only shrink.
 *
 * Not `onModuleDestroy`: Nest runs that one while requests are still being answered (AUT-4950).
 */
@Injectable()
export class SystemPrismaShutdown implements OnApplicationShutdown {
  async onApplicationShutdown(): Promise<void> {
    await closeSystemPrismaConnections();
  }
}
