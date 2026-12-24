import type { PrismaService } from '../prisma/prisma.service.js';
import {
  deviatingRequester,
  type RequesterCustomer,
} from '../online-booking/online-booking-requester.js';

const REQUESTER_FIELDS = new Set(['customer_name', 'email', 'phone']);

const withoutRequester = (request: object) =>
  Object.fromEntries(
    Object.entries(request).filter(([key]) => !REQUESTER_FIELDS.has(key)),
  );

/**
 * Online booking requests in the Art. 15 package (AUT-4414). Deliberately narrower than the erasure matcher:
 * erasing too much is safe, disclosing another person's data is not (Art. 15(4) GDPR).
 *
 * - A request whose order belongs to another customer is left out, whatever its e-mail address.
 * - On the customer's own order, a requester who differs from the customer record loses name, e-mail and phone.
 * - Without any order, a request under another name sent from the customer's address keeps only its status,
 *   dates and that address: the name, phone, plate and message may be another person's.
 */
export async function fetchBookingRequests(
  scope: {
    prisma: PrismaService;
    tenantId: string;
    customerId: string;
    siteIds: string[];
  },
  customer: RequesterCustomer & { email?: string | null },
) {
  const { prisma, tenantId, customerId, siteIds } = scope;
  const ownOrders = await prisma.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      OR: [{ site_id: { in: siteIds } }, { site_id: null }],
    },
    select: { id: true, online_booking_request_id: true },
  });
  const ownOrderIds = ownOrders.map((order) => order.id);
  const resultingIds = ownOrders.flatMap((order) =>
    order.online_booking_request_id ? [order.online_booking_request_id] : [],
  );
  const email = customer.email?.trim().toLowerCase();
  const requests = await prisma.workshopBookingRequest.findMany({
    where: {
      tenant_id: tenantId,
      OR: [
        { id: { in: resultingIds } },
        { attached_order_id: { in: ownOrderIds } },
        ...(email ? [{ email_normalized: email }] : []),
      ],
    },
    select: {
      id: true,
      status: true,
      customer_name: true,
      email: true,
      email_normalized: true,
      phone: true,
      plate: true,
      vehicle_label: true,
      message: true,
      locale: true,
      requested_start_at: true,
      scheduled_start_at: true,
      createdAt: true,
      attached_order_id: true,
      order: { select: { customer_id: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
  const attachedOrders = await prisma.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      id: {
        in: requests.flatMap((r) =>
          r.attached_order_id ? [r.attached_order_id] : [],
        ),
      },
      OR: [{ site_id: { in: siteIds } }, { site_id: null }],
    },
    select: { id: true, customer_id: true },
  });
  const attachedOwners = new Map(
    attachedOrders.map((order) => [order.id, order.customer_id]),
  );

  const exported: object[] = [];
  /** Requests shown with all their details: only their e-mails are exported too. */
  const fullIds: string[] = [];
  /** Own orders whose callback number may be the deviating requester's. */
  const otherRequesterOrderIds = new Set<string>();
  for (const request of requests) {
    const { order, attached_order_id, email_normalized, ...shown } = request;
    const owners = [
      ...(order ? [order.customer_id] : []),
      ...(attached_order_id
        ? [attachedOwners.get(attached_order_id) ?? null]
        : []),
    ];
    const onOwnOrder = owners.includes(customerId);
    if (owners.length > 0 && !onOwnOrder) continue;

    const deviates =
      deviatingRequester(
        {
          customer_name: request.customer_name,
          // Without an order, only the name decides whether it is the same person.
          phone: onOwnOrder ? request.phone : null,
          email_normalized,
        },
        customer,
      ) !== null;
    if (!deviates) {
      exported.push(shown);
      fullIds.push(request.id);
    } else if (onOwnOrder) {
      exported.push(withoutRequester(shown));
      for (const own of ownOrders) {
        if (
          own.online_booking_request_id === request.id ||
          own.id === attached_order_id
        ) {
          otherRequesterOrderIds.add(own.id);
        }
      }
    } else {
      exported.push({
        id: request.id,
        status: request.status,
        email: request.email,
        requested_start_at: request.requested_start_at,
        scheduled_start_at: request.scheduled_start_at,
        createdAt: request.createdAt,
      });
    }
  }
  return { exported, fullIds, otherRequesterOrderIds };
}
