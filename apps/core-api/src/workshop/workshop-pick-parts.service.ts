import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { PushNotifierService } from '../push/push-notifier.service.js';
import { enqueuePartsReadyNotices } from './workshop-pick-parts-ready.notification.js';
import {
  LocationType,
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { chunkedPromiseAll } from '../common/utils/promise.util.js';
import { AtpService } from '../inventory/atp.service.js';
import { LedgerService } from '../inventory/ledger.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  assertToteNotOccupied,
  loadStagingToteOptions,
  suggestFreeTote,
} from './workshop-staging-tote.helpers.js';
import { assertWorkshopTaskWriteRole } from './workshop-task-scope.js';
import {
  pickChangedConcurrentlyError,
  pickDestinationNotToteError,
  pickEstimateDeclinedError,
  pickOrderNotEligibleError,
  pickToteMismatchError,
} from './workshop-pick-errors.js';
import { loadPickApprovals } from './workshop-pick-approval.js';
import type { PickWorkshopPartsDto } from './dto/pick-workshop-parts.dto.js';
import {
  isOrderPickableNow,
  PICK_WRITE_ORDER_STATUSES,
} from './workshop-pick-window.js';
import { claimPickKey, rememberPickKey } from './workshop-pick-replay.js';
import { lookupPickScanCode } from './workshop-pick-scan-lookup.js';
import { releaseOrderedLineReservations } from './workshop-pick-release-ordered.helpers.js';
import { reportPickBinNotFound } from './workshop-pick-not-found.helpers.js';
import type { ReportPickNotFoundDto } from './dto/pick-not-found.dto.js';
import {
  calculatePickAvailability,
  findPickLineCoverage,
  reserveMissingPickQuantities,
} from './workshop-pick-auto-reserve.helpers.js';
import {
  aggregateRequestedPicks,
  buildLedgerTransactions,
  buildMovedLines,
  buildStagePlans,
  calculateStagedQuantitiesByLine,
  findFullyStagedLineIds,
  loadAndLockPickContext,
  resolveMissingToTotals,
} from './workshop-pick-allocation.helpers.js';
import { bindReservationsToSourceBins } from './workshop-pick-source-bins.helpers.js';
import type {
  LockRowsFn,
  MovedLineResult,
  RequestedPick,
  ResolvePicksFn,
  ReservationSlice,
  SourceStock,
  StagePlan,
} from './workshop-pick-allocation.helpers.js';

import Decimal = Prisma.Decimal;
import { loadStagedBoxes } from './workshop-pick-staged.js';
import { loadOrderPartSuccessors } from './workshop-part-successors.js';

export interface ValidateOrderStagingParams {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  orderId: string;
  destinationLocationId: string;
}

export type SetOrderStagingLocationParams = ValidateOrderStagingParams & {
  heldToteId?: string | null;
};

export interface PersistStageStateContext {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  order?: { id: string };
  orderId?: string;
  destinationLocationId: string;
  /** The tote the order held when the pick was validated. */
  heldToteId?: string | null;
  plans: StagePlan[];
  reservationsByLine: Map<string, ReservationSlice[]>;
  transferGroupId: string;
  fullyStagedLineIds?: Set<string>;
}

function aggregateQuantitiesByStock(
  plans: StagePlan[],
): Array<{ stock: SourceStock; quantity: Decimal }> {
  const quantitiesByStock = new Map<
    string,
    { stock: SourceStock; quantity: Decimal }
  >();
  for (const plan of plans) {
    const existing = quantitiesByStock.get(plan.sourceStock.id);
    if (existing) {
      existing.quantity = existing.quantity.add(plan.quantity);
    } else {
      quantitiesByStock.set(plan.sourceStock.id, {
        stock: plan.sourceStock,
        quantity: plan.quantity,
      });
    }
  }
  return Array.from(quantitiesByStock.values());
}

const PICK_LOCK_TABLES: ReadonlySet<string> = new Set([
  'workshop_tasks',
  'workshop_task_line_items',
  'parts_reservations',
  'inventory_stocks',
  'storage_locations',
]);

