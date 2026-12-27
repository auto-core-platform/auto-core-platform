import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditLogAction,
  PartsReservationStatus,
  Prisma,
  PurchaseOrderStatus,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { getRemainingCommitment } from '../parts-requisition/parts-requisition.helpers.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { openPickQuantity } from '../sales/sales-order/sales-pick.helpers.js';
import { CATALOG_ITEM_IN_USE_CODE } from './catalog-item-lifecycle.js';
import type { CatalogItemLifecycleDto } from './dto/catalog-item-lifecycle.dto.js';

const OPEN_ORDER_STATUSES = [
  PurchaseOrderStatus.DRAFT,
  PurchaseOrderStatus.SENT,
  PurchaseOrderStatus.PARTIAL,
];

const OPEN_RESERVATION_STATUSES = [
  PartsReservationStatus.OPEN,
  PartsReservationStatus.ORDERED,
  PartsReservationStatus.STAGED,
];

/** True when a booking, document position or order refers to the part, so it must stay. */
async function isItemInUse(
  tx: Prisma.TransactionClient,
  tenantId: string,
  itemId: string,
): Promise<boolean> {
  const where = { tenant_id: tenantId, catalog_item_id: itemId };
  const select = { id: true } as const;
  const uses = [
    () =>
      // site-scope-exempt: a booking at any site keeps the part
      tx.inventoryTransaction.findFirst({
        where: { tenant_id: tenantId, item_id: itemId },
        select,
      }),
    () =>
      // site-scope-exempt: stock at any site keeps the part
      tx.inventoryStock.findFirst({
        where: {
          ...where,
          OR: [
            { quantity_on_hand: { not: 0 } },
            { quantity_reserved: { not: 0 } },
          ],
        },
        select,
      }),
    () => tx.purchaseOrderItem.findFirst({ where, select }),
    () => tx.salesOrderItem.findFirst({ where, select }),
    () => tx.salesOrderItemPick.findFirst({ where, select }),
    () => tx.invoiceItem.findFirst({ where, select }),
    () => tx.workshopTaskLineItem.findFirst({ where, select }),
    () =>
      // site-scope-exempt: a transfer between any sites keeps the part
      tx.stockTransferLine.findFirst({ where, select }),
    () => tx.inventoryCountLine.findFirst({ where, select }),
    () => tx.vehicleSaleLine.findFirst({ where, select }),
    () => tx.laborPackageItem.findFirst({ where, select }),
    () => tx.scannerWrite.findFirst({ where, select }),
    () => tx.putawayLine.findFirst({ where, select }),
    () =>
      tx.catalogItem.findFirst({
        where: { tenant_id: tenantId, superseded_by_id: itemId },
        select,
      }),
  ];
  for (const use of uses) {
    if (await use()) return true;
  }
  return false;
}

const inUse = () =>
  new ConflictException({
    code: CATALOG_ITEM_IN_USE_CODE,
    message: 'The part has bookings, positions or orders',
  });

/**
 * The foreign keys of document, order, booking, package and successor references refuse the delete,
 * so one written after the check above still rolls it back. That is answered like any other use.
 */
async function refusingReferencedDelete(
  remove: () => Promise<void>,
): Promise<void> {
  try {
    await remove();
  } catch (error) {
    if ((error as { code?: unknown }).code === 'P2003') throw inUse();
    throw error;
  }
}

