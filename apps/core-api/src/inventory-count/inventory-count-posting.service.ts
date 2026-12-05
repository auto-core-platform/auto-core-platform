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
import { LedgerService } from '../inventory/ledger.service.js';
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

function blockedBelowReserved(
  countNumber: string,
  blocked: readonly CountPostingBlockedLine[],
): UnprocessableEntityException {
  const first = blocked[0];
  const names = blocked
    .map((line) => `${line.sku} @ ${line.locationCode}`)
    .join(', ');
  return new UnprocessableEntityException({
    code: 'INVENTORY_COUNT_POSTING_BELOW_RESERVED',
    message: `Posting ${countNumber} would take on-hand below reserved for: ${names}.`,
    sku: first.sku,
    locationCode: first.locationCode,
    lineIds: blocked.map((line) => line.lineId),
  });
}

/** A site-wide count posts hundreds of lines in one transaction. */
const POSTING_TRANSACTION_OPTIONS = {
  maxWait: 10_000,
  timeout: 60_000,
} as const;

@Injectable()
export class InventoryCountPostingService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(LedgerService) private readonly ledger: LedgerService,
    @Inject(AuditService) private readonly audit: AuditService,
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
      if (plan.blocked.length > 0) {
        throw blockedBelowReserved(count.count_number, plan.blocked);
      }
      await this.ledger.recordTransactions(
        plan.rows.map((row) => ({
          itemId: row.itemId,
          locationId: row.locationId,
          quantity: row.difference,
          type: TransactionType.ADJUSTMENT,
          referenceId: count.count_number,
          reason: StockAdjustmentReason.INVENTORY_COUNT,
          createdByUserId: userId,
        })),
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
    // Row-lock the stock of every line first (a no-op write). A concurrent ledger
    // writer inserts its row and then increments this stock row in one transaction,
    // so it either committed both before this point or blocks until we are done.
    // That keeps the stock read and the later-moves read below consistent.
    const keys = lines.map((line) => ({
      catalog_item_id: line.catalog_item_id,
      location_id: line.location_id,
    }));
    if (keys.length > 0) {
      await tx.inventoryStock.updateMany({
        where: { tenant_id: tenantId, site_id: siteId, OR: keys },
        data: { quantity_reserved: { increment: 0 } },
      });
    }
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
            },
          });
    const movesByKey = new Map<string, typeof laterMoves>();
    for (const move of laterMoves) {
      const key = `${move.item_id}|${move.location_id}`;
      movesByKey.set(key, [...(movesByKey.get(key) ?? []), move]);
    }
    return lines.map((line) => {
      const latest = line.entries[0];
      const stock = stockByKey.get(
        `${line.catalog_item_id}|${line.location_id}`,
      );
      const currentOnHand = stock?.quantity_on_hand ?? new Decimal(0);
      return {
        lineId: line.id,
        itemId: line.catalog_item_id,
        locationId: line.location_id,
        sku: line.catalog_item.sku,
        locationCode: line.location.code,
        countedQty: latest.quantity,
        onHandAtCount: onHandAtLedgerSeq(
          currentOnHand,
          movesByKey.get(`${line.catalog_item_id}|${line.location_id}`) ?? [],
          latest.ledger_seq_at_count,
        ),
        currentOnHand,
        currentReserved: stock?.quantity_reserved ?? new Decimal(0),
      };
    });
  }
}