export async function lockEntityRows(
  tx: Prisma.TransactionClient,
  tableName:
    | 'workshop_tasks'
    | 'workshop_task_line_items'
    | 'parts_reservations'
    | 'inventory_stocks'
    | 'storage_locations',
  tenantId: string,
  ids: readonly string[],
): Promise<void> {
  if (!PICK_LOCK_TABLES.has(tableName)) {
    throw new RangeError(`Disallowed pick lock table: ${String(tableName)}`);
  }
  const uniqueIds = Array.from(new Set(ids)).sort();
  if (uniqueIds.length === 0) {
    return;
  }

  const tableIdentifier = Prisma.raw(tableName);
  const idList = Prisma.join(uniqueIds);
  // eslint-disable-next-line no-restricted-syntax -- phase-3 lock hierarchy requires sorted tenant-qualified row locks.
  await tx.$queryRaw`
    SELECT id
    FROM ${tableIdentifier}
    WHERE tenant_id = ${tenantId}
      AND id IN (${idList})
    ORDER BY id
    FOR UPDATE
  `;
}

async function updateReservations(
  db: Prisma.TransactionClient | PrismaService,
  tenantId: string,
  plans: StagePlan[],
): Promise<void> {
  await chunkedPromiseAll(plans, async (plan) => {
    const receivedQuantity = plan.reservation.quantity_received.add(
      plan.quantity,
    );
    const data: Prisma.PartsReservationUpdateManyMutationInput = {
      quantity_received: { increment: plan.quantity },
      quantity_staged: { increment: plan.quantity },
      status: receivedQuantity.gte(plan.reservation.quantity)
        ? PartsReservationStatus.STAGED
        : PartsReservationStatus.OPEN,
    };
    if (plan.reservation.quantity_received.eq(0)) {
      data.tote_cost_basis = plan.costBasis;
    }

    const updateResult = await db.partsReservation.updateMany({
      where: {
        tenant_id: tenantId,
        id: plan.reservation.id,
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
        quantity_received: plan.reservation.quantity_received,
      },
      data,
    });
    if (updateResult.count !== 1) {
      throw pickChangedConcurrentlyError(
        `Parts reservation ${plan.reservation.id} changed during staging. Refresh and retry.`,
      );
    }
  });
}

async function updateLineItemStatuses(
  db: Prisma.TransactionClient | PrismaService,
  tenantId: string,
  fullyStagedLineIds: string[],
): Promise<void> {
  if (fullyStagedLineIds.length === 0) {
    return;
  }
  await db.workshopTaskLineItem.updateMany({
    where: {
      tenant_id: tenantId,
      id: { in: fullyStagedLineIds },
      type: WorkshopLineItemType.PART,
      part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
    },
    data: { part_execution_status: WorkshopPartLineExecutionStatus.STAGED },
  });
}

async function incrementTaskVersions(
  db: Prisma.TransactionClient | PrismaService,
  tenantId: string,
  taskIds: string[],
): Promise<void> {
  const versionUpdate = await db.workshopTask.updateMany({
    where: { tenant_id: tenantId, id: { in: taskIds } },
    data: { line_items_version: { increment: 1 } },
  });
  if (versionUpdate.count !== taskIds.length) {
    throw pickChangedConcurrentlyError(
      'Workshop task changed during pick execution. Refresh and retry.',
    );
  }
}

/** The order may be picked now (day window for planned ones) and into this tote. */
async function assertPickableInTote(
  db: Prisma.TransactionClient | PrismaService,
  tenantId: string,
  siteId: string,
  order: {
    id: string;
    status: WorkshopOrderStatus;
    scheduled_start_at: Date | null;
    staging_location_id: string | null;
  },
  destinationLocationId: string,
): Promise<void> {
  if (!(await isOrderPickableNow(db, tenantId, siteId, order))) {
    throw pickOrderNotEligibleError(order.status);
  }
  const approvals = await loadPickApprovals(db, tenantId, siteId, order.id);
  if (approvals.get(order.id) === 'DECLINED') {
    throw pickEstimateDeclinedError();
  }
  if (
    order.staging_location_id &&
    order.staging_location_id !== destinationLocationId
  ) {
    throw pickToteMismatchError();
  }
}

