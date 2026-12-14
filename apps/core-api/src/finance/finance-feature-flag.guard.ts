import {
  CanActivate,
  Injectable,
  NotFoundException,
  type Type,
} from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertTenantAdmin } from '../site/site.authorization.js';

export type FinanceFeatureFlag =
  'bank_reconciliation_enabled' | 'dunning_enabled';

/** Flag off (or no settings row) => 404; flag on => Owner/Admin only, unless a role check is passed. */
export function financeFeatureFlagGuard(
  flag: FinanceFeatureFlag,
  assertRole: (tenantContext: TenantContextService) => void = assertTenantAdmin,
): Type<CanActivate> {
  @Injectable()
  class FinanceFeatureFlagGuard implements CanActivate {
    constructor(
      private readonly prisma: PrismaService,
      private readonly tenantContext: TenantContextService,
    ) {}

    async canActivate(): Promise<boolean> {
      const tenantId = await this.tenantContext.getTenantId();
      const settings = await this.prisma.financeSettings.findFirst({
        where: { tenant_id: tenantId },
        select: { [flag]: true },
      });
      if (!settings?.[flag]) {
        throw new NotFoundException();
      }
      assertRole(this.tenantContext);
      return true;
    }
  }
  return FinanceFeatureFlagGuard;
}
