import {
  Prisma,
  PurchaseCostType,
  PurchasePriceChoice,
  PurchaseTaxCode,
} from '@prisma/client';

import Decimal = Prisma.Decimal;

/** AUT-4885: what decides the cost type of a supplier credit that belongs to this bill. */
export const CREDIT_BILL_LINE_SELECT = {
  tax_rate: true,
  tax_code: true,
  export_tax_rate: true,
  line_total: true,
  cost_type: true,
  is_rounding: true,
  purchase_order_item_id: true,
  vehicle_purchase_id: true,
  price_choice: true,
} satisfies Prisma.PurchaseInvoiceLineSelect;

type BillLine = Prisma.PurchaseInvoiceLineGetPayload<{
  select: typeof CREDIT_BILL_LINE_SELECT;
}>;

export const CREDIT_COST_TYPE_SELECT = {
  cost_type: true,
  cost_type_chosen: true,
  return_credits: { select: { id: true }, take: 1 },
} satisfies Prisma.VendorCreditNoteSelect;

export type CreditTax = {
  tax_code: PurchaseTaxCode;
  tax_rate: Decimal.Value;
  export_tax_rate?: Decimal.Value | null;
};

/** IG and reverse-charge documents without a reference rate count as 19 %, as in the export. */
function sameTax(line: BillLine, tax: CreditTax): boolean {
  if (line.tax_code !== tax.tax_code || !line.tax_rate.eq(tax.tax_rate)) {
    return false;
  }
  return (
    line.tax_code === PurchaseTaxCode.DOMESTIC ||
    new Decimal(line.export_tax_rate ?? 19).eq(tax.export_tax_rate ?? 19)
  );
}

/** Null = the default expense account. A car has no cost type, and its complained price is booked there too. */
function lineCostType(line: BillLine): PurchaseCostType | null {
  if (line.vehicle_purchase_id) return null;
  return line.purchase_order_item_id ? PurchaseCostType.PARTS : line.cost_type;
}

/**
 * Cost types of the bill at the tax of the credit, the one to propose first: the largest amount, but "none" when the
 * price of a car is complained, because the credit then corrects that difference.
 */
export function billCostTypes(
  lines: readonly BillLine[],
  tax: CreditTax,
): (PurchaseCostType | null)[] {
  const matching = lines.filter(
    (line) => !line.is_rounding && sameTax(line, tax),
  );
  const totals = new Map<PurchaseCostType | null, Decimal>();
  for (const line of matching) {
    const type = lineCostType(line);
    totals.set(
      type,
      (totals.get(type) ?? new Decimal(0)).plus(line.line_total),
    );
  }
  const types = [...totals]
    .sort(
      ([leftType, left], [rightType, right]) =>
        right.comparedTo(left) ||
        String(leftType).localeCompare(String(rightType)),
    )
    .map(([type]) => type);
  const carComplained = matching.some(
    (line) =>
      line.vehicle_purchase_id &&
      line.price_choice === PurchasePriceChoice.COMPLAINT,
  );
  return carComplained
    ? [null, ...types.filter((type) => type !== null)]
    : types;
}

type CreditWithCostType = CreditTax & {
  cost_type: PurchaseCostType | null;
  cost_type_chosen: boolean;
  return_credits: readonly unknown[];
  purchase_invoice: { lines: readonly BillLine[] } | null;
};

/**
 * Cost type a supplier credit is booked with: the user's choice, else parts for returned goods, else the one stored
 * from the bill. Credits recorded before AUT-4885 follow their bill only when it has one account at their VAT rate;
 * `accountOf` names the account of a cost type.
 */
export function creditCostType(
  credit: CreditWithCostType,
  accountOf: (type: PurchaseCostType | null) => string | null = (type) => type,
): PurchaseCostType | null {
  if (credit.cost_type_chosen) return credit.cost_type;
  if (credit.return_credits.length > 0) return PurchaseCostType.PARTS;
  if (credit.cost_type) return credit.cost_type;
  const types = billCostTypes(credit.purchase_invoice?.lines ?? [], credit);
  return new Set(types.map(accountOf)).size === 1 ? types[0] : null;
}
