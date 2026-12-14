import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

const DECIMAL_QUANTITY = /^-?\d{1,9}(\.\d{1,3})?$/;

/** Parses a credit quantity string; throws 400 with a public code instead of a DecimalError. */
export function parseCreditQuantity(raw: string): Prisma.Decimal {
  if (typeof raw !== 'string' || !DECIMAL_QUANTITY.test(raw.trim())) {
    throw new BadRequestException({
      code: 'CREDIT_QUANTITY_INVALID',
      message:
        'Credit quantity must be a decimal number with a dot and up to three decimal places.',
    });
  }
  return new Prisma.Decimal(raw.trim());
}

const DECIMAL_AMOUNT = /^\d{1,9}(\.\d{1,2})?$/;

/** Parses a net credit amount string; throws 400 with a public code instead of a DecimalError. */
export function parseCreditNetAmount(raw: string): Prisma.Decimal {
  if (typeof raw !== 'string' || !DECIMAL_AMOUNT.test(raw.trim())) {
    throw new BadRequestException({
      code: 'CREDIT_AMOUNT_INVALID',
      message:
        'Credit amount must be a positive decimal number with a dot and up to two decimal places.',
    });
  }
  return new Prisma.Decimal(raw.trim());
}
