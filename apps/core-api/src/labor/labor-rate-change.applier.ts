import { Injectable, Logger } from '@nestjs/common';
import { siteDay } from '../common/i18n/vienna-date-time.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { applyDueLaborRates } from './labor-rate-change.helpers.js';

/** Applies a tenant's due planned rates. Used by every entry point that learns the tenant. */
@Injectable()
export class LaborRateChangeApplier {
  private readonly logger = new Logger(LaborRateChangeApplier.name);

  constructor(private readonly prisma: PrismaService) {}

  async applyFor(tenantId: string): Promise<void> {
    try {
      await applyDueLaborRates(this.prisma, tenantId, siteDay(new Date()));
    } catch (error) {
      // A failure here must not take down unrelated requests; the next one retries.
      this.logger.error('Applying planned labor rates failed', error);
    }
  }
}
