import { Injectable, NotFoundException } from '@nestjs/common';
import { PurchaseOrderStatus, type Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { PushNotifierService } from '../../push/push-notifier.service.js';
import { resolveCurrentUser } from '../../site/site.authorization.js';
import {
  assertVendorDeliveryNoteNotBooked,
  lockDeliveryNote,
} from '../../inventory/delivery-note-duplicate.js';
import { claimReceiptKey } from '../purchase-receipt-idempotency.helpers.js';
import { PurchaseReceiptService } from '../purchase-receipt.service.js';
import {
  PURCHASE_ORDER_DETAIL_ITEMS,
  toPurchaseOrderDetail,
} from '../purchase-order-query.helpers.js';
import { loadDeliveryTargets, type DeliveryScope } from './delivery-targets.js';
import type { ReceiveDeliveryDto } from './purchase-delivery.dto.js';

export const PURCHASE_DELIVERY_IDEMPOTENCY_SCOPE =
  'purchase-deliveries.receive';

/** Hundreds of lines over several orders take longer than the 5 s default of an interactive transaction. */
const DELIVERY_TRANSACTION = { timeout: 60_000, maxWait: 10_000 };

/** Orders that still expect goods, as the `open` filter of the order list. */
const OPEN_STATUSES = [
  PurchaseOrderStatus.DRAFT,
  PurchaseOrderStatus.SENT,
  PurchaseOrderStatus.PARTIAL,
];

/** "Lieferung einbuchen" (AUT-3300): one carton with goods of several orders of one supplier. */
@Injectable()
export class PurchaseDeliveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly pushNotifier: PushNotifierService,
    private readonly receiptService: PurchaseReceiptService,
  ) {}

  async listVendors() {
    const { tenantId, siteId } = await this.getScope();
    const orders = await this.prisma.purchaseOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        status: { in: OPEN_STATUSES },
        items: { some: { tenant_id: tenantId } },
      },
      select: { vendor: { select: { id: true, name: true } } },
    });
    const vendors = new Map<
      string,
      { id: string; name: string; openOrders: number }
    >();
    for (const { vendor } of orders) {
      const entry = vendors.get(vendor.id) ?? { ...vendor, openOrders: 0 };
      entry.openOrders += 1;
      vendors.set(vendor.id, entry);
    }
    return [...vendors.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Every open order of the supplier with its lines; sent orders first, drafts last, oldest first. */
  async openDelivery(vendorId: string) {
    const scope = await this.getScope();
    const orders = await this.prisma.purchaseOrder.findMany({
      where: {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        vendor_id: vendorId,
        status: { in: OPEN_STATUSES },
      },
      include: { vendor: true, items: PURCHASE_ORDER_DETAIL_ITEMS },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const isDraft = (order: { status: PurchaseOrderStatus }) =>
      order.status === PurchaseOrderStatus.DRAFT ? 1 : 0;
    const open = orders
      .filter((order) =>
        order.items.some((item) => item.quantity.gt(item.quantity_received)),
      )
      .sort((a, b) => isDraft(a) - isDraft(b));
    const catalogItemIds = open.flatMap((order) =>
      order.items.map((item) => item.catalog_item_id),
    );
    return {
      orders: open.map(toPurchaseOrderDetail),
      targets: await loadDeliveryTargets(this.prisma, scope, catalogItemIds),
    };
  }

  /** Target bins of one order's lines, for its receive dialog. */
  async orderTargets(orderId: string) {
    const scope = await this.getScope();
    const items = await this.prisma.purchaseOrderItem.findMany({
      where: {
        tenant_id: scope.tenantId,
        purchase_order_id: orderId,
        purchase_order: { tenant_id: scope.tenantId, site_id: scope.siteId },
      },
      select: { catalog_item_id: true },
    });
    return loadDeliveryTargets(
      this.prisma,
      scope,
      items.map((item) => item.catalog_item_id),
    );
  }

  /** All orders book in one transaction: either the whole delivery or nothing. */
  async receive(dto: ReceiveDeliveryDto, idempotencyKey?: string) {
    const scope = await this.getScope();
    const user = await resolveCurrentUser(
      this.prisma,
      this.tenantContext,
      scope.tenantId,
    );
    const result = await this.prisma.$transaction(
      async (tx) => this.book(tx, scope, dto, user?.id ?? null, idempotencyKey),
      DELIVERY_TRANSACTION,
    );
    await this.pushNotifier.wakeUp(scope.tenantId, result.pushRowIds);
    return { orders: result.orders };
  }

  private async book(
    tx: Prisma.TransactionClient,
    scope: DeliveryScope,
    dto: ReceiveDeliveryDto,
    userId: string | null,
    idempotencyKey?: string,
  ) {
    const fresh =
      idempotencyKey === undefined ||
      (await claimReceiptKey(
        tx,
        scope.tenantId,
        dto.vendorId,
        { key: idempotencyKey, content: dto },
        PURCHASE_DELIVERY_IDEMPOTENCY_SCOPE,
      ));
    const orders = await this.loadVendorOrders(tx, scope, dto);
    const pushRowIds: string[] = [];
    if (!fresh) return { orders, pushRowIds };

    await this.guardDeliveryNote(tx, scope, dto);
    // Same order of row locks for every delivery, so two of them never wait on each other in a circle.
    const sorted = [...dto.orders].sort((a, b) =>
      a.orderId.localeCompare(b.orderId),
    );
    await this.receiptService.lockReceiptsInTransaction(tx, sorted);
    for (const { orderId, items } of sorted) {
      const receipt = await this.receiptService.receiveItemsInTransaction(
        tx,
        orderId,
        items,
        dto.warehouseRootId,
        {
          deliveryNoteNumber: dto.deliveryNoteNumber,
          receivedOn: dto.receivedOn,
          note: dto.note,
          receivedByUserId: userId,
        },
      );
      pushRowIds.push(...receipt.pushRowIds);
    }
    return { orders, pushRowIds };
  }

  private async loadVendorOrders(
    tx: Prisma.TransactionClient,
    { tenantId, siteId }: DeliveryScope,
    dto: ReceiveDeliveryDto,
  ) {
    const orders = await tx.purchaseOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        vendor_id: dto.vendorId,
        id: { in: dto.orders.map((order) => order.orderId) },
      },
      select: { id: true, order_number: true },
      orderBy: { order_number: 'asc' },
    });
    if (orders.length !== dto.orders.length) {
      throw new NotFoundException('Purchase Order not found');
    }
    return orders;
  }

  /** Once per delivery: the receipts of its own orders must not count as "already booked". */
  private async guardDeliveryNote(
    tx: Prisma.TransactionClient,
    { tenantId, siteId }: DeliveryScope,
    dto: ReceiveDeliveryDto,
  ): Promise<void> {
    const reference = dto.deliveryNoteNumber?.trim();
    if (!reference) return;
    await lockDeliveryNote(tx, tenantId, reference);
    if (dto.confirmDuplicateDeliveryNote) return;
    await assertVendorDeliveryNoteNotBooked(tx, {
      tenantId,
      siteId,
      orderId: dto.orders[0].orderId,
      reference,
    });
  }

  private async getScope(): Promise<DeliveryScope> {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    return { tenantId, siteId };
  }
}
