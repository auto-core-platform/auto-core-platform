import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  VehicleSaleStatus,
  VehicleStockStatus,
  VehiclePurchaseStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { AtpService } from '../inventory/atp.service.js';
import { LedgerService } from '../inventory/ledger.service.js';
import {
  internalOrderDecisionRequired,
  internalOrderOf,
  lockInternalOrderTasks,
  removeFromInternalOrder,
  type InternalOrderResolution,
} from './lines/vehicle-sale-internal-order.js';
import { findSaleLines } from './lines/vehicle-sale-line.store.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  assertPersistedSiteId,
  lockSitesAndAssertActive,
} from '../site/document-retarget.helpers.js';
import { AuditService } from '../audit/audit.service.js';
import { syncVehicleListingContentHashWhenStockCycleExists } from '../vehicle/listing/vehicle-listing-hash-sync.js';
import { VehicleSaleService } from './vehicle-sale.service.js';
import { SALE_STATE_CHANGED_MESSAGE } from './vehicle-sale.guards.js';
import { privatePartyId } from './financing/vehicle-sale-financing.rules.js';
import { findAuditActorId } from './vehicle-sale.audit.js';
import {
  deleteDraftTradeInPurchase,
  tradeInAuditSnapshot,
} from './vehicle-sale-trade-in.service.js';
import { VehicleSaleTradeInReturnService } from './vehicle-sale-trade-in-return.service.js';
import {
  reservationAuditParams,
  reservationColumns,
  reservationSnapshot,
} from './vehicle-reservation.js';
import {
  syncReservationDeposit,
  type PayBackMethod,
  type DepositResolution,
} from './vehicle-deposit.js';
import {
  DownPaymentCancellationService,
  type DownPaymentResolution,
} from '../credit-notes/down-payment-cancellation.service.js';

export const VEHICLE_SALE_NOT_DRAFT = 'VEHICLE_SALE_NOT_DRAFT';

type CancelScope = {
  tenantId: string;
  siteId: string;
  actorUserId: string | undefined;
};

type DraftSale = {
  id: string;
  vehicle_id: string;
  customer_id: string;
  trade_in_purchase_id: string | null;
  financing?: { driver_customer_id: string | null } | null;
};

/**
 * Cancels a DRAFT vehicle sale (AUT-4543). In one transaction the buyer's reservation ends and the
 * draft trade-in is removed. A stored contract PDF and open internal orders on the car stay; the sale's own
 * positions on such an order are removed there or kept on the car, as the user says (AUT-4551).
 * A held deposit needs the decision what happens to the money (AUT-4444), a paid down payment invoice too;
 * open down payment invoices are credited (AUT-4689).
 */
