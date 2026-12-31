import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  PartsReservationStatus,
  Prisma,
  SalesOrderStatus,
  StockTransferStatus,
  WorkshopLineItemType,
  WorkshopTaskStatus,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { unreceivedQty } from '../stock-transfer/stock-transfer-outstanding.js';
import type {
  PartLineStockDto,
  PartSupplyDto,
  PartSupplyTransferDto,
} from './dto/part-supply.dto.js';
import {
  SUPPLY_ORDER_ITEM_SELECT,
  toSupplyLine,
  toSupplyOrders,
} from './part-supply.mapper.js';
import { isSalesQuote } from '../sales/helpers/sales-quote.helpers.js';
import {
  loadOpenTransfers,
  transferKey,
} from '../parts-requisition/parts-requisition-lifecycle.transfer-coverage.js';
import {
  findOpenPartStock,
  type OpenPartStock,
} from '../workshop/workshop-missing-parts.js';

function workshopSelect(tenantId: string) {
  return {
    tasks: {
      select: {
        status: true,
        line_items: {
          where: { type: WorkshopLineItemType.PART },
          select: {
            id: true,
            type: true,
            part_execution_status: true,
            catalog_item_id: true,
            quantity: true,
            parts_reservations: {
              where: {
                tenant_id: tenantId,
                detached_at: null,
                purchase_order_item_id: { not: null },
                status: {
                  notIn: [
                    PartsReservationStatus.CANCELLED,
                    PartsReservationStatus.FULFILLED,
                  ],
                },
              },
              select: {
                quantity: true,
                quantity_received: true,
                purchase_order_item: { select: SUPPLY_ORDER_ITEM_SELECT },
              },
            },
          },
        },
      },
    },
    stock_transfers: {
      where: { tenant_id: tenantId, status: StockTransferStatus.SHIPPED },
      orderBy: { transfer_number: 'asc' },
      select: {
        id: true,
        transfer_number: true,
        needed_by: true,
        from_site: { select: { name: true } },
        lines: {
          select: {
            catalog_item_id: true,
            shipped_qty: true,
            received_qty: true,
            returned_qty: true,
            returning_qty: true,
            missing_qty: true,
            lost_qty: true,
          },
        },
      },
    },
  } satisfies Prisma.WorkshopOrderSelect;
}

type SupplyWorkshopOrder = Prisma.WorkshopOrderGetPayload<{
  select: ReturnType<typeof workshopSelect>;
}>;

/** Transfers that still bring units of this article. */
function transfersOf(
  transfers: SupplyWorkshopOrder['stock_transfers'],
  catalogItemId: string | null,
): PartSupplyTransferDto[] {
  return transfers
    .filter((transfer) =>
      transfer.lines.some(
        (line) =>
          line.catalog_item_id === catalogItemId && unreceivedQty(line).gt(0),
      ),
    )
    .map((transfer) => ({
      transferId: transfer.id,
      transferNumber: transfer.transfer_number,
      fromSiteName: transfer.from_site.name,
      neededBy: transfer.needed_by?.toISOString().slice(0, 10) ?? null,
    }));
}

/** AUT-3297: "when does the part arrive?", answered on the order the advisor works in. */
@Injectable()
export class PartSupplyService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
  ) {}

  async forWorkshopOrder(
    orderId: string,
    now: Date = new Date(),
  ): Promise<PartSupplyDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const order = await this.prisma.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: workshopSelect(tenantId),
    });
    if (!order) throw new NotFoundException(`Order ${orderId} not found`);
    const lines = order.tasks.flatMap((task) =>
      task.line_items.flatMap((line) => {
        const items = line.parts_reservations.flatMap((reservation) =>
          reservation.purchase_order_item &&
          reservation.quantity.gt(reservation.quantity_received)
            ? [reservation.purchase_order_item]
            : [],
        );
        const transfers =
          task.status === WorkshopTaskStatus.DONE
            ? []
            : transfersOf(order.stock_transfers, line.catalog_item_id);
        return toSupplyLine(line.id, toSupplyOrders(items, now), transfers);
      }),
    );
    const stock = await findOpenPartStock(this.prisma, tenantId, siteId, {
      id: orderId,
      tasks: order.tasks,
    });
    const missingLineIds = stock.flatMap((line) =>
      line.state === 'RESERVED' ? [] : [line.lineId],
    );
    return {
      lines,
      missingLineIds,
      stock: await this.withOpenTransfers(
        { tenantId, siteId, orderId },
        order.tasks,
        stock,
      ),
    };
  }

  /** Requested or on the way already: nobody should ask for the same part twice (AUT-4057). */
  private async withOpenTransfers(
    scope: { tenantId: string; siteId: string; orderId: string },
    tasks: SupplyWorkshopOrder['tasks'],
    stock: OpenPartStock[],
  ): Promise<PartLineStockDto[]> {
    const itemByLine = new Map(
      tasks.flatMap((task) =>
        task.line_items.map((line) => [line.id, line.catalog_item_id] as const),
      ),
    );
    const itemOf = (line: OpenPartStock) =>
      line.state === 'RESERVED' ? null : itemByLine.get(line.lineId);
    const itemIds = [
      ...new Set(stock.map(itemOf).filter((id): id is string => Boolean(id))),
    ];
    const transfers = itemIds.length
      ? await loadOpenTransfers(this.prisma, {
          tenantId: scope.tenantId,
          siteId: scope.siteId,
          itemIds,
          workshopOrderIds: [scope.orderId],
        })
      : new Map<string, never[]>();
    return stock.map((line) => ({
      ...line,
      openTransfers: (
        transfers.get(transferKey(scope.orderId, itemOf(line) ?? '')) ?? []
      ).map(({ transferId, transferNumber, fromSiteName, status }) => ({
        transferId,
        transferNumber,
        fromSiteName,
        status,
      })),
    }));
  }

  async forSalesOrder(
    orderId: string,
    now: Date = new Date(),
  ): Promise<PartSupplyDto> {
    const [tenantId, authorizedSiteIds] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.listAuthorizedSiteIds(),
    ]);
    const order = await this.prisma.salesOrder.findFirst({
      where: {
        id: orderId,
        tenant_id: tenantId,
        site_id: { in: authorizedSiteIds },
      },
      select: {
        status: true,
        items: {
          select: {
            id: true,
            purchase_order_items: {
              where: { tenant_id: tenantId, sales_cancel_decision: null },
              select: SUPPLY_ORDER_ITEM_SELECT,
            },
          },
        },
      },
    });
    if (!order) throw new NotFoundException(`Sales Order ${orderId} not found`);
    // A quote has no parts on order either (AUT-3370).
    const closed =
      order.status === SalesOrderStatus.INVOICED ||
      order.status === SalesOrderStatus.DELIVERED ||
      order.status === SalesOrderStatus.CANCELLED ||
      isSalesQuote(order.status);
    const lines = closed
      ? []
      : order.items.flatMap((item) =>
          toSupplyLine(item.id, toSupplyOrders(item.purchase_order_items, now)),
        );
    return { lines, missingLineIds: [], stock: [] };
  }
}
