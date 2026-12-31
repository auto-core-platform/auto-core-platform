import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PurchaseOrderStatus } from '@prisma/client';
import { resolveAutomaticUnitCost } from '../../inventory/automatic-unit-cost.js';
import { InventoryValuationService } from '../../inventory/inventory-valuation.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { PushNotifierService } from '../../push/push-notifier.service.js';
import { lockSitesAndAssertActive } from '../../site/document-retarget.helpers.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { resolveCurrentUser } from '../../site/site.authorization.js';
import { syncWorkshopEstimateOverrunAfterWrite } from '../../workshop/workshop-estimate-overrun-sync.js';
import {
  assertVendorOrderable,
  validateCatalogItemsForVendor,
} from '../purchase-order-guards.helpers.js';
import { recordPurchaseCreateAudit } from '../purchase-order-audit.helpers.js';
import { PURCHASE_ORDER_ITEMS_ORDERED } from '../purchase-order-item-order.js';
import { assertPurchaseOrderItemsWithinLimits } from '../purchase-order-limits.js';
import { createPurchaseOrderWithAllocatedNumber } from '../purchase-order-number.util.js';
import {
  claimReceiptKey,
  PURCHASE_RECEIPT_IDEMPOTENCY_SCOPE,
} from '../purchase-receipt-idempotency.helpers.js';
import type { IncomingReceiptItem } from '../purchase-receipt.helpers.js';
import { PurchaseReceiptService } from '../purchase-receipt.service.js';
import { PURCHASE_ERROR_CODES } from '../purchase.constants.js';
import {
  checkDirectReceipt,
  OPEN_ORDER_STATUSES,
} from './direct-receipt.checks.js';
import type {
  CheckDirectReceiptDto,
  CreateDirectReceiptDto,
  DirectReceiptLineDto,
  DirectReceiptResponseDto,
} from './direct-receipt.dto.js';
import {
  lockReceiptTasks,
  reserveForJob,
  type JobPart,
} from './direct-receipt.job.js';

const IDEMPOTENCY_TARGET = 'direct-receipt';

interface Scope {
  tenantId: string;
  siteId: string;
}

interface BookingContext extends Scope {
  userId: string | null;
  dto: CreateDirectReceiptDto;
  /** New push rows of "parts ready" notices; woken after the commit. */
  pushRowIds: string[];
}

interface ExistingReceipt {
  orderId: string;
  items: IncomingReceiptItem[];
  /** Lines the job can take over: unreserved, and this receipt brings their whole open rest. */
  forJob: JobPart[];
}

interface SplitLines {
  existing: ExistingReceipt[];
  fresh: DirectReceiptLineDto[];
}

function orderLineInvalid(): ConflictException {
  return new ConflictException({
    code: PURCHASE_ERROR_CODES.DIRECT_RECEIPT_ORDER_LINE_INVALID,
    message: 'The chosen order line cannot take this receipt. Please reload.',
  });
}

/** The open order lines this receipt books on. */
function chosenItemIds(dto: CreateDirectReceiptDto): string[] {
  return dto.lines.flatMap((line) =>
    line.purchaseOrderItemId ? [line.purchaseOrderItemId] : [],
  );
}

const CHOSEN_ITEM_SELECT = {
  id: true,
  purchase_order_id: true,
  catalog_item_id: true,
  quantity: true,
  quantity_received: true,
  unit_cost: true,
  sales_order_item_id: true,
  parts_reservation: { select: { id: true } },
  catalog_item: { select: { sku: true, name: true } },
} satisfies Prisma.PurchaseOrderItemSelect;

type ChosenItem = Prisma.PurchaseOrderItemGetPayload<{
  select: typeof CHOSEN_ITEM_SELECT;
}>;

