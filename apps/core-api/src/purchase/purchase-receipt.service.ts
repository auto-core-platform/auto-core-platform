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
  type ReceiptDocumentInput,
} from './purchase-receipt-document.helpers.js';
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
  aggregateAndValidateReceiptItems,
  determinePostReceiptStatus,
  determineReceivedReservationStatus,
  isAllocatedReservation,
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
  quantity: Decimal;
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

function assertOverDeliveryAcceptable(
  item: ValidatedAggregatedReceiptItem,
  poItem: ReceiptPoItem,
): void {
  if (
    item.excess.gt(0) &&
    item.overDelivery === 'ACCEPT' &&
    poItem.parts_reservation
  ) {
    throw new ConflictException({
      code: PURCHASE_ERROR_CODES.PURCHASE_RECEIPT_ACCEPT_RESERVED,
      message:
        'Cannot raise the quantity of a purchase order item linked to a parts reservation. Return the excess instead.',
    });
  }
}

function reservationOrder(reservation: ReceiptReservation) {
  return reservation.workshop_task_line_item.workshop_task.workshop_order;
}

/** The document lines, one per posted ledger row, the over-delivery on the item's first one (AUT-3287). */
function receiptDocumentLines(
  validatedItems: ValidatedAggregatedReceiptItem[],
  pending: PendingReceiptEntry[],
  ledgerRowIds: string[],
) {
  return validatedItems.flatMap((item) =>
    pending
      .map((p, index) => ({ ...p, ledgerRowId: ledgerRowIds[index] }))
      .filter((p) => p.poItemId === item.poItem.id)
      .map((p, position) => ({
        poItemId: item.poItem.id,
        quantity: new Decimal(p.entry.quantity),
        ledgerTransactionId: p.ledgerRowId,
        ...(position === 0 && {
          overAccepted:
            item.overDelivery === 'ACCEPT' ? item.excess : undefined,
          rejected: item.overDelivery === 'REJECT' ? item.excess : undefined,
        }),
      })),
  );
}

/** How much of a received quantity the job still waits for. */
function jobShare(
  reservation: ReceiptReservation | null,
  received: Decimal,
): Decimal {
  if (!isAllocatedReservation(reservation)) return new Decimal(0);
  const outstanding = new Decimal(reservation.quantity).sub(
    reservation.quantity_received,
  );
  return Decimal.max(Decimal.min(received, outstanding), 0);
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
          content: { items: receivedItems, warehouseRootId, document },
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
  ): Promise<ReceiptResult> {
    assertReceiptInput(receivedItems.length, document?.receivedOn);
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
      validatedItems.map((item) => poItemById.get(item.poItem.id)),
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
    if (document) {
      await createReceiptDocument(tx, {
        tenantId,
        orderId,
        document,
        lines: receiptDocumentLines(validatedItems, pending, ledgerRowIds),
      });
    }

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
        quantity: new Decimal(p.entry.quantity),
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
      // Nothing left to deliver to the job: no tote is claimed for surplus.
      if (jobShare(reservation, new Decimal(reservation.quantity)).lte(0)) {
        continue;
      }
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

      assertOverDeliveryAcceptable(validatedItem, poItem);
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
      // A raised line brings more than the job asked for: the surplus is free stock (AUT-3293).
      const forJob = jobShare(reservation, validatedItem.quantity);
      if (forJob.gt(0)) {
        const booked = await this.bookForJob(tx, params, {
          poItem,
          reservation: reservation!,
          quantity: forJob,
          cost,
        });
        pending.push(booked.entry);
        affectedTaskIds.add(booked.taskId);
        if (booked.stagedLineId) stagedLineIds.add(booked.stagedLineId);
      }
      const surplus = validatedItem.quantity.sub(forJob);
      if (surplus.gt(0)) {
        pending.push(
          await this.bookFreeStock(tx, params, {
            poItem,
            validatedItem,
            quantity: surplus,
            cost,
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

  /** The job's part of a receipt: into its tote, or onto the bin as its ON_HAND reservation (AUT-2759). */
  private async bookForJob(
    tx: Prisma.TransactionClient,
    params: ApplyReceiptItemsParams,
    booking: {
      poItem: ReceiptPoItem;
      reservation: ReceiptReservation;
      quantity: Decimal;
      cost: Decimal | null;
    },
  ): Promise<{
    entry: PendingReceiptEntry;
    taskId: string;
    stagedLineId?: string;
  }> {
    const { poItem, reservation, quantity, cost } = booking;
    const order = reservationOrder(reservation);
    const toteId =
      order.staging_location_id ?? params.assignedTotes.get(order.id);
    const taskId = reservation.workshop_task_line_item.workshop_task_id;
    const posting = {
      itemId: poItem.catalog_item_id,
      quantity,
      type: TransactionType.PURCHASE_RECEIPT,
      referenceId: params.orderNumber,
      costBasis: cost,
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
        taskId,
        entry: {
          poItemId: poItem.id,
          entry: {
            ...posting,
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
      unitCost: cost,
      toteId,
    });
    return {
      taskId,
      stagedLineId:
        nextStatus === PartsReservationStatus.STAGED
          ? reservation.workshop_task_line_item.id
          : undefined,
      entry: {
        poItemId: poItem.id,
        entry: {
          ...posting,
          locationId: toteId,
          partsReservationId: reservation.id,
        },
      },
    };
  }

  /** What no job waits for: warehouse stock, set aside for a counter order if the line has one. */
  private async bookFreeStock(
    tx: Prisma.TransactionClient,
    params: ApplyReceiptItemsParams,
    booking: {
      poItem: ReceiptPoItem;
      validatedItem: ValidatedAggregatedReceiptItem;
      quantity: Decimal;
      cost: Decimal | null;
    },
  ): Promise<PendingReceiptEntry> {
    const { poItem, validatedItem, quantity, cost } = booking;
    const locationId = await this.resolveFreeStockLocation(tx, {
      tenantId: params.tenantId,
      siteId: params.siteId,
      received: validatedItem.received,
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
        quantity,
        type: TransactionType.PURCHASE_RECEIPT,
        referenceId: params.orderNumber,
        costBasis: cost,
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
