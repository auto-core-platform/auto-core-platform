import { ConflictException, Injectable } from '@nestjs/common';
import {
  PaymentMethod,
  PaymentStatus,
  Prisma,
  VehiclePurchaseStatus,
  VehicleTradeInRevaluationStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  computeInvoiceBalance,
  computeInvoiceCredit,
  invoiceBalanceSelect,
} from '../finance/receivables/invoice-balance.js';
import { VehiclePurchaseReversalService } from './vehicle-purchase-reversal.service.js';
import type { VehicleSaleTradeInReturnBlockedCode } from './dto/vehicle-sale-reversal-status.dto.js';
import {
  bankPaidException,
  findBankPayment,
} from './loan/vehicle-bank-payment.queries.js';
import {
  isSoldSinceReceipt,
  releaseActualValue,
  tradeInExcess,
} from './trade-in-actual-value.js';
import { VehicleLedgerService } from './vehicle-ledger.service.js';

type Db = Prisma.TransactionClient | PrismaService;

/** The sale facts the return of its trade-in car needs. */
export type TradeInSale = {
  trade_in_purchase_id: string | null;
  invoice: { id: string } | null;
};

const RETURN_REASON = 'Trade-in returned with the sale take-back (AUT-4418)';

const REMOVAL_REASON = 'Trade-in removed from the draft sale (AUT-3586)';

const BLOCKED_MESSAGES: Record<VehicleSaleTradeInReturnBlockedCode, string> = {
  VEHICLE_PURCHASE_REVERSAL_NOT_RECEIVED:
    'The trade-in purchase is already cancelled.',
  VEHICLE_PURCHASE_REVERSAL_VEHICLE_SOLD:
    'The trade-in vehicle was sold or has left stock.',
  VEHICLE_PURCHASE_REVERSAL_IN_PREP:
    'Finish the stock preparation of the trade-in vehicle first.',
  VEHICLE_PURCHASE_REVERSAL_RESERVED:
    'Release the reservation of the trade-in vehicle first.',
  VEHICLE_PURCHASE_REVERSAL_BANK_PAID:
    'The bank of the trade-in vehicle was already paid.',
  FISCAL_PERIOD_LOCKED: 'The period of the trade-in receipt is locked.',
  FISCAL_PERIOD_IN_CLOSING:
    'The month of the trade-in receipt is in closing; only accounting may book there.',
  VEHICLE_SALE_TRADE_IN_CREDIT_USED:
    'The trade-in value was already paid out or offset.',
};

/**
 * AUT-4418: what happens to the traded-in car when its sale is taken back. Keeping it leaves the purchase,
 * and the full credit note leaves its value as customer credit; an actual value is dropped (AUT-4240). Returning it cancels
 * the purchase and takes the trade-in part payment back, so the value is not owed as money as well.
 */
