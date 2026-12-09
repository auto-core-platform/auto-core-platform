import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type { PurchaseOrderHistoryResponseDto } from './dto/purchase-order-history-response.dto.js';
import {
  auditRowCatalogItemId,
  mapPurchaseOrderHistory,
  type PurchaseOrderAuditRow,
} from './purchase-order-history.mapper.js';

const MAX_HISTORY_ROWS = 500;

@Injectable()
export class PurchaseOrderHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async getHistory(orderId: string): Promise<PurchaseOrderHistoryResponseDto> {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: { items: { select: { id: true, catalog_item_id: true } } },
    });
    if (!order) throw new NotFoundException('Purchase Order not found');

    const lineIds = await this.collectLineIds(
      tenantId,
      orderId,
      order.items.map((item) => item.id),
    );
    const rows = (await this.prisma.auditLog.findMany({
      where: {
        tenant_id: tenantId,
        OR: [
          { entity_type: 'PurchaseOrder', entity_id: orderId },
          { entity_type: 'PurchaseOrderItem', entity_id: { in: lineIds } },
        ],
      },
      orderBy: [{ occurred_at: 'asc' }, { id: 'asc' }],
      take: MAX_HISTORY_ROWS,
    })) as PurchaseOrderAuditRow[];

    const lineLabels = await this.loadLineLabels(tenantId, rows, order.items);
    return { data: mapPurchaseOrderHistory(rows, lineLabels) };
  }

  /** Current lines plus lines removed later, found through their CREATE or DELETE audit snapshot. */
  private async collectLineIds(
    tenantId: string,
    orderId: string,
    currentIds: string[],
  ): Promise<string[]> {
    const snapshots = await this.prisma.auditLog.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: 'PurchaseOrderItem',
        OR: [
          { after: { path: ['purchase_order_id'], equals: orderId } },
          { before: { path: ['purchase_order_id'], equals: orderId } },
        ],
      },
      select: { entity_id: true },
      take: MAX_HISTORY_ROWS,
    });
    return [...new Set([...currentIds, ...snapshots.map((s) => s.entity_id)])];
  }

  private async loadLineLabels(
    tenantId: string,
    rows: readonly PurchaseOrderAuditRow[],
    currentItems: ReadonlyArray<{ id: string; catalog_item_id: string }>,
  ): Promise<Map<string, string>> {
    const catalogByLine = new Map(
      currentItems.map((item) => [item.id, item.catalog_item_id]),
    );
    for (const row of rows) {
      const catalogItemId = auditRowCatalogItemId(row);
      if (row.entity_type === 'PurchaseOrderItem' && catalogItemId) {
        catalogByLine.set(row.entity_id, catalogItemId);
      }
    }
    const catalogItems = await this.prisma.catalogItem.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: [...new Set(catalogByLine.values())] },
      },
      select: { id: true, sku: true, name: true },
    });
    const labelByCatalog = new Map(
      catalogItems.map((c) => [c.id, `${c.sku} · ${c.name}`]),
    );
    const labels = new Map<string, string>();
    for (const [lineId, catalogId] of catalogByLine) {
      const label = labelByCatalog.get(catalogId);
      if (label) labels.set(lineId, label);
    }
    return labels;
  }
}
