import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import type { Request } from 'express';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { forbiddenPermission } from '../permissions/forbidden-permission.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { canReadVehicleCost } from '../vehicle-stock/vehicle-cost-visibility.js';

/**
 * AUT-3137: an order line's internal cost rate is set only by a caller who may see it (AUT-4413 did the same for
 * the labor catalog). A missing or null rate keeps the stored one, so the editor without the right still saves.
 */
@Injectable()
export class LaborCostRateWriteGuard implements CanActivate {
  constructor(
    private readonly tenantContext: TenantContextService,
    @Optional()
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const body: unknown = context.switchToHttp().getRequest<Request>().body;
    const items = (body as { items?: unknown } | undefined)?.items;
    const setsRate =
      Array.isArray(items) &&
      items.some(
        (item: { internalCostRate?: unknown } | null) =>
          item?.internalCostRate != null,
      );
    if (
      setsRate &&
      !(await canReadVehicleCost(this.tenantContext, this.permissionResolver))
    ) {
      throw forbiddenPermission();
    }
    return true;
  }
}
