import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { ScopeContextSnapshotService } from '../auth/scope-context/scope-context-snapshot.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { resolveOwnPersonFilter } from '../employee/responsible-employee.js';
import {
  cappedWorkshopOrderListCount,
  fetchKeysetListPage,
} from '../common/list-cursor/index.js';
import {
  ORDER_LIST_INCLUDE,
  buildWorkshopOrderListWhere,
  mapWorkshopOrderListRow,
} from './workshop-intake-query.helpers.js';
import { withMissingPartLineIds } from './workshop-missing-parts.js';
import {
  WORKSHOP_ORDER_CURSOR_ENDPOINT,
  assertNoOffsetParams,
  resolveWorkshopOrderCursorLimit,
  resolveWorkshopOrderCursorSort,
  workshopOrderListFilterContext,
  type WorkshopOrderCursorQuery,
} from './workshop-order-list-cursor.js';
import { type WorkshopOrderWithRelations } from './workshop-order.helpers.js';
import { resolveWorkshopDayWindow } from './workshop-order-day-filter.js';

/**
 * Cursor list and capped count of the workshop order list (ADR-0035), both behind the Scope Context
 * (ADR-0038). The offset list stays in {@link WorkshopIntakeService.findAll}.
 */
@Injectable()
export class WorkshopOrderListService {
  constructor(
    private readonly scopeContext: ScopeContextSnapshotService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /** `me` becomes the caller's employee before the snapshot read, which has no employee table. */
  private async withOwnAdvisor<
    Q extends Pick<WorkshopOrderCursorQuery, 'serviceAdvisorIds'>,
  >(query: Q): Promise<Q> {
    if (!query.serviceAdvisorIds) return query;
    const serviceAdvisorIds = await resolveOwnPersonFilter(
      this.prisma,
      this.tenantContext.getAuthenticatedUser(),
      await this.tenantContext.getTenantId(),
      query.serviceAdvisorIds,
    );
    return { ...query, serviceAdvisorIds };
  }

  async findAllWithCursor(
    request: WorkshopOrderCursorQuery,
    scopeContextHeader: string | undefined,
  ) {
    const query = await this.withOwnAdvisor(request);
    let scope = { tenantId: '', siteId: '' };
    const page = await this.scopeContext.read(
      scopeContextHeader,
      { id: 'WorkshopOrdersController.findAll' },
      async ({ tx, siteId, tenantId, scopeContextDigest }) => {
        assertNoOffsetParams(query);
        scope = { tenantId, siteId };
        const { field, direction, config } = resolveWorkshopOrderCursorSort(
          query.sortField,
          query.sortDirection,
        );
        const dayWindow = await resolveWorkshopDayWindow(
          tx,
          tenantId,
          siteId,
          query.workshopDay,
        );
        return fetchKeysetListPage(
          {
            endpoint: WORKSHOP_ORDER_CURSOR_ENDPOINT,
            tenantId,
            siteId,
            scopeContextDigest,
            // The resolved day: a cursor from before site midnight must not continue on the new day of `today`.
            filterHashInput: workshopOrderListFilterContext({
              ...query,
              workshopDay: dayWindow?.gte.toISOString(),
            }),
            sortField: field,
            sortDirection: direction,
            sortConfig: config,
            cursor: query.cursor,
            limit: resolveWorkshopOrderCursorLimit(query.limit),
            baseWhere: buildWorkshopOrderListWhere(
              tenantId,
              siteId,
              query,
              dayWindow,
            ),
          },
          {
            findMany: (where, orderBy, take) =>
              tx.workshopOrder.findMany({
                where: {
                  AND: [where, { tenant_id: tenantId, site_id: siteId }],
                },
                include: ORDER_LIST_INCLUDE,
                orderBy,
                take,
              }),
            // Mapped below: the blocker needs stock, which the snapshot reader does not offer.
            mapRow: (order) => order as WorkshopOrderWithRelations,
            readSortValue: (order, prismaField) =>
              order[prismaField as keyof typeof order],
          },
        );
      },
    );
    const rows = await withMissingPartLineIds(
      this.prisma,
      scope.tenantId,
      scope.siteId,
      page.data,
    );
    return { ...page, data: rows.map((row) => mapWorkshopOrderListRow(row)) };
  }

  /** Same resolver as the list, no keyset and no sort (ADR-0035 §5). */
  async cappedListCount(
    request: Pick<
      WorkshopOrderCursorQuery,
      | 'search'
      | 'customerId'
      | 'vehicleId'
      | 'statuses'
      | 'scheduledFrom'
      | 'scheduledBefore'
      | 'pickupFrom'
      | 'pickupBefore'
      | 'estimateStates'
      | 'mechanicIds'
      | 'serviceAdvisorIds'
      | 'waitingTasks'
      | 'includeDue'
      | 'readyForPickup'
      | 'matchExactNumber'
      | 'workshopDay'
    >,
    scopeContextHeader: string | undefined,
  ) {
    const query = await this.withOwnAdvisor(request);
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'WorkshopOrdersController.cappedCount' },
      async ({ tx, siteId, tenantId }) =>
        cappedWorkshopOrderListCount(
          tx,
          { tenantId, siteId },
          buildWorkshopOrderListWhere(
            tenantId,
            siteId,
            query,
            await resolveWorkshopDayWindow(
              tx,
              tenantId,
              siteId,
              query.workshopDay,
            ),
          ),
        ),
    );
  }
}
