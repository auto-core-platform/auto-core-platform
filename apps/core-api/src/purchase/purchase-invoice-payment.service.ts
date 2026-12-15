import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PurchaseInvoiceStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  PURCHASE_PAYMENT_ERROR_CODES as CODES,
  openAmount,
  requireCancelReason,
  resolvePaymentInput,
  settledAmount,
} from './purchase-invoice-payment.helpers.js';
import type { RecordPurchaseInvoicePaymentDto } from './dto/purchase-invoice-payment.dto.js';

function fail(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

/** Payments on incoming bills (AUT-1526): partial payments, Skonto, cancel with reason. */
@Injectable()
export class PurchaseInvoicePaymentService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    tenantId: string,
    userId: string | undefined,
    invoiceId: string,
    dto: RecordPurchaseInvoicePaymentDto,
    now: Date = new Date(),
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.lockPostedInvoice(tx, tenantId, invoiceId, now);

      const invoice = await tx.purchaseInvoice.findFirstOrThrow({
        where: { id: invoiceId, tenant_id: tenantId },
        include: { payments: true },
      });
      // A 0 € bill has nothing to pay: settle it without a payment row.
      if (new Prisma.Decimal(invoice.total_amount).lte(0)) {
        await this.markPaid(tx, tenantId, invoiceId);
        return;
      }
      const open = openAmount(invoice.total_amount, invoice.payments);
      const { amount, discount, paidAt } = resolvePaymentInput(dto, open, now);

      await tx.purchaseInvoicePayment.create({
        data: {
          tenant_id: tenantId,
          purchase_invoice_id: invoiceId,
          paid_at: paidAt,
          amount,
          discount_amount: discount,
          note: dto.note?.trim() || null,
          recorded_by_user_id: userId ?? null,
        },
      });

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
  ): Promise<void> {
    const locked = await tx.purchaseInvoice.updateMany({
      where: {
        id: invoiceId,
        tenant_id: tenantId,
        status: PurchaseInvoiceStatus.POSTED,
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
    now: Date = new Date(),
  ): Promise<void> {
    const trimmedReason = requireCancelReason(reason);
    await this.prisma.$transaction(async (tx) => {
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

      const claimed = await tx.purchaseInvoicePayment.updateMany({
        where: { id: paymentId, tenant_id: tenantId, cancelled_at: null },
        data: {
          cancelled_at: now,
          cancelled_by_user_id: userId ?? null,
          cancel_reason: trimmedReason,
        },
      });
      if (claimed.count === 0) {
        fail(CODES.ALREADY_CANCELLED, 'The payment is already cancelled.');
      }

      await tx.purchaseInvoice.updateMany({
        where: {
          id: invoiceId,
          tenant_id: tenantId,
          status: PurchaseInvoiceStatus.PAID,
        },
        data: { status: PurchaseInvoiceStatus.POSTED },
      });
    });
  }
}
