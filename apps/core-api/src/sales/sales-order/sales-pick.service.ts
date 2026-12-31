import {
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  InvoiceStatus,
  LocationType,
  Prisma,
  SalesOrderStatus,
} from '@prisma/client';
import { NOT_YET_ISSUED } from '../counter-parts/counter-parts.helpers.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { AtpService } from '../../inventory/atp.service.js';
import { CatalogItemDefaultLocationService } from '../../inventory/catalog-item-default-location.service.js';
import { upsertLocationByCode } from '../../inventory/location-upsert.helpers.js';
import { InventoryValuationService } from '../../inventory/inventory-valuation.service.js';
import { LedgerService } from '../../inventory/ledger.service.js';
import { StockMoveService } from '../../inventory/stock-move.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import type { SalesOrderLineReduction } from '../helpers/sales-order-update.helpers.js';
import {
  lockOrderForStock,
  lockOrdersForReceipt,
  releaseOrderReservations,
  syncOrderReservations,
} from '../helpers/sales-order-reservation.helpers.js';
import {
  openPickQuantity,
  PICK_LOCATION_SHORT,
  PICK_LOCATION_LABEL,
  planPickAllocation,
} from './sales-pick.helpers.js';
import {
  assertNotDelivered,
  SALES_ORDER_CANCELLED_CODE,
  SALES_ORDER_CANCELLED_MESSAGE,
  SALES_ORDER_CLOSED_STATUSES,
} from '../helpers/sales-order-cancel.helpers.js';
import { assertNotSalesQuote } from '../helpers/sales-quote.helpers.js';

import Decimal = Prisma.Decimal;

export interface PickSalesOrderLineParams {
  orderId: string;
  itemId: string;
  quantity: number | string | Prisma.Decimal;
  /** Forces one source bin; without it the bins are chosen in the ADR-0044 order. */
  sourceLocationId?: string;
}

export interface PickSalesOrderLineResult {
  itemId: string;
  pickedQuantity: string;
  picks: Array<{ id: string; sourceLocationId: string; quantity: string }>;
}

export interface ReleaseSalesPicksResult {
  releasedQuantity: string;
}

interface SiteScope {
  tenantId: string;
  siteId: string;
}

/**
 * Sales picks (ADR-0044 section 10): the part moves from its bin to the site's `KOM` pick location,
 * where `quantity_reserved` holds it for the order until it is invoiced (AS-5d) or released back.
 */
