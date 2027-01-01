import { Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { resolveActiveEmployeeIdForAuthUser } from '../employee/resolve-active-employee-for-auth-user.js';
import {
  PermissionResolver,
  isMechanicOnly,
} from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MechanicSiteAccessService } from './mechanic-site-access.service.js';
import {
  assertTaskAccessible,
  mechanicSiteWhere,
} from './mechanic-task-access.js';

export type TechMcpTaskPage = {
  page: number;
  pageSize: number;
};

/**
 * AUT-2510: what a TECH member reaches through MCP. Only tasks assigned to the mechanic at one of the
 * mechanic's member sites (same rule as the REST mechanic endpoints). Reads return no customer, vehicle or
 * price data. Callers with another role are not touched.
 */
@Injectable()
export class MechanicTechMcpAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteAccess: MechanicSiteAccessService,
    private readonly permissions: PermissionResolver,
  ) {}

  /** A member whose access is the mechanic queue (the TECH role) gets the mechanic view of MCP data. */
  async isMechanicScoped(): Promise<boolean> {
    const access = await this.permissions.resolveUser(
      this.tenantContext.getAuthenticatedUser(),
    );
    // Only a member who holds nothing but TECH is narrowed to the mechanic view.
    return isMechanicOnly(access);
  }

  /** A TECH proposal must target a task assigned to the mechanic at a member site; otherwise 404 like REST. */
  async assertFindingTarget(target: {
    workshop_order_id: string;
    workshop_task_id: string;
  }): Promise<void> {
    if (!(await this.isMechanicScoped())) return;
    const mechanicId = await this.resolveMechanicId();
    const tenantId = await this.tenantContext.getTenantId();
    const task = await this.prisma.workshopTask.findFirst({
      where: {
        id: target.workshop_task_id,
        tenant_id: tenantId,
        workshop_order_id: target.workshop_order_id,
      },
      select: {
        id: true,
        mechanic_id: true,
        bay_id: true,
        workshop_order: {
          select: { mechanic_id: true, bay_id: true, site_id: true },
        },
      },
    });
    assertTaskAccessible(
      task,
      target.workshop_task_id,
      mechanicId,
      await this.siteAccess.memberSiteIds(),
    );
  }

  /** Own open and finished tasks as ids, title and status only (no order, customer, vehicle or price data). */
  async listOwnTasks(input: TechMcpTaskPage) {
    const mechanicId = await this.resolveMechanicId();
    const tenantId = await this.tenantContext.getTenantId();
    const where = {
      tenant_id: tenantId,
      workshop_order: mechanicSiteWhere(await this.siteAccess.memberSiteIds()),
      OR: [
        { mechanic_id: mechanicId },
        { mechanic_id: null, workshop_order: { mechanic_id: mechanicId } },
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.workshopTask.findMany({
        where,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: (input.page - 1) * input.pageSize,
        take: input.pageSize,
        select: {
          id: true,
          workshop_order_id: true,
          title: true,
          status: true,
          line_items_version: true,
        },
      }),
      this.prisma.workshopTask.count({ where }),
    ]);
    return {
      data: rows.map((row) => ({ ...row, line_items: [] })),
      meta: { total, page: input.page, page_size: input.pageSize },
    };
  }

  private async resolveMechanicId(): Promise<string> {
    const user = this.tenantContext.getAuthenticatedUser();
    const tenantId = await this.tenantContext.getTenantId();
    const id = await resolveActiveEmployeeIdForAuthUser(
      this.prisma,
      user,
      tenantId,
      { role: 'MECHANIC' },
    );
    if (!id) {
      throw new NotFoundException(
        'Active mechanic employee for the authenticated user was not found in this tenant.',
      );
    }
    return id;
  }
}
