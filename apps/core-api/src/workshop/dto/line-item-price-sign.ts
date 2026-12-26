import { registerDecorator, type ValidationArguments } from 'class-validator';
import { WorkshopLineItemType } from '@prisma/client';
import { MAX_LINE_ITEM_AMOUNT } from './line-item-limits.js';

type PricedLine = {
  type?: unknown;
  standardFeeId?: unknown;
  catalogItemId?: unknown;
  laborOperationId?: unknown;
};

/** AUT-4378: only a free-text FEE line (a deduction) may carry a negative price. */
function mayBeNegative(line: PricedLine): boolean {
  return (
    line.type === WorkshopLineItemType.FEE &&
    !line.standardFeeId &&
    !line.catalogItemId &&
    !line.laborOperationId
  );
}

export function IsLinePrice(): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: 'isLinePrice',
      target: target.constructor,
      propertyName: propertyKey as string,
      validator: {
        validate(value: unknown, args: ValidationArguments) {
          if (typeof value !== 'number' || value >= 0) return true;
          return value >= -MAX_LINE_ITEM_AMOUNT && mayBeNegative(args.object);
        },
        defaultMessage: () => '$property must not be less than 0',
      },
    });
  };
}
