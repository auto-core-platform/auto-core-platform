import { ConflictException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { resolveSiteTimeZone } from '../../../sales/helpers/invoice-number.helpers.js';
import { loadCompetitors } from '../../../tyre-storage/tyre-outbound-assignment.read.js';
import {
  TyreStorageService,
  type TyreEventGuard,
} from '../../../tyre-storage/tyre-storage.service.js';
import { formatLocalDate } from '../../../workshop/workshop-planner.time.js';
import { loadScopeIds } from '../articles/storage-scope.js';
import { ScannerBusinessError } from '../scanner-errors.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import { pickingRefusal } from './picking-errors.js';
import type { PickInput } from './picking-input.js';
import { ScannerPickingReadService } from './picking-read.service.js';
import {
  assignmentSelect,
  isPickable,
  type PickingAssignment,
} from './picking-rows.js';
import type { PickingLineView } from './picking-view.js';

/** The assignment as the pick saw it on the list; the commit must still find it exactly so. */
type PickedState = {
  tenantId: string;
  siteId: string;
  assignment: PickingAssignment;
  date: string;
  timeZone: string;
  scope: ReadonlySet<string>;
};

/**
 * Write side of the tyre hotel picking lists (ADR-0044 section 14): a scan of the assigned label checks the one
 * assigned set out of the tyre hotel. It reuses the tyre storage check-out with the linked user and the order,
 * so the order-linked `CHECK_OUT` event is the completion of the line: there is no second record to drift. Every
 * rule is re-checked inside that event's transaction, under a lock on the assignment row (a same-value write).
 */
@Injectable()
export class ScannerPickingWriteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly storage: TyreStorageService,
    private readonly reader: ScannerPickingReadService,
  ) {}

  /**
   * Picks the line once. A line that is already picked (a retry after a timeout, or the twin of a parallel scan)
   * returns as picked without a second event; a line that is gone or changed is refused with a refresh prompt.
   */
  async pick(
    input: PickInput,
    target: ScannerSiteTarget,
  ): Promise<PickingLineView> {
    const { line, date } = await this.lineOf(input, target);
    if (line.pickedAt) {
      return line;
    }
    const state = await this.stateOf(input, date, target);
    try {
      await this.storage.checkOut(
        state.assignment.tyre_set_id,
        { workshopOrderId: state.assignment.workshop_order_id },
        this.guard(state),
      );
    } catch (error) {
      return this.afterRefusal(error, input, target);
    }
    return (await this.lineOf(input, target)).line;
  }

  /** A lost race ends in the winner's result; any other refusal of the pick is the refresh prompt. */
  private async afterRefusal(
    error: unknown,
    input: PickInput,
    target: ScannerSiteTarget,
  ): Promise<PickingLineView> {
    const lost =
      error instanceof ConflictException ||
      (error instanceof ScannerBusinessError &&
        error.soapStatusCode === pickingRefusal('LINE_CHANGED').soapStatusCode);
    if (!lost) {
      throw error;
    }
    const again = await this.lineOf(input, target).catch(() => null);
    if (again?.line.pickedAt) {
      return again.line;
    }
    throw pickingRefusal('LINE_CHANGED');
  }

  /** The line a list and line identity name together; a list the line is not on is a stale or forged request. */
  private async lineOf(
    input: PickInput,
    target: ScannerSiteTarget,
  ): Promise<{ line: PickingLineView; date: string }> {
    const list = await this.reader.open(target, input.listNumber);
    const line = list.lines.find((l) => l.id === input.lineId);
    if (
      !line ||
      (input.setNumber &&
        input.setNumber.toLowerCase() !== line.setNumber.toLowerCase())
    ) {
      throw pickingRefusal('LINE_CHANGED');
    }
    return { line, date: list.date };
  }

  private async stateOf(
    input: PickInput,
    date: string,
    target: ScannerSiteTarget,
  ): Promise<PickedState> {
    const tenantId = await this.tenantContext.getTenantId();
    const assignment = await this.prisma.tyreSetOutboundAssignment.findFirst({
      where: {
        id: input.lineId,
        tenant_id: tenantId,
        site_id: target.siteId,
        released_at: null,
      },
      select: assignmentSelect,
    });
    if (!assignment) {
      throw pickingRefusal('LINE_CHANGED');
    }
    return {
      tenantId,
      siteId: target.siteId,
      assignment,
      date,
      timeZone: await resolveSiteTimeZone(this.prisma, tenantId, target.siteId),
      scope: await loadScopeIds(
        this.prisma,
        target.siteId,
        target.warehouseLocationId,
      ),
    };
  }

  /**
   * Inside the check-out transaction, under a lock on the assignment: it is still open, its order still booked on
   * the list's day, no other live order claims the set, no order-linked check-out exists yet, and the set is
   * stored exactly where the list showed it, in the request's scope.
   */
  private guard(state: PickedState): TyreEventGuard {
    const seen = state.assignment;
    return async (tx) => {
      // A same-value write is the row lock (no raw SQL): it waits for a concurrent pick or release of this
      // assignment and finds nothing to update once the assignment is released.
      const locked = await tx.tyreSetOutboundAssignment.updateMany({
        where: {
          id: seen.id,
          tenant_id: state.tenantId,
          released_at: null,
        },
        data: { assigned_at: seen.assigned_at },
      });
      if (locked.count === 0) {
        throw pickingRefusal('LINE_CHANGED');
      }
      const now = await tx.tyreSetOutboundAssignment.findFirst({
        where: { id: seen.id, released_at: null },
        select: assignmentSelect,
      });
      if (!now || !(await this.stillPickable(tx, now, seen, state))) {
        throw pickingRefusal('LINE_CHANGED');
      }
    };
  }

  private async stillPickable(
    tx: Prisma.TransactionClient,
    now: PickingAssignment,
    seen: PickingAssignment,
    state: PickedState,
  ): Promise<boolean> {
    if (!sameAssignment(now, seen) || !onListDay(now, state)) {
      return false;
    }
    const competitors = await loadCompetitors(
      tx,
      { tenantId: state.tenantId, siteId: state.siteId },
      [now.tyre_set_id],
    );
    const picked = await tx.tyreSetEvent.count({
      where: {
        tyre_set_id: now.tyre_set_id,
        workshop_order_id: now.workshop_order_id,
        event_type: 'CHECK_OUT',
        occurred_at: { gte: now.assigned_at },
      },
    });
    return (
      picked === 0 &&
      isPickable(now, competitors.get(now.tyre_set_id)?.length ?? 0) &&
      sameSource(now, seen, state.scope)
    );
  }
}

/** The same set for the same order as the list showed. */
const sameAssignment = (now: PickingAssignment, seen: PickingAssignment) =>
  now.tyre_set_id === seen.tyre_set_id &&
  now.workshop_order_id === seen.workshop_order_id;

/** The order's appointment is still on the list's site-local day. */
function onListDay(now: PickingAssignment, state: PickedState): boolean {
  const start = now.workshop_order.scheduled_start_at;
  return (
    start !== null && formatLocalDate(start, state.timeZone) === state.date
  );
}

/** The set is stored exactly where the list showed it, inside the request's warehouse scope. */
function sameSource(
  now: PickingAssignment,
  seen: PickingAssignment,
  scope: ReadonlySet<string>,
): boolean {
  const { location_id, bin_label } = now.tyre_set;
  return (
    location_id !== null &&
    location_id === seen.tyre_set.location_id &&
    bin_label === seen.tyre_set.bin_label &&
    scope.has(location_id)
  );
}
