import { Injectable } from '@nestjs/common';
import { forbiddenPermission } from '../permissions/forbidden-permission.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';

/** Same supervisor gate as agent action logs. TECH and SALES are denied. */
export const DECISION_SHADOW_LOG_ROLES = ['OWNER', 'ADMIN'] as const;

@Injectable()
export class DecisionShadowLogAuthorization {
  constructor(private readonly tenantContext: TenantContextService) {}

  assertSupervisorOrAdmin(): void {
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    if (
      !role ||
      !DECISION_SHADOW_LOG_ROLES.includes(
        role as (typeof DECISION_SHADOW_LOG_ROLES)[number],
      )
    ) {
      throw forbiddenPermission();
    }
  }
}
