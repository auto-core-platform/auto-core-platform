import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  InvoiceStatus,
  PaymentMethod,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import { createHash } from 'node:crypto';
import { assertBankReconciliationRole } from '../bank-reconciliation/bank-access.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import {
  lockFinanceSettings,
  lockFinanceSettingsAndAssertOpen,
} from '../finance/fiscal-lock.helpers.js';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../finance/receivables/invoice-balance.js';
import { viennaToday } from '../finance/receivables/receivables-bucket.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockSitesAndAssertActive } from '../site/document-retarget.helpers.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  assertSiteReadAccess,
  requireActiveCurrentUser,
} from '../site/site.authorization.js';
import type {
  RecordTransferPaymentDto,
  ReverseTransferPaymentDto,
} from './dto/transfer-payment.dto.js';
import {
  SETTLEABLE_INVOICE_STATUSES,
  SETTLEMENT_ERROR_CODES,
} from './settlement.constants.js';
import { hasUnfinishedPayment } from './settlement-provider.helpers.js';
import { SettlementService } from './settlement.service.js';
import {
  TRANSFER_ERROR_CODES,
  transferBadRequest,
  transferConflict,
} from './transfer-payment.errors.js';

function requestHash(invoiceId: string, dto: RecordTransferPaymentDto) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        invoiceId,
        bookingDate: dto.bookingDate,
        amount: new Prisma.Decimal(dto.amount).toFixed(2),
        reference: dto.reference,
      }),
    )
    .digest('hex');
}

type FreshInvoice = Prisma.InvoiceGetPayload<{
  select: ReturnType<typeof invoiceBalanceSelect> & {
    status: true;
    date: true;
    legal_entity_id: true;
    site_id: true;
  };
}>;

function transferPaymentPending() {
  return transferConflict(
    TRANSFER_ERROR_CODES.TRANSFER_PAYMENT_PENDING,
    'A payment of this invoice is still open.',
  );
}

/** Status gate shared by the pre-check and the re-check under the lock. */
function assertInvoiceOpen(status: InvoiceStatus) {
  if (status === InvoiceStatus.PAID) {
    throw transferConflict(
      TRANSFER_ERROR_CODES.INVOICE_ALREADY_PAID,
      'The invoice is already paid.',
    );
  }
  if (!(SETTLEABLE_INVOICE_STATUSES as readonly string[]).includes(status)) {
    throw transferConflict(
      TRANSFER_ERROR_CODES.INVOICE_NOT_ISSUED,
      'The invoice is not issued.',
    );
  }
}

function assertTransferAmount(invoice: FreshInvoice, amount: Prisma.Decimal) {
  const balance = computeInvoiceBalance(invoice);
  if (balance.pending.gt(0)) {
    throw transferPaymentPending();
  }
  if (!amount.gt(0)) {
    throw transferBadRequest(
      TRANSFER_ERROR_CODES.TRANSFER_AMOUNT_INVALID,
      'The amount must be greater than zero.',
    );
  }
  if (amount.gt(balance.outstanding)) {
    throw transferConflict(
      TRANSFER_ERROR_CODES.TRANSFER_AMOUNT_EXCEEDS_OUTSTANDING,
      'The amount exceeds the open amount.',
    );
  }
  return balance;
}

