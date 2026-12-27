import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { assertStockQuantityWithinLimit } from '../inventory/stock-quantity-limit.js';
import {
  AuditLogAction,
  InventoryCountScope,
  InventoryCountStatus,
  Prisma,
  StockAdjustmentReason,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { STOCK_ENABLED_LOCATION_TYPES } from '../inventory/ledger.service.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  AddInventoryCountLinesDto,
  CompleteInventoryCountDto,
  CreateInventoryCountDto,
  PostInventoryCountDto,
  RequestInventoryRecountDto,
  WriteInventoryCountEntryDto,
} from './dto/inventory-count.dto.js';
import type {
  InventoryCountPostingPreviewDto,
  InventoryCountPostResponseDto,
  InventoryCountResponseDto,
} from './dto/inventory-count-response.dto.js';
import {
  markCounterFinished,
  parseAndAssertCountedAt,
  recordCountEntry,
  recordZeroEntries,
} from './inventory-count-entry.js';
import {
  assertQueuedEntryIsCurrent,
  claimEntry,
  clampQueuedCountedAt,
  isConcurrentReplay,
  isReplayedEntry,
} from './inventory-count-entry-replay.js';
import { loadLineProgress } from './inventory-count-line-progress.js';
import { assertEffectiveDateInRange } from './inventory-count-effective-date.js';
import { resolveInventoryCountName } from './inventory-count-default-name.js';
import { allocateInventoryCountNumber } from './inventory-count-number.util.js';
import { InventoryCountCostService } from './inventory-count-cost.service.js';
import {
  InventoryCountPostingService,
  type CountLineState,
} from './inventory-count-posting.service.js';
import { snapshotCountScope } from './inventory-count-scope.helpers.js';
import {
  filterZeroableUncountedLineIds,
  loadStagingContextForLines,
} from './inventory-count-staging.helpers.js';
import {
  INVENTORY_COUNT_ACTOR_INCLUDE,
  INVENTORY_COUNT_INCLUDE,
  lineCostKey,
  serializeInventoryCount,
  type InventoryCountWithLines,
  type LineCostByKey,
} from './inventory-count-serializer.js';
import {
  assertNoOverlappingCount,
  lockSiteCounts,
} from './inventory-count-overlap.js';
import {
  invalidCountState,
  type CountAccess,
  transitionInventoryCount,
} from './inventory-count-transitions.js';

import Decimal = Prisma.Decimal;

const { OPEN, COUNTING, DRAFT, COMPLETED, CANCELLED } = InventoryCountStatus;

/** Scope and its root / item inputs must agree (shape only, no database). */
function assertScopeShape(dto: CreateInventoryCountDto): void {
  const needsRoot =
    dto.scope === InventoryCountScope.WAREHOUSE ||
    dto.scope === InventoryCountScope.LOCATION_SUBTREE;
  if (needsRoot !== Boolean(dto.rootLocationId)) {
    throw new BadRequestException(
      'rootLocationId is required for, and only allowed on, warehouse and location subtree counts.',
    );
  }
  const hasItems = (dto.itemIds?.length ?? 0) > 0;
  if ((dto.scope === InventoryCountScope.ITEM_LIST) !== hasItems) {
    throw new BadRequestException(
      'itemIds are required for, and only allowed on, an item list count.',
    );
  }
}

