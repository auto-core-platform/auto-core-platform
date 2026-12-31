import { ConflictException } from '@nestjs/common';
import { Prisma, PurchaseInvoiceStatus, PurchaseTaxCode } from '@prisma/client';

import { lineNetAmount } from '../common/utils/unit-price.js';
import {
  type EInvoiceTaxGroup,
  readEInvoiceAmounts,
} from './purchase-invoice-e-invoice.js';

/** AUT-3265: differences up to this amount may be rounded to the total on the paper bill. */
const ROUNDING_TOLERANCE = new Prisma.Decimal('0.05');
const ROUNDING_LINE_DESCRIPTION = 'Rundung';
/** AUT-4302: most that rounding the VAT of one line or one tax group can move the total. */
const HALF_CENT = new Prisma.Decimal('0.005');

/** Document total minus calculated total, when it is small enough to round; otherwise null. */
export function roundingDifference(invoice: {
  total_amount: Prisma.Decimal;
  document_total: Prisma.Decimal | null;
}): Prisma.Decimal | null {
  if (!invoice.document_total) return null;
  const difference = invoice.document_total.minus(invoice.total_amount);
  return !difference.isZero() && difference.abs().lte(ROUNDING_TOLERANCE)
    ? difference
    : null;
}

export type EInvoiceNetLine = {
  quantity: Prisma.Decimal;
  unit_price: Prisma.Decimal;
  tax_code: PurchaseTaxCode;
  tax_rate: Prisma.Decimal;
  is_rounding: boolean;
};

type EInvoiceTotalDifference = {
  fileTotal: Prisma.Decimal | null;
  /** File total minus bill total; null when the file has no total. */
  difference: Prisma.Decimal | null;
  kind: 'NONE' | 'ROUNDING' | 'REASON_REQUIRED';
};

/** True when the net sum per tax code and rate is the same in the bill and in the file. */
function sameNetPerTaxGroup(
  lines: readonly EInvoiceNetLine[],
  groups: readonly EInvoiceTaxGroup[],
): boolean {
  if (groups.length === 0) return false;
  const open = new Map<string, Prisma.Decimal>();
  const add = (
    code: PurchaseTaxCode,
    rate: Prisma.Decimal.Value,
    net: Prisma.Decimal,
  ) => {
    const key = `${code}:${new Prisma.Decimal(rate).toString()}`;
    open.set(key, net.plus(open.get(key) ?? 0));
  };
  for (const line of lines) {
    add(
      line.tax_code,
      line.tax_rate,
      lineNetAmount(line.quantity, line.unit_price),
    );
  }
  for (const group of groups) {
    add(group.taxCode, group.taxRate, new Prisma.Decimal(group.net).neg());
  }
  return [...open.values()].every((net) => net.isZero());
}

/**
 * AUT-4302: compares a bill with the total of its e-invoice. The bill rounds VAT per line, the file once per
 * tax group, so a long bill with the same net amounts may differ by more than 0.05 and still only be rounded.
 */
export function eInvoiceTotalDifference(
  bill: { total_amount: Prisma.Decimal },
  lines: readonly EInvoiceNetLine[],
  receipt: { grand_total: Prisma.Decimal | null; content: Prisma.JsonValue },
): EInvoiceTotalDifference {
  const fileTotal = receipt.grand_total;
  if (!fileTotal) return { fileTotal: null, difference: null, kind: 'NONE' };
  const difference = fileTotal.minus(bill.total_amount);
  if (difference.isZero()) return { fileTotal, difference, kind: 'NONE' };
  const { taxGroups } = readEInvoiceAmounts(receipt.content);
  const billed = lines.filter((line) => !line.is_rounding);
  const vatRounding = HALF_CENT.mul(billed.length + taxGroups.length);
  const isRounding =
    difference.abs().lte(ROUNDING_TOLERANCE) ||
    (difference.abs().lte(vatRounding) &&
      sameNetPerTaxGroup(billed, taxGroups));
  return {
    fileTotal,
    difference,
    kind: isRounding ? 'ROUNDING' : 'REASON_REQUIRED',
  };
}

function totalMismatch(): ConflictException {
  return new ConflictException({
    code: 'PURCHASE_INVOICE_TOTAL_MISMATCH',
    message:
      'The bill total differs from the total on the document. Confirm to post anyway.',
  });
}

export type TotalSettlement = {
  /** Amount of the rounding line, or null. */
  rounding: Prisma.Decimal | null;
  /** Stored on the bill when its total really differs from the file. */
  reason: string | null;
};

/** Posting check of a bill with an e-invoice: rounding must be asked for, any other difference needs a reason. */
export function checkEInvoiceTotal(
  total: EInvoiceTotalDifference,
  roundToDocumentTotal: boolean,
  differenceReason: string | undefined,
): TotalSettlement {
  if (total.kind === 'NONE') return { rounding: null, reason: null };
  if (total.kind === 'ROUNDING') {
    if (!roundToDocumentTotal) throw totalMismatch();
    return { rounding: total.difference, reason: null };
  }
  const reason = differenceReason?.trim();
  if (!reason) {
    throw new ConflictException({
      code: 'PURCHASE_INVOICE_TOTAL_REASON_REQUIRED',
      message:
        'The bill total differs from the e-invoice. Correct the lines or give a reason.',
    });
  }
  return { rounding: null, reason };
}

/**
 * Compares a draft with the document total before posting. Returns the difference to round, if asked for
 * and small enough; rejects any other difference that was not acknowledged.
 */
export function checkDocumentTotal(
  invoice: Parameters<typeof roundingDifference>[0],
  acknowledgeTotalDifference: boolean,
  roundToDocumentTotal: boolean,
): Prisma.Decimal | null {
  const rounding = roundToDocumentTotal ? roundingDifference(invoice) : null;
  if (
    !rounding &&
    !acknowledgeTotalDifference &&
    invoice.document_total &&
    !invoice.document_total.equals(invoice.total_amount)
  ) {
    throw totalMismatch();
  }
  return rounding;
}

/**
 * Adds the rounding line without VAT and lifts the total to the document total.
 * The draft must still carry the total the difference was computed from.
 */
export async function addRoundingLine(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
  total: Prisma.Decimal,
  difference: Prisma.Decimal,
): Promise<void> {
  const updated = await tx.purchaseInvoice.updateMany({
    where: {
      id: invoiceId,
      tenant_id: tenantId,
      status: PurchaseInvoiceStatus.DRAFT,
      total_amount: total,
    },
    data: { total_amount: total.plus(difference) },
  });
  if (updated.count === 0) {
    throw new ConflictException({
      code: 'PURCHASE_INVOICE_TOTAL_MISMATCH',
      message: 'The bill changed while it was posted. Check the total again.',
    });
  }
  await tx.purchaseInvoiceLine.create({
    data: {
      tenant_id: tenantId,
      purchase_invoice_id: invoiceId,
      description: ROUNDING_LINE_DESCRIPTION,
      // The unit price is never negative; the quantity carries the sign.
      quantity: difference.isNegative() ? -1 : 1,
      unit_price: difference.abs(),
      tax_rate: 0,
      tax_code: PurchaseTaxCode.DOMESTIC,
      line_total: difference,
      is_rounding: true,
    },
  });
}
