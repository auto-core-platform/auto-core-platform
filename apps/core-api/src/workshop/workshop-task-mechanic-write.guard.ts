import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import type { Request } from 'express';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { callerHoldsPermission } from '../permissions/customer-read-access.js';
import { forbiddenPermission } from '../permissions/forbidden-permission.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';

/**
 * AUT-4739: the mechanic of a task takes the same right as the mechanic of the order
 * (`workshop.board.assign`); other task updates are unaffected.
 */
@Injectable()
export class TaskMechanicWriteGuard implements CanActivate {
  constructor(
    private readonly tenantContext: TenantContextService,
    @Optional()
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const body = context.switchToHttp().getRequest<Request>().body as
      { mechanicId?: unknown } | undefined;
    if (
      body?.mechanicId !== undefined &&
      !(await callerHoldsPermission(
        this.tenantContext,
        this.permissionResolver,
        'workshop.board.assign',
      ))
    ) {
      throw forbiddenPermission();
    }
    return true;
  }
}
