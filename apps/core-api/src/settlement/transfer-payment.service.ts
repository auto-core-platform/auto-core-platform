import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditLogAction,
  InvoiceStatus,
  Payment,
  PaymentMethod,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import { createHash } from 'node:crypto';
import { assertBankReconciliationRole } from '../bank-reconciliation/bank-access.js';
import { reverseWriteOffs } from '../bank-reconciliation/bank-write-off.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import {
  lockFinanceSettings,
  lockFinanceSettingsAndAssertOpen,
} from '../finance/fiscal-lock.helpers.js';
import { computeInvoiceBalance } from '../finance/receivables/invoice-balance.js';
import { viennaToday } from '../finance/receivables/receivables-bucket.js';
import { paymentDayOf } from '../finance/receivables/receivables-items.js';
import { resolveReversalDay } from '../finance/reversal-day.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockSitesBeforeFinanceSettings } from '../site/document-retarget.helpers.js';
import { SiteContextService } from '../site/site-context.service.js';
import { requireActiveCurrentUser } from '../site/site.authorization.js';
import {
  assertPaymentWarningsConfirmed,
  paymentDateWarnings,
  paymentFieldError,
} from './payment-checks.js';
import type {
  ConfirmableTransferPaymentDto,
  RecordTransferPaymentDto,
  ReverseRecordedTransferDto,
  ReverseTransferPaymentDto,
} from './dto/transfer-payment.dto.js';
import { SETTLEMENT_ERROR_CODES } from './settlement.constants.js';
import { SettlementService } from './settlement.service.js';
import {
  assertInvoiceOpen,
  auditTransferPayment,
  bookTransferLine,
  loadTransferInvoice,
  resolveTransferScope,
} from './transfer-payment.booking.js';
import {
  hasLaterMarginRecovery,
  isCreditedSinceRecovery,
} from '../finance/write-off/bad-debt.js';
import {
  badDebtNewerRecoveryFirst,
  badDebtRecoveryCredited,
} from './bad-debt.errors.js';
import {
  TRANSFER_ERROR_CODES,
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
        // Omitted when false, so requests recorded before the field keep their hash.
        fromFinancer: dto.fromFinancer || undefined,
      }),
    )
    .digest('hex');
}

type ReversalRule = {
  source: 'MANUAL_TRANSFER' | 'EXTERNAL_SETTLEMENT';
  /** Day whose period lock decides, and the booking day stored with the reversal (null = none stored). */
  days: (
    payment: Payment,
    requested: string | undefined,
  ) => { lockDay: Date; reversedOn: Date | null };
  isReversible: (payment: Payment) => boolean;
  refusal: string;
  refuse: (message: string) => ConflictException;
};

const MANUAL_TRANSFER_REVERSAL: ReversalRule = {
  source: 'MANUAL_TRANSFER',
  // AUT-4612: the reversal has its own booking day; the month of the transfer may be locked.
  days: (payment, requested) => {
    const day = resolveReversalDay(requested, [
      paymentDayOf({ ...payment, bank_transaction: null }),
    ]);
    return { lockDay: day, reversedOn: day };
  },
  isReversible: (payment) =>
    payment.method === PaymentMethod.BANK_TRANSFER &&
    payment.bank_transaction_id === null &&
    payment.status === PaymentStatus.SETTLED,
  refusal: 'Only an open manual transfer can be reversed here.',
  refuse: (message) =>
    transferConflict(
      TRANSFER_ERROR_CODES.TRANSFER_PAYMENT_NOT_REVERSIBLE,
      message,
    ),
};

/** ACP cash register payments are SETTLED with a fiscal receipt and need a cancellation receipt instead. */
const EXTERNAL_SETTLEMENT_REVERSAL: ReversalRule = {
  source: 'EXTERNAL_SETTLEMENT',
  days: (payment) => ({
    // AUT-2907: booked on the day of the external receipt, not the invoice date.
    lockDay: payment.external_receipt_date ?? payment.createdAt,
    reversedOn: null,
  }),
  isReversible: (payment) =>
    (payment.method === PaymentMethod.CASH ||
      payment.method === PaymentMethod.CARD) &&
    payment.status === PaymentStatus.SETTLED_EXTERNAL,
  refusal:
    'Only a cash or card payment of an external cash register can be reversed here.',
  refuse: (message) =>
    new ConflictException({
      code: SETTLEMENT_ERROR_CODES.SETTLEMENT_NOT_REVERSIBLE,
      message,
    }),
};

