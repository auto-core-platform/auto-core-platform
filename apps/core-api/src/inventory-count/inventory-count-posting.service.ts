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
  planInventoryCountPosting,
  type CountPostingBlockedLine,
  type CountPostingLineInput,
} from './inventory-count-posting.plan.js';
import { transitionInventoryCount } from './inventory-count-transitions.js';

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
    tenantId: string,
    countId: string,
    userId: string | null,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await transitionInventoryCount(
        tx,
        tenantId,
        countId,
        [InventoryCountStatus.COMPLETED],
        InventoryCountStatus.POSTED,
        { posted_at: new Date() },
      );
      const count = await tx.inventoryCount.findFirstOrThrow({
        where: { id: countId, tenant_id: tenantId },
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
    });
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
    return Promise.all(
      lines.map(async (line) => {
        const latest = line.entries[0];
        const ledgerSum = await tx.inventoryTransaction.aggregate({
          _sum: { quantity: true },
          where: {
            tenant_id: tenantId,
            site_id: siteId,
            item_id: line.catalog_item_id,
            location_id: line.location_id,
            seq: { lte: latest.ledger_seq_at_count },
          },
        });
        const stock = stockByKey.get(
          `${line.catalog_item_id}|${line.location_id}`,
        );
        return {
          lineId: line.id,
          itemId: line.catalog_item_id,
          locationId: line.location_id,
          sku: line.catalog_item.sku,
          locationCode: line.location.code,
          countedQty: latest.quantity,
          onHandAtCount: ledgerSum._sum.quantity ?? new Decimal(0),
          currentOnHand: stock?.quantity_on_hand ?? new Decimal(0),
          currentReserved: stock?.quantity_reserved ?? new Decimal(0),
        };
      }),
    );
  }
}
