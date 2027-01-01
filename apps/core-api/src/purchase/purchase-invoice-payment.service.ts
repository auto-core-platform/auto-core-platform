import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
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
  resolveCancellation,
} from './purchase-invoice-payment.helpers.js';
import { releaseSettledGoods } from './purchase-billed-goods.release.js';
import {
  assertSkontoOverride,
  auditSkontoOverride,
} from './purchase-invoice-skonto-override.js';
import {
  assertHoldConfirmed,
  paymentTouchesHold,
  UNRELEASED_HOLD,
} from './purchase-invoice-hold.js';
import { lockFinanceSettings } from '../finance/fiscal-lock.helpers.js';
import { assertBillPeriodOpen } from './purchase-invoice-period.js';
import type { RecordPurchaseInvoicePaymentDto } from './dto/purchase-invoice-payment.dto.js';
import {
  assertBillInScope,
  purchaseLegalEntityWhere,
} from './purchase-legal-entity-scope.js';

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
    authorizedLegalEntityIds?: readonly string[],
  ): Promise<void> {
    const legalEntityScope = authorizedLegalEntityIds
      ? purchaseLegalEntityWhere(authorizedLegalEntityIds)
      : {};
    await this.prisma.$transaction(async (tx) => {
      // Finance settings before the bill row, like posting and the bank matching.
      await lockFinanceSettings(tx, tenantId);
      await this.lockPostedInvoice(
        tx,
        tenantId,
        invoiceId,
        now,
        authorizedLegalEntityIds,
      );

      const invoice = await tx.purchaseInvoice.findFirstOrThrow({
        where: { id: invoiceId, tenant_id: tenantId, ...legalEntityScope },
        include: { payments: true, holds: UNRELEASED_HOLD },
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
      if (deviates) assertSkontoOverride(canOverrideSkonto, note);
      const despiteHold = paymentTouchesHold(
        invoice.holds,
        open,
        amount.plus(discount),
        now,
      );
      if (despiteHold) assertHoldConfirmed(dto.confirmHold === true, note);

      await tx.purchaseInvoicePayment.create({
        data: {
          tenant_id: tenantId,
          purchase_invoice_id: invoiceId,
          paid_at: paidAt,
          amount,
          discount_amount: discount,
          note,
          despite_hold: despiteHold,
          recorded_by_user_id: userId ?? null,
        },
      });
      if (deviates) {
        await auditSkontoOverride(
          this.audit,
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
    authorizedLegalEntityIds?: readonly string[],
  ): Promise<void> {
    const legalEntityScope = authorizedLegalEntityIds
      ? purchaseLegalEntityWhere(authorizedLegalEntityIds)
      : {};
    const locked = await tx.purchaseInvoice.updateMany({
      where: {
        id: invoiceId,
        tenant_id: tenantId,
        status: PurchaseInvoiceStatus.POSTED,
        ...NOT_REVERSED_WHERE,
        ...legalEntityScope,
      },
      data: { updatedAt: now },
    });
    if (locked.count > 0) return;
    const exists = await tx.purchaseInvoice.findFirst({
      where: { id: invoiceId, tenant_id: tenantId, ...legalEntityScope },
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
    authorizedLegalEntityIds?: readonly string[],
  ): Promise<void> {
    const trimmedReason = requireCancelReason(reason);
    const legalEntityScope = authorizedLegalEntityIds
      ? purchaseLegalEntityWhere(authorizedLegalEntityIds)
      : {};
    await this.prisma.$transaction(async (tx) => {
      await lockFinanceSettings(tx, tenantId);
      await assertBillInScope(
        tx,
        tenantId,
        invoiceId,
        authorizedLegalEntityIds,
      );
      // Same invoice lock as record(): a concurrent record() must see this cancel before it settles the bill.
      await tx.purchaseInvoice.updateMany({
        where: { id: invoiceId, tenant_id: tenantId, ...legalEntityScope },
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

      if (payment.bank_transaction_id) {
        await this.assertNotCollective(
          tx,
          tenantId,
          payment.bank_transaction_id,
        );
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

  /** AUT-4617: a debit over several bills or credits is taken back as a whole, in the bank reconciliation. */
  private async assertNotCollective(
    tx: Prisma.TransactionClient,
    tenantId: string,
    transactionId: string,
  ): Promise<void> {
    const rows = await tx.purchaseInvoicePayment.count({
      where: {
        tenant_id: tenantId,
        bank_transaction_id: transactionId,
        cancelled_at: null,
      },
    });
    if (rows > 1) {
      fail(
        CODES.COLLECTIVE_DEBIT,
        'The payment is part of a debit for several bills. Undo the whole debit in the bank reconciliation.',
      );
    }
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