@Injectable()
export class InventoryCountService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InventoryCountPostingService)
    private readonly posting: InventoryCountPostingService,
    @Inject(InventoryCountCostService)
    private readonly costs: InventoryCountCostService,
    @Inject(PermissionResolver)
    private readonly permissions: PermissionResolver,
  ) {}

  async list(): Promise<InventoryCountResponseDto[]> {
    const { tenantId, siteId } = await this.access();
    const counts = await this.prisma.inventoryCount.findMany({
      where: { tenant_id: tenantId, site_id: siteId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: INVENTORY_COUNT_ACTOR_INCLUDE,
      take: 200,
    });
    const progress = await loadLineProgress(
      this.prisma,
      tenantId,
      counts.map((count) => count.id),
    );
    return counts.map((count) =>
      serializeInventoryCount(
        { ...count, lines: [] },
        progress.get(count.id) ?? { lineCount: 0, countedLineCount: 0 },
      ),
    );
  }

  async detail(id: string): Promise<InventoryCountResponseDto> {
    const access = await this.access();
    return this.load(this.prisma, access, id);
  }

  async create(
    dto: CreateInventoryCountDto,
  ): Promise<InventoryCountResponseDto> {
    const access = await this.access();
    const userId = await this.resolveUserId();
    assertEffectiveDateInRange(dto.effectiveDate);
    const rootName = await this.assertScopeInputs(access, dto);
    const description = resolveInventoryCountName({
      typed: dto.description,
      effectiveDate: dto.effectiveDate,
      areaName: rootName ?? (await this.siteName(access)),
    });
    const id = await this.prisma.$transaction(async (tx) => {
      const countNumber = await allocateInventoryCountNumber(
        tx,
        access.tenantId,
      );
      const created = await tx.inventoryCount.create({
        data: {
          tenant_id: access.tenantId,
          site_id: access.siteId,
          count_number: countNumber,
          description,
          scope: dto.scope,
          root_location_id: dto.rootLocationId ?? null,
          item_ids: dto.itemIds ?? [],
          effective_date: new Date(dto.effectiveDate.slice(0, 10)),
          blind_count: dto.blindCount ?? false,
          created_by_user_id: userId,
        },
        select: { id: true },
      });
      await this.auditCount(tx, created.id, 'inventory_count.create', {
        countNumber,
      });
      return created.id;
    });
    return this.load(this.prisma, access, id);
  }

  async open(id: string): Promise<InventoryCountResponseDto> {
    const access = await this.access();
    const userId = await this.resolveUserId();
    await this.prisma.$transaction(async (tx) => {
      await lockSiteCounts(tx, access);
      await transitionInventoryCount(tx, access, id, [DRAFT], OPEN, {
        opened_at: new Date(),
        opened_by_user_id: userId,
      });
      const count = await tx.inventoryCount.findFirstOrThrow({
        where: { id, tenant_id: access.tenantId, site_id: access.siteId },
      });
      const seeds = await snapshotCountScope(tx, {
        tenantId: access.tenantId,
        siteId: count.site_id,
        scope: count.scope,
        rootLocationId: count.root_location_id,
        itemIds: count.item_ids,
      });
      await tx.inventoryCountLine.createMany({
        data: seeds.map((seed) => ({
          tenant_id: access.tenantId,
          count_id: id,
          site_id: count.site_id,
          catalog_item_id: seed.catalogItemId,
          location_id: seed.locationId,
          expected_qty_snapshot: seed.expectedQty,
        })),
      });
      await assertNoOverlappingCount(tx, access, id, seeds);
      await this.auditCount(tx, id, 'inventory_count.open', {
        lines: seeds.length,
      });
    });
    return this.load(this.prisma, access, id);
  }

  async addLines(
    id: string,
    dto: AddInventoryCountLinesDto,
  ): Promise<InventoryCountResponseDto> {
    const access = await this.access();
    await this.prisma.$transaction(async (tx) => {
      await lockSiteCounts(tx, access);
      const count = await this.requireStatus(tx, access, id, [OPEN, COUNTING]);
      await this.assertLineTargets(tx, access, dto);
      await assertNoOverlappingCount(tx, access, id, dto.lines);
      const stocks = await tx.inventoryStock.findMany({
        where: {
          tenant_id: access.tenantId,
          site_id: access.siteId,
          catalog_item_id: { in: dto.lines.map((line) => line.catalogItemId) },
          location_id: { in: dto.lines.map((line) => line.locationId) },
        },
      });
      const onHand = new Map(
        stocks.map((stock) => [
          `${stock.catalog_item_id}|${stock.location_id}`,
          stock.quantity_on_hand,
        ]),
      );
      await tx.inventoryCountLine.createMany({
        skipDuplicates: true,
        data: dto.lines.map((line) => ({
          tenant_id: access.tenantId,
          count_id: count.id,
          site_id: access.siteId,
          catalog_item_id: line.catalogItemId,
          location_id: line.locationId,
          expected_qty_snapshot:
            onHand.get(`${line.catalogItemId}|${line.locationId}`) ??
            new Decimal(0),
          added_on_scanner: line.addedOnScanner ?? false,
          added_on_web: line.addedOnWeb ?? false,
        })),
      });
    });
    return this.load(this.prisma, access, id);
  }

  async writeEntry(
    id: string,
    lineId: string,
    dto: WriteInventoryCountEntryDto,
  ): Promise<InventoryCountResponseDto> {
    assertStockQuantityWithinLimit(dto.quantity);
    const access = await this.access();
    const userId = await this.resolveUserId();
    const request = { lineId, dto };
    try {
      await this.prisma.$transaction(async (tx) => {
        // Before the status check: a resend is answered even after the count was completed.
        if (await isReplayedEntry(tx, access, request)) return;
        const count = await this.requireStatus(tx, access, id, [
          OPEN,
          COUNTING,
        ]);
        const countedAt = parseAndAssertCountedAt(
          clampQueuedCountedAt(dto),
          count.opened_at,
        );
        const line = await tx.inventoryCountLine.findFirst({
          where: { id: lineId, count_id: count.id, tenant_id: access.tenantId },
          select: { id: true, recount_requested: true, updatedAt: true },
        });
        if (!line) {
          throw new NotFoundException(
            `Inventory count line ${lineId} not found`,
          );
        }
        await assertQueuedEntryIsCurrent(tx, access, line, {
          queued: dto.queued,
          countedAt,
        });
        await claimEntry(tx, access, request);
        if (count.status === OPEN) {
          await transitionInventoryCount(tx, access, id, [OPEN], COUNTING);
        }
        await recordCountEntry(tx, access, {
          lineId: line.id,
          quantity: new Decimal(dto.quantity),
          userId,
          installationId: dto.installationId ?? null,
          countedAt,
        });
      });
    } catch (error) {
      if (!isConcurrentReplay(error, dto)) throw error;
    }
    return this.load(this.prisma, access, id);
  }

  /** Marks the caller as finished; the count status does not change. */
  async finishCounter(id: string): Promise<InventoryCountResponseDto> {
    const access = await this.access();
    const userId = await this.resolveUserId();
    if (!userId) {
      throw new ForbiddenException('A counter session needs a user.');
    }
    await this.prisma.$transaction(async (tx) => {
      const count = await this.requireStatus(tx, access, id, [OPEN, COUNTING]);
      await markCounterFinished(tx, count, userId);
    });
    return this.load(this.prisma, access, id);
  }

  /**
   * Completes counting. Lines nobody counted block this with a 409 unless the caller decides
   * `uncountedAsZero`: then each gets a 0 entry in its count trail (AUT-2114), so posting books it.
   */
  async complete(
    id: string,
    dto: CompleteInventoryCountDto = {},
  ): Promise<InventoryCountResponseDto> {
    const access = await this.access();
    const userId = await this.resolveUserId();
    await this.prisma.$transaction(async (tx) => {
      await this.requireStatus(tx, access, id, [COUNTING]);
      const uncounted = await tx.inventoryCountLine.findMany({
        where: {
          tenant_id: access.tenantId,
          site_id: access.siteId,
          count_id: id,
          counted_qty: null,
        },
        select: {
          id: true,
          catalog_item_id: true,
          location_id: true,
          location: { select: { type: true } },
        },
        orderBy: { id: 'asc' },
      });
      if (uncounted.length > 0 && !dto.uncountedAsZero) {
        throw new ConflictException({
          code: 'INVENTORY_COUNT_UNCOUNTED_LINES',
          message: `${uncounted.length} lines are not counted yet.`,
          uncountedCount: String(uncounted.length),
        });
      }
      const zeroLineIds = dto.uncountedAsZero
        ? await filterZeroableUncountedLineIds(tx, access, uncounted)
        : [];
      await recordZeroEntries(tx, access, {
        lineIds: zeroLineIds,
        userId: dto.uncountedAsZero ? userId : null,
      });
      await transitionInventoryCount(tx, access, id, [COUNTING], COMPLETED, {
        completed_at: new Date(),
        completed_by_user_id: userId,
      });
      // Lines sent back but not recounted lose the mark, so the reviewer can ask for them again.
      await tx.inventoryCountLine.updateMany({
        where: {
          count_id: id,
          tenant_id: access.tenantId,
          site_id: access.siteId,
          recount_requested: true,
        },
        data: { recount_requested: false },
      });
      await this.auditCount(tx, id, 'inventory_count.complete', {
        uncountedAsZeroCount: zeroLineIds.length,
        skippedStagedCount: uncounted.length - zeroLineIds.length,
      });
    });
    return this.load(this.prisma, access, id);
  }

  /**
   * Review step: sends the chosen lines back for a recount. The count returns to COUNTING, earlier entries stay,
   * the counters' "finished" marks are cleared so they can report again.
   */
  async requestRecount(
    id: string,
    dto: RequestInventoryRecountDto,
  ): Promise<InventoryCountResponseDto> {
    const access = await this.access();
    const lineIds = [...new Set(dto.lineIds)];
    await this.prisma.$transaction(async (tx) => {
      const found = await tx.inventoryCountLine.count({
        where: {
          id: { in: lineIds },
          count_id: id,
          tenant_id: access.tenantId,
          site_id: access.siteId,
        },
      });
      if (found !== lineIds.length) {
        throw new BadRequestException(
          'Every line must belong to this inventory count.',
        );
      }
      await transitionInventoryCount(tx, access, id, [COMPLETED], COUNTING, {
        completed_at: null,
        completed_by_user_id: null,
        finished_counter_ids: [],
      });
      await tx.inventoryCountLine.updateMany({
        where: {
          id: { in: lineIds },
          count_id: id,
          tenant_id: access.tenantId,
        },
        data: { recount_requested: true },
      });
      await this.auditCount(tx, id, 'inventory_count.recount_request', {
        lineIds,
      });
    });
    return this.load(this.prisma, access, id);
  }

  async post(
    id: string,
    dto: PostInventoryCountDto = {},
  ): Promise<InventoryCountPostResponseDto> {
    const access = await this.access();
    const userId = await this.resolveUserId();
    const recountCount = await this.posting.post(
      access,
      id,
      userId,
      dto.recountLineIds,
    );
    return { ...(await this.load(this.prisma, access, id)), recountCount };
  }

  async cancel(id: string, reason: string): Promise<InventoryCountResponseDto> {
    const access = await this.access();
    const userId = await this.resolveUserId();
    await this.prisma.$transaction(async (tx) => {
      const count = await this.requireStatus(tx, access, id, [
        DRAFT,
        OPEN,
        COUNTING,
        COMPLETED,
      ]);
      if (count.status === COMPLETED) {
        await this.assertMayCancelCompleted();
      }
      await transitionInventoryCount(
        tx,
        access,
        id,
        [count.status],
        CANCELLED,
        {
          cancelled_at: new Date(),
          cancel_reason: reason,
          cancelled_by_user_id: userId,
        },
      );
      await this.auditCount(tx, id, 'inventory_count.cancel', { reason });
    });
    return this.load(this.prisma, access, id);
  }

  /** A count that waits for review and posting is the stock.adjust holder's to cancel, like completing and posting. */
  private async assertMayCancelCompleted(): Promise<void> {
    const user = this.tenantContext.getAuthenticatedUser();
    const effective = await this.permissions.resolveUser(user);
    if (!effective?.permissions.has('stock.adjust')) {
      throw new ForbiddenException(
        'Only users who may post stock adjustments can cancel a completed stocktake.',
      );
    }
  }

  private async access(): Promise<CountAccess> {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    return { tenantId, siteId };
  }

  private async resolveUserId(): Promise<string | null> {
    const uid = this.tenantContext.getAuthenticatedUser()?.userId;
    const user = uid
      ? await this.prisma.user.findFirst({
          where: { firebaseUid: uid },
          select: { id: true },
        })
      : null;
    return user?.id ?? null;
  }

  private async load(
    client: Prisma.TransactionClient | PrismaService,
    access: CountAccess,
    id: string,
  ): Promise<InventoryCountResponseDto> {
    const count = await client.inventoryCount.findFirst({
      where: { id, tenant_id: access.tenantId, site_id: access.siteId },
      include: INVENTORY_COUNT_INCLUDE,
    });
    if (!count) {
      throw new NotFoundException(`Inventory count ${id} not found`);
    }
    const [states, stagingContext] = await Promise.all([
      this.posting.lineStates(access, id, count.status, count.count_number),
      loadStagingContextForLines(client, access, count.lines),
    ]);
    return serializeInventoryCount(
      count,
      undefined,
      states,
      await this.lineCosts(client, access, count, states),
      stagingContext,
    );
  }

  async postingPreview(id: string): Promise<InventoryCountPostingPreviewDto> {
    const preview = await this.posting.preview(await this.access(), id);
    return {
      positionCount: preview.positionCount,
      totalValue: preview.totalValue.toString(),
      effectiveDate: preview.effectiveDate,
      movementsSinceEffectiveDate: preview.movementsSinceEffectiveDate,
      surplusCount: preview.surplusCount,
      surplusValue: preview.surplusValue.toString(),
      shortageCount: preview.shortageCount,
      shortageValue: preview.shortageValue.toString(),
      alreadyBooked: preview.alreadyBooked.map((line) => ({
        lineId: line.lineId,
        sku: line.sku,
        locationCode: line.locationCode,
        bookedByCountNumber: line.bookedByCountNumber ?? '',
      })),
      blocked: preview.blocked.map((line) => ({
        lineId: line.lineId,
        sku: line.sku,
        locationCode: line.locationCode,
        reservedQuantity: line.reservedQuantity.toString(),
        quantityAfterPosting: line.currentOnHand
          .add(line.difference)
          .toString(),
        orders: line.orders.map((order) => ({
          kind: order.kind,
          orderId: order.orderId,
          orderNumber: order.orderNumber,
          quantity: order.quantity.toString(),
        })),
      })),
      blockedValue: preview.blockedValue.toString(),
      topDeviations: preview.topDeviations.map((row) => ({
        lineId: row.lineId,
        difference: row.difference.toString(),
        value: row.value.toString(),
      })),
    };
  }

  /** Posted counts show what was booked, completed counts what posting would book now (lines it books a difference for only); other states show no value. */
  private async lineCosts(
    client: Prisma.TransactionClient | PrismaService,
    access: CountAccess,
    count: InventoryCountWithLines,
    states: ReadonlyMap<string, CountLineState>,
  ): Promise<LineCostByKey> {
    if (count.status === InventoryCountStatus.POSTED) {
      const booked = await client.inventoryTransaction.findMany({
        where: {
          tenant_id: access.tenantId,
          site_id: access.siteId,
          reference_id: count.count_number,
          reason: StockAdjustmentReason.INVENTORY_COUNT,
          cost_basis: { not: null },
          value_source: { not: null },
        },
        select: {
          item_id: true,
          location_id: true,
          cost_basis: true,
          value_source: true,
        },
      });
      return new Map(
        booked.flatMap((row) =>
          row.cost_basis && row.value_source
            ? [
                [
                  lineCostKey(row.item_id, row.location_id),
                  {
                    unitCost: row.cost_basis.toString(),
                    valueSource: row.value_source,
                  },
                ] as const,
              ]
            : [],
        ),
      );
    }
    if (count.status !== InventoryCountStatus.COMPLETED) {
      return new Map();
    }
    const differing = count.lines.filter(
      (line) => !(states.get(line.id)?.difference.isZero() ?? true),
    );
    const resolved = await this.costs.resolve(
      client,
      access.tenantId,
      access.siteId,
      differing.map((line) => line.catalog_item_id),
    );
    return new Map(
      differing.flatMap((line) => {
        const cost = resolved.get(line.catalog_item_id);
        return cost
          ? [
              [
                lineCostKey(line.catalog_item_id, line.location_id),
                {
                  unitCost: cost.unitCost.toString(),
                  valueSource: cost.valueSource,
                },
              ] as const,
            ]
          : [];
      }),
    );
  }

  private async requireStatus(
    tx: Prisma.TransactionClient,
    access: CountAccess,
    id: string,
    allowed: readonly InventoryCountStatus[],
  ) {
    const count = await tx.inventoryCount.findFirst({
      where: { id, tenant_id: access.tenantId, site_id: access.siteId },
    });
    if (!count) {
      throw new NotFoundException(`Inventory count ${id} not found`);
    }
    if (!allowed.includes(count.status)) {
      throw invalidCountState(count.status);
    }
    return count;
  }

  private async assertScopeInputs(
    access: CountAccess,
    dto: CreateInventoryCountDto,
  ): Promise<string | undefined> {
    assertScopeShape(dto);
    const rootName = dto.rootLocationId
      ? await this.assertRootLocation(access, dto.rootLocationId)
      : undefined;
    if (dto.itemIds?.length) {
      await this.assertItemsExist(access, dto.itemIds);
    }
    return rootName;
  }

  private async siteName(access: CountAccess): Promise<string> {
    const site = await this.prisma.site.findFirstOrThrow({
      where: { id: access.siteId, tenant_id: access.tenantId },
      select: { name: true },
    });
    return site.name;
  }

  private async assertRootLocation(
    access: CountAccess,
    rootLocationId: string,
  ): Promise<string> {
    const root = await this.prisma.storageLocation.findFirst({
      where: {
        id: rootLocationId,
        tenant_id: access.tenantId,
        site_id: access.siteId,
        deletedAt: null,
      },
      select: { name: true },
    });
    if (!root) {
      throw new BadRequestException('rootLocationId not found on this site.');
    }
    return root.name;
  }

  private async assertItemsExist(
    access: CountAccess,
    itemIds: readonly string[],
  ): Promise<void> {
    const found = await this.prisma.catalogItem.count({
      where: { tenant_id: access.tenantId, id: { in: [...itemIds] } },
    });
    if (found !== itemIds.length) {
      throw new BadRequestException('One or more items do not exist.');
    }
  }

  private async assertLineTargets(
    tx: Prisma.TransactionClient,
    access: CountAccess,
    dto: AddInventoryCountLinesDto,
  ): Promise<void> {
    const itemIds = [...new Set(dto.lines.map((line) => line.catalogItemId))];
    const locationIds = [...new Set(dto.lines.map((line) => line.locationId))];
    const [items, locations] = await Promise.all([
      tx.catalogItem.count({
        where: { tenant_id: access.tenantId, id: { in: itemIds } },
      }),
      tx.storageLocation.count({
        where: {
          tenant_id: access.tenantId,
          site_id: access.siteId,
          deletedAt: null,
          id: { in: locationIds },
          type: { in: [...STOCK_ENABLED_LOCATION_TYPES] },
        },
      }),
    ]);
    if (items !== itemIds.length || locations !== locationIds.length) {
      throw new BadRequestException(
        'Every line needs an existing item and a stock bin on this site.',
      );
    }
  }

  private async auditCount(
    tx: Prisma.TransactionClient,
    id: string,
    source: string,
    after: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.recordTenantMutation(
      {
        entityType: 'INVENTORY_COUNT',
        entityId: id,
        action: AuditLogAction.UPDATE,
        source,
        after,
      },
      tx,
    );
  }
}
