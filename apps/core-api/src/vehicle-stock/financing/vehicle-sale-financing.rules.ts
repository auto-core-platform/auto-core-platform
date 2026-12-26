import {
  PaymentStatus,
  Prisma,
  VehicleSaleFinancingKind,
  VehicleSaleFinancingState,
} from '@prisma/client';
import {
  computeInvoiceBalance,
  type InvoiceBalanceInput,
  type InvoiceBalancePayment,
  type InvoiceBalanceWriteOff,
} from '../../finance/receivables/invoice-balance.js';

/** States in which the bank has agreed to pay; only then its part is kept off the customer's dunning. */
export const AGREED_FINANCING_STATES: readonly VehicleSaleFinancingState[] = [
  VehicleSaleFinancingState.APPROVED,
  VehicleSaleFinancingState.PAPERS_SENT,
  VehicleSaleFinancingState.PAID_OUT,
];

export type FinancingFacts = {
  kind: VehicleSaleFinancingKind;
  state: VehicleSaleFinancingState;
  financed_amount: Prisma.Decimal | null;
};

export type FinancingPayment = InvoiceBalancePayment & {
  from_financer?: boolean;
};

export type FinancedInvoiceInput = Omit<
  InvoiceBalanceInput,
  'payments' | 'write_offs'
> & {
  payments?: readonly FinancingPayment[];
  write_offs?: readonly InvoiceBalanceWriteOff[];
};

const ZERO = new Prisma.Decimal(0);

const SETTLED: readonly string[] = [
  PaymentStatus.SETTLED,
  PaymentStatus.SETTLED_EXTERNAL,
];

/** The person who is not the company of a leasing sale: the driver. Else the buyer. */
export function privatePartyId(sale: {
  customer_id: string;
  financing?: { driver_customer_id: string | null } | null;
}): string {
  return sale.financing?.driver_customer_id ?? sale.customer_id;
}

/** What the bank has already paid, with the rest written off together with such a payment. */
function paidByFinancer(invoice: FinancedInvoiceInput): Prisma.Decimal {
  const own = (invoice.payments ?? []).filter(
    (payment) => payment.from_financer && SETTLED.includes(payment.status),
  );
  const ids = new Set(own.map((payment) => payment.id as string));
  const writtenOff = (invoice.write_offs ?? []).filter(
    (writeOff) =>
      !writeOff.reversed_on && ids.has(writeOff.payment_id as string),
  );
  return [...own, ...writtenOff].reduce(
    (sum, row) => sum.plus(row.amount as Prisma.Decimal),
    ZERO,
  );
}

/**
 * The open amount of the bank: its part of the loan less what it paid, never more than the invoice still
 * has open. Trade-in and deposit settle the customer's part first. A refused loan leaves nothing to the bank.
 */
export function bankOpenAmount(
  financing: FinancingFacts | null | undefined,
  outstanding: Prisma.Decimal,
  paid: Prisma.Decimal = ZERO,
): Prisma.Decimal {
  if (
    !financing ||
    financing.kind !== VehicleSaleFinancingKind.LOAN ||
    financing.state === VehicleSaleFinancingState.REFUSED
  ) {
    return ZERO;
  }
  const rest = (financing.financed_amount ?? ZERO).minus(paid);
  return Prisma.Decimal.max(ZERO, Prisma.Decimal.min(rest, outstanding));
}

/** Who still owes what on an issued sale invoice. */
export function splitOpenAmount(
  financing: FinancingFacts | null | undefined,
  invoice: FinancedInvoiceInput,
): { customerOpen: Prisma.Decimal; bankOpen: Prisma.Decimal } {
  const { outstanding } = computeInvoiceBalance(invoice);
  const bankOpen = bankOpenAmount(
    financing,
    outstanding,
    paidByFinancer(invoice),
  );
  return { customerOpen: outstanding.minus(bankOpen), bankOpen };
}

/** The amount the customer can be dunned for: without the part of a bank that agreed to pay it. */
export function dunnableOutstanding(
  invoice: FinancedInvoiceInput & {
    vehicle_sale?: { financing: FinancingFacts | null } | null;
  },
): Prisma.Decimal {
  const financing = invoice.vehicle_sale?.financing;
  if (!financing || !AGREED_FINANCING_STATES.includes(financing.state)) {
    return computeInvoiceBalance(invoice).outstanding;
  }
  return splitOpenAmount(financing, invoice).customerOpen;
}

/** The approval is still running out before the car is to be handed over. */
export function approvalExpiresBeforeHandover(sale: {
  handed_over_at: Date | null;
  financing: {
    state: VehicleSaleFinancingState;
    approval_valid_until: Date | null;
    planned_handover_on: Date | null;
  };
}): boolean {
  const { state, approval_valid_until, planned_handover_on } = sale.financing;
  return (
    !sale.handed_over_at &&
    AGREED_FINANCING_STATES.includes(state) &&
    state !== VehicleSaleFinancingState.PAID_OUT &&
    approval_valid_until !== null &&
    planned_handover_on !== null &&
    approval_valid_until < planned_handover_on
  );
}
