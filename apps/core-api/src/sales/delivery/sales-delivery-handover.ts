import { randomUUID } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  AuditLogAction,
  SalesOrderStatus,
  type Prisma,
  type SalesDelivery,
} from '@prisma/client';
import type { AuditService } from '../../audit/audit.service.js';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../../common/utils/status-transition.js';
import { isCollectiveBillingEnabled } from '../../customer/collective-billing.flag.js';
import { assertCustomerNotBlocked } from '../../customer/customer-block.helpers.js';
import {
  loadCatalogRevenueGroups,
  loadDefaultRevenueGroups,
} from '../../finance/default-revenue-groups.helpers.js';
import {
  assertNotInLockedFiscalPeriod,
  lockFinanceSettingsAndLoadLockDate,
} from '../../finance/fiscal-lock.helpers.js';
import type { AtpService } from '../../inventory/atp.service.js';
import type { InventoryValuationService } from '../../inventory/inventory-valuation.service.js';
import type { StockMoveService } from '../../inventory/stock-move.service.js';
import {
  resolveInvoiceOwnershipFromSource,
  type ResolvedInvoiceOwnership,
} from '../../invoices/invoice-ownership.resolver.js';
import { assertOwnershipUnchanged } from '../../invoices/invoice-snapshot-v2.helpers.js';
import {
  orderPayerOf,
  orderPayerRecordOf,
} from '../../invoices/payer/order-payer.js';
import {
  lockLegalEntityAndAssertActive,
  lockSitesBeforeFinanceSettings,
} from '../../site/document-retarget.helpers.js';
import { DOCUMENT_LINE_ORDER } from '../helpers/document-line-order.js';
import { processSaleInventoryDeduction } from '../helpers/invoice-inventory.helpers.js';
import {
  allowedInvoiceTaxRates,
  assertInvoiceItemsValid,
  resolveInvoiceTaxCountry,
} from '../helpers/invoice-item-validation.helpers.js';
import { resolveSiteTimeZone } from '../helpers/invoice-number.helpers.js';
import {
  assertNotDelivered,
  orderIsCancelled,
} from '../helpers/sales-order-cancel.helpers.js';
import {
  lockSalesOrderRow,
  orderAlreadyHasInvoice,
  orderHasNoItems,
} from '../helpers/sales-order-invoice.helpers.js';
import { splitOffMissingQuantities } from '../helpers/sales-order-partial-delivery.helpers.js';
import { releaseReservationsForSale } from '../helpers/sales-order-reservation.helpers.js';
import { assertSalesOrderVersionCurrent } from '../helpers/sales-order-stale.helpers.js';
import { assertNotSalesQuote } from '../helpers/sales-quote.helpers.js';
import type { HandOverSalesOrderDto } from './dto/hand-over-sales-order.dto.js';
import { isHandoverOffered } from './sales-delivery-eligibility.js';
import {
  freezeDeliveryLines,
  type FrozenDeliveryLine,
} from './sales-delivery-lines.js';
import {
  allocateDeliveryNumber,
  deliveryDayOf,
} from './sales-delivery-number.js';

export interface HandoverServices {
  audit: AuditService;
  atp: AtpService;
  valuation: InventoryValuationService;
  stockMoves: StockMoveService;
}

/** Everything the request decides before the transaction opens. */
export interface HandoverRequest {
  tenantId: string;
  orderId: string;
  authorizedSiteIds: string[];
  idempotencyKey: string;
  dto: HandOverSalesOrderDto;
  /** Internal id of the acting user. */
  actorId: string;
  /** Sign-in id and role, as the customer block records an override. */
  authUser: { userId?: string | null; role?: string | null };
}

const HANDOVER_ORDER_INCLUDE = {
  items: {
    orderBy: [...DOCUMENT_LINE_ORDER],
    include: { catalog_item: { select: { sku: true, unit: true } } },
  },
  invoice: { select: { id: true } },
  customer: { select: { id: true, block_level: true, block_reason: true } },
  bill_to_customer: {
    select: { id: true, block_level: true, block_reason: true },
  },
} satisfies Prisma.SalesOrderInclude;

type HandoverOrder = Prisma.SalesOrderGetPayload<{
  include: typeof HANDOVER_ORDER_INCLUDE;
}>;

