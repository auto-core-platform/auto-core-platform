import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';

/** Flag off => every dunning endpoint answers 404 (pattern of BankReconciliationEnabledGuard). */
@Injectable()
export class DunningEnabledGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async canActivate(): Promise<boolean> {
    const tenantId = await this.tenantContext.getTenantId();
    const settings = await this.prisma.financeSettings.findFirst({
      where: { tenant_id: tenantId },
      select: { dunning_enabled: true },
    });
    if (!settings?.dunning_enabled) {
      throw new NotFoundException();
    }
    return true;
  }
}
