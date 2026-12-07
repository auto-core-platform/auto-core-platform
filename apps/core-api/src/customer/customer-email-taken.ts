import { ConflictException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';

export const CUSTOMER_EMAIL_TAKEN_CODE = 'CUSTOMER_EMAIL_TAKEN';

function isEmailUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const { code, meta } = error as {
    code?: unknown;
    meta?: { target?: unknown };
  };
  if (code !== 'P2002') {
    return false;
  }
  const target = meta?.target;
  return Array.isArray(target)
    ? target.includes('email')
    : typeof target === 'string' && target.includes('email');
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
  if (!isEmailUniqueViolation(error) || !email) {
    throw error;
  }
  const existing = await prisma.customer.findFirst({
    where: {
      tenant_id: tenantId,
      email,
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
    message: 'Another customer already uses this email address.',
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