/** Legal entity, site, finance settings, order: the lock order of ADR-0023. */
async function lockHandover(
  tx: Prisma.TransactionClient,
  request: HandoverRequest,
): Promise<ResolvedInvoiceOwnership & { lockDate: Date | null }> {
  const { tenantId, orderId, authorizedSiteIds } = request;
  const source = {
    sales_order_id: orderId,
    workshop_order_id: null,
    vehicle_sale_id: null,
  };
  const initial = await resolveInvoiceOwnershipFromSource(
    tx,
    tenantId,
    authorizedSiteIds,
    source,
  );
  await lockLegalEntityAndAssertActive(tx, tenantId, initial.legalEntityId);
  await lockSitesBeforeFinanceSettings(tx, tenantId, [initial.siteId]);
  const lockDate = await lockFinanceSettingsAndLoadLockDate(
    tx,
    tenantId,
    initial.legalEntityId,
  );
  await lockSalesOrderRow(tx, tenantId, authorizedSiteIds, orderId);
  assertOwnershipUnchanged(
    initial,
    await resolveInvoiceOwnershipFromSource(
      tx,
      tenantId,
      authorizedSiteIds,
      source,
    ),
  );
  return { ...initial, lockDate };
}

/** The order as it stands under the row lock. */
async function loadOrder(
  tx: Prisma.TransactionClient,
  { tenantId, orderId }: HandoverRequest,
  siteId: string,
): Promise<HandoverOrder> {
  const order = await tx.salesOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    include: HANDOVER_ORDER_INCLUDE,
  });
  if (!order) throw new NotFoundException('Sales order not found');
  return order;
}

async function assertHandoverPossible(
  tx: Prisma.TransactionClient,
  { tenantId, dto }: HandoverRequest,
  order: HandoverOrder,
  { siteId, legalEntityId }: ResolvedInvoiceOwnership,
): Promise<void> {
  assertNotDelivered(order.status);
  if (order.invoice) throw orderAlreadyHasInvoice(order.invoice.id);
  if (order.status === SalesOrderStatus.CANCELLED) throw orderIsCancelled();
  assertNotSalesQuote(order.status);
  if (order.items.length === 0) throw orderHasNoItems();
  // While the platform flag is off the route does not exist.
  if (!(await isCollectiveBillingEnabled(tx, tenantId))) {
    throw new NotFoundException();
  }
  if (!(await isHandoverOffered(tx, tenantId, order.id))) {
    throw new ConflictException({
      code: 'SALES_ORDER_HANDOVER_NOT_POSSIBLE',
      message:
        'This order cannot be handed over for a collective invoice. Please use the normal invoice.',
    });
  }
  await assertSalesOrderVersionCurrent(
    tx,
    { tenantId, id: order.id, siteId },
    dto.expectedUpdatedAt,
  );
  assertInvoiceItemsValid(
    order.items.map((item) => ({
      description: item.description,
      quantity: item.quantity,
      taxRate: item.tax_rate,
    })),
    allowedInvoiceTaxRates(
      await resolveInvoiceTaxCountry(tx, tenantId, {
        legal_entity_id: legalEntityId,
      }),
    ),
  );
}

/** The payer and the ordering customer; one owner override with a reason covers both. */
async function assertCustomersNotBlocked(
  tx: Prisma.TransactionClient,
  { dto, authUser }: HandoverRequest,
  order: HandoverOrder,
  audit: AuditService,
): Promise<void> {
  const payer = orderPayerRecordOf(order);
  const customers =
    payer.id === order.customer.id ? [payer] : [payer, order.customer];
  for (const customer of customers) {
    await assertCustomerNotBlocked({
      customer,
      action: 'INVOICING',
      override: dto,
      userRole: authUser.role,
      userId: authUser.userId,
      auditService: audit,
      tx,
      targetEntityType: 'SalesOrder',
      targetEntityId: order.id,
    });
  }
}

/** Leaves on the order only what is in stock; the rest moves to a follow-up order (AUT-3373). */
async function keepOnlyInStock(
  tx: Prisma.TransactionClient,
  services: HandoverServices,
  request: HandoverRequest,
  order: HandoverOrder,
  siteId: string,
): Promise<HandoverOrder> {
  const { tenantId, orderId } = request;
  // Valuation before stock, like a goods receipt; the split locks stock.
  await services.valuation.lockForCostDecision(
    tx,
    tenantId,
    order.items.flatMap((item) =>
      item.catalog_item_id ? [{ siteId, itemId: item.catalog_item_id }] : [],
    ),
  );
  await splitOffMissingQuantities(tx, {
    tenantId,
    siteId,
    orderId,
    auditService: services.audit,
  });
  return loadOrder(tx, request, siteId);
}

