import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PurchaseOrderStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { resolveCurrentUser } from '../site/site.authorization.js';
import { findSkuHolder } from '../inventory/catalog-item-sku.js';
import { assertStockQuantityValid } from '../inventory/stock-quantity-unit.js';
import {
  lockPartsReservations,
  lockPurchaseOrderHeader,
  lockPurchaseOrderItems,
  lockSingleTenantTableRow,
  lockWorkshopTaskLineItems,
  lockWorkshopTasks,
} from './purchase-lock.helpers.js';
import { complainAboutCancelledGoods } from './purchase-billed-goods.cancel.js';
import { purchaseOrderNotFound } from './purchase-order-not-found.js';
import { recordPurchaseOrderAudit } from './purchase-order-audit.helpers.js';
import { PURCHASE_ERROR_CODES } from './purchase.constants.js';
import {
  DEMAND_ITEM_INCLUDE,
  assertOneKindOfDemand,
  isEstimateApproved,
  moveCounterDemand,
  moveWorkshopDemand,
  type DemandItem,
  type NewPartLine,
} from './purchase-replacement.demand.js';
import { successorChain } from './purchase-replacement.rules.js';
import {
  emptySnapshot,
  type UndoSnapshot,
} from './purchase-replacement.snapshot.js';
import {
  reservationState,
  undoReplacement,
} from './purchase-replacement.undo.js';
import type {
  CreateReplacementDto,
  ReplacementPartDto,
  ReplacementPreviewDto,
} from './dto/purchase-replacement.dto.js';
import { assertCatalogItemsOrderable } from '../inventory/catalog-item-lifecycle.js';

import Decimal = Prisma.Decimal;

type Scope = { tenantId: string; siteId: string };
type Tx = Prisma.TransactionClient;

const OPEN_STATUSES: ReadonlySet<PurchaseOrderStatus> = new Set([
  PurchaseOrderStatus.DRAFT,
  PurchaseOrderStatus.SENT,
  PurchaseOrderStatus.PARTIAL,
]);

const ORDER_INCLUDE = {
  items: { include: { ...DEMAND_ITEM_INCLUDE, catalog_item: true } },
} satisfies Prisma.PurchaseOrderInclude;

type Order = Prisma.PurchaseOrderGetPayload<{ include: typeof ORDER_INCLUDE }>;
type OrderItem = Order['items'][number];

type ReplacedLine = { item: OrderItem; units: Decimal; sku: string };

const openQuantity = (item: OrderItem) =>
  Decimal.max(item.quantity.sub(item.quantity_received), 0);

/** AUT-4594: a replaced part never comes under its old number, so billed, missing goods need the complaint. */
async function complainAboutReplacedGoods(
  tx: Prisma.TransactionClient,
  tenantId: string,
  lines: ReplacedLine[],
  dto: CreateReplacementDto,
): Promise<void> {
  await complainAboutCancelledGoods(
    tx,
    tenantId,
    lines.map(({ item, units }) => ({
      itemId: item.id,
      stillExpected: Decimal.max(
        item.quantity.sub(units).sub(item.quantity_received),
        0,
      ),
    })),
    dto.complaintForBilledGoods === true,
  );
}

function changed(): ConflictException {
  return new ConflictException({
    code: PURCHASE_ERROR_CODES.PURCHASE_REPLACEMENT_CHANGED,
    message: 'The order line changed meanwhile. Please reload.',
  });
}

