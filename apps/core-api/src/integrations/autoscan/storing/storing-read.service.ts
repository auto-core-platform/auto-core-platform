import { Injectable } from '@nestjs/common';
import { Prisma, PutawayLineStatus } from '@prisma/client';
import { NotFoundError } from '../../../common/errors/application-errors.js';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { DEFAULT_SITE_TIME_ZONE } from '../../../labor/package/labor-package-business-day.js';
import { oemList } from '../articles/scanner-article-read.service.js';
import { duplicateHintMinutes } from '../duplicate-hints.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import { pickDefaultBins } from './default-bins.js';
import { putawayScope } from './storing-scope.js';
import type {
  StoringLineView,
  StoringSummaryView,
  StoringView,
} from './storing-view.js';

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

  /**
   * Orders with open lines in the request's scope, oldest first. The filter is the number a task row opened: an
   * exact (case-insensitive) match wins, so PO-1 never opens PO-10; otherwise it narrows by containment.
   */
  async containers(
    target: ScannerSiteTarget,
    filter: string | undefined,
  ): Promise<StoringView[]> {
    const text = filter?.trim();
    const scope = await putawayScope(this.prisma, target);
    const find = (number?: Prisma.StringFilter) =>
      this.prisma.putawayLine.findMany({
        where: {
          ...scope,
          status: PutawayLineStatus.OPEN,
          ...(number
            ? {
                purchase_order_item: {
                  purchase_order: { order_number: number },
                },
              }
            : {}),
        },
        select: lineSelect,
        orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
        take: MAX_LINES,
      });
    if (text) {
      const exact = await find({ equals: text, mode: 'insensitive' });
      if (exact.length > 0) {
        return this.group(exact, target);
      }
    }
    return this.group(
      await find(text ? { contains: text, mode: 'insensitive' } : undefined),
      target,
    );
  }

  /**
   * The task list: one row per order with a put-away line still open in the request's scope. Lines already
   * done count to the progress of a still open order; mixed units give no quantities.
   */
  async summaries(target: ScannerSiteTarget): Promise<StoringSummaryView[]> {
    const scope = await putawayScope(this.prisma, target);
    const open = await this.prisma.putawayLine.findMany({
      where: { ...scope, status: PutawayLineStatus.OPEN },
      select: {
        quantity_received: true,
        quantity_stored: true,
        purchase_order_item: { select: { purchase_order_id: true } },
      },
      take: MAX_LINES,
    });
    const orderIds = [
      ...new Set(
        open
          .filter((row) => row.quantity_received.gt(row.quantity_stored))
          .map((row) => row.purchase_order_item.purchase_order_id),
      ),
    ];
    if (orderIds.length === 0) {
      return [];
    }
    const [rows, site] = await Promise.all([
      this.prisma.putawayLine.findMany({
        where: {
          ...scope,
          purchase_order_item: { purchase_order_id: { in: orderIds } },
        },
        select: {
          quantity_received: true,
          quantity_stored: true,
          created_at: true,
          catalog_item: { select: { unit: true } },
          purchase_order_item: {
            select: {
              purchase_order: { select: { id: true, order_number: true } },
            },
          },
        },
        orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
        take: MAX_LINES,
      }),
      this.prisma.site.findFirst({
        where: { id: target.siteId },
        select: { timezone: true },
      }),
    ]);
    return summarize(rows, site?.timezone ?? DEFAULT_SITE_TIME_ZONE).slice(
      0,
      MAX_CONTAINERS,
    );
  }

  /**
   * One order with all its put-away lines (open and done): the response of a write names the touched line, which
   * may just have become `DONE`.
   */
  async load(orderId: string, target: ScannerSiteTarget): Promise<StoringView> {
    const rows = await this.prisma.putawayLine.findMany({
      where: {
        ...(await putawayScope(this.prisma, target)),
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
      where: { id: lineId, ...(await putawayScope(this.prisma, target)) },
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

type SummaryRow = {
  quantity_received: Prisma.Decimal;
  quantity_stored: Prisma.Decimal;
  created_at: Date;
  catalog_item: { unit: string };
  purchase_order_item: {
    purchase_order: { id: string; order_number: string };
  };
};

/** Site-local `YYYY-MM-DD` of an instant. */
const localDay = (date: Date, timeZone: string): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);

/** One summary per order, oldest receipt first; quantities are null when the order's units differ. */
export function summarize(
  rows: readonly SummaryRow[],
  timeZone: string,
): StoringSummaryView[] {
  const groups = new Map<string, SummaryRow[]>();
  for (const row of rows) {
    const id = row.purchase_order_item.purchase_order.id;
    groups.set(id, [...(groups.get(id) ?? []), row]);
  }
  return [...groups.values()]
    .map((lines): [number, StoringSummaryView] => {
      const units = new Set(lines.map((l) => l.catalog_item.unit));
      const single = units.size === 1;
      const sum = (pick: (l: SummaryRow) => Prisma.Decimal) =>
        lines.reduce((total, l) => total.add(pick(l)), new Prisma.Decimal(0));
      const first = lines.reduce((a, b) =>
        b.created_at < a.created_at ? b : a,
      );
      const order = first.purchase_order_item.purchase_order;
      const summary: StoringSummaryView = {
        id: order.id,
        number: order.order_number,
        date: localDay(first.created_at, timeZone),
        stored: single ? sum((l) => l.quantity_stored) : null,
        received: single ? sum((l) => l.quantity_received) : null,
        unit: single ? [...units][0] : '',
      };
      return [first.created_at.getTime(), summary];
    })
    .sort(([a, x], [b, y]) => a - b || x.number.localeCompare(y.number))
    .map(([, summary]) => summary);
}
