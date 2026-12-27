import { Inject, Injectable, Optional } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { callerHoldsPermission } from '../permissions/customer-read-access.js';
import { forbiddenPermission } from '../permissions/forbidden-permission.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';

/** AUT-3443: a bulk change that includes categories also needs the category right. */
@Injectable()
export class LaborCategoryAccess {
  constructor(
    private readonly tenantContext: TenantContextService,
    @Optional()
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  async assertMayManage(): Promise<void> {
    const allowed = await callerHoldsPermission(
      this.tenantContext,
      this.permissionResolver,
      'labor.category.manage',
    );
    if (!allowed) throw forbiddenPermission();
  }
}
