import { Injectable } from '@nestjs/common';
import {
  Prisma,
  PurchaseInvoiceStatus,
  type BankTransaction,
} from '@prisma/client';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { NOT_REVERSED_WHERE } from '../purchase/purchase-invoice-payment.helpers.js';
import {
  assertHoldConfirmed,
  toHoldView,
  UNRELEASED_HOLD,
} from '../purchase/purchase-invoice-hold.js';
import { releaseSettledGoods } from '../purchase/purchase-billed-goods.release.js';
import { assertBillPeriodOpen } from '../purchase/purchase-invoice-period.js';
import { purchaseLegalEntityWhere } from '../purchase/purchase-legal-entity-scope.js';
import {
  bankAllocationExceedsBalance,
  bankForeignCurrency,
  bankInvoiceNotFound,
  bankInvoiceNotOpen,
  bankMatchConflict,
} from './bank-matching.errors.js';
import type {
  BankCandidatesDto,
  BankSuggestionsDto,
} from './bank-matching.dto.js';
import {
  computeIbanFingerprint,
  readIbanHmacSecret,
} from './bank-iban-fingerprint.js';
import {
  isProposable,
  LINK_WINDOW_DAYS,
  matchPayable,
  payableOpen,
  planPayable,
  planTouchesHold,
  type PayableDebit,
  type PayableInvoice,
  type PayableMatch,
} from './bank-payable-match.js';
import { looksCollective } from './bank-collective-match.js';
import { invoiceDays } from './bank-matching.query.js';
import {
  compareRankedSuggestions,
  type RankedSuggestion,
} from './bank-suggestion-order.js';
import { parseSearchAmount } from './bank-transaction-search.js';
import { normalizeIban } from './camt053.parser.js';

type Database = Prisma.TransactionClient;
type DebitContext = {
  tx: Database;
  transfer: BankTransaction;
  access: { tenantId: string; userId: string };
};

/** A payment on an incoming bill that a debit settled (what the review shows as allocation). */
/** A debit that may settle an incoming bill; a returned direct debit (AUT-2912) is handled by its own flow. */
export function isSupplierDebit(
  transfer: Pick<BankTransaction, 'is_credit' | 'is_return_debit'>,
): boolean {
  return !transfer.is_credit && !transfer.is_return_debit;
}

export type DebitAllocation = {
  id: string;
  invoiceId: string;
  amount: string;
};

const SUGGESTION_LIMIT = 3;
const CANDIDATE_LIMIT = 20;
const PAGE_SIZE = 200;
const CANCEL_REASON = 'Bank reconciliation undone';

const PAYABLE_SELECT = {
  id: true,
  status: true,
  holds: UNRELEASED_HOLD,
  legal_entity_id: true,
  invoice_number: true,
  vendor_invoice_number: true,
  invoice_date: true,
  due_date: true,
  total_amount: true,
  skonto_percent: true,
  skonto_deadline: true,
  vendor: { select: { name: true, iban: true } },
  payments: {
    where: { cancelled_at: null },
    select: {
      id: true,
      amount: true,
      discount_amount: true,
      paid_at: true,
      bank_transaction_id: true,
      vendor_credit_note_id: true,
    },
  },
} satisfies Prisma.PurchaseInvoiceSelect;

type PayableRow = Prisma.PurchaseInvoiceGetPayload<{
  select: typeof PAYABLE_SELECT;
}>;

/** The fields of a debit the matcher needs; `ibanFingerprint` is the keyed fingerprint of the payee IBAN. */
export function debitEvidence(
  transfer: Pick<
    BankTransaction,
    | 'amount'
    | 'booking_date'
    | 'reference_text'
    | 'remitter_name'
    | 'remitter_iban_fingerprint'
  >,
): PayableDebit {
  return {
    amount: transfer.amount,
    bookingDate: transfer.booking_date,
    referenceText: transfer.reference_text,
    counterpartyName: transfer.remitter_name,
    ibanFingerprint: transfer.remitter_iban_fingerprint,
  };
}

function toPayableInvoice(
  row: PayableRow,
  tenantId: string,
  secret: string,
): PayableInvoice {
  return {
    id: row.id,
    number: row.invoice_number,
    vendorInvoiceNumber: row.vendor_invoice_number,
    vendorName: row.vendor.name,
    vendorIbanFingerprint: row.vendor.iban
      ? computeIbanFingerprint(tenantId, normalizeIban(row.vendor.iban), secret)
      : null,
    total: row.total_amount,
    skontoPercent: row.skonto_percent,
    skontoDeadline: row.skonto_deadline,
    holds: row.holds,
    payments: row.payments.map((p) => ({
      id: p.id,
      amount: p.amount,
      discount: p.discount_amount,
      paidAt: p.paid_at,
      // A supplier credit offset moved no money, so no debit can ever claim it (AUT-2779).
      linkedToBank:
        p.bank_transaction_id !== null || p.vendor_credit_note_id != null,
    })),
  };
}

