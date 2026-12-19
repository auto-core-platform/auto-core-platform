import { applyDecorators } from '@nestjs/common';
import { Max } from 'class-validator';

/** Largest values the Decimal(10,3) / Decimal(10,2) columns of `workshop_task_line_items` hold. */
export const MAX_LINE_ITEM_QUANTITY = 9_999_999.999;
export const MAX_LINE_ITEM_AMOUNT = 99_999_999.99;

export const LINE_ITEM_QUANTITY_TOO_LARGE = 'LINE_ITEM_QUANTITY_TOO_LARGE';
export const LINE_ITEM_PRICE_TOO_LARGE = 'LINE_ITEM_PRICE_TOO_LARGE';
export const LINE_ITEM_HOURS_TOO_LARGE = 'LINE_ITEM_HOURS_TOO_LARGE';

function capDecorator(max: number, code: string): PropertyDecorator {
  return applyDecorators(
    Max(max, {
      message: '$property is too large',
      context: { summary: code, code },
    }),
  );
}

/** 400 `LINE_ITEM_QUANTITY_TOO_LARGE` with a `field_issues` entry at the field (AUT-2495). */
export function MaxLineItemQuantity(): PropertyDecorator {
  return capDecorator(MAX_LINE_ITEM_QUANTITY, LINE_ITEM_QUANTITY_TOO_LARGE);
}

/** 400 `LINE_ITEM_PRICE_TOO_LARGE` for unit, gross unit price and cost rate. */
export function MaxLineItemPrice(): PropertyDecorator {
  return capDecorator(MAX_LINE_ITEM_AMOUNT, LINE_ITEM_PRICE_TOO_LARGE);
}

/** 400 `LINE_ITEM_HOURS_TOO_LARGE` for standard and actual hours. */
export function MaxLineItemHours(): PropertyDecorator {
  return capDecorator(MAX_LINE_ITEM_AMOUNT, LINE_ITEM_HOURS_TOO_LARGE);
}
