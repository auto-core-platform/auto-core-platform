import { VehiclePartyRole, type Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { viennaIsoDay } from '../../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { assertBillToCustomerInTenant } from '../../customer/customer-bill-to.helpers.js';
import { suggestBillTo } from '../../vehicle/vehicle-party.rules.js';
import { toPartyInterval } from '../../vehicle/vehicle-party.writer.js';

/** Where the payer of a new order comes from: chosen by the user, stored on the car, on the customer, or nobody else. */
export const PAYER_SOURCES = [
  'EXPLICIT',
  'VEHICLE',
  'CUSTOMER_DEFAULT',
  'CUSTOMER',
] as const;
export type PayerSource = (typeof PAYER_SOURCES)[number];

export type OrderPayer = {
  billToCustomerId: string | null;
  source: PayerSource;
};

export type PayerCustomer = {
  id: string;
  default_bill_to_customer_id?: string | null;
};

type Db = PrismaService | Prisma.TransactionClient;

export const PAYER_PARTY_ROLES: VehiclePartyRole[] = [
  VehiclePartyRole.BILL_TO,
  VehiclePartyRole.LEASING,
];

/**
 * The one payer rule (AUT-4623): payer chosen by the user, then the valid payer of the car on this day (BILL_TO, else
 * LEASING), then the customer's default bill-to, then the customer (no separate payer, `null`).
 */
export async function resolveOrderPayer(
  db: Db,
  tenantId: string,
  input: { vehicleId?: string | null; billToCustomerId?: string | null },
  customer: PayerCustomer | null,
  today: string = viennaIsoDay(new Date()),
): Promise<OrderPayer> {
  if (!customer) {
    return { billToCustomerId: null, source: 'CUSTOMER' };
  }
  if (input.billToCustomerId !== undefined) {
    if (input.billToCustomerId !== null) {
      await assertBillToCustomerInTenant(db, tenantId, input.billToCustomerId);
    }
    return { billToCustomerId: input.billToCustomerId, source: 'EXPLICIT' };
  }
  // Without a vehicle there are no parties to read (an undefined filter would match every car).
  const parties = input.vehicleId
    ? await db.vehicleParty.findMany({
        where: {
          tenant_id: tenantId,
          vehicle_id: input.vehicleId,
          role: { in: PAYER_PARTY_ROLES },
        },
      })
    : [];
  return pickStoredPayer(parties.map(toPartyInterval), customer, today);
}

/** The stored part of the payer rule, for callers that read the parties of many vehicles at once. */
export function pickStoredPayer(
  parties: Parameters<typeof suggestBillTo>[0],
  customer: PayerCustomer,
  today: string = viennaIsoDay(new Date()),
): OrderPayer {
  const suggested = suggestBillTo(parties, today);
  if (suggested) {
    return {
      billToCustomerId: asSeparatePayer(suggested.customer_id, customer.id),
      source: 'VEHICLE',
    };
  }
  const fallback = customer.default_bill_to_customer_id ?? null;
  return fallback
    ? { billToCustomerId: fallback, source: 'CUSTOMER_DEFAULT' }
    : { billToCustomerId: null, source: 'CUSTOMER' };
}

/** A payer equal to the ordering customer is no separate payer. */
export function asSeparatePayer(
  payerId: string,
  customerId: string,
): string | null {
  return payerId === customerId ? null : payerId;
}

/** Where the payer of an existing order comes from. */
export type OrderPayerSource = 'ORDER_BILL_TO' | 'ORDER_CUSTOMER' | 'MISSING';

/**
 * Who pays the customer side of an existing order: its stored bill-to, else its customer. Never proposed again, so
 * a later change of the car or the customer record moves no order. An issued invoice is read, not asked here.
 */
export function orderPayerOf<C extends string | null | undefined>(order: {
  customer_id?: C;
  bill_to_customer_id?: string | null;
}): { customerId: C | string; source: OrderPayerSource } {
  if (order.bill_to_customer_id) {
    return {
      customerId: order.bill_to_customer_id,
      source: 'ORDER_BILL_TO',
    };
  }
  return {
    customerId: order.customer_id as C,
    source: order.customer_id ? 'ORDER_CUSTOMER' : 'MISSING',
  };
}

/** `orderPayerOf` for loaded relations: the record of the payer. */
export function orderPayerRecordOf<
  O extends { bill_to_customer?: unknown; customer?: unknown },
>(order: O): NonNullable<O['bill_to_customer']> | O['customer'] {
  return order.bill_to_customer ?? order.customer;
}

/** `orderPayerOf` as a query: the orders this customer pays. */
export function ordersPaidByWhere(payerId: string): {
  OR: Array<{ bill_to_customer_id: string | null; customer_id?: string }>;
} {
  return {
    OR: [
      { bill_to_customer_id: payerId },
      { bill_to_customer_id: null, customer_id: payerId },
    ],
  };
}
