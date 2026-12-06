import { Injectable } from '@nestjs/common';
import { Prisma, PurchaseOrderStatus } from '@prisma/client';
import {
  ConflictError,
  NotFoundError,
} from '../../../common/errors/application-errors.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import { isAllocatedReservation } from '../../../purchase/purchase-receipt.helpers.js';
import {
  DUPLICATE_MAX_GAP_MS,
  minutesBetween,
} from '../scanner-write.service.js';
import { oemList } from '../articles/scanner-article-read.service.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import type { AcceptingLineView, AcceptingView } from './accepting-view.js';

const RECEIVABLE: readonly PurchaseOrderStatus[] = [
  PurchaseOrderStatus.SENT,
  PurchaseOrderStatus.PARTIAL,
];
const READABLE: readonly PurchaseOrderStatus[] = [
  ...RECEIVABLE,
  PurchaseOrderStatus.COMPLETED,
];
const MAX_CONTAINERS = 200;
const FINISHED_WINDOW_MS = 7 * 24 * 60 * 60_000;
const MAX_SUCCESSOR_HOPS = 5;

const orderSelect = {
  id: true,
  order_number: true,
  status: true,
  createdAt: true,
  vendor: { select: { name: true, account_number: true } },
  items: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      quantity: true,
      quantity_received: true,
      catalog_item: {
        select: {
          sku: true,
          name: true,
          unit: true,
          ean: true,
          external_article_id: true,
          oem_numbers: true,
        },
      },
      parts_reservation: {
        select: {
          status: true,
          detached_at: true,
          workshop_task_line_item: {
            select: {
              workshop_task: {
                select: {
                  workshop_order: { select: { order_number: true } },
                },
              },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.PurchaseOrderSelect;

type OrderRow = Prisma.PurchaseOrderGetPayload<{
  select: typeof orderSelect;
}>;
type ItemRow = OrderRow['items'][number];

/** A purchase order the request may work on. */
export type ResolvedAcceptance = { id: string; status: PurchaseOrderStatus };

function toLine(
  row: ItemRow,
  duplicates: ReadonlyMap<string, number>,
): AcceptingLineView {
  const item = row.catalog_item;
  const reservation = row.parts_reservation;
  return {
    id: row.id,
    sku: item.sku,
    externalArticleId: item.external_article_id,
    name: item.name,
    unit: item.unit,
    ean: item.ean,
    oemNumbers: oemList(item.oem_numbers),
    target: row.quantity,
    actual: row.quantity_received,
    reservedForOrder: isAllocatedReservation(reservation)
      ? reservation.workshop_task_line_item.workshop_task.workshop_order
          .order_number
      : null,
    duplicateMinutes: duplicates.get(row.id) ?? null,
  };
}

function toView(
  row: OrderRow,
  duplicates: ReadonlyMap<string, number>,
): AcceptingView {
  return {
    id: row.id,
    number: row.order_number,
    status: row.status,
    vendorNumber: row.vendor.account_number,
    vendorName: row.vendor.name,
    createdAt: row.createdAt,
    lines: row.items.map((item) => toLine(item, duplicates)),
  };
}

/** The scanner's `Status` of the accepting summaries and the purchase order statuses it stands for. */
export type AcceptingSummaryStatus = 'New' | 'Edited' | 'Finished';

/**
 * Read side of the article accepting operations (ADR-0044 section 7). Runs in the explicit site of
 * `ScannerSiteRunner`: only purchase orders of the request's site are visible, orders without a site never.
 */
@Injectable()
export class ScannerAcceptingReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /** Orders to receive (`SENT`, `PARTIAL`) of the site, oldest first, optionally narrowed by their number. */
  async containers(
    target: ScannerSiteTarget,
    filter: string | undefined,
  ): Promise<AcceptingView[]> {
    const text = filter?.trim();
    return this.list(target, {
      status: { in: [...RECEIVABLE] },
      ...(text
        ? { order_number: { contains: text, mode: 'insensitive' } }
        : {}),
    });
  }

  /** `New`: nothing received yet, `Edited`: partly received, `Finished`: completed in the last 7 days. */
  async summaries(
    target: ScannerSiteTarget,
    status: AcceptingSummaryStatus,
  ): Promise<AcceptingView[]> {
    if (status === 'New') {
      return this.list(target, { status: PurchaseOrderStatus.SENT });
    }
    if (status === 'Edited') {
      return this.list(target, { status: PurchaseOrderStatus.PARTIAL });
    }
    return this.list(target, {
      status: PurchaseOrderStatus.COMPLETED,
      updatedAt: { gte: new Date(Date.now() - FINISHED_WINDOW_MS) },
    });
  }

  /**
   * The order a reference names. Another site's, a draft or an unknown order is not found. For a write the order
   * must still be receivable: a completed one is a type-2 conflict.
   */
  async resolve(
    ref: { id?: string; number?: string },
    target: ScannerSiteTarget,
    purpose: 'read' | 'write' | 'reverse',
  ): Promise<ResolvedAcceptance> {
    const row = await this.prisma.purchaseOrder.findFirst({
      where: {
        site_id: target.siteId,
        ...(ref.id ? { id: ref.id } : { order_number: ref.number }),
        status: { in: [...READABLE] },
      },
      select: { id: true, status: true },
    });
    if (!row) {
      throw new NotFoundError('Purchase order not found');
    }
    // A reversal also takes back receipts of a COMPLETED order.
    if (purpose === 'write' && !RECEIVABLE.includes(row.status)) {
      throw new ConflictError('The purchase order is not receivable.');
    }
    return row;
  }

  async load(id: string, target: ScannerSiteTarget): Promise<AcceptingView> {
    const row = await this.prisma.purchaseOrder.findFirst({
      where: { id, site_id: target.siteId },
      select: orderSelect,
    });
    if (!row) {
      throw new NotFoundError('Purchase order not found');
    }
    return toView(row, await this.duplicateMinutes(row.items.map((i) => i.id)));
  }

  /**
   * Ids of the lines of an order that an article reference stands for: the line's article itself, or one its
   * supersession chain leads to (a scanned successor resolves to the ordered line). `lineIds` narrows the
   * candidates to the lines the scanner picked.
   */
  async matchingLineIds(
    orderId: string,
    articleNumber: string,
    lineIds: readonly string[],
  ): Promise<string[]> {
    const code = articleNumber.trim();
    const scanned = await this.prisma.catalogItem.findMany({
      where: {
        OR: [
          { sku: code },
          { ean: code },
          { oem_numbers: { array_contains: [code] } },
        ],
      },
      select: { id: true },
    });
    const scannedIds = new Set(scanned.map((item) => item.id));
    if (scannedIds.size === 0) {
      return [];
    }
    const items = await this.prisma.purchaseOrderItem.findMany({
      where: {
        purchase_order_id: orderId,
        ...(lineIds.length > 0 ? { id: { in: [...lineIds] } } : {}),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, catalog_item_id: true },
    });
    const chains = await this.successorChains(
      items.map((i) => i.catalog_item_id),
    );
    return items
      .filter((item) =>
        (chains.get(item.catalog_item_id) ?? [item.catalog_item_id]).some(
          (id) => scannedIds.has(id),
        ),
      )
      .map((item) => item.id);
  }

  /** Each article followed along `superseded_by` to its end, itself first. */
  private async successorChains(
    itemIds: readonly string[],
  ): Promise<Map<string, string[]>> {
    const chains = new Map<string, string[]>(itemIds.map((id) => [id, [id]]));
    const open = new Map<string, string>(itemIds.map((id) => [id, id]));
    for (let hop = 0; hop < MAX_SUCCESSOR_HOPS && open.size > 0; hop += 1) {
      const rows = await this.prisma.catalogItem.findMany({
        where: { id: { in: [...new Set(open.values())] } },
        select: { id: true, superseded_by_id: true },
      });
      const next = new Map(rows.map((r) => [r.id, r.superseded_by_id]));
      for (const [start, current] of [...open]) {
        const successor = next.get(current);
        if (successor) {
          chains.get(start)?.push(successor);
          open.set(start, successor);
        } else {
          open.delete(start);
        }
      }
    }
    return chains;
  }

  private async list(
    target: ScannerSiteTarget,
    where: Prisma.PurchaseOrderWhereInput,
  ): Promise<AcceptingView[]> {
    const rows = await this.prisma.purchaseOrder.findMany({
      where: { site_id: target.siteId, ...where },
      select: orderSelect,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: MAX_CONTAINERS,
    });
    const duplicates = await this.duplicateMinutes(
      rows.flatMap((row) => row.items.map((item) => item.id)),
    );
    return rows.map((row) => toView(row, duplicates));
  }

  /**
   * Lines with a likely duplicate booking in the last 10 minutes, with the minutes between the two bookings
   * (ADR-0044 section 7): the hint of a line's `AdditionalInfo` and of the container's `Notices`.
   */
  private async duplicateMinutes(
    itemIds: readonly string[],
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (itemIds.length === 0) {
      return result;
    }
    const tenantId = await this.tenantContext.getTenantId();
    const flagged = await this.prisma.scannerWrite.findMany({
      where: {
        tenant_id: tenantId,
        purchase_order_item_id: { in: [...itemIds] },
        flagged_duplicate: true,
        duplicate_of_id: { not: null },
        committed_at: { gte: new Date(Date.now() - DUPLICATE_MAX_GAP_MS) },
      },
      orderBy: { committed_at: 'asc' },
      select: {
        purchase_order_item_id: true,
        committed_at: true,
        duplicate_of_id: true,
      },
    });
    const earlier = await this.prisma.scannerWrite.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: flagged.map((w) => w.duplicate_of_id ?? '') },
      },
      select: { id: true, committed_at: true },
    });
    const earlierAt = new Map(earlier.map((w) => [w.id, w.committed_at]));
    for (const write of flagged) {
      const at = earlierAt.get(write.duplicate_of_id ?? '');
      if (write.purchase_order_item_id && at) {
        result.set(
          write.purchase_order_item_id,
          minutesBetween(write.committed_at, at),
        );
      }
    }
    return result;
  }
}