@Injectable()
export class VehicleSaleCancelService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly sales: VehicleSaleService,
    private readonly auditService: AuditService,
    private readonly requestContext: RequestContextService,
    private readonly atp: AtpService,
    private readonly ledger: LedgerService,
    private readonly downPayments: DownPaymentCancellationService,
    private readonly tradeInReturn: VehicleSaleTradeInReturnService,
  ) {}

  async cancel(
    id: string,
    reason: string,
    depositResolution?: DepositResolution,
    internalOrder?: InternalOrderResolution,
    paybackMethod?: PayBackMethod,
    downPaymentResolution?: DownPaymentResolution,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const sale = await this.findDraftSale(tenantId, id);
    const siteId = assertPersistedSiteId(
      sale.site_id,
      'Vehicle sale site ownership is required',
    );

    const done = await this.prisma.$transaction(async (tx) => {
      const lockedTaskIds =
        internalOrder === 'remove'
          ? await lockInternalOrderTasks(tx, tenantId, sale.id)
          : [];
      // Crediting a down payment takes the finance settings next. The weaker lock lets foreign key checks of
      // inserts pass that already hold them.
      await lockSitesAndAssertActive(
        tx,
        tenantId,
        [siteId],
        'FOR NO KEY UPDATE',
      );
      const actorUserId = await findAuditActorId(
        tx,
        this.tenantContext,
        tenantId,
      );
      const scope = { tenantId, siteId, actorUserId };
      // The sale row first, as at finalize: a save or an invoice cannot slip in between.
      await this.markCancelled(tx, scope, sale, reason);
      await this.letGoOfInternalOrder(
        tx,
        scope,
        sale,
        internalOrder,
        lockedTaskIds,
      );
      const tradeIn = await this.removeTradeIn(tx, scope, sale);
      await this.releaseReservation(tx, scope, sale, {
        resolution: depositResolution,
        paybackMethod,
      });
      const credited = await this.downPayments.creditOpenDownPayments(tx, {
        tenantId,
        source: { vehicle_sale_id: sale.id },
        resolution: downPaymentResolution,
        reason,
      });
      await this.auditService.recordTenantMutation(
        {
          entityType: 'VehicleSale',
          entityId: sale.id,
          action: AuditLogAction.UPDATE,
          actorUserId,
          source: this.requestContext.getSource() ?? 'API',
          before: {
            status: VehicleSaleStatus.DRAFT,
            trade_in: tradeIn.snapshot,
          },
          after: { status: VehicleSaleStatus.CANCELLED, trade_in: null },
          diff: { status: VehicleSaleStatus.CANCELLED, cancel_reason: reason },
        },
        tx,
      );
      return { credited, takeDownListing: tradeIn.takeDownListing };
    });
    await done.takeDownListing?.();
    await this.downPayments.requestPdfs(done.credited);

    return this.sales.findOne(id);
  }

  private async findDraftSale(tenantId: string, id: string) {
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const sale = await this.prisma.vehicleSale.findFirst({
      where: {
        id,
        tenant_id: tenantId,
        site_id: { in: authorizedSiteIds },
        vehicle: {
          is: { tenant_id: tenantId, site_id: { in: authorizedSiteIds } },
        },
      },
      include: { financing: true },
    });
    if (!sale) {
      throw new NotFoundException({
        code: 'VEHICLE_SALE_NOT_FOUND',
        message: `Vehicle sale ${id} not found`,
      });
    }
    if (sale.status !== VehicleSaleStatus.DRAFT) {
      throw new ConflictException({
        code: VEHICLE_SALE_NOT_DRAFT,
        message: 'Only a draft sale can be cancelled.',
      });
    }
    return sale;
  }

  private async markCancelled(
    tx: Prisma.TransactionClient,
    { tenantId, siteId }: CancelScope,
    sale: DraftSale,
    reason: string,
  ): Promise<void> {
    const cancelled = await tx.vehicleSale.updateMany({
      where: {
        id: sale.id,
        tenant_id: tenantId,
        site_id: siteId,
        status: VehicleSaleStatus.DRAFT,
        // Buyer and trade-in decide what is released, so they must still be the ones read.
        customer_id: sale.customer_id,
        trade_in_purchase_id: sale.trade_in_purchase_id,
      },
      data: {
        status: VehicleSaleStatus.CANCELLED,
        cancel_reason: reason,
        cancelled_at: new Date(),
        trade_in_purchase_id: null,
      },
    });
    if (cancelled.count !== 1) {
      throw new ConflictException({
        code: 'VEHICLE_SALE_STATE_CHANGED',
        message: SALE_STATE_CHANGED_MESSAGE,
      });
    }
  }

  private async letGoOfInternalOrder(
    tx: Prisma.TransactionClient,
    { tenantId, siteId }: CancelScope,
    sale: DraftSale,
    resolution: InternalOrderResolution | undefined,
    lockedTaskIds: readonly string[],
  ): Promise<void> {
    const lines = await findSaleLines(tx, tenantId, sale.id);
    const onOpenOrder = lines
      .map((line) => line.workshop_task_line_item)
      .filter((link) => internalOrderOf(link)?.open);
    if (onOpenOrder.length === 0) return;
    // Refusing rolls the whole cancellation back.
    if (!resolution) throw internalOrderDecisionRequired();
    if (resolution === 'keep') return;
    await removeFromInternalOrder(
      {
        tx,
        tenantId,
        siteId,
        lockedTaskIds,
        atp: this.atp,
        ledger: this.ledger,
      },
      onOpenOrder,
    );
  }

  /**
   * Returns what the removed trade-in was, for the audit log. One already booked in is taken out of stock
   * again (AUT-3586); the returned listing take-down runs after the commit.
   */
  private async removeTradeIn(
    tx: Prisma.TransactionClient,
    { tenantId, siteId }: CancelScope,
    sale: DraftSale,
  ): Promise<{
    snapshot: Record<string, unknown> | null;
    takeDownListing?: () => Promise<void>;
  }> {
    const id = sale.trade_in_purchase_id;
    if (!id) return { snapshot: null };
    const purchase = await tx.vehiclePurchase.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
    });
    const snapshot = purchase ? tradeInAuditSnapshot(purchase) : null;
    if (purchase?.status === VehiclePurchaseStatus.RECEIVED) {
      return {
        snapshot,
        takeDownListing: await this.tradeInReturn.undoIntakeTx(
          tx,
          sale.id,
          id,
          tenantId,
          siteId,
        ),
      };
    }
    await deleteDraftTradeInPurchase(tx, { id, tenantId, siteId });
    return { snapshot };
  }

  /** Ends the reservation for this buyer only; the journal keeps its deposit amount. */
  private async releaseReservation(
    tx: Prisma.TransactionClient,
    { tenantId, siteId, actorUserId }: CancelScope,
    sale: DraftSale,
    answer: {
      resolution: DepositResolution | undefined;
      paybackMethod: PayBackMethod | undefined;
    },
  ): Promise<void> {
    // A leasing sale's reservation is usually the driver's.
    const buyerIds = [...new Set([sale.customer_id, privatePartyId(sale)])];
    const reserved = await tx.vehicle.findFirst({
      where: {
        id: sale.vehicle_id,
        tenant_id: tenantId,
        reserved_for_customer_id: { in: buyerIds },
      },
    });
    if (!reserved) return;
    const data = {
      ...reservationColumns(null, {}, actorUserId, new Date()),
      reserved_for_customer_id: null,
      // A car in preparation keeps that status; only "reserved" goes back to "in stock".
      ...(reserved.stock_status === VehicleStockStatus.RESERVED
        ? { stock_status: VehicleStockStatus.IN_STOCK }
        : {}),
    };
    const released = await tx.vehicle.updateMany({
      where: {
        id: reserved.id,
        tenant_id: tenantId,
        reserved_for_customer_id: reserved.reserved_for_customer_id,
        stock_status: reserved.stock_status,
      },
      data,
    });
    if (released.count !== 1) {
      throw new ConflictException({
        code: 'VEHICLE_SALE_STATE_CHANGED',
        message: SALE_STATE_CHANGED_MESSAGE,
      });
    }
    // Refuses without a decision on a held deposit, which rolls the whole cancellation back.
    const depositResolution = await syncReservationDeposit(
      tx,
      { tenantId, siteId, vehicleId: reserved.id, actorUserId },
      { customerId: null, amount: null, ...answer },
    );
    await this.auditService.recordTenantMutation(
      reservationAuditParams(
        reserved.id,
        'RESERVATION_RELEASED',
        reservationSnapshot(reserved),
        reservationSnapshot({
          reserved_for_customer_id: null,
          reserved_until: null,
          reservation_note: null,
        }),
        actorUserId,
        reserved.reservation_note !== null,
        depositResolution,
      ),
      tx,
    );
    await syncVehicleListingContentHashWhenStockCycleExists(tx, {
      tenantId,
      siteId,
      vehicleId: reserved.id,
    });
  }
}