/** A debit with the company of its bank account: only bills of that company or without one can be booked. */
export type CompanyDebit = { debit: PayableDebit; legalEntityId: string };

type PaidWindow = { from: Date; to: Date };

/** Payment days that can belong to debits booked on the given days (see LINK_WINDOW_DAYS). */
function paidWindow(days: readonly Date[]): PaidWindow {
  const times = days.map((day) => day.getTime());
  const margin = LINK_WINDOW_DAYS * 86_400_000;
  return {
    from: new Date(Math.min(...times) - margin),
    to: new Date(Math.max(...times) + margin),
  };
}

/** Posted bills with an open amount, plus paid ones holding a recent hand-recorded payment no debit has claimed. */
function payableWhere(
  tenantId: string,
  extra: Prisma.PurchaseInvoiceWhereInput,
  window: PaidWindow,
): Prisma.PurchaseInvoiceWhereInput {
  return {
    tenant_id: tenantId,
    // Both parts carry an OR of their own (company, status), so neither may be spread into the other.
    AND: [
      extra,
      {
        OR: [
          { status: PurchaseInvoiceStatus.POSTED, ...NOT_REVERSED_WHERE },
          {
            status: PurchaseInvoiceStatus.PAID,
            payments: {
              some: {
                tenant_id: tenantId,
                cancelled_at: null,
                bank_transaction_id: null,
                vendor_credit_note_id: null,
                paid_at: { gte: window.from, lte: window.to },
              },
            },
          },
        ],
      },
    ],
  };
}

async function forEachPayablePage(
  db: Database,
  tenantId: string,
  extra: Prisma.PurchaseInvoiceWhereInput,
  window: PaidWindow,
  visit: (rows: PayableRow[]) => boolean | void,
) {
  let afterId: string | undefined;
  for (;;) {
    const rows = await db.purchaseInvoice.findMany({
      where: payableWhere(tenantId, extra, window),
      select: PAYABLE_SELECT,
      orderBy: { id: 'asc' },
      take: PAGE_SIZE,
      ...(afterId ? { cursor: { id: afterId }, skip: 1 } : {}),
    });
    if (visit(rows) === false || rows.length < PAGE_SIZE) return;
    afterId = rows.at(-1)?.id;
  }
}

function candidateWhere(q: string): {
  where: Prisma.PurchaseInvoiceWhereInput;
  amount: Prisma.Decimal | null;
} {
  const parsed = parseSearchAmount(q);
  if (parsed !== null) return { where: {}, amount: new Prisma.Decimal(parsed) };
  const words = q.split(/\s+/).filter(Boolean);
  return {
    amount: null,
    where: {
      AND: words.map((word) => {
        const contains = {
          contains: escapeLike(word),
          mode: Prisma.QueryMode.insensitive,
        };
        return {
          OR: [
            { invoice_number: contains },
            { vendor_invoice_number: contains },
            { vendor: { name: contains } },
          ],
        };
      }),
    },
  };
}

function companyWhere(legalEntityId: string): Prisma.PurchaseInvoiceWhereInput {
  return {
    OR: [{ legal_entity_id: legalEntityId }, { legal_entity_id: null }],
  };
}

