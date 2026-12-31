import { Injectable } from '@nestjs/common';
import {
  InvoiceStatus,
  SalesOrderStatus,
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
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import { storagesByItem } from './order-bins.js';
import { orderRefusal } from './order-errors.js';
import { loadSalesViews, salesVisible } from './order-sales-read.js';
import { parseOrderNumber } from './order-number.js';
import type {
  OrderLineView,
  OrderStorageView,
  OrderView,
} from './order-view.js';

import Decimal = Prisma.Decimal;

const ZERO = new Decimal(0);
const MAX_SUMMARIES = 200;

/** Why the scanner does not offer a sales order of its site; undefined keeps it unknown. */
function salesStateRefusal(order: {
  status: SalesOrderStatus;
  invoice: { status: InvoiceStatus } | null;
}):
  | 'SALES_CANCELLED'
  | 'SALES_DELIVERED'
  | 'SALES_DRAFT'
  | 'SALES_INVOICED'
  | undefined {
  if (order.status === SalesOrderStatus.CANCELLED) return 'SALES_CANCELLED';
  if (order.status === SalesOrderStatus.DELIVERED) return 'SALES_DELIVERED';
  if (
    order.status === SalesOrderStatus.INVOICED ||
    (order.invoice && order.invoice.status !== InvoiceStatus.DRAFT)
  ) {
    return 'SALES_INVOICED';
  }
  return order.status === SalesOrderStatus.DRAFT ? 'SALES_DRAFT' : undefined;
}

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
          quantity: true,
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
              quantity_returned: true,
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

/** The order a contract reference names. */
export type ResolvedOrder = { kind: 'workshop' | 'sales'; id: string };

const sum = (values: Decimal[]) =>
  values.reduce((total, value) => total.add(value), ZERO);

function oemList(value: Prisma.JsonValue | null): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.length > 0)
    : [];
}

/**
 * What the line still needs in total. Returned parts no longer count (AUT-4827), but a staged part that went back and
 * is still needed leaves the line quantity as it was, so up to that quantity the reservations count in full.
 */
function targetQuantity({
  quantity,
  parts_reservations: reservations,
}: Pick<LineRow, 'quantity' | 'parts_reservations'>): Decimal {
  return Decimal.max(
    sum(reservations.map((r) => r.quantity.sub(r.quantity_returned))),
    Decimal.min(sum(reservations.map((r) => r.quantity)), quantity),
  );
}

/** Quantities of one line from its reservations (ADR-0044 section 10, "Lines" and "Which lines can be issued"). */
export function lineQuantities(
  line: Pick<LineRow, 'quantity' | 'parts_reservations'>,
) {
  const reservations = line.parts_reservations;
  const open = (r: LineRow['parts_reservations'][number]) =>
    r.status === PartsReservationStatus.OPEN;
  const rest = (r: LineRow['parts_reservations'][number]) =>
    r.quantity.sub(r.quantity_received);
  return {
    target: targetQuantity(line),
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
      return (
        (await this.workshopById(ref.id, target)) ??
        (await this.salesById(ref.id, target))
      );
    }
    const parsed = parseOrderNumber(ref.number ?? '');
    if (!parsed.number) {
      throw new BadRequestError('Order number is required');
    }
    return this.byNumber(parsed, target);
  }

  /** A `W:` or `S:` number names its table; a plain number is looked up in both and refused when both hold it. */
  private async byNumber(
    parsed: ReturnType<typeof parseOrderNumber>,
    target: ScannerSiteTarget,
  ): Promise<ResolvedOrder> {
    const [workshop, sales] = await Promise.all([
      parsed.kind === 'sales'
        ? null
        : this.workshopByNumber(parsed.number, target),
      parsed.kind === 'workshop'
        ? null
        : this.salesByNumber(parsed.number, target),
    ]);
    if (workshop && sales) {
      throw orderRefusal('AMBIGUOUS_NUMBER');
    }
    const found = workshop ?? sales;
    if (!found) {
      if (parsed.kind !== 'workshop') {
        await this.refuseSalesByState({ order_number: parsed.number }, target);
      }
      throw new NotFoundError('Order not found');
    }
    return found;
  }

  /** Open sales orders of the site (confirmed or started, not invoiced) with an article line, newest first. */
  async salesSummaries(target: ScannerSiteTarget): Promise<OrderView[]> {
    return loadSalesViews(
      this.prisma,
      { items: { some: { catalog_item_id: { not: null } } } },
      target,
    );
  }

  /** The order with its jobs and lines, as the contract shows it. */
  async load(
    ref: ResolvedOrder,
    target: ScannerSiteTarget,
  ): Promise<OrderView> {
    if (ref.kind === 'sales') {
      const [sales] = await loadSalesViews(
        this.prisma,
        { id: ref.id },
        target,
        1,
      );
      if (!sales) {
        throw new NotFoundError('Order not found');
      }
      return sales;
    }
    const { id } = ref;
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
  ): Promise<ResolvedOrder | null> {
    const row = await this.prisma.workshopOrder.findFirst({
      where: {
        id,
        site_id: target.siteId,
        status: { in: PICK_ELIGIBLE_ORDER_STATUSES },
      },
      select: { id: true },
    });
    return row ? { kind: 'workshop', id: row.id } : null;
  }

  private async salesById(
    id: string,
    target: ScannerSiteTarget,
  ): Promise<ResolvedOrder> {
    const row = await this.prisma.salesOrder.findFirst({
      where: { id, site_id: target.siteId, ...salesVisible(target) },
      select: { id: true },
    });
    if (!row) {
      await this.refuseSalesByState({ id }, target);
      throw new NotFoundError('Order not found');
    }
    return { kind: 'sales', id: row.id };
  }

  /** A cancelled, draft, handed over or invoiced sales order of the site is named as such, not as unknown. */
  private async refuseSalesByState(
    where: { id: string } | { order_number: string },
    target: ScannerSiteTarget,
  ): Promise<void> {
    const order = await this.prisma.salesOrder.findFirst({
      where: { ...where, site_id: target.siteId, invoice_only: false },
      select: { status: true, invoice: { select: { status: true } } },
    });
    if (!order) return;
    const refusal = salesStateRefusal(order);
    if (refusal) {
      throw orderRefusal(refusal);
    }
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

  private async salesByNumber(
    number: string,
    target: ScannerSiteTarget,
  ): Promise<ResolvedOrder | null> {
    const row = await this.prisma.salesOrder.findFirst({
      where: {
        order_number: number,
        site_id: target.siteId,
        ...salesVisible(target),
      },
      select: { id: true },
    });
    return row ? { kind: 'sales', id: row.id } : null;
  }

  private async toViews(
    rows: OrderRow[],
    target: ScannerSiteTarget,
  ): Promise<OrderView[]> {
    const lines = rows.flatMap((row) =>
      row.tasks.flatMap((task) => task.line_items),
    );
    const bins = await storagesByItem(
      this.prisma,
      lines.flatMap((line) =>
        line.catalog_item ? [line.catalog_item.id] : [],
      ),
      target,
    );
    return rows.map((row) => toView(row, bins));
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
    const quantities = lineQuantities(line);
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
    kind: 'workshop',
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
