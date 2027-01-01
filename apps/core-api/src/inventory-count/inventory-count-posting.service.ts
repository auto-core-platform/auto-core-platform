import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  InventoryCountStatus,
  Prisma,
  StockAdjustmentReason,
  TransactionType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { chunkArray } from '../common/utils/promise.util.js';
import { InventoryValuationService } from '../inventory/inventory-valuation.service.js';
import { LedgerService } from '../inventory/ledger.service.js';
import {
  InventoryCountCostService,
  type CountUnitCost,
} from './inventory-count-cost.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  onHandAtLedgerSeq,
  planInventoryCountPosting,
  type CountPostingBlockedLine,
  type CountPostingLineInput,
  type CountPostingPlan,
  type CountPostingReservedLine,
} from './inventory-count-posting.plan.js';
import {
  loadBlockingOrders,
  type BlockingOrder,
} from './inventory-count-blocking-orders.js';
import {
  createRecountCount,
  type RecountCountRef,
} from './inventory-count-recount-followup.js';
import {
  loadStagedQuantitiesByLineKey,
  stagingLineKey,
} from './inventory-count-staging.helpers.js';
import {
  summarizePostingValues,
  type PostingValueSummary,
} from './inventory-count-posting-summary.js';
import {
  countDateOffer,
  lockPostingDate,
  type CountPostingDay,
} from './inventory-count-posting-date.js';
import {
  invalidCountState,
  transitionInventoryCount,
  type CountAccess,
} from './inventory-count-transitions.js';

/** On-hand when the line was counted, and the difference booked (or about to be). */
export interface CountLineState {
  onHandAtCount: Decimal;
  difference: Decimal;
  /** Number of another stocktake that already booked this bin after the entry (completed counts only). */
  alreadyBookedBy?: string;
  /** Net stock movement between counted_at and entry createdAt. */
  movedBetweenCountAndEntry?: Decimal;
}

import Decimal = Prisma.Decimal;

function blockedPosting(
  code: string,
  message: string,
  blocked: readonly CountPostingBlockedLine[],
): UnprocessableEntityException {
  const names = blocked.map((line) => `${line.sku} @ ${line.locationCode}`);
  return new UnprocessableEntityException({
    code,
    message: `${message} ${names.join(', ')}.`,
    sku: blocked[0].sku,
    locationCode: blocked[0].locationCode,
    blockedLines: names.join('; '),
    lineIds: blocked.map((line) => line.lineId),
  });
}

function blockedBelowReserved(
  countNumber: string,
  blocked: readonly CountPostingBlockedLine[],
): UnprocessableEntityException {
  return blockedPosting(
    'INVENTORY_COUNT_POSTING_BELOW_RESERVED',
    `Posting ${countNumber} would take on-hand below reserved for:`,
    blocked,
  );
}

/** Refuses what posting must not book: doubled differences, and reserved shortages the user did not send to a recount. */
function assertPostable(
  countNumber: string,
  plan: CountPostingPlan,
  recountLineIds: readonly string[],
): void {
  if (plan.alreadyBooked.length > 0) {
    throw alreadyBookedByOtherCount(countNumber, plan.alreadyBooked);
  }
  const acknowledged = new Set(recountLineIds);
  if (plan.blocked.some((line) => !acknowledged.has(line.lineId))) {
    throw blockedBelowReserved(countNumber, plan.blocked);
  }
}

export type PreviewBlockedLine = CountPostingReservedLine & {
  orders: BlockingOrder[];
};

/** Another stocktake already posted these bins after they were counted: posting would book the difference twice. */
function alreadyBookedByOtherCount(
  countNumber: string,
  blocked: readonly CountPostingBlockedLine[],
): UnprocessableEntityException {
  return blockedPosting(
    'INVENTORY_COUNT_POSTING_ALREADY_BOOKED',
    `Posting ${countNumber} would book the same difference twice, another stocktake already posted:`,
    blocked,
  );
}

