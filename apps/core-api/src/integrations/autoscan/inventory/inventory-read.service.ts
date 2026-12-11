import { Injectable } from '@nestjs/common';
import { InventoryCountStatus, Prisma } from '@prisma/client';
import { NotFoundError } from '../../../common/errors/application-errors.js';
import { compareCountLineOrder } from '../../../inventory-count/inventory-count-line-order.js';
import { invalidCountState } from '../../../inventory-count/inventory-count-transitions.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { loadScopeIds } from '../articles/storage-scope.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import type { CountLineView, CountView } from './inventory-view.js';

import Decimal = Prisma.Decimal;

const WORKING_STATUSES: readonly InventoryCountStatus[] = [
  InventoryCountStatus.OPEN,
  InventoryCountStatus.COUNTING,
];
const MAX_SUMMARIES = 200;

const countSelect = {
  id: true,
  count_number: true,
  description: true,
  effective_date: true,
  status: true,
  blind_count: true,
  root_location_id: true,
  finished_counter_ids: true,
} satisfies Prisma.InventoryCountSelect;

const lineSelect = {
  id: true,
  location_id: true,
  expected_qty_snapshot: true,
  counted_qty: true,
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
  location: { select: { code: true, name: true } },
} satisfies Prisma.InventoryCountLineSelect;

type CountRow = Prisma.InventoryCountGetPayload<{ select: typeof countSelect }>;
type LineRow = Prisma.InventoryCountLineGetPayload<{
  select: typeof lineSelect;
}>;

/** A count the request may work on: open or counting, in the request's site and warehouse. */
export type ResolvedCount = Pick<
  CountRow,
  'id' | 'status' | 'blind_count' | 'finished_counter_ids'
>;

function oemList(value: Prisma.JsonValue | null): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.length > 0)
    : [];
}

function toLine(row: LineRow, blind: boolean): CountLineView {
  const item = row.catalog_item;
  return {
    id: row.id,
    sku: item.sku,
    externalArticleId: item.external_article_id,
    name: item.name,
    unit: item.unit,
    ean: item.ean,
    oemNumbers: oemList(item.oem_numbers),
    storageCode: row.location.code,
    storageName: row.location.name,
    target: blind ? new Decimal(0) : row.expected_qty_snapshot,
    counted: row.counted_qty,
  };
}

function toCount(row: CountRow & { lines: LineRow[] }): CountView {
  return {
    id: row.id,
    number: row.count_number,
    description: row.description ?? '',
    effectiveDate: row.effective_date,
    status: row.status,
    lines: row.lines
      .map((line) => toLine(line, row.blind_count))
      .sort((left, right) =>
        compareCountLineOrder(
          { id: left.id, binCode: left.storageCode, sku: left.sku },
          { id: right.id, binCode: right.storageCode, sku: right.sku },
        ),
      ),
  };
}

/**
 * Read side of the inventory acquisition operations (ADR-0044 section 8). Runs in the explicit site of
 * `ScannerSiteRunner`; it writes nothing. A blind count shows 0 as the target everywhere.
 */
@Injectable()
export class ScannerInventoryReadService {
  constructor(private readonly prisma: PrismaService) {}

  /** Counts in `OPEN` or `COUNTING` of the site and warehouse, newest first, with their lines. */
  async summaries(target: ScannerSiteTarget): Promise<CountView[]> {
    const scope = await this.scope(target);
    const where: Prisma.InventoryCountWhereInput = {
      site_id: target.siteId,
      status: { in: [...WORKING_STATUSES] },
    };
    if (scope) {
      where.OR = [
        { root_location_id: null },
        { root_location_id: { in: [...scope] } },
      ];
    }
    const rows = await this.prisma.inventoryCount.findMany({
      where,
      select: {
        ...countSelect,
        lines: {
          where: scope ? { location_id: { in: [...scope] } } : {},
          select: lineSelect,
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: MAX_SUMMARIES,
    });
    return rows.map(toCount);
  }

  /**
   * The count a reference names. Another site's, a draft or an unknown count is not found; one that is no
   * longer open (`COMPLETED`, `POSTED`, `CANCELLED`) is a type-2 conflict.
   */
  async resolve(
    ref: { id?: string; number?: string },
    target: ScannerSiteTarget,
  ): Promise<ResolvedCount> {
    const scope = await this.scope(target);
    const row = await this.prisma.inventoryCount.findFirst({
      where: {
        site_id: target.siteId,
        ...(ref.id ? { id: ref.id } : { count_number: ref.number }),
        status: { not: InventoryCountStatus.DRAFT },
      },
      select: countSelect,
    });
    if (
      !row ||
      (scope && row.root_location_id && !scope.has(row.root_location_id))
    ) {
      throw new NotFoundError('Inventory count not found');
    }
    if (!WORKING_STATUSES.includes(row.status)) {
      throw invalidCountState(row.status);
    }
    return row;
  }

  /** The count with the lines of the request's warehouse. */
  async load(id: string, target: ScannerSiteTarget): Promise<CountView> {
    const scope = await this.scope(target);
    const row = await this.prisma.inventoryCount.findFirst({
      where: { id, site_id: target.siteId },
      select: {
        ...countSelect,
        lines: {
          where: scope ? { location_id: { in: [...scope] } } : {},
          select: lineSelect,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    });
    if (!row) {
      throw new NotFoundError('Inventory count not found');
    }
    return toCount(row);
  }

  /** One line of a count, for the answer to an update or an added line. */
  async loadLine(
    countId: string,
    lineId: string,
    blind: boolean,
  ): Promise<CountLineView> {
    const row = await this.prisma.inventoryCountLine.findFirst({
      where: { id: lineId, count_id: countId },
      select: lineSelect,
    });
    if (!row) {
      throw new NotFoundError('Inventory count line not found');
    }
    return toLine(row, blind);
  }

  /** The locations of the mapped warehouse, or null when the whole site is in scope. */
  private async scope(target: ScannerSiteTarget): Promise<Set<string> | null> {
    return target.warehouseLocationId
      ? loadScopeIds(this.prisma, target.siteId, target.warehouseLocationId)
      : null;
  }
}