@Injectable()
export class BankPayableService {
  /** Best suggestions of open bills for one debit (rule based, human confirmation required). */
  async suggest(
    db: Database,
    transfer: BankTransaction,
  ): Promise<BankSuggestionsDto['data']> {
    if (!this.isPayableDebit(transfer)) return [];
    const secret = readIbanHmacSecret();
    const debit = debitEvidence(transfer);
    const found: RankedSuggestion<BankSuggestionsDto['data'][number]>[] = [];
    await forEachPayablePage(
      db,
      transfer.tenant_id,
      companyWhere(transfer.legal_entity_id),
      paidWindow([transfer.booking_date]),
      (rows) => {
        for (const row of rows) {
          const invoice = toPayableInvoice(row, transfer.tenant_id, secret);
          const match = matchPayable(debit, invoice);
          if (!match || !isProposable(invoice, match.plan)) continue;
          const open = payableOpen(invoice);
          const discount =
            match.plan.kind === 'create' ? match.plan.discount : null;
          found.push({
            dueDate: row.due_date,
            suggestion: {
              invoiceId: invoice.id,
              invoiceNumber: invoice.number ?? invoice.vendorInvoiceNumber,
              customerName: invoice.vendorName,
              ...invoiceDays(row.invoice_date, row.due_date),
              outstandingAmount: open.toFixed(2),
              suggestedAmount: match.plan.amount.toFixed(2),
              remainingInvoiceAmount: Prisma.Decimal.max(
                open.minus(match.plan.amount).minus(discount ?? 0),
                0,
              ).toFixed(2),
              unallocatedTransferAmount: '0.00',
              score: match.score,
              reasons: match.reasons,
            },
          });
        }
      },
    );
    return found
      .sort(compareRankedSuggestions)
      .slice(0, SUGGESTION_LIMIT)
      .map(({ suggestion }) => suggestion);
  }

  /** Every open bill of its company that matches each debit (same rules as `suggest`, one pass over the bills). */
  async matches(
    db: Database,
    tenantId: string,
    debits: readonly CompanyDebit[],
  ) {
    const found = debits.map(
      () => [] as { invoice: PayableInvoice; match: PayableMatch }[],
    );
    if (!debits.length) return found;
    const secret = readIbanHmacSecret();
    await forEachPayablePage(
      db,
      tenantId,
      purchaseLegalEntityWhere([
        ...new Set(debits.map(({ legalEntityId }) => legalEntityId)),
      ]),
      paidWindow(debits.map(({ debit }) => debit.bookingDate)),
      (rows) => {
        for (const row of rows) {
          const invoice = toPayableInvoice(row, tenantId, secret);
          debits.forEach(({ debit, legalEntityId }, index) => {
            const bookable =
              row.legal_entity_id === null ||
              row.legal_entity_id === legalEntityId;
            const match = bookable ? matchPayable(debit, invoice) : null;
            if (match && isProposable(invoice, match.plan)) {
              found[index].push({ invoice, match });
            }
          });
        }
      },
    );
    return found;
  }

  /** Manual search among the bills a debit could settle. */
  async search(
    db: Database,
    transfer: BankTransaction,
    query: string,
  ): Promise<BankCandidatesDto> {
    if (!this.isPayableDebit(transfer)) return { data: [] };
    const secret = readIbanHmacSecret();
    const debit = debitEvidence(transfer);
    const { where, amount } = candidateWhere(query.trim());
    const data: BankCandidatesDto['data'] = [];
    await forEachPayablePage(
      db,
      transfer.tenant_id,
      { AND: [where, companyWhere(transfer.legal_entity_id)] },
      paidWindow([transfer.booking_date]),
      (rows) => {
        for (const row of rows) {
          const invoice = toPayableInvoice(row, transfer.tenant_id, secret);
          const plan = planPayable(debit, invoice);
          if (!plan) continue;
          if (
            amount &&
            !payableOpen(invoice).equals(amount) &&
            !invoice.total.equals(amount)
          )
            continue;
          data.push({
            invoiceId: invoice.id,
            invoiceNumber: invoice.number ?? invoice.vendorInvoiceNumber,
            customerName: invoice.vendorName,
            ...invoiceDays(row.invoice_date, row.due_date),
            outstandingAmount: payableOpen(invoice).toFixed(2),
            suggestedAmount: plan.amount.toFixed(2),
            hold: toHoldView(row, payableOpen(invoice)),
            holdNoteRequired: planTouchesHold(invoice, plan),
          });
        }
        return data.length < CANDIDATE_LIMIT;
      },
    );
    return { data: data.slice(0, CANDIDATE_LIMIT) };
  }

  /**
   * Indexes of the debits that have a suggestion right now. Only those enter the open list on import; debits
   * without a hit (fees, rent) stay skipped. A held bill (AUT-4911) counts here: its debit must be in the list, so
   * the user can choose the bill by hand.
   */
  async debitsWithSuggestion(
    db: Database,
    tenantId: string,
    debits: readonly (PayableDebit | null)[],
    legalEntityId?: string,
  ): Promise<Set<number>> {
    const hits = new Set<number>();
    if (!debits.some((debit) => debit !== null)) return hits;
    const secret = readIbanHmacSecret();
    const all: PayableInvoice[] = [];
    await forEachPayablePage(
      db,
      tenantId,
      legalEntityId ? companyWhere(legalEntityId) : {},
      paidWindow(debits.flatMap((debit) => (debit ? [debit.bookingDate] : []))),
      (rows) => {
        const invoices = rows.map((row) =>
          toPayableInvoice(row, tenantId, secret),
        );
        all.push(...invoices);
        debits.forEach((debit, index) => {
          if (
            debit &&
            invoices.some((invoice) => matchPayable(debit, invoice))
          ) {
            hits.add(index);
          }
        });
      },
    );
    // AUT-4617: a collection of several bills exceeds every single one.
    debits.forEach((debit, index) => {
      if (debit && looksCollective(debit, all)) hits.add(index);
    });
    return hits;
  }

