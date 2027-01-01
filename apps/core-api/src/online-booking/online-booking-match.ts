import type { Prisma, PrismaClient } from '@prisma/client';
import type { BookingRequestMatchResponseDto } from './dto/online-booking-requests.dto.js';
import { pickEmailHolder } from '../customer/customer-shared-email.js';
import { normalizePhone } from '../customer/customer-phone.util.js';
import { customerPhoneDigitsWhere } from '../customer/customer-search-where.js';
import { withoutErasedCustomers } from '../customer/customer-erased.js';
import {
  findRequesterNameIds,
  isSameRequesterName,
} from './online-booking-name-match.js';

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

type SuggestionCandidate = Parameters<typeof hasSameContact>[0] &
  Pick<SuggestionRow, 'vehicles'>;

type SuggestionRow = CustomerMatchRow & {
  phone_digits: string | null;
  further_phone_digits: string | null;
  vehicles: Array<{ plate_normalized: string | null }>;
};

function holdsPlate(
  customer: Pick<SuggestionRow, 'vehicles'>,
  plateNormalized: string,
): boolean {
  return customer.vehicles.some((v) => v.plate_normalized === plateNormalized);
}

function hasSamePhone(
  customer: Pick<SuggestionRow, 'phone_digits' | 'further_phone_digits'>,
  request: MatchRequestFields,
): boolean {
  const phone = normalizePhone(request.phone);
  if (!phone) return false;
  return (
    customer.phone_digits === phone ||
    !!customer.further_phone_digits?.includes(` ${phone} `)
  );
}

/** One of the phone numbers or the same name (AUT-3780). */
function hasSameContact(
  customer: Pick<
    SuggestionRow,
    | 'first_name'
    | 'last_name'
    | 'company_name'
    | 'phone_digits'
    | 'further_phone_digits'
  >,
  request: MatchRequestFields,
): boolean {
  return (
    hasSamePhone(customer, request) ||
    isSameRequesterName(request.customer_name, customer)
  );
}

async function contactClauses(
  client: Client,
  tenantId: string,
  request: MatchRequestFields,
): Promise<Prisma.CustomerWhereInput[]> {
  const phone = normalizePhone(request.phone);
  const ids = await findRequesterNameIds(client, tenantId, [
    request.customer_name,
  ]);
  return [
    ...(phone ? [customerPhoneDigitsWhere('exact', phone)] : []),
    ...(ids.length ? [{ id: { in: ids } }] : []),
  ];
}