/** Deactivate, reactivate and delete of a part (AUT-3143). Every query is tenant-scoped. */
@Injectable()
export class CatalogItemLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly auditService: AuditService,
  ) {}

  /** What the deactivate confirmation names: remaining stock, reservations, open orders. */
  async describe(id: string): Promise<CatalogItemLifecycleDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const item = await this.requireItem(this.prisma, tenantId, id);
    const [
      stock,
      reservations,
      picks,
      salesReserved,
      orderLines,
      transferHolds,
    ] = await Promise.all([
      // site-scope-exempt: deactivating hits every site, so the dialog names all stock
      this.prisma.inventoryStock.aggregate({
        where: { tenant_id: tenantId, catalog_item_id: id },
        _sum: { quantity_on_hand: true },
      }),
      this.prisma.partsReservation.findMany({
        where: {
          tenant_id: tenantId,
          status: { in: OPEN_RESERVATION_STATUSES },
          detached_at: null,
          workshop_task_line_item: {
            tenant_id: tenantId,
            catalog_item_id: id,
          },
        },
        select: {
          quantity: true,
          quantity_consumed: true,
          quantity_returned: true,
        },
      }),
      // Sales picks hold their stock until invoiced or released; they are no parts reservations.
      this.prisma.salesOrderItemPick.findMany({
        where: { tenant_id: tenantId, catalog_item_id: id },
        select: {
          quantity: true,
          released_quantity: true,
          consumed_quantity: true,
        },
      }),
      this.prisma.salesOrderItemReservation.aggregate({
        where: { tenant_id: tenantId, catalog_item_id: id },
        _sum: { quantity: true },
      }),
      this.prisma.purchaseOrderItem.findMany({
        where: {
          tenant_id: tenantId,
          catalog_item_id: id,
          purchase_order: {
            tenant_id: tenantId,
            status: { in: OPEN_ORDER_STATUSES },
          },
        },
        select: {
          purchase_order_id: true,
          quantity: true,
          quantity_received: true,
        },
      }),
      this.prisma.stockTransferReservation.aggregate({
        where: {
          tenant_id: tenantId,
          catalog_item_id: id,
          released_at: null,
        },
        _sum: { quantity: true },
      }),
    ]);
    const zero = new Prisma.Decimal(0);
    const open = orderLines.filter((line) =>
      new Prisma.Decimal(line.quantity).gt(line.quantity_received),
    );
    return {
      inactive: item.deactivated_at !== null,
      stock: (stock._sum.quantity_on_hand ?? zero).toNumber(),
      reserved: reservations
        .reduce((sum, row) => sum.plus(getRemainingCommitment(row)), zero)
        .plus(picks.reduce((sum, row) => sum.plus(openPickQuantity(row)), zero))
        .plus(salesReserved._sum.quantity ?? zero)
        .plus(transferHolds._sum.quantity ?? zero)
        .toNumber(),
      openOrders: new Set(open.map((line) => line.purchase_order_id)).size,
      openOrderQuantity: open
        .reduce(
          (sum, line) => sum.plus(line.quantity).minus(line.quantity_received),
          zero,
        )
        .toNumber(),
    };
  }

  async setInactive(id: string, inactive: boolean): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.prisma.$transaction(async (tx) => {
      const item = await this.requireItem(tx, tenantId, id);
      const deactivatedAt = inactive ? new Date() : null;
      // Conditional write: a repeated request changes nothing and keeps the first date.
      const { count } = await tx.catalogItem.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          deactivated_at: inactive ? null : { not: null },
        },
        data: { deactivated_at: deactivatedAt },
      });
      if (count === 0) return;
      await this.auditService.recordTenantMutation(
        {
          entityType: 'CATALOG_ITEM',
          entityId: id,
          action: AuditLogAction.UPDATE,
          source: inactive ? 'inventory.deactivate' : 'inventory.reactivate',
          before: { deactivated_at: item.deactivated_at },
          after: { deactivated_at: deactivatedAt },
        },
        tx,
      );
    });
  }

  /** Hard delete, only for a part nothing refers to (a typo or duplicate entry). */
  async remove(id: string): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    await refusingReferencedDelete(() =>
      this.prisma.$transaction(async (tx) => {
        const item = await this.requireItem(tx, tenantId, id);
        if (await isItemInUse(tx, tenantId, id)) {
          throw inUse();
        }
        const where = { tenant_id: tenantId, catalog_item_id: id };
        await tx.inventoryStock.deleteMany({ where });
        await tx.inventoryValuation.deleteMany({ where });
        await tx.catalogItemDefaultLocation.deleteMany({ where });
        await tx.vendorArticle.deleteMany({ where });
        await tx.catalogPriceHistory.deleteMany({ where });
        await tx.catalogItem.deleteMany({
          where: { tenant_id: tenantId, id },
        });
        await this.auditService.recordTenantMutation(
          {
            entityType: 'CATALOG_ITEM',
            entityId: id,
            action: AuditLogAction.DELETE,
            source: 'inventory.delete',
            before: {
              sku: item.sku,
              name: item.name,
              retail_price: item.retail_price.toString(),
            },
          },
          tx,
        );
      }),
    );
  }

  private async requireItem(
    db: Pick<Prisma.TransactionClient, 'catalogItem'>,
    tenantId: string,
    id: string,
  ) {
    const item = await db.catalogItem.findFirst({
      where: { id, tenant_id: tenantId },
      select: {
        sku: true,
        name: true,
        retail_price: true,
        deactivated_at: true,
      },
    });
    if (!item) {
      throw new NotFoundException(`Catalog item ${id} not found`);
    }
    return item;
  }
}
