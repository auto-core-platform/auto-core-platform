import { ConflictException } from '@nestjs/common';

export const VENDOR_ACCOUNT_NUMBER_TAKEN_CODE = 'VENDOR_ACCOUNT_NUMBER_TAKEN';

export type VendorMatchReason =
  'name' | 'similarName' | 'email' | 'vatId' | 'iban';

export type ExistingVendorRef = { id: string; name: string };

/** Surrounding spaces never make an account number different. Spaces only, like btrim in the unique index. */
export function normalizeVendorAccountNumber(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === ' ') start += 1;
  while (end > start && value[end - 1] === ' ') end -= 1;
  return value.slice(start, end);
}

/** An optional account number: missing or blank means none (NULL, which the unique index ignores). */
export function normalizeOptionalAccountNumber(
  value: string | null | undefined,
): string | null {
  if (value == null) return null;
  const normalized = normalizeVendorAccountNumber(value);
  return normalized === '' ? null : normalized;
}

/**
 * Prisma 7 with the pg adapter does not reliably fill `meta.target`, so only the code is checked here.
 * The tenant-scoped account number lookup then proves whether the account number caused the conflict.
 */
export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

/** 409 VENDOR_ACCOUNT_NUMBER_TAKEN naming the vendor of the same tenant that already holds the number (AUT-1833). */
export function accountNumberTaken(
  existing: ExistingVendorRef,
): ConflictException {
  return new ConflictException({
    code: VENDOR_ACCOUNT_NUMBER_TAKEN_CODE,
    message: 'Another vendor already uses this account number.',
    existingVendorId: existing.id,
    existingVendorName: existing.name,
  });
}
