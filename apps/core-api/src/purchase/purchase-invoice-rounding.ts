import { ConflictException } from '@nestjs/common';
import { Prisma, PurchaseInvoiceStatus, PurchaseTaxCode } from '@prisma/client';

/** AUT-3265: differences up to this amount may be rounded to the total on the paper bill. */
const ROUNDING_TOLERANCE = new Prisma.Decimal('0.05');
const ROUNDING_LINE_DESCRIPTION = 'Rundung';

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
    throw new ConflictException({
      code: 'PURCHASE_INVOICE_TOTAL_MISMATCH',
      message:
        'The bill total differs from the total on the document. Confirm to post anyway.',
    });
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
