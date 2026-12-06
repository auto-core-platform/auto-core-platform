import { BadRequestException } from '@nestjs/common';

type ItemToValidate = {
  description: string;
  quantity: unknown;
};

type DecimalLike = { toString(): string };

export function assertInvoiceItemsValid(items: ItemToValidate[]): void {
  for (const item of items) {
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
