import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditLogAction,
  LocationType,
  Prisma,
  SalesOrderStatus,
  TransactionType,
} from '@prisma/client';
import type { AuditService } from '../../audit/audit.service.js';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../../common/utils/status-transition.js';
import { assertNotInLockedFiscalPeriod } from '../../finance/fiscal-lock.helpers.js';
import type { LedgerService } from '../../inventory/ledger.service.js';
import { assertStockQuantityValid } from '../../inventory/stock-quantity-unit.js';
import { resolveSiteTimeZone } from '../helpers/invoice-number.helpers.js';
import { SALES_ORDER_FULLY_RETURNED_REASON } from '../helpers/sales-order-cancel.helpers.js';
import type { ReturnSalesDeliveryDto } from './dto/return-sales-delivery.dto.js';
import { lockDeliveryOrder, lockSalesDelivery } from './sales-delivery-lock.js';
import { deliveryDayOf } from './sales-delivery-number.js';
import {
  CREDITED_GOODS_SELECT,
  openQuantityOf,
} from './sales-delivery-open.js';

import Decimal = Prisma.Decimal;

interface ReturnServices {
  audit: AuditService;
  ledger: LedgerService;
}

/** Everything the request decides before the transaction opens. */
export interface ReturnRequest {
  tenantId: string;
  orderId: string;
  authorizedSiteIds: string[];
  idempotencyKey: string;
  dto: ReturnSalesDeliveryDto;
  /** Internal id of the acting user. */
  actorId: string;
}

const RETURNABLE_DELIVERY_SELECT = {
  id: true,
  delivery_number: true,
  sales_order: { select: { status: true } },
  lines: {
    select: {
      id: true,
      catalog_item_id: true,
      unit: true,
      quantity: true,
      sales_order_item_id: true,
      sales_order_item: { select: { linked_line_id: true } },
      returns: { select: { quantity: true } },
      // Goods credited on an earlier invoice must not come back a second time.
      invoice_links: { select: CREDITED_GOODS_SELECT },
      stock_bookings: {
        // Only what the handover booked out, not earlier returns.
        where: { return_id: null },
        select: {
          inventory_transaction: {
            select: { quantity: true, cost_basis: true },
          },
        },
      },
    },
  },
} satisfies Prisma.SalesDeliverySelect;

type ReturnableDelivery = Prisma.SalesDeliveryGetPayload<{
  select: typeof RETURNABLE_DELIVERY_SELECT;
}>;
type ReturnableLine = ReturnableDelivery['lines'][number];

/**
 * True when this key has already booked exactly this return. Asked before every business check, so the refusal of a
 * repeated request proves that nothing was booked under its key.
 */
export async function isReturnStored(
  db: Pick<Prisma.TransactionClient, 'salesDeliveryReturn'>,
  request: ReturnRequest,
): Promise<boolean> {
  const { tenantId, orderId, authorizedSiteIds, idempotencyKey, dto } = request;
  // site-scope-exempt: a key is unique in the tenant; the site is checked below (AUT-4534)
  const stored = await db.salesDeliveryReturn.findFirst({
    where: { tenant_id: tenantId, idempotency_key: idempotencyKey },
    select: {
      delivery_line_id: true,
      quantity: true,
      reason: true,
      delivery_line: {
        select: {
          delivery: { select: { sales_order_id: true, site_id: true } },
        },
      },
      stock_bookings: {
        select: { inventory_transaction: { select: { location_id: true } } },
      },
    },
  });
  if (!stored) return false;
  const { delivery } = stored.delivery_line;
  if (!authorizedSiteIds.includes(delivery.site_id)) {
    throw new NotFoundException('Sales order not found');
  }
  const locationId =
    stored.stock_bookings[0]?.inventory_transaction.location_id ?? null;
  const same =
    delivery.sales_order_id === orderId &&
    stored.delivery_line_id === dto.delivery_line_id &&
    stored.quantity.eq(dto.quantity) &&
    // An erasure of the customer clears the reason.
    (stored.reason === null || stored.reason === dto.reason) &&
    locationId === (dto.location_id ?? null);
  if (!same) {
    throw new ConflictException({
      code: 'IDEMPOTENCY_KEY_REUSED',
      message: 'Idempotency-Key was already used for another return.',
    });
  }
  return true;
}

