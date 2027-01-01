import {
  CreditNoteStatus,
  Prisma,
  type Payment,
} from '@prisma/client';
import {
  computeWriteOffTax,
  standingTaxLines,
  type WriteOffTax,
} from '../finance/write-off/write-off-tax.js';
import {
  writeOffLimits,
  type BankWriteOffReason,
} from '../finance/write-off/write-off-limits.js';
import {
  bankWriteOffLimitExceeded,
  bankWriteOffNotPossible,
} from './bank-matching.errors.js';

export type PlannedWriteOff = WriteOffTax & {
  reason: BankWriteOffReason;
  amount: Prisma.Decimal;
};

type WriteOffRequest = {
  invoiceId: string;
  reason: BankWriteOffReason;
  gross: Prisma.Decimal;
  /** Open balance of the invoice after this allocation. */
  rest: Prisma.Decimal;
};

async function loadTaxFacts(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
) {
  const invoice = await tx.invoice.findFirstOrThrow({
    where: { id: invoiceId, tenant_id: tenantId },
    select: {
      snapshot: true,
      items: {
        where: { tenant_id: tenantId },
        select: { id: true, accounting_snapshot: true },
      },
      credit_notes: {
        where: { tenant_id: tenantId, status: CreditNoteStatus.FINALIZED },
        select: { snapshot: true },
      },
      // AUT-4237: a margin already given up as bad debt cannot be taken back a second time.
      write_offs: {
        where: { tenant_id: tenantId, reversed_on: null },
        select: { tax_lines: true },
      },
    },
  });
  return { ...invoice, standing: standingTaxLines(invoice.write_offs) };
}

/**
 * Checks every requested write-off against the tenant limits and freezes its VAT split. Only a transfer that is
 * fully used may leave a written-off rest: money left over would cover it.
 */
export async function planWriteOffs(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    transferRest: Prisma.Decimal;
    requests: WriteOffRequest[];
  },
): Promise<Map<string, PlannedWriteOff>> {
  const planned = new Map<string, PlannedWriteOff>();
  if (!input.requests.length) return planned;
  if (!input.transferRest.isZero()) throw bankWriteOffNotPossible();
  const settings = await tx.financeSettings.findFirstOrThrow({
    where: { tenant_id: input.tenantId },
    select: {
      write_off_small_amount_limit: true,
      write_off_skonto_percent_limit: true,
    },
  });
  for (const { invoiceId, reason, gross, rest } of input.requests) {
    if (!rest.gt(0)) throw bankWriteOffNotPossible();
    if (rest.gt(writeOffLimits(settings, gross)[reason])) {
      throw bankWriteOffLimitExceeded();
    }
    const tax = computeWriteOffTax(
      rest,
      await loadTaxFacts(tx, input.tenantId, invoiceId),
    );
    if (!tax) throw bankWriteOffNotPossible();
    planned.set(invoiceId, { ...tax, reason, amount: rest });
  }
  return planned;
}

type AllocationLine = {
  invoice: { id: string; total_gross: Prisma.Decimal };
  amount: Prisma.Decimal;
  balance: Prisma.Decimal;
  writeOff?: BankWriteOffReason | null;
};

/** The write-offs asked for by the lines of one allocation plan. */
export function writeOffRequests(lines: AllocationLine[]): WriteOffRequest[] {
  return lines.flatMap(({ invoice, amount, balance, writeOff }) =>
    writeOff
      ? [
          {
            invoiceId: invoice.id,
            reason: writeOff,
            gross: invoice.total_gross,
            rest: balance.minus(amount),
          },
        ]
      : [],
  );
}

/** The balance the payment has to cover: a written-off rest is no longer owed. */
export function balanceAfterWriteOff(
  balance: Prisma.Decimal,
  writeOff: PlannedWriteOff | undefined,
): Prisma.Decimal {
  return writeOff ? balance.minus(writeOff.amount) : balance;
}

/** Stores the planned write-off with its payment; does nothing for a payment without one. */
export async function recordWriteOff(
  tx: Prisma.TransactionClient,
  input: {
    payment: Payment;
    bookingDate: Date;
    writeOff: PlannedWriteOff | undefined;
  },
): Promise<void> {
  const { payment, bookingDate, writeOff } = input;
  if (!writeOff) return;
  await tx.invoiceWriteOff.create({
    data: {
      tenant_id: payment.tenant_id,
      invoice_id: payment.invoice_id,
      payment_id: payment.id,
      site_id: payment.site_id,
      legal_entity_id: payment.legal_entity_id,
      reason: writeOff.reason,
      amount: writeOff.amount,
      net: writeOff.net,
      tax: writeOff.tax,
      tax_lines: writeOff.lines,
      booked_on: bookingDate,
      created_by_user_id: payment.recorded_by_user_id,
    },
  });
}

/** Undo of a bank allocation takes its write-off and VAT correction back with it. */
export async function reverseWriteOffs(
  tx: Prisma.TransactionClient,
  tenantId: string,
  paymentIds: string[],
  day: Date,
): Promise<void> {
  await tx.invoiceWriteOff.updateMany({
    where: {
      tenant_id: tenantId,
      payment_id: { in: paymentIds },
      reversed_on: null,
    },
    data: { reversed_on: day },
  });
}
