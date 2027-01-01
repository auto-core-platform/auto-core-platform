import {
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { splitTradeInValue } from '../trade-in-actual-value.js';
import {
  AuditLogAction,
  Prisma,
  VehicleInventoryRole,
  VehicleLedgerEntryType,
  VehiclePurchaseStatus,
  VehicleSaleStatus,
  VehicleTradeInRevaluationKind,
  VehicleTradeInRevaluationStatus,
} from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import { PdfStorage } from '../../common/pdf/pdf-storage.js';
import { RequestContextService } from '../../common/services/request-context.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { FinanceService } from '../../finance/finance.service.js';
import { lockFinanceSettings } from '../../finance/fiscal-lock.helpers.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  assertPersistedSiteId,
  lockSitesBeforeFinanceSettings,
} from '../../site/document-retarget.helpers.js';
import {
  bankPaidException,
  findBankPayment,
} from '../loan/vehicle-bank-payment.queries.js';
import { invoiceCredit } from '../loan/vehicle-loan.split.js';
import { findAuditActorId } from '../vehicle-sale.audit.js';
import { VehicleLedgerService } from '../vehicle-ledger.service.js';
import { VehiclePurchaseReversalService } from '../vehicle-purchase-reversal.service.js';
import {
  checkUpload,
  storeUpload,
  type StoredFile,
  type UploadedDocument,
} from './trade-in-revaluation.files.js';
import {
  blockedError,
  staleError,
  TRADE_IN_REVALUATION_ERRORS,
} from './trade-in-revaluation.helpers.js';
import { replaceTradeInPayment } from './trade-in-revaluation.money.js';
import {
  loadTradeInSale,
  valueBlock,
  type SaleScope,
  type TradeInSaleState,
} from './trade-in-revaluation.query.js';
import { TradeInRevaluationService } from './trade-in-revaluation.service.js';

type Tx = Prisma.TransactionClient;
type Purchase = NonNullable<TradeInSaleState['purchase']>;
type Target = TradeInSaleState & { purchase: Purchase };

const REMOVAL_REASON = 'Trade-in taken out, no agreement (AUT-4602)';

/**
 * AUT-4602: books an agreed value, or takes the trade-in out of an invoiced sale when there is no
 * agreement. The invoice and its VAT stay as issued: only the trade-in part payment gets counter entries.
 */
