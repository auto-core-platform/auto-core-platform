import { Injectable } from '@nestjs/common';
import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import {
  BadRequestError,
  NotFoundError,
} from '../../../common/errors/application-errors.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { PICK_ELIGIBLE_ORDER_STATUSES } from '../../../workshop/workshop-pick-allocation.helpers.js';
import { customerName } from '../articles/scanner-article-read.service.js';
import { loadScopeIds } from '../articles/storage-scope.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import { orderRefusal } from './order-errors.js';
import { parseOrderNumber } from './order-number.js';
import type {
  OrderLineView,
  OrderStorageView,
  OrderView,
} from './order-view.js';

import Decimal = Prisma.Decimal;

const ZERO = new Decimal(0);
const SALES_ELIGIBLE = ['CONFIRMED', 'IN_PROGRESS'] as const;
const MAX_SUMMARIES = 200;

const orderSelect = {
  id: true,
  order_number: true,
  status: true,
  createdAt: true,
  staging_location_id: true,
  stagingLocation: { select: { code: true } },
  customer: {
    select: { company_name: true, first_name: true, last_name: true },
  },
  tasks: {
    orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      title: true,
      sequence: true,
      line_items: {
        where: {
          type: WorkshopLineItemType.PART,
          catalog_item_id: { not: null },
          OR: [
            { part_execution_status: null },
            {
              part_execution_status: {
                not: WorkshopPartLineExecutionStatus.CANCELLED,
              },
            },
          ],
          parts_reservations: {
            some: { status: { not: PartsReservationStatus.CANCELLED } },
          },
        },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          catalog_item: {
            select: {
              id: true,
              sku: true,
              name: true,
              unit: true,
              ean: true,
              external_article_id: true,
              oem_numbers: true,
            },
          },
          parts_reservations: {
            where: { status: { not: PartsReservationStatus.CANCELLED } },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: {
              kind: true,
              status: true,
              quantity: true,
              quantity_received: true,
              quantity_staged: true,
              quantity_consumed: true,
              location: { select: { id: true, code: true, name: true } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.WorkshopOrderSelect;

type OrderRow = Prisma.WorkshopOrderGetPayload<{
  select: typeof orderSelect;
}>;
type LineRow = OrderRow['tasks'][number]['line_items'][number];

/** The workshop order a contract reference names. */
export type ResolvedOrder = { kind: 'workshop'; id: string };

const sum = (values: Decimal[]) =>
  values.reduce((total, value) => total.add(value), ZERO);

function oemList(value: Prisma.JsonValue | null): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.length > 0)
    : [];
}

/** Quantities of one line from its reservations (ADR-0044 section 10, "Lines" and "Which lines can be issued"). */
function lineQuantities(reservations: LineRow['parts_reservations']) {
  const open = (r: LineRow['parts_reservations'][number]) =>
    r.status === PartsReservationStatus.OPEN;
  const rest = (r: LineRow['parts_reservations'][number]) =>
    r.quantity.sub(r.quantity_received);
  return {
    target: sum(reservations.map((r) => r.quantity)),
    actual: sum(
      reservations.map((r) => r.quantity_staged.add(r.quantity_consumed)),
    ),
    issuable: sum(
      reservations
        .filter((r) => r.kind === PartsReservationKind.ON_HAND && open(r))
        .map(rest),
    ),
    awaiting: sum(
      reservations
        .filter(
          (r) =>
            r.kind === PartsReservationKind.REQUISITION &&
            (open(r) || r.status === PartsReservationStatus.ORDERED),
        )
        .map(rest),
    ),
  };
}

/**
 * Read side of the customer order operations for workshop orders (ADR-0044 section 10). Runs in the explicit
 * site of `ScannerSiteRunner`; it writes nothing.
 */
@Injectable()
export class ScannerOrderReadService {
  constructor(private readonly prisma: PrismaService) {}

  /** Open workshop orders of the site that have parts to issue, newest first. */
  async summaries(target: ScannerSiteTarget): Promise<OrderView[]> {
    const rows = await this.prisma.workshopOrder.findMany({
      where: {
        site_id: target.siteId,
        status: { in: PICK_ELIGIBLE_ORDER_STATUSES },
        tasks: {
          some: {
            line_items: {
              some: {
                type: WorkshopLineItemType.PART,
                parts_reservations: {
                  some: { status: { not: PartsReservationStatus.CANCELLED } },
                },
              },
            },
          },
        },
      },
      select: orderSelect,
      orderBy: { createdAt: 'desc' },
      take: MAX_SUMMARIES,
    });
    return this.toViews(rows, target);
  }

  /**
   * The workshop order a reference names. An `Id` is ours; a `Number` is `W:`-prefixed or plain, and a plain one
   * is looked up in both order tables and refused when both hold it.
   */
  async resolve(
    ref: { id?: string; number?: string },
    target: ScannerSiteTarget,
  ): Promise<ResolvedOrder> {
    if (ref.id) {
      return this.workshopById(ref.id, target);
    }
    const parsed = parseOrderNumber(ref.number ?? '');
    if (!parsed.number) {
      throw new BadRequestError('Order number is required');
    }
    if (parsed.kind === 'sales') {
      throw new NotFoundError('Order not found');
    }
    const workshop = await this.workshopByNumber(parsed.number, target);
    if (!workshop) {
      throw new NotFoundError('Order not found');
    }
    if (
      parsed.kind === 'plain' &&
      (await this.salesExists(parsed.number, target))
    ) {
      throw orderRefusal('AMBIGUOUS_NUMBER');
    }
    return workshop;
  }

  /** The order with its jobs and lines, as the contract shows it. */
  async load(id: string, target: ScannerSiteTarget): Promise<OrderView> {
    const row = await this.prisma.workshopOrder.findFirst({
      where: { id, site_id: target.siteId },
      select: orderSelect,
    });
    if (!row) {
      throw new NotFoundError('Order not found');
    }
    const [view] = await this.toViews([row], target);
    return view;
  }

  private async workshopById(
    id: string,
    target: ScannerSiteTarget,
  ): Promise<ResolvedOrder> {
    const row = await this.prisma.workshopOrder.findFirst({
      where: {
        id,
        site_id: target.siteId,
        status: { in: PICK_ELIGIBLE_ORDER_STATUSES },
      },
      select: { id: true },
    });
    if (!row) {
      throw new NotFoundError('Order not found');
    }
    return { kind: 'workshop', id: row.id };
  }

  private async workshopByNumber(
    number: string,
    target: ScannerSiteTarget,
  ): Promise<ResolvedOrder | null> {
    const row = await this.prisma.workshopOrder.findFirst({
      where: {
        order_number: number,
        site_id: target.siteId,
        status: { in: PICK_ELIGIBLE_ORDER_STATUSES },
      },
      select: { id: true },
    });
    return row ? { kind: 'workshop', id: row.id } : null;
  }

  private async salesExists(
    number: string,
    target: ScannerSiteTarget,
  ): Promise<boolean> {
    const row = await this.prisma.salesOrder.findFirst({
      where: {
        order_number: number,
        site_id: target.siteId,
        status: { in: [...SALES_ELIGIBLE] },
        invoice: null,
      },
      select: { id: true },
    });
    return row !== null;
  }

  private async toViews(
    rows: OrderRow[],
    target: ScannerSiteTarget,
  ): Promise<OrderView[]> {
    const lines = rows.flatMap((row) =>
      row.tasks.flatMap((task) => task.line_items),
    );
    const bins = await this.storagesByItem(
      lines.flatMap((line) =>
        line.catalog_item ? [line.catalog_item.id] : [],
      ),
      target,
    );
    return rows.map((row) => toView(row, bins));
  }

  /**
   * Stock bins per article in the target's scope, in the order the DMS takes them: the default bin, then the
   * rest by available quantity and code. The reserved bin of a line goes first when the line is built. Stock
   * that is reserved for an order is not available, so it is not offered.
   */
  private async storagesByItem(
    itemIds: string[],
    target: ScannerSiteTarget,
  ): Promise<Map<string, OrderStorageView[]>> {
    const byItem = new Map<string, OrderStorageView[]>();
    if (itemIds.length === 0) {
      return byItem;
    }
    const scope = await loadScopeIds(
      this.prisma,
      target.siteId,
      target.warehouseLocationId,
    );
    const [stocks, defaults] = await Promise.all([
      this.prisma.inventoryStock.findMany({
        where: {
          site_id: target.siteId,
          catalog_item_id: { in: itemIds },
          location_id: { in: [...scope] },
          quantity_on_hand: { gt: 0 },
          location: { type: 'bin', deletedAt: null },
        },
        select: {
          catalog_item_id: true,
          quantity_on_hand: true,
          quantity_reserved: true,
          location: { select: { id: true, code: true, name: true } },
        },
      }),
      this.prisma.catalogItemDefaultLocation.findMany({
        where: { site_id: target.siteId, catalog_item_id: { in: itemIds } },
        select: { catalog_item_id: true, location_id: true },
      }),
    ]);
    const defaultBin = new Map(
      defaults.map((d) => [`${d.catalog_item_id}:${d.location_id}`, true]),
    );
    const rows = stocks
      .map((s) => ({
        itemId: s.catalog_item_id,
        locationId: s.location.id,
        code: s.location.code,
        name: s.location.name,
        available: s.quantity_on_hand.sub(s.quantity_reserved),
        isDefault: defaultBin.has(`${s.catalog_item_id}:${s.location.id}`),
      }))
      .filter((s) => s.available.gt(0))
      .sort(
        (a, b) =>
          Number(b.isDefault) - Number(a.isDefault) ||
          b.available.comparedTo(a.available) ||
          a.code.localeCompare(b.code),
      );
    for (const s of rows) {
      const list = byItem.get(s.itemId) ?? [];
      list.push({ code: s.code, name: s.name, quantity: s.available });
      byItem.set(s.itemId, list);
    }
    return byItem;
  }
}

/** The bins of open `ON_HAND` reservations with what is still to take from each, in reservation order. */
function reservedStorages(
  reservations: LineRow['parts_reservations'],
): OrderStorageView[] {
  const byCode = new Map<string, OrderStorageView>();
  for (const r of reservations) {
    if (
      r.kind !== PartsReservationKind.ON_HAND ||
      r.status !== PartsReservationStatus.OPEN ||
      !r.location
    ) {
      continue;
    }
    const open = r.quantity.sub(r.quantity_received);
    const existing = byCode.get(r.location.code);
    byCode.set(r.location.code, {
      code: r.location.code,
      name: r.location.name,
      quantity: (existing?.quantity ?? ZERO).add(open),
    });
  }
  return [...byCode.values()];
}

function toView(
  row: OrderRow,
  bins: Map<string, OrderStorageView[]>,
): OrderView {
  const tote = row.stagingLocation?.code ?? null;
  const toLine = (jobId: string, line: LineRow): OrderLineView | null => {
    const item = line.catalog_item;
    if (!item) {
      return null;
    }
    const quantities = lineQuantities(line.parts_reservations);
    const reservedBins = reservedStorages(line.parts_reservations);
    const reservedCodes = reservedBins.map((bin) => bin.code);
    const others = (bins.get(item.id) ?? []).filter(
      (s) => !reservedCodes.includes(s.code),
    );
    return {
      id: line.id,
      jobId,
      sku: item.sku,
      externalArticleId: item.external_article_id,
      name: item.name,
      unit: item.unit,
      ean: item.ean,
      oemNumbers: oemList(item.oem_numbers),
      ...quantities,
      storages: [...reservedBins, ...others],
      actualStorageCodes: tote && quantities.actual.gt(0) ? [tote] : [],
    };
  };
  return {
    id: row.id,
    orderNumber: row.order_number,
    status: row.status,
    customerName: row.customer ? customerName(row.customer) : '',
    createdAt: row.createdAt,
    stagingLocationId: row.staging_location_id,
    jobs: row.tasks.map((task) => ({
      id: task.id,
      sequence: task.sequence,
      title: task.title,
    })),
    lines: row.tasks.flatMap((task) =>
      task.line_items.flatMap((line) => toLine(task.id, line) ?? []),
    ),
  };
}
