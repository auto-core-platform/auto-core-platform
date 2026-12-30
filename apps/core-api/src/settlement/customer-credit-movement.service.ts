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
  PayoutWay,
  Prisma,
} from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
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
  computeInvoiceCredit,
  invoiceBalanceSelect,
} from '../finance/receivables/invoice-balance.js';
import { viennaToday } from '../finance/receivables/receivables-bucket.js';
import { RegisterPayoutService } from '../cash-register/movements/register-payout.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreditPayoutWayService } from './credit-payout-way.service.js';
import { lockSitesBeforeFinanceSettings } from '../site/document-retarget.helpers.js';
import { hasUnfinishedPayment } from './settlement-provider.helpers.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  assertSiteReadAccess,
  requireActiveCurrentUser,
} from '../site/site.authorization.js';
import type {
  RecordAdvanceOffsetDto,
  RecordCreditOffsetDto,
  RecordCreditPayoutDto,
  ReverseTransferPaymentDto,
} from './dto/transfer-payment.dto.js';
import {
  SETTLEABLE_INVOICE_STATUSES,
  SETTLEMENT_ERROR_CODES,
} from './settlement.constants.js';
import { SettlementService } from './settlement.service.js';
import {
  TRANSFER_ERROR_CODES,
  transferBadRequest,
  transferConflict,
} from './transfer-payment.errors.js';

const CREDIT_METHODS: readonly PaymentMethod[] = [
  PaymentMethod.CREDIT_REFUND,
  PaymentMethod.CREDIT_OFFSET,
];

type CreditInvoice = Prisma.InvoiceGetPayload<{
  select: ReturnType<typeof invoiceBalanceSelect> & {
    id: true;
    status: true;
    invoice_number: true;
    due_date: true;
    customer_id: true;
    legal_entity_id: true;
    site_id: true;
  };
}>;

