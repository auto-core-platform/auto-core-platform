import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { removePurchasePickerl } from './vehicle-purchase.pickerl.js';
import {
  AuditLogAction,
  Prisma,
  VehicleAcquisitionKind,
  VehicleInventoryRole,
  VehicleLedgerEntryType,
  VehiclePurchaseStatus,
  VehicleRecordSource,
  VehicleSaleStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  assertPersistedSiteId,
  lockSitesBeforeFinanceSettings,
} from '../site/document-retarget.helpers.js';
import { AuditService } from '../audit/audit.service.js';
import { FinanceService } from '../finance/finance.service.js';
import {
  type FiscalPeriodClosedCode,
  readFiscalPeriodClosed,
} from '../finance/fiscal-lock.helpers.js';
import {
  partyWriteContext,
  setOwnerInTx,
} from '../vehicle/vehicle-party.writer.js';
import {
  normalizePlate,
  withPlateNormalized,
} from '../vehicle/vehicle-plate.util.js';
import {
  VEHICLE_IDENTITY_RESET,
  normalizeVehicleIdentityValue,
} from '../vehicle/vehicle-identity.util.js';
import { deactivateVehicleListingsOnSale } from '../vehicle/listing/vehicle-listing-sale-deactivate.js';
import { Autoscout24DmsListingPushService } from '../vehicle/listing-export/autoscout24-dms/autoscout24-dms-listing-push.service.js';
import { VehicleLedgerService } from './vehicle-ledger.service.js';
import { findAuditActorId } from './vehicle-sale.audit.js';
import {
  VEHICLE_PURCHASE_REVERSAL_BLOCKED,
  findPurchaseReversalBlock,
  findStockCycleBlock,
  type VehiclePurchaseReversalRuleCode,
} from './vehicle-purchase.reversal.js';
import { withoutReversed } from './vehicle-ledger-reversed.js';
import { revertPurchaseNova } from './nova-status/vehicle-nova-status.helpers.js';
import { postCostCounterEntries } from './vehicle-purchase-cost-reversal.js';
import {
  bankPaidException,
  findBankPayment,
} from './loan/vehicle-bank-payment.queries.js';
import { isOnPostedBill } from './payables/vehicle-payable.queries.js';
import type { VehiclePurchaseReversalStatusDto } from './dto/vehicle-purchase-reversal-status.dto.js';

const BLOCKED_MESSAGES: Record<VehiclePurchaseReversalRuleCode, string> = {
  VEHICLE_PURCHASE_REVERSAL_NOT_RECEIVED:
    'Only a received vehicle purchase can be cancelled.',
  VEHICLE_PURCHASE_REVERSAL_TRADE_IN:
    'A trade-in purchase belongs to its vehicle sale.',
  VEHICLE_PURCHASE_REVERSAL_VEHICLE_SOLD:
    'The vehicle was sold or has left stock.',
  VEHICLE_PURCHASE_REVERSAL_IN_PREP:
    'Finish the stock preparation of the vehicle first.',
  VEHICLE_PURCHASE_REVERSAL_RESERVED: 'Release the reservation first.',
  VEHICLE_PURCHASE_REVERSAL_WORKSHOP_COST:
    'Workshop costs were booked on the vehicle.',
  VEHICLE_PURCHASE_REVERSAL_MOVED: 'The vehicle was moved.',
  VEHICLE_PURCHASE_REVERSAL_BANK_PAID: 'The bank was already paid.',
  VEHICLE_PURCHASE_REVERSAL_SUPPLIER_BILL:
    'A posted supplier bill names this purchase. Cancel the bill first.',
};

type Db = Prisma.TransactionClient | PrismaService;
type LoadedPurchase = Prisma.VehiclePurchaseGetPayload<{
  include: { vehicle: true };
}>;

/** Its receipt date lies before the migration, so no period check applies to it (AUT-4384). */
function isOpeningBalance(purchase: LoadedPurchase): boolean {
  return purchase.acquisition_kind === VehicleAcquisitionKind.OPENING_BALANCE;
}

