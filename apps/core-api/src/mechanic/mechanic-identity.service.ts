import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { resolveActiveEmployeeIdForAuthUser } from '../employee/resolve-active-employee-for-auth-user.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class MechanicIdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async resolveMechanic(): Promise<string> {
    const user = this.tenantContext.getAuthenticatedUser();
    if (!user?.tenantId) {
      throw new ForbiddenException('Active tenant membership is required.');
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
