import type { Prisma, PrismaClient } from '@prisma/client';
import type { BookingRequestMatchResponseDto } from './dto/online-booking-requests.dto.js';
import { pickEmailHolder } from '../customer/customer-shared-email.js';
import { normalizePhone } from '../customer/customer-phone.util.js';
import { withoutErasedCustomers } from '../customer/customer-erased.js';

type Client = PrismaClient | Prisma.TransactionClient;

export type MatchRequestFields = {
  email_normalized: string;
  customer_name: string;
  phone: string | null;
  plate_normalized: string;
};

export type CustomerMatchRow = {
  id: string;
  first_name: string;
  last_name: string;
  type?: string | null;
  company_name?: string | null;
  email: string | null;
  phone: string | null;
  block_level: string;
};

const CUSTOMER_SELECT = {
  id: true,
  type: true,
  first_name: true,
  last_name: true,
  company_name: true,
  email: true,
  phone: true,
  block_level: true,
} as const;

/** A company without a contact person (AUT-2994) is offered under its company name, never as a blank entry. */
export function candidateNames(c: {
  first_name: string;
  last_name: string;
  company_name?: string | null;
}) {
  return {
    firstName: c.first_name,
    lastName:
      c.first_name || c.last_name ? c.last_name : (c.company_name ?? ''),
  };
}

export function splitName(name: string): { first: string; last: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const last = parts.pop() ?? '';
  return { first: parts.join(' '), last };
}

/**
 * Same e-mail (case-insensitive) is the exact match; everything else is a candidate list. On a shared address
 * only a unique name is exact, otherwise all holders are candidates (AUT-4311).
 */