/** The holders of the requested plate first; with `byContact` also customers with the same phone or name. */
async function findSuggestions(
  client: Client,
  tenantId: string,
  request: MatchRequestFields,
  byContact: boolean,
): Promise<CustomerMatchRow[]> {
  const plate = {
    tenant_id: tenantId,
    plate_normalized: request.plate_normalized,
  };
  const rows: SuggestionRow[] = await client.customer.findMany({
    where: {
      tenant_id: tenantId,
      OR: [
        { vehicles: { some: plate } },
        ...(byContact ? await contactClauses(client, tenantId, request) : []),
      ],
    },
    select: {
      ...CUSTOMER_SELECT,
      phone_digits: true,
      further_phone_digits: true,
      vehicles: { where: plate, select: { plate_normalized: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const known = await withoutErasedCustomers(client, tenantId, rows);
  const holders = known.filter((c) => holdsPlate(c, request.plate_normalized));
  const others = byContact
    ? known.filter((c) => !holders.includes(c) && hasSameContact(c, request))
    : [];
  // The cap drops name matches first, then phone matches, never a plate holder.
  const byPhone = others.filter((c) => hasSamePhone(c, request));
  const byName = others.filter((c) => !byPhone.includes(c));
  return [...holders, ...byPhone, ...byName].slice(0, 10);
}

/**
 * Same e-mail (case-insensitive) is the exact match; everything else is a candidate list. On a shared address
 * only a unique name is exact, otherwise all holders are candidates (AUT-4311). The holder of the requested plate
 * is always a candidate, and is never assigned for the plate alone (AUT-3780).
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
  // A different e-mail must not silently create a duplicate, so without one the phone and name count too.
  const suggestions = await findSuggestions(
    client,
    tenantId,
    request,
    holders.length === 0,
  );
  const listed = exact ? [exact] : holders;
  const added = suggestions.filter((s) => !listed.some((c) => c.id === s.id));
  return { exact, candidates: exact ? added : [...holders, ...added] };
}

const OWNER_SELECT = {
  first_name: true,
  last_name: true,
  company_name: true,
} as const;

/** Company customers keep their name in company_name and empty first/last names. */
export function vehicleOwnerName(
  customer: {
    first_name: string;
    last_name: string;
    company_name: string | null;
  } | null,
): string | null {
  if (!customer) return null;
  const person = `${customer.first_name} ${customer.last_name}`.trim();
  return customer.company_name?.trim() || person || null;
}

const VEHICLE_SELECT = {
  id: true,
  plate: true,
  make: true,
  model: true,
  customer_id: true,
  customer: { select: OWNER_SELECT },
} as const;

type VehicleRow = {
  id: string;
  plate: string | null;
  make: string;
  model: string;
  customer_id: string | null;
  customer?: Parameters<typeof vehicleOwnerName>[0];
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
          ownerName: vehicleOwnerName(vehicle.customer ?? null),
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
    plateHolderName: string | null;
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
  const nameIds = await findRequesterNameIds(
    client,
    tenantId,
    requests.map((r) => r.customer_name),
  );
  const [found, vehicles] = await Promise.all([
    client.customer.findMany({
      where: {
        tenant_id: tenantId,
        OR: [
          { email: { in: emails, mode: 'insensitive' } },
          ...phones.map((phone) => customerPhoneDigitsWhere('exact', phone)),
          ...(nameIds.length ? [{ id: { in: nameIds } }] : []),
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
        further_phone_digits: true,
        vehicles: {
          where: { tenant_id: tenantId, plate_normalized: { in: plates } },
          select: { plate_normalized: true },
        },
      },
    }),
    client.vehicle.findMany({
      where: { tenant_id: tenantId, plate_normalized: { in: plates } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        customer_id: true,
        plate_normalized: true,
        customer: { select: OWNER_SELECT },
      },
    }),
  ]);
  // AUT-4698: as in findCustomerMatch, erased records never match.
  const customers = await withoutErasedCustomers(client, tenantId, found);
  return requests.map((request) => {
    const exactEmail = findBatchHolders(customers, request);
    const { exact } = exactEmail;
    const vehicle = pickVehicle(
      vehicles.filter((v) => v.plate_normalized === request.plate_normalized),
      exact?.id ?? null,
    );
    const vehicleStatus = toVehicleStatus(vehicle, exact?.id ?? null);
    return {
      customerStatus: toBatchCustomerStatus(exactEmail, customers, request),
      vehicleStatus,
      plateHolderName: otherHolderName(vehicleStatus, vehicle),
    };
  });
}

function findBatchHolders<
  T extends Parameters<typeof pickEmailHolder>[0][number] & {
    email: string | null;
  },
>(customers: T[], request: BatchRequest) {
  const email = request.email_normalized.toLowerCase();
  const holders = customers.filter((c) => c.email?.toLowerCase() === email);
  return { holders, exact: pickEmailHolder(holders, request.customer_name) };
}

function toBatchCustomerStatus(
  { holders, exact }: { holders: unknown[]; exact: unknown },
  customers: SuggestionCandidate[],
  request: BatchRequest,
): BookingRequestMatchResponseDto['customerStatus'] {
  if (exact) return 'MATCHED';
  const hasCandidate =
    holders.length > 0 ||
    customers.some(
      (c) =>
        holdsPlate(c, request.plate_normalized) || hasSameContact(c, request),
    );
  return hasCandidate ? 'CANDIDATES' : 'NEW';
}

function otherHolderName(
  vehicleStatus: BookingRequestMatchResponseDto['vehicleStatus'],
  vehicle: { customer?: Parameters<typeof vehicleOwnerName>[0] } | null,
): string | null {
  if (vehicleStatus !== 'OTHER_OWNER') return null;
  return vehicleOwnerName(vehicle?.customer ?? null);
}
