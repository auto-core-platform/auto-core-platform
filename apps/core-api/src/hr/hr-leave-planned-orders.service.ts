import { Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { OPEN_ORDER_STATUSES } from '../employee/employee-handover.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { zonedWallClockToUtc } from '../workshop/workshop-planner.time.js';
import type {
  LeavePlannedOrdersResponseDto,
  QueryLeavePlannedOrdersDto,
} from './dto/hr-leave-planned-orders.dto.js';
import { HrIdentityService } from './hr-identity.service.js';
import { HrSiteScopeService } from './hr-site-scope.service.js';
import { splitDateRangeByYear } from './hr-leave.helpers.js';
import { HrWorkdayService } from './hr-workday.service.js';

/** Start of the local day `offset` days after `isoDate`, as a UTC instant. */
function localMidnight(
  timezone: string,
  isoDate: string,
  offset: number,
): Date {
  const [year, month, day] = isoDate.split('-').map(Number);
  return zonedWallClockToUtc(timezone, year, month, day + offset, 0, 0);
}

/**
 * Open scheduled orders of one employee that overlap a leave range (AUT-3105):
 * any length of range, every site the caller is a member of, assigned on the order or on one of its tasks.
 */
@Injectable()
export class HrLeavePlannedOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly identityService: HrIdentityService,
    private readonly workdayService: HrWorkdayService,
    private readonly siteContext: SiteContextService,
    private readonly siteScope: HrSiteScopeService,
  ) {}

  async listPlannedOrders(
    query: QueryLeavePlannedOrdersDto,
  ): Promise<LeavePlannedOrdersResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const employeeId = await this.resolveEmployeeId(tenantId, query.employeeId);
    // Same date rules as the leave preview and booking.
    splitDateRangeByYear(query.startOn, query.endOn);
    const [{ timezone }, siteIds, activeSite] = await Promise.all([
      this.workdayService.loadTenantCalendar(tenantId),
      this.siteContext.listAuthorizedSiteIds(),
      this.siteContext.tryGetSite(),
    ]);
    const from = localMidnight(timezone, query.startOn, 0);
    const to = localMidnight(timezone, query.endOn, 1);

    const orders = await this.prisma.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        status: { in: [...OPEN_ORDER_STATUSES] },
        scheduled_start_at: { lt: to },
        AND: [
          { OR: [{ site_id: { in: siteIds } }, { site_id: null }] },
          {
            OR: [
              { mechanic_id: employeeId },
              {
                tasks: {
                  some: { tenant_id: tenantId, mechanic_id: employeeId },
                },
              },
            ],
          },
          {
            OR: [
              { scheduled_end_at: { gt: from } },
              { scheduled_end_at: null, scheduled_start_at: { gte: from } },
            ],
          },
        ],
      },
      select: {
        id: true,
        order_number: true,
        site_id: true,
        site: { select: { name: true } },
        scheduled_start_at: true,
        scheduled_end_at: true,
      },
      orderBy: [{ scheduled_start_at: 'asc' }, { order_number: 'asc' }],
    });

    return {
      orders: orders.flatMap((order) =>
        order.scheduled_start_at
          ? [
              {
                orderId: order.id,
                orderNumber: order.order_number,
                siteName: order.site?.name ?? null,
                otherSite:
                  order.site_id !== null && order.site_id !== activeSite?.id,
                scheduledStartAt: order.scheduled_start_at.toISOString(),
                scheduledEndAt: order.scheduled_end_at?.toISOString() ?? null,
              },
            ]
          : [],
      ),
    };
  }

  /** Another employee's orders are for OWNER/ADMIN only, like the preview of their leave. */
  private async resolveEmployeeId(
    tenantId: string,
    requestedId: string | undefined,
  ): Promise<string> {
    if (!requestedId) return (await this.identityService.resolveMe()).id;
    this.identityService.assertOtherEmployeeLeave();
    const employee = await this.prisma.employee.findFirst({
      where: { id: requestedId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!employee) {
      throw new NotFoundException(`Employee ${requestedId} not found`);
    }
    await this.siteScope.assertEmployee(requestedId);
    return employee.id;
  }
}
