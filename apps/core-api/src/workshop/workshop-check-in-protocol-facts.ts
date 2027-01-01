import { NotFoundException } from '@nestjs/common';
import { LoanerBookingStatus, type Prisma } from '@prisma/client';
import { DEFAULT_SITE_TIME_ZONE } from '../labor/package/labor-package-business-day.js';

/**
 * What the customer was told and agreed to at the counter (AUT-3907). Frozen into the signed check-in
 * snapshot, so the customer protocol never reads the live work order.
 */
export type CheckInProtocolFacts = {
  time_zone: string;
  company: {
    name: string;
    address_street: string | null;
    address_zip: string | null;
    address_city: string | null;
    phone: string | null;
    email: string | null;
  } | null;
  customer: {
    name: string;
    address_street: string | null;
    address_zip: string | null;
    address_city: string | null;
    phone: string | null;
    email: string | null;
    preferred_language: 'de' | 'en' | null;
  } | null;
  vehicle: {
    make: string;
    model: string;
    year: number | null;
    plate: string | null;
    vin: string | null;
  };
  customer_request: string | null;
  pickup_promised_at: string | null;
  callback_phone: string | null;
  approval_limit_cents: number | null;
  loaner: {
    name: string;
    plate: string | null;
    planned_from: string;
    planned_to: string;
  } | null;
};

const PROTOCOL_ORDER_SELECT = {
  reported_issue: true,
  pickup_promised_at: true,
  callback_phone: true,
  approval_limit_cents: true,
  customer: true,
  vehicle: true,
  site: { select: { timezone: true, legal_entity: true } },
  loaner_bookings: {
    where: {
      status: {
        in: [LoanerBookingStatus.RESERVED, LoanerBookingStatus.HANDED_OVER],
      },
    },
    orderBy: [{ planned_from: 'asc' }, { id: 'asc' }],
    take: 1,
    select: {
      planned_from: true,
      planned_to: true,
      loaner_vehicle: {
        select: { display_name: true, vehicle: { select: { plate: true } } },
      },
    },
  },
} satisfies Prisma.WorkshopOrderSelect;

type ProtocolOrder = Prisma.WorkshopOrderGetPayload<{
  select: typeof PROTOCOL_ORDER_SELECT;
}>;

type PartyCustomer = NonNullable<ProtocolOrder['customer']>;

function customerName(customer: PartyCustomer): string {
  const person = [customer.first_name, customer.last_name]
    .filter(Boolean)
    .join(' ')
    .trim();
  return customer.type === 'COMPANY'
    ? (customer.company_name ?? person)
    : person;
}

function toCompany(order: ProtocolOrder): CheckInProtocolFacts['company'] {
  const entity = order.site?.legal_entity;
  if (!entity) return null;
  return {
    name: entity.name,
    address_street: entity.address_street,
    address_zip: entity.address_zip,
    address_city: entity.address_city,
    phone: entity.phone,
    email: entity.email,
  };
}

/** Name, address and contact of a customer as printed on a signed document. */
export function toPartyFacts(
  customer: PartyCustomer,
): NonNullable<CheckInProtocolFacts['customer']> {
  return {
    name: customerName(customer),
    address_street: customer.address_street,
    address_zip: customer.address_zip,
    address_city: customer.address_city,
    phone: customer.phone,
    email: customer.email,
    preferred_language: customer.preferred_language,
  };
}

function toCustomer(order: ProtocolOrder): CheckInProtocolFacts['customer'] {
  return order.customer ? toPartyFacts(order.customer) : null;
}

function toLoaner(order: ProtocolOrder): CheckInProtocolFacts['loaner'] {
  const booking = order.loaner_bookings[0];
  if (!booking) return null;
  return {
    name: booking.loaner_vehicle.display_name,
    plate: booking.loaner_vehicle.vehicle.plate,
    planned_from: booking.planned_from.toISOString(),
    planned_to: booking.planned_to.toISOString(),
  };
}

export async function loadCheckInProtocolFacts(
  tx: Pick<Prisma.TransactionClient, 'workshopOrder'>,
  scope: { tenantId: string; siteId: string; orderId: string },
): Promise<CheckInProtocolFacts> {
  const order = await tx.workshopOrder.findFirst({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      id: scope.orderId,
    },
    select: PROTOCOL_ORDER_SELECT,
  });
  if (!order) {
    throw new NotFoundException('Workshop order not found');
  }
  return {
    time_zone: order.site?.timezone ?? DEFAULT_SITE_TIME_ZONE,
    company: toCompany(order),
    customer: toCustomer(order),
    vehicle: {
      make: order.vehicle.make,
      model: order.vehicle.model,
      year: order.vehicle.year,
      plate: order.vehicle.plate,
      vin: order.vehicle.vin,
    },
    customer_request: order.reported_issue,
    pickup_promised_at: order.pickup_promised_at?.toISOString() ?? null,
    callback_phone: order.callback_phone,
    approval_limit_cents: order.approval_limit_cents,
    loaner: toLoaner(order),
  };
}