  /** Active payments on bills that this debit settled. */
  async allocations(
    db: Database,
    tenantId: string,
    transferId: string,
  ): Promise<DebitAllocation[]> {
    const payments = await db.purchaseInvoicePayment.findMany({
      where: {
        tenant_id: tenantId,
        bank_transaction_id: transferId,
        cancelled_at: null,
        // AUT-4617: a credit offset of a collective debit moved no money.
        vendor_credit_note_id: null,
      },
      select: { id: true, purchase_invoice_id: true, amount: true },
      orderBy: { id: 'asc' },
    });
    return payments.map((payment) => ({
      id: payment.id,
      invoiceId: payment.purchase_invoice_id,
      amount: payment.amount.toFixed(2),
    }));
  }

  /** Books the debit on the bill (with Skonto when the amount fits), or links the payment recorded by hand. */
  async confirm(context: DebitContext, invoiceId: string, holdNote?: string) {
    const { transfer } = context;
    this.assertConfirmable(transfer);
    const { invoice, plan, evidence } = await this.resolvePlan(
      context,
      invoiceId,
    );
    const note = planTouchesHold(invoice, plan)
      ? holdNote?.trim() || null
      : undefined;
    if (note !== undefined) assertHoldConfirmed(true, note);
    const paymentId =
      plan.kind === 'link'
        ? await this.linkPayment(context, plan.paymentId)
        : await this.createPayment(context, invoice, plan, note);
    return {
      allocations: [
        { id: paymentId, invoiceId, amount: plan.amount.toFixed(2) },
      ],
      audit: {
        invoiceId,
        linkedExisting: plan.kind === 'link',
        despiteHold: note !== undefined,
        evidence,
      },
    };
  }

  private assertConfirmable(transfer: BankTransaction) {
    if (transfer.currency !== 'EUR') throw bankForeignCurrency();
    if (!this.isPayableDebit(transfer) || transfer.status === 'MATCHED') {
      throw bankMatchConflict();
    }
  }

  /** Locks the bill and decides how the debit settles it; refuses a debit above the open amount. */
  private async resolvePlan(context: DebitContext, invoiceId: string) {
    const { tx, transfer, access } = context;
    const locked = await this.lockInvoice(
      tx,
      access.tenantId,
      invoiceId,
      [PurchaseInvoiceStatus.POSTED, PurchaseInvoiceStatus.PAID],
      transfer.legal_entity_id,
    );
    if (!locked) throw bankInvoiceNotFound();
    const row = await tx.purchaseInvoice.findFirst({
      where: payableWhere(
        access.tenantId,
        { id: invoiceId, ...companyWhere(transfer.legal_entity_id) },
        paidWindow([transfer.booking_date]),
      ),
      select: PAYABLE_SELECT,
    });
    if (!row) throw bankInvoiceNotOpen('PAID');
    const invoice = toPayableInvoice(
      row,
      access.tenantId,
      readIbanHmacSecret(),
    );
    const debit = debitEvidence(transfer);
    const plan = planPayable(debit, invoice);
    if (!plan) throw bankAllocationExceedsBalance();
    return {
      invoice,
      plan,
      evidence: matchPayable(debit, invoice)?.reasons ?? [],
    };
  }

