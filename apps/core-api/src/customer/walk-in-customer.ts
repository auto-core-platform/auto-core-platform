import { ConflictException } from '@nestjs/common';
import { CustomerPaymentMode, Prisma, type Customer } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

export const WALK_IN_CUSTOMER_PROTECTED_CODE = 'WALK_IN_CUSTOMER_PROTECTED';

/** The system customer takes no change, block, merge, erasure or delete. */
export function assertNotWalkInCustomer(
  customer: { is_walk_in?: boolean } | null | undefined,
): void {
  if (!customer?.is_walk_in) return;
  throw new ConflictException({
    code: WALK_IN_CUSTOMER_PROTECTED_CODE,
    message: 'The walk-in customer is a system record and cannot be changed.',
  });
}

/** The tenant's walk-in customer, created on first use. */
export async function findOrCreateWalkInCustomer(
  prisma: PrismaService,
  tenantId: string,
): Promise<Customer> {
  const find = () =>
    prisma.customer.findFirst({
      where: { tenant_id: tenantId, is_walk_in: true },
    });
  const existing = await find();
  if (existing) return existing;
  try {
    return await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        is_walk_in: true,
        first_name: '',
        last_name: 'Laufkundschaft',
        address_country: null,
        // Pays at the counter, so the invoice is due at once.
        payment_mode: CustomerPaymentMode.IMMEDIATE,
      },
    });
  } catch (error) {
    const raced =
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
        ? await find()
        : null;
    if (!raced) throw error;
    return raced;
  }
}
