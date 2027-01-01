import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  deviatingRequester,
  type RequesterCustomer,
} from '../online-booking/online-booking-requester.js';
import { findOtherEmailHolders } from '../customer/customer-shared-email.js';
import { normalizePhone } from '../customer/customer-phone.util.js';
import { findStoredPhone } from '../customer/customer-phones.js';
import { ERASED_BOOKING_EMAIL } from './customer-erasure-residue.js';

const without = (row: object, ...keys: string[]) =>
  Object.fromEntries(
    Object.entries(row).filter(([key]) => !keys.includes(key)),
  );

/**
 * Online booking requests in the Art. 15 package (AUT-4414). Deliberately narrower than the erasure matcher:
 * erasing too much is safe, disclosing another person's data is not (Art. 15(4) GDPR).
 *
 * The requester is the customer when the name matches and either the e-mail address or the phone number does.
 * The staff hint `deviatingRequester` is not used as it stands: it also fires for the customer's new number.
 *
 * - The customer's own request is exported whoever owns its order; nothing of that order comes with it.
 * - Another person's request on another customer's order is left out, whatever its e-mail address.
 * - On the customer's own order, another requester loses name, e-mail and phone.
 * - Without any order, a request under another name sent from the customer's address keeps only its status,
 *   dates and that address: the name, phone, plate and message may be another person's.
 * - An anonymised request says nothing about who sent it, so it counts as another requester.
 *
 * Whatever is withheld is marked with `requester_withheld: true`.
 *
 * If other customers share the e-mail address (AUT-4311), it identifies nobody: a request under another name
 * without an own order is left out, and for a namesake on that address only the phone number counts.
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

const isSameName = (name: string, customer: Customer) =>
  deviatingRequester({ customer_name: name, phone: null }, customer) === null;

/** One of the customer's numbers, preferred or further (AUT-4905). */
const isOwnPhone = (phone: string | null, customer: Customer) =>
  findStoredPhone(
    { phone: customer.phone ?? null, further_phones: customer.further_phones },
    phone,
  ) !== null;

type Address = { shared: boolean; namesake: boolean };

function isCustomer(
  request: Request,
  customer: Customer,
  address: Address,
): boolean {
  if (request.email_normalized === ERASED_BOOKING_EMAIL) return false;
  if (!isSameName(request.customer_name, customer)) return false;
  return (
    (!address.namesake &&
      request.email_normalized === customer.email?.trim().toLowerCase()) ||
    isOwnPhone(request.phone, customer)
  );
}

/** What of one request may be disclosed; null when it belongs to another customer. */
function disclose(
  request: Request,
  attachedOwners: Map<string, string | null>,
  customerId: string,
  customer: Customer,
  address: Address,
) {
  const { order, attached_order_id } = request;
  const shown = without(
    request,
    'order',
    'attached_order_id',
    'email_normalized',
  );
  const owners = [
    ...(order ? [order.customer_id] : []),
    // `attached_order_id` has no foreign key: an order that no longer exists names no owner.
    ...(attached_order_id && attachedOwners.has(attached_order_id)
      ? [attachedOwners.get(attached_order_id)]
      : []),
  ];
  if (isCustomer(request, customer, address))
    return { row: shown, withheld: false };
  const onOwnOrder = owners.includes(customerId);
  if (owners.length > 0 && !onOwnOrder) return null;
  if (onOwnOrder) {
    return {
      row: {
        ...without(shown, 'customer_name', 'email', 'phone'),
        requester_withheld: true,
      },
      withheld: true,
    };
  }
  if (address.shared) return null;
  const { id, status, email, requested_start_at, scheduled_start_at } = request;
  return {
    row: {
      id,
      status,
      email,
      requested_start_at,
      scheduled_start_at,
      createdAt: request.createdAt,
      requester_withheld: true,
    },
    withheld: true,
  };
}

export async function fetchBookingRequests(scope: Scope, customer: Customer) {
  const { ownOrders, requests, attachedOwners } = await loadCandidates(
    scope,
    customer.email?.trim().toLowerCase(),
  );
  const others = await findOtherEmailHolders(
    scope.prisma,
    scope.tenantId,
    scope.customerId,
    customer.email,
  );
  const address = {
    shared: others.length > 0,
    namesake: others.some((other) =>
      isSameName(`${other.first_name} ${other.last_name}`, customer),
    ),
  };
  const exported: object[] = [];
  /** Requests shown with all their details: only their e-mails are exported too. */
  const fullIds: string[] = [];
  /** Per own order: the numbers of withheld requesters, null for an anonymised one. */
  const withheldPhones = new Map<string, (string | null)[]>();
  for (const request of requests) {
    const result = disclose(
      request,
      attachedOwners,
      scope.customerId,
      customer,
      address,
    );
    if (!result) continue;
    exported.push(result.row);
    if (!result.withheld) {
      fullIds.push(request.id);
      continue;
    }
    const phone =
      request.email_normalized === ERASED_BOOKING_EMAIL
        ? null
        : (normalizePhone(request.phone) ?? '');
    for (const own of ownOrders) {
      const linked =
        own.online_booking_request_id === request.id ||
        own.id === request.attached_order_id;
      if (linked) {
        withheldPhones.set(own.id, [
          ...(withheldPhones.get(own.id) ?? []),
          phone,
        ]);
      }
    }
  }
  return {
    exported,
    fullIds,
    withheldPhones,
    sharedAddress: address.shared,
  };
}

/**
 * Attaching a request to an order writes `Angefragt von <name> · <phone>` into its note, and accepting or
 * attaching copies the requester's number into the callback number. Neither is cleared with the request.
 */
// The second branch covers a name that contains `·` itself: then the rest of the line goes.
const REQUESTER_NOTE =
  / · Angefragt von (?:([^·\n]*[^·\s])(?: *· *\+?[\d ()/.-]*\d)?(?![^\n]*·)|[^\n]*)/g;

export function discloseOrder<
  T extends { notes: string | null; callback_phone: string | null },
>(order: T, customer: Customer, withheldPhones: (string | null)[] | undefined) {
  const notes =
    order.notes?.replace(REQUESTER_NOTE, (note, name?: string) =>
      !withheldPhones && name && isSameName(name, customer) ? note : '',
    ) ?? null;
  const callback = normalizePhone(order.callback_phone);
  // An unknown origin (null) is withheld unless the number is the customer's own.
  const hideCallback =
    callback !== null &&
    !isOwnPhone(order.callback_phone, customer) &&
    (withheldPhones ?? []).some((p) => p === null || p === callback);
  return {
    ...order,
    notes,
    callback_phone: hideCallback ? null : order.callback_phone,
    ...((hideCallback || notes !== order.notes) && {
      requester_withheld: true,
    }),
  };
}