@Injectable()
export class TransferPaymentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly settlement: SettlementService,
  ) {}

  async record(invoiceId: string, dto: RecordTransferPaymentDto) {
    assertBankReconciliationRole(this.tenantContext);
    const { tenantId, siteId } = await this.scope();
    if (dto.bookingDate > viennaToday()) {
      throw transferBadRequest(
        TRANSFER_ERROR_CODES.TRANSFER_DATE_IN_FUTURE,
        'The transfer date cannot be in the future.',
      );
    }
    const amount = new Prisma.Decimal(dto.amount).toDecimalPlaces(2);
    const hash = requestHash(invoiceId, dto);
    const replay = await this.prisma.payment.findFirst({
      where: { tenant_id: tenantId, idempotency_key: dto.idempotencyKey },
      select: { invoice_id: true, request_hash: true },
    });
    if (replay) {
      if (replay.invoice_id !== invoiceId || replay.request_hash !== hash) {
        throw new ConflictException({
          code: SETTLEMENT_ERROR_CODES.IDEMPOTENCY_MISMATCH,
          message: 'This idempotency key was already used for another request.',
        });
      }
      return this.settlement.getSettlement(invoiceId);
    }
    const pre = await this.loadInvoice(
      this.prisma,
      tenantId,
      siteId,
      invoiceId,
    );
    assertInvoiceOpen(pre.status);

    const { id: userId } = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    await this.prisma.$transaction(async (tx) => {
      await lockFinanceSettingsAndAssertOpen(
        tx,
        tenantId,
        // AUT-2907: the booking day of the payment counts, not the invoice date.
        new Date(dto.bookingDate),
        pre.legal_entity_id,
      );
      await lockSitesAndAssertActive(tx, tenantId, [siteId]);
      const fresh = await this.loadInvoice(tx, tenantId, siteId, invoiceId);
      assertInvoiceOpen(fresh.status);
      const balance = assertTransferAmount(fresh, amount);
      if (await hasUnfinishedPayment(tx, tenantId, invoiceId)) {
        throw transferPaymentPending();
      }
      const payment = await tx.payment.create({
        data: {
          tenant_id: tenantId,
          invoice_id: invoiceId,
          site_id: siteId,
          legal_entity_id: fresh.legal_entity_id!,
          recorded_by_user_id: userId,
          status: PaymentStatus.SETTLED,
          method: PaymentMethod.BANK_TRANSFER,
          amount,
          currency: 'EUR',
          idempotency_key: dto.idempotencyKey,
          request_hash: hash,
          transfer_date: new Date(dto.bookingDate),
          transfer_reference: dto.reference,
          // Status to restore when the transfer is reversed.
          bank_reopen_status: fresh.status,
        },
      });
      const remaining = balance.outstanding.minus(amount);
      if (remaining.lte(0)) {
        await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
          id: invoiceId,
          tenantId,
          from: fresh.status,
          to: InvoiceStatus.PAID,
          conflictMessage:
            'Invoice was already transitioned by another request',
        });
      }
      await this.audit(
        tx,
        tenantId,
        userId,
        payment.id,
        AuditLogAction.CREATE,
        {
          before: null,
          after: {
            invoice_id: invoiceId,
            method: PaymentMethod.BANK_TRANSFER,
            source: 'MANUAL_TRANSFER',
            status: PaymentStatus.SETTLED,
            amount: amount.toFixed(2),
            transfer_date: dto.bookingDate,
            transfer_reference: dto.reference,
            outstanding_after: Prisma.Decimal.max(0, remaining).toFixed(2),
          },
        },
      );
    });
    return this.settlement.getSettlement(invoiceId);
  }

  async reverse(
    invoiceId: string,
    paymentId: string,
    dto: ReverseTransferPaymentDto,
  ) {
    assertBankReconciliationRole(this.tenantContext);
    const { tenantId, siteId } = await this.scope();
    const pre = await this.loadInvoice(
      this.prisma,
      tenantId,
      siteId,
      invoiceId,
    );
    const { id: userId } = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    await this.prisma.$transaction(async (tx) => {
      await lockFinanceSettings(tx, tenantId);
      await lockSitesAndAssertActive(tx, tenantId, [siteId]);
      const payment = await tx.payment.findFirst({
        where: {
          id: paymentId,
          tenant_id: tenantId,
          invoice_id: invoiceId,
          site_id: siteId,
        },
      });
      if (!payment) throw new NotFoundException('Payment not found');
      // AUT-2907: reversing is booked on the payment's booking day, not the invoice date.
      await lockFinanceSettingsAndAssertOpen(
        tx,
        tenantId,
        payment.transfer_date ?? payment.createdAt,
        pre.legal_entity_id,
      );
      if (
        payment.method !== PaymentMethod.BANK_TRANSFER ||
        payment.bank_transaction_id !== null ||
        payment.status !== PaymentStatus.SETTLED
      ) {
        throw transferConflict(
          TRANSFER_ERROR_CODES.TRANSFER_PAYMENT_NOT_REVERSIBLE,
          'Only an open manual transfer can be reversed here.',
        );
      }
      const updated = await tx.payment.updateMany({
        where: {
          id: paymentId,
          tenant_id: tenantId,
          status: PaymentStatus.SETTLED,
        },
        data: {
          status: PaymentStatus.REVERSED,
          reversal_reason: dto.reason,
          reversed_at: new Date(),
        },
      });
      if (updated.count !== 1) {
        throw transferConflict(
          TRANSFER_ERROR_CODES.TRANSFER_PAYMENT_NOT_REVERSIBLE,
          'The payment was already reversed.',
        );
      }
      const fresh = await this.loadInvoice(tx, tenantId, siteId, invoiceId);
      const balance = computeInvoiceBalance(fresh);
      if (fresh.status === InvoiceStatus.PAID && balance.outstanding.gt(0)) {
        await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
          id: invoiceId,
          tenantId,
          from: InvoiceStatus.PAID,
          to: payment.bank_reopen_status ?? InvoiceStatus.ISSUED,
          conflictMessage:
            'Invoice was already transitioned by another request',
        });
      }
      await this.audit(tx, tenantId, userId, paymentId, AuditLogAction.UPDATE, {
        before: {
          status: PaymentStatus.SETTLED,
          amount: payment.amount.toFixed(2),
        },
        after: {
          invoice_id: invoiceId,
          source: 'MANUAL_TRANSFER',
          status: PaymentStatus.REVERSED,
          reversal_reason: dto.reason,
          outstanding_after: balance.outstanding.toFixed(2),
        },
      });
    });
    return this.settlement.getSettlement(invoiceId);
  }

  private async scope() {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    await assertSiteReadAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
      siteId,
    );
    return { tenantId, siteId };
  }

  private async loadInvoice(
    db: Prisma.TransactionClient | PrismaService,
    tenantId: string,
    siteId: string,
    invoiceId: string,
  ): Promise<FreshInvoice> {
    const invoice = await db.invoice.findFirst({
      where: { id: invoiceId, tenant_id: tenantId, site_id: siteId },
      select: {
        ...invoiceBalanceSelect(tenantId),
        status: true,
        date: true,
        legal_entity_id: true,
        site_id: true,
      },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    return invoice;
  }

  private async audit(
    tx: Prisma.TransactionClient,
    tenantId: string,
    userId: string,
    paymentId: string,
    action: AuditLogAction,
    values: {
      before: Prisma.InputJsonObject | null;
      after: Prisma.InputJsonObject;
    },
  ) {
    const actor = this.tenantContext.getAuthenticatedUser();
    await tx.auditLog.create({
      data: {
        tenant_id: tenantId,
        entity_type: 'Payment',
        entity_id: paymentId,
        action,
        actor_user_id: userId,
        actor_role: actor?.role ?? null,
        actor_type: AuditActorType.USER,
        before: values.before ?? Prisma.JsonNull,
        after: values.after,
      },
    });
  }
}
