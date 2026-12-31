import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Employee, Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { callerHoldsPermission } from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockAnnualLeaveMinutes } from '../hr/hr-leave.helpers.js';
import { HrSiteScopeService } from '../hr/hr-site-scope.service.js';
import { HrWorkScheduleService } from '../hr/hr-work-schedule.service.js';
import { TenantMemberService } from '../tenant-member/tenant-member.service.js';
import {
  CreateEmployeeDto,
  ListEmployeesQueryDto,
  UpdateEmployeeDto,
} from './dto/employee.dto.js';
import { toColleagueView } from './employee-colleague-view.js';
import {
  handOverOpenOrders,
  listHandoverSites,
  OPEN_ORDER_STATUSES,
  openOrdersWhere,
  restoreHandedOverOrders,
} from './employee-handover.js';
import {
  assertCanDeactivate,
  assertCanLeavePlanning,
} from './employee-deactivation.guard.js';
import { EmployeeLifecycleService } from './employee-lifecycle.service.js';
import { assertUserLinkable } from './employee-user-link.js';
import { recordRoleChange } from './employee-productivity.js';
import {
  isPlannable,
  leavesPlanning,
  PLANNABLE_WHERE,
  plannableChange,
} from './employee-plannable.js';
import { EmployeeLeaveService } from './employee-leave.service.js';
import {
  buildEmployeeUpdateData,
  handleEmployeeConflict,
  toDateOnly,
} from './employee.helpers.js';
import { resolveActiveEmployeeIdForAuthUser } from './resolve-active-employee-for-auth-user.js';
import { withIdTieBreak } from '../common/utils/stable-order-by.js';

const TENANT_ADMIN_ROLES = new Set(['OWNER', 'ADMIN']);

function isHandover(dto: UpdateEmployeeDto): boolean {
  return (
    dto.reassignOpenOrdersTo !== undefined ||
    dto.reassignOpenOrdersBySite !== undefined
  );
}

