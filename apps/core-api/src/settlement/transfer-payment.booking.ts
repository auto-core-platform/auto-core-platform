import { NotFoundException } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  InvoiceStatus,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  VehicleSaleFinancingKind,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import {
  BAD_DEBT_REASONS,
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../finance/receivables/invoice-balance.js';
import { recordBadDebtRecovery } from '../finance/write-off/bad-debt.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { assertSiteReadAccess } from '../site/site.authorization.js';
import { badDebtPaymentBeforeWriteOff } from './bad-debt.errors.js';
import { SETTLEABLE_INVOICE_STATUSES } from './settlement.constants.js';
import { hasUnfinishedPayment } from './settlement-provider.helpers.js';
import {
  TRANSFER_ERROR_CODES,
  transferBadRequest,
  transferConflict,
} from './transfer-payment.errors.js';

export type FreshInvoice = Prisma.InvoiceGetPayload<{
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
  input: { fromFinancer?: boolean },
): Promise<boolean> {
  if (!input.fromFinancer) return false;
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

/**
 * Status gate shared by the pre-check and the re-check under the lock. A paid invoice still takes money while a
 * part of it is written off as bad debt (AUT-4237).
 */
export function assertInvoiceOpen(
  status: InvoiceStatus,
  badDebt: Prisma.Decimal,
) {
  if (status === InvoiceStatus.PAID && badDebt.gt(0)) return;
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
  // AUT-4237: money for a written-off receivable is accepted on top of the open amount.
  if (amount.gt(balance.outstanding.plus(balance.badDebt))) {
    throw transferConflict(
      TRANSFER_ERROR_CODES.TRANSFER_AMOUNT_EXCEEDS_OUTSTANDING,
      'The amount exceeds the open amount.',
    );
  }
  return balance;
}

/** AUT-4237: money beyond the open amount is a recovery, which cannot predate what it recovers. */
async function assertNotBeforeWriteOff(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
  bookingDate: string,
) {
  const earliest = await tx.invoiceWriteOff.findFirst({
    where: {
      tenant_id: tenantId,
      invoice_id: invoiceId,
      reason: { in: [...BAD_DEBT_REASONS] },
      reversed_on: null,
    },
    orderBy: { uncollectible_on: 'asc' },
    select: { uncollectible_on: true },
  });
  const since = earliest?.uncollectible_on?.toISOString().slice(0, 10);
  if (since && bookingDate < since) throw badDebtPaymentBeforeWriteOff();
}

export async function resolveTransferScope(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  siteContext: SiteContextService,
) {
  const tenantId = await tenantContext.getTenantId();
  const siteId = await siteContext.getSiteId();
  await assertSiteReadAccess(prisma, tenantContext, tenantId, siteId);
  return { tenantId, siteId };
}

export async function loadTransferInvoice(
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

type TransferActor = {
  tenantId: string;
  userId: string;
  userRole: string | null;
};

export async function auditTransferPayment(
  tx: Prisma.TransactionClient,
  actor: TransferActor,
  paymentId: string,
  action: AuditLogAction,
  values: {
    before: Prisma.InputJsonObject | null;
    after: Prisma.InputJsonObject;
  },
) {
  await tx.auditLog.create({
    data: {
      tenant_id: actor.tenantId,
      entity_type: 'Payment',
      entity_id: paymentId,
      action,
      actor_user_id: actor.userId,
      actor_role: actor.userRole,
      actor_type: AuditActorType.USER,
      before: values.before ?? Prisma.JsonNull,
      after: values.after,
    },
  });
}

export type TransferLine = TransferActor & {
  siteId: string;
  invoiceId: string;
  amount: Prisma.Decimal;
  idempotencyKey: string;
  requestHash: string;
  bookingDate: string;
  reference: string;
  fromFinancer?: boolean;
  /** Throws to ask back before the line is written (unusual booking date). */
  assertConfirmed?: (invoice: FreshInvoice) => void;
};

/**
 * Books one manual transfer onto one invoice. The caller holds the finance settings and site locks, so the
 * balance read here cannot change before the payment is written.
 */
export async function bookTransferLine(
  tx: Prisma.TransactionClient,
  line: TransferLine,
): Promise<void> {
  const { tenantId, siteId, invoiceId, amount } = line;
  const fresh = await loadTransferInvoice(tx, tenantId, siteId, invoiceId);
  assertInvoiceOpen(fresh.status, computeInvoiceBalance(fresh).badDebt);
  const balance = assertTransferAmount(fresh, amount);
  if (await hasUnfinishedPayment(tx, tenantId, invoiceId)) {
    throw transferPaymentPending();
  }
  const recovered = Prisma.Decimal.max(0, amount.minus(balance.outstanding));
  if (recovered.gt(0)) {
    await assertNotBeforeWriteOff(tx, tenantId, invoiceId, line.bookingDate);
  }
  line.assertConfirmed?.(fresh);
  const payment = await tx.payment.create({
    data: {
      tenant_id: tenantId,
      invoice_id: invoiceId,
      site_id: siteId,
      legal_entity_id: fresh.legal_entity_id!,
      recorded_by_user_id: line.userId,
      status: PaymentStatus.SETTLED,
      method: PaymentMethod.BANK_TRANSFER,
      amount,
      currency: 'EUR',
      idempotency_key: line.idempotencyKey,
      request_hash: line.requestHash,
      from_financer: await isLoanInvoice(tx, tenantId, invoiceId, line),
      transfer_date: new Date(line.bookingDate),
      transfer_reference: line.reference,
      // Status to restore when the transfer is reversed.
      bank_reopen_status: fresh.status,
    },
  });
  if (recovered.gt(0)) {
    await recordBadDebtRecovery(tx, {
      payment,
      amount: recovered,
      bookedOn: new Date(line.bookingDate),
    });
  }
  // Closing the open amount pays the invoice; on a written-off one, only recovering all of it does.
  const covered = amount.gte(
    balance.outstanding.gt(0) ? balance.outstanding : balance.badDebt,
  );
  if (covered && fresh.status !== InvoiceStatus.PAID) {
    await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
      id: invoiceId,
      tenantId,
      from: fresh.status,
      to: InvoiceStatus.PAID,
      conflictMessage: 'Invoice was already transitioned by another request',
    });
  }
  await auditTransferPayment(tx, line, payment.id, AuditLogAction.CREATE, {
    before: null,
    after: {
      invoice_id: invoiceId,
      method: PaymentMethod.BANK_TRANSFER,
      source: 'MANUAL_TRANSFER',
      status: PaymentStatus.SETTLED,
      amount: amount.toFixed(2),
      transfer_date: line.bookingDate,
      transfer_reference: line.reference,
      outstanding_after: Prisma.Decimal.max(
        0,
        balance.outstanding.minus(amount),
      ).toFixed(2),
      ...(recovered.gt(0) ? { bad_debt_recovered: recovered.toFixed(2) } : {}),
    },
  });
}
