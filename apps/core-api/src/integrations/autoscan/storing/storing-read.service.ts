import { Injectable } from '@nestjs/common';
import { Prisma, PutawayLineStatus } from '@prisma/client';
import { NotFoundError } from '../../../common/errors/application-errors.js';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import { CatalogItemDefaultLocationService } from '../../../inventory/catalog-item-default-location.service.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { oemList } from '../articles/scanner-article-read.service.js';
import { duplicateHintMinutes } from '../duplicate-hints.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import type { StoringLineView, StoringView } from './storing-view.js';

const MAX_CONTAINERS = 200;

const lineSelect = {
  id: true,
  quantity_received: true,
  quantity_stored: true,
  catalog_item_id: true,
  purchase_order_item: {
    select: {
      purchase_order: {
        select: {
          id: true,
          order_number: true,
          createdAt: true,
          vendor: { select: { name: true } },
        },
      },
    },
  },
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
} satisfies Prisma.PutawayLineSelect;

type LineRow = Prisma.PutawayLineGetPayload<{ select: typeof lineSelect }>;

/**
 * Read side of article storing (ADR-0044 section 7). Runs in the explicit site of `ScannerSiteRunner`: the open
 * put-away lines of the site's purchase orders, grouped per order, each with the article's default bin as
 * the suggested target.
 */
@Injectable()
export class ScannerStoringReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly defaultLocations: CatalogItemDefaultLocationService,
  ) {}

  /** Orders with open lines of the site, oldest first, optionally narrowed by their number. */
  async containers(
    target: ScannerSiteTarget,
    filter: string | undefined,
  ): Promise<StoringView[]> {
    const text = filter?.trim();
    const rows = await this.prisma.putawayLine.findMany({
      where: {
        site_id: target.siteId,
        status: PutawayLineStatus.OPEN,
        ...(text
          ? {
              purchase_order_item: {
                purchase_order: {
                  order_number: { contains: text, mode: 'insensitive' },
                },
              },
            }
          : {}),
      },
      select: lineSelect,
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      take: MAX_CONTAINERS * 20,
    });
    return this.group(rows, target);
  }

  /**
   * One order with all its put-away lines (open and done): the response of a write names the touched line, which
   * may just have become `DONE`.
   */
  async load(orderId: string, target: ScannerSiteTarget): Promise<StoringView> {
    const rows = await this.prisma.putawayLine.findMany({
      where: {
        site_id: target.siteId,
        purchase_order_item: { purchase_order_id: orderId },
      },
      select: lineSelect,
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    });
    const [view] = await this.group(rows, target);
    if (!view) {
      throw new NotFoundError('Put-away line not found');
    }
    return view;
  }

  /** The order a put-away line belongs to, for the lines a write names. */
  async orderOfLine(
    lineId: string,
    target: ScannerSiteTarget,
  ): Promise<string> {
    const row = await this.prisma.putawayLine.findFirst({
      where: { id: lineId, site_id: target.siteId },
      select: { purchase_order_item: { select: { purchase_order_id: true } } },
    });
    if (!row) {
      throw new NotFoundError('Put-away line not found');
    }
    return row.purchase_order_item.purchase_order_id;
  }

  private async group(
    rows: readonly LineRow[],
    target: ScannerSiteTarget,
  ): Promise<StoringView[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const duplicates = await duplicateHintMinutes(
      this.prisma,
      tenantId,
      'putaway_line_id',
      rows.map((row) => row.id),
    );
    const bins = await this.defaultBins(tenantId, rows, target);
    const orders = new Map<string, StoringView>();
    for (const row of rows) {
      const order = row.purchase_order_item.purchase_order;
      const view = orders.get(order.id) ?? {
        id: order.id,
        number: order.order_number,
        vendorName: order.vendor.name,
        lines: [],
      };
      view.lines.push(
        toLine(
          row,
          bins.get(row.catalog_item_id) ?? null,
          duplicates.get(row.id) ?? null,
        ),
      );
      orders.set(order.id, view);
    }
    return [...orders.values()].slice(0, MAX_CONTAINERS);
  }

  /** The default bin of each article in the request's warehouse (else the site-wide one), with its name. */
  private async defaultBins(
    tenantId: string,
    rows: readonly LineRow[],
    target: ScannerSiteTarget,
  ): Promise<Map<string, { code: string; name: string }>> {
    const itemIds = [...new Set(rows.map((row) => row.catalog_item_id))];
    const locationOf = new Map<string, string>();
    for (const itemId of itemIds) {
      const locationId = await this.defaultLocations.lookup(
        { tenantId, siteId: target.siteId, itemId },
        target.warehouseLocationId,
      );
      if (locationId) {
        locationOf.set(itemId, locationId);
      }
    }
    const locations = await this.prisma.storageLocation.findMany({
      where: {
        site_id: target.siteId,
        id: { in: [...new Set(locationOf.values())] },
        deletedAt: null,
      },
      select: { id: true, code: true, name: true },
    });
    const byId = new Map(locations.map((l) => [l.id, l]));
    const result = new Map<string, { code: string; name: string }>();
    for (const [itemId, locationId] of locationOf) {
      const location = byId.get(locationId);
      if (location) {
        result.set(itemId, { code: location.code, name: location.name });
      }
    }
    return result;
  }
}

function toLine(
  row: LineRow,
  defaultBin: { code: string; name: string } | null,
  duplicateMinutes: number | null,
): StoringLineView {
  const item = row.catalog_item;
  return {
    id: row.id,
    sku: item.sku,
    externalArticleId: item.external_article_id,
    name: item.name,
    unit: item.unit,
    ean: item.ean,
    oemNumbers: oemList(item.oem_numbers),
    target: row.quantity_received,
    actual: row.quantity_stored,
    defaultBin,
    duplicateMinutes,
  };
}
