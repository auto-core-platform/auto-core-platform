import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { RequestContextService } from '../../../common/services/request-context.service.js';
import { SystemPrismaService } from '../../../prisma/system-prisma.service.js';
import { runForEachTenant } from '../../../scheduler/run-for-each-tenant.js';
import { ClosingTransferService } from './closing-transfer.service.js';
import { GermanArchiveService } from './german-archive.service.js';

const JOB = 'german-register-export';

/** AUT-4495: transfers closings and fills the archive; every step can run again. */
@Injectable()
export class GermanExportJob {
  private readonly logger = new Logger(GermanExportJob.name);

  constructor(
    private readonly systemPrisma: SystemPrismaService,
    private readonly requestContext: RequestContextService,
    private readonly transfers: ClosingTransferService,
    private readonly archives: GermanArchiveService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: JOB })
  async runScheduled(): Promise<void> {
    await this.run();
  }

  async run(): Promise<boolean> {
    return this.systemPrisma.withCronJobLock(
      JOB,
      () =>
        runForEachTenant(
          {
            systemPrisma: this.systemPrisma,
            requestContext: this.requestContext,
            logger: this.logger,
          },
          JOB,
          (tenantId, now) => this.runForTenant(tenantId, now),
        ),
      this.logger,
    );
  }

  async runForTenant(tenantId: string, now: Date): Promise<void> {
    await this.transfers.advance(tenantId);
    await this.archives.run(tenantId, now);
  }
}
