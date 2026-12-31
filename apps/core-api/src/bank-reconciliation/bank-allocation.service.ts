import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  BankTransactionStatus,
  InvoiceStatus,
  InvoiceWriteOffReason,
  PaymentMethod,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import type { BankTransaction, Payment } from '@prisma/client';
import { createHash } from 'node:crypto';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  lockFinanceSettings,
  isInLockedFiscalPeriod,
  lockFinanceSettingsAndAssertOpen,
} from '../finance/fiscal-lock.helpers.js';
import { loadLegalEntityLockDate } from '../finance/legal-entity-finance-settings.helpers.js';
import { resolveReversalDay } from '../finance/reversal-day.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { hasUnfinishedPayment } from '../settlement/settlement-provider.helpers.js';
import {
  lockSites,
  lockSitesBeforeFinanceSettings,
} from '../site/document-retarget.helpers.js';
import {
  bankVersionOf,
  type BankTransactionActionDto,
  type ConfirmBankReturnDto,
  type FileBankLegacyItemDto,
  type ConfirmBankTransactionDto,
  type FileBankCustomerCreditDto,
  type FileBankSupplierBonusDto,
  type IgnoreBankTransactionDto,
  type LinkBankPaymentDto,
  type UndoBankTransactionDto,
} from './bank-matching.dto.js';
import {
  assertAllBankInvoices,
  assertBankBookingNotFuture,
  assertBankVersion,
  bankAllocationExceedsBalance,
  bankAllocationExceedsTransfer,
  bankAllocationInvalidAmount,
  bankForeignCurrency,
  bankInvoiceNotFound,
  bankDuplicateManualPayment,
  bankInvoiceNotOpen,
  bankMatchConflict,
  bankUnlinkExported,
  bankSettlementPending,
  bankPeriodLocked,
  bankUndoInvoiceChanged,
  bankUndoNotLatest,
  bankWriteOffNotPossible,
  invalidBankAllocation,
} from './bank-matching.errors.js';
import {
  BANK_OPEN_INVOICE_STATUSES,
  hasPendingSettlement,
  loadBankAccess,
  loadBankInvoices,
  loadBankTransaction,
  outstanding,
  type BankInvoice,
} from './bank-matching.query.js';
import { isAllocatableCredit } from './bank-outstanding.js';
import { BANK_IGNORE_EVENT } from './bank-ignore-info.js';
import { callerHoldsPermission } from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { forbiddenPermission } from '../permissions/forbidden-permission.js';
import {
  BANK_LEGACY_FILING_REASON,
  canFileAsLegacy,
  loadLegacyOpenItemHints,
  reverseLegacyFiling,
} from './bank-legacy-filing.js';
import { isReturnTarget } from './bank-return-debit.js';
import {
  advanceSiteId,
  releaseSupplierCredits,
  reverseCustomerAdvance,
  settleSupplierCredits,
} from './bank-customer-money.js';
import { saveIgnoreRule } from './bank-ignore-rules.js';
import { isFinancerTransfer } from './bank-financer.js';
import {
  BankPayableService,
  isSupplierDebit,
  type DebitAllocation,
} from './bank-payable.service.js';
import type {
  BankCollectiveOptionsDto,
  ConfirmBankCollectiveDto,
} from './bank-collective.dto.js';
import { BankCollectiveService } from './bank-collective.service.js';
import {
  hasRecordedTransferOfAmount,
  recordedTransferWhere,
} from './bank-recorded-transfers.js';
import { exportedAsManual } from './bank-export-csv.js';
import {
  planWriteOffs,
  balanceAfterWriteOff,
  recordWriteOff,
  writeOffRequests,
  reverseWriteOffs,
  type PlannedWriteOff,
} from './bank-write-off.js';
import {
  invoiceMatchEvidence,
  settledTransferPayments,
  unallocatedAmount,
} from './bank-suggestions.service.js';

type ActionContext = {
  tx: Prisma.TransactionClient;
  transfer: BankTransaction;
  access: Awaited<ReturnType<typeof loadBankAccess>>;
  payments: Payment[];
  /** AUT-2914: payments on incoming bills that settle a debit (instead of invoice payments). */
  debitAllocations?: DebitAllocation[];
};

type Allocation = {
  invoiceId: string;
  amount: string | null;
  writeOff?: InvoiceWriteOffReason;
};
type ConfirmCommand = {
  version: number;
  source: NonNullable<ConfirmBankTransactionDto['source']>;
  /** Not part of the hash: a retry with the decision made is still the same request. */
  acknowledgeRecordedTransfer: boolean;
  allocations: Allocation[];
  hash: string;
};

/** An untouched EUR credit that can be filed without an invoice. */
function assertFileableCredit(context: ActionContext, version: number) {
  const { transfer, payments } = context;
  assertBankVersion(transfer.version, version);
  if (
    transfer.status !== BankTransactionStatus.UNMATCHED ||
    transfer.currency !== 'EUR' ||
    !isAllocatableCredit(transfer) ||
    payments.length
  ) {
    throw bankMatchConflict();
  }
}

/** A manual transfer (value date set) that was connected to a statement line; bank allocations never carry one. */
function isLinkedRecordedTransfer(payment: Payment) {
  return payment.transfer_date !== null;
}

function writeOffAudit(writeOff: PlannedWriteOff | undefined) {
  return writeOff
    ? {
        writeOff: {
          reason: writeOff.reason,
          amount: writeOff.amount.toFixed(2),
          tax: writeOff.tax.toFixed(2),
        },
      }
    : {};
}

/**
 * An exported statement link stays. A transfer exported as `Manuell` before it was linked may be unlinked again: the
 * file never named a statement line, and a linked payment cannot be reversed on the invoice.
 */
async function assertUnlinkable(
  { tx, access }: ActionContext,
  { id, bank_export_batch_id }: Payment,
) {
  if (!bank_export_batch_id) return;
  const batch = await tx.bankExportBatch.findFirst({
    where: { tenant_id: access.tenantId, id: bank_export_batch_id },
    select: { content: true },
  });
  if (!batch || !exportedAsManual(batch.content, id)) {
    throw bankUnlinkExported();
  }
}

