import type { Prisma } from '@prisma/client';
import type { AppointmentVisit } from './workshop-appointment-mail.js';
import { workshopAddress } from './workshop-appointment-mail.js';

/** The order fields both appointment mails and their previews read (AUT-4132). */
export const APPOINTMENT_ORDER_SELECT = {
  id: true,
  order_number: true,
  status: true,
  scheduled_start_at: true,
  bring_at: true,
  key_drop: true,
  pickup_promised_at: true,
  car_with_customer_since: true,
  reported_issue: true,
  tasks: {
    where: { customer_declined_at: null },
    select: { title: true },
    orderBy: { createdAt: 'asc' },
    take: 3,
  },
  customer: {
    select: {
      id: true,
      contact_email_ok: true,
      email: true,
      preferred_language: true,
      first_name: true,
      last_name: true,
      type: true,
      company_name: true,
      salutation: true,
      title: true,
      title_suffix: true,
      letter_salutation: true,
    },
  },
  vehicle: { select: { make: true, model: true, plate: true } },
} satisfies Prisma.WorkshopOrderSelect;

export type AppointmentOrder = Prisma.WorkshopOrderGetPayload<{
  select: typeof APPOINTMENT_ORDER_SELECT;
}>;

/**
 * AUT-4130: a promise before the confirmed start belongs to an earlier visit (the car left and came back, AUT-4621),
 * so the mail leaves it out.
 */
export function pickupOfAppointment(order: {
  pickup_promised_at: Date | null;
  scheduled_start_at: Date;
}): Date | null {
  const pickup = order.pickup_promised_at;
  return pickup && pickup > order.scheduled_start_at ? pickup : null;
}

export function appointmentVisit(order: AppointmentOrder): AppointmentVisit {
  return {
    orderId: order.id,
    carWithCustomerSince: order.car_with_customer_since,
    vehicle: order.vehicle,
    reportedIssue: order.reported_issue,
    taskTitles: order.tasks?.map((task) => task.title),
    keyDrop: order.key_drop,
  };
}

/** Sender, address, phone, site time zone and mail language; null when the site has no named legal entity. */
export async function loadAppointmentSeller(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; siteId: string },
) {
  const site = await tx.site.findFirst({
    where: { id: scope.siteId, tenant_id: scope.tenantId },
    select: {
      timezone: true,
      address_street: true,
      address_zip: true,
      address_city: true,
      legal_entity: {
        select: {
          id: true,
          name: true,
          phone: true,
          address_street: true,
          address_zip: true,
          address_city: true,
        },
      },
    },
  });
  if (!site || site.legal_entity.name.trim() === '') return null;
  const tenant = await tx.tenant.findFirst({
    where: { id: scope.tenantId },
    select: { default_locale: true },
  });
  return {
    workshop: {
      name: site.legal_entity.name,
      address: workshopAddress(site, site.legal_entity),
      phone: site.legal_entity.phone ?? null,
    },
    legalEntityId: site.legal_entity.id,
    timeZone: site.timezone,
    locale: tenant?.default_locale ?? 'de',
  };
}
