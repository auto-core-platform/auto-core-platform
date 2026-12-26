import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditLogAction,
  BankTransactionStatus,
  Prisma,
  PurchaseInvoiceStatus,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  PURCHASE_PAYMENT_ERROR_CODES as CODES,
  NOT_REVERSED_WHERE,
  openAmount,
  requireCancelReason,
  resolvePaymentInput,
  settledAmount,
  skontoViolatesTerms,
  maxSkonto,
  resolveCancellation,
} from './purchase-invoice-payment.helpers.js';
import { releaseSettledGoods } from './purchase-billed-goods.release.js';
import { lockFinanceSettings } from '../finance/fiscal-lock.helpers.js';
import { assertBillPeriodOpen } from './purchase-invoice-period.js';
import type { RecordPurchaseInvoicePaymentDto } from './dto/purchase-invoice-payment.dto.js';

function fail(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

/** Payments on incoming bills (AUT-1526): partial payments, Skonto, cancel with reason. */
@Injectable()
export class PurchaseInvoicePaymentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async record(
    tenantId: string,
    userId: string | undefined,
    invoiceId: string,
    dto: RecordPurchaseInvoicePaymentDto,
    canOverrideSkonto = false,
    now: Date = new Date(),
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // Finance settings before the bill row, like posting and the bank matching.
      await lockFinanceSettings(tx, tenantId);
      await this.lockPostedInvoice(tx, tenantId, invoiceId, now);

      const invoice = await tx.purchaseInvoice.findFirstOrThrow({
        where: { id: invoiceId, tenant_id: tenantId },
        include: { payments: true },
      });
      const open = openAmount(invoice.total_amount, invoice.payments);
      const { amount, discount, paidAt } = resolvePaymentInput(
        dto,
        invoice,
        open,
        now,
      );
      await assertBillPeriodOpen(tx, tenantId, invoiceId, paidAt);
      const note = dto.note?.trim() || null;
      const earlierDiscount = invoice.payments
        .filter((p) => !p.cancelled_at)
        .reduce((sum, p) => sum.plus(p.discount_amount), new Prisma.Decimal(0));
      const deviates = skontoViolatesTerms(
        invoice,
        earlierDiscount,
        discount,
        paidAt,
      );
      if (deviates) this.assertSkontoOverride(canOverrideSkonto, note);

      await tx.purchaseInvoicePayment.create({
        data: {
          tenant_id: tenantId,
          purchase_invoice_id: invoiceId,
          paid_at: paidAt,
          amount,
          discount_amount: discount,
          note,
          recorded_by_user_id: userId ?? null,
        },
      });
      if (deviates) {
        await this.auditSkontoOverride(
          tx,
          invoice,
          earlierDiscount,
          discount,
          note,
        );
      }

      const settled = settledAmount(invoice.payments)
        .plus(amount)
        .plus(discount);
      if (settled.gte(invoice.total_amount)) {
        await this.markPaid(tx, tenantId, invoiceId);
      }
    });
  }

  private async auditSkontoOverride(
    tx: Prisma.TransactionClient,
    invoice: {
      id: string;
      total_amount: Prisma.Decimal.Value;
      skonto_percent: Prisma.Decimal.Value | null;
    },
    earlierDiscount: Prisma.Decimal,
    discount: Prisma.Decimal,
    note: string | null,
  ): Promise<void> {
    const allowed = maxSkonto(
      invoice.total_amount,
      invoice.skonto_percent,
    ).toFixed(2);
    await this.audit.recordTenantMutation(
      {
        entityType: 'PurchaseInvoice',
        entityId: invoice.id,
        action: AuditLogAction.UPDATE,
        source: 'purchase-invoice-payment-skonto-override',
        before: { skonto_allowed: allowed },
        after: { skonto_applied: discount.toFixed(2), note },
        diff: {
          skonto: {
            before: allowed,
            after: earlierDiscount.plus(discount).toFixed(2),
          },
          note: { before: null, after: note },
        },
      },
      tx,
    );
  }

  /** Skonto beyond rate or deadline needs the override permission and a note (AUT-2573). */
  private assertSkontoOverride(
    canOverride: boolean,
    note: string | null,
  ): void {
    if (!canOverride) {
      throw new ConflictException({
        code: CODES.SKONTO_NOT_ALLOWED,
        message: 'The Skonto exceeds the rate or the deadline of the bill.',
      });
    }
    if (!note) {
      fail(CODES.SKONTO_NOTE_REQUIRED, 'A deviating Skonto needs a note.');
    }
  }

  private async markPaid(
    tx: Prisma.TransactionClient,
    tenantId: string,
    invoiceId: string,
  ): Promise<void> {
    await tx.purchaseInvoice.updateMany({
      where: {
        id: invoiceId,
        tenant_id: tenantId,
        status: PurchaseInvoiceStatus.POSTED,
      },
      data: { status: PurchaseInvoiceStatus.PAID },
    });
  }

  /** Touch-lock: only POSTED bills take payments, concurrent payments serialize here. */
  private async lockPostedInvoice(
    tx: Prisma.TransactionClient,
    tenantId: string,
    invoiceId: string,
    now: Date,
  ): Promise<void> {
    const locked = await tx.purchaseInvoice.updateMany({
      where: {
        id: invoiceId,
        tenant_id: tenantId,
        status: PurchaseInvoiceStatus.POSTED,
        ...NOT_REVERSED_WHERE,
      },
      data: { updatedAt: now },
    });
    if (locked.count > 0) return;
    const exists = await tx.purchaseInvoice.findFirst({
      where: { id: invoiceId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!exists) throw new NotFoundException('Invoice not found');
    fail(
      CODES.NOT_PAYABLE,
      'Payments can only be recorded on posted, unpaid bills.',
    );
  }

  async cancel(
    tenantId: string,
    userId: string | undefined,
    invoiceId: string,
    paymentId: string,
    reason: string | undefined,
    cancelledOn?: string,
    now: Date = new Date(),
  ): Promise<void> {
    const trimmedReason = requireCancelReason(reason);
    await this.prisma.$transaction(async (tx) => {
      await lockFinanceSettings(tx, tenantId);
      // Same invoice lock as record(): a concurrent record() must see this cancel before it settles the bill.
      await tx.purchaseInvoice.updateMany({
        where: { id: invoiceId, tenant_id: tenantId },
        data: { updatedAt: now },
      });
      const payment = await tx.purchaseInvoicePayment.findFirst({
        where: {
          id: paymentId,
          purchase_invoice_id: invoiceId,
          tenant_id: tenantId,
        },
      });
      if (!payment) {
        throw new NotFoundException({
          code: CODES.NOT_FOUND,
          message: 'Payment not found.',
        });
      }
      if (payment.cancelled_at) {
        fail(CODES.ALREADY_CANCELLED, 'The payment is already cancelled.');
      }

      // AUT-4614: the cancellation has its own day, so a payment of a locked month can still be corrected.
      const cancellation = resolveCancellation(
        cancelledOn,
        payment.paid_at,
        now,
      );
      await assertBillPeriodOpen(tx, tenantId, invoiceId, cancellation.day);

      const claimed = await tx.purchaseInvoicePayment.updateMany({
        where: { id: paymentId, tenant_id: tenantId, cancelled_at: null },
        data: {
          cancelled_at: cancellation.cancelledAt,
          cancelled_by_user_id: userId ?? null,
          cancel_reason: trimmedReason,
        },
      });
      if (claimed.count === 0) {
        fail(CODES.ALREADY_CANCELLED, 'The payment is already cancelled.');
      }

      if (payment.vendor_credit_note_id) {
        // AUT-2779: a cancelled offset gives its amount back to the credit note.
        await tx.vendorCreditNote.updateMany({
          where: { id: payment.vendor_credit_note_id, tenant_id: tenantId },
          data: {
            remaining_amount: {
              increment: payment.amount.plus(payment.discount_amount),
            },
          },
        });
        await releaseSettledGoods(tx, tenantId, invoiceId, { reopen: true });
      }
      await tx.purchaseInvoice.updateMany({
        where: {
          id: invoiceId,
          tenant_id: tenantId,
          status: PurchaseInvoiceStatus.PAID,
        },
        data: { status: PurchaseInvoiceStatus.POSTED },
      });
      if (payment.bank_transaction_id) {
        await this.reopenBankDebit(tx, tenantId, payment.bank_transaction_id);
      }
    });
  }

  /** AUT-2914: a debit whose payment was cancelled here goes back to the open list instead of staying matched. */
  private async reopenBankDebit(
    tx: Prisma.TransactionClient,
    tenantId: string,
    transactionId: string,
  ): Promise<void> {
    const remaining = await tx.purchaseInvoicePayment.count({
      where: {
        tenant_id: tenantId,
        bank_transaction_id: transactionId,
        cancelled_at: null,
      },
    });
    if (remaining > 0) return;
    await tx.bankTransaction.updateMany({
      where: {
        id: transactionId,
        tenant_id: tenantId,
        status: BankTransactionStatus.MATCHED,
      },
      data: {
        status: BankTransactionStatus.UNMATCHED,
        version: { increment: 1 },
      },
    });
  }
}