export async function findCustomerMatch(
  client: Client,
  tenantId: string,
  request: MatchRequestFields,
): Promise<{ exact: CustomerMatchRow | null; candidates: CustomerMatchRow[] }> {
  // AUT-4698: a returning person is a new customer, so erased records never match.
  const holders = await withoutErasedCustomers(
    client,
    tenantId,
    await client.customer.findMany({
      where: {
        tenant_id: tenantId,
        email: { equals: request.email_normalized, mode: 'insensitive' },
      },
      select: CUSTOMER_SELECT,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
  );
  const exact = pickEmailHolder(holders, request.customer_name);
  if (exact) {
    return { exact, candidates: [] };
  }
  if (holders.length > 0) {
    return { exact: null, candidates: holders };
  }
  // A different e-mail must not silently create a duplicate: same phone, or same name + plate, means the
  // customer is probably known (blocked ones included).
  const { first, last } = splitName(request.customer_name);
  const phoneDigits = normalizePhone(request.phone);
  const candidates = await client.customer.findMany({
    where: {
      tenant_id: tenantId,
      OR: [
        ...(phoneDigits ? [{ phone_digits: phoneDigits }] : []),
        {
          first_name: { equals: first, mode: 'insensitive' },
          last_name: { equals: last, mode: 'insensitive' },
          vehicles: {
            some: {
              tenant_id: tenantId,
              plate_normalized: request.plate_normalized,
            },
          },
        },
      ],
    },
    select: CUSTOMER_SELECT,
    orderBy: { createdAt: 'asc' },
    take: 10,
  });
  return {
    exact: null,
    candidates: await withoutErasedCustomers(client, tenantId, candidates),
  };
}

const VEHICLE_SELECT = {
  id: true,
  plate: true,
  make: true,
  model: true,
  customer_id: true,
} as const;

type VehicleRow = {
  id: string;
  plate: string | null;
  make: string;
  model: string;
  customer_id: string | null;
};

/** Same pick as accept: the requester's own (or ownerless) vehicle first, else the oldest with this plate. */
export function pickVehicle<T extends { customer_id: string | null }>(
  oldestFirst: T[],
  exactCustomerId: string | null,
): T | null {
  const own = oldestFirst.find(
    (v) =>
      v.customer_id === null ||
      (exactCustomerId !== null && v.customer_id === exactCustomerId),
  );
  return own ?? oldestFirst[0] ?? null;
}

export async function findVehicleByPlate(
  client: Client,
  tenantId: string,
  plateNormalized: string,
  exactCustomerId: string | null,
): Promise<VehicleRow | null> {
  const rows = await client.vehicle.findMany({
    where: { tenant_id: tenantId, plate_normalized: plateNormalized },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: VEHICLE_SELECT,
  });
  return pickVehicle(rows, exactCustomerId);
}

function toCustomerDto(c: CustomerMatchRow) {
  return {
    id: c.id,
    ...candidateNames(c),
    companyName: c.type === 'COMPANY' ? (c.company_name ?? null) : null,
    email: c.email,
    phone: c.phone,
    blockLevel: c.block_level,
  };
}

type VehicleMatchRow = VehicleRow;

/** A vehicle owned by anyone but the exact customer (or by anyone when no customer matched) needs a decision. */
export function toVehicleStatus(
  vehicle: { customer_id: string | null } | null,
  exactCustomerId: string | null,
): BookingRequestMatchResponseDto['vehicleStatus'] {
  if (!vehicle) return 'NEW';
  const foreignOwner =
    vehicle.customer_id !== null && vehicle.customer_id !== exactCustomerId;
  return foreignOwner ? 'OTHER_OWNER' : 'KNOWN';
}

export function toCustomerStatus(
  exact: CustomerMatchRow | null,
  candidates: CustomerMatchRow[],
): BookingRequestMatchResponseDto['customerStatus'] {
  if (exact) return 'MATCHED';
  return candidates.length > 0 ? 'CANDIDATES' : 'NEW';
}

/** What accept would use, as shown to staff before they decide. */
export function toMatchResponse(
  exact: CustomerMatchRow | null,
  candidates: CustomerMatchRow[],
  vehicle: VehicleMatchRow | null,
): BookingRequestMatchResponseDto {
  return {
    customerStatus: toCustomerStatus(exact, candidates),
    customer: exact ? toCustomerDto(exact) : null,
    candidates: candidates.map(toCustomerDto),
    vehicleStatus: toVehicleStatus(vehicle, exact?.id ?? null),
    vehicle: vehicle
      ? {
          id: vehicle.id,
          plate: vehicle.plate,
          label:
            [vehicle.make, vehicle.model].filter(Boolean).join(' ') || null,
          customerId: vehicle.customer_id,
        }
      : null,
  };
}

type BatchRequest = MatchRequestFields;

/**
 * Customer and vehicle status of many requests with two queries (list view, no N+1). Mirrors
 * `findCustomerMatch` / `findVehicleByPlate`, using the same status helpers.
 */
export async function batchMatchStatuses(
  client: Client,
  tenantId: string,
  requests: BatchRequest[],
): Promise<
  Array<{
    customerStatus: BookingRequestMatchResponseDto['customerStatus'];
    vehicleStatus: BookingRequestMatchResponseDto['vehicleStatus'];
  }>
> {
  if (requests.length === 0) return [];
  const emails = [...new Set(requests.map((r) => r.email_normalized))];
  const plates = [...new Set(requests.map((r) => r.plate_normalized))];
  const phones = [
    ...new Set(
      requests
        .map((r) => normalizePhone(r.phone))
        .filter((p): p is string => !!p),
    ),
  ];
  const [found, vehicles] = await Promise.all([
    client.customer.findMany({
      where: {
        tenant_id: tenantId,
        OR: [
          { email: { in: emails, mode: 'insensitive' } },
          ...(phones.length ? [{ phone_digits: { in: phones } }] : []),
          {
            vehicles: {
              some: { tenant_id: tenantId, plate_normalized: { in: plates } },
            },
          },
        ],
      },
      select: {
        id: true,
        first_name: true,
        last_name: true,
        company_name: true,
        email: true,
        phone_digits: true,
        vehicles: {
          where: { tenant_id: tenantId, plate_normalized: { in: plates } },
          select: { plate_normalized: true },
        },
      },
    }),
    client.vehicle.findMany({
      where: { tenant_id: tenantId, plate_normalized: { in: plates } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { customer_id: true, plate_normalized: true },
    }),
  ]);
  // AUT-4698: as in findCustomerMatch, erased records never match.
  const customers = await withoutErasedCustomers(client, tenantId, found);
  return requests.map((request) => {
    const email = request.email_normalized.toLowerCase();
    const holders = customers.filter((c) => c.email?.toLowerCase() === email);
    const exact = pickEmailHolder(holders, request.customer_name);
    const phone = normalizePhone(request.phone);
    const { first, last } = splitName(request.customer_name);
    const hasCandidate =
      holders.length > 0 ||
      customers.some(
        (c) =>
          (phone !== null && phone !== '' && c.phone_digits === phone) ||
          (c.first_name.toLowerCase() === first.toLowerCase() &&
            c.last_name.toLowerCase() === last.toLowerCase() &&
            c.vehicles.some(
              (v) => v.plate_normalized === request.plate_normalized,
            )),
      );
    const plateVehicles = vehicles.filter(
      (v) => v.plate_normalized === request.plate_normalized,
    );
    return {
      customerStatus: exact ? 'MATCHED' : hasCandidate ? 'CANDIDATES' : 'NEW',
      vehicleStatus: toVehicleStatus(
        pickVehicle(plateVehicles, exact?.id ?? null),
        exact?.id ?? null,
      ),
    };
  });
}
