import {
  screenBankEntries,
  statementBookingPeriod,
  toImportWarnings,
} from './bank-import-screening.js';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  bankStatementAccountMissing,
  bankStatementAmbiguousAccount,
  bankStatementEmpty,
  bankStatementInvalidEntry,
  bankStatementUnknownAccount,
  bankStatementUnsupportedFormat,
  bankStatementUnsupportedEncoding,
} from './bank-matching.errors.js';
import {
  type BankStatementImport,
  BankTransactionStatus,
  Prisma,
} from '@prisma/client';
import { createHash } from 'node:crypto';
import {
  computeIbanFingerprint,
  readIbanHmacSecret,
} from './bank-iban-fingerprint.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  GLOBAL_LIST_LIMIT_MAX,
  LIST_CURSOR_ENDPOINT,
  fetchKeysetListPage,
} from '../common/list-cursor/index.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { resolveCurrentUser } from '../site/site.authorization.js';
import { assertBankReconciliationRole } from './bank-access.js';
import { loadBankAccess } from './bank-matching.query.js';
import { BankPayableService } from './bank-payable.service.js';
import {
  BANK_USER_NAME_SELECT,
  userDisplayName,
} from './bank-user-display-name.js';
import {
  bankListWhere,
  bankStatusWhere,
  loadSearchRemainders,
} from './bank-list-where.js';
import { BankMatchOverviewService } from './bank-match-overview.service.js';
import {
  SETTLED_BANK_PAYMENTS,
  unallocatedRemainder,
} from './bank-transaction-search.js';
import type {
  BankStatementImportResponseDto,
  BankTransactionFilterQueryDto,
  BankTransactionItemDto,
  BankTransactionSummaryDto,
  ListBankTransactionsQueryDto,
} from './bank-reconciliation.dto.js';
import { BANK_FOLLOW_UP_WHERE } from './bank-follow-up.service.js';
import { bankRefLookupWhere, dedupeBankEntries } from './bank-import-dedupe.js';
import { loadBankIgnoreInfo, type BankIgnoreInfo } from './bank-ignore-info.js';
import { applyIgnoreRules } from './bank-ignore-rules.js';
import {
  normalizeIban,
  parseCamt053,
  type ParsedCamt053Entry,
  type ParsedCamt053Statement,
  Camt053ContentError,
  Camt053EmptyError,
} from './camt053.parser.js';
import { fileBalances, type FileBalances } from './bank-statement-balances.js';
import { Camt053EncodingError } from './camt053.encoding.js';

const DEFAULT_LIST_LIMIT = 50;

/** Cursor filter fingerprint: a cursor from one filter set must not be replayed on another. */
function listFilterHashInput(
  query: ListBankTransactionsQueryDto,
  includePartial: boolean,
) {
  return {
    status: query.status ?? null,
    followUp: query.followUp === true,
    includePartial,
    direction: query.direction ?? null,
    match: query.match ?? null,
    legal_entity_id: query.legal_entity_id ?? null,
    receiving_iban: query.receiving_iban ?? null,
    q: query.q?.trim() || null,
    dateFrom: query.dateFrom ?? null,
    dateTo: query.dateTo ?? null,
    transaction_id: query.transaction_id ?? null,
  };
}

const BANK_PAYMENT_SELECT = {
  id: true,
  invoice_id: true,
  amount: true,
  bank_confirm_version: true,
  transfer_date: true,
  createdAt: true,
  recorded_by_user: { select: BANK_USER_NAME_SELECT },
  invoice: {
    select: {
      invoice_number: true,
      customer: {
        select: { company_name: true, first_name: true, last_name: true },
      },
    },
  },
} satisfies Prisma.PaymentSelect;

type BankPaymentRow = Prisma.PaymentGetPayload<{
  select: typeof BANK_PAYMENT_SELECT;
}>;

