import { Injectable } from '@nestjs/common';
import {
  Prisma,
  PurchaseInvoiceStatus,
  type BankTransaction,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import {
  ACTIVE_REVERSALS_INCLUDE,
  NOT_REVERSED_WHERE,
  openAmount,
  skontoViolatesTerms,
} from '../purchase/purchase-invoice-payment.helpers.js';
import {
  assertHoldConfirmed,
  paymentTouchesHold,
  toHoldView,
  UNRELEASED_HOLD,
} from '../purchase/purchase-invoice-hold.js';
import { releaseSettledGoods } from '../purchase/purchase-billed-goods.release.js';
import { assertBillPeriodOpen } from '../purchase/purchase-invoice-period.js';
import {
  assertSkontoOverride,
  auditSkontoOverride,
} from '../purchase/purchase-invoice-skonto-override.js';
import {
  preselectCollective,
  suggestedVendorId,
} from './bank-collective-match.js';
import { planCollective, type CollectivePlan } from './bank-collective-plan.js';
import type {
  BankCollectiveOptionsDto,
  ConfirmBankCollectiveDto,
} from './bank-collective.dto.js';
import {
  computeIbanFingerprint,
  readIbanHmacSecret,
} from './bank-iban-fingerprint.js';
import {
  bankCollectiveBillChanged,
  bankCollectiveCreditChanged,
  bankCollectiveOtherParty,
  bankInvoiceNotFound,
} from './bank-matching.errors.js';
import { availableSkonto } from './bank-payable-match.js';
import { normalizeIban } from './camt053.parser.js';

type Database = Prisma.TransactionClient;
type BookingContext = {
  tx: Database;
  transfer: BankTransaction;
  access: { tenantId: string; userId: string };
};

const PAGE_SIZE = 500;

/** Every row of a query, read in pages: no bill may be left out because there are many. */
async function allPages<T extends { id: string }>(
  read: (page: {
    take: number;
    cursor?: { id: string };
    skip?: number;
  }) => Promise<T[]>,
): Promise<T[]> {
  const all: T[] = [];
  for (;;) {
    const afterId = all.at(-1)?.id;
    const rows = await read({
      take: PAGE_SIZE,
      ...(afterId ? { cursor: { id: afterId }, skip: 1 } : {}),
    });
    all.push(...rows);
    if (rows.length < PAGE_SIZE) return all;
  }
}

/** What the supplier list and the guess need of an open bill. */
const SUPPLIER_SELECT = {
  id: true,
  vendor_id: true,
  invoice_number: true,
  vendor_invoice_number: true,
  due_date: true,
  total_amount: true,
  vendor: { select: { name: true, iban: true } },
  payments: {
    where: { cancelled_at: null },
    select: { amount: true, discount_amount: true },
  },
} satisfies Prisma.PurchaseInvoiceSelect;

type SupplierBill = Prisma.PurchaseInvoiceGetPayload<{
  select: typeof SUPPLIER_SELECT;
}>;

const byDueDay = (
  a: { id: string; due_date: Date },
  b: { id: string; due_date: Date },
) => a.due_date.getTime() - b.due_date.getTime() || a.id.localeCompare(b.id);

const BILL_INCLUDE = {
  vendor: { select: { name: true, iban: true } },
  payments: { where: { cancelled_at: null } },
  reversals: ACTIVE_REVERSALS_INCLUDE,
  holds: UNRELEASED_HOLD,
} satisfies Prisma.PurchaseInvoiceInclude;

type BillRow = Prisma.PurchaseInvoiceGetPayload<{
  include: typeof BILL_INCLUDE;
}>;

const billNumber = (bill: BillRow) =>
  bill.invoice_number ?? bill.vendor_invoice_number;

const discountOn = (bill: BillRow, bookingDate: Date) =>
  availableSkonto(
    {
      id: bill.id,
      number: bill.invoice_number,
      vendorInvoiceNumber: bill.vendor_invoice_number,
      vendorName: bill.vendor.name,
      vendorIbanFingerprint: null,
      total: bill.total_amount,
      skontoPercent: bill.skonto_percent,
      skontoDeadline: bill.skonto_deadline,
      payments: bill.payments.map((payment) => ({
        id: payment.id,
        amount: payment.amount,
        discount: payment.discount_amount,
        paidAt: payment.paid_at,
        linkedToBank: false,
      })),
    },
    bookingDate,
  );

/** A bill or credit without a company belongs to any (as for supplier credit offsets). */
const sameCompany = (legalEntityId: string | null, transfer: BankTransaction) =>
  !legalEntityId || legalEntityId === transfer.legal_entity_id;

const companyWhere = (transfer: BankTransaction) => ({
  OR: [
    { legal_entity_id: transfer.legal_entity_id },
    { legal_entity_id: null },
  ],
});

/** AUT-4617: one debit of a supplier settles several of their bills less their open credits. */
@Injectable()
export class BankCollectiveService {
  constructor(private readonly audit: AuditService) {}

  /** Open bills and credits of one supplier, with what ACP would tick. */
  async options(
    db: Database,
    transfer: BankTransaction,
    requestedVendorId: string | undefined,
  ): Promise<Omit<BankCollectiveOptionsDto, 'canOverrideSkonto'>> {
    const tenantId = transfer.tenant_id;
    const open = await this.openBills(db, transfer);
    const vendorId =
      requestedVendorId ?? this.guessVendor(tenantId, transfer, open);
    const vendors = new Map(
      open.map((bill) => [bill.vendor_id, bill.vendor.name]),
    );
    const credits = vendorId
      ? await db.vendorCreditNote.findMany({
          where: {
            tenant_id: tenantId,
            vendor_id: vendorId,
            remaining_amount: { gt: 0 },
            ...companyWhere(transfer),
          },
          orderBy: [{ credit_date: 'asc' }, { id: 'asc' }],
        })
      : [];
    const bills = vendorId
      ? await this.supplierBills(db, transfer, vendorId)
      : [];
    // AUT-4911: a held bill is never ticked by ACP.
    const picked = preselectCollective(
      transfer,
      bills.filter((bill) => !bill.hold),
      credits,
    );
    return {
      vendors: [...vendors]
        .map(([id, name]) => ({ vendorId: id, name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      vendorId: vendorId ?? null,
      preselection: picked.preselection,
      bills: bills.map((bill) => ({
        invoiceId: bill.invoiceId,
        number: bill.number,
        dueDate: bill.dueDate.toISOString().slice(0, 10),
        openAmount: bill.open.toFixed(2),
        discount: bill.discount.toFixed(2),
        preselected: picked.billIds.has(bill.invoiceId),
        hold: bill.hold,
      })),
      credits: credits.map((credit) => ({
        creditNoteId: credit.id,
        number: credit.credit_number,
        remainingAmount: credit.remaining_amount.toFixed(2),
        preselected: picked.creditIds.has(credit.id),
      })),
    };
  }

  /** Open bills of all suppliers, oldest due day first. */
  private async openBills(db: Database, transfer: BankTransaction) {
    const rows = await allPages((page) =>
      db.purchaseInvoice.findMany({
        where: this.postedWhere(transfer),
        select: SUPPLIER_SELECT,
        orderBy: { id: 'asc' },
        ...page,
      }),
    );
    return rows
      .filter((row) => openAmount(row.total_amount, row.payments).gt(0))
      .sort(byDueDay);
  }

  /** The open bills of the chosen supplier, with what the dialog shows per bill. */
  private async supplierBills(
    db: Database,
    transfer: BankTransaction,
    vendorId: string,
  ) {
    const rows = await allPages((page) =>
      db.purchaseInvoice.findMany({
        where: { ...this.postedWhere(transfer), vendor_id: vendorId },
        include: BILL_INCLUDE,
        orderBy: { id: 'asc' },
        ...page,
      }),
    );
    return rows
      .sort(byDueDay)
      .map((row) => {
        const open = openAmount(row.total_amount, row.payments);
        return {
          invoiceId: row.id,
          number: billNumber(row),
          numbers: [row.invoice_number, row.vendor_invoice_number],
          dueDate: row.due_date,
          open,
          discount: discountOn(row, transfer.booking_date),
          hold: toHoldView(row, open),
        };
      })
      .filter((bill) => bill.open.gt(0));
  }

  private postedWhere(transfer: BankTransaction) {
    return {
      tenant_id: transfer.tenant_id,
      status: PurchaseInvoiceStatus.POSTED,
      AND: [NOT_REVERSED_WHERE, companyWhere(transfer)],
    } satisfies Prisma.PurchaseInvoiceWhereInput;
  }

  private guessVendor(
    tenantId: string,
    transfer: BankTransaction,
    open: readonly SupplierBill[],
  ) {
    const secret = readIbanHmacSecret();
    return suggestedVendorId(
      transfer,
      open.map((row) => ({
        vendorId: row.vendor_id,
        vendorName: row.vendor.name,
        vendorIbanFingerprint: row.vendor.iban
          ? computeIbanFingerprint(
              tenantId,
              normalizeIban(row.vendor.iban),
              secret,
            )
          : null,
        numbers: [row.invoice_number, row.vendor_invoice_number],
      })),
    );
  }

  /** Books everything or nothing; the caller holds the transaction and has checked the bank line. */
  async book(
    context: BookingContext,
    dto: ConfirmBankCollectiveDto,
    canOverrideSkonto: boolean,
  ) {
    const credits = await this.lockCredits(context, dto);
    const bills = await this.lockBills(context, dto);
    const restReason = dto.restReason?.trim() || null;
    const plan = planCollective({
      debit: context.transfer.amount,
      bills: bills.map(({ line, open }) => ({
        invoiceId: line.invoiceId,
        open,
        discount: new Prisma.Decimal(line.discount ?? 0),
        amount: line.amount ? new Prisma.Decimal(line.amount) : null,
      })),
      credits: credits.map((credit) => ({
        creditNoteId: credit.id,
        amount: credit.remaining_amount,
      })),
      restReason,
    });
    await this.checkDiscounts(context, dto, bills, canOverrideSkonto);
    const heldIds = this.heldBillIds(bills, plan);
    const holdNote = dto.holdNote?.trim() || null;
    if (heldIds.size) assertHoldConfirmed(true, holdNote);
    // AUT-4614: the lock date of each bill's company, like the single-bill debit.
    for (const { row } of bills) {
      await assertBillPeriodOpen(
        context.tx,
        context.access.tenantId,
        row.id,
        context.transfer.booking_date,
      );
    }
    const rows = await this.write(context, plan, heldIds, holdNote);
    for (const credit of credits) {
      await context.tx.vendorCreditNote.updateMany({
        where: { id: credit.id, tenant_id: context.access.tenantId },
        data: { remaining_amount: 0 },
      });
    }
    // AUT-4594: a deducted credit may settle a complaint, so the complained goods stop counting as billed.
    const credited = rows.flatMap((r) => (r.creditNoteId ? [r.invoiceId] : []));
    for (const billId of new Set(credited)) {
      await releaseSettledGoods(context.tx, context.access.tenantId, billId);
    }
    return {
      // Credit offsets moved no money, so they are no allocation of the debit.
      allocations: rows
        .filter((row) => !row.creditNoteId)
        .map((row) => ({
          id: row.id,
          invoiceId: row.invoiceId,
          amount: row.amount.toFixed(2),
        })),
      audit: {
        vendorId: dto.vendorId,
        credits: credits.map((credit) => ({
          creditNoteId: credit.id,
          amount: credit.remaining_amount.toFixed(2),
        })),
        rows: rows.map((row) => ({
          id: row.id,
          invoiceId: row.invoiceId,
          amount: row.amount.toFixed(2),
          discount: row.discount.toFixed(2),
          creditNoteId: row.creditNoteId,
        })),
        rest: plan.rest.toFixed(2),
        restReason: plan.rest.isZero() ? null : restReason,
        despiteHold: [...heldIds],
      },
    };
  }

  /** A repeated request after success: the debit already carries exactly these bills. */
  async isBooked(context: BookingContext, dto: ConfirmBankCollectiveDto) {
    const booked = await context.tx.purchaseInvoicePayment.findMany({
      where: {
        tenant_id: context.access.tenantId,
        bank_transaction_id: context.transfer.id,
        cancelled_at: null,
      },
      select: { purchase_invoice_id: true },
    });
    const ids = new Set(booked.map((row) => row.purchase_invoice_id));
    return (
      context.transfer.version === dto.expectedVersion + 1 &&
      ids.size === dto.bills.length &&
      dto.bills.every((bill) => ids.has(bill.invoiceId))
    );
  }

  /** Touch-lock, then read: an offset elsewhere either ran before this read or waits for this debit. */
  private async lockCredits(
    { tx, transfer, access }: BookingContext,
    dto: ConfirmBankCollectiveDto,
  ) {
    const wanted = dto.credits ?? [];
    if (!wanted.length) return [];
    const where = {
      tenant_id: access.tenantId,
      id: { in: wanted.map((credit) => credit.creditNoteId) },
    };
    await tx.vendorCreditNote.updateMany({
      where,
      data: { updatedAt: new Date() },
    });
    const found = await tx.vendorCreditNote.findMany({
      where,
      orderBy: [{ credit_date: 'asc' }, { id: 'asc' }],
    });
    if (found.length !== wanted.length) throw bankInvoiceNotFound();
    for (const credit of found) {
      if (
        credit.vendor_id !== dto.vendorId ||
        !sameCompany(credit.legal_entity_id, transfer)
      ) {
        throw bankCollectiveOtherParty(credit.credit_number);
      }
      const seen = wanted.find((line) => line.creditNoteId === credit.id)!;
      if (
        !credit.remaining_amount.gt(0) ||
        !credit.remaining_amount.equals(seen.remainingAmount)
      ) {
        throw bankCollectiveCreditChanged(credit.credit_number);
      }
    }
    return found;
  }

  /** Touch-lock like every payment on a bill, then check each one is still what the user saw. */
  private async lockBills(
    { tx, transfer, access }: BookingContext,
    dto: ConfirmBankCollectiveDto,
  ) {
    const where = {
      tenant_id: access.tenantId,
      id: { in: dto.bills.map((bill) => bill.invoiceId) },
    };
    await tx.purchaseInvoice.updateMany({
      where,
      data: { updatedAt: new Date() },
    });
    const found = new Map(
      (await tx.purchaseInvoice.findMany({ where, include: BILL_INCLUDE })).map(
        (row) => [row.id, row],
      ),
    );
    return dto.bills.map((line) => {
      const row = found.get(line.invoiceId);
      if (!row) throw bankInvoiceNotFound();
      if (
        row.vendor_id !== dto.vendorId ||
        !sameCompany(row.legal_entity_id, transfer)
      ) {
        throw bankCollectiveOtherParty(billNumber(row));
      }
      const open = openAmount(row.total_amount, row.payments);
      const reversed = row.reverses_invoice_id || row.reversals.length > 0;
      if (
        row.status !== PurchaseInvoiceStatus.POSTED ||
        reversed ||
        !open.equals(line.openAmount)
      ) {
        throw bankCollectiveBillChanged(billNumber(row));
      }
      return { line, row, open };
    });
  }

  /** Bills whose held part this debit pays with money; a deducted supplier credit settles a hold and needs no note. */
  private heldBillIds(
    bills: Awaited<ReturnType<BankCollectiveService['lockBills']>>,
    plan: CollectivePlan,
  ): Set<string> {
    const moneyOn = (invoiceId: string) =>
      plan.rows
        .filter((row) => row.invoiceId === invoiceId && !row.creditNoteId)
        .reduce(
          (sum, row) => sum.plus(row.amount).plus(row.discount),
          new Prisma.Decimal(0),
        );
    return new Set(
      bills
        .filter(({ row, open }) =>
          paymentTouchesHold(row.holds, open, moneyOn(row.id)),
        )
        .map(({ row }) => row.id),
    );
  }

  /** Same rights as for a single bill: beyond rate or deadline needs the permission and a note. */
  private async checkDiscounts(
    { tx, transfer }: BookingContext,
    dto: ConfirmBankCollectiveDto,
    bills: Awaited<ReturnType<BankCollectiveService['lockBills']>>,
    canOverride: boolean,
  ) {
    const note = dto.skontoNote?.trim() || null;
    for (const { line, row } of bills) {
      const discount = new Prisma.Decimal(line.discount ?? 0);
      const earlier = row.payments.reduce(
        (sum, payment) => sum.plus(payment.discount_amount),
        new Prisma.Decimal(0),
      );
      if (!skontoViolatesTerms(row, earlier, discount, transfer.booking_date)) {
        continue;
      }
      assertSkontoOverride(canOverride, note);
      await auditSkontoOverride(this.audit, tx, row, earlier, discount, note);
    }
  }

  private async write(
    { tx, transfer, access }: BookingContext,
    plan: CollectivePlan,
    heldIds: ReadonlySet<string>,
    holdNote: string | null,
  ) {
    const rows = plan.rows.map((row) => {
      const despiteHold = !row.creditNoteId && heldIds.has(row.invoiceId);
      return {
        ...row,
        id: randomUUID(),
        despiteHold,
        note: despiteHold
          ? [row.note, holdNote].filter(Boolean).join(' · ')
          : row.note,
      };
    });
    await tx.purchaseInvoicePayment.createMany({
      data: rows.map((row) => ({
        id: row.id,
        tenant_id: access.tenantId,
        purchase_invoice_id: row.invoiceId,
        paid_at: transfer.booking_date,
        amount: row.amount,
        discount_amount: row.discount,
        note: row.note,
        despite_hold: row.despiteHold,
        vendor_credit_note_id: row.creditNoteId,
        recorded_by_user_id: access.userId,
        bank_transaction_id: transfer.id,
      })),
    });
    await tx.purchaseInvoice.updateMany({
      where: {
        tenant_id: access.tenantId,
        id: { in: plan.paidInvoiceIds },
        status: PurchaseInvoiceStatus.POSTED,
      },
      data: { status: PurchaseInvoiceStatus.PAID },
    });
    return rows;
  }
}
