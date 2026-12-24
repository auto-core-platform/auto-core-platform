import type { Prisma } from '@prisma/client';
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
 * Attaching a request to an existing order writes `Angefragt von <name> · <phone>` to the end of its note line
 * when the requester differs from the customer. That part names the other person and is not disclosed.
 */
export const withoutRequesterNote = (notes: string | null) =>
  notes?.replace(/ · Angefragt von [^\n]*/g, '') ?? null;

/**
 * Online booking requests in the Art. 15 package (AUT-4414). Deliberately narrower than the erasure matcher:
 * erasing too much is safe, disclosing another person's data is not (Art. 15(4) GDPR).
 *
 * - A request whose order belongs to another customer is left out, whatever its e-mail address.
 * - On the customer's own order, a requester who differs from the customer record loses name, e-mail and phone.
 * - Without any order, a request under another name sent from the customer's address keeps only its status,
 *   dates and that address: the name, phone, plate and message may be another person's.
 */
type Scope = {
  prisma: PrismaService;
  tenantId: string;
  customerId: string;
  siteIds: string[];
};
type Customer = RequesterCustomer & { email?: string | null };

const requestSelect = {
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
} satisfies Prisma.WorkshopBookingRequestSelect;

type Request = Prisma.WorkshopBookingRequestGetPayload<{
  select: typeof requestSelect;
}>;

/** Candidates: requests of the customer's orders, attached to them, or sent from the customer's address. */
async function loadCandidates(
  { prisma, tenantId, customerId, siteIds }: Scope,
  email: string | undefined,
) {
  const ownOrders = await prisma.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      OR: [{ site_id: { in: siteIds } }, { site_id: null }],
    },
    select: { id: true, online_booking_request_id: true },
  });
  const requests = await prisma.workshopBookingRequest.findMany({
    where: {
      tenant_id: tenantId,
      OR: [
        {
          id: {
            in: ownOrders.flatMap((o) => o.online_booking_request_id ?? []),
          },
        },
        { attached_order_id: { in: ownOrders.map((o) => o.id) } },
        ...(email ? [{ email_normalized: email }] : []),
      ],
    },
    select: requestSelect,
    orderBy: { createdAt: 'asc' },
  });
  const attached = await prisma.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: requests.flatMap((r) => r.attached_order_id ?? []) },
      OR: [{ site_id: { in: siteIds } }, { site_id: null }],
    },
    select: { id: true, customer_id: true },
  });
  const attachedOwners = new Map(attached.map((o) => [o.id, o.customer_id]));
  return { ownOrders, requests, attachedOwners };
}

/** What of one request may be disclosed; null when it belongs to another customer. */
function disclose(
  request: Request,
  attachedOwners: Map<string, string | null>,
  customerId: string,
  customer: Customer,
) {
  const { order, attached_order_id, email_normalized, ...shown } = request;
  const owners = [
    ...(order ? [order.customer_id] : []),
    ...(attached_order_id
      ? [attachedOwners.get(attached_order_id) ?? null]
      : []),
  ];
  const onOwnOrder = owners.includes(customerId);
  if (owners.length > 0 && !onOwnOrder) return null;

  const requester = {
    customer_name: request.customer_name,
    // Without an order, only the name decides whether it is the same person.
    phone: onOwnOrder ? request.phone : null,
    email_normalized,
  };
  if (deviatingRequester(requester, customer) === null) {
    return { row: shown, full: true, otherRequester: false };
  }
  if (onOwnOrder) {
    return {
      row: withoutRequester(shown),
      full: false,
      otherRequester: true,
    };
  }
  const { id, status, email, requested_start_at, scheduled_start_at } = shown;
  return {
    row: {
      id,
      status,
      email,
      requested_start_at,
      scheduled_start_at,
      createdAt: shown.createdAt,
    },
    full: false,
    otherRequester: false,
  };
}

export async function fetchBookingRequests(scope: Scope, customer: Customer) {
  const { ownOrders, requests, attachedOwners } = await loadCandidates(
    scope,
    customer.email?.trim().toLowerCase(),
  );
  const exported: object[] = [];
  /** Requests shown with all their details: only their e-mails are exported too. */
  const fullIds: string[] = [];
  /** Own orders whose callback number may be the deviating requester's. */
  const otherRequesterOrderIds = new Set<string>();
  for (const request of requests) {
    const result = disclose(
      request,
      attachedOwners,
      scope.customerId,
      customer,
    );
    if (!result) continue;
    exported.push(result.row);
    if (result.full) fullIds.push(request.id);
    if (!result.otherRequester) continue;
    for (const own of ownOrders) {
      const linked =
        own.online_booking_request_id === request.id ||
        own.id === request.attached_order_id;
      if (linked) otherRequesterOrderIds.add(own.id);
    }
  }
  return { exported, fullIds, otherRequesterOrderIds };
}