const PURCHASE_PAYMENT_SELECT = {
  id: true,
  purchase_invoice_id: true,
  amount: true,
  createdAt: true,
  recorded_by_user: { select: BANK_USER_NAME_SELECT },
  purchase_invoice: {
    select: {
      invoice_number: true,
      vendor_invoice_number: true,
      vendor: { select: { name: true } },
    },
  },
} satisfies Prisma.PurchaseInvoicePaymentSelect;

type PurchasePaymentRow = Prisma.PurchaseInvoicePaymentGetPayload<{
  select: typeof PURCHASE_PAYMENT_SELECT;
}>;

function joinName(parts: (string | null | undefined)[]): string | null {
  const name = parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' ');
  return name || null;
}

function toAllocationDto(payment: BankPaymentRow) {
  const customer = payment.invoice.customer;
  return {
    id: payment.id,
    invoice_id: payment.invoice_id,
    invoice_number: payment.invoice.invoice_number,
    customer_name:
      customer.company_name?.trim() ||
      joinName([customer.first_name, customer.last_name]),
    amount: payment.amount.toFixed(2),
    confirmed_by_name: userDisplayName(payment.recorded_by_user),
    confirmed_at: payment.createdAt.toISOString(),
    recorded_transfer: payment.transfer_date !== null,
  };
}

/** A payment on an incoming bill, shown like an allocation of the debit (AUT-2914). */
function toPurchaseAllocationDto(payment: PurchasePaymentRow) {
  const invoice = payment.purchase_invoice;
  return {
    id: payment.id,
    invoice_id: payment.purchase_invoice_id,
    invoice_number: invoice.invoice_number ?? invoice.vendor_invoice_number,
    customer_name: invoice.vendor.name,
    amount: payment.amount.toFixed(2),
    confirmed_by_name: userDisplayName(payment.recorded_by_user),
    confirmed_at: payment.createdAt.toISOString(),
    recorded_transfer: false,
  };
}

// A returned debit is open work; other debits are skipped (AUT-2912).
function importStatus(entry: ParsedCamt053Entry): BankTransactionStatus {
  return entry.isCredit || entry.isReturnDebit
    ? BankTransactionStatus.UNMATCHED
    : BankTransactionStatus.IGNORED;
}

function importedCounts(entries: ParsedCamt053Entry[]) {
  const count = (test: (entry: ParsedCamt053Entry) => boolean) =>
    entries.filter(test).length;
  return {
    importedCreditCount: count((e) => e.isCredit),
    importedDebitCount: count((e) => !e.isCredit && !e.isReturnDebit),
    importedReturnDebitCount: count((e) => e.isReturnDebit),
  };
}

function toImportRecord(p: {
  tenantId: string;
  legalEntityId: string;
  uploadedByUserId: string | undefined;
  fileName: string | undefined;
  fileSha256: string;
  receivingIban: string;
  statementId: string | null;
  allEntries: ParsedCamt053Entry[];
  creditEntries: number;
  debitEntries: number;
  newCount: number;
  duplicateCount: number;
  screened: ReturnType<typeof screenBankEntries>;
  pendingCount: number;
  bookingPeriod: { from: Date; to: Date } | null;
  balances: FileBalances;
}): Prisma.BankStatementImportUncheckedCreateInput {
  return {
    tenant_id: p.tenantId,
    legal_entity_id: p.legalEntityId,
    uploaded_by_user_id: p.uploadedByUserId ?? null,
    file_name: p.fileName || 'statement.xml',
    file_sha256: p.fileSha256,
    receiving_iban: p.receivingIban,
    statement_id: p.statementId,
    format: 'camt.053',
    total_entries: p.allEntries.length,
    credit_entries: p.creditEntries,
    debit_entries: p.debitEntries,
    imported_count: p.newCount,
    duplicate_count: p.duplicateCount,
    skipped_zero_count: p.screened.skippedZeroCount,
    rejected_future_count: p.screened.rejectedFutureCount,
    warnings: p.screened.warnings,
    skipped_pending_count: p.pendingCount,
    booking_from: p.bookingPeriod?.from ?? null,
    booking_to: p.bookingPeriod?.to ?? null,
    opening_balance: p.balances.opening,
    closing_balance: p.balances.closing,
    balance_difference: p.balances.difference,
  };
}