@Injectable()
export class SalesPickService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(StockMoveService) private readonly stockMove: StockMoveService,
    @Inject(LedgerService) private readonly ledger: LedgerService,
    @Inject(AtpService) private readonly atp: AtpService,
    @Inject(CatalogItemDefaultLocationService)
    private readonly defaultLocations: CatalogItemDefaultLocationService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(InventoryValuationService)
    private readonly valuation: InventoryValuationService,
  ) {}

  async pick(
    params: PickSalesOrderLineParams,
  ): Promise<PickSalesOrderLineResult> {
    const quantity = new Decimal(params.quantity.toString());
    if (quantity.lte(0)) {
      throw new UnprocessableEntityException({
        code: 'SALES_PICK_INVALID_QUANTITY',
        message: 'Pick quantity must be greater than zero.',
      });
    }
    const scope = await this.getScope();
    return this.prisma.$transaction(async (tx) => {
      const order = await this.loadOpenOrder(tx, scope, params.orderId);
      const item = await tx.salesOrderItem.findFirst({
        where: {
          id: params.itemId,
          sales_order_id: order.id,
          tenant_id: scope.tenantId,
        },
        select: { id: true, catalog_item_id: true, quantity: true },
      });
      if (!item) throw new NotFoundException('Sales order item not found');
      if (!item.catalog_item_id) {
        throw new UnprocessableEntityException({
          code: 'SALES_PICK_LINE_NOT_PICKABLE',
          message: 'Only lines with an article can be picked.',
        });
      }
      await lockOrderForStock(tx, scope.tenantId, order.id);
      await this.lockLines(tx, scope, [item.id]);
      // An invoice finalized while this pick waited for the line lock closes the order.
      await this.loadOpenOrder(tx, scope, order.id);
      // AUT-3363: what the order holds is free for its own pick.
      await releaseOrderReservations(tx, scope.tenantId, order.id);

      const pickedBefore = await this.openQuantityOfLine(tx, item.id);
      if (pickedBefore.add(quantity).gt(item.quantity)) {
        throw new UnprocessableEntityException({
          code: 'SALES_PICK_EXCEEDS_LINE',
          message: 'Pick quantity exceeds the ordered quantity.',
        });
      }

      const picks = await this.pickLocked(
        tx,
        scope,
        { id: item.id, catalog_item_id: item.catalog_item_id },
        quantity,
        params.sourceLocationId,
      );
      await syncOrderReservations(tx, { ...scope, orderId: order.id });
      return {
        itemId: item.id,
        pickedQuantity: pickedBefore.add(quantity).toString(),
        picks,
      };
    });
  }

  /**
   * Sets the picked total of lines to absolute quantities in one transaction (the scanner sends totals, not
   * deltas): under the line locks the difference to the open picked quantity is picked, or the excess is
   * released to the source bins. Any failing line rolls all back.
   */
  async setPickedTotals(
    orderId: string,
    totals: ReadonlyMap<string, Prisma.Decimal>,
  ): Promise<void> {
    const scope = await this.getScope();
    await this.prisma.$transaction((tx) =>
      this.applyTotals(
        tx,
        scope,
        orderId,
        [...totals.keys()],
        (item) => totals.get(item.id) as Prisma.Decimal,
      ),
    );
  }

  /**
   * Web "Bereitgelegt" (AUT-3372): one line, or every article line, up to its ordered quantity, in the order's
   * own site. Absolute totals under the line locks, so a second click books nothing.
   */
  async pickToOrdered(orderId: string, itemId?: string): Promise<void> {
    const scope = await this.findOrderScope(orderId);
    await this.prisma.$transaction(async (tx) => {
      // Order and stock rows before line rows, the lock order of every stock change (AUT-3363).
      await lockOrderForStock(tx, scope.tenantId, orderId);
      const lines = await tx.salesOrderItem.findMany({
        where: {
          sales_order_id: orderId,
          tenant_id: scope.tenantId,
          ...(itemId ? { id: itemId } : { catalog_item_id: { not: null } }),
        },
        select: { id: true },
      });
      if (itemId && lines.length === 0) {
        throw new NotFoundException('Sales order item not found');
      }
      const lineIds = lines.map((line) => line.id);
      // Locked before the quantities are read: a running line edit finishes first.
      await this.lockLines(tx, scope, lineIds);
      await this.applyTotals(
        tx,
        scope,
        orderId,
        lineIds,
        (item) => item.quantity,
      );
    });
  }

  private async findOrderScope(orderId: string): Promise<SiteScope> {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const order = await this.prisma.salesOrder.findFirst({
      where: {
        id: orderId,
        tenant_id: tenantId,
        site_id: { in: authorizedSiteIds },
      },
      select: { site_id: true },
    });
    if (!order?.site_id) throw new NotFoundException('Sales order not found');
    return { tenantId, siteId: order.site_id };
  }

  private async applyTotals(
    tx: Prisma.TransactionClient,
    scope: SiteScope,
    orderId: string,
    ids: readonly string[],
    totalOf: (item: { id: string; quantity: Prisma.Decimal }) => Prisma.Decimal,
  ): Promise<void> {
    await this.loadOpenOrder(tx, scope, orderId);
    const lineIds = [...ids].sort();
    const items = await tx.salesOrderItem.findMany({
      where: {
        id: { in: lineIds },
        sales_order_id: orderId,
        tenant_id: scope.tenantId,
      },
      select: { id: true, catalog_item_id: true, quantity: true },
    });
    if (items.length !== lineIds.length) {
      throw new NotFoundException('Sales order item not found');
    }
    await lockOrderForStock(tx, scope.tenantId, orderId);
    await this.lockLines(tx, scope, lineIds);
    // An invoice finalized while this request waited for the line locks closes the order.
    await this.loadOpenOrder(tx, scope, orderId);
    await releaseOrderReservations(tx, scope.tenantId, orderId);
    for (const item of [...items].sort((a, b) => a.id.localeCompare(b.id))) {
      const total = new Decimal(totalOf(item));
      if (!item.catalog_item_id) {
        throw new UnprocessableEntityException({
          code: 'SALES_PICK_LINE_NOT_PICKABLE',
          message: 'Only lines with an article can be picked.',
        });
      }
      if (total.gt(item.quantity)) {
        throw new UnprocessableEntityException({
          code: 'SALES_PICK_EXCEEDS_LINE',
          message: 'Pick quantity exceeds the ordered quantity.',
        });
      }
      const before = await this.openQuantityOfLine(tx, item.id);
      if (total.gt(before)) {
        await this.pickLocked(
          tx,
          scope,
          { id: item.id, catalog_item_id: item.catalog_item_id },
          total.sub(before),
          undefined,
        );
      } else if (total.lt(before)) {
        await this.releaseLine(tx, scope, item.id, total);
      }
    }
    await syncOrderReservations(tx, { ...scope, orderId });
  }

  /** AUT-3363: the locks a goods receipt takes for the customer orders among its lines, before it books. */
  async lockForReceipt(
    tx: Prisma.TransactionClient,
    scope: SiteScope,
    received: ReadonlyArray<{
      catalog_item_id: string;
      sales_order_item_id: string | null;
    }>,
  ): Promise<void> {
    await lockOrdersForReceipt(
      tx,
      {
        ...scope,
        salesOrderItemIds: received.flatMap(
          (line) => line.sales_order_item_id ?? [],
        ),
        receivedItemIds: received.map((line) => line.catalog_item_id),
      },
      this.valuation,
    );
  }

  /**
   * AUT-4512: sets freshly received goods aside for the counter order they were bought for, in the receipt's
   * transaction. A cancelled, handed over or invoiced order takes nothing (a draft invoice does not count); more than the line needs stays free.
   */
  async reserveReceivedInTx(
    tx: Prisma.TransactionClient,
    scope: SiteScope,
    received: {
      salesOrderItemId: string;
      catalogItemId: string;
      quantity: Prisma.Decimal;
      sourceLocationId: string;
    },
  ): Promise<void> {
    // The order row before the line, as every pick takes them; a line never changes its order.
    const line = await tx.salesOrderItem.findFirst({
      where: { id: received.salesOrderItemId, tenant_id: scope.tenantId },
      select: { sales_order_id: true },
    });
    if (!line) return;
    await lockOrderForStock(tx, scope.tenantId, line.sales_order_id);
    await this.lockLines(tx, scope, [received.salesOrderItemId]);
    const item = await tx.salesOrderItem.findFirst({
      where: {
        id: received.salesOrderItemId,
        tenant_id: scope.tenantId,
        // A line that got another article meanwhile must not take this one.
        catalog_item_id: received.catalogItemId,
        sales_order: {
          site_id: scope.siteId,
          ...NOT_YET_ISSUED,
          status: {
            notIn: [
              ...SALES_ORDER_CLOSED_STATUSES,
              SalesOrderStatus.QUOTE,
              SalesOrderStatus.DELIVERED,
            ],
          },
        },
      },
      select: {
        id: true,
        catalog_item_id: true,
        quantity: true,
        sales_order_id: true,
      },
    });
    if (!item?.catalog_item_id) return;
    const open = item.quantity.sub(
      await this.pickedQuantityOfLine(tx, item.id),
    );
    const quantity = Decimal.min(received.quantity, open);
    if (quantity.lte(0)) return;
    await releaseOrderReservations(tx, scope.tenantId, item.sales_order_id);
    await this.pickLocked(
      tx,
      scope,
      { id: item.id, catalog_item_id: item.catalog_item_id },
      quantity,
      received.sourceLocationId,
    );
    await syncOrderReservations(tx, {
      ...scope,
      orderId: item.sales_order_id,
    });
  }

  /** Set aside and handed over: what the line no longer needs. */
  private async pickedQuantityOfLine(
    tx: Prisma.TransactionClient,
    itemId: string,
  ): Promise<Prisma.Decimal> {
    const picks = await tx.salesOrderItemPick.findMany({
      where: { sales_order_item_id: itemId },
      select: { quantity: true, released_quantity: true },
    });
    return picks.reduce(
      (sum, pick) => sum.add(pick.quantity).sub(pick.released_quantity),
      new Decimal(0),
    );
  }

  /** Moves `quantity` of the line's article to the pick location and reserves it; the line is locked. */
  private async pickLocked(
    tx: Prisma.TransactionClient,
    scope: SiteScope,
    item: { id: string; catalog_item_id: string },
    quantity: Prisma.Decimal,
    sourceLocationId: string | undefined,
  ): Promise<PickSalesOrderLineResult['picks']> {
    const allocations = await this.allocate(
      tx,
      scope,
      item.catalog_item_id,
      quantity,
      sourceLocationId,
    );
    const pickLocationId = await this.ensurePickLocation(tx, scope);
    const userId = await this.ledger.resolvePrincipalUserId(tx);
    const picks: PickSalesOrderLineResult['picks'] = [];
    for (const allocation of allocations) {
      await this.stockMove.moveWithinSite(
        {
          itemId: item.catalog_item_id,
          fromLocationId: allocation.locationId,
          toLocationId: pickLocationId,
          quantity: allocation.quantity,
        },
        tx,
      );
      const stockId = await this.findPickStockId(
        tx,
        scope.tenantId,
        scope.siteId,
        item.catalog_item_id,
        pickLocationId,
      );
      await this.atp.reserveOnHand(
        { stockId, quantity: allocation.quantity, siteId: scope.siteId },
        tx,
      );
      const created = await tx.salesOrderItemPick.create({
        data: {
          tenant_id: scope.tenantId,
          site_id: scope.siteId,
          sales_order_item_id: item.id,
          catalog_item_id: item.catalog_item_id,
          source_location_id: allocation.locationId,
          pick_location_id: pickLocationId,
          quantity: allocation.quantity,
          user_id: userId,
        },
        select: { id: true },
      });
      picks.push({
        id: created.id,
        sourceLocationId: allocation.locationId,
        quantity: allocation.quantity.toString(),
      });
      await this.atp.reconcileStock(stockId, tx, scope.siteId);
    }
    return picks;
  }

  /** "Kommissionierung zurücksetzen": one line, or every line of the order. */
  async releasePicks(
    orderId: string,
    itemId?: string,
  ): Promise<ReleaseSalesPicksResult> {
    const scope = await this.getScope();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.salesOrder.findFirst({
        where: {
          id: orderId,
          tenant_id: scope.tenantId,
          site_id: { in: authorizedSiteIds },
        },
        select: { id: true, site_id: true },
      });
      if (!order) throw new NotFoundException('Sales order not found');
      await lockOrderForStock(tx, scope.tenantId, order.id);
      // Read under the lock: a handover may have finished while this request waited.
      const locked = await tx.salesOrder.findFirst({
        where: {
          id: order.id,
          tenant_id: scope.tenantId,
          site_id: { in: authorizedSiteIds },
        },
        select: { status: true },
      });
      if (!locked) throw new NotFoundException('Sales order not found');
      assertNotDelivered(locked.status);
      const lines = await tx.salesOrderItem.findMany({
        where: {
          sales_order_id: order.id,
          tenant_id: scope.tenantId,
          ...(itemId ? { id: itemId } : {}),
        },
        select: { id: true },
      });
      if (itemId && lines.length === 0) {
        throw new NotFoundException('Sales order item not found');
      }
      const released = await this.releaseLines(
        tx,
        scope,
        lines.map((line) => ({ id: line.id, keep: new Decimal(0) })),
      );
      // Back on their bins, the parts stay held for a confirmed order.
      await syncOrderReservations(tx, {
        tenantId: scope.tenantId,
        siteId: order.site_id ?? scope.siteId,
        orderId: order.id,
      });
      return { releasedQuantity: released.toString() };
    });
  }

  /** Hook of the diff-based order update: a lowered or deleted line releases what it no longer covers. */
  async releaseForReductions(
    tx: Prisma.TransactionClient,
    reductions: SalesOrderLineReduction[],
    resolved?: SiteScope,
  ): Promise<void> {
    const scope = resolved ?? (await this.getScope());
    await this.releaseLines(
      tx,
      scope,
      reductions.map((reduction) => ({
        id: reduction.id,
        keep: reduction.nextQuantity,
      })),
    );
  }

  /** Releases every open pick of the order (order delete, site retarget). */
  async releaseForOrder(
    tx: Prisma.TransactionClient,
    orderId: string,
    resolved?: SiteScope,
  ): Promise<void> {
    const scope = resolved ?? (await this.getScope());
    const lines = await tx.salesOrderItem.findMany({
      where: { sales_order_id: orderId, tenant_id: scope.tenantId },
      select: { id: true },
    });
    await this.releaseLines(
      tx,
      scope,
      lines.map((line) => ({ id: line.id, keep: new Decimal(0) })),
    );
  }

  /**
   * Scope for a caller that releases inside its own transaction: resolved before it opens, because the
   * site lookup needs a second pool connection, which queued updates of the same order may all hold.
   * Undefined without an active site; a release then asks again and fails as before.
   */
  async findScope(): Promise<SiteScope | undefined> {
    const siteId = await this.siteContext.resolveSiteId();
    return siteId
      ? { tenantId: await this.tenantContext.getTenantId(), siteId }
      : undefined;
  }

  private async getScope(): Promise<SiteScope> {
    return {
      tenantId: await this.tenantContext.getTenantId(),
      siteId: await this.siteContext.getSiteId(),
    };
  }

  private async loadOpenOrder(
    tx: Prisma.TransactionClient,
    scope: SiteScope,
    orderId: string,
  ): Promise<{ id: string }> {
    const order = await tx.salesOrder.findFirst({
      where: {
        id: orderId,
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
      },
      select: { id: true, status: true, invoice: { select: { status: true } } },
    });
    if (!order) throw new NotFoundException('Sales order not found');
    if (order.status === SalesOrderStatus.CANCELLED) {
      throw new UnprocessableEntityException({
        code: SALES_ORDER_CANCELLED_CODE,
        message: SALES_ORDER_CANCELLED_MESSAGE,
      });
    }
    assertNotSalesQuote(order.status);
    assertNotDelivered(order.status);
    // Picking stays open until the invoice is issued; a draft does not count (AUT-3372).
    if (
      order.status === SalesOrderStatus.INVOICED ||
      (order.invoice && order.invoice.status !== InvoiceStatus.DRAFT)
    ) {
      throw new UnprocessableEntityException({
        code: 'SALES_PICK_ORDER_CLOSED',
        message: 'An invoiced sales order cannot be picked.',
      });
    }
    return order;
  }

  /** Row lock on the lines, so concurrent picks and releases of one line queue up. */
  private async lockLines(
    tx: Prisma.TransactionClient,
    scope: SiteScope,
    lineIds: readonly string[],
  ): Promise<void> {
    for (const id of [...lineIds].sort()) {
      await tx.salesOrderItem.updateMany({
        where: { id, tenant_id: scope.tenantId },
        data: { updatedAt: new Date() },
      });
    }
  }

  private async openQuantityOfLine(
    tx: Prisma.TransactionClient,
    itemId: string,
  ): Promise<Prisma.Decimal> {
    const picks = await tx.salesOrderItemPick.findMany({
      where: { sales_order_item_id: itemId },
      select: {
        quantity: true,
        released_quantity: true,
        consumed_quantity: true,
      },
    });
    return picks.reduce(
      (sum, pick) => sum.add(openPickQuantity(pick)),
      new Decimal(0),
    );
  }

  private async allocate(
    tx: Prisma.TransactionClient,
    scope: SiteScope,
    catalogItemId: string,
    quantity: Prisma.Decimal,
    sourceLocationId: string | undefined,
  ) {
    const stocks = await tx.inventoryStock.findMany({
      where: {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        catalog_item_id: catalogItemId,
        quantity_on_hand: { gt: 0 },
        ...(sourceLocationId ? { location_id: sourceLocationId } : {}),
        location: {
          type: LocationType.bin,
          is_system: false,
          deletedAt: null,
        },
      },
      select: {
        location_id: true,
        quantity_on_hand: true,
        quantity_reserved: true,
        location: { select: { code: true } },
      },
    });
    const defaultLocationId = await this.defaultLocations.lookup(
      {
        tenantId: scope.tenantId,
        siteId: scope.siteId,
        itemId: catalogItemId,
      },
      null,
      tx,
    );
    const plan = planPickAllocation(
      stocks.map((stock) => ({
        locationId: stock.location_id,
        code: stock.location.code,
        free: new Decimal(stock.quantity_on_hand).sub(stock.quantity_reserved),
      })),
      quantity,
      [sourceLocationId ?? null, defaultLocationId],
    );
    if (!plan) {
      throw new UnprocessableEntityException({
        code: 'SALES_PICK_INSUFFICIENT_AVAILABLE',
        message: 'Not enough free stock to pick this quantity.',
      });
    }
    return plan;
  }

  /** The site's system pick location, created on first use. */
  private async ensurePickLocation(
    tx: Prisma.TransactionClient,
    scope: SiteScope,
  ): Promise<string> {
    const location = await upsertLocationByCode(
      tx,
      {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        code: PICK_LOCATION_SHORT,
      },
      {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        code: PICK_LOCATION_SHORT,
        name: PICK_LOCATION_LABEL,
        type: LocationType.bin,
        is_system: true,
      },
      {},
    );
    return location.id;
  }

  private async findPickStockId(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    catalogItemId: string,
    locationId: string,
  ): Promise<string> {
    const stock = await tx.inventoryStock.findFirst({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: catalogItemId,
        location_id: locationId,
      },
      select: { id: true },
    });
    if (!stock) throw new NotFoundException('Pick location stock not found');
    return stock.id;
  }

  /** Releases, per line, everything above `keep`, newest pick first. Returns the released total. */
  private async releaseLines(
    tx: Prisma.TransactionClient,
    scope: SiteScope,
    lines: ReadonlyArray<{ id: string; keep: Prisma.Decimal }>,
  ): Promise<Prisma.Decimal> {
    await this.lockLines(
      tx,
      scope,
      lines.map((line) => line.id),
    );
    let total = new Decimal(0);
    for (const line of lines) {
      total = total.add(await this.releaseLine(tx, scope, line.id, line.keep));
    }
    return total;
  }

  private async releaseLine(
    tx: Prisma.TransactionClient,
    scope: SiteScope,
    itemId: string,
    keep: Prisma.Decimal,
  ): Promise<Prisma.Decimal> {
    const picks = await tx.salesOrderItemPick.findMany({
      where: { sales_order_item_id: itemId, tenant_id: scope.tenantId },
      orderBy: { createdAt: 'desc' },
    });
    const open = picks.filter((pick) => openPickQuantity(pick).gt(0));
    const total = open.reduce(
      (sum, pick) => sum.add(openPickQuantity(pick)),
      new Decimal(0),
    );
    let remaining = total.sub(keep);
    let released = new Decimal(0);
    for (const pick of open) {
      if (remaining.lte(0)) break;
      const quantity = Decimal.min(openPickQuantity(pick), remaining);
      // The pick's own site, not the active one: orders of any authorized site can be released.
      const stockId = await this.findPickStockId(
        tx,
        scope.tenantId,
        pick.site_id,
        pick.catalog_item_id,
        pick.pick_location_id,
      );
      await this.atp.releaseOnHand(
        { stockId, quantity, siteId: pick.site_id },
        tx,
      );
      await this.stockMove.moveWithinSite(
        {
          itemId: pick.catalog_item_id,
          fromLocationId: pick.pick_location_id,
          toLocationId: pick.source_location_id,
          quantity,
        },
        tx,
      );
      await tx.salesOrderItemPick.updateMany({
        where: { id: pick.id, tenant_id: scope.tenantId },
        data: { released_quantity: { increment: quantity } },
      });
      await this.atp.reconcileStock(stockId, tx, pick.site_id);
      remaining = remaining.sub(quantity);
      released = released.add(quantity);
    }
    return released;
  }
}
