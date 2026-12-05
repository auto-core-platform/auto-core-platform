import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { SystemPrismaService } from '../../prisma/system-prisma.service.js';
import { WebhookDispatchService } from './webhook-dispatch.service.js';
import { WebhookFanoutService } from './webhook-fanout.service.js';

export const WEBHOOK_DELIVERY_RUNNER_JOB = 'webhook-delivery-runner';

/**
 * Task runner adapter for webhook delivery (AUT-1157). Cloud Tasks is not wired for webhooks in QA, so the
 * project's cron runner (Cloud Scheduler in `http` mode, @nestjs/schedule otherwise) ticks once a minute and
 * does the work a per-delivery Cloud Task would do: fan out new events, then attempt every delivery whose
 * `next_attempt_at` is due. Retry timing lives on the row (`next_attempt_at`), not in the runner, so moving to
 * Cloud Tasks later only changes who calls `WebhookDispatchService`. The cron lock keeps two instances apart.
 */
@Injectable()
export class WebhookDeliveryRunnerService {
  private readonly logger = new Logger(WebhookDeliveryRunnerService.name);

  constructor(
    private readonly systemPrisma: SystemPrismaService,
    private readonly fanout: WebhookFanoutService,
    private readonly dispatch: WebhookDispatchService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: WEBHOOK_DELIVERY_RUNNER_JOB })
  async recover(): Promise<void> {
    await this.run();
  }

  async run(now: Date = new Date()): Promise<boolean> {
    return this.systemPrisma.withCronJobLock(
      WEBHOOK_DELIVERY_RUNNER_JOB,
      async () => {
        const tenants = await this.systemPrisma.tenant.findMany({
          where: { is_active: true },
          select: { id: true },
        });
        for (const { id: tenantId } of tenants) {
          try {
            await this.fanout.fanOutTenant(tenantId, now);
            await this.dispatch.dispatchTenant(tenantId, now);
          } catch (cause) {
            this.logger.error(
              `Webhook delivery run failed for tenant ${tenantId}: ${cause instanceof Error ? cause.name : 'unknown error'}`,
            );
          }
        }
      },
      this.logger,
    );
  }
}
