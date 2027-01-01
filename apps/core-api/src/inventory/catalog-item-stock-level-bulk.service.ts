import { BadRequestException, Injectable } from '@nestjs/common';
import { AuditLogAction, type Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { LONG_TRANSACTION } from '../common/prisma/run-with-transaction-retry.js';
import { runWithExplicitSite } from '../common/services/explicit-site.storage.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockCatalogItems } from '../purchase/purchase-lock.helpers.js';
import {
  changeStockLevel,
  planStockLevel,
  sameStockLevel,
  stockLevelAudit,
  toStockLevelValues,
  type StockLevelValues,
} from './catalog-item-stock-level.js';
import type {
  BulkStockLevelDto,
  BulkStockLevelFailureDto,
  BulkStockLevelResponseDto,
} from './dto/bulk-stock-level.dto.js';
import { assertCanMutateInventoryStock } from './inventory-access.guards.js';

type PlanDb = Pick<
  Prisma.TransactionClient,
  'catalogItem' | 'catalogItemStockLevel'
>;

type SiteScope = { tenantId: string; siteId: string };

type PlannedChange = {
  itemId: string;
  updatedAt: Date;
  before: StockLevelValues;
  after: StockLevelValues;
};

type BulkPlan = {
  changes: PlannedChange[];
  unchanged: number;
  failed: BulkStockLevelFailureDto[];
};

/** Code of a refused part; every other error stops the whole request. */
function refusalCode(error: unknown): string {
  if (error instanceof BadRequestException) {
    const response = error.getResponse();
    if (
      typeof response === 'object' &&
      'code' in response &&
      typeof response.code === 'string'
    ) {
      return response.code;
    }
  }
  throw error;
}

function toResponse(
  { changes, unchanged, failed }: BulkPlan,
  applied: boolean,
): BulkStockLevelResponseDto {
  const removed = changes.filter(({ after }) => after.min_stock === null);
  const created = changes.filter(({ before }) => before.min_stock === null);
  return {
    applied,
    created: created.length,
    changed: changes.length - created.length - removed.length,
    removed: removed.length,
    unchanged,
    failed,
  };
}

/** Minimum stock and refill quantity of many parts at one site (AUT-4903). */
@Injectable()
export class CatalogItemStockLevelBulkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly auditService: AuditService,
  ) {}

  async bulkUpdate(dto: BulkStockLevelDto): Promise<BulkStockLevelResponseDto> {
    assertCanMutateInventoryStock(
      this.tenantContext.getAuthenticatedUser()?.role,
    );
    const tenantId = await this.tenantContext.getTenantId();
    // Checks that the site is active and the user works there.
    const siteId = await runWithExplicitSite(dto.siteId, () =>
      this.siteContext.getSiteId(),
    );
    const scope = { tenantId, siteId };
    if (dto.dryRun) {
      return toResponse(await this.plan(this.prisma, scope, dto), false);
    }
    const plan = await this.prisma.$transaction(async (tx) => {
      await lockCatalogItems(tx, tenantId, dto.itemIds);
      const planned = await this.plan(tx, scope, dto);
      for (const change of planned.changes) {
        await this.apply(tx, scope, change);
      }
      return planned;
    }, LONG_TRANSACTION);
    return toResponse(plan, true);
  }

  /** What the request does to each part. One refused part does not stop the others. */
  private async plan(
    db: PlanDb,
    { tenantId, siteId }: SiteScope,
    dto: BulkStockLevelDto,
  ): Promise<BulkPlan> {
    const parts = await db.catalogItem.findMany({
      where: { tenant_id: tenantId, id: { in: dto.itemIds } },
      select: {
        id: true,
        sku: true,
        unit: true,
        deactivated_at: true,
        updatedAt: true,
      },
    });
    const levels = await db.catalogItemStockLevel.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: { in: dto.itemIds },
      },
      select: { catalog_item_id: true, min_quantity: true, refill_to: true },
    });
    const partById = new Map(parts.map((part) => [part.id, part]));
    const levelById = new Map(
      levels.map((level) => [level.catalog_item_id, level]),
    );
    const input = { min_stock: dto.min_stock, refill_to: dto.refill_to };
    const plan: BulkPlan = { changes: [], unchanged: 0, failed: [] };
    for (const itemId of dto.itemIds) {
      const part = partById.get(itemId);
      if (!part) {
        plan.failed.push({ itemId, sku: null, code: 'CATALOG_ITEM_NOT_FOUND' });
        continue;
      }
      const before = toStockLevelValues(levelById.get(itemId));
      try {
        const after = planStockLevel(part, input, before);
        if (sameStockLevel(before, after)) plan.unchanged += 1;
        else {
          const { updatedAt } = part;
          plan.changes.push({ itemId, updatedAt, before, after });
        }
      } catch (error) {
        plan.failed.push({ itemId, sku: part.sku, code: refusalCode(error) });
      }
    }
    return plan;
  }

  private async apply(
    tx: Prisma.TransactionClient,
    scope: SiteScope,
    { itemId, updatedAt, before, after }: PlannedChange,
  ): Promise<void> {
    await changeStockLevel(tx, { ...scope, itemId }, after, updatedAt);
    await this.auditService.recordTenantMutation(
      {
        entityType: 'CATALOG_ITEM',
        entityId: itemId,
        action: AuditLogAction.UPDATE,
        source: 'inventory.stock_level_bulk',
        before: stockLevelAudit(scope.siteId, before),
        after: stockLevelAudit(scope.siteId, after),
      },
      tx,
    );
  }
}