async function freezeLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  deliveryId: string,
  items: HandoverOrder['items'],
): Promise<FrozenDeliveryLine[]> {
  const defaultGroups = await loadDefaultRevenueGroups(tx, tenantId);
  const catalogGroups = await loadCatalogRevenueGroups(
    tx,
    tenantId,
    items.map((item) => item.catalog_item_id),
  );
  return freezeDeliveryLines(items, {
    tenantId,
    deliveryId,
    catalogGroups,
    defaultGroups,
  });
}

/** Uses up the picks, books the rest out of the bins and links every booking to its delivery line. */
async function bookStock(
  tx: Prisma.TransactionClient,
  services: HandoverServices,
  request: HandoverRequest,
  siteId: string,
  deliveryNumber: string,
  lines: FrozenDeliveryLine[],
): Promise<void> {
  const { tenantId, orderId, actorId } = request;
  await releaseReservationsForSale(
    tx,
    { tenantId, siteId, orderId, invoiceItems: lines },
    services.valuation,
  );
  const bookings = await processSaleInventoryDeduction({
    tx,
    tenantId,
    siteId,
    invoiceItems: lines,
    invoiceNumber: deliveryNumber,
    atpService: services.atp,
    inventoryValuationService: services.valuation,
    createdByUserId: actorId,
    salesOrderId: orderId,
    stockMoveService: services.stockMoves,
  });
  if (bookings.length === 0) return;
  await tx.salesDeliveryStockBooking.createMany({
    data: bookings.map(({ itemId, transactionId }) => ({
      tenant_id: tenantId,
      delivery_line_id: itemId,
      inventory_transaction_id: transactionId,
    })),
  });
}

/**
 * AUT-4530: hands an order over in the caller's transaction: number, frozen lines, stock and the state DELIVERED, or
 * nothing at all. Every check reads what is stored under the locks.
 */
export async function handOverSalesOrder(
  tx: Prisma.TransactionClient,
  services: HandoverServices,
  request: HandoverRequest,
): Promise<SalesDelivery> {
  const { tenantId, orderId, dto } = request;
  const { lockDate, ...ownership } = await lockHandover(tx, request);
  const { siteId, legalEntityId } = ownership;

  // Read under the finance lock, so a higher number never carries an earlier day.
  const now = new Date();
  const timeZone = await resolveSiteTimeZone(tx, tenantId, siteId);
  assertNotInLockedFiscalPeriod(now, lockDate, timeZone);
  const day = deliveryDayOf(now, timeZone);

  const stored = await loadOrder(tx, request, siteId);
  await assertHandoverPossible(tx, request, stored, ownership);
  await assertCustomersNotBlocked(tx, request, stored, services.audit);

  // Before the stock: its bookings carry the number and cannot be changed later.
  const deliveryNumber = await allocateDeliveryNumber(
    tx,
    tenantId,
    legalEntityId,
    day.year,
  );
  const order = dto.only_in_stock
    ? await keepOnlyInStock(tx, services, request, stored, siteId)
    : stored;

  const delivery = await tx.salesDelivery.create({
    data: {
      id: randomUUID(),
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      site_id: siteId,
      sales_order_id: orderId,
      customer_id: order.customer_id,
      recipient_customer_id: orderPayerOf(order).customerId,
      delivery_number: deliveryNumber,
      delivery_date: day.date,
      delivered_at: now,
      delivered_by_user_id: request.actorId,
      picked_up_by: dto.picked_up_by?.trim() || null,
      idempotency_key: request.idempotencyKey,
    },
  });
  const lines = await freezeLines(tx, tenantId, delivery.id, order.items);
  await tx.salesDeliveryLine.createMany({ data: lines });
  await bookStock(tx, services, request, siteId, deliveryNumber, lines);

  await guardedStatusUpdate(bindStatusUpdateMany(tx.salesOrder), {
    id: orderId,
    tenantId,
    from: order.status,
    to: SalesOrderStatus.DELIVERED,
    extraWhere: { site_id: siteId },
  });
  // Without who picked the goods up: that is personal data.
  await services.audit.recordTenantMutation(
    {
      entityType: 'SalesOrder',
      entityId: orderId,
      action: AuditLogAction.UPDATE,
      source: 'sales_order_handover',
      after: {
        delivery_id: delivery.id,
        delivery_number: deliveryNumber,
        delivery_date: day.date.toISOString().slice(0, 10),
      },
    },
    tx,
  );
  return delivery;
}
