import { BadRequestException } from '@nestjs/common';
import { LegalEntityCountry } from '@prisma/client';
import { SALES_ORDER_ALLOWED_TAX_RATES_BY_COUNTRY } from './sales-order-update.helpers.js';
export { resolveInvoiceTaxCountry } from './invoice-tax-country.js';

type ItemToValidate = {
  description: string;
  quantity: unknown;
  taxRate?: unknown;
};

type DecimalLike = { toString(): string };

/** VAT rates an invoice line may carry, per legal entity country (AUT-1607). */
export function allowedInvoiceTaxRates(
  country: LegalEntityCountry | null | undefined,
): readonly number[] {
  return SALES_ORDER_ALLOWED_TAX_RATES_BY_COUNTRY[
    country ?? LegalEntityCountry.AT
  ];
}

/** Throws 400 `INVOICE_ITEM_TAX_RATE_NOT_ALLOWED` naming the 1-based line position. */
export function assertInvoiceLineTaxRateAllowed(
  taxRate: unknown,
  lineIndex: number,
  allowedRates: readonly number[],
): void {
  const rate = Number(String(taxRate));
  if (!allowedRates.includes(rate)) {
    throw new BadRequestException({
      code: 'INVOICE_ITEM_TAX_RATE_NOT_ALLOWED',
      message: `The VAT rate of line ${lineIndex + 1} must be one of ${allowedRates.join(', ')} percent.`,
      line: lineIndex + 1,
      rates: allowedRates.join(', '),
    });
  }
}

export function assertInvoiceItemsValid(
  items: ItemToValidate[],
  allowedTaxRates: readonly number[],
): void {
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
    assertInvoiceLineTaxRateAllowed(item.taxRate, index, allowedTaxRates);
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
