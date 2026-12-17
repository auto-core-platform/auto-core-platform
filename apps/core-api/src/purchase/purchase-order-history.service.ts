import {
  actorLabel,
  resolveAuditActors,
} from '../audit/audit-actor.resolver.js';
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  PurchaseOrderHistoryEventDto,
  PurchaseOrderHistoryResponseDto,
} from './dto/purchase-order-history-response.dto.js';
import {
  auditRowCatalogItemId,
  mapPurchaseOrderHistory,
  type PurchaseOrderAuditRow,
} from './purchase-order-history.mapper.js';

/** Events per page. A page may hold a few more: an audit row is never split. */
const PAGE_EVENTS = 50;
/** Audit rows read per query. Many rows yield no event (invoiced quantity, automatic status), so a page reads more. */
const BATCH_ROWS = 200;
const MAX_BATCHES_PER_PAGE = 5;
const MAX_REMOVED_LINES = 500;

type Cursor = { t: string; id: string };

function decodeCursor(raw: string | undefined): Cursor | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(raw, 'base64url').toString('utf8'),
    ) as Partial<Cursor>;
    if (
      typeof parsed.t === 'string' &&
      typeof parsed.id === 'string' &&
      !Number.isNaN(Date.parse(parsed.t))
    ) {
      return { t: parsed.t, id: parsed.id };
    }
  } catch {
    // fall through: an unreadable cursor starts at the newest entry
  }
  return null;
}

@Injectable()
export class PurchaseOrderHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async getHistory(
    orderId: string,
    cursor?: string,
  ): Promise<PurchaseOrderHistoryResponseDto> {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: {
        sent_at: true,
        items: { select: { id: true, catalog_item_id: true } },
      },
    });
    if (!order) throw new NotFoundException('Purchase Order not found');

    const lineIds = [
      ...new Set([
        ...order.items.map((item) => item.id),
        ...(await this.findRemovedLineIds(tenantId, orderId)),
      ]),
    ];
    const scope: Prisma.AuditLogWhereInput = {
      tenant_id: tenantId,
      OR: [
        { entity_type: 'PurchaseOrder', entity_id: orderId },
        { entity_type: 'PurchaseOrderItem', entity_id: { in: lineIds } },
      ],
    };

    const page = await this.readPage(
      tenantId,
      scope,
      decodeCursor(cursor),
      order.sent_at,
    );
    const lineLabels = await this.loadLineLabels(
      tenantId,
      page.rows,
      order.items,
    );
    return {
      data: page.events.map((event) => ({
        ...event,
        itemLabel: event.itemId ? (lineLabels.get(event.itemId) ?? null) : null,
      })),
      nextCursor: page.nextCursor,
    };
  }

  /** Actor display names of the rows, read per tenant at read time (the audit row stores only the user id). */
  private async resolveActorNames(
    tenantId: string,
    rows: { actor_user_id: string | null }[],
  ): Promise<Map<string, string>> {
    const actors = await resolveAuditActors(
      this.prisma,
      tenantId,
      rows.map((row) => row.actor_user_id),
    );
    const names = new Map<string, string>();
    for (const [id, actor] of actors) {
      const label = actorLabel(actor);
      if (label) names.set(id, label);
    }
    return names;
  }

  /** Reads audit rows newest first until the page holds enough events or the batch budget is spent. */
  private async readPage(
    tenantId: string,
    scope: Prisma.AuditLogWhereInput,
    after: Cursor | null,
    sentAt: Date | null,
  ) {
    const rows: PurchaseOrderAuditRow[] = [];
    const events: PurchaseOrderHistoryEventDto[] = [];
    let position = after;
    for (let batch = 0; batch < MAX_BATCHES_PER_PAGE; batch++) {
      const fetched = (await this.prisma.auditLog.findMany({
        where: position ? { AND: [scope, beforeCursor(position)] } : scope,
        orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
        take: BATCH_ROWS,
      })) as PurchaseOrderAuditRow[];
      rows.push(...fetched);
      const actorNames = await this.resolveActorNames(tenantId, fetched);
      events.push(
        ...mapPurchaseOrderHistory(fetched, new Map(), actorNames, sentAt),
      );
      const last = fetched.at(-1);
      if (!last || fetched.length < BATCH_ROWS) {
        return { rows, events, nextCursor: null };
      }
      position = { t: last.occurred_at.toISOString(), id: last.id };
      if (events.length >= PAGE_EVENTS) break;
    }
    return {
      rows,
      events,
      nextCursor: position ? encodeCursor(position) : null,
    };
  }

  /** Lines removed from the order, from the DELETE snapshot. Served by the partial expression index of AUT-1577. */
  private async findRemovedLineIds(
    tenantId: string,
    orderId: string,
  ): Promise<string[]> {
    const rows = await this.prisma.auditLog.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: 'PurchaseOrderItem',
        action: 'DELETE',
        before: { path: ['purchase_order_id'], equals: orderId },
      },
      select: { entity_id: true },
      take: MAX_REMOVED_LINES,
    });
    return [...new Set(rows.map((row) => row.entity_id))];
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

function beforeCursor(position: Cursor): Prisma.AuditLogWhereInput {
  const t = new Date(position.t);
  return {
    OR: [
      { occurred_at: { lt: t } },
      { occurred_at: t, id: { lt: position.id } },
    ],
  };
}

function encodeCursor(position: Cursor): string {
  return Buffer.from(JSON.stringify(position)).toString('base64url');
}