function toBankTransactionRow(
  entry: ParsedCamt053Entry,
  scope: {
    tenantId: string;
    legalEntityId: string;
    importId: string;
    receivingIban: string;
    ibanHmacSecret: string;
  },
): Prisma.BankTransactionCreateManyInput {
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  return {
    tenant_id: scope.tenantId,
    legal_entity_id: scope.legalEntityId,
    import_id: scope.importId,
    receiving_iban: scope.receivingIban,
    booking_date: day(entry.bookingDate),
    value_date: entry.valueDate ? day(entry.valueDate) : null,
    amount: new Prisma.Decimal(entry.amount),
    currency: entry.currency,
    is_credit: entry.isCredit,
    non_eur: entry.nonEur,
    remitter_name: entry.remitterName,
    remitter_iban_fingerprint: entry.remitterIban
      ? computeIbanFingerprint(
          scope.tenantId,
          entry.remitterIban,
          scope.ibanHmacSecret,
        )
      : null,
    remitter_iban_last4: entry.remitterIban
      ? entry.remitterIban.slice(-4)
      : null,
    reference_text: entry.referenceText,
    collective_count: entry.collectiveCount ?? null,
    bank_ref: entry.bankRef,
    is_return_debit: entry.isReturnDebit,
    status: importStatus(entry),
  };
}

function unallocatedOf(
  row: { is_return_debit: boolean; amount: Prisma.Decimal },
  allocated: Prisma.Decimal,
): string {
  return row.is_return_debit ? '0.00' : row.amount.minus(allocated).toFixed(2);
}

function toTransactionDto(row: {
  id: string;
  legal_entity_id: string;
  import_id: string;
  receiving_iban: string;
  booking_date: Date;
  value_date: Date | null;
  amount: Prisma.Decimal;
  currency: string;
  is_credit: boolean;
  non_eur: boolean;
  remitter_name: string | null;
  remitter_iban_last4: string | null;
  reference_text: string | null;
  collective_count?: number | null;
  bank_ref: string;
  is_return_debit: boolean;
  returns_transaction_id: string | null;
  status: BankTransactionStatus;
  version: number;
  createdAt: Date;
  ignore?: BankIgnoreInfo;
  payments: BankPaymentRow[];
  purchase_payments: PurchasePaymentRow[];
}): BankTransactionItemDto {
  const latest = latestPayment(row.payments);
  const allocated = [...row.payments, ...row.purchase_payments].reduce(
    (sum, payment) => sum.plus(payment.amount),
    new Prisma.Decimal(0),
  );
  const purchase = row.purchase_payments[0]?.purchase_invoice;
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    import_id: row.import_id,
    receiving_iban: row.receiving_iban,
    booking_date: isoDay(row.booking_date),
    value_date: row.value_date ? isoDay(row.value_date) : null,
    amount: row.amount.toFixed(2),
    currency: row.currency,
    is_credit: row.is_credit,
    non_eur: row.non_eur,
    remitter_name: row.remitter_name,
    remitter_iban_last4: row.remitter_iban_last4,
    reference_text: row.reference_text,
    collective_count: row.collective_count ?? null,
    bank_ref: row.bank_ref,
    status: row.status,
    version: row.version,
    is_return_debit: row.is_return_debit,
    returns_transaction_id: row.returns_transaction_id,
    allocated_amount: allocated.toFixed(2),
    // A return debit is never allocated to invoices: it has no remainder to work off.
    unallocated_amount: unallocatedOf(row, allocated),
    latest_allocation_amount: latest?.amount.toFixed(2) ?? null,
    latest_allocation_invoice_number:
      latest?.invoice.invoice_number ??
      (purchase
        ? (purchase.invoice_number ?? purchase.vendor_invoice_number)
        : null),
    allocations: [
      ...[...row.payments]
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map(toAllocationDto),
      ...row.purchase_payments.map(toPurchaseAllocationDto),
    ],
    createdAt: row.createdAt.toISOString(),
    ...ignoreFields(row.ignore),
  };
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function latestPayment(payments: BankPaymentRow[]): BankPaymentRow | null {
  return payments.reduce<BankPaymentRow | null>(
    (best, payment) =>
      !best ||
      (payment.bank_confirm_version ?? 0) > (best.bank_confirm_version ?? 0)
        ? payment
        : best,
    null,
  );
}

