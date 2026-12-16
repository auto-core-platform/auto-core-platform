import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, Matches, MaxLength } from 'class-validator';

const PHONE_NUMBER_MAX_LENGTH = 40;
/** Blank (clears the field), or an optional leading `+`, then digits with spaces, `/`, `-` and brackets; at least 6 digits. */
const PHONE_NUMBER_PATTERN = /^(?:\+?(?=(?:\D*\d){6})[\d\s/()-]+)?$/;

/** Phone number: trimmed, at most 40 characters, digits and common separators only. */
export function PhoneNumber(): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim() : value,
    ),
    IsString(),
    MaxLength(PHONE_NUMBER_MAX_LENGTH),
    Matches(PHONE_NUMBER_PATTERN, {
      message: '$property must be a valid phone number',
    }),
  );
}
