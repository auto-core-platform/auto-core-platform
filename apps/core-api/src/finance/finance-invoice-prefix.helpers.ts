import { BadRequestException } from '@nestjs/common';

export const INVOICE_PREFIX_INVALID_CODE = 'INVOICE_PREFIX_INVALID';
export const INVOICE_NEXT_NUMBER_TOO_LOW_CODE = 'INVOICE_NEXT_NUMBER_TOO_LOW';

export const INVOICE_PREFIX_MAX_LENGTH = 20;
/** Highest next number that can be set; leaves the int32 counter room to keep counting. */
export const MAX_NEXT_INVOICE_NUMBER = 999_999_999;
const YEAR_PLACEHOLDER = '{YYYY}';
const PREFIX_LITERAL_PATTERN = /^[A-Za-z0-9\-_/.]*$/;

/**
 * Trims the invoice prefix and rejects an empty one, one that is too long or one with
 * characters other than letters, digits and `- _ / .` (besides the `{YYYY}` placeholder).
 */
export function normalizeInvoicePrefix(prefix: string): string {
  return normalizeNumberPrefix(prefix, {
    code: INVOICE_PREFIX_INVALID_CODE,
    field: 'invoice_prefix',
  });
}

/** The shared prefix rule of the invoice and credit note series. */
export function normalizeNumberPrefix(
  prefix: string,
  rejection: { code: string; field: string },
): string {
  const trimmed = prefix.trim();
  const literal = trimmed.replaceAll(YEAR_PLACEHOLDER, '');
  const valid =
    trimmed.length > 0 &&
    trimmed.length <= INVOICE_PREFIX_MAX_LENGTH &&
    PREFIX_LITERAL_PATTERN.test(literal);
  if (!valid) {
    throw new BadRequestException({
      code: rejection.code,
      message: `${rejection.field} must not be empty, at most 20 characters, and only contain letters, digits, - _ / . and {YYYY}.`,
    });
  }
  return trimmed;
}

/** Returns the settings update with a trimmed, validated `invoice_prefix` (unchanged when absent). */
export function withNormalizedInvoicePrefix<
  T extends { invoice_prefix?: string },
>(data: T): T {
  return data.invoice_prefix === undefined
    ? data
    : { ...data, invoice_prefix: normalizeInvoicePrefix(data.invoice_prefix) };
}
