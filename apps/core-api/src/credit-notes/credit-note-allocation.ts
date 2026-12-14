import { Prisma } from '@prisma/client';
import { halfUpTax } from '../invoices/invoice-snapshot-v2.js';

export type OriginalLineSnapshot = {
  id: string;
  quantity: Prisma.Decimal;
  net: Prisma.Decimal;
  tax: Prisma.Decimal;
  gross: Prisma.Decimal;
};

export type PriorCreditLine = {
  originalItemId: string;
  quantity: Prisma.Decimal;
  net: Prisma.Decimal;
  tax: Prisma.Decimal;
  gross: Prisma.Decimal;
};

export type LineBalance = {
  quantity: Prisma.Decimal;
  net: Prisma.Decimal;
  tax: Prisma.Decimal;
  gross: Prisma.Decimal;
};

export type AllocatedLineAmounts = LineBalance;

const zero = () => new Prisma.Decimal(0);

function sumPriorForLine(
  priorCredits: PriorCreditLine[],
  originalItemId: string,
): LineBalance {
  const matches = priorCredits.filter(
    (line) => line.originalItemId === originalItemId,
  );
  return {
    quantity: matches.reduce((sum, line) => sum.add(line.quantity), zero()),
    net: matches.reduce((sum, line) => sum.add(line.net), zero()),
    tax: matches.reduce((sum, line) => sum.add(line.tax), zero()),
    gross: matches.reduce((sum, line) => sum.add(line.gross), zero()),
  };
}

function remainingFor(
  original: OriginalLineSnapshot,
  priorCredits: PriorCreditLine[],
): LineBalance {
  const credited = sumPriorForLine(priorCredits, original.id);
  return {
    quantity: original.quantity.sub(credited.quantity),
    net: original.net.sub(credited.net),
    tax: original.tax.sub(credited.tax),
    gross: original.gross.sub(credited.gross),
  };
}

export function computeRemainingLineBalances(
  originalLines: OriginalLineSnapshot[],
  priorCredits: PriorCreditLine[],
): Map<string, LineBalance> {
  const remaining = new Map<string, LineBalance>();

  for (const original of originalLines) {
    remaining.set(original.id, remainingFor(original, priorCredits));
  }

  return remaining;
}

export function allocateCreditLineAmounts(input: {
  original: OriginalLineSnapshot;
  creditQuantity: Prisma.Decimal;
  priorCredits: PriorCreditLine[];
}): AllocatedLineAmounts {
  const { original, creditQuantity, priorCredits } = input;
  const remaining = remainingFor(original, priorCredits);

  if (creditQuantity.lte(0) || creditQuantity.gt(remaining.quantity)) {
    throw new Error('Credit quantity exceeds remaining balance');
  }

  if (creditQuantity.eq(remaining.quantity)) {
    if (
      remaining.net.lte(0) &&
      remaining.tax.lte(0) &&
      remaining.gross.lte(0)
    ) {
      throw new Error(
        'No remaining creditable amount is available for this line',
      );
    }
    return remaining;
  }

  const net = Prisma.Decimal.min(
    original.net
      .mul(creditQuantity)
      .div(original.quantity)
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    remaining.net,
  );
  const tax = Prisma.Decimal.min(
    original.tax
      .mul(creditQuantity)
      .div(original.quantity)
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    remaining.tax,
  );
  const gross = Prisma.Decimal.min(net.add(tax), remaining.gross);

  if (net.lte(0) && tax.lte(0) && gross.lte(0)) {
    throw new Error(
      'No remaining creditable amount is available for this line',
    );
  }

  return { quantity: creditQuantity, net, tax, gross };
}

/**
 * Amount-only credit (Kulanz / price reduction) on one line: the entered net amount is credited, VAT follows the
 * line rate. Quantity stays untouched, so the line keeps its full remaining quantity. Crediting the whole
 * remaining net returns the exact remaining VAT and gross.
 */
export function allocateCreditNetAmount(input: {
  original: OriginalLineSnapshot;
  netAmount: Prisma.Decimal;
  taxRate: Prisma.Decimal;
  priorCredits: PriorCreditLine[];
}): AllocatedLineAmounts {
  const { original, netAmount, taxRate, priorCredits } = input;
  const remaining = remainingFor(original, priorCredits);

  if (remaining.quantity.lte(0) || remaining.net.lte(0)) {
    throw new Error(
      'No remaining creditable amount is available for this line',
    );
  }
  if (netAmount.lte(0) || netAmount.gt(remaining.net)) {
    throw new Error('Credit amount exceeds remaining balance');
  }

  const tax = netAmount.eq(remaining.net)
    ? remaining.tax
    : Prisma.Decimal.min(halfUpTax(netAmount, taxRate), remaining.tax);
  return {
    quantity: zero(),
    net: netAmount,
    tax,
    gross: netAmount.add(tax),
  };
}