@Injectable()
export class TradeInRevaluationApplyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly purchases: VehiclePurchaseReversalService,
    private readonly ledger: VehicleLedgerService,
    private readonly finance: FinanceService,
    private readonly storage: PdfStorage,
    private readonly auditService: AuditService,
    private readonly requestContext: RequestContextService,
    private readonly revaluations: TradeInRevaluationService,
  ) {}

  /** The customer's signature turns a proposal into the new value. */
  async sign(saleId: string, revaluationId: string, file: UploadedDocument) {
    if (!file?.buffer?.length) {
      throw new UnprocessableEntityException({
        code: TRADE_IN_REVALUATION_ERRORS.SIGNATURE_REQUIRED,
        message: 'The new value needs the signature of the customer.',
      });
    }
    const scope = await this.revaluations.scope();
    const upload = checkUpload(file, true);
    const signature = await storeUpload(this.storage, upload, {
      tenantId: scope.tenantId,
      saleId,
    });
    await this.inLockedSale(scope, saleId, async (tx, target) => {
      await this.applySigned(tx, scope, target, revaluationId, signature);
    });
    return this.revaluations.getState(saleId);
  }

  /** No agreement after the invoice: the trade-in leaves the sale and the full amount is owed. */
  async takeOut(saleId: string, reason: string) {
    const scope = await this.revaluations.scope();
    let afterCommit = async () => {};
    await this.inLockedSale(scope, saleId, async (tx, target) => {
      afterCommit = await this.removeFromInvoiced(tx, scope, target, reason);
    });
    await afterCommit();
    return this.revaluations.getState(saleId);
  }

  private async inLockedSale(
    scope: SaleScope,
    saleId: string,
    work: (tx: Tx, target: Target) => Promise<void>,
  ): Promise<void> {
    const found = await loadTradeInSale(this.prisma, scope, saleId);
    const siteId = assertPersistedSiteId(
      found.sale.site_id,
      'Vehicle sale site ownership is required',
    );
    await this.prisma.$transaction(async (tx) => {
      await lockSitesBeforeFinanceSettings(tx, scope.tenantId, [siteId]);
      // Before the documents: the check of the receipt day takes this lock, too (AUT-4900).
      await lockFinanceSettings(tx, scope.tenantId);
      // Lock the sale row, the order finalize and the take-back use.
      await tx.vehicleSale.updateMany({
        where: { id: saleId, tenant_id: scope.tenantId },
        data: { trade_in_purchase_id: found.sale.trade_in_purchase_id },
      });
      const state = await loadTradeInSale(tx, scope, saleId);
      const blocked = await valueBlock(
        tx,
        this.purchases,
        scope.tenantId,
        state,
      );
      const { purchase } = state;
      if (blocked || !purchase) {
        throw blockedError(blocked ?? 'VEHICLE_TRADE_IN_VALUE_NOT_CHANGEABLE');
      }
      await work(tx, { sale: state.sale, purchase });
    });
  }

  private async applySigned(
    tx: Tx,
    scope: SaleScope,
    { sale, purchase }: Target,
    revaluationId: string,
    signature: StoredFile,
  ): Promise<void> {
    const proposal = await tx.vehicleTradeInRevaluation.findFirst({
      where: {
        id: revaluationId,
        tenant_id: scope.tenantId,
        vehicle_sale_id: sale.id,
        vehicle_purchase_id: purchase.id,
        status: VehicleTradeInRevaluationStatus.PROPOSED,
      },
    });
    if (!proposal) throw staleError();
    const changed = await tx.vehiclePurchase.updateMany({
      where: {
        id: purchase.id,
        tenant_id: scope.tenantId,
        status: purchase.status,
        purchase_price: proposal.old_value,
      },
      data: {
        purchase_price: proposal.new_value,
        // AUT-4240: at or below the actual value the new amount is the value; the field follows it again.
        ...(purchase.trade_in_actual_value?.gte(proposal.new_value)
          ? { trade_in_actual_value: null }
          : {}),
      },
    });
    if (changed.count !== 1) throw staleError();

    const stockBooked = purchase.status === VehiclePurchaseStatus.RECEIVED;
    if (stockBooked) {
      await this.correctStock(tx, scope.tenantId, purchase, proposal);
    }
    const invoiced = sale.status === VehicleSaleStatus.INVOICED;
    if (invoiced) {
      await this.bookAgainstInvoice(tx, scope.tenantId, sale, {
        revaluationId,
        purchaseId: purchase.id,
        newValue: proposal.new_value,
      });
    }
    await tx.vehicleTradeInRevaluation.updateMany({
      where: { id: proposal.id, tenant_id: scope.tenantId },
      data: {
        status: VehicleTradeInRevaluationStatus.APPLIED,
        signature_bucket: signature.bucket,
        signature_key: signature.key,
        signature_type: signature.content_type,
        invoiced,
        stock_booked: stockBooked,
        applied_at: new Date(),
      },
    });
    await this.recordAudit(tx, scope.tenantId, sale.id, {
      before: { trade_in_value: proposal.old_value.toFixed(2) },
      after: {
        trade_in_value: proposal.new_value.toFixed(2),
        reason: proposal.reason,
        revaluation_id: proposal.id,
      },
    });
  }

  /** The car is in stock: its purchase price, and so its margin basis and stock value, fall too. */
  private async correctStock(
    tx: Tx,
    tenantId: string,
    purchase: Purchase,
    change: { old_value: Prisma.Decimal; new_value: Prisma.Decimal },
  ): Promise<void> {
    const vehicle = purchase.vehicle!;
    const delta = change.new_value.sub(change.old_value);
    // AUT-4240: the purchase price for the margin VAT falls only below the actual value.
    const before = splitTradeInValue(
      change.old_value,
      purchase.trade_in_actual_value,
    );
    const after = splitTradeInValue(
      change.new_value,
      purchase.trade_in_actual_value,
    );
    const rows = [
      [VehicleLedgerEntryType.PURCHASE, after.taxPrice.sub(before.taxPrice)],
      [VehicleLedgerEntryType.ADJUSTMENT, after.excess.sub(before.excess)],
    ] as const;
    for (const [entryType, amount] of rows) {
      if (amount.isZero()) continue;
      await this.ledger.append(
        {
          vehicleId: vehicle.id,
          entryType,
          amount,
          vehiclePurchaseId: purchase.id,
          // The increment below moves the stock cost once, for both rows.
          keepStockCost: true,
          notes: 'Trade-in value agreed anew (AUT-4602)',
        },
        tx,
      );
    }
    await tx.vehicle.updateMany({
      where: {
        id: vehicle.id,
        tenant_id: tenantId,
        inventory_role: { not: VehicleInventoryRole.CUSTOMER },
        stock_status: { not: null },
      },
      data: { stock_cost_basis: { increment: delta } },
    });
  }

  private async bookAgainstInvoice(
    tx: Tx,
    tenantId: string,
    sale: Target['sale'],
    change: {
      revaluationId: string;
      purchaseId: string;
      newValue: Prisma.Decimal;
    },
  ): Promise<void> {
    // The counter entries are bookings of today.
    await this.finance.validateTransactionDate(new Date(), tx);
    await replaceTradeInPayment(tx, {
      tenantId,
      invoiceId: sale.invoice!.id,
      userId: await findAuditActorId(tx, this.tenantContext, tenantId),
      revaluationId: change.revaluationId,
      // AUT-4601: the invoice only ever credits what the bank does not get.
      credit: invoiceCredit(
        change.newValue,
        await tx.vehiclePurchaseLoan.findFirst({
          where: {
            tenant_id: tenantId,
            vehicle_purchase_id: change.purchaseId,
          },
          select: { amount: true },
        }),
      ),
    });
  }

  private async removeFromInvoiced(
    tx: Tx,
    scope: SaleScope,
    { sale, purchase }: Target,
    reason: string,
  ): Promise<() => Promise<void>> {
    // A draft removes its trade-in the usual way.
    if (sale.status !== VehicleSaleStatus.INVOICED) {
      throw blockedError('VEHICLE_TRADE_IN_VALUE_NOT_CHANGEABLE');
    }
    const blocked = await this.purchases.findTradeInReturnBlock(
      tx,
      purchase,
      scope.tenantId,
    );
    if (blocked === 'VEHICLE_PURCHASE_REVERSAL_BANK_PAID') {
      throw bankPaidException(
        blocked,
        (await findBankPayment(tx, scope.tenantId, purchase.id))!,
      );
    }
    if (blocked) {
      throw new ConflictException({
        code: blocked,
        message: 'The trade-in car cannot be given back.',
      });
    }
    await tx.vehicleTradeInRevaluation.deleteMany({
      where: {
        tenant_id: scope.tenantId,
        vehicle_sale_id: sale.id,
        status: VehicleTradeInRevaluationStatus.PROPOSED,
      },
    });
    const removal = await tx.vehicleTradeInRevaluation.create({
      data: {
        tenant_id: scope.tenantId,
        vehicle_sale_id: sale.id,
        vehicle_purchase_id: purchase.id,
        kind: VehicleTradeInRevaluationKind.TAKEN_OUT,
        status: VehicleTradeInRevaluationStatus.APPLIED,
        old_value: purchase.purchase_price,
        new_value: 0,
        reason: reason.trim(),
        photos: [],
        invoiced: true,
        applied_at: new Date(),
      },
    });
    await this.bookAgainstInvoice(tx, scope.tenantId, sale, {
      revaluationId: removal.id,
      purchaseId: purchase.id,
      newValue: new Prisma.Decimal(0),
    });
    await tx.vehicleSale.updateMany({
      where: { id: sale.id, tenant_id: scope.tenantId },
      data: { trade_in_purchase_id: null },
    });
    const stockCycle = await this.purchases.cancelTradeInTx(
      tx,
      purchase,
      scope.tenantId,
      REMOVAL_REASON,
    );
    await this.recordAudit(tx, scope.tenantId, sale.id, {
      before: {
        trade_in_purchase_id: purchase.id,
        trade_in_value: purchase.purchase_price.toFixed(2),
      },
      after: { trade_in_purchase_id: null, reason: reason.trim() },
    });
    return async () => {
      if (!stockCycle) return;
      await this.purchases.deactivateListing(
        scope.tenantId,
        purchase.id,
        stockCycle,
      );
    };
  }

  private async recordAudit(
    tx: Tx,
    tenantId: string,
    saleId: string,
    snapshots: {
      before: Record<string, unknown>;
      after: Record<string, unknown>;
    },
  ): Promise<void> {
    await this.auditService.recordTenantMutation(
      {
        entityType: 'VehicleSale',
        entityId: saleId,
        action: AuditLogAction.UPDATE,
        actorUserId: await findAuditActorId(tx, this.tenantContext, tenantId),
        source: this.requestContext.getSource() ?? 'API',
        before: snapshots.before,
        after: snapshots.after,
        diff: { trade_in: snapshots.after },
      },
      tx,
    );
  }
}