const NOT_IGNORED = {
  reason: null,
  returnDebitId: null,
  legacyDocNo: null,
  filedAs: null,
  by: null,
  at: null,
};

function ignoreFields(ignore?: BankIgnoreInfo) {
  const info = ignore ?? NOT_IGNORED;
  return {
    ignored_reason: info.reason,
    ignored_return_debit_id: info.returnDebitId,
    ignored_legacy_doc_no: info.legacyDocNo,
    ignored_filed_as: info.filedAs,
    ignored_by: info.by,
    ignored_at: info.at?.toISOString() ?? null,
  };
}

/** Return debits (AUT-2912) are worked like credits: they count as CREDIT here. */
const PLAIN_DEBIT = { is_credit: false, is_return_debit: false } as const;

function directionWhere(direction: ListBankTransactionsQueryDto['direction']) {
  if (!direction) return {};
  return direction === 'CREDIT' ? { NOT: PLAIN_DEBIT } : PLAIN_DEBIT;
}

/**
 * A re-upload of a stored file only adds something when entries rejected as
 * future-dated are acceptable by now (AUT-2927).
 */
function recoverableCount(
  existing: BankStatementImport,
  screened: ReturnType<typeof screenBankEntries>,
): number {
  return Math.max(
    0,
    existing.rejected_future_count - screened.rejectedFutureCount,
  );
}

/**
 * Moves the stored counts of a re-uploaded file to what has been taken over
 * now. The rejected count is part of the filter, so of two parallel re-uploads
 * only one imports (AUT-2927).
 */
async function claimRecovery(
  tx: Prisma.TransactionClient,
  existing: BankStatementImport,
  record: Prisma.BankStatementImportUncheckedCreateInput,
): Promise<boolean> {
  const { count } = await tx.bankStatementImport.updateMany({
    where: {
      tenant_id: existing.tenant_id,
      id: existing.id,
      rejected_future_count: existing.rejected_future_count,
    },
    data: {
      imported_count: { increment: record.imported_count ?? 0 },
      duplicate_count: { increment: record.duplicate_count ?? 0 },
      rejected_future_count: record.rejected_future_count,
      warnings: record.warnings,
      skipped_pending_count: record.skipped_pending_count,
      booking_from: record.booking_from,
      booking_to: record.booking_to,
      opening_balance: record.opening_balance,
      closing_balance: record.closing_balance,
      balance_difference: record.balance_difference,
    },
  });
  return count === 1;
}

/** Creates the import row, or claims the stored one on a re-upload; null when another upload was first. */
async function storeImport(
  tx: Prisma.TransactionClient,
  existing: BankStatementImport | null,
  record: Prisma.BankStatementImportUncheckedCreateInput,
): Promise<BankStatementImport | null> {
  if (!existing) return tx.bankStatementImport.create({ data: record });
  return (await claimRecovery(tx, existing, record)) ? existing : null;
}

