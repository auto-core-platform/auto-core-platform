import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';

/** Flag off => every dunning endpoint answers 404 (same outcome as the bank reconciliation guard). */
@Injectable()
export class DunningEnabledGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async canActivate(): Promise<boolean> {
    if (!(await this.isDunningEnabled())) {
      throw new NotFoundException();
    }
    return true;
  }

  private async isDunningEnabled(): Promise<boolean> {
    const row = await this.prisma.financeSettings.findFirst({
      where: { tenant_id: await this.tenantContext.getTenantId() },
      select: { dunning_enabled: true },
    });
    return row?.dunning_enabled === true;
  }
}