/** Cancels a received purchase with a counter booking and takes the vehicle out of stock (AUT-3576). */
@Injectable()
export class VehiclePurchaseReversalService {
  private readonly prisma: PrismaService;
  private readonly tenantContext: TenantContextService;
  private readonly siteContext: SiteContextService;
  private readonly ledger: VehicleLedgerService;
  private readonly finance: FinanceService;
  private readonly auditService: AuditService;
  private readonly requestContext: RequestContextService;
  private readonly autoscout24DmsPush: Autoscout24DmsListingPushService;

  // Fields are assigned in the body: cohesion analysis counts parameter-property constructors separately.
  constructor(
    prisma: PrismaService,
    tenantContext: TenantContextService,
    siteContext: SiteContextService,
    ledger: VehicleLedgerService,
    finance: FinanceService,
    auditService: AuditService,
    requestContext: RequestContextService,
    autoscout24DmsPush: Autoscout24DmsListingPushService,
  ) {
    this.prisma = prisma;
    this.tenantContext = tenantContext;
    this.siteContext = siteContext;
    this.ledger = ledger;
    this.finance = finance;
    this.auditService = auditService;
    this.requestContext = requestContext;
    this.autoscout24DmsPush = autoscout24DmsPush;
  }

  async getStatus(id: string): Promise<VehiclePurchaseReversalStatusDto> {
    const { tenantId, siteId } = await this.scope();
    const purchase = await this.load(this.prisma, id, tenantId, siteId);
    const blockedCode =
      (await this.findRuleBlock(this.prisma, purchase, tenantId)) ??
      (await this.findPeriodBlock(purchase));
    return {
      purchaseId: purchase.id,
      status: purchase.status,
      eligible: blockedCode === null,
      blockedCode,
      ...(blockedCode === VEHICLE_PURCHASE_REVERSAL_BLOCKED.bankPaid
        ? {
            bankPayment: await findBankPayment(this.prisma, tenantId, id),
          }
        : {}),
    };
  }

  async reverse(
    id: string,
    reason: string,
  ): Promise<VehiclePurchaseReversalStatusDto> {
    const { tenantId, siteId } = await this.scope();
    const { plateNotRestored, ...stockCycle } = await this.prisma.$transaction(
      async (tx) => {
        const found = await this.load(tx, id, tenantId, siteId);
        const persistedSiteId = assertPersistedSiteId(
          found.site_id,
          'Vehicle purchase site ownership is required',
        );
        await lockSitesBeforeFinanceSettings(tx, tenantId, [persistedSiteId]);
        const purchase = await this.load(tx, id, tenantId, siteId);
        const blocked = await this.findRuleBlock(tx, purchase, tenantId);
        if (blocked === VEHICLE_PURCHASE_REVERSAL_BLOCKED.bankPaid) {
          throw bankPaidException(
            blocked,
            (await findBankPayment(tx, tenantId, id))!,
          );
        }
        if (blocked) {
          throw blockedException(blocked);
        }
        // Throws when the period is closed; the counter booking itself is checked again by the ledger.
        if (!isOpeningBalance(purchase)) {
          await this.finance.validateTransactionDate(purchase.received_at!, tx);
        }
        return {
          siteId: persistedSiteId,
          vehicleId: purchase.vehicle!.id,
          plateNotRestored: await this.applyReversal(
            tx,
            purchase,
            tenantId,
            persistedSiteId,
            reason,
          ),
        };
      },
    );
    await this.deactivateListing(tenantId, id, stockCycle);
    const status = await this.getStatus(id);
    return plateNotRestored ? { ...status, plateNotRestored } : status;
  }