/** Unit cost of the handover, weighted over its bookings; null when it is not known for every piece. */
export function originalUnitCost(
  bookings: readonly { quantity: Decimal; cost_basis: Decimal | null }[],
): Decimal | null {
  if (bookings.length === 0) {
    throw new Error('A delivered article line has no stock booking.');
  }
  let value = new Decimal(0);
  let pieces = new Decimal(0);
  for (const { quantity, cost_basis: cost } of bookings) {
    if (cost === null) return null;
    value = value.add(quantity.abs().mul(cost));
    pieces = pieces.add(quantity.abs());
  }
  return value.div(pieces).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

/** Why nothing can be returned. A cancelled order gave everything back and has no invoice to credit. */
export function notReturnable(
  status: SalesOrderStatus | undefined,
): ConflictException {
  if (status === SalesOrderStatus.CANCELLED) {
    return new ConflictException({
      code: 'SALES_DELIVERY_FULLY_RETURNED',
      message: 'Everything from this delivery has already been returned.',
    });
  }
  return new ConflictException({
    code: 'SALES_DELIVERY_NOT_RETURNABLE',
    message:
      'This delivery cannot be returned here. After the invoice, please create a credit note.',
  });
}

/** The delivery as it stands under the locks, and the line the goods belong to. */
async function loadReturnable(
  tx: Prisma.TransactionClient,
  { tenantId, orderId, dto }: ReturnRequest,
  siteId: string,
): Promise<{ delivery: ReturnableDelivery; line: ReturnableLine }> {
  const delivery = await tx.salesDelivery.findFirst({
    where: { tenant_id: tenantId, site_id: siteId, sales_order_id: orderId },
    select: RETURNABLE_DELIVERY_SELECT,
  });
  if (delivery?.sales_order.status !== SalesOrderStatus.DELIVERED) {
    throw notReturnable(delivery?.sales_order.status);
  }
  const line = delivery.lines.find((row) => row.id === dto.delivery_line_id);
  if (!line) throw new NotFoundException('Delivery line not found');
  const open = openQuantityOf(line);
  if (open.lt(dto.quantity)) {
    const remaining = open.toString();
    throw new ConflictException({
      code: 'SALES_DELIVERY_RETURN_EXCEEDED',
      message: `Only ${remaining} of this delivery still open.`,
      remaining,
    });
  }
  return { delivery, line };
}

/** Where the goods of an article line go; null for a line without an article, which has no stock. */
async function resolveStockTarget(
  tx: Prisma.TransactionClient,
  { tenantId, dto }: ReturnRequest,
  siteId: string,
  line: ReturnableLine,
): Promise<{ itemId: string; locationId: string } | null> {
  const { quantity, location_id: locationId } = dto;
  if (line.catalog_item_id === null) {
    if (locationId) {
      throw new BadRequestException([
        'location_id must be empty for a line without an article',
      ]);
    }
    return null;
  }
  assertStockQuantityValid({ unit: line.unit, quantity });
  if (!locationId) {
    throw new BadRequestException({
      code: 'SALES_DELIVERY_RETURN_LOCATION_REQUIRED',
      message: 'Please choose a storage bin.',
    });
  }
  // Not a system bin such as KOM: picks skip those, so the goods would be stuck there.
  const location = await tx.storageLocation.findFirst({
    where: {
      id: locationId,
      tenant_id: tenantId,
      site_id: siteId,
      is_system: false,
      deletedAt: null,
    },
    select: { id: true },
  });
  if (!location) throw new NotFoundException('Location not found');
  return { itemId: line.catalog_item_id, locationId };
}

/** Books the goods back in at the cost of the handover and links the booking to the return. */
async function bookStockBack(
  tx: Prisma.TransactionClient,
  ledger: LedgerService,
  { tenantId, dto, actorId }: ReturnRequest,
  context: {
    siteId: string;
    returnId: string;
    deliveryNumber: string;
    line: ReturnableLine;
    target: { itemId: string; locationId: string };
  },
): Promise<void> {
  const { siteId, returnId, deliveryNumber, line, target } = context;
  // Site and user are passed in: the ledger would read them on a second connection.
  const [transactionId] = await ledger.recordTransactions(
    [
      {
        ...target,
        quantity: dto.quantity,
        type: TransactionType.SALE_ISSUE,
        referenceId: deliveryNumber,
        costBasis: originalUnitCost(
          line.stock_bookings.map((row) => row.inventory_transaction),
        ),
        createdByUserId: actorId,
      },
    ],
    tx,
    {
      authorizedSiteIds: [siteId],
      allowedLocationTypes: new Set([LocationType.bin]),
    },
  );
  await tx.salesDeliveryStockBooking.create({
    data: {
      tenant_id: tenantId,
      delivery_line_id: line.id,
      return_id: returnId,
      inventory_transaction_id: transactionId,
    },
  });
}

/**
 * AUT-4908: a part that comes back before billing takes its deposit and core charge with it: one unit of each per
 * returned unit, as far as the linked line is still open.
 */
function linkedReturns(
  delivery: ReturnableDelivery,
  line: ReturnableLine,
  quantity: number,
) {
  return delivery.lines.flatMap((child) => {
    if (child.sales_order_item?.linked_line_id !== line.sales_order_item_id) {
      return [];
    }
    const back = Decimal.min(openQuantityOf(child), quantity);
    return back.gt(0) ? [{ line: child, quantity: back }] : [];
  });
}

/** Nothing is left to bill: the order is cancelled. A delivered order cannot be cancelled by hand. */
async function cancelWhenAllIsBack(
  tx: Prisma.TransactionClient,
  { tenantId, orderId, dto }: ReturnRequest,
  siteId: string,
  delivery: ReturnableDelivery,
  now: Date,
  linked: ReturnType<typeof linkedReturns>,
): Promise<void> {
  const back = new Map<string, Decimal>([
    [dto.delivery_line_id, new Decimal(dto.quantity)],
    ...linked.map((row) => [row.line.id, row.quantity] as const),
  ]);
  const allBack = delivery.lines.every((line) =>
    openQuantityOf(line).eq(back.get(line.id) ?? 0),
  );
  if (!allBack) return;
  await guardedStatusUpdate(bindStatusUpdateMany(tx.salesOrder), {
    id: orderId,
    tenantId,
    from: SalesOrderStatus.DELIVERED,
    to: SalesOrderStatus.CANCELLED,
    extraWhere: { site_id: siteId },
    extraData: {
      cancel_reason: SALES_ORDER_FULLY_RETURNED_REASON,
      cancelled_at: now,
    },
  });
}

/**
 * AUT-4534: takes goods of a delivery back before billing, in the caller's transaction: return, stock and, when nothing
 * is left, the cancelled order, or nothing at all. Every check reads what is stored under the locks.
 */
export async function bookDeliveryReturn(
  tx: Prisma.TransactionClient,
  services: ReturnServices,
  request: ReturnRequest,
): Promise<void> {
  const { tenantId, orderId, dto, actorId } = request;
  const { lock, siteId } = await lockDeliveryOrder(tx, request);
  await lockSalesDelivery(tx, tenantId, siteId, orderId);
  // A parallel second click waited for the locks; after a partial return the order state does not stop it.
  if (await isReturnStored(tx, request)) return;

  const now = new Date();
  const timeZone = await resolveSiteTimeZone(tx, tenantId, siteId);
  assertNotInLockedFiscalPeriod(now, lock, timeZone);

  const { delivery, line } = await loadReturnable(tx, request, siteId);
  const target = await resolveStockTarget(tx, request, siteId, line);

  const returnId = randomUUID();
  await tx.salesDeliveryReturn.create({
    data: {
      id: returnId,
      tenant_id: tenantId,
      delivery_line_id: line.id,
      quantity: dto.quantity,
      return_date: deliveryDayOf(now, timeZone).date,
      returned_at: now,
      returned_by_user_id: actorId,
      reason: dto.reason,
      idempotency_key: request.idempotencyKey,
    },
  });
  if (target) {
    await bookStockBack(tx, services.ledger, request, {
      siteId,
      returnId,
      deliveryNumber: delivery.delivery_number,
      line,
      target,
    });
  }
  const linked = linkedReturns(delivery, line, dto.quantity);
  for (const row of linked) {
    await tx.salesDeliveryReturn.create({
      data: {
        id: randomUUID(),
        tenant_id: tenantId,
        delivery_line_id: row.line.id,
        quantity: row.quantity,
        return_date: deliveryDayOf(now, timeZone).date,
        returned_at: now,
        returned_by_user_id: actorId,
        reason: dto.reason,
        // One key per row; the request key stays on the returned part.
        idempotency_key: randomUUID(),
      },
    });
  }
  await cancelWhenAllIsBack(tx, request, siteId, delivery, now, linked);
  // Without the reason: it is free text and can name a person.
  await services.audit.recordTenantMutation(
    {
      entityType: 'SalesOrder',
      entityId: orderId,
      action: AuditLogAction.UPDATE,
      source: 'sales_order_return',
      after: {
        delivery_number: delivery.delivery_number,
        delivery_line_id: line.id,
        quantity: dto.quantity,
        return_id: returnId,
      },
    },
    tx,
  );
}