/** Books the open rest of the line for its order and returns what is left for the new order. */
function takeFromOpenLine(
  byOrder: Map<string, Omit<ExistingReceipt, 'orderId'>>,
  item: ChosenItem,
  { quantity, unitCost }: DirectReceiptLineDto,
): Prisma.Decimal {
  const open = item.quantity.sub(item.quantity_received);
  if (!open.gt(0)) throw orderLineInvalid();
  const taken = Prisma.Decimal.min(open, quantity);
  const receipt = byOrder.get(item.purchase_order_id) ?? {
    items: [],
    forJob: [],
  };
  byOrder.set(item.purchase_order_id, receipt);
  receipt.items.push({
    itemId: item.id,
    quantity: taken.toNumber(),
    unitCostIfMissing: unitCost,
  });
  // A reservation on only a part of the rest would take later deliveries of the line into the job too.
  if (!item.parts_reservation && !item.sales_order_item_id && taken.eq(open)) {
    receipt.forJob.push({
      purchaseOrderItemId: item.id,
      catalogItemId: item.catalog_item_id,
      sku: item.catalog_item.sku,
      name: item.catalog_item.name,
      quantity: taken,
      unitCost:
        item.unit_cost ??
        (unitCost === undefined ? null : new Prisma.Decimal(unitCost)),
    });
  }
  return new Prisma.Decimal(quantity).sub(taken);
}

/**
 * AUT-4595: goods bought without a purchase order. ACP creates an order that is sent and received in one step (marked
 * "without order"), so bill matching, price check, history and accounting work as for any order.
 */
