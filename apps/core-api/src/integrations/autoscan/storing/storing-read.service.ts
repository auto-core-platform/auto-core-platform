import { Injectable } from '@nestjs/common';
import { Prisma, PutawayLineStatus } from '@prisma/client';
import { NotFoundError } from '../../../common/errors/application-errors.js';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { oemList } from '../articles/scanner-article-read.service.js';
import { duplicateHintMinutes } from '../duplicate-hints.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import { pickDefaultBins } from './default-bins.js';
import type { StoringLineView, StoringView } from './storing-view.js';

const MAX_CONTAINERS = 200;
const MAX_LINES = 2000;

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
      take: MAX_LINES,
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

  /**
   * The default bin of each article in the request's warehouse (else the site-wide one), with its name. Two
   * queries however many articles there are: the default rows and the site's locations.
   */
  private async defaultBins(
    tenantId: string,
    rows: readonly LineRow[],
    target: ScannerSiteTarget,
  ): Promise<Map<string, { code: string; name: string }>> {
    const itemIds = [...new Set(rows.map((row) => row.catalog_item_id))];
    if (itemIds.length === 0) {
      return new Map();
    }
    const [defaults, locations] = await Promise.all([
      this.prisma.catalogItemDefaultLocation.findMany({
        where: {
          tenant_id: tenantId,
          site_id: target.siteId,
          catalog_item_id: { in: itemIds },
        },
        select: {
          catalog_item_id: true,
          warehouse_root_id: true,
          location_id: true,
        },
      }),
      this.prisma.storageLocation.findMany({
        where: { site_id: target.siteId, deletedAt: null },
        select: { id: true, parent_id: true, code: true, name: true },
      }),
    ]);
    return pickDefaultBins(defaults, locations, target.warehouseLocationId);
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
