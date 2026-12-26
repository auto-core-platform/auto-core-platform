import { UnprocessableEntityException } from '@nestjs/common';
import { CashTenderKind, Prisma } from '@prisma/client';

/** AUT-4489: how one cash/card amount is spread over the invoices of a movement. */

/** Cash of this much or more in one receipt, or for one invoice, needs the money laundering reminder. */
export const AML_CASH_THRESHOLD = new Prisma.Decimal(10_000);

export type InvoiceShare = { invoiceId: string; amount: Prisma.Decimal };
export type TenderShare = InvoiceShare & { kind: CashTenderKind };

export type Tenders = {
  cash: Prisma.Decimal;
  card: Prisma.Decimal;
  cashGiven: Prisma.Decimal;
  change: Prisma.Decimal;
};

const ZERO = new Prisma.Decimal(0);

export function sumOf(values: Prisma.Decimal[]): Prisma.Decimal {
  return values.reduce((sum, value) => sum.plus(value), ZERO);
}

function amountInvalid(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'REGISTER_PAYMENT_AMOUNT_INVALID',
    message: 'The amounts do not add up.',
  });
}

/** Cash and card must add up to the invoice shares; more cash than due is given back as change. */
export function readTenders(
  shares: InvoiceShare[],
  input: { cashAmount: string; cardAmount: string; cashGiven?: string },
): Tenders {
  const cash = new Prisma.Decimal(input.cashAmount);
  const card = new Prisma.Decimal(input.cardAmount);
  const cashGiven = new Prisma.Decimal(input.cashGiven ?? input.cashAmount);
  const total = sumOf(shares.map((share) => share.amount));
  const invalid =
    shares.some((share) => share.amount.lte(0)) ||
    new Set(shares.map((share) => share.invoiceId)).size !== shares.length ||
    cash.lt(0) ||
    card.lt(0) ||
    !cash.plus(card).equals(total) ||
    cashGiven.lt(cash) ||
    (cash.isZero() && !cashGiven.isZero());
  if (invalid) throw amountInvalid();
  return { cash, card, cashGiven, change: cashGiven.minus(cash) };
}

/** Cash is assigned first, to the invoices in the order shown; card takes the rest. */
export function allocateTenders(
  shares: InvoiceShare[],
  cash: Prisma.Decimal,
): TenderShare[] {
  let cashLeft = cash;
  return shares.flatMap(({ invoiceId, amount }) => {
    const inCash = Prisma.Decimal.min(cashLeft, amount);
    cashLeft = cashLeft.minus(inCash);
    return [
      { invoiceId, kind: CashTenderKind.CASH, amount: inCash },
      { invoiceId, kind: CashTenderKind.CARD, amount: amount.minus(inCash) },
    ].filter((part) => part.amount.gt(0));
  });
}

/** Whether the reminder of the money laundering law applies (spec: one receipt, or one invoice in total). */
export function needsAmlConfirmation(
  parts: TenderShare[],
  earlierCashByInvoice: ReadonlyMap<string, Prisma.Decimal>,
): boolean {
  const cashParts = parts.filter((part) => part.kind === CashTenderKind.CASH);
  if (sumOf(cashParts.map((part) => part.amount)).gte(AML_CASH_THRESHOLD)) {
    return true;
  }
  return cashParts.some((part) =>
    part.amount
      .plus(earlierCashByInvoice.get(part.invoiceId) ?? ZERO)
      .gte(AML_CASH_THRESHOLD),
  );
}
