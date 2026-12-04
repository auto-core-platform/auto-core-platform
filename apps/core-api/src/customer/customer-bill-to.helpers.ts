import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export const CUSTOMER_BILL_TO_SELF_CODE = 'CUSTOMER_BILL_TO_SELF';
export const CUSTOMER_BILL_TO_CHAIN_CODE = 'CUSTOMER_BILL_TO_CHAIN';
export const CUSTOMER_BILL_TO_NOT_FOUND_CODE = 'CUSTOMER_BILL_TO_NOT_FOUND';

type BillToReader = Pick<Prisma.TransactionClient, 'customer'>;

/**
 * Loads the payer inside the tenant (a foreign or unknown id reads as not found). Order bill-to uses this alone.
 */
export async function assertBillToCustomerInTenant(
  db: BillToReader,
  tenantId: string,
  billToCustomerId: string,
): Promise<{ id: string; default_bill_to_customer_id: string | null }> {
  const billTo = await db.customer.findFirst({
    where: { id: billToCustomerId, tenant_id: tenantId },
    select: { id: true, default_bill_to_customer_id: true },
  });
  if (!billTo) {
    throw new BadRequestException({
      code: CUSTOMER_BILL_TO_NOT_FOUND_CODE,
      message: 'Bill-to customer not found.',
    });
  }
  return billTo;
}

/**
 * A customer default bill-to must be another customer of the tenant, and chains stay at length 1: the payer has no
 * bill-to of its own, and the customer is not itself the payer of another customer.
 */
export async function assertValidDefaultBillTo(
  db: BillToReader,
  tenantId: string,
  customerId: string | undefined,
  billToCustomerId: string,
): Promise<void> {
  if (customerId !== undefined && billToCustomerId === customerId) {
    throw new BadRequestException({
      code: CUSTOMER_BILL_TO_SELF_CODE,
      message: 'A customer cannot be its own bill-to customer.',
    });
  }
  const billTo = await assertBillToCustomerInTenant(
    db,
    tenantId,
    billToCustomerId,
  );
  if (billTo.default_bill_to_customer_id !== null) {
    throw new BadRequestException({
      code: CUSTOMER_BILL_TO_CHAIN_CODE,
      message: 'The bill-to customer already has its own bill-to customer.',
    });
  }
  if (customerId === undefined) {
    return;
  }
  const payerOfOthers = await db.customer.count({
    where: { tenant_id: tenantId, default_bill_to_customer_id: customerId },
  });
  if (payerOfOthers > 0) {
    throw new BadRequestException({
      code: CUSTOMER_BILL_TO_CHAIN_CODE,
      message: 'This customer is already the bill-to customer of others.',
    });
  }
}

/** Validates a requested default bill-to on create or update; no value, a clear (null), or an unchanged value passes. */
export async function assertDefaultBillToWrite(
  db: BillToReader,
  tenantId: string,
  customerId: string | undefined,
  requested: string | null | undefined,
  current?: string | null,
): Promise<void> {
  if (!requested || requested === current) {
    return;
  }
  await assertValidDefaultBillTo(db, tenantId, customerId, requested);
}