function assertCashRole(tenantContext: TenantContextService) {
  const role = tenantContext.getAuthenticatedUser()?.role;
  if (role !== 'OWNER' && role !== 'ADMIN') {
    throw new ForbiddenException('Tenant admin access is required.');
  }
}

@Injectable()
export class TransferPaymentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly settlement: SettlementService,
  ) {}

  async record(invoiceId: string, dto: ConfirmableTransferPaymentDto) {
    assertBankReconciliationRole(this.tenantContext);
    const { tenantId, siteId } = await resolveTransferScope(
      this.prisma,
      this.tenantContext,
      this.siteContext,
    );
    if (dto.bookingDate > viennaToday()) {
      throw paymentFieldError(
        TRANSFER_ERROR_CODES.TRANSFER_DATE_IN_FUTURE,
        'bookingDate',
        'The transfer date cannot be in the future.',
      );
    }
    const amount = new Prisma.Decimal(dto.amount).toDecimalPlaces(2);
    const hash = requestHash(invoiceId, dto);
    const isReplay = () =>
      this.isReplay(tenantId, invoiceId, dto.idempotencyKey, hash);
    if (await isReplay()) return this.settlement.getSettlement(invoiceId);
    try {
      await this.book(tenantId, siteId, invoiceId, dto, amount, hash);
    } catch (error) {
      // AUT-4218: a concurrent request with the same key may have booked first; answer with its result.
      if (!(await isReplay())) throw error;
    }
    return this.settlement.getSettlement(invoiceId);
  }

  /** True when this request is already booked; the same key for another request is refused. */
  private async isReplay(
    tenantId: string,
    invoiceId: string,
    idempotencyKey: string,
    hash: string,
  ): Promise<boolean> {
    const booked = await this.prisma.payment.findFirst({
      where: { tenant_id: tenantId, idempotency_key: idempotencyKey },
      select: { invoice_id: true, request_hash: true },
    });
    if (!booked) return false;
    if (booked.invoice_id !== invoiceId || booked.request_hash !== hash) {
      throw new ConflictException({
        code: SETTLEMENT_ERROR_CODES.IDEMPOTENCY_MISMATCH,
        message: 'This idempotency key was already used for another request.',
      });
    }
    return true;
  }

  private async book(
    tenantId: string,
    siteId: string,
    invoiceId: string,
    dto: ConfirmableTransferPaymentDto,
    amount: Prisma.Decimal,
    hash: string,
  ) {
    const pre = await loadTransferInvoice(
      this.prisma,
      tenantId,
      siteId,
      invoiceId,
    );
    assertInvoiceOpen(pre.status, computeInvoiceBalance(pre).badDebt);

    const { id: userId } = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    await this.prisma.$transaction(async (tx) => {
      await lockSitesBeforeFinanceSettings(tx, tenantId, [siteId]);
      await lockFinanceSettingsAndAssertOpen(
        tx,
        tenantId,
        // AUT-2907: the booking day of the payment counts, not the invoice date.
        new Date(dto.bookingDate),
        pre.legal_entity_id,
      );
      await bookTransferLine(tx, {
        tenantId,
        siteId,
        userId,
        userRole: this.tenantContext.getAuthenticatedUser()?.role ?? null,
        invoiceId,
        amount,
        idempotencyKey: dto.idempotencyKey,
        requestHash: hash,
        bookingDate: dto.bookingDate,
        reference: dto.reference,
        fromFinancer: dto.fromFinancer,
        assertConfirmed: (fresh) =>
          assertPaymentWarningsConfirmed(
            paymentDateWarnings(dto.bookingDate, fresh.date_day),
            dto.confirmWarnings,
          ),
      });
    });
  }

  async reverse(
    invoiceId: string,
    paymentId: string,
    dto: ReverseRecordedTransferDto,
  ) {
    assertBankReconciliationRole(this.tenantContext);
    return this.reverseRecorded(
      invoiceId,
      paymentId,
      dto,
      MANUAL_TRANSFER_REVERSAL,
    );
  }

  /** AUT-3319: Storno of a cash/card payment settled in an external cash register (cash right: OWNER/ADMIN). */
  async reverseExternal(
    invoiceId: string,
    paymentId: string,
    dto: ReverseTransferPaymentDto,
  ) {
    assertCashRole(this.tenantContext);
    return this.reverseRecorded(
      invoiceId,
      paymentId,
      dto,
      EXTERNAL_SETTLEMENT_REVERSAL,
    );
  }

  private async reverseRecorded(
    invoiceId: string,
    paymentId: string,
    dto: ReverseRecordedTransferDto,
    rule: ReversalRule,
  ) {
    const { tenantId, siteId } = await resolveTransferScope(
      this.prisma,
      this.tenantContext,
      this.siteContext,
    );
    const pre = await loadTransferInvoice(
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
      await lockSitesBeforeFinanceSettings(tx, tenantId, [siteId]);
      await lockFinanceSettings(tx, tenantId);
      const payment = await tx.payment.findFirst({
        where: {
          id: paymentId,
          tenant_id: tenantId,
          invoice_id: invoiceId,
          site_id: siteId,
        },
      });
      if (!payment) throw new NotFoundException('Payment not found');
      const { lockDay, reversedOn } = rule.days(payment, dto.reversalDate);
      await lockFinanceSettingsAndAssertOpen(
        tx,
        tenantId,
        lockDay,
        pre.legal_entity_id,
      );
      if (!rule.isReversible(payment)) {
        throw rule.refuse(rule.refusal);
      }
      const updated = await tx.payment.updateMany({
        where: {
          id: paymentId,
          tenant_id: tenantId,
          status: payment.status,
        },
        data: {
          status: PaymentStatus.REVERSED,
          reversal_reason: dto.reason,
          reversed_at: new Date(),
          reversed_on: reversedOn,
        },
      });
      if (updated.count !== 1) {
        throw rule.refuse('The payment was already reversed.');
      }
      if (await hasLaterMarginRecovery(tx, tenantId, paymentId)) {
        throw badDebtNewerRecoveryFirst();
      }
      if (await isCreditedSinceRecovery(tx, tenantId, paymentId)) {
        throw badDebtRecoveryCredited();
      }
      // AUT-4237: a reversed payment takes back what it had booked on a written-off receivable.
      await reverseWriteOffs(tx, tenantId, [paymentId], reversedOn ?? lockDay);
      const fresh = await loadTransferInvoice(tx, tenantId, siteId, invoiceId);
      const balance = computeInvoiceBalance(fresh);
      const restored = payment.bank_reopen_status ?? InvoiceStatus.ISSUED;
      // A recovery taken on a paid invoice leaves it paid.
      if (
        fresh.status === InvoiceStatus.PAID &&
        restored !== InvoiceStatus.PAID &&
        balance.outstanding.plus(balance.badDebt).gt(0)
      ) {
        await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
          id: invoiceId,
          tenantId,
          from: InvoiceStatus.PAID,
          to: restored,
          conflictMessage:
            'Invoice was already transitioned by another request',
        });
      }
      await auditTransferPayment(
        tx,
        {
          tenantId,
          userId,
          userRole: this.tenantContext.getAuthenticatedUser()?.role ?? null,
        },
        paymentId,
        AuditLogAction.UPDATE,
        {
          before: {
            status: payment.status,
            amount: payment.amount.toFixed(2),
          },
          after: {
            invoice_id: invoiceId,
            source: rule.source,
            status: PaymentStatus.REVERSED,
            reversal_reason: dto.reason,
            ...(reversedOn
              ? { reversal_date: reversedOn.toISOString().slice(0, 10) }
              : {}),
            outstanding_after: balance.outstanding.toFixed(2),
          },
        },
      );
    });
    return this.settlement.getSettlement(invoiceId);
  }
}