@Injectable()
export class EmployeeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly scheduleService: HrWorkScheduleService,
    private readonly siteScope: HrSiteScopeService,
    private readonly lifecycleService: EmployeeLifecycleService = new EmployeeLifecycleService(
      prisma,
    ),
    private readonly leaveService: EmployeeLeaveService = new EmployeeLeaveService(
      prisma,
      scheduleService,
    ),
    @Optional() private readonly tenantMemberService?: TenantMemberService,
    @Optional() private readonly permissionResolver?: PermissionResolver,
  ) {}

  async findAll(query: ListEmployeesQueryDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const where = {
      tenant_id: tenantId,
      ...(query.includeInactive ? {} : { is_active: true }),
      ...(query.role ? { role: query.role } : {}),
      ...(query.ownSites ? { id: await this.siteScope.employeeFilter() } : {}),
    };

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 25));
    const skip = (page - 1) * limit;

    const [employees, total] = await Promise.all([
      this.prisma.employee.findMany({
        where,
        orderBy: withIdTieBreak([{ sort_order: 'asc' }, { name: 'asc' }]),
        skip,
        take: limit,
      }),
      this.prisma.employee.count({ where }),
    ]);

    return {
      data: await this.presentForCaller(tenantId, employees),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async findOne(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const employee = await this.prisma.employee.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!employee) {
      throw new NotFoundException(`Employee with ID ${id} not found`);
    }
    const [mapped] = await this.presentForCaller(tenantId, [employee]);
    return mapped;
  }

  /** Maps rows for a read: complete with `employee.details.read`, otherwise the colleague view. */
  private async presentForCaller(tenantId: string, employees: Employee[]) {
    const mapped = await this.leaveService.attachRemaining(tenantId, employees);
    const seesDetails = await callerHoldsPermission(
      this.tenantContext,
      this.permissionResolver,
      'employee.details.read',
    );
    if (seesDetails) return mapped;
    const ownEmployeeId = await resolveActiveEmployeeIdForAuthUser(
      this.prisma,
      this.tenantContext.getAuthenticatedUser(),
      tenantId,
    );
    return toColleagueView(mapped, ownEmployeeId);
  }

  async findOpenOrders(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const employee = await this.prisma.employee.findFirst({
      where: { id, tenant_id: tenantId },
      select: { id: true },
    });
    if (!employee) {
      throw new NotFoundException(`Employee with ID ${id} not found`);
    }
    const siteIds = await this.listTenantSiteIds(tenantId);
    const orders = await this.prisma.workshopOrder.findMany({
      where: openOrdersWhere(tenantId, id, siteIds),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, order_number: true, status: true, site_id: true },
    });
    return {
      count: orders.length,
      orders: orders.map((order) => ({
        id: order.id,
        orderNumber: order.order_number,
        status: order.status as (typeof OPEN_ORDER_STATUSES)[number],
        siteId: order.site_id,
      })),
      sites: await listHandoverSites(
        this.prisma,
        tenantId,
        orders.map((order) => order.site_id),
      ),
    };
  }

  async create(dto: CreateEmployeeDto) {
    const tenantId = await this.tenantContext.getTenantId();
    this.assertTenantAdminForHrFields(dto);
    await assertUserLinkable(this.prisma, tenantId, dto.userId);

    try {
      const hiredOn = toDateOnly(dto.hiredOn);
      const effectiveFrom =
        hiredOn ?? (await this.leaveService.getCurrentLocalDate(tenantId));

      const created = await this.prisma.$transaction(async (transaction) => {
        const employee = await transaction.employee.create({
          data: {
            tenant_id: tenantId,
            name: dto.name.trim(),
            role: dto.role,
            plannable: dto.plannable,
            is_active: dto.isActive ?? true,
            sort_order: dto.sortOrder ?? 0,
            annual_leave_minutes: 0,
            hired_on: hiredOn,
            ...(dto.userId !== undefined && { user_id: dto.userId }),
            ...(dto.motherLanguageCode !== undefined && {
              mother_language_code: dto.motherLanguageCode,
            }),
          },
        });

        const annualLeaveMinutes =
          await this.leaveService.seedInitialScheduleAndAllowance(
            transaction,
            tenantId,
            employee.id,
            effectiveFrom,
            dto.annualLeaveMinutes,
            dto.annualLeaveDays,
            dto.siteId,
          );

        const updated = await transaction.employee.updateMany({
          where: { id: employee.id, tenant_id: tenantId },
          data: { annual_leave_minutes: annualLeaveMinutes },
        });
        if (updated.count === 0) {
          throw new NotFoundException(`Employee ${employee.id} not found`);
        }

        return transaction.employee.findFirstOrThrow({
          where: { id: employee.id, tenant_id: tenantId },
        });
      });

      const [mapped] = await this.leaveService.attachRemaining(tenantId, [
        created,
      ]);
      return mapped;
    } catch (error) {
      handleEmployeeConflict(error);
    }
  }

  async update(id: string, dto: UpdateEmployeeDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const existing = await this.prisma.employee.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!existing) {
      throw new NotFoundException(`Employee with ID ${id} not found`);
    }
    this.assertTenantAdminForHrFields(dto);
    // The allowance is HR data of the own sites, like in the leave balance of the HR module (AUT-4928).
    if (dto.annualLeaveMinutes !== undefined) {
      await this.siteScope.assertEmployee(
        id,
        () => new NotFoundException(`Employee with ID ${id} not found`),
      );
    }
    await assertUserLinkable(this.prisma, tenantId, dto.userId, id);
    this.assertRestoreAllowed(existing, dto);
    this.assertLoginSyncAllowed(dto);
    if (dto.isActive === false && existing.is_active) {
      await assertCanDeactivate(this.prisma, tenantId, existing);
    }
    await this.assertReassignTarget(tenantId, existing, dto);
    if (leavesPlanning(existing, dto)) {
      await assertCanLeavePlanning(
        this.prisma,
        tenantId,
        existing,
        isHandover(dto),
      );
    }

    const targetUserId =
      dto.userId !== undefined ? dto.userId : existing.user_id;
    const desiredLoginActive = dto.lockLogin
      ? false
      : dto.unlockLogin
        ? true
        : undefined;

    const roleChange = await this.roleChangeFor(tenantId, existing, dto);

    try {
      const updateData = {
        ...buildEmployeeUpdateData(dto),
        ...plannableChange(existing, dto),
      };
      let saved: Awaited<ReturnType<typeof this.saveEmployeeUpdate>>;
      let afterCommit: (() => Promise<void>) | undefined;

      if (
        desiredLoginActive !== undefined &&
        targetUserId &&
        this.tenantMemberService
      ) {
        const memberService = this.tenantMemberService;
        const result = await this.prisma.$transaction(async (transaction) => {
          const postCommit = await memberService.setActiveByUserId(
            tenantId,
            targetUserId,
            desiredLoginActive,
            transaction,
          );
          const employeeResult = await this.saveEmployeeUpdate(
            id,
            tenantId,
            updateData,
            dto,
            roleChange,
            transaction,
          );
          return { employeeResult, postCommit };
        });
        saved = result.employeeResult;
        afterCommit = result.postCommit;
      } else {
        saved = await this.saveEmployeeUpdate(
          id,
          tenantId,
          updateData,
          dto,
          roleChange,
        );
      }

      if (afterCommit) {
        await afterCommit();
      }

      const { employee, ...orderChanges } = saved;
      const [mapped] = await this.leaveService.attachRemaining(tenantId, [
        employee,
      ]);
      return { ...mapped, ...orderChanges };
    } catch (error) {
      handleEmployeeConflict(error);
    }
  }

  async remove(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    return this.lifecycleService.remove(tenantId, id);
  }

  private async saveEmployeeUpdate(
    id: string,
    tenantId: string,
    updateData: Prisma.EmployeeUncheckedUpdateManyInput,
    dto: UpdateEmployeeDto,
    roleChange?: Parameters<typeof recordRoleChange>[2],
    existingTx?: Prisma.TransactionClient,
  ): Promise<{
    employee: Employee;
    reassignedOrderIds?: string[];
    restoredOrderCount?: number;
  }> {
    const { annualLeaveMinutes, restoreOrderIds } = dto;
    const handsOver = isHandover(dto);
    if (
      annualLeaveMinutes === undefined &&
      !handsOver &&
      !restoreOrderIds?.length &&
      !roleChange
    ) {
      return {
        employee: await this.updateEmployee(
          id,
          tenantId,
          updateData,
          existingTx,
        ),
      };
    }

    const run = async (transaction: Prisma.TransactionClient) => {
      // Before the update below overwrites it.
      const previousAnnualMinutes =
        annualLeaveMinutes !== undefined
          ? await lockAnnualLeaveMinutes(transaction, tenantId, id)
          : undefined;
      const updated = await this.updateEmployee(
        id,
        tenantId,
        updateData,
        transaction,
      );
      if (
        annualLeaveMinutes !== undefined &&
        previousAnnualMinutes !== undefined
      ) {
        await this.leaveService.updateCurrentYearLeaveBalance(
          transaction,
          tenantId,
          id,
          previousAnnualMinutes,
          annualLeaveMinutes,
        );
      }
      const result: {
        employee: Employee;
        reassignedOrderIds?: string[];
        restoredOrderCount?: number;
      } = { employee: updated };
      if (roleChange) {
        await recordRoleChange(
          transaction,
          { tenantId, employeeId: id },
          roleChange,
        );
      }
      if (handsOver) {
        result.reassignedOrderIds = await handOverOpenOrders(transaction, {
          tenantId,
          employeeId: id,
          siteIds: await this.listTenantSiteIds(tenantId, transaction),
          reassignTo: dto.reassignOpenOrdersTo,
          bySite: dto.reassignOpenOrdersBySite,
        });
      }
      if (restoreOrderIds?.length) {
        result.restoredOrderCount = await restoreHandedOverOrders(transaction, {
          tenantId,
          employeeId: id,
          siteIds: await this.listTenantSiteIds(tenantId, transaction),
          orderIds: restoreOrderIds,
          fromMechanicId: dto.restoreFromMechanicId,
          fromBySite: dto.restoreFromBySite,
        });
      }
      return result;
    };
    return existingTx ? run(existingTx) : this.prisma.$transaction(run);
  }

  private async updateEmployee(
    id: string,
    tenantId: string,
    updateData: Prisma.EmployeeUncheckedUpdateManyInput,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const updated = await db.employee.updateMany({
      where: { id, tenant_id: tenantId },
      data: updateData,
    });
    if (updated.count === 0) {
      throw new NotFoundException(`Employee with ID ${id} not found`);
    }

    const employee = await db.employee.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!employee) {
      throw new NotFoundException(`Employee with ID ${id} not found`);
    }
    return employee;
  }

  private async listTenantSiteIds(
    tenantId: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<string[]> {
    const sites = await db.site.findMany({
      where: { tenant_id: tenantId },
      select: { id: true },
    });
    return sites.map((site) => site.id);
  }

  /** Set only when the role really changes: it then applies from today (AUT-3943). */
  private async roleChangeFor(
    tenantId: string,
    existing: Employee,
    dto: UpdateEmployeeDto,
  ) {
    if (!dto.role || dto.role === existing.role) return undefined;
    return {
      from: existing.role,
      to: dto.role,
      today: await this.leaveService.getCurrentLocalDate(tenantId),
    };
  }

  /** Restoring orders is only the undo of a deactivation: the employee is inactive and becomes active now. */
  private assertRestoreAllowed(
    existing: Employee,
    dto: UpdateEmployeeDto,
  ): void {
    if (!dto.restoreOrderIds?.length) {
      return;
    }
    if (dto.isActive !== true || existing.is_active || !isPlannable(existing)) {
      throw new BadRequestException(
        'restoreOrderIds requires reactivating an inactive plannable employee.',
      );
    }
    if (
      dto.restoreFromMechanicId === undefined &&
      !dto.restoreFromBySite?.length
    ) {
      throw new BadRequestException(
        'restoreOrderIds requires restoreFromMechanicId.',
      );
    }
  }

  private assertLoginSyncAllowed(dto: UpdateEmployeeDto): void {
    if (dto.lockLogin && dto.isActive !== false) {
      throw new BadRequestException('lockLogin requires isActive=false.');
    }
    if (dto.unlockLogin && dto.isActive !== true) {
      throw new BadRequestException('unlockLogin requires isActive=true.');
    }
  }

  private async assertReassignTarget(
    tenantId: string,
    existing: Employee,
    dto: UpdateEmployeeDto,
  ): Promise<void> {
    if (!isHandover(dto)) {
      return;
    }
    if (dto.isActive !== false && !leavesPlanning(existing, dto)) {
      throw new BadRequestException(
        'reassignOpenOrdersTo requires isActive=false or a change that ends plannability.',
      );
    }
    if (
      dto.reassignOpenOrdersTo !== undefined &&
      dto.reassignOpenOrdersBySite !== undefined
    ) {
      throw new BadRequestException(
        'Use either reassignOpenOrdersTo or reassignOpenOrdersBySite.',
      );
    }
    const targetIds = [
      dto.reassignOpenOrdersTo,
      ...(dto.reassignOpenOrdersBySite ?? []).map((entry) => entry.mechanicId),
    ].filter((targetId): targetId is string => !!targetId);
    for (const targetId of new Set(targetIds)) {
      await this.assertActiveMechanic(tenantId, existing.id, targetId);
    }
  }

  private async assertActiveMechanic(
    tenantId: string,
    employeeId: string,
    targetId: string,
  ): Promise<void> {
    const target =
      targetId === employeeId
        ? null
        : await this.prisma.employee.findFirst({
            where: {
              id: targetId,
              tenant_id: tenantId,
              is_active: true,
              ...PLANNABLE_WHERE,
            },
            select: { id: true },
          });
    if (!target) {
      throw new BadRequestException(
        'reassignOpenOrdersTo must be another active plannable employee.',
      );
    }
  }

  private assertTenantAdminForHrFields(
    dto: CreateEmployeeDto | UpdateEmployeeDto,
  ): void {
    const includesHrFields =
      dto.hiredOn !== undefined ||
      ('leaveServiceFrom' in dto && dto.leaveServiceFrom !== undefined) ||
      dto.annualLeaveMinutes !== undefined ||
      ('annualLeaveDays' in dto && dto.annualLeaveDays !== undefined);
    if (!includesHrFields) {
      return;
    }

    const role = this.tenantContext.getAuthenticatedUser()?.role;
    if (!role || !TENANT_ADMIN_ROLES.has(role)) {
      throw new ForbiddenException('Tenant admin access is required.');
    }
  }
}