/** Booking needs an average or last purchase cost, like a manual correction: without one the line is blocked. */
function noValuationBasis(
  countNumber: string,
  blocked: readonly CountPostingBlockedLine[],
): UnprocessableEntityException {
  return blockedPosting(
    'INVENTORY_COUNT_POSTING_NO_VALUATION',
    `Posting ${countNumber} needs an average or last purchase cost for:`,
    blocked,
  );
}

/** A site-wide count posts hundreds of lines in one transaction. */
const POSTING_TRANSACTION_OPTIONS = {
  maxWait: 10_000,
  timeout: 60_000,
} as const;

const STOCK_LOCK_CHUNK_SIZE = 2_000;

const MAX_POSTING_ATTEMPTS = 3;

/** A counted bin got a stock row that posting had not locked: the transaction starts over. */
class StockRowsAppearedError extends Error {}

/**
 * The same race one step later: the move committed the row after the check, so the
 * ledger's insert hits the only unique key of inventory_stocks.
 */
function isStockRowInsertConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002' &&
    error.meta?.modelName === 'InventoryStock'
  );
}

type StockKey = { catalog_item_id: string; location_id: string };

interface LockedStockRow {
  id: string;
  catalog_item_id: string;
  location_id: string;
  quantity_on_hand: Decimal;
  quantity_reserved: Decimal;
}

/**
 * Stock rows of exactly these item/bin pairs. Queried as items IN and bins IN
 * (one OR branch per pair is slow for large counts), then filtered to the pairs.
 */
async function findStocksByKeys(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  keys: readonly StockKey[],
) {
  const binsByItem = new Map<string, Set<string>>();
  for (const key of keys) {
    const bins = binsByItem.get(key.catalog_item_id) ?? new Set<string>();
    binsByItem.set(key.catalog_item_id, bins.add(key.location_id));
  }
  const rows = [];
  for (const itemIds of chunkArray(
    [...binsByItem.keys()],
    STOCK_LOCK_CHUNK_SIZE,
  )) {
    const binIds = itemIds.flatMap((itemId) => [...binsByItem.get(itemId)!]);
    const batch = await tx.inventoryStock.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: { in: itemIds },
        location_id: { in: [...new Set(binIds)] },
      },
    });
    rows.push(
      ...batch.filter((row) =>
        binsByItem.get(row.catalog_item_id)?.has(row.location_id),
      ),
    );
  }
  return rows;
}

/**
 * Must run after the moves read. A pair without a locked row has to be still
 * without a row: otherwise a move committed meanwhile is in the moves but not in
 * the on-hand, and posting would book it a second time. Locking the new row here
 * would break the id lock order, so the caller restarts instead.
 */
async function assertNoUnlockedStockRow(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  keys: readonly StockKey[],
  locked: ReadonlyMap<string, unknown>,
): Promise<void> {
  const missing = keys.filter(
    (key) => !locked.has(`${key.catalog_item_id}|${key.location_id}`),
  );
  if (missing.length === 0) {
    return;
  }
  const appeared = await findStocksByKeys(tx, tenantId, siteId, missing);
  if (appeared.length > 0) {
    throw new StockRowsAppearedError(
      'Stock rows of counted bins changed during posting.',
    );
  }
}

