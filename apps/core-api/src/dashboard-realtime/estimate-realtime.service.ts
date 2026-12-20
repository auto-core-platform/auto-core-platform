import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { DashboardRealtimeService } from './dashboard-realtime.service.js';
import type { DashboardEntityAction } from './dashboard-events.types.js';

/**
 * AUT-2530: `ESTIMATE` events. Callers invoke it after the commit of the change. The payload is type, action, version
 * id, site id and status only (no amounts, no customer or vehicle fields); the client reloads the view over REST.
 * The site comes from the estimate, never from the request, so the worker and the public approval link work too.
 */
@Injectable()
export class EstimateRealtimeService {
  private readonly logger = new Logger(EstimateRealtimeService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(DashboardRealtimeService)
    private readonly realtime: DashboardRealtimeService,
  ) {}

  /** Never throws: a realtime hint must not fail a committed write. */
  async emitVersion(
    tenantId: string,
    versionId: string,
    action: DashboardEntityAction = 'UPDATED',
  ): Promise<void> {
    try {
      const version = await this.prisma.workshopEstimateVersion.findFirst({
        where: { id: versionId, tenant_id: tenantId },
        select: { status: true, estimate: { select: { site_id: true } } },
      });
      if (!version) {
        return;
      }
      this.realtime.emitEntityUpdated(tenantId, {
        type: 'ESTIMATE',
        action,
        entityId: versionId,
        siteId: version.estimate.site_id,
        status: version.status,
      });
    } catch (error) {
      this.logger.warn(
        `ESTIMATE realtime emit failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
