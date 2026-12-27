import type { Prisma } from '@prisma/client';
import {
  asSeparatePayer,
  resolveOrderPayer,
} from '../../invoices/payer/order-payer.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

type Db = PrismaService | Prisma.TransactionClient;

/**
 * AUT-3337: the separate invoice recipient a sales order stores, by the payer rule of workshop orders
 * (`resolveOrderPayer`). Null: the ordering customer pays.
 */
export async function resolveSalesOrderPayer(
  db: Db,
  tenantId: string,
  input: {
    customerId: string;
    vehicleId?: string | null;
    billToCustomerId?: string | null;
  },
): Promise<string | null> {
  const customer = await db.customer.findFirst({
    where: { id: input.customerId, tenant_id: tenantId },
    select: { id: true, default_bill_to_customer_id: true },
  });
  if (!customer) return null;
  const payer = await resolveOrderPayer(db, tenantId, input, customer);
  return payer.billToCustomerId
    ? asSeparatePayer(payer.billToCustomerId, customer.id)
    : null;
}

/**
 * The recipient an order update stores: a sent one, or a new proposal when the order moves to another
 * customer. Undefined keeps the stored one.
 */
export async function nextSalesOrderPayer(
  db: Db,
  tenantId: string,
  order: {
    customer_id: string;
    vehicle_id: string | null;
    bill_to_customer_id?: string | null;
  },
  dto: {
    customer_id?: string;
    vehicle_id?: string | null;
    billToCustomerId?: string | null;
  },
): Promise<string | null | undefined> {
  const customerId = dto.customer_id ?? order.customer_id;
  const moved = customerId !== order.customer_id;
  if (dto.billToCustomerId === undefined && !moved) return undefined;
  // The same recipient again is no change.
  if (!moved && dto.billToCustomerId === order.bill_to_customer_id) {
    return undefined;
  }
  return resolveSalesOrderPayer(db, tenantId, {
    customerId,
    vehicleId: dto.vehicle_id !== undefined ? dto.vehicle_id : order.vehicle_id,
    billToCustomerId: dto.billToCustomerId,
  });
}
