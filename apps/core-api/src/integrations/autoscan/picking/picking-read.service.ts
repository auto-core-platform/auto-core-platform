import { Injectable } from '@nestjs/common';
import { addIsoDays } from '../../../workshop/workshop-planner.time.js';
import {
  BadRequestError,
  NotFoundError,
} from '../../../common/errors/application-errors.js';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { resolveSiteTimeZone } from '../../../sales/helpers/invoice-number.helpers.js';
import { loadCompetitors } from '../../../tyre-storage/tyre-outbound-assignment.read.js';
import { OUTBOUND_LIVE_ORDER_STATUSES } from '../../../tyre-storage/tyre-outbound-assignment.rules.js';
import { loadSiteCalendar } from '../../../tyre-storage/tyre-prepare-target-date.js';
import { localMidnightUtc } from '../../../tyre-storage/tyre-prepare-list.read.js';
import { TyreStorageClock } from '../../../tyre-storage/tyre-storage.clock.js';
import { collectScopeIds } from '../articles/storage-scope.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import { groupPickingLists, openPickingLists } from './picking-lists.js';
import {
  assignmentSelect,
  buildPickingRows,
  type PickingAssignment,
  type PickingCheckout,
} from './picking-rows.js';
import { parsePickingListNumber } from './picking-number.js';
import type { PickingListView } from './picking-view.js';
import { resolvePickingDates } from './picking-window.js';

/**
 * Read side of the tyre hotel picking lists (ADR-0044 section 14). The lists are derived at read time from the
 * explicit outbound assignments of booked orders: one list per site-local day (today and the next working day)
 * and tyre warehouse in the request's scope. Progress is the order-linked checkout event of the assigned set.
 */
@Injectable()
export class ScannerPickingReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly clock: TyreStorageClock,
  ) {}

  /** The home-screen lists: those with a set still to pick. */
  async summaries(target: ScannerSiteTarget): Promise<PickingListView[]> {
    return openPickingLists(await this.lists(target));
  }

  /**
   * Lists for the detail call. The filter is the number a summary row opened: an exact (case-insensitive) match
   * opens that list even when fully picked, so a scan can be verified; otherwise open lists narrow by containment.
   */
  async find(
    target: ScannerSiteTarget,
    filter: string | undefined,
  ): Promise<PickingListView[]> {
    const lists = await this.lists(target);
    const text = filter?.trim().toLowerCase();
    if (!text) {
      return openPickingLists(lists);
    }
    const exact = lists.filter((list) => list.number.toLowerCase() === text);
    if (exact.length > 0) {
      return exact;
    }
    return openPickingLists(lists).filter((list) =>
      list.number.toLowerCase().includes(text),
    );
  }

  /** The list a number names, picked or not; a malformed number is a bad request, an unknown one not found. */
  async open(
    target: ScannerSiteTarget,
    number: string | undefined,
  ): Promise<PickingListView> {
    const text = number?.trim();
    if (!text || !parsePickingListNumber(text)) {
      throw new BadRequestError('Invalid picking list number');
    }
    const found = (await this.lists(target)).find(
      (list) => list.number.toLowerCase() === text.toLowerCase(),
    );
    if (!found) {
      throw new NotFoundError('Picking list not found');
    }
    return found;
  }

  private async lists(target: ScannerSiteTarget): Promise<PickingListView[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const { siteId } = target;
    const timeZone = await resolveSiteTimeZone(this.prisma, tenantId, siteId);
    const [calendar, locations] = await Promise.all([
      loadSiteCalendar(this.prisma, tenantId, siteId),
      this.prisma.storageLocation.findMany({
        where: { site_id: siteId, deletedAt: null },
        select: {
          id: true,
          parent_id: true,
          type: true,
          code: true,
          name: true,
        },
      }),
    ]);
    const dates = resolvePickingDates({
      now: this.clock.now(),
      timeZone,
      calendar,
    });
    const assignments = await this.prisma.tyreSetOutboundAssignment.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        released_at: null,
        workshop_order: {
          status: { in: [...OUTBOUND_LIVE_ORDER_STATUSES] },
          scheduled_start_at: {
            gte: localMidnightUtc(timeZone, dates.today),
            lt: localMidnightUtc(
              timeZone,
              addIsoDays(dates.next ?? dates.today, 1),
            ),
          },
        },
      },
      select: assignmentSelect,
    });
    if (assignments.length === 0) {
      return [];
    }
    const [checkouts, competitors] = await Promise.all([
      this.checkouts(tenantId, assignments),
      loadCompetitors(this.prisma, { tenantId, siteId }, [
        ...new Set(assignments.map((a) => a.tyre_set_id)),
      ]),
    ]);

    const rows = buildPickingRows({
      assignments,
      checkouts,
      competitors,
      locations,
      scope: collectScopeIds(locations, target.warehouseLocationId),
      timeZone,
    });
    return groupPickingLists(rows, dates);
  }

  /** The first order-linked checkout of each assignment's set since it was assigned. */
  private async checkouts(
    tenantId: string,
    assignments: readonly PickingAssignment[],
  ): Promise<Map<string, PickingCheckout>> {
    const events = await this.prisma.tyreSetEvent.findMany({
      where: {
        tenant_id: tenantId,
        event_type: 'CHECK_OUT',
        workshop_order_id: { in: assignments.map((a) => a.workshop_order_id) },
        tyre_set_id: { in: assignments.map((a) => a.tyre_set_id) },
      },
      select: {
        tyre_set_id: true,
        workshop_order_id: true,
        occurred_at: true,
        bin_label: true,
        from_location_id: true,
      },
      orderBy: [{ occurred_at: 'asc' }, { id: 'asc' }],
    });
    const result = new Map<string, PickingCheckout>();
    for (const assignment of assignments) {
      const event = events.find(
        (e) =>
          e.tyre_set_id === assignment.tyre_set_id &&
          e.workshop_order_id === assignment.workshop_order_id &&
          e.occurred_at >= assignment.assigned_at,
      );
      if (event) {
        result.set(assignment.id, event);
      }
    }
    return result;
  }
}
