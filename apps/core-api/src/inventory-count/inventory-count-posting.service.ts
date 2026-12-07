import {
  Inject,
  Injectable,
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
import { InventoryValuationService } from '../inventory/inventory-valuation.service.js';
import { LedgerService } from '../inventory/ledger.service.js';
import { InventoryCountCostService } from './inventory-count-cost.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  onHandAtLedgerSeq,
  planInventoryCountPosting,
  type CountPostingBlockedLine,
  type CountPostingLineInput,
} from './inventory-count-posting.plan.js';
import {
  transitionInventoryCount,
  type CountAccess,
} from './inventory-count-transitions.js';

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

/** Row-locks the existing stock rows one by one in id order (deterministic, deadlock-free among lockers). */
async function lockStockRowsInOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  keys: readonly { catalog_item_id: string; location_id: string }[],
): Promise<void> {
  if (keys.length === 0) {
    return;
  }
  const rows = await tx.inventoryStock.findMany({
    where: { tenant_id: tenantId, site_id: siteId, OR: [...keys] },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  await rows.reduce(
    (previous, row) =>
      previous.then(() =>
        tx.inventoryStock
          .updateMany({
            where: { id: row.id, tenant_id: tenantId },
            data: { quantity_reserved: { increment: 0 } },
          })
          .then(() => undefined),
      ),
    Promise.resolve(),
  );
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
   * Books one ADJUSTMENT per differing line, dated now. The status guard runs
   * first, so a concurrent second post fails before touching the ledger.
   */
  async post(
    access: CountAccess,
    countId: string,
    userId: string | null,
  ): Promise<void> {
    const { tenantId } = access;
    await this.prisma.$transaction(async (tx) => {
      await transitionInventoryCount(
        tx,
        access,
        countId,
        [InventoryCountStatus.COMPLETED],
        InventoryCountStatus.POSTED,
        { posted_at: new Date() },
      );
      const count = await tx.inventoryCount.findFirstOrThrow({
        where: { id: countId, tenant_id: tenantId, site_id: access.siteId },
        select: { count_number: true, site_id: true },
      });
      const inputs = await this.loadPostingInputs(
        tx,
        tenantId,
        countId,
        count.site_id,
      );
      const plan = planInventoryCountPosting(inputs);
      if (plan.alreadyBooked.length > 0) {
        throw alreadyBookedByOtherCount(count.count_number, plan.alreadyBooked);
      }
      if (plan.blocked.length > 0) {
        throw blockedBelowReserved(count.count_number, plan.blocked);
      }
      const costs = await this.costs.resolve(
        tx,
        tenantId,
        count.site_id,
        plan.rows.map((row) => row.itemId),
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
          };
        }),
        tx,
      );
      await this.audit.recordTenantMutation(
        {
          entityType: 'INVENTORY_COUNT',
          entityId: countId,
          action: AuditLogAction.UPDATE,
          source: 'inventory_count.post',
          after: {
            countNumber: count.count_number,
            adjustments: plan.rows.length,
          },
        },
        tx,
      );
    }, POSTING_TRANSACTION_OPTIONS);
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

  private async loadPostingInputs(
    tx: Prisma.TransactionClient,
    tenantId: string,
    countId: string,
    siteId: string,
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
          orderBy: [{ counted_at: 'desc' }, { createdAt: 'desc' }],
          take: 1,
        },
      },
    });
    // Lock order is the ledger writers' order: valuation rows first (this also stops
    // non-transfer writers before they insert a ledger row, even for a missing stock
    // row), then the stock rows by id. A mover then either committed both its ledger
    // row and its stock increment before this point or waits until we are done.
    await this.valuation.lockForCostDecision(
      tx,
      tenantId,
      [...new Set(lines.map((line) => line.catalog_item_id))].map((itemId) => ({
        siteId,
        itemId,
      })),
    );
    await lockStockRowsInOrder(
      tx,
      tenantId,
      siteId,
      lines.map((line) => ({
        catalog_item_id: line.catalog_item_id,
        location_id: line.location_id,
      })),
    );
    const stocks = await tx.inventoryStock.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: { in: lines.map((line) => line.catalog_item_id) },
        location_id: { in: lines.map((line) => line.location_id) },
      },
    });
    const stockByKey = new Map(
      stocks.map((stock) => [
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
    // One set-based read of the moves after the earliest entry; on-hand at an
    // entry is the current on-hand minus the moves booked after its position.
    const laterMoves =
      lines.length === 0
        ? []
        : await tx.inventoryTransaction.findMany({
            where: {
              tenant_id: tenantId,
              site_id: siteId,
              item_id: { in: lines.map((line) => line.catalog_item_id) },
              location_id: { in: lines.map((line) => line.location_id) },
              seq: { gt: minSeq },
            },
            select: {
              item_id: true,
              location_id: true,
              seq: true,
              quantity: true,
              reason: true,
              reference_id: true,
            },
          });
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
      const currentOnHand = stock?.quantity_on_hand ?? new Decimal(0);
      const moves =
        movesByKey.get(`${line.catalog_item_id}|${line.location_id}`) ?? [];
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
        countPostedSinceEntry: moves.some(
          (move) =>
            move.seq > latest.ledger_seq_at_count &&
            move.reason === INVENTORY_COUNT_REASON &&
            otherCountNumbers.has(move.reference_id ?? ''),
        ),
        currentOnHand,
        currentReserved: stock?.quantity_reserved ?? new Decimal(0),
      };
    });
  }
}
