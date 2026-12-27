import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  InvoiceStatus,
  Payment,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  VehicleSaleFinancingKind,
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
import { paymentDayOf } from '../finance/receivables/receivables-items.js';
import { resolveReversalDay } from '../finance/reversal-day.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockSitesAndAssertActive } from '../site/document-retarget.helpers.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  assertSiteReadAccess,
  requireActiveCurrentUser,
} from '../site/site.authorization.js';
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
        // Omitted when false, so requests recorded before the field keep their hash.
        fromFinancer: dto.fromFinancer || undefined,
      }),
    )
    .digest('hex');
}

type FreshInvoice = Prisma.InvoiceGetPayload<{
  select: ReturnType<typeof invoiceBalanceSelect> & {
    status: true;
    date: true;
    date_day: true;
    legal_entity_id: true;
    site_id: true;
  };
}>;

/** AUT-4600: only the invoice of a loan-financed vehicle sale has a part the bank pays. */
async function isLoanInvoice(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
  dto: RecordTransferPaymentDto,
): Promise<boolean> {
  if (!dto.fromFinancer) return false;
  const loans = await tx.invoice.count({
    where: {
      id: invoiceId,
      tenant_id: tenantId,
      vehicle_sale: {
        is: { financing: { is: { kind: VehicleSaleFinancingKind.LOAN } } },
      },
    },
  });
  return loans > 0;
}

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
    const { tenantId, siteId } = await this.scope();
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
      assertPaymentWarningsConfirmed(
        paymentDateWarnings(dto.bookingDate, fresh.date_day),
        dto.confirmWarnings,
      );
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
          from_financer: await isLoanInvoice(tx, tenantId, invoiceId, dto),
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
        date_day: true,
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
