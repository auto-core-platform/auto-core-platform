import { Inject, Injectable } from '@nestjs/common';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { resolveCurrentUser } from '../../site/site.authorization.js';
import type { CancellationScope } from './part-cancellation.loader.js';

/** Tenant, active site and acting user of one request. */
@Injectable()
export class PartCancellationContext {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
  ) {}

  async scope(): Promise<CancellationScope> {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    return { tenantId, siteId };
  }

  async userId(tenantId: string): Promise<string | null> {
    const user = await resolveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    return user?.id ?? null;
  }
}