function existingImportResult(
  existing: BankStatementImport,
  pendingCount: number,
): BankStatementImportResponseDto {
  return {
    importId: existing.id,
    legalEntityId: existing.legal_entity_id,
    receivingIban: existing.receiving_iban,
    statementId: existing.statement_id,
    format: existing.format,
    totalEntries: existing.total_entries,
    creditEntries: existing.credit_entries,
    debitEntries: existing.debit_entries,
    importedCount: 0,
    importedCreditCount: 0,
    importedDebitCount: 0,
    importedReturnDebitCount: 0,
    duplicateCount: existing.total_entries,
    skippedZeroCount: existing.skipped_zero_count,
    rejectedFutureCount: existing.rejected_future_count,
    warnings: toImportWarnings(existing.warnings),
    balanceDifference: existing.balance_difference?.toFixed(2) ?? null,
    skippedPendingCount: pendingCount,
    deduplicated: true,
  };
}

/** The public error code for a file the parser refused. */
function statementRefusal(error: BadRequestException): BadRequestException {
  if (error instanceof Camt053EmptyError) return bankStatementEmpty();
  if (error instanceof Camt053EncodingError) {
    return bankStatementUnsupportedEncoding();
  }
  if (error instanceof Camt053ContentError) {
    return error.entry === null || error.field === null
      ? bankStatementAccountMissing()
      : bankStatementInvalidEntry(error.entry, error.field);
  }
  return bankStatementUnsupportedFormat();
}

@Injectable()
export class BankReconciliationService {
  private readonly logger = new Logger(BankReconciliationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly payables: BankPayableService,
    private readonly matchOverview: BankMatchOverviewService,
  ) {}

  private parseStatementFile(buffer: Buffer) {
    try {
      return parseCamt053(buffer);
    } catch (error) {
      if (!(error instanceof BadRequestException)) throw error;
      // Only the entry number and field are logged: never remitter, reference text, IBAN or amounts.
      this.logger.warn(
        error instanceof Camt053ContentError
          ? `camt.053 import rejected: entry ${error.entry ?? '-'}, field ${error.field ?? '-'}`
          : 'camt.053 import rejected',
      );
      throw statementRefusal(error);
    }
  }

  async importStatement(
    file: Express.Multer.File | undefined,
  ): Promise<BankStatementImportResponseDto> {
    assertBankReconciliationRole(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    if (!file?.buffer || file.buffer.length === 0) {
      throw bankStatementEmpty();
    }

    const ibanHmacSecret = readIbanHmacSecret();
    const fileSha256 = createHash('sha256').update(file.buffer).digest('hex');
    const parsed = this.parseStatementFile(file.buffer);
    const { legalEntityId, receivingIban, statementId } =
      await this.resolveStatementOwnership(tenantId, parsed.statements);
    const access = await loadBankAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    if (!access.legalEntityIds.includes(legalEntityId)) {
      throw new NotFoundException();
    }

    const allEntries = parsed.statements.flatMap((s) => s.entries);
    const creditEntries = allEntries.filter((e) => e.isCredit).length;
    const debitEntries = allEntries.length - creditEntries;
    const bookingPeriod = statementBookingPeriod(parsed.statements);
    const balances = fileBalances(parsed.statements);
    const pendingCount = parsed.statements.reduce(
      (sum, statement) => sum + statement.pendingCount,
      0,
    );
    const currentUser = await resolveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );

    return this.prisma.$transaction(async (tx) => {
      const existingImport = await tx.bankStatementImport.findFirst({
        where: {
          tenant_id: tenantId,
          legal_entity_id: legalEntityId,
          file_sha256: fileSha256,
        },
      });
      const screened = screenBankEntries(allEntries);
      const recoverable = existingImport
        ? recoverableCount(existingImport, screened)
        : 0;
      if (existingImport && recoverable === 0) {
        return existingImportResult(existingImport, pendingCount);
      }

      const newEntries = await this.filterDuplicateEntries(
        tx,
        tenantId,
        legalEntityId,
        receivingIban,
        screened.accepted,
      );
      // On a re-upload only the recovered entries count: the rest is stored already.
      const duplicateCount = Math.max(
        0,
        (existingImport ? recoverable : screened.accepted.length) -
          newEntries.length,
      );

      const record = toImportRecord({
        tenantId,
        legalEntityId,
        uploadedByUserId: currentUser?.id,
        fileName: file.originalname,
        fileSha256,
        receivingIban,
        statementId,
        allEntries,
        creditEntries,
        debitEntries,
        newCount: newEntries.length,
        duplicateCount,
        screened,
        pendingCount,
        bookingPeriod,
        balances,
      });
      const storedImport = await storeImport(tx, existingImport, record);
      if (!storedImport) {
        return existingImportResult(existingImport!, pendingCount);
      }

      await this.insertTransactions(tx, newEntries, {
        userId: currentUser?.id,
        tenantId,
        legalEntityId,
        importId: storedImport.id,
        receivingIban,
        ibanHmacSecret,
      });

      return {
        importId: storedImport.id,
        legalEntityId,
        receivingIban,
        statementId,
        format: storedImport.format,
        totalEntries: allEntries.length,
        creditEntries,
        debitEntries,
        importedCount: newEntries.length,
        ...importedCounts(newEntries),
        duplicateCount,
        skippedZeroCount: screened.skippedZeroCount,
        rejectedFutureCount: screened.rejectedFutureCount,
        warnings: screened.warnings,
        balanceDifference: balances.difference,
        skippedPendingCount: pendingCount,
        deduplicated: false,
      };
    });
  }

