import type { Prisma } from '@prisma/client';
import {
  asSeparatePayer,
  resolveOrderPayer,
} from '../../invoices/payer/order-payer.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { vehicleAfterUpdate } from './sales-order-update.helpers.js';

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
 * customer or car. A car change keeps a recipient set by hand. Undefined keeps the stored one.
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
  // A new customer drops the old car, so its parties propose nothing.
  const sentVehicle = vehicleAfterUpdate(order.customer_id, dto);
  const vehicleId = sentVehicle !== undefined ? sentVehicle : order.vehicle_id;
  const moved = customerId !== order.customer_id;
  if (dto.billToCustomerId !== undefined) {
    // The same recipient again is no change.
    if (!moved && dto.billToCustomerId === order.bill_to_customer_id) {
      return undefined;
    }
  } else if (!moved) {
    if (vehicleId === order.vehicle_id) return undefined;
    // Only a recipient that was proposed for the old car follows the new one.
    const proposed = await resolveSalesOrderPayer(db, tenantId, {
      customerId,
      vehicleId: order.vehicle_id,
    });
    if (proposed !== (order.bill_to_customer_id ?? null)) return undefined;
  }
  return resolveSalesOrderPayer(db, tenantId, {
    customerId,
    vehicleId,
    billToCustomerId: dto.billToCustomerId,
  });
}