function fingerprint(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function confirmCommand(dto: ConfirmBankTransactionDto): ConfirmCommand {
  if (Boolean(dto.invoiceId) === Boolean(dto.allocations))
    throw invalidBankAllocation();

  const allocations: Allocation[] = dto.invoiceId
    ? [{ invoiceId: dto.invoiceId, amount: null, writeOff: dto.writeOff }]
    : (dto.allocations ?? []).map(({ invoiceId, amount, writeOff }) => ({
        invoiceId,
        amount: new Prisma.Decimal(amount).toFixed(2),
        writeOff,
      }));
  allocations.sort((a, b) => a.invoiceId.localeCompare(b.invoiceId));
  if (allocations.some(({ amount }) => amount === '0.00')) {
    throw bankAllocationInvalidAmount();
  }
  if (
    new Set(allocations.map(({ invoiceId }) => invoiceId)).size !==
    allocations.length
  ) {
    throw invalidBankAllocation();
  }

  const source = dto.source ?? 'MANUAL';
  return {
    version: bankVersionOf(dto),
    source,
    acknowledgeRecordedTransfer: dto.acknowledgeRecordedTransfer === true,
    allocations,
    hash: fingerprint({ allocations, source }),
  };
}

const REVISION_V2 = 'v2:';

// Optimistic concurrency fingerprint. Finalized credit notes are deliberately not part of it (AUT-2659): they
// never touch the invoice row and the undo recomputes the balance with them anyway.
function invoiceRevision(invoice: BankInvoice, excludePayment?: string) {
  return (
    REVISION_V2 +
    fingerprint({
      updatedAt: invoice.updatedAt,
      status: invoice.status,
      gross: invoice.total_gross,
      payments: invoice.payments.filter(({ id }) => id !== excludePayment),
    })
  );
}

// Rows stored before v2 hashed the credit notes finalized at that time; later credits must not invalidate them.
function legacyInvoiceRevision(
  invoice: BankInvoice,
  payment: { id: string; createdAt: Date },
) {
  return fingerprint({
    updatedAt: invoice.updatedAt,
    status: invoice.status,
    gross: invoice.total_gross,
    credits: invoice.credit_notes
      .filter(
        ({ finalized_at }) =>
          !finalized_at || finalized_at <= payment.createdAt,
      )
      .map(({ id, total_gross }) => ({ id, total_gross })),
    payments: invoice.payments.filter(({ id }) => id !== payment.id),
  });
}

function matchesStoredRevision(
  invoice: BankInvoice,
  payment: {
    id: string;
    createdAt: Date;
    bank_invoice_revision: string | null;
  },
) {
  return payment.bank_invoice_revision?.startsWith(REVISION_V2)
    ? invoiceRevision(invoice, payment.id) === payment.bank_invoice_revision
    : legacyInvoiceRevision(invoice, payment) === payment.bank_invoice_revision;
}

// AUT-2907: payments count on the booking day of the bank transfer, not on the invoice date.
async function assertBookingDayOpen(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
  bookingDate: Date,
) {
  await lockFinanceSettingsAndAssertOpen(
    tx,
    tenantId,
    new Date(bookingDate.toISOString().slice(0, 10)),
    legalEntityId,
  );
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

async function assertUndoPeriodOpen(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
  bookingDate: Date,
) {
  try {
    await assertBookingDayOpen(tx, tenantId, legalEntityId, bookingDate);
  } catch (error) {
    if (
      error instanceof UnprocessableEntityException &&
      (error.getResponse() as { code?: string }).code === 'FISCAL_PERIOD_LOCKED'
    ) {
      throw bankPeriodLocked(
        (error.getResponse() as { lockDay?: string }).lockDay,
      );
    }
    throw error;
  }
}

/**
 * AUT-4612: the booking day of new allocations when it is not the statement day. A line that was corrected (an earlier
 * allocation reversed) and whose statement day is locked is booked on the day of that correction. Null otherwise.
 */
async function correctionBookingDay(
  tx: Prisma.TransactionClient,
  transfer: BankTransaction,
): Promise<Date | null> {
  const reversal = await tx.payment.findFirst({
    where: {
      tenant_id: transfer.tenant_id,
      bank_transaction_id: transfer.id,
      status: PaymentStatus.REVERSED,
      reversed_on: { not: null },
    },
    orderBy: { bank_reversed_at: 'desc' },
    select: { reversed_on: true },
  });
  if (!reversal?.reversed_on) return null;
  const lockDate = await loadLegalEntityLockDate(
    tx,
    transfer.tenant_id,
    transfer.legal_entity_id,
  );
  return isInLockedFiscalPeriod(transfer.booking_date, lockDate)
    ? reversal.reversed_on
    : null;
}

/** The site of an issued invoice or a booked payment never changes, so it can be read before the locks. */
async function invoiceSiteIds(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceIds: string[],
): Promise<string[]> {
  const invoices = await tx.invoice.findMany({
    where: { tenant_id: tenantId, id: { in: invoiceIds } },
    select: { site_id: true },
  });
  return invoices.flatMap(({ site_id }) => site_id ?? []);
}

async function paymentSiteIds(
  tx: Prisma.TransactionClient,
  tenantId: string,
  paymentId: string,
): Promise<string[]> {
  const payments = await tx.payment.findMany({
    where: { tenant_id: tenantId, id: paymentId },
    select: { site_id: true },
  });
  return payments.map(({ site_id }) => site_id);
}

/**
 * Asserts the booking day of new allocations is open: `day` is the statement day, or the correction day (AUT-4612),
 * which `bookedOn` then stores on the payment.
 */
async function assertAllocationDayOpen(
  tx: Prisma.TransactionClient,
  transfer: BankTransaction,
): Promise<{ bookedOn: Date | null; day: Date }> {
  const bookedOn = await correctionBookingDay(tx, transfer);
  const assertOpen = bookedOn ? assertUndoPeriodOpen : assertBookingDayOpen;
  const day = bookedOn ?? transfer.booking_date;
  await assertOpen(tx, transfer.tenant_id, transfer.legal_entity_id, day);
  return { bookedOn, day };
}

function debitResponse(context: ActionContext): BankTransactionActionDto {
  const { transfer, debitAllocations = [] } = context;
  const paid = debitAllocations.reduce(
    (sum, allocation) => sum.plus(allocation.amount),
    new Prisma.Decimal(0),
  );
  return {
    id: transfer.id,
    status: transfer.status,
    version: transfer.version,
    unallocatedAmount: transfer.amount.minus(paid).toFixed(2),
    allocations: debitAllocations,
  };
}

function assertOpenSupplierDebit(transfer: BankTransaction) {
  if (transfer.currency !== 'EUR') throw bankForeignCurrency();
  if (
    !isSupplierDebit(transfer) ||
    transfer.status !== BankTransactionStatus.UNMATCHED
  ) {
    throw bankMatchConflict();
  }
}

function actionResponse(context: ActionContext): BankTransactionActionDto {
  if (isSupplierDebit(context.transfer)) return debitResponse(context);
  const { transfer, payments, access } = context;
  return {
    id: transfer.id,
    status: transfer.status,
    version: transfer.version,
    unallocatedAmount: unallocatedAmount(transfer, payments).toFixed(2),
    allocations: payments
      .filter((payment) => access.siteIds.includes(payment.site_id))
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((payment) => ({
        id: payment.id,
        invoiceId: payment.invoice_id,
        amount: payment.amount.toFixed(2),
      })),
  };
}

// A balance left open keeps (or restores) the invoice's open status: FINALIZED is never lifted to ISSUED.
async function updateInvoice(
  context: ActionContext,
  invoice: BankInvoice,
  balance: Prisma.Decimal,
  openStatus: InvoiceStatus,
): Promise<BankInvoice> {
  const status = balance.gt(0) ? openStatus : InvoiceStatus.PAID;
  const updatedAt = new Date(
    Math.max(Date.now(), invoice.updatedAt.getTime() + 1),
  );
  const result = await context.tx.invoice.updateMany({
    where: {
      id: invoice.id,
      tenant_id: context.access.tenantId,
      site_id: { in: context.access.siteIds },
      legal_entity_id: context.transfer.legal_entity_id,
      updatedAt: invoice.updatedAt,
      status: invoice.status,
    },
    data: { status, updatedAt },
  });
  if (result.count !== 1) throw bankMatchConflict();
  return { ...invoice, status, updatedAt };
}

function buildAllocationPlan(
  context: ActionContext,
  command: ConfirmCommand,
  invoices: BankInvoice[],
) {
  const available = unallocatedAmount(context.transfer, context.payments);
  const invoicesById = new Map(
    invoices.map((invoice) => [invoice.id, invoice]),
  );
  const plan = command.allocations.map((line) => {
    const invoice = invoicesById.get(line.invoiceId);
    if (!invoice) throw bankInvoiceNotFound();
    const balance = outstanding(invoice);
    const amount =
      line.amount === null
        ? Prisma.Decimal.min(balance, available)
        : new Prisma.Decimal(line.amount);
    if (!BANK_OPEN_INVOICE_STATUSES.includes(invoice.status)) {
      throw bankInvoiceNotOpen(invoice.status);
    }
    if (hasPendingSettlement(invoice)) throw bankSettlementPending();
    if (!amount.gt(0)) throw bankAllocationInvalidAmount();
    if (amount.gt(balance)) throw bankAllocationExceedsBalance();
    return { invoice, amount, balance, writeOff: line.writeOff };
  });

  if (unallocatedAmount(context.transfer, [...context.payments, ...plan]).lt(0))
    throw bankAllocationExceedsTransfer();
  return plan;
}

function isMatchingRetry(context: ActionContext, command: ConfirmCommand) {
  if (context.transfer.version !== command.version + 1) return false;
  const latest = context.payments.filter(
    (payment) => payment.bank_confirm_version === context.transfer.version,
  );
  return (
    latest.length === command.allocations.length &&
    latest.every((payment) => payment.request_hash === command.hash)
  );
}

// One allocation, the latest confirmation batch, or (a returned direct debit) every settled allocation.
function paymentsToReverse(
  payments: Payment[],
  allocationId: string | undefined,
  all = false,
) {
  if (all) return payments;
  if (allocationId) return payments.filter(({ id }) => id === allocationId);
  const latest = Math.max(
    ...payments.map((payment) => payment.bank_confirm_version ?? 0),
  );
  return payments.filter((payment) => payment.bank_confirm_version === latest);
}

type UndoFinish = {
  status: BankTransactionStatus;
  after: Prisma.InputJsonObject;
};

type ReverseOptions = {
  all?: boolean;
  finish?: UndoFinish;
  /** AUT-4612: the day the user entered for a correction; today if omitted. */
  reversalDate?: string;
  /** AUT-4612: booking day of a returned direct debit, taken from the bank statement. */
  returnDay?: Date;
};

/** AUT-4612: the reversal's own booking day, refused when its period is locked. */
async function openReversalDay(
  { tx, access, transfer }: ActionContext,
  booked: Payment[],
  { returnDay, reversalDate }: ReverseOptions,
): Promise<Date> {
  const day =
    returnDay ??
    resolveReversalDay(
      reversalDate,
      booked.map((payment) =>
        isoDay(payment.booked_on ?? transfer.booking_date),
      ),
    );
  await assertUndoPeriodOpen(
    tx,
    access.tenantId,
    transfer.legal_entity_id,
    day,
  );
  return day;
}

// A plain undo reopens or keeps the transfer; a returned direct debit settles it as given.
function undoOutcome(
  selected: Payment[],
  remaining: number,
  unlinkedIds: string[],
  finish: UndoFinish | undefined,
): UndoFinish {
  if (finish) return finish;
  return {
    status: remaining
      ? BankTransactionStatus.MATCHED
      : BankTransactionStatus.UNMATCHED,
    after: {
      event: 'bank_reconciliation.undo',
      allocations: selected.map((payment) => ({
        id: payment.id,
        invoiceId: payment.invoice_id,
        amount: payment.amount.toFixed(2),
      })),
      unlinkedIds,
    },
  };
}

@Injectable()
export class BankAllocationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly payables: BankPayableService,
    private readonly permissions: PermissionResolver,
    private readonly collective: BankCollectiveService,
  ) {}

  /** AUT-4617: open bills and credits of one supplier for a debit, with what ACP would tick. */
  async collectiveOptions(
    id: string,
    vendorId: string | undefined,
  ): Promise<BankCollectiveOptionsDto> {
    const canOverrideSkonto = await this.canOverrideSkonto();
    return this.runAction(id, async ({ tx, transfer }) => {
      assertOpenSupplierDebit(transfer);
      return {
        ...(await this.collective.options(tx, transfer, vendorId)),
        canOverrideSkonto,
      };
    });
  }

  /** AUT-4617: one debit settles several bills of a supplier less their credits, all or nothing. */
  async confirmCollective(
    id: string,
    dto: ConfirmBankCollectiveDto,
  ): Promise<BankTransactionActionDto> {
    const canOverrideSkonto = await this.canOverrideSkonto();
    return this.runAction(id, (context) =>
      this.bookCollective(context, dto, canOverrideSkonto),
    );
  }

  private canOverrideSkonto() {
    return callerHoldsPermission(
      this.tenantContext,
      this.permissions,
      'purchase.invoice.skonto_override',
    );
  }

  private async bookCollective(
    context: ActionContext,
    dto: ConfirmBankCollectiveDto,
    canOverrideSkonto: boolean,
  ) {
    const { tx, transfer, access } = context;
    if (await this.collective.isBooked(context, dto)) {
      return debitResponse({
        ...context,
        debitAllocations: await this.payables.allocations(
          tx,
          access.tenantId,
          transfer.id,
        ),
      });
    }
    assertBankVersion(transfer.version, dto.expectedVersion);
    assertOpenSupplierDebit(transfer);
    assertBankBookingNotFuture(transfer.booking_date);
    await assertBookingDayOpen(
      tx,
      access.tenantId,
      transfer.legal_entity_id,
      transfer.booking_date,
    );
    const { allocations, audit } = await this.collective.book(
      context,
      dto,
      canOverrideSkonto,
    );
    return this.commitAction(
      { ...context, debitAllocations: allocations },
      BankTransactionStatus.MATCHED,
      {
        event: 'bank_reconciliation.confirm_collective',
        ...(JSON.parse(JSON.stringify(audit)) as Prisma.InputJsonObject),
      },
    );
  }

  confirm(
    id: string,
    dto: ConfirmBankTransactionDto,
  ): Promise<BankTransactionActionDto> {
    const command = confirmCommand(dto);
    return this.runAction(
      id,
      (context) => this.allocate(context, command),
      (tx, tenantId) =>
        invoiceSiteIds(
          tx,
          tenantId,
          command.allocations.map(({ invoiceId }) => invoiceId),
        ),
    );
  }

  undo(
    id: string,
    dto: UndoBankTransactionDto,
  ): Promise<BankTransactionActionDto> {
    return this.runAction(id, async (context) => {
      assertBankVersion(context.transfer.version, bankVersionOf(dto));
      if (
        isSupplierDebit(context.transfer) &&
        context.transfer.status !== BankTransactionStatus.IGNORED
      ) {
        return this.reverseDebit(context, dto);
      }
      if (
        context.transfer.status === BankTransactionStatus.IGNORED &&
        !dto.allocationId
      ) {
        await this.assertNotTakenBackByReturn(context);
        await reverseLegacyFiling(
          context.tx,
          context.access.tenantId,
          context.transfer.id,
        );
        await reverseCustomerAdvance(
          context.tx,
          context.access.tenantId,
          context.transfer.id,
        );
        await releaseSupplierCredits(
          context.tx,
          context.access.tenantId,
          context.transfer.id,
        );
        return this.commitAction(context, BankTransactionStatus.UNMATCHED, {
          event: 'bank_reconciliation.restore',
        });
      }
      return this.reverse(context, dto.allocationId, {
        reversalDate: dto.reversalDate,
      });
    });
  }

  /** AUT-2913: connect a transfer recorded by hand to this statement line; nothing is booked again. */
  link(id: string, dto: LinkBankPaymentDto): Promise<BankTransactionActionDto> {
    return this.runAction(
      id,
      (context) => this.linkRecorded(context, dto),
      (tx, tenantId) => paymentSiteIds(tx, tenantId, dto.paymentId),
    );
  }

  ignore(
    id: string,
    dto: IgnoreBankTransactionDto,
  ): Promise<BankTransactionActionDto> {
    return this.runAction(id, async (context) => {
      assertBankVersion(context.transfer.version, bankVersionOf(dto));
      // AUT-2914: an open debit without a booked bill payment can be ignored like a credit.
      if (
        !context.transfer.is_credit &&
        (
          await this.payables.allocations(
            context.tx,
            context.access.tenantId,
            context.transfer.id,
          )
        ).length
      ) {
        throw bankMatchConflict();
      }
      if (
        context.transfer.status !== BankTransactionStatus.UNMATCHED ||
        context.payments.length
      ) {
        throw bankMatchConflict();
      }
      if (dto.remember) {
        await saveIgnoreRule(
          context.tx,
          context.transfer,
          dto.reason.trim(),
          context.access.userId,
        );
      }
      return this.commitAction(context, BankTransactionStatus.IGNORED, {
        event: 'bank_reconciliation.ignore',
        reason: dto.reason.trim(),
      });
    });
  }

  /** AUT-2925: keep money without an invoice as credit of a customer. No invoice and no tax. */
  fileCustomerCredit(
    id: string,
    dto: FileBankCustomerCreditDto,
  ): Promise<BankTransactionActionDto> {
    return this.runAction(id, async (context) => {
      const { tx, transfer, access } = context;
      assertFileableCredit(context, bankVersionOf(dto));
      const customer = await tx.customer.findFirst({
        where: { id: dto.customerId, tenant_id: access.tenantId },
        select: { id: true },
      });
      if (!customer) throw new NotFoundException('Customer not found');
      const siteId = await advanceSiteId(
        tx,
        access.tenantId,
        transfer.legal_entity_id,
        access.siteIds,
      );
      if (!siteId) throw bankMatchConflict();
      await tx.customerAdvance.create({
        data: {
          tenant_id: access.tenantId,
          legal_entity_id: transfer.legal_entity_id,
          site_id: siteId,
          customer_id: customer.id,
          bank_transaction_id: transfer.id,
          amount: transfer.amount,
          remaining_amount: transfer.amount,
          received_on: transfer.booking_date,
          reference_text: transfer.reference_text,
          created_by_user_id: access.userId,
        },
      });
      return this.commitAction(context, BankTransactionStatus.IGNORED, {
        event: BANK_IGNORE_EVENT,
        filedAs: 'CUSTOMER_CREDIT',
        customerId: customer.id,
      });
    });
  }

  /** AUT-2925: a supplier paid a bonus; the credit notes recorded with their documents carry the tax split. */
  fileSupplierBonus(
    id: string,
    dto: FileBankSupplierBonusDto,
    /** Records credit notes from a new document in the same transaction: all or nothing. */
    recordNotes?: (tx: Prisma.TransactionClient) => Promise<string[]>,
  ): Promise<BankTransactionActionDto> {
    return this.runAction(id, async (context) => {
      assertFileableCredit(context, bankVersionOf(dto));
      const recorded = recordNotes ? await recordNotes(context.tx) : [];
      await settleSupplierCredits(context.tx, context.transfer, [
        ...dto.creditNoteIds,
        ...recorded,
      ]);
      return this.commitAction(context, BankTransactionStatus.IGNORED, {
        event: BANK_IGNORE_EVENT,
        filedAs: 'SUPPLIER_BONUS',
        creditNoteIds: dto.creditNoteIds,
      });
    });
  }

  /** AUT-2978: file a credit under an open item of the previous system; no payment, the item stays unchanged. */
  async fileLegacy(
    id: string,
    dto: FileBankLegacyItemDto,
  ): Promise<BankTransactionActionDto> {
    if (
      !(await callerHoldsPermission(
        this.tenantContext,
        this.permissions,
        'legacy_open_item.read',
      ))
    ) {
      throw forbiddenPermission();
    }
    return this.runAction(id, (context) => this.createFiling(context, dto));
  }

  private async createFiling(
    context: ActionContext,
    dto: FileBankLegacyItemDto,
  ) {
    const { tx, transfer, access, payments } = context;
    assertBankVersion(transfer.version, bankVersionOf(dto));
    if (
      !isAllocatableCredit(transfer) ||
      !canFileAsLegacy(transfer, payments)
    ) {
      throw bankMatchConflict();
    }
    const item = (await loadLegacyOpenItemHints(tx, transfer)).find(
      (hint) => hint.id === dto.legacyDocumentId,
    );
    if (!item) throw bankMatchConflict();
    await tx.bankLegacyFiling.create({
      data: {
        tenant_id: access.tenantId,
        legal_entity_id: transfer.legal_entity_id,
        bank_transaction_id: transfer.id,
        legacy_document_id: item.id,
        doc_no: item.docNo,
      },
    });
    return this.commitAction(context, BankTransactionStatus.IGNORED, {
      event: BANK_IGNORE_EVENT,
      reason: BANK_LEGACY_FILING_REASON,
      legacyDocNo: item.docNo,
    });
  }

  // A payment a return debit took back must stay settled: restoring it would let it be matched twice.
  private async assertNotTakenBackByReturn(context: ActionContext) {
    const { tx, transfer, access } = context;
    const taken = await tx.bankTransaction.findFirst({
      where: {
        tenant_id: access.tenantId,
        legal_entity_id: transfer.legal_entity_id,
        returns_transaction_id: transfer.id,
      },
      select: { id: true },
    });
    if (taken) throw bankMatchConflict();
  }

  /** AUT-2912: a returned direct debit reopens the invoice of the credit it takes back and settles both rows. */
  confirmReturn(
    id: string,
    dto: ConfirmBankReturnDto,
  ): Promise<BankTransactionActionDto> {
    return this.runAction(id, (context) => this.settleReturn(context, dto));
  }

  private async settleReturn(
    context: ActionContext,
    dto: ConfirmBankReturnDto,
  ) {
    const { tx, transfer, access } = context;
    assertBankVersion(transfer.version, bankVersionOf(dto));
    if (!transfer.is_return_debit || transfer.status !== 'UNMATCHED') {
      throw bankMatchConflict();
    }
    const original = await loadBankTransaction(
      tx,
      access.tenantId,
      dto.originalTransactionId,
      access.legalEntityIds,
    );
    const originalPayments = await settledTransferPayments(tx, original);
    // A manual transfer linked later keeps the invoice paid when unlinked: not a return target (AUT-2913).
    if (
      !isReturnTarget(transfer, original) ||
      !originalPayments.length ||
      originalPayments.some(isLinkedRecordedTransfer)
    ) {
      throw bankMatchConflict();
    }
    const reopened = originalPayments.map((payment) => ({
      id: payment.id,
      invoiceId: payment.invoice_id,
      amount: payment.amount.toFixed(2),
    }));
    await this.reverse(
      { tx, transfer: original, access, payments: originalPayments },
      undefined,
      {
        all: true,
        // AUT-4612: the return is booked on its own statement day; the original month may be locked.
        returnDay: transfer.booking_date,
        finish: {
          status: BankTransactionStatus.IGNORED,
          after: {
            event: BANK_IGNORE_EVENT,
            returnDebitId: transfer.id,
          },
        },
      },
    );
    return this.commitAction(
      context,
      BankTransactionStatus.MATCHED,
      {
        event: 'bank_reconciliation.return_debit_confirm',
        originalTransactionId: original.id,
        reopened,
      },
      { returns_transaction_id: original.id },
    );
  }

  /** AUT-2925: refuses a transfer whose booking day cannot be allocated, before anything is issued for it. */
  assertBookable(id: string): Promise<void> {
    return this.runAction(id, async ({ tx, transfer }) => {
      assertBankBookingNotFuture(transfer.booking_date);
      await assertAllocationDayOpen(tx, transfer);
    });
  }

  private async runAction<T = BankTransactionActionDto>(
    id: string,
    action: (context: ActionContext) => Promise<T>,
    /** Sites whose payments the action writes; locked before the finance settings, like every payment. */
    siteIdsOf?: (
      tx: Prisma.TransactionClient,
      tenantId: string,
    ) => Promise<string[]>,
  ): Promise<T> {
    const tenantId = await this.tenantContext.getTenantId();
    return this.prisma.$transaction(async (tx) => {
      // Only the lock: access, state and active site are checked by the action, under both locks.
      if (siteIdsOf) {
        await lockSites(
          tx,
          tenantId,
          await siteIdsOf(tx, tenantId),
          'FOR NO KEY UPDATE',
        );
      }
      await lockFinanceSettings(tx, tenantId);
      const settings = await tx.financeSettings.findFirst({
        where: { tenant_id: tenantId },
        select: { bank_reconciliation_enabled: true },
      });
      if (!settings?.bank_reconciliation_enabled) throw new NotFoundException();

      const access = await loadBankAccess(tx, this.tenantContext, tenantId);
      const transfer = await loadBankTransaction(
        tx,
        tenantId,
        id,
        access.legalEntityIds,
      );
      const payments = await settledTransferPayments(tx, transfer);
      return action({ tx, transfer, access, payments });
    });
  }

  private async allocate(context: ActionContext, command: ConfirmCommand) {
    if (isSupplierDebit(context.transfer))
      return this.confirmDebit(context, command);
    const { tx, transfer, access } = context;
    if (isMatchingRetry(context, command)) return actionResponse(context);
    assertBankVersion(transfer.version, command.version);
    assertBankBookingNotFuture(transfer.booking_date);
    if (transfer.currency !== 'EUR') throw bankForeignCurrency();
    if (
      transfer.status === BankTransactionStatus.IGNORED ||
      !isAllocatableCredit(transfer)
    ) {
      throw bankMatchConflict();
    }

    const invoices = await loadBankInvoices(tx, context, {
      ids: command.allocations.map(({ invoiceId }) => invoiceId),
    });
    const plan = buildAllocationPlan(context, command, invoices);
    if (!command.acknowledgeRecordedTransfer) {
      for (const { invoice, amount } of plan) {
        const recorded = await hasRecordedTransferOfAmount(tx, {
          transfer,
          siteIds: access.siteIds,
          invoiceId: invoice.id,
          amount,
        });
        if (recorded) throw bankDuplicateManualPayment();
      }
    }
    const { bookedOn, day } = await assertAllocationDayOpen(tx, transfer);
    const evidence = await invoiceMatchEvidence(
      tx,
      {
        transfer,
        siteIds: access.siteIds,
        availableAmount: unallocatedAmount(transfer, context.payments),
      },
      invoices,
    );
    // Held since the start of the action; asserts that the sites are active.
    await lockSitesBeforeFinanceSettings(
      tx,
      access.tenantId,
      invoices.map(({ site_id }) => site_id!),
    );
    const writeOffs = await planWriteOffs(tx, {
      tenantId: access.tenantId,
      transferRest: unallocatedAmount(transfer, [...context.payments, ...plan]),
      requests: writeOffRequests(plan),
    });

    const created = [];
    for (const line of plan) {
      // Checked under the site lock: an open Storno blocks the next payment.
      if (await hasUnfinishedPayment(tx, access.tenantId, line.invoice.id)) {
        throw bankSettlementPending();
      }
      const writeOff = writeOffs.get(line.invoice.id);
      const payment = await this.createPayment(context, command, bookedOn, {
        ...line,
        balance: balanceAfterWriteOff(line.balance, writeOff),
      });
      await recordWriteOff(tx, {
        payment,
        bookingDate: day,
        writeOff,
      });
      created.push(payment);
    }

    return this.commitAction(
      { ...context, payments: [...context.payments, ...created] },
      BankTransactionStatus.MATCHED,
      {
        event: 'bank_reconciliation.confirm',
        source: command.source,
        allocations: created.map((payment) => ({
          id: payment.id,
          invoiceId: payment.invoice_id,
          amount: payment.amount.toFixed(2),
          evidence: evidence.get(payment.invoice_id)?.reasons ?? [],
          ...writeOffAudit(writeOffs.get(payment.invoice_id)),
        })),
      },
    );
  }

  // AUT-2914: a debit settles one incoming bill; the amount is always the debited amount.
  private async confirmDebit(context: ActionContext, command: ConfirmCommand) {
    const { tx, transfer, access } = context;
    const line = command.allocations[0];
    if (command.allocations.length !== 1) throw invalidBankAllocation();
    // A debit settles an incoming bill; only invoices can be written off.
    if (line.writeOff) throw bankWriteOffNotPossible();
    if (line.amount !== null && !transfer.amount.equals(line.amount)) {
      throw bankAllocationInvalidAmount();
    }
    const existing = await this.payables.allocations(
      tx,
      access.tenantId,
      transfer.id,
    );
    if (
      transfer.version === command.version + 1 &&
      existing.some(({ invoiceId }) => invoiceId === line.invoiceId)
    ) {
      return debitResponse({ ...context, debitAllocations: existing });
    }
    assertBankVersion(transfer.version, command.version);
    assertBankBookingNotFuture(transfer.booking_date);
    await assertBookingDayOpen(
      tx,
      access.tenantId,
      transfer.legal_entity_id,
      transfer.booking_date,
    );
    const { allocations, audit } = await this.payables.confirm(
      context,
      line.invoiceId,
    );
    return this.commitAction(
      { ...context, debitAllocations: allocations },
      BankTransactionStatus.MATCHED,
      {
        event: 'bank_reconciliation.confirm',
        source: command.source,
        allocations: allocations.map((allocation) => ({ ...allocation })),
        payable: JSON.parse(JSON.stringify(audit)) as Prisma.InputJsonObject,
      },
    );
  }

  private async linkRecorded(context: ActionContext, dto: LinkBankPaymentDto) {
    const { tx, transfer, access } = context;
    const version = bankVersionOf(dto);
    assertBankVersion(transfer.version, version);
    assertBankBookingNotFuture(transfer.booking_date);
    if (
      transfer.currency !== 'EUR' ||
      transfer.status !== BankTransactionStatus.UNMATCHED ||
      !isAllocatableCredit(transfer) ||
      context.payments.length
    ) {
      throw bankMatchConflict();
    }
    const payment = await tx.payment.findFirst({
      where: {
        ...recordedTransferWhere(transfer, access.siteIds),
        id: dto.paymentId,
        amount: transfer.amount,
      },
    });
    if (!payment) throw bankMatchConflict();
    await assertBookingDayOpen(
      tx,
      access.tenantId,
      transfer.legal_entity_id,
      transfer.booking_date,
    );
    // Held since the start of the action; asserts that the site is active.
    await lockSitesBeforeFinanceSettings(tx, access.tenantId, [
      payment.site_id,
    ]);
    const linked = await tx.payment.updateMany({
      where: {
        id: payment.id,
        tenant_id: access.tenantId,
        ...recordedTransferWhere(transfer, access.siteIds),
      },
      data: {
        bank_transaction_id: transfer.id,
        bank_confirm_version: version + 1,
      },
    });
    if (linked.count !== 1) throw bankMatchConflict();
    await this.auditPayment(context, payment, 'LINKED');
    return this.commitAction(
      {
        ...context,
        payments: [
          ...context.payments,
          { ...payment, bank_transaction_id: transfer.id },
        ],
      },
      BankTransactionStatus.MATCHED,
      {
        event: 'bank_reconciliation.link',
        allocations: [
          {
            id: payment.id,
            invoiceId: payment.invoice_id,
            amount: payment.amount.toFixed(2),
          },
        ],
      },
    );
  }

  private async reverseDebit(
    context: ActionContext,
    dto: UndoBankTransactionDto,
  ) {
    const { tx, transfer, access } = context;
    await assertUndoPeriodOpen(
      tx,
      access.tenantId,
      transfer.legal_entity_id,
      transfer.booking_date,
    );
    const { reversed } = await this.payables.reverse(context, dto.allocationId);
    return this.commitAction(
      { ...context, debitAllocations: [] },
      BankTransactionStatus.UNMATCHED,
      { event: 'bank_reconciliation.undo', allocations: reversed },
    );
  }

  private async auditPayment(
    context: ActionContext,
    payment: Payment,
    change: 'LINKED' | 'UNLINKED',
  ) {
    const actor = this.tenantContext.getAuthenticatedUser();
    await context.tx.auditLog.create({
      data: {
        tenant_id: context.access.tenantId,
        entity_type: 'Payment',
        entity_id: payment.id,
        action: AuditLogAction.UPDATE,
        actor_user_id: context.access.userId,
        actor_role: actor?.role ?? null,
        actor_type: AuditActorType.USER,
        before: {
          bank_transaction_id: change === 'LINKED' ? null : context.transfer.id,
        },
        after: {
          event: `bank_reconciliation.${change === 'LINKED' ? 'link' : 'unlink'}`,
          invoice_id: payment.invoice_id,
          amount: payment.amount.toFixed(2),
          bank_transaction_id: change === 'LINKED' ? context.transfer.id : null,
        },
      },
    });
  }

  private async createPayment(
    context: ActionContext,
    command: ConfirmCommand,
    bookedOn: Date | null,
    line: ReturnType<typeof buildAllocationPlan>[number],
  ) {
    const { tx, transfer, access } = context;
    const { invoice, amount, balance } = line;
    const updated = await updateInvoice(
      context,
      invoice,
      balance.minus(amount),
      invoice.status,
    );
    return tx.payment.create({
      data: {
        tenant_id: access.tenantId,
        invoice_id: invoice.id,
        site_id: invoice.site_id!,
        legal_entity_id: transfer.legal_entity_id,
        recorded_by_user_id: access.userId,
        status: PaymentStatus.SETTLED,
        method: PaymentMethod.BANK_TRANSFER,
        currency: 'EUR',
        amount,
        idempotency_key: `bank:${transfer.id}:${command.version}:${invoice.id}`,
        request_hash: command.hash,
        from_financer: isFinancerTransfer(
          invoice.vehicle_sale?.financing,
          transfer,
        ),
        bank_transaction_id: transfer.id,
        bank_confirm_version: command.version + 1,
        bank_invoice_revision: invoiceRevision(updated),
        bank_reopen_status: invoice.status,
        booked_on: bookedOn,
      },
    });
  }

  private async reverse(
    context: ActionContext,
    allocationId?: string,
    options: ReverseOptions = {},
  ) {
    const { tx, payments, access, transfer } = context;
    if (!payments.length) throw bankMatchConflict();
    const selected = paymentsToReverse(payments, allocationId, options.all);
    if (
      !selected.length ||
      selected.some((payment) => !access.siteIds.includes(payment.site_id))
    ) {
      throw new NotFoundException();
    }
    // AUT-2913: a linked manual transfer only loses its link; the invoice and its open items stay as they are.
    const linked = selected.filter(isLinkedRecordedTransfer);
    const booked = selected.filter(
      (payment) => !isLinkedRecordedTransfer(payment),
    );
    // Removing a link changes the payment's day back, so it keeps the lock of the statement day.
    if (linked.length) {
      await assertUndoPeriodOpen(
        tx,
        access.tenantId,
        transfer.legal_entity_id,
        transfer.booking_date,
      );
    }
    const day = booked.length
      ? await openReversalDay(context, booked, options)
      : null;
    for (const payment of linked) await this.unlink(context, payment);
    if (day) await this.reverseBooked(context, booked, selected, day);

    const ids = selected.map(({ id }) => id);
    const remaining = payments.filter((payment) => !ids.includes(payment.id));
    const outcome = undoOutcome(
      selected,
      remaining.length,
      linked.map(({ id }) => id),
      options.finish,
    );
    return this.commitAction(
      { ...context, payments: remaining },
      outcome.status,
      day ? { ...outcome.after, reversalDate: isoDay(day) } : outcome.after,
    );
  }

  private async unlink(context: ActionContext, payment: Payment) {
    await assertUnlinkable(context, payment);
    const result = await context.tx.payment.updateMany({
      where: {
        id: payment.id,
        tenant_id: context.access.tenantId,
        bank_transaction_id: context.transfer.id,
        status: PaymentStatus.SETTLED,
        bank_export_batch_id: payment.bank_export_batch_id,
      },
      data: { bank_transaction_id: null, bank_confirm_version: null },
    });
    if (result.count !== 1) throw bankMatchConflict();
    await this.auditPayment(context, payment, 'UNLINKED');
  }

  private async reverseBooked(
    context: ActionContext,
    booked: Payment[],
    selected: Payment[],
    day: Date,
  ) {
    const { tx, access, transfer } = context;
    const invoices = await loadBankInvoices(tx, context, {
      ids: booked.map(({ invoice_id }) => invoice_id),
    });
    assertAllBankInvoices(invoices.length, booked.length);
    const invoicesById = new Map(
      invoices.map((invoice) => [invoice.id, invoice]),
    );
    for (const payment of booked) {
      const invoice = invoicesById.get(payment.invoice_id)!;
      const later = await tx.payment.findFirst({
        where: {
          tenant_id: access.tenantId,
          invoice_id: invoice.id,
          id: { not: payment.id },
          status: PaymentStatus.SETTLED,
          bank_transaction_id: { not: null },
          // A manual transfer linked later changes no balance and never blocks an older undo (AUT-2913).
          transfer_date: null,
          createdAt: { gt: payment.createdAt },
        },
        select: { id: true },
      });
      if (later) throw bankUndoNotLatest();
      if (!matchesStoredRevision(invoice, payment))
        throw bankUndoInvoiceChanged();
      const updated = await updateInvoice(
        context,
        invoice,
        outstanding(invoice, payment.id),
        // Allocations confirmed before AUT-1078 could only settle ISSUED invoices.
        payment.bank_reopen_status ?? InvoiceStatus.ISSUED,
      );
      await this.refreshRemainingRevisions(
        context,
        updated,
        selected.map(({ id }) => id),
      );
    }
    const reversed = await tx.payment.updateMany({
      where: {
        tenant_id: access.tenantId,
        bank_transaction_id: transfer.id,
        site_id: { in: access.siteIds },
        id: { in: booked.map(({ id }) => id) },
        status: PaymentStatus.SETTLED,
      },
      data: {
        status: PaymentStatus.REVERSED,
        bank_reversed_at: new Date(),
        reversed_on: day,
      },
    });
    if (reversed.count !== booked.length) throw bankMatchConflict();
    await reverseWriteOffs(
      tx,
      access.tenantId,
      booked.map(({ id }) => id),
      day,
    );
  }

  // The undo moves the invoice's updatedAt and status; allocations that stay must still be undoable later.
  private async refreshRemainingRevisions(
    context: ActionContext,
    updated: BankInvoice,
    reversedIds: string[],
  ) {
    const remaining = updated.payments.filter(
      ({ id }) => !reversedIds.includes(id),
    );
    const view = { ...updated, payments: remaining };
    for (const { id } of remaining) {
      await context.tx.payment.updateMany({
        where: {
          id,
          tenant_id: context.access.tenantId,
          bank_invoice_revision: { not: null },
        },
        data: { bank_invoice_revision: invoiceRevision(view, id) },
      });
    }
  }

  private async commitAction(
    context: ActionContext,
    status: BankTransactionStatus,
    after: Prisma.InputJsonObject,
    extra: Prisma.BankTransactionUpdateManyMutationInput = {},
  ): Promise<BankTransactionActionDto> {
    const { tx, transfer, access } = context;
    const version = transfer.version + 1;
    const updated = await tx.bankTransaction.updateMany({
      where: {
        id: transfer.id,
        tenant_id: access.tenantId,
        legal_entity_id: transfer.legal_entity_id,
        version: transfer.version,
      },
      data: {
        status,
        version,
        // A changed allocation is a new follow-up situation: an earlier accounting note no longer applies.
        accounting_handled_at: null,
        accounting_handled_by: null,
        accounting_handled_note: null,
        ...extra,
        has_open_remainder:
          transfer.is_credit &&
          status === BankTransactionStatus.MATCHED &&
          unallocatedAmount(transfer, context.payments).gt(0),
      },
    });
    if (updated.count !== 1) throw bankMatchConflict();

    const actor = this.tenantContext.getAuthenticatedUser();
    await tx.auditLog.create({
      data: {
        tenant_id: access.tenantId,
        entity_type: 'BankTransaction',
        entity_id: transfer.id,
        action: AuditLogAction.UPDATE,
        actor_user_id: access.userId,
        actor_role: actor?.role ?? null,
        actor_type: AuditActorType.USER,
        before: { status: transfer.status, version: transfer.version },
        after: { ...after, status, version },
      },
    });
    return actionResponse({
      ...context,
      transfer: { ...transfer, status, version },
    });
  }
}