  /**
   * AUT-4418: why the car of a trade-in purchase cannot go back to the customer, or null. A purchase
   * not yet received has no stock data, so nothing blocks it.
   */
  async findTradeInReturnBlock(
    db: Db,
    purchase: LoadedPurchase,
    tenantId: string,
  ): Promise<VehiclePurchaseReversalRuleCode | FiscalPeriodClosedCode | null> {
    if (purchase.status === VehiclePurchaseStatus.DRAFT) return null;
    if (purchase.status !== VehiclePurchaseStatus.RECEIVED) {
      return VEHICLE_PURCHASE_REVERSAL_BLOCKED.notReceived;
    }
    const salesSinceReceipt = await this.countSalesSinceReceipt(
      db,
      purchase,
      tenantId,
    );
    return (
      findStockCycleBlock({
        received_at: purchase.received_at,
        vehicle: purchase.vehicle,
        salesSinceReceipt,
      }) ??
      (await this.findBankBlock(db, purchase, tenantId)) ??
      (await this.findPeriodBlock(purchase))
    );
  }

  /**
   * AUT-4418: cancels a trade-in purchase inside the sale take-back. Returns the stock cycle whose
   * marketplace listing must be deactivated after the commit, or null for a purchase never received.
   */
  async cancelTradeInTx(
    tx: Prisma.TransactionClient,
    purchase: LoadedPurchase,
    tenantId: string,
    reason: string,
  ): Promise<{ siteId: string; vehicleId: string } | null> {
    const siteId = assertPersistedSiteId(
      purchase.site_id,
      'Vehicle purchase site ownership is required',
    );
    if (purchase.status === VehiclePurchaseStatus.DRAFT) {
      await this.cancelDraft(tx, purchase, tenantId, siteId, reason);
      return null;
    }
    // The receipt period must be open, as for a direct purchase.
    await this.finance.validateTransactionDate(purchase.received_at!, tx);
    // The customer who traded the car in owns it again, also when the intake knew no earlier owner.
    await this.applyReversal(
      tx,
      {
        ...purchase,
        previous_owner_customer_id:
          purchase.previous_owner_customer_id ?? purchase.customer_id,
      },
      tenantId,
      siteId,
      reason,
    );
    return { siteId, vehicleId: purchase.vehicle!.id };
  }

  /** After the commit of a cancelled trade-in: takes its listing off the marketplace. */
  async deactivateListing(
    tenantId: string,
    purchaseId: string,
    stockCycle: { siteId: string; vehicleId: string },
  ): Promise<void> {
    await this.autoscout24DmsPush
      .deactivateAfterVehicleSale({
        tenantId,
        siteId: stockCycle.siteId,
        vehicleId: stockCycle.vehicleId,
        stockPurchaseId: purchaseId,
      })
      .catch(() => undefined);
  }

  private async cancelDraft(
    tx: Prisma.TransactionClient,
    purchase: LoadedPurchase,
    tenantId: string,
    siteId: string,
    reason: string,
  ): Promise<void> {
    const guarded = await tx.vehiclePurchase.updateMany({
      where: {
        id: purchase.id,
        tenant_id: tenantId,
        site_id: siteId,
        status: VehiclePurchaseStatus.DRAFT,
      },
      data: { status: VehiclePurchaseStatus.CANCELLED },
    });
    if (guarded.count === 0) {
      throw blockedException(VEHICLE_PURCHASE_REVERSAL_BLOCKED.notReceived);
    }
    await this.auditService.recordTenantMutation(
      {
        entityType: 'VehiclePurchase',
        entityId: purchase.id,
        action: AuditLogAction.UPDATE,
        actorUserId: await findAuditActorId(tx, this.tenantContext, tenantId),
        source: this.requestContext.getSource() ?? 'API',
        before: { status: VehiclePurchaseStatus.DRAFT },
        after: { status: VehiclePurchaseStatus.CANCELLED, reason },
        diff: { status: VehiclePurchaseStatus.CANCELLED },
      },
      tx,
    );
  }

  private async scope() {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    return { tenantId, siteId };
  }