  private async insertTransactions(
    tx: Prisma.TransactionClient,
    newEntries: ParsedCamt053Entry[],
    scope: Parameters<typeof toBankTransactionRow>[1] & { userId?: string },
  ): Promise<void> {
    const { tenantId, ibanHmacSecret } = scope;
    // AUT-2914: a debit with a suggestion from the open bills joins the open list; the rest stays skipped.
    const suggestedDebits = await this.payables.debitsWithSuggestion(
      tx,
      tenantId,
      newEntries.map((entry) =>
        entry.isCredit || entry.isReturnDebit || entry.currency !== 'EUR'
          ? null
          : {
              amount: new Prisma.Decimal(entry.amount),
              bookingDate: new Date(`${entry.bookingDate}T00:00:00.000Z`),
              referenceText: entry.referenceText,
              counterpartyName: entry.remitterName,
              ibanFingerprint: entry.remitterIban
                ? computeIbanFingerprint(
                    tenantId,
                    entry.remitterIban,
                    ibanHmacSecret,
                  )
                : null,
            },
      ),
      scope.legalEntityId,
    );

    if (newEntries.length > 0) {
      const rows = newEntries.map((entry, index) => ({
        ...toBankTransactionRow(entry, scope),
        // AUT-2914: a debit with a suggestion from the open bills joins the open list.
        ...(suggestedDebits.has(index)
          ? { status: BankTransactionStatus.UNMATCHED }
          : {}),
      }));
      // AUT-2925: IBAN rules. A debit that pays an open bill stays open.
      const ruled = await applyIgnoreRules(
        tx,
        scope,
        rows.filter((_, index) => !suggestedDebits.has(index)),
      );
      await tx.bankTransaction.createMany({
        data: [...rows.filter((_, i) => suggestedDebits.has(i)), ...ruled.rows],
      });
      if (ruled.audits.length) {
        await tx.auditLog.createMany({ data: ruled.audits });
      }
    }
  }

