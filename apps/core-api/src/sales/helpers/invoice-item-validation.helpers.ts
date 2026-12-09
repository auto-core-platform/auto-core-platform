import { BadRequestException } from '@nestjs/common';

type ItemToValidate = {
  description: string;
  quantity: unknown;
  taxRate?: unknown;
};

/** Valid Austrian VAT rates for outgoing invoices (AUT-1607). */
export const ALLOWED_INVOICE_TAX_RATES: readonly number[] = [0, 10, 13, 20];

/** Throws 400 `INVOICE_ITEM_TAX_RATE_NOT_ALLOWED` naming the 1-based line position. */
export function assertInvoiceLineTaxRateAllowed(
  taxRate: unknown,
  lineIndex: number,
): void {
  const rate = Number(String(taxRate));
  if (!ALLOWED_INVOICE_TAX_RATES.includes(rate)) {
    throw new BadRequestException({
      code: 'INVOICE_ITEM_TAX_RATE_NOT_ALLOWED',
      message: `The VAT rate of line ${lineIndex + 1} must be one of 0, 10, 13 or 20 percent.`,
      line: lineIndex + 1,
    });
  }
}

type DecimalLike = { toString(): string };

export function assertInvoiceItemsValid(items: ItemToValidate[]): void {
  for (const [index, item] of items.entries()) {
    if (typeof item.description !== 'string' || !item.description.trim()) {
      throw new BadRequestException({
        code: 'INVOICE_ITEM_DESCRIPTION_REQUIRED',
        message: 'Every invoice line needs a description.',
      });
    }
    if (!(Number(String(item.quantity)) > 0)) {
      throw new BadRequestException({
        code: 'INVOICE_ITEM_QUANTITY_INVALID',
        message: 'Invoice line quantity must be greater than zero.',
      });
    }
    assertInvoiceLineTaxRateAllowed(item.taxRate, index);
  }
}

export function assertInvoiceTotalNotNegative(totalGross: DecimalLike): void {
  if (Number(totalGross.toString()) < 0) {
    throw new BadRequestException({
      code: 'INVOICE_TOTAL_NEGATIVE',
      message:
        'An invoice total cannot be negative. Use a credit note for corrections.',
    });
  }
}
