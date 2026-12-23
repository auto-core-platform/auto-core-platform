import { ConflictException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';

export const CUSTOMER_EMAIL_TAKEN_CODE = 'CUSTOMER_EMAIL_TAKEN';
export const CUSTOMER_EMAIL_TAKEN_MESSAGE =
  'Another customer already uses this email address.';

/**
 * Prisma 7 with the pg adapter does not reliably fill `meta.target`, so only the code is checked here.
 * The tenant-scoped email lookup then proves whether the email caused the conflict.
 */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

function displayName(customer: {
  first_name: string;
  last_name: string;
  company_name: string | null;
}): string {
  const person = `${customer.first_name} ${customer.last_name}`.trim();
  return customer.company_name?.trim() || person;
}

/**
 * Turns the `(tenant_id, email)` unique violation of a customer write into the business error
 * CUSTOMER_EMAIL_TAKEN naming the existing customer of the same tenant (AUT-1238). Any other
 * error is rethrown unchanged.
 */
async function rethrowAsEmailTaken(
  error: unknown,
  prisma: PrismaService,
  tenantId: string,
  email: string | null | undefined,
  excludeCustomerId?: string,
): Promise<never> {
  if (!isUniqueViolation(error) || !email) {
    throw error;
  }
  const existing = await prisma.customer.findFirst({
    where: {
      tenant_id: tenantId,
      email: { equals: email, mode: 'insensitive' },
      ...(excludeCustomerId ? { id: { not: excludeCustomerId } } : {}),
    },
    select: {
      id: true,
      first_name: true,
      last_name: true,
      company_name: true,
    },
  });
  if (!existing) {
    throw error;
  }
  throw new ConflictException({
    code: CUSTOMER_EMAIL_TAKEN_CODE,
    message: CUSTOMER_EMAIL_TAKEN_MESSAGE,
    existingCustomerId: existing.id,
    existingCustomerName: displayName(existing),
  });
}

/** Runs a customer write and maps its email unique violation to CUSTOMER_EMAIL_TAKEN. */
export async function mapEmailTaken<T>(
  write: () => Promise<T>,
  prisma: PrismaService,
  tenantId: string,
  email: string | null | undefined,
  excludeCustomerId?: string,
): Promise<T> {
  try {
    return await write();
  } catch (error) {
    return rethrowAsEmailTaken(
      error,
      prisma,
      tenantId,
      email,
      excludeCustomerId,
    );
  }
}