  async listTransactions(query: ListBankTransactionsQueryDto) {
    assertBankReconciliationRole(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = (await this.siteContext.findSiteId()) ?? '';
    const limit = Math.min(
      Math.max(query.limit ?? DEFAULT_LIST_LIMIT, 1),
      GLOBAL_LIST_LIMIT_MAX,
    );
    const sortDirection = query.sortDirection === 'asc' ? 'asc' : 'desc';
    const includePartial =
      query.includePartial === true &&
      query.status === BankTransactionStatus.UNMATCHED;
    const statusWhere =
      query.followUp === true
        ? { ...BANK_FOLLOW_UP_WHERE }
        : bankStatusWhere(query, includePartial);
    // AUT-2924: the match quality is computed, so the filter narrows the open list to the ids of that quality.
    const matchWhere =
      query.match && query.status === BankTransactionStatus.UNMATCHED
        ? { id: { in: await this.matchOverview.idsOf(query) } }
        : {};
    const access = await loadBankAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const remainders = await loadSearchRemainders(
      this.prisma,
      tenantId,
      query.q,
    );
    const baseWhere = {
      ...bankListWhere(
        tenantId,
        query,
        statusWhere,
        remainders,
        access.legalEntityIds,
      ),
      ...matchWhere,
      ...directionWhere(query.direction),
    };

    return fetchKeysetListPage(
      {
        endpoint: LIST_CURSOR_ENDPOINT.bankTransactions,
        tenantId,
        siteId,
        filterHashInput: listFilterHashInput(query, includePartial),
        sortField: 'booking_date',
        sortDirection,
        sortConfig: {
          prismaField: 'booking_date',
          valueKind: 'date',
          nullable: false,
        },
        cursor: query.cursor,
        limit,
        baseWhere,
      },
      {
        findMany: (where, orderBy, take) =>
          this.findPage(tenantId, where, orderBy, take),
        mapRow: toTransactionDto,
        readSortValue: (row, prismaField) =>
          row[prismaField as keyof typeof row],
      },
    );
  }

  /** Tab counts and the open sum, filtered exactly like the list. */
  async transactionSummary(
    query: BankTransactionFilterQueryDto,
  ): Promise<BankTransactionSummaryDto> {
    assertBankReconciliationRole(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const access = await loadBankAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const remainders = await loadSearchRemainders(
      this.prisma,
      tenantId,
      query.q,
    );
    const listWhere = (statusWhere: Record<string, unknown>) =>
      bankListWhere(
        tenantId,
        query,
        statusWhere,
        remainders,
        access.legalEntityIds,
      );
    const openStatus = bankStatusWhere(
      { status: BankTransactionStatus.UNMATCHED },
      true,
    );
    const openWhere = listWhere(openStatus);
    const [
      unmatchedCount,
      matchedCount,
      ignoredCount,
      untouched,
      partial,
      followUpCount,
      unmatchedForeignCount,
    ] = await Promise.all([
      this.prisma.bankTransaction.count({ where: openWhere }),
      this.prisma.bankTransaction.count({
        where: listWhere({
          status: BankTransactionStatus.MATCHED,
        }),
      }),
      this.prisma.bankTransaction.count({
        // The Ignored tab lists manually ignored credits and return debits only.
        where: listWhere({
          status: BankTransactionStatus.IGNORED,
          NOT: PLAIN_DEBIT,
        }),
      }),
      this.prisma.bankTransaction.aggregate({
        where: listWhere({
          status: BankTransactionStatus.UNMATCHED,
          is_credit: true,
          // The sum is in EUR; foreign-currency credits cannot be allocated and stay out of it.
          non_eur: false,
        }),
        _sum: { amount: true },
      }),
      this.prisma.bankTransaction.findMany({
        where: listWhere({
          status: BankTransactionStatus.MATCHED,
          has_open_remainder: true,
          non_eur: false,
        }),
        select: {
          amount: true,
          payments: {
            where: { tenant_id: tenantId, ...SETTLED_BANK_PAYMENTS },
            select: { amount: true },
          },
        },
      }),
      this.prisma.bankTransaction.count({
        where: listWhere({ ...BANK_FOLLOW_UP_WHERE }),
      }),
      this.prisma.bankTransaction.count({
        where: listWhere({ ...openStatus, currency: { not: 'EUR' } }),
      }),
    ]);
    const remainder = partial.reduce(
      (sum, row) => sum.plus(unallocatedRemainder(row)),
      new Prisma.Decimal(0),
    );
    return {
      unmatchedCount,
      unmatchedOpenAmount: (untouched._sum.amount ?? new Prisma.Decimal(0))
        .plus(remainder)
        .toFixed(2),
      matchedCount,
      ignoredCount,
      followUpCount,
      unmatchedForeignCount,
    };
  }

  private async findPage(
    tenantId: string,
    where: Record<string, unknown>,
    orderBy: Record<string, unknown>[],
    take: number,
  ) {
    const rows = await this.prisma.bankTransaction.findMany({
      where,
      orderBy,
      take,
      include: {
        payments: {
          where: { tenant_id: tenantId, ...SETTLED_BANK_PAYMENTS },
          select: BANK_PAYMENT_SELECT,
        },
        purchase_payments: {
          where: {
            tenant_id: tenantId,
            cancelled_at: null,
            vendor_credit_note_id: null,
          },
          select: PURCHASE_PAYMENT_SELECT,
        },
      },
    });
    const ignoredIds = rows
      .filter((row) => row.status === 'IGNORED')
      .map((row) => row.id);
    const info = await loadBankIgnoreInfo(this.prisma, tenantId, ignoredIds);
    return rows.map((row) => ({ ...row, ignore: info.get(row.id) }));
  }

  private async buildIbanEntityMap(
    tenantId: string,
  ): Promise<Map<string, string[]>> {
    const [entities, accounts] = await Promise.all([
      this.prisma.legalEntity.findMany({
        where: { tenant_id: tenantId, is_active: true, iban: { not: null } },
        select: { id: true, iban: true },
      }),
      // AUT-2922: additional receiving accounts of active legal entities.
      this.prisma.legalEntityBankAccount.findMany({
        where: { tenant_id: tenantId, legal_entity: { is_active: true } },
        select: { legal_entity_id: true, iban: true },
      }),
    ]);
    const byIban = new Map<string, string[]>();
    const add = (iban: string, entityId: string) => {
      const normalized = normalizeIban(iban);
      const list = byIban.get(normalized) ?? [];
      if (!list.includes(entityId)) list.push(entityId);
      byIban.set(normalized, list);
    };
    for (const entity of entities) {
      if (entity.iban) add(entity.iban, entity.id);
    }
    for (const account of accounts) {
      add(account.iban, account.legal_entity_id);
    }
    return byIban;
  }

  private async resolveStatementOwnership(
    tenantId: string,
    statements: ParsedCamt053Statement[],
  ): Promise<{
    legalEntityId: string;
    receivingIban: string;
    statementId: string | null;
  }> {
    const byIban = await this.buildIbanEntityMap(tenantId);
    const resolvedEntityIds = new Set<string>();
    const receivingIbans = new Set<string>();

    for (const stmt of statements) {
      const matches = byIban.get(stmt.receivingIban) ?? [];
      if (matches.length !== 1) {
        throw matches.length === 0
          ? bankStatementUnknownAccount()
          : bankStatementAmbiguousAccount();
      }
      resolvedEntityIds.add(matches[0]);
      receivingIbans.add(stmt.receivingIban);
    }

    if (resolvedEntityIds.size !== 1 || receivingIbans.size !== 1) {
      throw bankStatementAmbiguousAccount();
    }

    return {
      legalEntityId: [...resolvedEntityIds][0],
      receivingIban: [...receivingIbans][0],
      statementId: statements[0]?.statementId ?? null,
    };
  }

  private async filterDuplicateEntries(
    tx: Prisma.TransactionClient,
    tenantId: string,
    legalEntityId: string,
    receivingIban: string,
    entries: ParsedCamt053Entry[],
  ): Promise<ParsedCamt053Entry[]> {
    if (entries.length === 0) return [];
    const existing = await tx.bankTransaction.findMany({
      where: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        receiving_iban: receivingIban,
        OR: bankRefLookupWhere(entries),
      },
      select: {
        bank_ref: true,
        booking_date: true,
        is_credit: true,
        amount: true,
        currency: true,
        remitter_name: true,
        reference_text: true,
      },
    });
    return dedupeBankEntries(entries, existing).entries;
  }
}
