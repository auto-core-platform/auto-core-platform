import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, Matches, MaxLength } from 'class-validator';

export const PHONE_NUMBER_MAX_LENGTH = 40;
/** Blank (clears the field), or an optional leading `+`, then digits with spaces, `/`, `-` and brackets; at least 6 digits. */
export const PHONE_NUMBER_PATTERN = /^(?:\+?(?=(?:\D*\d){6})[\d\s/()-]+)?$/;

/** Optional own response code: `summary` becomes the 400 `code`, `field_issues` carries `invalid_phone`. */
export type PhoneNumberOptions = { summary?: string };

/** Phone number: trimmed, at most 40 characters, digits and common separators only. */
export function PhoneNumber(
  options: PhoneNumberOptions = {},
): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim() : value,
    ),
    IsString(),
    MaxLength(PHONE_NUMBER_MAX_LENGTH),
    Matches(PHONE_NUMBER_PATTERN, {
      message: '$property must be a valid phone number',
      ...(options.summary
        ? { context: { summary: options.summary, code: 'invalid_phone' } }
        : {}),
    }),
  );
}

/** The same rule for code paths without a DTO: a blank value is valid, anything else is trimmed and checked. */
export function isValidPhoneNumber(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed.length <= PHONE_NUMBER_MAX_LENGTH &&
    PHONE_NUMBER_PATTERN.test(trimmed)
  );
}
