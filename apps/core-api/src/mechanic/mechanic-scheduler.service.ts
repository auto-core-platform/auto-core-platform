import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { LaborPauseReason } from '@prisma/client';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { chunkedPromiseAll } from '../common/utils/promise.util.js';
import { openShiftCutoff } from '../scheduler/open-shift-max-age.js';

/**
 * Nightly scheduled job that force-closes orphaned `LaborEntry` records.
 *
 * Runs hourly (ADR-0014 §4.1.1, AUT-3007) and closes only entries that were
 * started more than 14 hours ago, so night shifts across midnight stay open.
 * Sets `ended_at = now()` and `pause_reason = AUTO_SHIFT_CLOSE`.
 * Does NOT alter task or order status — tasks remain resumable the next shift.
 *
 * Uses `SystemPrismaService` (plain PrismaClient without the tenant-isolation
 * extension) because cron jobs run outside request context where
 * `TenantContextStorage` is unset, and this is an intentional cross-tenant
 * maintenance operation.
 */
@Injectable()
export class MechanicSchedulerService {
  private readonly logger = new Logger(MechanicSchedulerService.name);

  constructor(private readonly systemPrisma: SystemPrismaService) {}

  @Cron('0 * * * *', {
    name: 'mechanic-shift-close',
    timeZone: 'Europe/Vienna',
  })
  async closeOrphanedLaborEntries(): Promise<void> {
    await this.run();
  }

  async run(): Promise<boolean> {
    return this.systemPrisma.withCronJobLock(
      'mechanic-shift-close',
      async () => {
        this.logger.log(
          'Shift-close job started: closing orphaned labor entries.',
        );

        const now = new Date();

        // Pre-fetch open entries older than the cutoff so we can batch writes
        // without an N+1 loop. Writes are scoped by tenant_id and id.
        const openEntries = await this.systemPrisma.laborEntry.findMany({
          where: { ended_at: null, started_at: { lt: openShiftCutoff(now) } },
          select: { id: true, tenant_id: true },
        });

        if (openEntries.length === 0) {
          this.logger.log('Shift-close job: no orphaned entries found.');
          return;
        }

        this.logger.log(
          `Shift-close job: closing ${openEntries.length} orphaned labor entries.`,
        );

        // Use chunkedPromiseAll to close entries concurrently in bounded batches
        // rather than one unbounded Promise.all (ADR-0014 §4.1.1 + performance rule).
        // Filter on ended_at: null so entries closed in between are skipped (count === 0).
        const results = await chunkedPromiseAll(openEntries, (entry) =>
          this.systemPrisma.laborEntry.updateMany({
            where: { id: entry.id, tenant_id: entry.tenant_id, ended_at: null },
            data: {
              ended_at: now,
              pause_reason: LaborPauseReason.AUTO_SHIFT_CLOSE,
            },
          }),
        );

        const closedCount = results.reduce(
          (sum, result) => sum + result.count,
          0,
        );
        this.logger.log(
          `Shift-close job completed: closed ${closedCount} labor entries.`,
        );
      },
      this.logger,
    );
  }
}