/** AUT-4581: the supplier confirms or delivers another part number than the one ordered. */
@Injectable()
export class PurchaseReplacementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  private async scope(): Promise<Scope> {
    return {
      tenantId: await this.tenantContext.getTenantId(),
      siteId: await this.siteContext.getSiteId(),
    };
  }

  /** What the dialog shows before anything is saved: successor, typed article, customer price. */
  async preview(
    orderId: string,
    itemId: string,
    number?: string,
  ): Promise<ReplacementPreviewDto> {
    const { tenantId, siteId } = await this.scope();
    const order = await this.loadOrder(
      this.prisma,
      { tenantId, siteId },
      orderId,
    );
    const item = findItem(order, itemId);
    const match = number
      ? await findSkuHolder(this.prisma, tenantId, number)
      : null;
    const chain = await successorChain(item.catalog_item_id, (id) =>
      this.successorOf(this.prisma, tenantId, id),
    );
    return {
      openQuantity: openQuantity(item).toNumber(),
      replacedQuantity: item.quantity_replaced.toNumber(),
      successor:
        chain.length > 1
          ? await this.article(tenantId, chain[chain.length - 1])
          : null,
      match: match ? await this.article(tenantId, match.id) : null,
      customer: await this.customerPrice(tenantId, item),
    };
  }

  async replace(orderId: string, dto: CreateReplacementDto): Promise<void> {
    const scope = await this.scope();
    const user = await resolveCurrentUser(
      this.prisma,
      this.tenantContext,
      scope.tenantId,
    );
    await this.prisma.$transaction(async (tx) => {
      const order = await this.lockOrder(
        tx,
        scope,
        orderId,
        dto.oldLines.map((line) => line.itemId),
      );
      assertOpen(order);
      const lines = replacedLines(order, dto);
      await complainAboutReplacedGoods(tx, scope.tenantId, lines, dto);
      const snapshot = emptySnapshot();
      const parts = await this.createNewLines(
        tx,
        scope,
        order,
        lines,
        dto,
        snapshot,
      );
      if (dto.remember) {
        await this.rememberSuccessor(tx, scope, lines, parts, snapshot);
      }
      await this.lowerOldLines(tx, scope, lines, snapshot);
      const demand = {
        tx,
        tenantId: scope.tenantId,
        siteId: scope.siteId,
        snapshot,
        parts,
        decision: dto.priceDecision,
      };
      assertOneKindOfDemand(lines);
      await moveWorkshopDemand(demand, lines);
      await moveCounterDemand(demand, lines);
      snapshot.reservationState = await reservationState(
        tx,
        scope.tenantId,
        snapshot,
      );
      const replacement = await tx.purchaseOrderReplacement.create({
        data: {
          tenant_id: scope.tenantId,
          purchase_order_id: orderId,
          source: dto.source,
          created_by_user_id: user?.id ?? null,
          undo_snapshot: snapshot,
        },
        select: { id: true },
      });
      await tx.purchaseOrderReplacementLine.createMany({
        data: lines.flatMap((line) =>
          parts.map((part) => ({
            tenant_id: scope.tenantId,
            replacement_id: replacement.id,
            old_item_id: line.item.id,
            new_item_id: part.orderLineId,
            quantity: line.units,
          })),
        ),
      });
      await this.touchOrder(tx, orderId);
      await recordPurchaseOrderAudit(tx, orderId, {
        before: { replaced_part_number: null },
        after: {
          replaced_part_number: lines.map((line) => line.sku).join(', '),
          replacement_part_number: parts.map((p) => p.article.sku).join(', '),
        },
      });
    });
  }

  async undo(orderId: string, replacementId: string): Promise<void> {
    const scope = await this.scope();
    await this.prisma.$transaction(async (tx) => {
      const find = () =>
        tx.purchaseOrderReplacement.findFirst({
          where: {
            id: replacementId,
            tenant_id: scope.tenantId,
            purchase_order_id: orderId,
          },
          include: { lines: true },
        });
      const found = await find();
      const order = await this.lockOrder(
        tx,
        scope,
        orderId,
        found?.lines.flatMap((l) => [l.old_item_id, l.new_item_id]) ?? [],
      );
      // Read again under the lock: a parallel undo may have taken it back while we waited.
      const replacement = found && (await find());
      if (!replacement) {
        throw new NotFoundException({
          code: PURCHASE_ERROR_CODES.PURCHASE_REPLACEMENT_NOT_FOUND,
          message: 'Replacement not found.',
        });
      }
      if (order.status === PurchaseOrderStatus.CANCELLED) assertOpen(order);
      await undoReplacement(tx, scope.tenantId, {
        id: replacement.id,
        siteId: scope.siteId,
        orderId,
        newItemIds: replacement.lines.map((line) => line.new_item_id),
        replacedUnits: new Map(
          replacement.lines.map((line) => [line.old_item_id, line.quantity]),
        ),
        snapshot: replacement.undo_snapshot as unknown as UndoSnapshot,
      });
      await this.touchOrder(tx, order.id);
      await recordPurchaseOrderAudit(tx, orderId, {
        before: { replacement_undone: null },
        after: { replacement_undone: true },
      });
    });
  }

  private async loadOrder(
    db: Pick<Tx, 'purchaseOrder'>,
    { tenantId, siteId }: Scope,
    orderId: string,
  ): Promise<Order> {
    const order = await db.purchaseOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      include: ORDER_INCLUDE,
    });
    if (!order) throw purchaseOrderNotFound();
    return order;
  }

  /** Same lock order as a receipt: tasks, task lines, reservations, order header, order lines. */
  private async lockOrder(
    tx: Tx,
    scope: Scope,
    orderId: string,
    itemIds: readonly string[],
  ): Promise<Order> {
    const snapshot = await this.loadOrder(tx, scope, orderId);
    const reservations = snapshot.items
      .filter((item) => itemIds.includes(item.id))
      .flatMap((item) => item.parts_reservation ?? []);
    await lockWorkshopTasks(
      tx,
      scope.tenantId,
      reservations.map((r) => r.workshop_task_line_item.workshop_task_id),
    );
    await lockWorkshopTaskLineItems(
      tx,
      scope.tenantId,
      reservations.map((r) => r.workshop_task_line_item_id),
    );
    await lockPartsReservations(
      tx,
      scope.tenantId,
      reservations.map((r) => r.id),
    );
    await lockPurchaseOrderHeader(tx, scope.tenantId, orderId);
    await lockPurchaseOrderItems(tx, scope.tenantId, itemIds);
    return this.loadOrder(tx, scope, orderId);
  }

  private async successorOf(
    db: Pick<Tx, 'catalogItem'>,
    tenantId: string,
    id: string,
  ): Promise<string | null> {
    const row = await db.catalogItem.findFirst({
      where: { id, tenant_id: tenantId },
      select: { superseded_by_id: true },
    });
    return row?.superseded_by_id ?? null;
  }

  private async article(tenantId: string, id: string) {
    const item = await this.prisma.catalogItem.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
      select: { id: true, sku: true, name: true, retail_price: true },
    });
    return {
      catalogItemId: item.id,
      sku: item.sku,
      name: item.name,
      retailPrice: item.retail_price.toFixed(2),
    };
  }

  private async customerPrice(tenantId: string, item: DemandItem) {
    const job = item.parts_reservation;
    if (job && !job.detached_at) {
      const line = job.workshop_task_line_item;
      return {
        kind: 'workshop' as const,
        documentNumber: line.workshop_task.workshop_order.order_number,
        unitPrice: line.unit_price.toFixed(2),
        approved: await isEstimateApproved(
          this.prisma,
          tenantId,
          line.workshop_task.workshop_order_id,
        ),
      };
    }
    const sales = item.sales_order_item;
    if (!sales) return null;
    return {
      kind: 'counter' as const,
      documentNumber: sales.sales_order.order_number,
      unitPrice: sales.unit_price.toFixed(2),
      approved: sales.sales_order.status !== 'DRAFT',
    };
  }

  private async createNewLines(
    tx: Tx,
    scope: Scope,
    order: Order,
    lines: ReplacedLine[],
    dto: CreateReplacementDto,
    snapshot: UndoSnapshot,
  ): Promise<NewPartLine[]> {
    let lineNo = Math.max(...order.items.map((item) => item.line_no));
    const oldArticles = new Set(lines.map((l) => l.item.catalog_item_id));
    const parts: NewPartLine[] = [];
    for (const part of dto.newParts) {
      const article = await this.resolveArticle(tx, scope, lines[0].item, part);
      if (oldArticles.has(article.id)) {
        throw new BadRequestException({
          code: PURCHASE_ERROR_CODES.PURCHASE_REPLACEMENT_SAME_PART,
          message: 'The replacement is the ordered part itself.',
        });
      }
      await assertCatalogItemsOrderable(tx, scope.tenantId, [article.id]);
      assertStockQuantityValid({ unit: article.unit, quantity: part.quantity });
      lineNo += 1;
      const created = await tx.purchaseOrderItem.create({
        data: {
          tenant_id: scope.tenantId,
          purchase_order_id: order.id,
          catalog_item_id: article.id,
          line_no: lineNo,
          quantity: part.quantity,
          unit_cost: part.unitCost ?? null,
        },
        select: { id: true },
      });
      snapshot.newOrderLineIds.push(created.id);
      parts.push({
        orderLineId: created.id,
        quantity: new Decimal(part.quantity),
        article,
      });
    }
    return parts;
  }

  /** An existing article, else one created from the supplier's data after the old one's brand and groups. */
  private async resolveArticle(
    tx: Tx,
    { tenantId }: Scope,
    old: OrderItem,
    part: ReplacementPartDto,
  ) {
    const existingId =
      part.catalogItemId ??
      (part.sku ? (await findSkuHolder(tx, tenantId, part.sku))?.id : null);
    if (!existingId) return this.createArticle(tx, tenantId, old, part);
    const item = await tx.catalogItem.findFirst({
      where: { id: existingId, tenant_id: tenantId },
    });
    if (!item) throw new NotFoundException('Catalog item not found');
    return item;
  }

  private async createArticle(
    tx: Tx,
    tenantId: string,
    old: OrderItem,
    part: ReplacementPartDto,
  ) {
    const retail = part.salesPrice ?? part.listPrice;
    if (!part.sku || retail === undefined) {
      throw new BadRequestException({
        code: PURCHASE_ERROR_CODES.PURCHASE_REPLACEMENT_PART_INCOMPLETE,
        message: 'A new article needs a part number and a sales price.',
      });
    }
    const source = old.catalog_item;
    return tx.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: part.sku,
        name: part.name ?? source.name,
        unit: source.unit,
        brand_id: source.brand_id,
        revenue_group_id: source.revenue_group_id,
        parts_group_id: source.parts_group_id,
        cost_price: part.unitCost ?? null,
        retail_price: retail,
      },
    });
  }

  /** "Applies always": the ordered article gets the new one as successor, unless that closes a circle. */
  private async rememberSuccessor(
    tx: Tx,
    { tenantId }: Scope,
    lines: ReplacedLine[],
    parts: NewPartLine[],
    snapshot: UndoSnapshot,
  ): Promise<void> {
    if (lines.length !== 1 || parts.length !== 1) {
      throw new BadRequestException({
        code: PURCHASE_ERROR_CODES.PURCHASE_REPLACEMENT_NOT_ONE_TO_ONE,
        message: 'Only one part replaced by one part can be remembered.',
      });
    }
    const oldId = lines[0].item.catalog_item_id;
    const newId = parts[0].article.id;
    for (const id of [oldId, newId].sort()) {
      await lockSingleTenantTableRow(tx, 'catalog_items', tenantId, id);
    }
    const chain = await successorChain(newId, (id) =>
      this.successorOf(tx, tenantId, id),
    );
    if (chain.includes(oldId)) {
      throw new ConflictException({
        code: PURCHASE_ERROR_CODES.PURCHASE_REPLACEMENT_CIRCLE,
        message: 'The new part already leads back to the ordered part.',
      });
    }
    snapshot.successor = {
      itemId: oldId,
      previous: await this.successorOf(tx, tenantId, oldId),
      set: newId,
    };
    await tx.catalogItem.updateMany({
      where: { id: oldId, tenant_id: tenantId },
      data: { superseded_by_id: newId },
    });
  }

  private async lowerOldLines(
    tx: Tx,
    { tenantId }: Scope,
    lines: ReplacedLine[],
    snapshot: UndoSnapshot,
  ): Promise<void> {
    for (const { item, units } of lines) {
      const quantity = item.quantity.sub(units);
      snapshot.orderLines.push({
        id: item.id,
        quantity: item.quantity.toString(),
        quantity_replaced: item.quantity_replaced.toString(),
        sales_order_id: item.sales_order_id,
        sales_order_item_id: item.sales_order_item_id,
      });
      await tx.purchaseOrderItem.updateMany({
        where: { id: item.id, tenant_id: tenantId },
        data: {
          quantity,
          quantity_replaced: { increment: units },
          ...(quantity.lte(0) && {
            sales_order_id: null,
            sales_order_item_id: null,
          }),
        },
      });
    }
  }

  /** Like a receipt: the header is touched so the realtime event goes out (AUT-2508). */
  private async touchOrder(tx: Tx, orderId: string): Promise<void> {
    await tx.purchaseOrder.update({
      where: { id: orderId },
      data: { updatedAt: new Date() },
      select: { id: true, site_id: true },
    });
  }
}

function assertOpen(order: Order): void {
  if (OPEN_STATUSES.has(order.status)) return;
  throw new ConflictException({
    code: 'PURCHASE_ORDER_NOT_RECEIVABLE',
    message: 'Purchase order cannot receive items in its current status.',
    status: order.status,
  });
}

function findItem(order: Order, itemId: string): OrderItem {
  const item = order.items.find((i) => i.id === itemId);
  if (!item) throw new NotFoundException('Purchase order item not found');
  return item;
}

/** The old lines of the request, checked against what is still open on the order. */
function replacedLines(
  order: Order,
  dto: CreateReplacementDto,
): ReplacedLine[] {
  const ids = dto.oldLines.map((line) => line.itemId);
  if (new Set(ids).size !== ids.length) {
    throw new BadRequestException('Each order line may only be named once');
  }
  return dto.oldLines.map((line) => {
    const item = findItem(order, line.itemId);
    const units = new Decimal(line.quantity);
    if (
      !item.quantity_replaced.eq(line.expectedReplaced) ||
      units.gt(openQuantity(item))
    ) {
      throw changed();
    }
    return { item, units, sku: item.catalog_item.sku };
  });
}