@Injectable()
export class VehicleSaleTradeInReturnService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly purchases: VehiclePurchaseReversalService,
    private readonly ledger: VehicleLedgerService,
  ) {}

  /** The traded-in car as the take-back dialog shows it; null for a sale without trade-in. */
  async describe(
    db: Db,
    sale: TradeInSale,
    tenantId: string,
    siteIds: string[],
  ) {
    if (!sale.trade_in_purchase_id) return null;
    const purchase = await this.loadPurchase(db, sale, tenantId, siteIds);
    const returnBlockedCode = await this.findBlock(
      db,
      sale,
      purchase,
      tenantId,
    );
    return {
      vehicleLabel: `${purchase.year} ${purchase.make} ${purchase.model}`,
      returnBlockedCode,
      // AUT-4240: the car was sold on the split purchase price, which keeping it cannot repair.
      correctByHand:
        purchase.status === VehiclePurchaseStatus.RECEIVED &&
        Boolean(purchase.trade_in_actual_value) &&
        (await isSoldSinceReceipt(db, tenantId, purchase)),
      ...(returnBlockedCode === 'VEHICLE_PURCHASE_REVERSAL_BANK_PAID'
        ? {
            bankPayment: await findBankPayment(db, tenantId, purchase.id),
          }
        : {}),
    };
  }

  /**
   * AUT-4240: the sale whose price the excess reduced is taken back, so the kept car cost the agreed amount.
   * Returns the excess that stays booked apart because the car is already sold.
   */
  async keepCarTx(
    tx: Prisma.TransactionClient,
    sale: TradeInSale,
    tenantId: string,
    siteIds: string[],
  ): Promise<Prisma.Decimal | null> {
    if (!sale.trade_in_purchase_id) return null;
    const purchase = await this.loadPurchase(tx, sale, tenantId, siteIds);
    const released = await releaseActualValue(
      tx,
      this.ledger,
      tenantId,
      purchase,
    );
    return released ? null : tradeInExcess(purchase);
  }

  /**
   * Gives the car back inside the take-back transaction. The returned work runs after the commit and
   * takes a marketplace listing of the car down.
   */
  async returnCarTx(
    tx: Prisma.TransactionClient,
    sale: TradeInSale,
    tenantId: string,
    siteIds: string[],
    reason: string = RETURN_REASON,
  ): Promise<() => Promise<void>> {
    const purchase = await this.loadPurchase(tx, sale, tenantId, siteIds);
    const blocked = await this.findBlock(tx, sale, purchase, tenantId);
    if (blocked === 'VEHICLE_PURCHASE_REVERSAL_BANK_PAID') {
      throw bankPaidException(
        blocked,
        (await findBankPayment(tx, tenantId, purchase.id))!,
      );
    }
    if (blocked) {
      throw new ConflictException({
        code: blocked,
        message: BLOCKED_MESSAGES[blocked],
      });
    }
    await this.reversePartPayment(tx, sale, tenantId);
    const stockCycle = await this.purchases.cancelTradeInTx(
      tx,
      purchase,
      tenantId,
      reason,
    );
    return async () => {
      if (stockCycle) {
        await this.purchases.deactivateListing(
          tenantId,
          purchase.id,
          stockCycle,
        );
      }
    };
  }

  /**
   * AUT-3586: a draft sale lets go of a trade-in that was booked in before the invoice. The receipt is undone
   * by the rules of a take-back, so a car that was sold or prepared meanwhile refuses the removal. Its open
   * value proposal goes with it; signed agreements stay stored, as the car's books rest on them.
   */
  async undoIntakeTx(
    tx: Prisma.TransactionClient,
    saleId: string,
    purchaseId: string,
    tenantId: string,
    siteId: string,
  ): Promise<() => Promise<void>> {
    await tx.vehicleTradeInRevaluation.deleteMany({
      where: {
        tenant_id: tenantId,
        vehicle_sale_id: saleId,
        vehicle_purchase_id: purchaseId,
        status: VehicleTradeInRevaluationStatus.PROPOSED,
      },
    });
    const sale = { trade_in_purchase_id: purchaseId, invoice: null };
    return this.returnCarTx(tx, sale, tenantId, [siteId], REMOVAL_REASON);
  }

  private loadPurchase(
    db: Db,
    sale: TradeInSale,
    tenantId: string,
    siteIds: string[],
  ) {
    return db.vehiclePurchase.findFirstOrThrow({
      where: {
        id: sale.trade_in_purchase_id!,
        tenant_id: tenantId,
        site_id: { in: siteIds },
      },
      include: { vehicle: true },
    });
  }

  private async findBlock(
    db: Db,
    sale: TradeInSale,
    purchase: Awaited<
      ReturnType<VehicleSaleTradeInReturnService['loadPurchase']>
    >,
    tenantId: string,
  ): Promise<VehicleSaleTradeInReturnBlockedCode | null> {
    const stockBlock = await this.purchases.findTradeInReturnBlock(
      db,
      purchase,
      tenantId,
    );
    // The purchase rules never report `tradeIn` here: that rule belongs to the direct cancellation.
    if (stockBlock) return stockBlock as VehicleSaleTradeInReturnBlockedCode;
    return (await this.isCreditUsed(db, sale, tenantId))
      ? 'VEHICLE_SALE_TRADE_IN_CREDIT_USED'
      : null;
  }

  /** Whether part of the trade-in value already left the customer credit, so it cannot be taken back. */
  private async isCreditUsed(
    db: Db,
    sale: TradeInSale,
    tenantId: string,
  ): Promise<boolean> {
    if (!sale.invoice) return false;
    const offset = await db.payment.findFirst({
      where: {
        tenant_id: tenantId,
        invoice_id: sale.invoice.id,
        method: PaymentMethod.TRADE_IN_OFFSET,
        status: PaymentStatus.SETTLED,
      },
      select: { amount: true },
    });
    if (!offset) return false;
    const invoice = await db.invoice.findFirstOrThrow({
      where: { id: sale.invoice.id, tenant_id: tenantId },
      select: invoiceBalanceSelect(tenantId),
    });
    return computeInvoiceCredit(computeInvoiceBalance(invoice)).lt(
      offset.amount,
    );
  }

  /**
   * The payment journal shows the reversed part payment with its own counter line. No `reversal_reason`:
   * the invoice page prints that field as a user's text, and a fixed system text would not be translated.
   */
  private async reversePartPayment(
    tx: Prisma.TransactionClient,
    sale: TradeInSale,
    tenantId: string,
  ): Promise<void> {
    if (!sale.invoice) return;
    await tx.payment.updateMany({
      where: {
        tenant_id: tenantId,
        invoice_id: sale.invoice.id,
        method: PaymentMethod.TRADE_IN_OFFSET,
        status: PaymentStatus.SETTLED,
      },
      data: {
        status: PaymentStatus.REVERSED,
        reversed_at: new Date(),
      },
    });
  }
}
