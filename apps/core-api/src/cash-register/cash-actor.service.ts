import { ForbiddenException, Injectable } from '@nestjs/common';
import { resolveActorLabel } from '../common/utils/actor-label.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { requireActiveCurrentUser } from '../site/site.authorization.js';
import { CASH_REGISTER_ERROR_CODES } from './cash-register.errors.js';
import { CashRegisterSiteService } from './cash-register-site.service.js';

/** The person at the register: they are on its list, or the list is empty (AUT-4575). */
@Injectable()
export class CashActorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly permissions: PermissionResolver,
    private readonly sites: CashRegisterSiteService,
  ) {}

  async atRegister(siteId: string, registerId: string) {
    const { tenantId, site, register } = await this.sites.loadRegister(
      siteId,
      registerId,
    );
    const user = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const access = await this.permissions.resolveUser(
      this.tenantContext.getAuthenticatedUser(),
    );
    const listed = register.users.map((entry) => entry.user_id);
    if (!this.mayWorkAtRegister(user.id, listed, access)) {
      throw new ForbiddenException({
        code: CASH_REGISTER_ERROR_CODES.USER_NOT_LISTED,
        message: 'You are not a user of this register.',
      });
    }
    return {
      tenantId,
      site,
      register,
      userId: user.id,
      /** No limits, may correct any payment and may confirm for others. */
      unlimited:
        access?.permissions.has('cash_register.approval.confirm') ?? false,
    };
  }

  /**
   * Shared register access check (S12): listed users may work at the register; when the list
   * is empty, `SALES` callers must additionally hold `invoice.settlement.record`.
   */
  mayWorkAtRegister(
    userId: string,
    listedUserIds: readonly string[],
    access:
      | { role?: string | null; permissions: ReadonlySet<string> }
      | null
      | undefined,
  ): boolean {
    if (listedUserIds.length > 0) {
      return listedUserIds.includes(userId);
    }
    const role =
      access?.role ?? this.tenantContext.getAuthenticatedUser()?.role;
    if (role === 'SALES') {
      return access?.permissions.has('invoice.settlement.record') ?? false;
    }
    return true;
  }

  async resolveAccess() {
    return this.permissions.resolveUser(
      this.tenantContext.getAuthenticatedUser(),
    );
  }

  async currentUserId(tenantId: string): Promise<string> {
    const user = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    return user.id;
  }

  async nameOf(tenantId: string, userId: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        firstName: true,
        lastName: true,
        employees: {
          where: { tenant_id: tenantId },
          select: { tenant_id: true, name: true },
        },
      },
    });
    return resolveActorLabel(user, tenantId);
  }

  /** The names of several people in one query. */
  async namesOf(
    tenantId: string,
    userIds: string[],
  ): Promise<Map<string, string | null>> {
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(userIds)] } },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        employees: {
          where: { tenant_id: tenantId },
          select: { tenant_id: true, name: true },
        },
      },
    });
    return new Map(
      users.map((user) => [user.id, resolveActorLabel(user, tenantId)]),
    );
  }
}
