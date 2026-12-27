/**
 * AUT-4698: read-only list of erased customer records that hold data again. Prints ids and field names, never values.
 * Nothing is written; a tenant admin confirms the new erasure in the customer record.
 *
 * Usage (from repository root):
 *   npm run customer:report-refilled-erased --workspace=core-api
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { GDPR_ERASURE_AUDIT_SOURCE } from '../src/audit/audit-erased-customers.js';
import {
  REFILLED_CUSTOMER_SELECT,
  refilledCustomerFields,
} from '../src/custom-fields/customer-erasure-refilled.js';
import { isDirectRun } from './is-direct-run.mjs';

const BATCH_SIZE = 500;

export type RefilledStore = Pick<PrismaClient, 'auditLog' | 'customer'>;

export type RefilledErasedCustomer = {
  tenantId: string;
  customerId: string;
  fields: string[];
};

export async function reportRefilledErasedCustomers(
  store: RefilledStore,
): Promise<RefilledErasedCustomer[]> {
  const erased = await store.auditLog.findMany({
    where: { entity_type: 'Customer', source: GDPR_ERASURE_AUDIT_SOURCE },
    select: { entity_id: true },
    distinct: ['entity_id'],
  });
  const ids = erased.map((row) => row.entity_id);
  const refilled: RefilledErasedCustomer[] = [];
  for (let start = 0; start < ids.length; start += BATCH_SIZE) {
    const customers = await store.customer.findMany({
      where: { id: { in: ids.slice(start, start + BATCH_SIZE) } },
      select: { id: true, tenant_id: true, ...REFILLED_CUSTOMER_SELECT },
    });
    for (const customer of customers) {
      const fields = refilledCustomerFields(customer);
      if (fields.length === 0) continue;
      refilled.push({
        tenantId: customer.tenant_id,
        customerId: customer.id,
        fields,
      });
    }
  }
  return refilled;
}

async function main(): Promise<void> {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    const refilled = await reportRefilledErasedCustomers(prisma);
    for (const row of refilled) {
      console.log(
        `${row.tenantId} ${row.customerId} ${row.fields.join(', ')}`,
      );
    }
    console.log(`${refilled.length} erased record(s) hold data again.`);
  } finally {
    await prisma.$disconnect();
  }
}

if (
  isDirectRun({
    moduleUrl: import.meta.url,
    moduleFilename: import.meta.filename,
    argv1: process.argv[1],
  })
) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