@Injectable()
export class DirectReceiptService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly receipts: PurchaseReceiptService,
    private readonly valuation: InventoryValuationService,
    private readonly pushNotifier: PushNotifierService,
  ) {}

  async check(dto: CheckDirectReceiptDto) {
    const scope = await this.getScope();
    return checkDirectReceipt(this.prisma, {
      ...scope,
      vendorId: dto.vendorId,
      deliveryNoteNumber: dto.deliveryNoteNumber,
      catalogItemIds: dto.catalogItemIds,
    });
  }

  async create(
    dto: CreateDirectReceiptDto,
    idempotencyKey?: string,
  ): Promise<DirectReceiptResponseDto> {
    const scope = await this.getScope();
    const user = await resolveCurrentUser(
      this.prisma,
      this.tenantContext,
      scope.tenantId,
    );
    const context: BookingContext = {
      ...scope,
      userId: user?.id ?? null,
      dto,
      pushRowIds: [],
    };
    const result = await this.prisma.$transaction(async (tx) => {
      const repeat = await this.findRepeat(tx, scope, dto, idempotencyKey);
      if (repeat) return repeat;
      const booked = await this.book(tx, context);
      await this.rememberResult(tx, scope, idempotencyKey, booked);
      return booked;
    });
    await this.pushNotifier.wakeUp(scope.tenantId, context.pushRowIds);
    if (dto.workshopOrderId) {
      await syncWorkshopEstimateOverrunAfterWrite(
        this.prisma,
        this.siteContext,
        scope.tenantId,
        dto.workshopOrderId,
      );
    }
    return result;
  }

  /** The answer of a repeated request with the same Idempotency-Key, or null when it has to be booked. */
  private async findRepeat(
    tx: Prisma.TransactionClient,
    scope: Scope,
    dto: CreateDirectReceiptDto,
    key: string | undefined,
  ): Promise<DirectReceiptResponseDto | null> {
    if (key === undefined) return null;
    const fresh = await claimReceiptKey(
      tx,
      scope.tenantId,
      IDEMPOTENCY_TARGET,
      {
        key,
        content: dto,
      },
    );
    if (fresh) return null;
    const stored = await tx.httpIdempotencyKey.findFirst({
      where: {
        tenant_id: scope.tenantId,
        scope: PURCHASE_RECEIPT_IDEMPOTENCY_SCOPE,
        key,
      },
      select: { resource_id: true },
    });
    const orders = await tx.purchaseOrder.findMany({
      where: {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        id: { in: (stored?.resource_id ?? '').split(',') },
      },
      orderBy: [{ without_order: 'desc' }, { order_number: 'asc' }],
      select: { id: true, order_number: true },
    });
    return {
      orders: orders.map((o) => ({ id: o.id, orderNumber: o.order_number })),
    };
  }

  private async rememberResult(
    tx: Prisma.TransactionClient,
    scope: Scope,
    key: string | undefined,
    result: DirectReceiptResponseDto,
  ): Promise<void> {
    if (key === undefined) return;
    await tx.httpIdempotencyKey.updateMany({
      where: {
        tenant_id: scope.tenantId,
        scope: PURCHASE_RECEIPT_IDEMPOTENCY_SCOPE,
        key,
      },
      data: { resource_id: result.orders.map((o) => o.id).join(',') },
    });
  }

  private async book(
    tx: Prisma.TransactionClient,
    context: BookingContext,
  ): Promise<DirectReceiptResponseDto> {
    const { tenantId, siteId } = context;
    await lockReceiptTasks(tx, {
      tenantId,
      siteId,
      workshopOrderId: context.dto.workshopOrderId,
      purchaseOrderItemIds: chosenItemIds(context.dto),
    });
    await lockSitesAndAssertActive(tx, tenantId, [siteId]);
    await this.assertOrderable(tx, context);
    const split = await this.splitLines(tx, context);
    // All reservations before the first order header is locked (lock order: tasks before purchase orders).
    const created = split.fresh.length
      ? await this.createOrder(tx, context, split.fresh)
      : null;
    for (const receipt of split.existing) {
      await this.reserve(tx, context, receipt.forJob);
    }
    if (created) await this.reserve(tx, context, created.parts);
    const orders: DirectReceiptResponseDto['orders'] = [];
    if (created) {
      orders.push(
        await this.receive(tx, context, {
          orderId: created.order.id,
          items: created.order.items.map((item) => ({
            itemId: item.id,
            quantity: item.quantity.toNumber(),
          })),
        }),
      );
    }
    for (const receipt of split.existing) {
      orders.push(await this.receive(tx, context, receipt));
    }
    return { orders };
  }

  private async assertOrderable(
    tx: Prisma.TransactionClient,
    { tenantId, dto }: BookingContext,
  ): Promise<void> {
    assertPurchaseOrderItemsWithinLimits(dto.lines);
    const vendor = await tx.vendor.findFirst({
      where: { id: dto.vendorId, tenant_id: tenantId },
      include: { supportedBrands: true },
    });
    assertVendorOrderable(vendor);
    const catalogItems = await tx.catalogItem.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: dto.lines.map((line) => line.catalogItemId) },
      },
      include: { brand: true },
    });
    validateCatalogItemsForVendor(
      dto.lines,
      new Map(catalogItems.map((item) => [item.id, item])),
      vendor,
      undefined,
      dto.confirmOtherBrands,
    );
  }

  /** Lines of a chosen open order are received there; what exceeds its open rest goes on the new order. */
  private async splitLines(
    tx: Prisma.TransactionClient,
    { tenantId, siteId, dto }: BookingContext,
  ): Promise<SplitLines> {
    const chosen = await this.loadChosenItems(tx, { tenantId, siteId, dto });
    const byOrder = new Map<string, Omit<ExistingReceipt, 'orderId'>>();
    const fresh: DirectReceiptLineDto[] = [];
    for (const line of dto.lines) {
      if (!line.purchaseOrderItemId) {
        fresh.push(line);
        continue;
      }
      const item = chosen.get(line.purchaseOrderItemId);
      if (!item || item.catalog_item_id !== line.catalogItemId) {
        throw orderLineInvalid();
      }
      const rest = takeFromOpenLine(byOrder, item, line);
      if (rest.gt(0)) {
        fresh.push({ ...line, quantity: rest.toNumber() });
      }
    }
    // Sorted, so two receipts over the same orders lock them in one order.
    const existing = [...byOrder]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([orderId, receipt]) => ({ orderId, ...receipt }));
    return { existing, fresh };
  }

  /** The chosen order lines that can still take goods of this supplier in this site, by id. */
  private async loadChosenItems(
    tx: Prisma.TransactionClient,
    {
      tenantId,
      siteId,
      dto,
    }: Pick<BookingContext, 'tenantId' | 'siteId' | 'dto'>,
  ): Promise<Map<string, ChosenItem>> {
    const ids = chosenItemIds(dto);
    if (ids.length === 0) return new Map();
    const items = await tx.purchaseOrderItem.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: ids },
        purchase_order: {
          vendor_id: dto.vendorId,
          site_id: siteId,
          status: { in: OPEN_ORDER_STATUSES },
        },
      },
      select: CHOSEN_ITEM_SELECT,
    });
    return new Map(items.map((item) => [item.id, item]));
  }

  private async receive(
    tx: Prisma.TransactionClient,
    context: BookingContext,
    { orderId, items }: Pick<ExistingReceipt, 'orderId' | 'items'>,
  ): Promise<DirectReceiptResponseDto['orders'][number]> {
    const { order, pushRowIds } = await this.receipts.receiveItemsInTransaction(
      tx,
      orderId,
      items,
      context.dto.warehouseRootId,
      {
        deliveryNoteNumber: context.dto.deliveryNoteNumber,
        receivedOn: context.dto.receivedOn,
        receivedByUserId: context.userId,
      },
    );
    context.pushRowIds.push(...pushRowIds);
    return { id: order.id, orderNumber: order.order_number };
  }

  private async reserve(
    tx: Prisma.TransactionClient,
    { tenantId, siteId, dto }: BookingContext,
    parts: JobPart[],
  ): Promise<void> {
    if (!dto.workshopOrderId || parts.length === 0) return;
    await reserveForJob(
      tx,
      { tenantId, siteId, workshopOrderId: dto.workshopOrderId },
      parts,
    );
  }

  private async createOrder(
    tx: Prisma.TransactionClient,
    context: BookingContext,
    lines: DirectReceiptLineDto[],
  ) {
    const { tenantId, siteId, dto } = context;
    const costs = await this.resolveCosts(tx, context, lines);
    const order = await createPurchaseOrderWithAllocatedNumber(
      tx,
      tenantId,
      new Date(),
      (orderNumber) =>
        tx.purchaseOrder.create({
          data: {
            tenant_id: tenantId,
            site_id: siteId,
            vendor_id: dto.vendorId,
            order_number: orderNumber,
            status: PurchaseOrderStatus.SENT,
            sent_at: new Date(),
            without_order: true,
            items: {
              create: lines.map((line, index) => ({
                tenant_id: tenantId,
                line_no: index,
                catalog_item_id: line.catalogItemId,
                quantity: line.quantity,
                quantity_received: 0,
                unit_cost: line.unitCost ?? costs.get(line.catalogItemId),
                price_missing_at_receipt: line.unitCost === undefined,
                cost_estimated: line.unitCost === undefined,
              })),
            },
          },
          include: {
            items: {
              ...PURCHASE_ORDER_ITEMS_ORDERED,
              include: { catalog_item: { select: { sku: true, name: true } } },
            },
          },
        }),
    );
    await recordPurchaseCreateAudit(tx, 'PurchaseOrder', [order]);
    await recordPurchaseCreateAudit(tx, 'PurchaseOrderItem', order.items);
    const parts: JobPart[] = order.items.map((item) => ({
      purchaseOrderItemId: item.id,
      catalogItemId: item.catalog_item_id,
      sku: item.catalog_item.sku,
      name: item.catalog_item.name,
      quantity: item.quantity,
      unitCost: item.unit_cost,
    }));
    return { order, parts };
  }

  /** Estimated cost of lines without a price: average or last purchase price, if any is known. */
  private async resolveCosts(
    tx: Prisma.TransactionClient,
    { tenantId, siteId }: BookingContext,
    lines: DirectReceiptLineDto[],
  ): Promise<Map<string, Prisma.Decimal>> {
    const costs = new Map<string, Prisma.Decimal>();
    const unpriced = lines.filter((line) => line.unitCost === undefined);
    if (unpriced.length === 0) return costs;
    const site = await tx.site.findFirst({
      where: { id: siteId, tenant_id: tenantId },
      select: { legal_entity_id: true },
    });
    if (!site) throw new NotFoundException('Active site not found');
    for (const line of unpriced) {
      const { unitCost } = await resolveAutomaticUnitCost(
        tx,
        this.valuation,
        tenantId,
        site.legal_entity_id,
        line.catalogItemId,
      );
      if (unitCost !== null) costs.set(line.catalogItemId, unitCost);
    }
    return costs;
  }

  private async getScope(): Promise<Scope> {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    return { tenantId, siteId };
  }
}