/** Row-locks the existing stock rows in blocks in id order (deterministic, deadlock-free among lockers). */
async function lockStockRowsInOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  keys: readonly StockKey[],
): Promise<LockedStockRow[]> {
  if (keys.length === 0) {
    return [];
  }
  const idRows = await findStocksByKeys(tx, tenantId, siteId, keys);
  // Code-unit order equals Postgres ORDER BY id for lowercase UUIDs, so the
  // order also holds across chunks.
  const sortedIds = [...new Set(idRows.map((row) => row.id))].sort();
  if (sortedIds.length === 0) {
    return [];
  }
  const queryRaw = tx['$queryRaw'].bind(tx) as (
    query: TemplateStringsArray,
    ...values: unknown[]
  ) => Promise<LockedStockRow[]>;
  const locked: LockedStockRow[] = [];
  for (const chunk of chunkArray(sortedIds, STOCK_LOCK_CHUNK_SIZE)) {
    const rows = await queryRaw`
      SELECT id, catalog_item_id, location_id, quantity_on_hand, quantity_reserved
      FROM inventory_stocks
      WHERE tenant_id = ${tenantId}
        AND site_id = ${siteId}
        AND id IN (${Prisma.join(chunk)})
      ORDER BY id
      FOR UPDATE
    `;
    if (Array.isArray(rows)) {
      locked.push(...rows);
    }
  }
  return locked;
}

/** AUT-2122: with the tenant's four-eyes rule on, the user who completed a count may not post it. */
async function assertFourEyes(
  tx: Prisma.TransactionClient,
  access: CountAccess,
  countId: string,
  userId: string | null,
): Promise<void> {
  if (!userId) {
    return;
  }
  const count = await tx.inventoryCount.findFirst({
    where: {
      id: countId,
      tenant_id: access.tenantId,
      site_id: access.siteId,
      status: InventoryCountStatus.COMPLETED,
      completed_by_user_id: userId,
    },
    select: { id: true },
  });
  if (!count) {
    return;
  }
  const settings = await tx.financeSettings.findFirst({
    where: { tenant_id: access.tenantId },
    select: { inventory_count_four_eyes: true },
  });
  if (settings?.inventory_count_four_eyes) {
    throw new ConflictException({
      code: 'INVENTORY_COUNT_FOUR_EYES_REQUIRED',
      message: 'A second person must post this inventory count.',
    });
  }
}

/** Rows per INSERT when posting writes the unit values. */
const FREEZE_BATCH_SIZE = 2_000;

/**
 * AUT-3164: keeps the unit value of every counted item with the count. Inserted in chunks: average
 * costs have four decimals, so one update per distinct value would be one statement per item.
 */
async function freezeItemValues(
  tx: Prisma.TransactionClient,
  tenantId: string,
  countId: string,
  costs: ReadonlyMap<string, CountUnitCost>,
): Promise<void> {
  for (const chunk of chunkArray([...costs], FREEZE_BATCH_SIZE)) {
    await tx.inventoryCountItemValue.createMany({
      data: chunk.map(([itemId, cost]) => ({
        tenant_id: tenantId,
        count_id: countId,
        catalog_item_id: itemId,
        unit_value: cost.unitCost,
        value_source: cost.valueSource,
      })),
    });
  }
}

const INVENTORY_COUNT_REASON = StockAdjustmentReason.INVENTORY_COUNT;