@Injectable()
export class WorkshopPickPartsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(LedgerService) private readonly ledgerService: LedgerService,
    @Inject(AtpService) private readonly atpService: AtpService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(PushNotifierService)
    private readonly pushNotifier: PushNotifierService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {
    void this.prisma;
    void this.ledgerService;
    void this.atpService;
    void this.tenantContext;
    void this.siteContext;
  }

  /** Fehlmenge per pickable line of the order at the active site, before anyone picks (read only). */
  async getPickAvailability(orderId: string) {
    const lines = await calculatePickAvailability(
      this.prisma,
      await this.tenantContext.getTenantId(),
      await this.siteContext.getSiteId(),
      orderId,
    );
    if (!lines) {
      throw new NotFoundException(`Workshop order ${orderId} not found`);
    }
    return { lines };
  }

  /** AUT-4092: the boxes of the active site that still hold parts. */
  async getStagedBoxes() {
    return {
      data: await loadStagedBoxes(
        this.prisma,
        await this.tenantContext.getTenantId(),
        await this.siteContext.getSiteId(),
      ),
    };
  }

  /** AUT-4058: successors of the superseded parts on the order, for the line and the pick drawer. */
  async getPartSuccessors(orderId: string) {
    return loadOrderPartSuccessors(
      this.prisma,
      await this.tenantContext.getTenantId(),
      await this.siteContext.getSiteId(),
      orderId,
    );
  }

  /** "Aus Lager nehmen": frees the part line from its requisition/purchase-order binding so it can be picked. */
  async releaseOrderedLine(orderId: string, lineId: string) {
    assertWorkshopTaskWriteRole(this.tenantContext, 'Releasing ordered parts');
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const released = await this.prisma.$transaction((tx) =>
      releaseOrderedLineReservations(tx, tenantId, siteId, orderId, lineId),
    );
    return { lineId, released: released.toString() };
  }

  /** "Nicht gefunden" (AUT-4108): the bin holds less than the system says. */
  async reportNotFound(
    orderId: string,
    lineId: string,
    dto: ReportPickNotFoundDto,
  ) {
    assertWorkshopTaskWriteRole(this.tenantContext, 'Reporting a missing part');
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const uid = this.tenantContext.getAuthenticatedUser()?.userId;
    const user = uid
      ? await this.prisma.user.findFirst({
          where: { firebaseUid: uid },
          select: { id: true },
        })
      : null;
    return this.prisma.$transaction((tx) =>
      reportPickBinNotFound(tx, this.atpService, this.audit, {
        tenantId,
        siteId,
        orderId,
        lineId,
        locationId: dto.locationId,
        countedQuantity: new Decimal(dto.countedQuantity),
        userId: user?.id ?? null,
      }),
    );
  }

  /** Which of the given orders have a Fehlmenge at the active site (one request for a whole queue page). */
  async getPickShortageOrderIds(orderIds: string[]) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    // AUT-4116: one batched read for the page; counts every task, like the pick window.
    const coverage = await findPickLineCoverage(
      this.prisma,
      tenantId,
      siteId,
      [...new Set(orderIds)],
      { includeDoneTasks: true },
    );
    const short = new Set(
      [...coverage.values()]
        .filter((line) => line.shortage.gt(0))
        .map((line) => line.orderId),
    );
    return {
      shortageOrderIds: [...new Set(orderIds)].filter((id) => short.has(id)),
    };
  }

  /** AUT-4097: the article behind a scanned code, for the message about a foreign part. */
  async lookupScanCode(orderId: string, code: string) {
    return lookupPickScanCode(
      this.prisma,
      await this.tenantContext.getTenantId(),
      await this.siteContext.getSiteId(),
      orderId,
      code,
    );
  }

  /** Staging totes of the active site with the holding order, and the free one to preselect. */
  async getStagingTotes(orderId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const order = await this.prisma.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: { id: true, staging_location_id: true },
    });
    if (!order) {
      throw new NotFoundException(`Workshop order ${orderId} not found`);
    }
    const totes = await loadStagingToteOptions(
      this.prisma,
      tenantId,
      siteId,
      orderId,
      order.staging_location_id,
    );
    // The order's own tote stays usable even when another order also holds it (legacy shared totes).
    const options = totes.map((tote) =>
      tote.id === order.staging_location_id
        ? { ...tote, occupiedByOrderNumber: null }
        : tote,
    );
    const own = options.find((tote) => tote.id === order.staging_location_id);
    return {
      totes: options,
      suggestedLocationId: own?.id ?? suggestFreeTote(options)?.id ?? null,
    };
  }

  /** Free tote with the lowest code for an order without one (scanner path); same rule as the drawer. */
  async findFreeToteId(): Promise<string | null> {
    const totes = await loadStagingToteOptions(
      this.prisma,
      await this.tenantContext.getTenantId(),
      await this.siteContext.getSiteId(),
    );
    return suggestFreeTote(totes)?.id ?? null;
  }

  /**
   * "Zurück ins Lager" for a cancelled or stopped order: the box is empty again, so the order lets go of its tote.
   * Stock was already booked back when the order ended. Repeating it is harmless.
   */
  async confirmBoxReturned(orderId: string) {
    assertWorkshopTaskWriteRole(this.tenantContext, 'Returning a staged box');
    const scope = {
      id: orderId,
      tenant_id: await this.tenantContext.getTenantId(),
      site_id: await this.siteContext.getSiteId(),
    };
    const { count } = await this.prisma.workshopOrder.updateMany({
      where: {
        ...scope,
        OR: [
          { status: WorkshopOrderStatus.CANCELLED },
          { aborted_at: { not: null } },
        ],
      },
      data: { staging_location_id: null },
    });
    if (count === 0) {
      // Nothing was cancelled under this id: say whether the order is unknown or in another status.
      const order = await this.prisma.workshopOrder.findFirst({
        where: scope,
        select: { status: true },
      });
      if (!order) {
        throw new NotFoundException(`Workshop order ${orderId} not found`);
      }
      throw pickOrderNotEligibleError(order.status);
    }
    return { orderId };
  }

  /** With a key the booking happens once: a repeat answers like the first request (AUT-4085). */
  async pickParts(
    orderId: string,
    dto: PickWorkshopPartsDto,
    idempotencyKey?: string,
  ) {
    return this.executePick(
      orderId,
      dto.destinationLocationId,
      aggregateRequestedPicks(dto.items),
      undefined,
      idempotencyKey === undefined ? undefined : { key: idempotencyKey, dto },
    );
  }

  /**
   * Brings the issued total of each line (staged plus consumed) up to `totals`. The difference is computed
   * after `pickParts` has locked the lines and reservations, so a pick that commits in between is never issued
   * twice (ADR-0044 section 10). A line already at or above its total is left alone.
   */
  async pickPartsToTotals(
    orderId: string,
    destinationLocationId: string,
    totals: ReadonlyMap<string, Decimal>,
  ) {
    const requestedPicks = new Map<string, RequestedPick>(
      [...totals].map(([lineId, quantity]) => [
        lineId,
        { workshopTaskLineItemId: lineId, quantity },
      ]),
    );
    return this.executePick(
      orderId,
      destinationLocationId,
      requestedPicks,
      resolveMissingToTotals,
    );
  }

  private async executePick(
    orderId: string,
    destinationLocationId: string,
    requestedPicks: Map<string, RequestedPick>,
    resolvePicks: ResolvePicksFn = (_tx, _tenantId, picks) =>
      Promise.resolve(picks),
    replay?: { key: string; dto: PickWorkshopPartsDto },
  ) {
    assertWorkshopTaskWriteRole(this.tenantContext, 'Picking workshop parts');
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();

    const pushRowIds: string[] = [];
    const result = await this.prisma.$transaction(async (tx) => {
      // Before any order check: a repeat must answer even after the first booking changed the order.
      const booked =
        replay &&
        (await claimPickKey(tx, { tenantId, siteId, orderId, ...replay }));
      if (booked) return booked;
      const { order, destinationLocation } =
        await this.validateOrderAndStagingLocation({
          tx,
          tenantId,
          siteId,
          orderId,
          destinationLocationId,
        });
      const lockRowsFn: LockRowsFn = lockEntityRows;

      const { lines, reservationsByLine } = await loadAndLockPickContext(
        tx,
        tenantId,
        orderId,
        requestedPicks,
        lockRowsFn,
      );
      const picks = await resolvePicks(tx, tenantId, requestedPicks);
      if (picks.size === 0) {
        return {
          id: order.id,
          stagingLocationId: destinationLocation.id,
          transferGroupId: '',
          movedLines: [] as MovedLineResult[],
        };
      }
      await bindReservationsToSourceBins(
        {
          tx,
          atp: this.atpService,
          lockRows: lockRowsFn,
          tenantId,
          siteId,
        },
        lines,
        reservationsByLine,
        picks,
      );
      await reserveMissingPickQuantities(
        tx,
        this.atpService,
        lockRowsFn,
        tenantId,
        siteId,
        lines,
        reservationsByLine,
        picks,
      );
      const plans = await buildStagePlans(
        tx,
        tenantId,
        siteId,
        destinationLocation.id,
        lines,
        reservationsByLine,
        picks,
        lockRowsFn,
      );
      const transferGroupId = `WO-PICK-${order.id}-${Date.now()}`;
      const ledgerTransactions = buildLedgerTransactions(
        plans,
        destinationLocation.id,
        transferGroupId,
      );

      await this.releaseReservedStock(tx, plans);
      await this.ledgerService.recordTransactions(ledgerTransactions, tx);
      const staged = await this.persistStageState({
        tx,
        tenantId,
        siteId,
        order,
        orderId: order.id,
        destinationLocationId: destinationLocation.id,
        heldToteId: order.staging_location_id,
        plans,
        reservationsByLine,
        transferGroupId,
      });

      pushRowIds.push(...staged.pushRowIds);
      if (replay) {
        await rememberPickKey(tx, tenantId, replay.key, transferGroupId);
      }
      return {
        id: order.id,
        stagingLocationId: destinationLocation.id,
        transferGroupId,
        movedLines: staged.movedLines,
      };
    });
    await this.pushNotifier.wakeUp(tenantId, pushRowIds);
    return result;
  }

  private async validateOrderAndStagingLocation(
    params: ValidateOrderStagingParams,
  ) {
    const { tx, tenantId, siteId, orderId, destinationLocationId } = params;
    const db = tx ?? this.prisma;
    const order = await db.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: {
        id: true,
        site_id: true,
        status: true,
        scheduled_start_at: true,
        staging_location_id: true,
      },
    });

    if (!order) {
      throw new NotFoundException(`Workshop order ${orderId} not found`);
    }
    if (order.site_id !== siteId) {
      throw new NotFoundException(`Workshop order ${orderId} not found`);
    }
    await assertPickableInTote(
      db,
      tenantId,
      siteId,
      order,
      destinationLocationId,
    );

    const destinationLocation = await db.storageLocation.findFirst({
      where: {
        id: destinationLocationId,
        tenant_id: tenantId,
        site_id: siteId,
        deletedAt: null,
        site: { is_active: true },
      },
      select: {
        id: true,
        type: true,
        deletedAt: true,
        site_id: true,
      },
    });

    if (!destinationLocation) {
      throw new NotFoundException(
        `Destination location ${destinationLocationId} is not available in the active site`,
      );
    }
    if (destinationLocation.type !== LocationType.staging_tote) {
      throw pickDestinationNotToteError();
    }
    // Only a first assignment needs a free tote; an order keeps the tote it already holds. The row lock
    // serializes two picks that want the same free tote until the first one has set it on its order.
    if (!order.staging_location_id) {
      await lockEntityRows(tx, 'storage_locations', tenantId, [
        destinationLocationId,
      ]);
      await assertToteNotOccupied(
        db,
        tenantId,
        siteId,
        orderId,
        destinationLocationId,
      );
    }

    return { order, destinationLocation };
  }

  private async releaseReservedStock(
    tx: Prisma.TransactionClient,
    plans: StagePlan[],
  ): Promise<void> {
    const stockReleases = aggregateQuantitiesByStock(plans);
    await chunkedPromiseAll(stockReleases, async ({ stock, quantity }) => {
      try {
        await this.atpService.releaseOnHand(
          { stockId: stock.id, quantity },
          tx ?? this.prisma,
        );
      } catch (error) {
        if (error instanceof ConflictException) {
          throw pickChangedConcurrentlyError(
            `Inventory ATP changed before staging stock ${stock.id}. Refresh and retry.`,
          );
        }
        throw error;
      }
    });
  }

  private async setOrderStagingLocation(
    params: SetOrderStagingLocationParams,
  ): Promise<void> {
    const { tx, tenantId, siteId, orderId, destinationLocationId } = params;
    const db = tx ?? this.prisma;
    // A tote the order held at validation must still be its own: released meanwhile, another order may have it.
    const toteCondition: Prisma.WorkshopOrderWhereInput = params.heldToteId
      ? { staging_location_id: destinationLocationId }
      : {
          OR: [
            { staging_location_id: null },
            { staging_location_id: destinationLocationId },
          ],
        };
    const orderUpdateResult = await db.workshopOrder.updateMany({
      where: {
        tenant_id: tenantId,
        id: orderId,
        site_id: siteId,
        // The day window was checked before the pick; a reschedule in between only turns the row into "Zurück ins Lager".
        status: { in: PICK_WRITE_ORDER_STATUSES },
        ...toteCondition,
      },
      data: { staging_location_id: destinationLocationId },
    });
    if (orderUpdateResult.count === 0) {
      throw pickChangedConcurrentlyError(
        'Workshop order changed during pick execution. Refresh and retry.',
      );
    }
  }

  private async persistStageState(ctx: PersistStageStateContext) {
    const {
      tx,
      tenantId,
      siteId,
      destinationLocationId,
      plans,
      reservationsByLine,
      transferGroupId,
    } = ctx;
    const orderId = ctx.orderId ?? ctx.order?.id;
    if (!orderId) {
      throw pickChangedConcurrentlyError(
        'Workshop order ID missing from staging context',
      );
    }

    const db = tx ?? this.prisma;
    await updateReservations(db, tenantId, plans);

    const stagedByLine = calculateStagedQuantitiesByLine(
      plans,
      reservationsByLine,
    );
    const fullyStagedLineIds =
      ctx.fullyStagedLineIds ?? findFullyStagedLineIds(plans, stagedByLine);
    await updateLineItemStatuses(
      db,
      tenantId,
      Array.isArray(fullyStagedLineIds)
        ? fullyStagedLineIds
        : [...fullyStagedLineIds],
    );

    const taskIds = [
      ...new Set(plans.map((plan) => plan.line.workshop_task_id)),
    ];
    await incrementTaskVersions(db, tenantId, taskIds);

    await this.setOrderStagingLocation({
      tx: db,
      tenantId,
      siteId,
      orderId,
      destinationLocationId,
      heldToteId: ctx.heldToteId,
    });

    // After the tote is set, so the notice of an order's first pick names it.
    const pushRowIds = await enqueuePartsReadyNotices(db, this.pushNotifier, {
      tenantId,
      siteId,
      taskIds,
    });
    const movedLines = buildMovedLines(plans, transferGroupId);
    return { movedLines, pushRowIds };
  }
}
