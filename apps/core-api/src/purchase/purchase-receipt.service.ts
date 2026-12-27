import {
  Injectable,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  LocationType,
  PartsReservationKind,
  PartsReservationStatus,
  PurchaseOrderStatus,
  SalesPartCancelDecision,
  TransactionType,
  Prisma,
  StorageLocation,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { PushNotifierService } from '../push/push-notifier.service.js';
import { enqueuePartsReadyNotices } from '../workshop/workshop-pick-parts-ready.notification.js';
import {
  LedgerService,
  RecordTransactionParams,
} from '../inventory/ledger.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { AtpService } from '../inventory/atp.service.js';
import { SalesPickService } from '../sales/sales-order/sales-pick.service.js';
import { resolveCurrentUser } from '../site/site.authorization.js';
import {
  assertReceiptInput,
  createReceiptDocument,
  toReceivedOnDate,
  type ReceiptDocumentInput,
} from './purchase-receipt-document.helpers.js';
import {
  intakeSize,
  SupplierReturnReceiptService,
  type ReceiptIntake,
} from './supplier-return/supplier-return-receipt.service.js';
import {
  assertVendorDeliveryNoteNotBooked,
  lockDeliveryNote,
} from '../inventory/delivery-note-duplicate.js';
import {
  deliveryUnitCost,
  recordDeliveryPrices,
  stagedToteCost,
} from './purchase-receipt-cost.helpers.js';
import { claimReceiptKey } from './purchase-receipt-idempotency.helpers.js';
import { PURCHASE_ORDER_ITEMS_ORDERED } from './purchase-order-item-order.js';
import { PURCHASE_ERROR_CODES } from './purchase.constants.js';
import { chunkedPromiseAll } from '../common/utils/promise.util.js';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import {
  revalueStockForReceipt,
  type ReceivedGoods,
} from './purchase-invoice-revaluation.js';
import {
  aggregateAndValidateReceiptItems,
  determinePostReceiptStatus,
  determineReceivedReservationStatus,
  isAllocatedReservation,
  splitReservedReceipt,
  IncomingReceiptItem,
  ValidatedAggregatedReceiptItem,
} from './purchase-receipt.helpers.js';
import { isLineQuantityCovered } from '../parts-requisition/parts-requisition.helpers.js';
import {
  lockPurchaseOrderHeader,
  lockPurchaseOrderItems,
  lockPartsReservations,
  lockWorkshopTaskLineItems,
  lockWorkshopTasks,
} from './purchase-lock.helpers.js';
import { claimOrderTote } from '../workshop/workshop-order-tote.js';
import { assignFreeToteToOrder } from '../workshop/workshop-staging-tote.helpers.js';

import Decimal = Prisma.Decimal;

const RECEIVABLE_STATUSES: ReadonlySet<PurchaseOrderStatus> = new Set([
  PurchaseOrderStatus.DRAFT,
  PurchaseOrderStatus.SENT,
  PurchaseOrderStatus.PARTIAL,
  // A full line takes a surplus delivery by ACCEPT (AUT-3292); without it every line refuses as exceeding.
  PurchaseOrderStatus.COMPLETED,
]);

const RECEIPT_PO_INCLUDE = {
  items: {
    include: {
      catalog_item: { select: { sku: true, unit: true } },
      parts_reservation: {
        select: {
          id: true,
          status: true,
          detached_at: true,
          quantity: true,
          quantity_received: true,
          quantity_staged: true,
          tote_cost_basis: true,
          workshop_task_line_item: {
            select: {
              id: true,
              workshop_task_id: true,
              workshop_task: {
                select: {
                  id: true,
                  workshop_order: {
                    select: {
                      id: true,
                      site_id: true,
                      staging_location_id: true,
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.PurchaseOrderInclude;

type ReceiptPurchaseOrder = Prisma.PurchaseOrderGetPayload<{
  include: typeof RECEIPT_PO_INCLUDE;
}>;

type ReceiptPoItem = ReceiptPurchaseOrder['items'][number];

type ReceiptReservation = NonNullable<ReceiptPoItem['parts_reservation']>;

export type PurchaseOrderWithItems = Prisma.PurchaseOrderGetPayload<{
  include: { items: true };
}>;

/** A receipt row the receipt posted: which PO line, where the stock went and the ledger row. */
export interface PostedReceiptRow {
  poItemId: string;
  locationId: string;
  ledgerRowId: string;
}

export interface ReceiptResult {
  order: PurchaseOrderWithItems;
  rows: PostedReceiptRow[];
  /** New push rows of the "parts ready" notice (AUT-2760); wake them after the commit. */
  pushRowIds: string[];
}

interface PendingReceiptEntry {
  poItemId: string;
  entry: RecordTransactionParams;
  /** AUT-4512: the counter order line the received quantity is set aside for. */
  salesOrderItemId?: string;
  /** The stock this entry's quantity must be reserved on after the ledger row is booked (no-tote fallback). */
  reserveOnStock?: { catalogItemId: string; locationId: string };
}

interface ApplyReceiptItemsParams {
  tenantId: string;
  siteId: string;
  orderNumber: string;
  generalBinId: string;
  poItemById: Map<string, ReceiptPoItem>;
  validatedItems: ValidatedAggregatedReceiptItem[];
  /** Tote per workshop order that got one during this receipt. */
  assignedTotes: Map<string, string>;
}

interface StageReservationParams {
  tenantId: string;
  reservation: ReceiptReservation;
  quantity: Decimal;
  unitCost: Decimal | null;
  toteId: string;
}

interface FreeStockLocationParams {
  tenantId: string;
  siteId: string;
  received: IncomingReceiptItem;
  generalBinId: string;
}

function collectReceiptLocks(order: ReceiptPurchaseOrder) {
  const taskIds = new Set<string>();
  const lineIds = new Set<string>();
  const reservationIds = new Set<string>();

  for (const item of order.items) {
    const reservation = item.parts_reservation;
    if (!reservation) {
      continue;
    }
    reservationIds.add(reservation.id);
    lineIds.add(reservation.workshop_task_line_item.id);
    taskIds.add(reservation.workshop_task_line_item.workshop_task_id);
  }

  return {
    taskIds: [...taskIds],
    lineIds: [...lineIds],
    reservationIds: [...reservationIds],
    itemIds: order.items.map((item) => item.id),
  };
}

/** Order-line bookkeeping of an over-delivery: ACCEPT raises the ordered quantity, REJECT notes the units returned. */
function overDeliveryData(
  item: ValidatedAggregatedReceiptItem,
): Prisma.PurchaseOrderItemUpdateManyMutationInput {
  if (item.excess.lte(0)) {
    return {};
  }
  return item.overDelivery === 'ACCEPT'
    ? {
        quantity: { increment: item.excess },
        quantity_over_accepted: { increment: item.excess },
      }
    : { quantity_rejected: { increment: item.excess } };
}

function reservationOrder(reservation: ReceiptReservation) {
  return reservation.workshop_task_line_item.workshop_task.workshop_order;
}

/** Received units of lines the counter wants sent back to the supplier (AUT-4512). */
function sendBackLines(
  validatedItems: ValidatedAggregatedReceiptItem[],
  poItemById: Map<string, ReceiptPoItem>,
) {
  return validatedItems
    .filter(
      (item) =>
        poItemById.get(item.poItem.id)?.sales_cancel_decision ===
        SalesPartCancelDecision.RETURN_TO_VENDOR,
    )
    .map((item) => ({ itemId: item.poItem.id, quantity: item.quantity }));
}

/**
 * The document lines, each linked to the ledger row it posted and with its over-delivery (AUT-3287). A line
 * split between job and free stock has one row for each; the over-delivery belongs to the last one.
 */
function receiptDocumentLines(
  validatedItems: ValidatedAggregatedReceiptItem[],
  pending: PendingReceiptEntry[],
  ledgerRowIds: string[],
) {
  const items = new Map(validatedItems.map((item) => [item.poItem.id, item]));
  const lastRow = new Map(pending.map((p, index) => [p.poItemId, index]));
  return pending.map((p, index) => {
    const item = items.get(p.poItemId)!;
    const overDelivery =
      lastRow.get(p.poItemId) === index ? item.overDelivery : undefined;
    return {
      poItemId: p.poItemId,
      quantity: new Decimal(p.entry.quantity),
      ledgerTransactionId: ledgerRowIds[index],
      overAccepted: overDelivery === 'ACCEPT' ? item.excess : undefined,
      rejected: overDelivery === 'REJECT' ? item.excess : undefined,
    };
  });
}

/** Received lines a bill has billed beyond what had arrived. */
function billedAhead(
  validatedItems: ValidatedAggregatedReceiptItem[],
  poItemById: ReadonlyMap<string, ReceiptPoItem>,
  pending: readonly PendingReceiptEntry[],
): ReceivedGoods[] {
  // The price this delivery was booked at, which can differ from the order line's (AUT-3291).
  const booked = new Map(
    pending.map((row) => [row.poItemId, row.entry.costBasis]),
  );
  return validatedItems.flatMap(({ poItem, quantity, quantityReceived }) => {
    const item = poItemById.get(poItem.id)!;
    if (!item.quantity_invoiced.gt(quantityReceived)) return [];
    const cost = booked.get(item.id);
    return [
      {
        purchaseOrderItemId: item.id,
        quantity,
        receivedBefore: quantityReceived,
        unitCost: cost == null ? null : new Decimal(cost),
      },
    ];
  });
}

@Injectable()
export class PurchaseReceiptService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerService: LedgerService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly pushNotifier: PushNotifierService,
    private readonly atp: AtpService,
    private readonly salesPicks: SalesPickService,
    private readonly returns: SupplierReturnReceiptService,
  ) {}

  /**
   * Deterministic warehouse choice: the given root, else the only warehouse of
   * the site. Several warehouses without an explicit choice are rejected
   * instead of guessing (a special warehouse such as the tyre hotel must never
   * receive parts by accident). Returns null when the site has no warehouse.
   */
  private async pickReceiptWarehouse(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    warehouseRootId?: string,
  ): Promise<StorageLocation | null> {
    if (warehouseRootId) {
      const chosen = await tx.storageLocation.findFirst({
        where: {
          id: warehouseRootId,
          tenant_id: tenantId,
          site_id: siteId,
          type: LocationType.warehouse,
          deletedAt: null,
        },
      });
      if (!chosen) {
        throw new NotFoundException('Warehouse not found in the receipt site');
      }
      return chosen;
    }
    const candidates = await tx.storageLocation.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        type: LocationType.warehouse,
        deletedAt: null,
      },
      orderBy: [{ code: 'asc' }, { id: 'asc' }],
      take: 2,
    });
    if (candidates.length > 1) {
      throw new UnprocessableEntityException({
        code: PURCHASE_ERROR_CODES.RECEIPT_WAREHOUSE_REQUIRED,
        message:
          'The site has several warehouses; warehouseRootId is required for the receipt.',
      });
    }
    return candidates[0] ?? null;
  }

  /**
   * The general bin is identified by its stable code `<warehouse code>-GEN`,
   * never by its display name (bins can be renamed). Site-scoped.
   */
  private async findOrCreateGeneralBin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    warehouse: StorageLocation,
  ): Promise<StorageLocation> {
    const code = `${warehouse.code}-GEN`;
    const lookup = () =>
      tx.storageLocation.findFirst({
        where: { tenant_id: tenantId, site_id: warehouse.site_id, code },
      });
    const conflict = () =>
      new ConflictException({
        code: PURCHASE_ERROR_CODES.RECEIPT_GENERAL_BIN_CONFLICT,
        message: `Location code ${code} is already used by another location.`,
      });
    const usable = (bin: StorageLocation | null): StorageLocation | null => {
      if (!bin) return null;
      if (
        bin.type !== 'bin' ||
        bin.parent_id !== warehouse.id ||
        bin.deletedAt
      ) {
        throw conflict();
      }
      return bin;
    };

    const existing = usable(await lookup());
    if (existing) return existing;
    // skipDuplicates = ON CONFLICT DO NOTHING: a lost race must not abort the
    // surrounding PostgreSQL transaction, so we can look the winner up again.
    await tx.storageLocation.createMany({
      data: [
        {
          tenant_id: tenantId,
          site_id: warehouse.site_id,
          name: 'Allgemeiner Lagerplatz',
          code,
          type: 'bin',
          parent_id: warehouse.id,
        },
      ],
      skipDuplicates: true,
    });
    const created = usable(await lookup());
    if (!created) {
      throw conflict();
    }
    return created;
  }

  /**
   * Resolves the warehouse and general bin of the receipt's own site
   * (optionally narrowed to a given warehouse root).
   * If either does not exist in that site, it is created automatically.
   */
  async resolveWarehouseAndGeneralBin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    warehouseRootId?: string,
  ): Promise<{ warehouse: StorageLocation; generalBin: StorageLocation }> {
    let warehouse: StorageLocation | null;
    warehouse = await this.pickReceiptWarehouse(
      tx,
      tenantId,
      siteId,
      warehouseRootId,
    );

    if (!warehouse) {
      warehouse = await tx.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          name: 'Default Warehouse',
          code: 'WH-001',
          type: 'warehouse',
        },
      });
    }

    const generalBin = await this.findOrCreateGeneralBin(
      tx,
      tenantId,
      warehouse,
    );

    return { warehouse, generalBin };
  }

  /**
   * Receives items on a purchase order, updates quantities atomically with
   * optimistic locking, records ledger transactions, and transitions the PO status.
   *
   * Allocated reservations transfer straight into their job tote; released
   * reservations and unlinked items land as free warehouse stock.
   *
   * With an `idempotencyKey` the same request books once; a repeat returns the order as it is now (AUT-3289).
   */
  async receiveItems(
    orderId: string,
    receivedItems: IncomingReceiptItem[],
    warehouseRootId?: string,
    document: ReceiptDocumentInput = {},
    idempotencyKey?: string,
    intake?: ReceiptIntake,
  ): Promise<PurchaseOrderWithItems> {
    const tenantId = await this.tenantContext.getTenantId();
    const user = await resolveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const { order, pushRowIds } = await this.prisma.$transaction(async (tx) => {
      if (idempotencyKey !== undefined) {
        const fresh = await claimReceiptKey(tx, tenantId, orderId, {
          key: idempotencyKey,
          content: {
            items: receivedItems,
            warehouseRootId,
            document,
            ...(intakeSize(intake) > 0 ? { intake } : {}),
          },
        });
        if (!fresh) return this.loadBookedOrder(tx, tenantId, orderId);
      }
      await this.guardDeliveryNote(tx, tenantId, orderId, document);
      return this.receiveItemsInTransaction(
        tx,
        orderId,
        receivedItems,
        warehouseRootId,
        { ...document, receivedByUserId: user?.id ?? null },
        intake,
      );
    });
    await this.pushNotifier.wakeUp(tenantId, pushRowIds);
    return order;
  }

  /** A delivery note number the supplier's receipts already carry needs the member's confirmation (AUT-3133). */
  private async guardDeliveryNote(
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
    document: ReceiptDocumentInput,
  ): Promise<void> {
    const reference = document.deliveryNoteNumber?.trim();
    if (!reference) return;
    await lockDeliveryNote(tx, tenantId, reference);
    if (document.confirmDuplicateDeliveryNote) return;
    await assertVendorDeliveryNoteNotBooked(tx, {
      tenantId,
      siteId: await this.siteContext.getSiteId(),
      orderId,
      reference,
    });
  }

  /** Answer of a repeated receipt: the booked order, nothing posted and nobody notified again. */
  private async loadBookedOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
  ): Promise<Pick<ReceiptResult, 'order' | 'pushRowIds'>> {
    const siteId = await this.siteContext.getSiteId();
    const order = await tx.purchaseOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      include: { items: PURCHASE_ORDER_ITEMS_ORDERED },
    });
    if (!order) {
      throw new NotFoundException('Purchase Order not found');
    }
    return { order, pushRowIds: [] };
  }

  /**
   * `receiveItems` inside a transaction the caller owns (the scanner holds an advisory lock and stores its own
   * rows in the same transaction). Returns the receipt's ledger rows with the PO line each belongs to.
   */
  async receiveItemsInTransaction(
    tx: Prisma.TransactionClient,
    orderId: string,
    receivedItems: IncomingReceiptItem[],
    warehouseRootId?: string,
    document?: ReceiptDocumentInput,
    intake?: ReceiptIntake,
  ): Promise<ReceiptResult> {
    assertReceiptInput(
      receivedItems.length + intakeSize(intake),
      document?.receivedOn,
    );
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();

    const snapshot = await this.loadReceiptOrder(tx, tenantId, siteId, orderId);
    this.assertReceivable(snapshot);

    const locks = collectReceiptLocks(snapshot);
    await lockWorkshopTasks(tx, tenantId, locks.taskIds);
    await lockWorkshopTaskLineItems(tx, tenantId, locks.lineIds);
    await lockPartsReservations(tx, tenantId, locks.reservationIds);
    await lockPurchaseOrderHeader(tx, tenantId, orderId);
    await lockPurchaseOrderItems(tx, tenantId, locks.itemIds);

    const po = await this.loadReceiptOrder(tx, tenantId, siteId, orderId);
    this.assertReceivable(po);

    await this.fillMissingCosts(tx, tenantId, po.items, receivedItems);
    const poItemById = new Map(po.items.map((item) => [item.id, item]));
    const validatedItems = aggregateAndValidateReceiptItems(
      receivedItems,
      po.items,
      poItemById,
    );

    const { generalBin } = await this.resolveWarehouseAndGeneralBin(
      tx,
      tenantId,
      siteId,
      warehouseRootId,
    );

    const assignedTotes = await this.assignMissingTotes(
      tx,
      tenantId,
      siteId,
      validatedItems.flatMap((item) => {
        const poItem = poItemById.get(item.poItem.id);
        const { reserved } = splitReservedReceipt(
          item,
          poItem?.parts_reservation,
        );
        return reserved.gt(0) ? [poItem] : [];
      }),
    );
    const { pending, affectedTaskIds, stagedLineIds } =
      await this.applyReceiptItems(tx, {
        tenantId,
        siteId,
        orderNumber: po.order_number,
        generalBinId: generalBin.id,
        poItemById,
        validatedItems,
        assignedTotes,
      });

    const ledgerRowIds = await this.ledgerService.recordTransactions(
      pending.map((p) => p.entry),
      tx,
    );
    await recordDeliveryPrices(tx, validatedItems);
    await revalueStockForReceipt(
      tx,
      tenantId,
      billedAhead(validatedItems, poItemById, pending),
    );
    await this.markLinesStaged(tx, tenantId, stagedLineIds);
    await this.reserveReceivedStock(tx, tenantId, siteId, pending);
    await this.reserveForCounterOrders(tx, { tenantId, siteId }, pending);
    await this.incrementTaskVersions(tx, tenantId, affectedTaskIds);
    // After the version bump: the notice's occurrence is the task version, as for a pick.
    const pushRowIds = await enqueuePartsReadyNotices(tx, this.pushNotifier, {
      tenantId,
      siteId,
      taskIds: affectedTaskIds,
    });
    const receiptId = document
      ? await createReceiptDocument(tx, {
          tenantId,
          orderId,
          document,
          lines: receiptDocumentLines(validatedItems, pending, ledgerRowIds),
        })
      : undefined;
    // Complaints and wrong parts, and lines the counter wants sent back (AUT-3298).
    await this.returns.record(
      tx,
      {
        tenantId,
        siteId,
        vendorId: po.vendor_id,
        orderId,
        orderNumber: po.order_number,
        receiptId,
        receivedDay: toReceivedOnDate(document?.receivedOn)
          .toISOString()
          .slice(0, 10),
        userId: document?.receivedByUserId,
        binId: generalBin.id,
      },
      intake ?? {},
      sendBackLines(validatedItems, poItemById),
    );

    const order = await this.finalizePurchaseOrderStatus(
      tx,
      tenantId,
      siteId,
      orderId,
      po.status,
    );
    return {
      order,
      rows: pending.map((p, index) => ({
        poItemId: p.poItemId,
        locationId: p.entry.locationId,
        ledgerRowId: ledgerRowIds[index],
      })),
      pushRowIds,
    };
  }

  /**
   * Orders of received reserved items that hold no tote yet get the next free one (AUT-2759). Sequential, so the
   * totes handed out in one receipt differ. An order stays without tote when none is free.
   */
  /** Runs under the order's row locks; the ledger posting that follows reads the filled cost. */
  private async fillMissingCosts(
    tx: Prisma.TransactionClient,
    tenantId: string,
    items: ReceiptPoItem[],
    receivedItems: IncomingReceiptItem[],
  ): Promise<void> {
    for (const { itemId, unitCostIfMissing, unitCost } of receivedItems) {
      const item = items.find((candidate) => candidate.id === itemId);
      const cost = unitCostIfMissing ?? unitCost;
      if (cost === undefined || item?.unit_cost !== null) continue;
      item.unit_cost = new Decimal(cost);
      await tx.purchaseOrderItem.updateMany({
        where: { id: itemId, tenant_id: tenantId },
        data: { unit_cost: item.unit_cost },
      });
    }
  }

  private async assignMissingTotes(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    items: Array<ReceiptPoItem | undefined>,
  ): Promise<Map<string, string>> {
    const assigned = new Map<string, string>();
    const tried = new Set<string>();
    for (const item of items) {
      const reservation = item?.parts_reservation;
      if (!isAllocatedReservation(reservation)) continue;
      const order = reservationOrder(reservation);
      if (tried.has(order.id)) continue;
      tried.add(order.id);
      if (order.staging_location_id) {
        await claimOrderTote(tx, tenantId, order.id, order.staging_location_id);
        continue;
      }
      const tote = await assignFreeToteToOrder(tx, tenantId, siteId, order.id);
      if (tote) assigned.set(order.id, tote.id);
    }
    return assigned;
  }

  private async loadReceiptOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    orderId: string,
  ): Promise<ReceiptPurchaseOrder> {
    const order = await tx.purchaseOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      include: RECEIPT_PO_INCLUDE,
    });
    if (!order) {
      throw new NotFoundException('Purchase Order not found');
    }
    return order;
  }

  private assertReceivable(order: ReceiptPurchaseOrder): void {
    if (!RECEIVABLE_STATUSES.has(order.status)) {
      throw new ConflictException({
        code: 'PURCHASE_ORDER_NOT_RECEIVABLE',
        message: 'Purchase order cannot receive items in its current status.',
        status: order.status,
      });
    }
  }

  private async applyReceiptItems(
    tx: Prisma.TransactionClient,
    params: ApplyReceiptItemsParams,
  ): Promise<{
    pending: PendingReceiptEntry[];
    affectedTaskIds: string[];
    stagedLineIds: string[];
  }> {
    const pending: PendingReceiptEntry[] = [];
    const affectedTaskIds = new Set<string>();
    const stagedLineIds = new Set<string>();

    await chunkedPromiseAll(params.validatedItems, async (validatedItem) => {
      const poItem = params.poItemById.get(validatedItem.poItem.id);
      if (!poItem) {
        throw new ConflictException(
          `Purchase order item ${validatedItem.poItem.id} disappeared during receipt.`,
        );
      }

      const cost = deliveryUnitCost(
        poItem.unit_cost,
        validatedItem.received.unitCost,
      );
      await this.incrementReceivedQuantity(
        tx,
        params.tenantId,
        poItem,
        validatedItem,
      );

      const reservation = poItem.parts_reservation;
      const { reserved, free } = splitReservedReceipt(
        validatedItem,
        reservation,
      );
      if (reserved.gt(0) && isAllocatedReservation(reservation)) {
        const posted = await this.receiveForJob(tx, params, {
          poItem,
          reservation,
          quantity: reserved,
          unitCost: cost,
        });
        pending.push(posted.pending);
        affectedTaskIds.add(
          reservation.workshop_task_line_item.workshop_task_id,
        );
        if (posted.stagedLineId) stagedLineIds.add(posted.stagedLineId);
      }
      if (free.gt(0)) {
        pending.push(
          await this.receiveAsFreeStock(tx, params, {
            poItem,
            received: validatedItem.received,
            quantity: free,
            unitCost: cost,
          }),
        );
      }
    });

    return {
      pending,
      affectedTaskIds: [...affectedTaskIds],
      stagedLineIds: [...stagedLineIds],
    };
  }

  /** Posts the units ordered for a job: into its tote, else held for it in the general bin (AUT-2759). */
  private async receiveForJob(
    tx: Prisma.TransactionClient,
    params: ApplyReceiptItemsParams,
    line: {
      poItem: ReceiptPoItem;
      reservation: ReceiptReservation;
      quantity: Decimal;
      /** Price of this delivery (AUT-3291). */
      unitCost: Decimal | null;
    },
  ): Promise<{ pending: PendingReceiptEntry; stagedLineId?: string }> {
    const { poItem, reservation, quantity } = line;
    const order = reservationOrder(reservation);
    const toteId =
      order.staging_location_id ?? params.assignedTotes.get(order.id);
    const entry = {
      itemId: poItem.catalog_item_id,
      quantity,
      type: TransactionType.PURCHASE_RECEIPT,
      referenceId: params.orderNumber,
      costBasis: line.unitCost,
    };
    if (!toteId) {
      // No free tote: the goods go to the general bin as an ON_HAND reservation of the order (AUT-2759).
      const slice = await this.splitReservationToStock(tx, {
        tenantId: params.tenantId,
        reservation,
        quantity,
        locationId: params.generalBinId,
      });
      return {
        pending: {
          poItemId: poItem.id,
          entry: {
            ...entry,
            locationId: params.generalBinId,
            partsReservationId: slice.id,
          },
          reserveOnStock: {
            catalogItemId: poItem.catalog_item_id,
            locationId: params.generalBinId,
          },
        },
      };
    }
    const nextStatus = await this.stageReservation(tx, {
      tenantId: params.tenantId,
      reservation,
      quantity,
      unitCost: line.unitCost,
      toteId,
    });
    return {
      pending: {
        poItemId: poItem.id,
        entry: {
          ...entry,
          locationId: toteId,
          partsReservationId: reservation.id,
        },
      },
      stagedLineId:
        nextStatus === PartsReservationStatus.STAGED
          ? reservation.workshop_task_line_item.id
          : undefined,
    };
  }

  private async receiveAsFreeStock(
    tx: Prisma.TransactionClient,
    params: ApplyReceiptItemsParams,
    line: {
      poItem: ReceiptPoItem;
      received: IncomingReceiptItem;
      quantity: Decimal;
      unitCost: Decimal | null;
    },
  ): Promise<PendingReceiptEntry> {
    const { poItem } = line;
    const locationId = await this.resolveFreeStockLocation(tx, {
      tenantId: params.tenantId,
      siteId: params.siteId,
      received: line.received,
      generalBinId: params.generalBinId,
    });
    return {
      poItemId: poItem.id,
      salesOrderItemId:
        poItem.sales_cancel_decision === null
          ? (poItem.sales_order_item_id ?? undefined)
          : undefined,
      entry: {
        itemId: poItem.catalog_item_id,
        locationId,
        quantity: line.quantity,
        type: TransactionType.PURCHASE_RECEIPT,
        referenceId: params.orderNumber,
        costBasis: line.unitCost,
      },
    };
  }

  private async incrementReceivedQuantity(
    tx: Prisma.TransactionClient,
    tenantId: string,
    poItem: ReceiptPoItem,
    validatedItem: ValidatedAggregatedReceiptItem,
  ): Promise<void> {
    const updateResult = await tx.purchaseOrderItem.updateMany({
      where: {
        id: poItem.id,
        tenant_id: tenantId,
        quantity_received: validatedItem.quantityReceived,
      },
      data: {
        quantity_received: { increment: validatedItem.quantity },
        ...overDeliveryData(validatedItem),
      },
    });

    if (updateResult.count === 0) {
      throw new ConflictException(
        `Purchase order item ${poItem.id} was updated concurrently. Please refresh and try again.`,
      );
    }
  }

  /**
   * Splits the received quantity off the order reservation into an open ON_HAND reservation at the bin, so the
   * order can pick it like any reserved stock. The original slice shrinks by it; an emptied slice is detached.
   */
  private async splitReservationToStock(
    tx: Prisma.TransactionClient,
    params: {
      tenantId: string;
      reservation: ReceiptReservation;
      quantity: Decimal;
      locationId: string;
    },
  ): Promise<{ id: string }> {
    const { reservation } = params;
    const remaining = new Decimal(reservation.quantity).sub(params.quantity);
    const received = new Decimal(reservation.quantity_received);
    const shrunk = await tx.partsReservation.updateMany({
      where: {
        tenant_id: params.tenantId,
        id: reservation.id,
        status: {
          in: [PartsReservationStatus.OPEN, PartsReservationStatus.ORDERED],
        },
        detached_at: null,
        quantity_received: received,
      },
      data: remaining.lte(0)
        ? {
            quantity: new Decimal(0),
            status: PartsReservationStatus.CANCELLED,
            detached_at: new Date(),
          }
        : {
            quantity: remaining,
            status: determineReceivedReservationStatus(remaining, received),
          },
    });
    if (shrunk.count !== 1) {
      throw new ConflictException(
        `Parts reservation ${reservation.id} changed during receipt. Please refresh and try again.`,
      );
    }
    return tx.partsReservation.create({
      data: {
        tenant_id: params.tenantId,
        workshop_task_line_item_id: reservation.workshop_task_line_item.id,
        quantity: params.quantity,
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
        location_id: params.locationId,
      },
      select: { id: true },
    });
  }

  /** AUT-4512: goods bought for a customer are set aside for that sales order before anyone else can take them. */
  private async reserveForCounterOrders(
    tx: Prisma.TransactionClient,
    scope: { tenantId: string; siteId: string },
    pending: PendingReceiptEntry[],
  ): Promise<void> {
    for (const row of pending) {
      if (!row.salesOrderItemId) continue;
      await this.salesPicks.reserveReceivedInTx(tx, scope, {
        salesOrderItemId: row.salesOrderItemId,
        catalogItemId: row.entry.itemId,
        quantity: new Decimal(row.entry.quantity),
        sourceLocationId: row.entry.locationId,
      });
    }
  }

  /** Reserves the booked quantity on the bin stock, so it is no free ATP for other jobs or sales. */
  private async reserveReceivedStock(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    pending: PendingReceiptEntry[],
  ): Promise<void> {
    for (const row of pending) {
      if (!row.reserveOnStock) continue;
      const stock = await tx.inventoryStock.findFirst({
        where: {
          tenant_id: tenantId,
          site_id: siteId,
          catalog_item_id: row.reserveOnStock.catalogItemId,
          location_id: row.reserveOnStock.locationId,
        },
        select: { id: true },
      });
      if (!stock) {
        throw new ConflictException(
          `No stock row for purchase order item ${row.poItemId} after receipt. Please refresh and try again.`,
        );
      }
      await this.atp.reserveOnHand(
        { stockId: stock.id, quantity: row.entry.quantity },
        tx,
      );
    }
  }

  private async stageReservation(
    tx: Prisma.TransactionClient,
    params: StageReservationParams,
  ): Promise<PartsReservationStatus> {
    // The reservation's own receipts: the order line also counts surplus that went to free stock (AUT-3292).
    const nextStatus = determineReceivedReservationStatus(
      params.reservation.quantity,
      new Decimal(params.reservation.quantity_received).add(params.quantity),
    );
    const data: Prisma.PartsReservationUncheckedUpdateManyInput = {
      quantity_received: { increment: params.quantity },
      quantity_staged: { increment: params.quantity },
      status: nextStatus,
      location_id: params.toteId,
    };
    const { unitCost, reservation, quantity } = params;
    if (unitCost !== null) {
      if (new Decimal(reservation.quantity_received).eq(0)) {
        data.tote_cost_basis = unitCost;
      } else if (reservation.tote_cost_basis != null) {
        data.tote_cost_basis = stagedToteCost(
          {
            quantity: reservation.quantity_staged,
            cost: reservation.tote_cost_basis,
          },
          quantity,
          unitCost,
        );
      }
    }

    const updateResult = await tx.partsReservation.updateMany({
      where: {
        tenant_id: params.tenantId,
        id: params.reservation.id,
        status: {
          in: [PartsReservationStatus.OPEN, PartsReservationStatus.ORDERED],
        },
        detached_at: null,
        quantity_received: new Decimal(params.reservation.quantity_received),
      },
      data,
    });

    if (updateResult.count !== 1) {
      throw new ConflictException(
        `Parts reservation ${params.reservation.id} changed during receipt. Please refresh and try again.`,
      );
    }
    return nextStatus;
  }

  /** A line whose whole quantity is in the tote or issued is "bereitgelegt", as after a pick (AUT-2760). */
  private async markLinesStaged(
    tx: Prisma.TransactionClient,
    tenantId: string,
    lineIds: string[],
  ): Promise<void> {
    if (lineIds.length === 0) {
      return;
    }
    // A line can be split over several reservations (stock and PO): it is staged only when all of them together
    // cover the line, as in the pick (`findFullyStagedLineIds`).
    const lines = await tx.workshopTaskLineItem.findMany({
      where: { tenant_id: tenantId, id: { in: lineIds } },
      select: {
        id: true,
        quantity: true,
        parts_reservations: {
          where: {
            tenant_id: tenantId,
            detached_at: null,
            status: { not: PartsReservationStatus.CANCELLED },
          },
          select: { quantity_staged: true, quantity_consumed: true },
        },
      },
    });
    const coveredIds = lines
      .filter((line) =>
        isLineQuantityCovered(line.quantity, line.parts_reservations),
      )
      .map((line) => line.id);
    if (coveredIds.length === 0) {
      return;
    }
    await tx.workshopTaskLineItem.updateMany({
      where: {
        tenant_id: tenantId,
        id: { in: coveredIds },
        type: WorkshopLineItemType.PART,
        part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      },
      data: { part_execution_status: WorkshopPartLineExecutionStatus.STAGED },
    });
  }

  private async resolveFreeStockLocation(
    tx: Prisma.TransactionClient,
    params: FreeStockLocationParams,
  ): Promise<string> {
    if (params.received.locationId) {
      const location = await tx.storageLocation.findFirst({
        where: {
          id: params.received.locationId,
          tenant_id: params.tenantId,
          site_id: params.siteId,
          deletedAt: null,
          type: LocationType.bin,
        },
        select: { id: true },
      });
      if (!location) {
        throw new UnprocessableEntityException({
          code: PURCHASE_ERROR_CODES.PURCHASE_RECEIPT_LOCATION_UNAVAILABLE,
          message:
            'Free-stock receipt location is not available in the active site.',
        });
      }
      return location.id;
    }

    return params.generalBinId;
  }

  private async incrementTaskVersions(
    tx: Prisma.TransactionClient,
    tenantId: string,
    taskIds: string[],
  ): Promise<void> {
    if (taskIds.length === 0) {
      return;
    }

    const versionUpdate = await tx.workshopTask.updateMany({
      where: { tenant_id: tenantId, id: { in: taskIds } },
      data: { line_items_version: { increment: 1 } },
    });
    if (versionUpdate.count !== taskIds.length) {
      throw new ConflictException(
        'Workshop task changed during receipt. Please refresh and try again.',
      );
    }
  }

  private async finalizePurchaseOrderStatus(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    orderId: string,
    currentStatus: PurchaseOrderStatus,
  ): Promise<PurchaseOrderWithItems> {
    // Every receipt touches the header: `updatedAt` rises and the realtime extension emits one PURCHASE_ORDER event
    // per receipt after commit (deduplicated within the transaction), also when the status stays (AUT-2508).
    // The write result names the site, so the event goes to the site room and shares its dedupe key with the status
    // update of the same receipt.
    await tx.purchaseOrder.update({
      where: { id: orderId },
      data: { updatedAt: new Date() },
      select: { id: true, site_id: true },
    });
    const updatedPO = await tx.purchaseOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      include: { items: PURCHASE_ORDER_ITEMS_ORDERED },
    });

    if (!updatedPO) {
      throw new NotFoundException('Failed to retrieve updated PO');
    }

    const newStatus = determinePostReceiptStatus(
      updatedPO.items,
      currentStatus,
    );

    if (newStatus === currentStatus) {
      return updatedPO;
    }

    await guardedStatusUpdate(bindStatusUpdateMany(tx.purchaseOrder), {
      id: orderId,
      tenantId,
      from: currentStatus,
      to: newStatus,
      conflictMessage:
        'Purchase order status changed concurrently. Please refresh and try again.',
    });

    const refreshedPO = await tx.purchaseOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      include: { items: PURCHASE_ORDER_ITEMS_ORDERED },
    });

    if (!refreshedPO) {
      throw new NotFoundException('Failed to retrieve refreshed PO');
    }

    return refreshedPO;
  }
}