  /**
   * Undo takes back the whole debit (AUT-4617): a payment the confirmation booked is cancelled, one recorded by hand
   * is only unlinked, and a used supplier credit gets its amount back.
   */
  async reverse(context: DebitContext, allocationId?: string) {
    const { tx, transfer, access } = context;
    const payments = await tx.purchaseInvoicePayment.findMany({
      where: {
        tenant_id: access.tenantId,
        bank_transaction_id: transfer.id,
        cancelled_at: null,
      },
    });
    if (
      payments.length === 0 ||
      (allocationId && !payments.some(({ id }) => id === allocationId))
    ) {
      throw bankMatchConflict();
    }
    for (const payment of payments) {
      await this.lockInvoice(tx, access.tenantId, payment.purchase_invoice_id, [
        PurchaseInvoiceStatus.POSTED,
        PurchaseInvoiceStatus.PAID,
      ]);
      const changed = await tx.purchaseInvoicePayment.updateMany({
        where: {
          id: payment.id,
          tenant_id: access.tenantId,
          bank_transaction_id: transfer.id,
          cancelled_at: null,
        },
        data: payment.bank_linked_existing
          ? { bank_transaction_id: null, bank_linked_existing: false }
          : {
              cancelled_at: new Date(),
              cancelled_by_user_id: access.userId,
              cancel_reason: CANCEL_REASON,
            },
      });
      if (changed.count !== 1) throw bankMatchConflict();
      if (payment.vendor_credit_note_id) {
        await tx.vendorCreditNote.updateMany({
          where: {
            id: payment.vendor_credit_note_id,
            tenant_id: access.tenantId,
          },
          data: {
            remaining_amount: {
              increment: payment.amount.plus(payment.discount_amount),
            },
          },
        });
        // AUT-4594: the complaint is open again without the credit.
        await releaseSettledGoods(
          tx,
          access.tenantId,
          payment.purchase_invoice_id,
          { reopen: true },
        );
      }
      if (!payment.bank_linked_existing) {
        await tx.purchaseInvoice.updateMany({
          where: {
            id: payment.purchase_invoice_id,
            tenant_id: access.tenantId,
            status: PurchaseInvoiceStatus.PAID,
          },
          data: { status: PurchaseInvoiceStatus.POSTED },
        });
      }
    }
    return {
      reversed: payments.map((payment) => ({
        id: payment.id,
        invoiceId: payment.purchase_invoice_id,
        amount: payment.amount.toFixed(2),
      })),
    };
  }

  private isPayableDebit(transfer: BankTransaction): boolean {
    return (
      isSupplierDebit(transfer) &&
      transfer.currency === 'EUR' &&
      transfer.amount.gt(0)
    );
  }

  /** Touch-lock like the manual payment service, so concurrent payments on one bill serialize. */
  private async lockInvoice(
    tx: Database,
    tenantId: string,
    invoiceId: string,
    statuses: PurchaseInvoiceStatus[],
    legalEntityId?: string,
  ): Promise<boolean> {
    const locked = await tx.purchaseInvoice.updateMany({
      where: {
        id: invoiceId,
        tenant_id: tenantId,
        status: { in: statuses },
        ...(legalEntityId ? companyWhere(legalEntityId) : {}),
      },
      data: { updatedAt: new Date() },
    });
    return locked.count === 1;
  }

  private async linkPayment(
    context: DebitContext,
    paymentId: string,
  ): Promise<string> {
    const { tx, transfer, access } = context;
    const linked = await tx.purchaseInvoicePayment.updateMany({
      where: {
        id: paymentId,
        tenant_id: access.tenantId,
        cancelled_at: null,
        bank_transaction_id: null,
        vendor_credit_note_id: null,
      },
      data: { bank_transaction_id: transfer.id, bank_linked_existing: true },
    });
    if (linked.count !== 1) throw bankMatchConflict();
    return paymentId;
  }

  private async createPayment(
    context: DebitContext,
    invoice: PayableInvoice,
    plan: { amount: Prisma.Decimal; discount: Prisma.Decimal },
    /** Set when the payment was confirmed although the bill is held. */
    holdNote?: string | null,
  ): Promise<string> {
    const { tx, transfer, access } = context;
    // AUT-4614: the lock date of the bill's company, like a payment recorded by hand.
    await assertBillPeriodOpen(
      tx,
      access.tenantId,
      invoice.id,
      transfer.booking_date,
    );
    const created = await tx.purchaseInvoicePayment.create({
      data: {
        tenant_id: access.tenantId,
        purchase_invoice_id: invoice.id,
        paid_at: transfer.booking_date,
        amount: plan.amount,
        discount_amount: plan.discount,
        note: holdNote ?? null,
        despite_hold: holdNote !== undefined,
        recorded_by_user_id: access.userId,
        bank_transaction_id: transfer.id,
      },
      select: { id: true },
    });
    if (payableOpen(invoice).minus(plan.amount).minus(plan.discount).lte(0)) {
      await tx.purchaseInvoice.updateMany({
        where: {
          id: invoice.id,
          tenant_id: access.tenantId,
          status: PurchaseInvoiceStatus.POSTED,
        },
        data: { status: PurchaseInvoiceStatus.PAID },
      });
    }
    return created.id;
  }
}