@Injectable()
export class InventoryCountPostingService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(LedgerService) private readonly ledger: LedgerService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InventoryValuationService)
    private readonly valuation: InventoryValuationService,
    @Inject(InventoryCountCostService)
    private readonly costs: InventoryCountCostService,
  ) {}

  /**
   * Books one ADJUSTMENT per differing line, on the count date or today (`day`). The status guard runs
   * before the plan, so a concurrent second post fails before touching the ledger.
   */
  async post(
    access: CountAccess,
    countId: string,
    userId: string | null,
    recountLineIds: readonly string[] = [],
    day: CountPostingDay = 'TODAY',
  ): Promise<RecountCountRef | null> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.postInTransaction(
          access,
          countId,
          userId,
          recountLineIds,
          day,
        );
      } catch (error) {
        const retry =
          error instanceof StockRowsAppearedError ||
          isStockRowInsertConflict(error);
        if (!retry || attempt >= MAX_POSTING_ATTEMPTS) {
          throw error;
        }
      }
    }
  }

  private async postInTransaction(
    access: CountAccess,
    countId: string,
    userId: string | null,
    recountLineIds: readonly string[],
    day: CountPostingDay,
  ): Promise<RecountCountRef | null> {
    const { tenantId } = access;
    return this.prisma.$transaction(async (tx) => {
      const postingDate = await lockPostingDate(tx, access, countId, day);
      await assertFourEyes(tx, access, countId, userId);
      await transitionInventoryCount(
        tx,
        access,
        countId,
        [InventoryCountStatus.COMPLETED],
        InventoryCountStatus.POSTED,
        {
          posted_at: new Date(),
          posted_by_user_id: userId,
          posting_date: postingDate,
        },
      );
      const count = await tx.inventoryCount.findFirstOrThrow({
        where: { id: countId, tenant_id: tenantId, site_id: access.siteId },
        select: { count_number: true, site_id: true, blind_count: true },
      });
      const inputs = await this.loadPostingInputs(
        tx,
        tenantId,
        countId,
        count.site_id,
        true,
      );
      const plan = planInventoryCountPosting(inputs);
      assertPostable(count.count_number, plan, recountLineIds);
      // Every counted line, not only the differing ones: the protocol fixes the value of the whole stock.
      const costs = await this.costs.resolve(
        tx,
        tenantId,
        count.site_id,
        inputs.map((input) => input.itemId),
      );
      const unvalued = plan.rows.filter((row) => !costs.has(row.itemId));
      if (unvalued.length > 0) {
        const inputById = new Map(inputs.map((input) => [input.lineId, input]));
        throw noValuationBasis(
          count.count_number,
          unvalued.map((row) => ({
            lineId: row.lineId,
            sku: inputById.get(row.lineId)?.sku ?? '',
            locationCode: inputById.get(row.lineId)?.locationCode ?? '',
          })),
        );
      }
      await freezeItemValues(tx, tenantId, countId, costs);
      await this.ledger.recordTransactions(
        plan.rows.map((row) => {
          const cost = costs.get(row.itemId)!;
          return {
            itemId: row.itemId,
            locationId: row.locationId,
            quantity: row.difference,
            type: TransactionType.ADJUSTMENT,
            referenceId: count.count_number,
            reason: StockAdjustmentReason.INVENTORY_COUNT,
            costBasis: cost.unitCost,
            valueSource: cost.valueSource,
            createdByUserId: userId,
            postingDate,
          };
        }),
        tx,
      );
      const recount =
        plan.blocked.length > 0
          ? await createRecountCount(
              tx,
              access,
              {
                id: countId,
                countNumber: count.count_number,
                blindCount: count.blind_count,
              },
              plan.blocked,
              userId,
            )
          : null;
      await this.audit.recordTenantMutation(
        {
          entityType: 'INVENTORY_COUNT',
          entityId: countId,
          action: AuditLogAction.UPDATE,
          source: 'inventory_count.post',
          after: {
            countNumber: count.count_number,
            adjustments: plan.rows.length,
            postingDate: postingDate.toISOString().slice(0, 10),
            recountCountNumber: recount?.countNumber,
            recountLineIds: plan.blocked.map((line) => line.lineId),
          },
        },
        tx,
      );
      return recount;
    }, POSTING_TRANSACTION_OPTIONS);
  }

  /**
   * Read-only posting plan: what posting would book now, valued at the cost it
   * would be booked at (average, else last EK), without locks or writes. Same plan code as `post`, so dialog and booking cannot diverge.
   */
  async preview(
    access: CountAccess,
    countId: string,
  ): Promise<
    PostingValueSummary & {
      positionCount: number;
      effectiveDate: string;
      countDateBookable: boolean;
      countDateLockedUntil: string | null;
      movementsSinceEffectiveDate: number;
      alreadyBooked: CountPostingBlockedLine[];
      blocked: PreviewBlockedLine[];
      blockedValue: Decimal;
    }
  > {
    const { tenantId, siteId } = access;
    const count = await this.prisma.inventoryCount.findFirst({
      where: { id: countId, tenant_id: tenantId, site_id: siteId },
      select: {
        status: true,
        effective_date: true,
        site: { select: { legal_entity_id: true } },
      },
    });
    if (!count) {
      throw new NotFoundException(`Inventory count ${countId} not found`);
    }
    if (count.status !== InventoryCountStatus.COMPLETED) {
      throw invalidCountState(count.status);
    }
    const inputs = await this.loadPostingInputs(
      this.prisma,
      tenantId,
      countId,
      siteId,
      false,
    );
    const { rows, blocked, alreadyBooked } = planInventoryCountPosting(inputs);
    const costs = await this.costs.resolve(
      this.prisma,
      tenantId,
      siteId,
      [...rows, ...blocked].map((row) => row.itemId),
    );
    const unitCostOf = (itemId: string) => costs.get(itemId)?.unitCost;
    const summary = summarizePostingValues(rows, unitCostOf);
    const ordersOf = await loadBlockingOrders(this.prisma, access, blocked);
    const dayAfterEffective = new Date(count.effective_date);
    dayAfterEffective.setUTCDate(dayAfterEffective.getUTCDate() + 1);
    // Movements after the Stichtag day sit between the count date and the booking.
    const movementsSinceEffectiveDate =
      await this.prisma.inventoryTransaction.count({
        where: {
          tenant_id: tenantId,
          site_id: siteId,
          createdAt: { gte: dayAfterEffective },
        },
      });
    return {
      ...summary,
      positionCount: rows.length,
      effectiveDate: count.effective_date.toISOString().slice(0, 10),
      ...(await countDateOffer(this.prisma, tenantId, count)),
      movementsSinceEffectiveDate,
      alreadyBooked,
      blocked: blocked.map((line) => ({ ...line, orders: ordersOf(line) })),
      blockedValue: summarizePostingValues(blocked, unitCostOf).totalValue,
    };
  }

  /**
   * Per counted line of a completed/posted count: on-hand at the entry and the
   * difference that is booked (posted) or would be booked (completed).
   */
  async lineStates(
    access: CountAccess,
    countId: string,
    status: InventoryCountStatus,
    countNumber: string,
  ): Promise<Map<string, CountLineState>> {
    if (status === InventoryCountStatus.POSTED) {
      return this.postedLineStates(access, countId, countNumber);
    }
    const states = new Map<string, CountLineState>();
    if (
      status !== InventoryCountStatus.COUNTING &&
      status !== InventoryCountStatus.COMPLETED
    ) {
      return states;
    }
    // Counting and completed counts are short-lived, so the movement window
    // since the entries stays bounded. Read-only and not in one transaction:
    // `post` recomputes under lock, this is display only.
    const inputs = await this.loadPostingInputs(
      this.prisma,
      access.tenantId,
      countId,
      access.siteId,
      false,
    );
    for (const input of inputs) {
      states.set(input.lineId, {
        onHandAtCount: input.onHandAtCount,
        difference: input.countedQty.sub(input.onHandAtCount),
        alreadyBookedBy: input.countPostedSinceEntry ?? undefined,
        movedBetweenCountAndEntry: input.movedBetweenCountAndEntry,
      });
    }
    return states;
  }

  /**
   * A posted count is fixed: the booked difference is the sum of its own
   * adjustments, and on-hand at count is counted minus that difference. No scan
   * of the movements since the count, however old it is.
   */
  private async postedLineStates(
    access: CountAccess,
    countId: string,
    countNumber: string,
  ): Promise<Map<string, CountLineState>> {
    const { tenantId, siteId } = access;
    const [lines, booked] = await Promise.all([
      this.prisma.inventoryCountLine.findMany({
        where: {
          tenant_id: tenantId,
          count_id: countId,
          counted_qty: { not: null },
        },
        select: {
          id: true,
          catalog_item_id: true,
          location_id: true,
          counted_qty: true,
          recount_requested: true,
        },
      }),
      this.prisma.inventoryTransaction.groupBy({
        by: ['item_id', 'location_id'],
        where: {
          tenant_id: tenantId,
          site_id: siteId,
          type: TransactionType.ADJUSTMENT,
          reason: INVENTORY_COUNT_REASON,
          reference_id: countNumber,
        },
        _sum: { quantity: true },
      }),
    ]);
    const bookedByKey = new Map(
      booked.map((row) => [
        `${row.item_id}|${row.location_id}`,
        row._sum.quantity ?? new Decimal(0),
      ]),
    );
    const states = new Map<string, CountLineState>();
    for (const line of lines) {
      // Left out of posting and sent to a recount (AUT-3152): nothing was booked.
      if (line.recount_requested) continue;
      const difference =
        bookedByKey.get(`${line.catalog_item_id}|${line.location_id}`) ??
        new Decimal(0);
      states.set(line.id, {
        onHandAtCount: (line.counted_qty ?? new Decimal(0)).sub(difference),
        difference,
      });
    }
    return states;
  }

  /**
   * Manual corrections may use the INVENTORY_COUNT reason too; only moves
   * referencing another count of this site are stocktake postings.
   */
  private async otherCountNumbers(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    countId: string,
    needed: boolean,
  ): Promise<Set<string>> {
    if (!needed) {
      return new Set();
    }
    const others = await tx.inventoryCount.findMany({
      where: { tenant_id: tenantId, site_id: siteId, id: { not: countId } },
      select: { count_number: true },
    });
    return new Set(others.map((other) => other.count_number));
  }

  private async lockLines(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    lines: readonly { catalog_item_id: string; location_id: string }[],
  ): Promise<LockedStockRow[]> {
    await this.valuation.lockForCostDecision(
      tx,
      tenantId,
      [...new Set(lines.map((line) => line.catalog_item_id))].map((itemId) => ({
        siteId,
        itemId,
      })),
    );
    return lockStockRowsInOrder(
      tx,
      tenantId,
      siteId,
      lines.map((line) => ({
        catalog_item_id: line.catalog_item_id,
        location_id: line.location_id,
      })),
    );
  }

  private async loadLaterMovesInChunks(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    lines: readonly { catalog_item_id: string; location_id: string }[],
    minSeq: bigint,
  ) {
    if (lines.length === 0) {
      return [];
    }
    const itemIds = [...new Set(lines.map((line) => line.catalog_item_id))];
    const locationIds = [...new Set(lines.map((line) => line.location_id))];
    const chunks = chunkArray(itemIds, STOCK_LOCK_CHUNK_SIZE);
    const moves: Array<{
      item_id: string;
      location_id: string;
      seq: bigint;
      quantity: Decimal;
      reason: StockAdjustmentReason | null;
      reference_id: string | null;
      createdAt: Date;
    }> = [];
    for (const chunk of chunks) {
      const batch = await tx.inventoryTransaction.findMany({
        where: {
          tenant_id: tenantId,
          site_id: siteId,
          item_id: { in: chunk },
          location_id: { in: locationIds },
          seq: { gt: minSeq },
        },
        orderBy: { seq: 'asc' },
        select: {
          item_id: true,
          location_id: true,
          seq: true,
          quantity: true,
          reason: true,
          reference_id: true,
          createdAt: true,
        },
      });
      moves.push(...batch);
    }
    if (chunks.length > 1) {
      moves.sort((a, b) => (a.seq < b.seq ? -1 : a.seq > b.seq ? 1 : 0));
    }
    return moves;
  }

  private async loadPostingInputs(
    tx: Prisma.TransactionClient,
    tenantId: string,
    countId: string,
    siteId: string,
    lock: boolean,
  ): Promise<CountPostingLineInput[]> {
    const lines = await tx.inventoryCountLine.findMany({
      where: {
        tenant_id: tenantId,
        count_id: countId,
        counted_qty: { not: null },
      },
      include: {
        catalog_item: { select: { sku: true } },
        location: { select: { code: true } },
        entries: {
          orderBy: [{ createdAt: 'desc' }],
          take: 1,
        },
      },
    });
    // Lock order is the ledger writers' order: valuation rows first (this also stops
    // non-transfer writers before they insert a ledger row, even for a missing stock
    // row), then the stock rows by id. A mover then either committed both its ledger
    // row and its stock increment before this point or waits until we are done.
    const lockedStocks = lock
      ? await this.lockLines(tx, tenantId, siteId, lines)
      : [];
    const [stockRows, stagedByKey] = await Promise.all([
      lock
        ? Promise.resolve(lockedStocks)
        : findStocksByKeys(tx, tenantId, siteId, lines),
      loadStagedQuantitiesByLineKey(
        tx,
        tenantId,
        siteId,
        lines.map((line) => line.catalog_item_id),
        lines.map((line) => line.location_id),
      ),
    ]);
    const stockByKey = new Map(
      stockRows.map((stock) => [
        `${stock.catalog_item_id}|${stock.location_id}`,
        stock,
      ]),
    );
    const minSeq = lines.reduce(
      (min, line) =>
        line.entries[0].ledger_seq_at_count < min
          ? line.entries[0].ledger_seq_at_count
          : min,
      lines[0]?.entries[0].ledger_seq_at_count ?? 0n,
    );
    // Chunked set-based read of the moves after the earliest entry; on-hand at an
    // entry is the current on-hand minus the moves booked after its position.
    const laterMoves = await this.loadLaterMovesInChunks(
      tx,
      tenantId,
      siteId,
      lines,
      minSeq,
    );
    if (lock) {
      await assertNoUnlockedStockRow(tx, tenantId, siteId, lines, stockByKey);
    }
    const otherCountNumbers = await this.otherCountNumbers(
      tx,
      tenantId,
      siteId,
      countId,
      laterMoves.some((move) => move.reason === INVENTORY_COUNT_REASON),
    );
    const movesByKey = new Map<string, typeof laterMoves>();
    for (const move of laterMoves) {
      const key = `${move.item_id}|${move.location_id}`;
      const bucket = movesByKey.get(key);
      if (bucket) {
        bucket.push(move);
      } else {
        movesByKey.set(key, [move]);
      }
    }
    return lines.map((line) => {
      const latest = line.entries[0];
      const stock = stockByKey.get(
        `${line.catalog_item_id}|${line.location_id}`,
      );
      const currentOnHand =
        stock?.quantity_on_hand != null
          ? new Decimal(stock.quantity_on_hand)
          : new Decimal(0);
      const moves =
        movesByKey.get(`${line.catalog_item_id}|${line.location_id}`) ?? [];
      const movedBetweenCountAndEntry = moves
        .filter(
          (move) =>
            move.seq > latest.ledger_seq_at_count &&
            move.createdAt <= latest.createdAt,
        )
        .reduce((sum, move) => sum.add(move.quantity), new Decimal(0));
      return {
        lineId: line.id,
        itemId: line.catalog_item_id,
        locationId: line.location_id,
        sku: line.catalog_item.sku,
        locationCode: line.location.code,
        countedQty: latest.quantity,
        onHandAtCount: onHandAtLedgerSeq(
          currentOnHand,
          moves,
          latest.ledger_seq_at_count,
        ),
        countPostedSinceEntry:
          moves.find(
            (move) =>
              move.seq > latest.ledger_seq_at_count &&
              move.reason === INVENTORY_COUNT_REASON &&
              otherCountNumbers.has(move.reference_id ?? ''),
          )?.reference_id ?? null,
        movedBetweenCountAndEntry,
        currentOnHand,
        currentReserved:
          stock?.quantity_reserved != null
            ? new Decimal(stock.quantity_reserved)
            : new Decimal(0),
        currentStaged:
          stagedByKey.get(
            stagingLineKey(line.catalog_item_id, line.location_id),
          ) ?? new Decimal(0),
      };
    });
  }
}
