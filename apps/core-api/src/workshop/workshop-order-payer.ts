import { VehiclePartyRole, type Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { assertBillToCustomerInTenant } from '../customer/customer-bill-to.helpers.js';
import { suggestBillTo } from '../vehicle/vehicle-party.rules.js';
import { toPartyInterval } from '../vehicle/vehicle-party.writer.js';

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
  input: { vehicleId: string; billToCustomerId?: string | null },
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
  const parties = await db.vehicleParty.findMany({
    where: {
      tenant_id: tenantId,
      vehicle_id: input.vehicleId,
      role: { in: PAYER_PARTY_ROLES },
    },
  });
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