  private async load(
    db: Db,
    id: string,
    tenantId: string,
    siteId: string,
  ): Promise<LoadedPurchase> {
    const purchase = await db.vehiclePurchase.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
      include: { vehicle: true },
    });
    if (!purchase) {
      throw new NotFoundException({
        code: 'VEHICLE_PURCHASE_NOT_FOUND',
        message: `Vehicle purchase ${id} not found`,
      });
    }
    return purchase;
  }

  private async findRuleBlock(
    db: Db,
    purchase: LoadedPurchase,
    tenantId: string,
  ): Promise<VehiclePurchaseReversalRuleCode | null> {
    const salesSinceReceipt = await this.countSalesSinceReceipt(
      db,
      purchase,
      tenantId,
    );
    const block = findPurchaseReversalBlock({
      opening: isOpeningBalance(purchase)
        ? await this.openingFacts(db, purchase, tenantId)
        : undefined,
      status: purchase.status,
      acquisition_kind: purchase.acquisition_kind,
      received_at: purchase.received_at,
      vehicle: purchase.vehicle,
      salesSinceReceipt,
    });
    return (
      block ??
      (await this.findBankBlock(db, purchase, tenantId)) ??
      ((await isOnPostedBill(db, tenantId, purchase.id))
        ? VEHICLE_PURCHASE_REVERSAL_BLOCKED.supplierBill
        : null)
    );
  }

  /** AUT-4601: the bank was paid for this car, so the payment has to come back first. */
  private async findBankBlock(
    db: Db,
    purchase: LoadedPurchase,
    tenantId: string,
  ) {
    return (await findBankPayment(db, tenantId, purchase.id))
      ? VEHICLE_PURCHASE_REVERSAL_BLOCKED.bankPaid
      : null;
  }

  private async countSalesSinceReceipt(
    db: Db,
    purchase: LoadedPurchase,
    tenantId: string,
  ): Promise<number> {
    // A moved vehicle can have been sold at another of the caller's sites.
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const vehicleId = purchase.vehicle_id ?? '';
    return db.vehicleSale.count({
      where: {
        tenant_id: tenantId,
        site_id: { in: siteIds },
        vehicle_id: vehicleId,
        status: {
          in: [VehicleSaleStatus.INVOICED, VehicleSaleStatus.REVERSED],
        },
        createdAt: {
          gte: isOpeningBalance(purchase)
            ? purchase.createdAt
            : (purchase.received_at ?? purchase.createdAt),
        },
      },
    });
  }

  private async openingFacts(
    db: Db,
    purchase: LoadedPurchase,
    tenantId: string,
  ) {
    const workshopCosts = await db.vehicleLedgerEntry.count({
      where: {
        tenant_id: tenantId,
        vehicle_id: purchase.vehicle_id ?? '',
        entry_type: VehicleLedgerEntryType.WORKSHOP_COST,
        createdAt: { gte: purchase.createdAt },
      },
    });
    const moved =
      purchase.vehicle?.site_id !== purchase.site_id ||
      purchase.vehicle?.location_id !== purchase.location_id;
    return { workshopCosts, moved };
  }

  private async findPeriodBlock(
    purchase: LoadedPurchase,
  ): Promise<FiscalPeriodClosedCode | null> {
    try {
      if (!isOpeningBalance(purchase)) {
        await this.finance.validateTransactionDate(purchase.received_at!);
      }
      await this.finance.validateTransactionDate(new Date());
      return null;
    } catch (error) {
      const closed = readFiscalPeriodClosed(error);
      if (closed) return closed.code;
      throw error;
    }
  }

  private async applyReversal(
    tx: Prisma.TransactionClient,
    purchase: LoadedPurchase,
    tenantId: string,
    siteId: string,
    reason: string,
  ): Promise<string | null> {
    const vehicle = purchase.vehicle!;
    const guarded = await tx.vehiclePurchase.updateMany({
      where: {
        id: purchase.id,
        tenant_id: tenantId,
        site_id: siteId,
        status: VehiclePurchaseStatus.RECEIVED,
      },
      data: {
        status: VehiclePurchaseStatus.CANCELLED,
        payable_cancelled_at: new Date(),
      },
    });
    if (guarded.count === 0) {
      throw blockedException(VEHICLE_PURCHASE_REVERSAL_BLOCKED.notReceived);
    }
    // Before the vehicle leaves stock: the listing lookup needs its lot.
    await deactivateVehicleListingsOnSale(tx, {
      tenantId,
      siteId,
      vehicleId: vehicle.id,
      stockPurchaseId: purchase.id,
    });
    if (purchase.contained_nova_amount != null) {
      await revertPurchaseNova({
        tx,
        tenantId,
        siteId,
        vehicleId: vehicle.id,
        purchaseId: purchase.id,
        userId: await findAuditActorId(tx, this.tenantContext, tenantId),
      });
    }
    if (purchase.pickerl_valid_until) {
      await removePurchasePickerl({ tx, tenantId, purchaseId: purchase.id });
    }
    const plate = await planPlateRestore(tx, tenantId, purchase);
    const removed = await tx.vehicle.updateMany({
      where: {
        id: vehicle.id,
        tenant_id: tenantId,
        inventory_role: vehicle.inventory_role,
        stock_status: vehicle.stock_status,
      },
      data: withPlateNormalized({
        inventory_role: VehicleInventoryRole.CUSTOMER,
        stock_status: null,
        stock_received_at: null,
        stock_cost_basis: null,
        tax_scheme: null,
        location_id: null,
        ...plate?.data,
      }),
    });
    if (removed.count === 0) {
      throw blockedException(VEHICLE_PURCHASE_REVERSAL_BLOCKED.vehicleSold);
    }
    await this.restoreOwner(
      tx,
      tenantId,
      vehicle.id,
      purchase.previous_owner_customer_id,
    );
    if (isOpeningBalance(purchase)) {
      await this.postOpeningCounterEntries(tx, tenantId, purchase, reason);
      // AUT-4528: cost booked in ACP on the imported car carries no purchase.
      await postCostCounterEntries(tx, this.ledger, {
        tenantId,
        vehicleId: vehicle.id,
        bookedSince: purchase.createdAt,
        reason,
      });
    } else {
      await this.postCounterEntry(tx, tenantId, purchase, reason);
    }
    await this.auditService.recordTenantMutation(
      {
        entityType: 'VehiclePurchase',
        entityId: purchase.id,
        action: AuditLogAction.UPDATE,
        actorUserId: await findAuditActorId(tx, this.tenantContext, tenantId),
        source: this.requestContext.getSource() ?? 'API',
        before: {
          status: VehiclePurchaseStatus.RECEIVED,
          plate: vehicle.plate,
        },
        after: {
          status: VehiclePurchaseStatus.CANCELLED,
          reason,
          plate: plate?.data.plate,
        },
        diff: { status: VehiclePurchaseStatus.CANCELLED },
      },
      tx,
    );
    return plate?.taken ?? null;
  }

  /** The purchase row and every imported cost row, each by its own counter booking. */
  private async postOpeningCounterEntries(
    tx: Prisma.TransactionClient,
    tenantId: string,
    purchase: LoadedPurchase,
    reason: string,
  ): Promise<void> {
    const originals = await tx.vehicleLedgerEntry.findMany({
      where: {
        tenant_id: tenantId,
        vehicle_purchase_id: purchase.id,
        reversal_of_id: null,
      },
      select: { id: true, amount: true, entry_type: true },
    });
    for (const original of await withoutReversed(tx, tenantId, originals)) {
      await this.ledger.append(
        {
          vehicleId: purchase.vehicle!.id,
          entryType: original.entry_type,
          amount: original.amount.negated(),
          vehiclePurchaseId: purchase.id,
          reversalOfId: original.id,
          notes: reason,
          createdAt: purchase.createdAt,
        },
        tx,
      );
    }
  }

  /** The owner the stock intake cleared gets the vehicle back; otherwise it has none. */
  private async restoreOwner(
    tx: Prisma.TransactionClient,
    tenantId: string,
    vehicleId: string,
    previousOwnerId: string | null,
  ): Promise<void> {
    // The customer can have been deleted since the intake.
    const customer = previousOwnerId
      ? await tx.customer.findFirst({
          where: { id: previousOwnerId, tenant_id: tenantId },
          select: { id: true },
        })
      : null;
    await setOwnerInTx(
      tx,
      partyWriteContext(tenantId),
      vehicleId,
      customer?.id ?? null,
      VehicleRecordSource.MANUAL,
    );
  }

  private async postCounterEntry(
    tx: Prisma.TransactionClient,
    tenantId: string,
    purchase: LoadedPurchase,
    reason: string,
  ): Promise<void> {
    const rows = await tx.vehicleLedgerEntry.findMany({
      where: {
        tenant_id: tenantId,
        vehicle_purchase_id: purchase.id,
        entry_type: VehicleLedgerEntryType.PURCHASE,
        reversal_of_id: null,
      },
      select: { id: true, amount: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    const original = rows.at(0);
    // Value corrections (AUT-4602) sit on the same purchase: the counter row takes their sum back.
    const booked = rows.length
      ? rows.reduce((sum, row) => sum.add(row.amount), new Prisma.Decimal(0))
      : purchase.purchase_price;
    await this.ledger.append(
      {
        vehicleId: purchase.vehicle!.id,
        entryType: VehicleLedgerEntryType.PURCHASE,
        amount: booked.negated(),
        vehiclePurchaseId: purchase.id,
        reversalOfId: original?.id,
        notes: reason,
      },
      tx,
    );
    await this.reverseBillDifference(tx, tenantId, purchase, reason);
    await postCostCounterEntries(tx, this.ledger, {
      tenantId,
      vehicleId: purchase.vehicle!.id,
      bookedSince: original?.createdAt ?? purchase.received_at!,
      reason,
    });
  }

  /**
   * The booked difference of the supplier bill (AUT-4605) and the trade-in excess (AUT-4240, the only
   * ADJUSTMENT on a purchase) go back with the purchase.
   */
  private async reverseBillDifference(
    tx: Prisma.TransactionClient,
    tenantId: string,
    purchase: LoadedPurchase,
    reason: string,
  ): Promise<void> {
    const corrections = await tx.vehicleLedgerEntry.findMany({
      where: {
        tenant_id: tenantId,
        vehicle_purchase_id: purchase.id,
        entry_type: {
          in: [
            VehicleLedgerEntryType.PURCHASE_CORRECTION,
            VehicleLedgerEntryType.ADJUSTMENT,
          ],
        },
        reversal_of_id: null,
        // AUT-4881: a supplier bill takes its own difference back when it is cancelled.
        purchase_invoice_id: null,
      },
      select: { id: true, amount: true, entry_type: true },
    });
    for (const correction of await withoutReversed(tx, tenantId, corrections)) {
      await this.ledger.append(
        {
          vehicleId: purchase.vehicle!.id,
          entryType: correction.entry_type,
          amount: correction.amount.negated(),
          vehiclePurchaseId: purchase.id,
          reversalOfId: correction.id,
          notes: reason,
        },
        tx,
      );
    }
  }
}

/**
 * The plate from before the receipt comes back, unless another car carries it by now: that car keeps it,
 * this one stays without and the plate is reported (AUT-4446). A car first recorded by the purchase had none.
 */
async function planPlateRestore(
  tx: Prisma.TransactionClient,
  tenantId: string,
  purchase: LoadedPurchase,
) {
  // The opening import did not write the plate; the car keeps the one of vehicles.csv.
  if (isOpeningBalance(purchase)) return null;
  const vehicle = purchase.vehicle!;
  const previousPlate = purchase.previous_plate;
  const normalized = normalizePlate(previousPlate);
  const holder = normalized
    ? await tx.vehicle.findFirst({
        where: {
          tenant_id: tenantId,
          id: { not: vehicle.id },
          plate_normalized: normalized,
        },
        select: { id: true },
      })
    : null;
  const plate = holder ? null : previousPlate;
  // A changed plate resets the identity derived from it, as every plate change does.
  const changed =
    normalizeVehicleIdentityValue(vehicle.plate) !==
    normalizeVehicleIdentityValue(plate);
  return {
    taken: holder ? previousPlate : null,
    data: {
      plate,
      ...(changed
        ? { ...VEHICLE_IDENTITY_RESET, identity_resolution_token: null }
        : {}),
    },
  };
}

function blockedException(
  code: VehiclePurchaseReversalRuleCode,
): ConflictException {
  return new ConflictException({ code, message: BLOCKED_MESSAGES[code] });
}
