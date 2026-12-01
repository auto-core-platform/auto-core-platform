import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { resolveActiveEmployeeIdForAuthUser } from '../employee/resolve-active-employee-for-auth-user.js';
import type { PermissionId } from '../permissions/permission-catalogue.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class MechanicIdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly permissions: PermissionResolver,
  ) {}

  async resolveMechanic(
    permission: Extract<PermissionId, `mechanic.${string}`>,
  ): Promise<string> {
    const user = this.tenantContext.getAuthenticatedUser();
    const access = await this.permissions.resolveUser(user);
    if (!user || !access?.permissions.has(permission)) {
      throw new ForbiddenException(
        'Only technicians (TECH role) may access mechanic endpoints.',
      );
    }

    const tenantId = await this.tenantContext.getTenantId();

    const employeeId = await resolveActiveEmployeeIdForAuthUser(
      this.prisma,
      user,
      tenantId,
      { role: 'MECHANIC' },
    );

    if (!employeeId) {
      throw new NotFoundException(
        'Active mechanic employee for the authenticated user was not found in this tenant.',
      );
    }

    return employeeId;
  }
}
