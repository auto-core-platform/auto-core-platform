import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { RequestContextService } from '../common/services/request-context.service.js';
import { AtpService } from '../inventory/atp.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { releaseReservations } from './stock-transfer-reservation.js';

const JOB = 'stock-transfer-reservation-expiry';

/** AUT-3548: gives back the stock of approvals that were not shipped within 7 days. */
@Injectable()
export class StockTransferReservationExpiryService {
  private readonly logger = new Logger(
    StockTransferReservationExpiryService.name,
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly systemPrisma: SystemPrismaService,
    private readonly requestContext: RequestContextService,
    private readonly atp: AtpService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR, { name: JOB })
  async releaseExpired(): Promise<void> {
    await this.run();
  }

  async run(now: Date = new Date()): Promise<boolean> {
    return this.systemPrisma.withCronJobLock(
      JOB,
      async () => {
        const tenants = await this.systemPrisma.tenant.findMany({
          where: {
            stockTransferReservations: {
              some: { released_at: null, expires_at: { lte: now } },
            },
          },
          select: { id: true },
        });
        for (const tenant of tenants) {
          await this.releaseForTenant(tenant.id, now);
        }
      },
      this.logger,
    );
  }

  /** One failing tenant must not keep the others' stock reserved. */
  private async releaseForTenant(tenantId: string, now: Date): Promise<void> {
    try {
      await this.requestContext.runAsWorker(
        tenantId,
        () =>
          this.prisma.$transaction((tx) =>
            releaseReservations(tx, this.atp, {
              tenant_id: tenantId,
              expires_at: { lte: now },
            }),
          ),
        { workerId: JOB },
      );
    } catch (cause) {
      this.logger.error(
        `Stock transfer reservation expiry failed: ${cause instanceof Error ? cause.message : 'unknown'}`,
      );
    }
  }
}