function hashOf(payload: Record<string, string>) {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function isSettleable(status: InvoiceStatus) {
  return (SETTLEABLE_INVOICE_STATUSES as readonly string[]).includes(status);
}

/** Credit of one invoice under the lock: must be there, settled and larger than the amount. */
function assertCreditCovers(invoice: CreditInvoice, amount: Prisma.Decimal) {
  if (!amount.gt(0)) {
    throw transferBadRequest(
      TRANSFER_ERROR_CODES.TRANSFER_AMOUNT_INVALID,
      'The amount must be greater than zero.',
    );
  }
  const balance = computeInvoiceBalance(invoice);
  const credit = computeInvoiceCredit(balance);
  const inBooks =
    invoice.status !== InvoiceStatus.DRAFT &&
    invoice.status !== InvoiceStatus.CANCELLED;
  // A refund that still waits for its signature is a negative pending row.
  if (!inBooks || !credit.gt(0) || !balance.pending.isZero()) {
    throw transferConflict(
      TRANSFER_ERROR_CODES.CREDIT_NOT_AVAILABLE,
      'The invoice has no customer credit.',
    );
  }
  if (amount.gt(credit)) {
    throw transferConflict(
      TRANSFER_ERROR_CODES.CREDIT_AMOUNT_EXCEEDS_CREDIT,
      'The amount exceeds the customer credit.',
    );
  }
  return credit;
}

/**
 * AUT-2945: payout and offset of customer credit. Each is a negative SETTLED payment row on the invoice the credit
 * arose on (an offset adds the matching positive row on the target), so the derived balance stays the only source
 * and every view (receivables, customer file, CSV) follows. Serialized by the finance-settings row lock, so two
 * parallel bookings never take more than the credit.
 */
@Injectable()
export class CustomerCreditMovementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly settlement: SettlementService,
    private readonly ways: CreditPayoutWayService,
    private readonly registerPayouts: RegisterPayoutService,
  ) {}

  async payout(invoiceId: string, dto: RecordCreditPayoutDto) {
    const ctx = await this.begin(dto.bookingDate);
    const amount = new Prisma.Decimal(dto.amount).toDecimalPlaces(2);
    const hash = hashOf({
      kind: 'payout',
      invoiceId,
      bookingDate: dto.bookingDate,
      amount: amount.toFixed(2),
      reference: dto.reference,
      payoutWay: dto.payoutWay,
      registerId: dto.registerId ?? '',
      receiptNumber: dto.receiptNumber ?? '',
      receiptDate: dto.receiptDate ?? '',
    });
    if (
      await this.isReplay(ctx.tenantId, dto.idempotencyKey, invoiceId, hash)
    ) {
      return this.settlement.getSettlement(invoiceId);
    }
    const pre = await this.loadInvoice(this.prisma, ctx, invoiceId);
    const route = await this.ways.route(
      ctx,
      pre.legal_entity_id,
      invoiceId,
      dto,
    );
    // A refund at the ACP register is signed now, so it is booked today.
    const bookingDate =
      route === 'ACP_REGISTER' ? viennaToday() : dto.bookingDate;

    const check = async (tx: Prisma.TransactionClient) => {
      const fresh = await this.loadInvoice(tx, ctx, invoiceId);
      return { fresh, credit: assertCreditCovers(fresh, amount) };
    };
    const book = async (
      tx: Prisma.TransactionClient,
      movementId: string | null,
    ) => {
      const { fresh, credit } = await check(tx);
      const payment = await tx.payment.create({
        data: {
          ...this.row(ctx, fresh, {
            method: PaymentMethod.CREDIT_REFUND,
            amount: amount.negated(),
            key: dto.idempotencyKey,
            hash,
            bookingDate,
            reference: dto.reference,
          }),
          payout_way: dto.payoutWay,
          // Signing the movement settles the row.
          ...(movementId
            ? { status: PaymentStatus.PENDING, cash_movement_id: movementId }
            : {}),
          ...(route === 'OWN_REGISTER'
            ? {
                external_receipt_number: dto.receiptNumber,
                external_receipt_date: new Date(dto.receiptDate!),
              }
            : {}),
        },
      });
      await this.audit(tx, ctx, payment.id, AuditLogAction.CREATE, null, {
        invoice_id: invoiceId,
        kind: 'CREDIT_PAYOUT',
        amount: amount.toFixed(2),
        booking_date: bookingDate,
        reference: dto.reference,
        payout_way: dto.payoutWay,
        refund_reason: dto.reason ?? null,
        credit_after: credit.minus(amount).toFixed(2),
      });
    };

    if (route === 'ACP_REGISTER') {
      await this.registerPayouts.payOut({
        siteId: ctx.siteId,
        registerId: dto.registerId!,
        idempotencyKey: dto.idempotencyKey,
        payload: ['credit-payout', hash],
        amount,
        tender: dto.payoutWay === PayoutWay.CARD ? 'CARD' : 'CASH',
        invoiceId,
        reason: dto.reason || null,
        check: async (tx) => {
          await check(tx);
        },
        book,
      });
    } else {
      await this.prisma.$transaction(async (tx) => {
        await lockSitesBeforeFinanceSettings(tx, ctx.tenantId, [ctx.siteId]);
        await lockFinanceSettingsAndAssertOpen(
          tx,
          ctx.tenantId,
          new Date(bookingDate),
          pre.legal_entity_id,
        );
        await book(tx, null);
      });
    }
    return this.settlement.getSettlement(invoiceId);
  }

  /** What the payout dialog needs: how the customer paid and which registers can pay out. */
  async payoutOptions(invoiceId: string) {
    assertBankReconciliationRole(this.tenantContext);
    const ctx = await this.scope();
    const invoice = await this.loadInvoice(this.prisma, ctx, invoiceId);
    return this.ways.options(ctx, invoice.legal_entity_id, invoiceId);
  }

  async offset(invoiceId: string, dto: RecordCreditOffsetDto) {
    const ctx = await this.begin(dto.bookingDate);
    const amount = new Prisma.Decimal(dto.amount).toDecimalPlaces(2);
    const hash = hashOf({
      kind: 'offset',
      invoiceId,
      targetInvoiceId: dto.targetInvoiceId,
      bookingDate: dto.bookingDate,
      amount: amount.toFixed(2),
    });
    if (
      await this.isReplay(ctx.tenantId, dto.idempotencyKey, invoiceId, hash)
    ) {
      return this.settlement.getSettlement(invoiceId);
    }
    if (dto.targetInvoiceId === invoiceId) {
      throw transferConflict(
        TRANSFER_ERROR_CODES.CREDIT_OFFSET_TARGET_INVALID,
        'An invoice cannot be offset against itself.',
      );
    }
    const pre = await this.loadInvoice(this.prisma, ctx, invoiceId);
    await this.prisma.$transaction(async (tx) => {
      await lockSitesBeforeFinanceSettings(tx, ctx.tenantId, [ctx.siteId]);
      await lockFinanceSettingsAndAssertOpen(
        tx,
        ctx.tenantId,
        new Date(dto.bookingDate),
        pre.legal_entity_id,
      );
      const source = await this.loadInvoice(tx, ctx, invoiceId);
      const target = await this.loadInvoice(tx, ctx, dto.targetInvoiceId, true);
      assertCreditCovers(source, amount);
      // Same customer and same legal entity only; the target must still be collectable.
      const targetBalance = computeInvoiceBalance(target);
      if (
        target.customer_id !== source.customer_id ||
        target.legal_entity_id !== source.legal_entity_id ||
        !isSettleable(target.status) ||
        targetBalance.pending.gt(0) ||
        !targetBalance.outstanding.gt(0) ||
        (await hasUnfinishedPayment(tx, ctx.tenantId, target.id))
      ) {
        throw transferConflict(
          TRANSFER_ERROR_CODES.CREDIT_OFFSET_TARGET_INVALID,
          'The target invoice cannot receive this credit.',
        );
      }
      if (amount.gt(targetBalance.outstanding)) {
        throw transferConflict(
          TRANSFER_ERROR_CODES.TRANSFER_AMOUNT_EXCEEDS_OUTSTANDING,
          'The amount exceeds the open amount.',
        );
      }
      const groupId = randomUUID();
      const out = await tx.payment.create({
        data: {
          ...this.row(ctx, source, {
            method: PaymentMethod.CREDIT_OFFSET,
            amount: amount.negated(),
            key: dto.idempotencyKey,
            hash,
            bookingDate: dto.bookingDate,
            reference: target.invoice_number ?? '',
          }),
          credit_offset_group_id: groupId,
        },
      });
      await tx.payment.create({
        data: {
          ...this.row(ctx, target, {
            method: PaymentMethod.CREDIT_OFFSET,
            amount,
            key: `${dto.idempotencyKey}:target`,
            hash,
            bookingDate: dto.bookingDate,
            reference: source.invoice_number ?? '',
          }),
          credit_offset_group_id: groupId,
          bank_reopen_status: target.status,
        },
      });
      if (targetBalance.outstanding.minus(amount).lte(0)) {
        await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
          id: target.id,
          tenantId: ctx.tenantId,
          from: target.status,
          to: InvoiceStatus.PAID,
          conflictMessage:
            'Invoice was already transitioned by another request',
        });
      }
      await this.audit(tx, ctx, out.id, AuditLogAction.CREATE, null, {
        invoice_id: invoiceId,
        target_invoice_id: target.id,
        kind: 'CREDIT_OFFSET',
        amount: amount.toFixed(2),
        booking_date: dto.bookingDate,
        group_id: groupId,
      });
    });
    return this.settlement.getSettlement(invoiceId);
  }

  async reverse(
    invoiceId: string,
    paymentId: string,
    dto: ReverseTransferPaymentDto,
  ) {
    assertBankReconciliationRole(this.tenantContext);
    const ctx = await this.scope();
    const pre = await this.loadInvoice(this.prisma, ctx, invoiceId);
    const { id: userId } = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      ctx.tenantId,
    );
    await this.prisma.$transaction(async (tx) => {
      await lockSitesBeforeFinanceSettings(tx, ctx.tenantId, [ctx.siteId]);
      await lockFinanceSettings(tx, ctx.tenantId);
      const payment = await tx.payment.findFirst({
        where: {
          id: paymentId,
          tenant_id: ctx.tenantId,
          invoice_id: invoiceId,
          site_id: ctx.siteId,
        },
      });
      if (!payment) throw new NotFoundException('Payment not found');
      await lockFinanceSettingsAndAssertOpen(
        tx,
        ctx.tenantId,
        payment.transfer_date ?? payment.createdAt,
        pre.legal_entity_id,
      );
      if (
        !CREDIT_METHODS.includes(payment.method) ||
        payment.status !== PaymentStatus.SETTLED ||
        // A signed refund is corrected at the register, never here.
        Boolean(payment.cash_movement_id)
      ) {
        throw transferConflict(
          TRANSFER_ERROR_CODES.CREDIT_MOVEMENT_NOT_REVERSIBLE,
          'Only an open credit payout or offset can be reversed here.',
        );
      }
      const rows = payment.credit_offset_group_id
        ? await tx.payment.findMany({
            where: {
              tenant_id: ctx.tenantId,
              credit_offset_group_id: payment.credit_offset_group_id,
            },
          })
        : [payment];
      const updated = await tx.payment.updateMany({
        where: {
          tenant_id: ctx.tenantId,
          id: { in: rows.map((row) => row.id) },
          status: PaymentStatus.SETTLED,
        },
        data: {
          status: PaymentStatus.REVERSED,
          reversal_reason: dto.reason,
          reversed_at: new Date(),
        },
      });
      if (updated.count !== rows.length) {
        throw transferConflict(
          TRANSFER_ERROR_CODES.CREDIT_MOVEMENT_NOT_REVERSIBLE,
          'The booking was already reversed.',
        );
      }
      // AUT-2925: a reversed advance offset gives the credit back.
      for (const row of rows) {
        if (!row.customer_advance_id) continue;
        await tx.customerAdvance.updateMany({
          where: { id: row.customer_advance_id, tenant_id: ctx.tenantId },
          data: { remaining_amount: { increment: row.amount } },
        });
      }
      // A target invoice that was closed by the offset opens again.
      for (const row of rows.filter((candidate) => candidate.amount.gt(0))) {
        const target = await this.loadInvoice(tx, ctx, row.invoice_id, true);
        if (
          target.status === InvoiceStatus.PAID &&
          computeInvoiceBalance(target).outstanding.gt(0)
        ) {
          await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
            id: target.id,
            tenantId: ctx.tenantId,
            from: InvoiceStatus.PAID,
            to: row.bank_reopen_status ?? InvoiceStatus.ISSUED,
            conflictMessage:
              'Invoice was already transitioned by another request',
          });
        }
      }
      await this.audit(
        tx,
        { tenantId: ctx.tenantId, userId },
        paymentId,
        AuditLogAction.UPDATE,
        { status: PaymentStatus.SETTLED, amount: payment.amount.toFixed(2) },
        {
          invoice_id: invoiceId,
          kind: 'CREDIT_REVERSAL',
          status: PaymentStatus.REVERSED,
          reversal_reason: dto.reason,
        },
      );
    });
    return this.settlement.getSettlement(invoiceId);
  }

  /** AUT-2925: credit without an invoice of the same customer and legal entity. */
  async advanceCandidates(invoiceId: string) {
    assertBankReconciliationRole(this.tenantContext);
    const ctx = await this.scope();
    const invoice = await this.loadInvoice(this.prisma, ctx, invoiceId);
    const { outstanding, pending } = computeInvoiceBalance(invoice);
    if (
      !isSettleable(invoice.status) ||
      pending.gt(0) ||
      !outstanding.gt(0) ||
      invoice.legal_entity_id === null
    ) {
      return { items: [] };
    }
    const advances = await this.prisma.customerAdvance.findMany({
      where: {
        tenant_id: ctx.tenantId,
        customer_id: invoice.customer_id,
        legal_entity_id: invoice.legal_entity_id,
        reversed_at: null,
        remaining_amount: { gt: new Prisma.Decimal(0) },
      },
      orderBy: [{ received_on: 'asc' }, { id: 'asc' }],
      take: 20,
    });
    return {
      items: advances.map((advance) => ({
        id: advance.id,
        receivedOn: advance.received_on.toISOString().slice(0, 10),
        referenceText: advance.reference_text,
        remainingAmount: advance.remaining_amount.toFixed(2),
        suggestedAmount: Prisma.Decimal.min(
          advance.remaining_amount,
          outstanding,
        ).toFixed(2),
      })),
    };
  }

  /** AUT-2925: offsets credit without an invoice; no tax was booked for it before. */
  async offsetAdvance(
    invoiceId: string,
    advanceId: string,
    dto: RecordAdvanceOffsetDto,
  ) {
    const ctx = await this.begin(dto.bookingDate);
    const amount = new Prisma.Decimal(dto.amount).toDecimalPlaces(2);
    const hash = hashOf({
      kind: 'advance',
      invoiceId,
      advanceId,
      bookingDate: dto.bookingDate,
      amount: amount.toFixed(2),
    });
    if (
      await this.isReplay(ctx.tenantId, dto.idempotencyKey, invoiceId, hash)
    ) {
      return this.settlement.getSettlement(invoiceId);
    }
    if (!amount.gt(0)) {
      throw transferBadRequest(
        TRANSFER_ERROR_CODES.TRANSFER_AMOUNT_INVALID,
        'The amount must be greater than zero.',
      );
    }
    const pre = await this.loadInvoice(this.prisma, ctx, invoiceId);
    await this.prisma.$transaction(async (tx) => {
      await lockSitesBeforeFinanceSettings(tx, ctx.tenantId, [ctx.siteId]);
      await lockFinanceSettingsAndAssertOpen(
        tx,
        ctx.tenantId,
        new Date(dto.bookingDate),
        pre.legal_entity_id,
      );
      const target = await this.loadInvoice(tx, ctx, invoiceId, true);
      const balance = computeInvoiceBalance(target);
      if (
        !isSettleable(target.status) ||
        balance.pending.gt(0) ||
        (await hasUnfinishedPayment(tx, ctx.tenantId, target.id))
      ) {
        throw transferConflict(
          TRANSFER_ERROR_CODES.CREDIT_OFFSET_TARGET_INVALID,
          'The target invoice cannot receive this credit.',
        );
      }
      if (amount.gt(balance.outstanding)) {
        throw transferConflict(
          TRANSFER_ERROR_CODES.TRANSFER_AMOUNT_EXCEEDS_OUTSTANDING,
          'The amount exceeds the open amount.',
        );
      }
      const { count } = await tx.customerAdvance.updateMany({
        where: {
          id: advanceId,
          tenant_id: ctx.tenantId,
          customer_id: target.customer_id,
          legal_entity_id: target.legal_entity_id!,
          reversed_at: null,
          remaining_amount: { gte: amount },
        },
        data: { remaining_amount: { decrement: amount } },
      });
      if (count !== 1) {
        throw transferConflict(
          TRANSFER_ERROR_CODES.CREDIT_AMOUNT_EXCEEDS_CREDIT,
          'The amount exceeds the customer credit.',
        );
      }
      const payment = await tx.payment.create({
        data: {
          ...this.row(ctx, target, {
            method: PaymentMethod.CREDIT_OFFSET,
            amount,
            key: dto.idempotencyKey,
            hash,
            bookingDate: dto.bookingDate,
            reference: '',
          }),
          customer_advance_id: advanceId,
          bank_reopen_status: target.status,
        },
      });
      if (balance.outstanding.minus(amount).lte(0)) {
        await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
          id: target.id,
          tenantId: ctx.tenantId,
          from: target.status,
          to: InvoiceStatus.PAID,
          conflictMessage:
            'Invoice was already transitioned by another request',
        });
      }
      await this.audit(tx, ctx, payment.id, AuditLogAction.CREATE, null, {
        invoice_id: invoiceId,
        kind: 'ADVANCE_OFFSET',
        advance_id: advanceId,
        amount: amount.toFixed(2),
        booking_date: dto.bookingDate,
      });
    });
    return this.settlement.getSettlement(invoiceId);
  }

  /** Open invoices of the same customer and legal entity that can take this invoice's credit. */
  async offsetCandidates(invoiceId: string) {
    assertBankReconciliationRole(this.tenantContext);
    const ctx = await this.scope();
    const source = await this.loadInvoice(this.prisma, ctx, invoiceId);
    const credit = computeInvoiceCredit(computeInvoiceBalance(source));
    if (!credit.gt(0) || source.legal_entity_id === null) return [];
    const candidates = await this.prisma.invoice.findMany({
      where: {
        tenant_id: ctx.tenantId,
        site_id: ctx.siteId,
        customer_id: source.customer_id,
        legal_entity_id: source.legal_entity_id,
        id: { not: invoiceId },
        status: { in: [InvoiceStatus.ISSUED, InvoiceStatus.FINALIZED] },
      },
      select: {
        ...invoiceBalanceSelect(ctx.tenantId),
        id: true,
        invoice_number: true,
        due_date: true,
      },
      orderBy: [{ due_date: 'asc' }, { id: 'asc' }],
      take: 50,
    });
    return candidates.flatMap((invoice) => {
      const balance = computeInvoiceBalance(invoice);
      if (!balance.outstanding.gt(0) || balance.pending.gt(0)) return [];
      return [
        {
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoice_number,
          dueDate: invoice.due_date?.toISOString().slice(0, 10) ?? null,
          outstanding: balance.outstanding.toFixed(2),
          suggestedAmount: Prisma.Decimal.min(
            balance.outstanding,
            credit,
          ).toFixed(2),
        },
      ];
    });
  }

  private async begin(bookingDate: string) {
    assertBankReconciliationRole(this.tenantContext);
    const ctx = await this.scope();
    if (bookingDate > viennaToday()) {
      throw transferBadRequest(
        TRANSFER_ERROR_CODES.TRANSFER_DATE_IN_FUTURE,
        'The booking date cannot be in the future.',
      );
    }
    const { id: userId } = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      ctx.tenantId,
    );
    return { ...ctx, userId };
  }

  private async isReplay(
    tenantId: string,
    key: string,
    invoiceId: string,
    hash: string,
  ) {
    const replay = await this.prisma.payment.findFirst({
      where: { tenant_id: tenantId, idempotency_key: key },
      select: { invoice_id: true, request_hash: true },
    });
    if (!replay) return false;
    if (replay.invoice_id !== invoiceId || replay.request_hash !== hash) {
      throw new ConflictException({
        code: SETTLEMENT_ERROR_CODES.IDEMPOTENCY_MISMATCH,
        message: 'This idempotency key was already used for another request.',
      });
    }
    return true;
  }

  private row(
    ctx: { tenantId: string; siteId: string; userId?: string },
    invoice: CreditInvoice,
    values: {
      method: PaymentMethod;
      amount: Prisma.Decimal;
      key: string;
      hash: string;
      bookingDate: string;
      reference: string;
    },
  ): Prisma.PaymentUncheckedCreateInput {
    return {
      tenant_id: ctx.tenantId,
      invoice_id: invoice.id,
      site_id: ctx.siteId,
      legal_entity_id: invoice.legal_entity_id!,
      recorded_by_user_id: ctx.userId ?? null,
      status: PaymentStatus.SETTLED,
      method: values.method,
      amount: values.amount,
      currency: 'EUR',
      idempotency_key: values.key,
      request_hash: values.hash,
      transfer_date: new Date(values.bookingDate),
      transfer_reference: values.reference.slice(0, 140),
    };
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
    ctx: { tenantId: string; siteId: string },
    invoiceId: string,
    asTarget = false,
  ): Promise<CreditInvoice> {
    const invoice = await db.invoice.findFirst({
      where: {
        id: invoiceId,
        tenant_id: ctx.tenantId,
        site_id: ctx.siteId,
      },
      select: {
        ...invoiceBalanceSelect(ctx.tenantId),
        id: true,
        status: true,
        invoice_number: true,
        due_date: true,
        customer_id: true,
        legal_entity_id: true,
        site_id: true,
      },
    });
    if (!invoice) {
      if (asTarget) {
        throw transferConflict(
          TRANSFER_ERROR_CODES.CREDIT_OFFSET_TARGET_INVALID,
          'The target invoice cannot receive this credit.',
        );
      }
      throw new NotFoundException('Invoice not found');
    }
    return invoice;
  }

  private async audit(
    tx: Prisma.TransactionClient,
    ctx: { tenantId: string; userId: string },
    paymentId: string,
    action: AuditLogAction,
    before: Prisma.InputJsonObject | null,
    after: Prisma.InputJsonObject,
  ) {
    const actor = this.tenantContext.getAuthenticatedUser();
    await tx.auditLog.create({
      data: {
        tenant_id: ctx.tenantId,
        entity_type: 'Payment',
        entity_id: paymentId,
        action,
        actor_user_id: ctx.userId,
        actor_role: actor?.role ?? null,
        actor_type: AuditActorType.USER,
        before: before ?? Prisma.JsonNull,
        after,
      },
    });
  }
}
