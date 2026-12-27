import {
  PartsReservationStatus,
  PurchaseOrderStatus,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
  type Prisma,
} from '@prisma/client';
import { lineQuantities } from '../../parts-requisition/parts-requisition-lifecycle.mappers.js';
import { OPEN_WORKSHOP_ORDER_STATUSES } from '../../parts-requisition/parts-requisition-lifecycle.types.js';
import { isAbandonedSupplierLine } from '../../sales/counter-parts/counter-parts.helpers.js';
import type {
  PartCancellationDto,
  PartCancellationOriginDto,
} from '../dto/part-cancellation.dto.js';
import {
  cancellationState,
  effectiveStatus,
  isOnPartsList,
  openQuantity,
  supplierKnows,
} from './part-cancellation.rules.js';

type Db = Pick<
  Prisma.TransactionClient,
  'purchaseOrderItem' | 'partCancellation' | 'workshopTaskLineItem'
>;

const ITEM_INCLUDE = {
  catalog_item: {
    select: { sku: true, name: true, unit: true, brand_id: true },
  },
  purchase_order: {
    select: {
      id: true,
      order_number: true,
      status: true,
      sent_at: true,
      expected_delivery_date: true,
      vendor_id: true,
      vendor: { select: { name: true, email: true } },
      order_uploads: { select: { id: true } },
    },
  },
  sales_order: { select: { id: true, order_number: true, status: true } },
  sales_order_item: { select: { catalog_item_id: true } },
  _count: { select: { receipt_lines: true } },
  parts_reservation: {
    select: {
      id: true,
      status: true,
      detached_at: true,
      quantity: true,
      quantity_received: true,
      quantity_consumed: true,
      quantity_staged: true,
      quantity_returned: true,
      requisition_line: { select: { requisition_id: true } },
      workshop_task_line_item: {
        select: {
          id: true,
          workshop_task: {
            select: {
              workshop_order: { select: { id: true, order_number: true } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.PurchaseOrderItemInclude;

export type CancellationItem = Prisma.PurchaseOrderItemGetPayload<{
  include: typeof ITEM_INCLUDE;
}>;

export type Scope = { tenantId: string; siteId: string };

export function findItems(
  db: Db,
  scope: Scope,
  where: Prisma.PurchaseOrderItemWhereInput,
): Promise<CancellationItem[]> {
  return db.purchaseOrderItem.findMany({
    where: {
      AND: [
        where,
        {
          tenant_id: scope.tenantId,
          purchase_order: {
            site_id: scope.siteId,
            status: { not: PurchaseOrderStatus.CANCELLED },
          },
        },
      ],
    },
    include: ITEM_INCLUDE,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
}

/** The job was cancelled, the line removed or the customer order no longer asks for this article. */
export function originOf(item: CancellationItem): {
  abandoned: boolean;
  origin: PartCancellationOriginDto | null;
} {
  const slice = item.parts_reservation;
  if (slice) {
    const order = slice.workshop_task_line_item.workshop_task.workshop_order;
    // A delivery without a free tote moves the whole job share to stock: supplied, not abandoned (AUT-3293).
    const supplied = slice.quantity.eq(0) && item.quantity_received.gt(0);
    return {
      abandoned:
        !supplied &&
        slice.status === PartsReservationStatus.CANCELLED &&
        slice.detached_at !== null,
      origin: { type: 'WORKSHOP', id: order.id, number: order.order_number },
    };
  }
  if (!item.sales_order) return { abandoned: false, origin: null };
  return {
    abandoned: isAbandonedSupplierLine(item),
    origin: {
      type: 'COUNTER',
      id: item.sales_order.id,
      number: item.sales_order.order_number,
    },
  };
}

export const calendarDay = (date: Date | null): string | null =>
  date ? date.toISOString().slice(0, 10) : null;

/** Lines a job may have left behind; `originOf` makes the final call for counter lines. */
const CANDIDATES: Prisma.PurchaseOrderItemWhereInput = {
  purchase_order: { status: { not: PurchaseOrderStatus.COMPLETED } },
  OR: [
    {
      parts_reservation: {
        status: PartsReservationStatus.CANCELLED,
        detached_at: { not: null },
        quantity: { gt: 0 },
      },
    },
    {
      quantity_received: 0,
      parts_reservation: {
        status: PartsReservationStatus.CANCELLED,
        detached_at: { not: null },
      },
    },
    { sales_order_id: { not: null }, sales_cancel_decision: null },
  ],
};

type CancellationRow = Prisma.PartCancellationGetPayload<object>;

type OrderNames = { number: string; vendorName: string };

/** The supplier line as it stands now. */
function lineFields(item: CancellationItem) {
  const { abandoned, origin } = originOf(item);
  return {
    purchaseOrderItemId: item.id,
    purchaseOrderId: item.purchase_order_id,
    purchaseOrderNumber: item.purchase_order.order_number,
    vendorName: item.purchase_order.vendor.name,
    sku: item.catalog_item.sku,
    partName: item.catalog_item.name,
    unit: item.catalog_item.unit,
    sent: supplierKnows(item.purchase_order),
    abandoned,
    origin,
    expectedDate: calendarDay(item.purchase_order.expected_delivery_date),
  };
}

/** A confirmed line may be gone: the record keeps what was cancelled. */
function removedLineFields(row: CancellationRow, names: OrderNames) {
  return {
    purchaseOrderItemId: row.purchase_order_item_id,
    purchaseOrderId: row.purchase_order_id,
    purchaseOrderNumber: names.number,
    vendorName: names.vendorName,
    sku: row.sku,
    partName: row.part_name,
    unit: '',
    sent: true,
    abandoned: false,
    origin: null,
    expectedDate: null,
  };
}

const NOTHING_RECORDED = {
  wish: null,
  channel: null,
  contactName: null,
  requestedAt: null,
  costAmount: null,
  costNote: null,
  reason: null,
};

/** What the parts department recorded about the request. */
function recordFields(row: CancellationRow | undefined) {
  if (!row) return NOTHING_RECORDED;
  return {
    wish: row.wish,
    channel: row.channel,
    contactName: row.contact_name,
    requestedAt: row.requested_at,
    costAmount: row.cost_amount?.toString() ?? null,
    costNote: row.cost_note,
    reason: row.reason,
  };
}

function toEntry(
  item: CancellationItem | undefined,
  row: CancellationRow | undefined,
  orderNumberFallback: OrderNames,
): { entry: PartCancellationDto; acknowledged: boolean } {
  const open = item ? openQuantity(item) : row!.quantity!;
  const fields = item
    ? lineFields(item)
    : removedLineFields(row!, orderNumberFallback);
  const state = cancellationState(
    effectiveStatus(row?.status, fields.abandoned),
    open,
  );
  const recorded = state !== 'OPEN' && state !== 'ARRIVED';
  const entry: PartCancellationDto = {
    ...fields,
    ...recordFields(row),
    quantity: ((recorded ? row?.quantity : null) ?? open).toString(),
    state,
  };
  return { entry, acknowledged: row?.acknowledged_at != null };
}

const ROW_INCLUDE = {
  purchase_order: {
    select: { order_number: true, vendor: { select: { name: true } } },
  },
} satisfies Prisma.PartCancellationInclude;

type ListRow = Prisma.PartCancellationGetPayload<{
  include: typeof ROW_INCLUDE;
}>;

function findRows(
  db: Db,
  scope: Scope,
  where: Prisma.PartCancellationWhereInput,
): Promise<ListRow[]> {
  return db.partCancellation.findMany({
    where: {
      AND: [
        where,
        {
          tenant_id: scope.tenantId,
          purchase_order: { site_id: scope.siteId },
        },
      ],
    },
    include: ROW_INCLUDE,
    orderBy: { createdAt: 'asc' },
  });
}

/** Every line of one order with its records. */
async function loadOrderLines(db: Db, scope: Scope, purchaseOrderId: string) {
  return {
    rows: await findRows(db, scope, { purchase_order_id: purchaseOrderId }),
    items: await findItems(db, scope, { purchase_order_id: purchaseOrderId }),
  };
}

/** Abandoned lines and lines with an unfinished record, each with its record whatever that says. */
async function loadListLines(db: Db, scope: Scope) {
  const candidates = await findItems(db, scope, CANDIDATES);
  const known = candidates.map((item) => item.id);
  const rows = await findRows(db, scope, {
    OR: [
      { purchase_order_item_id: { in: known } },
      {
        status: {
          in: ['OPEN', 'REQUESTED', 'REFUSED', 'RETURN_AFTER_ARRIVAL'],
        },
        acknowledged_at: null,
      },
    ],
  });
  const others = rows
    .map((row) => row.purchase_order_item_id)
    .filter((id) => !known.includes(id));
  const recorded = await findItems(db, scope, { id: { in: others } });
  return { rows, items: [...candidates, ...recorded] };
}

/** The parts department's list; with `purchaseOrderId`, every open sent line and every record of that order. */
export async function loadCancellations(
  db: Db,
  scope: Scope,
  purchaseOrderId?: string,
): Promise<PartCancellationDto[]> {
  const { rows, items } = purchaseOrderId
    ? await loadOrderLines(db, scope, purchaseOrderId)
    : await loadListLines(db, scope);
  const rowOf = new Map(rows.map((r) => [r.purchase_order_item_id, r]));
  const seen = new Set(items.map((item) => item.id));
  const fallback = { number: '', vendorName: '' };
  const entries = [
    ...items.map((item) => toEntry(item, rowOf.get(item.id), fallback)),
    // Without its line (deleted, or the order cancelled) only a confirmation is still worth reading.
    ...rows
      .filter(
        (r) =>
          r.status === 'CONFIRMED' &&
          !seen.has(r.purchase_order_item_id) &&
          r.quantity,
      )
      .map((r) =>
        toEntry(undefined, r, {
          number: r.purchase_order.order_number,
          vendorName: r.purchase_order.vendor.name,
        }),
      ),
  ];
  return entries
    .filter(({ entry, acknowledged }) => {
      const open = entry.state === 'OPEN';
      if (open && Number(entry.quantity) <= 0) return false;
      if (purchaseOrderId) return !open || entry.sent;
      return isOnPartsList({ ...entry, acknowledged });
    })
    .map(({ entry }) => entry);
}

/** What the job asked for; a raised supplier line carries more, the rest is stock (AUT-3293). */
export function jobQuantity(item: CancellationItem) {
  return item.parts_reservation?.quantity ?? item.quantity;
}

/** Part lines of open jobs that are short of exactly this article and quantity, as the parts demand counts it. */
export async function findWaitingLines(
  db: Db,
  scope: Scope,
  item: CancellationItem,
) {
  if (item.quantity_received.gt(0)) return [];
  const lines = await db.workshopTaskLineItem.findMany({
    where: {
      tenant_id: scope.tenantId,
      type: WorkshopLineItemType.PART,
      catalog_item_id: item.catalog_item_id,
      OR: [
        { part_execution_status: null },
        {
          part_execution_status: {
            not: WorkshopPartLineExecutionStatus.CANCELLED,
          },
        },
      ],
      workshop_task: {
        workshop_order: {
          site_id: scope.siteId,
          status: { in: [...OPEN_WORKSHOP_ORDER_STATUSES] },
        },
      },
    },
    select: {
      id: true,
      quantity: true,
      parts_reservations: {
        where: { tenant_id: scope.tenantId },
        select: {
          quantity: true,
          quantity_consumed: true,
          quantity_staged: true,
          quantity_returned: true,
          status: true,
        },
      },
      workshop_task: {
        select: {
          workshop_order: {
            select: {
              order_number: true,
              vehicle: { select: { make_brand_id: true } },
            },
          },
        },
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return lines
    .filter((line) =>
      lineQuantities(line).shortageQuantity.eq(jobQuantity(item)),
    )
    .map((line) => ({
      workshopTaskLineItemId: line.id,
      orderNumber: line.workshop_task.workshop_order.order_number,
      makeBrandId: line.workshop_task.workshop_order.vehicle.make_brand_id,
    }));
}
