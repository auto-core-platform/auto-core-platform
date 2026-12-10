import type { Prisma, PrismaClient } from '@prisma/client';
import type { BookingRequestMatchResponseDto } from './dto/online-booking-requests.dto.js';
import { normalizePhone } from '../customer/customer-phone.util.js';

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
  email: string | null;
  phone: string | null;
  block_level: string;
};

const CUSTOMER_SELECT = {
  id: true,
  first_name: true,
  last_name: true,
  email: true,
  phone: true,
  block_level: true,
} as const;

export function splitName(name: string): { first: string; last: string } {
  const [first = name, ...rest] = name.trim().split(/\s+/);
  return { first, last: rest.join(' ') || '-' };
}

/** Same e-mail (case-insensitive) is the exact match; everything else is a candidate list. */
export async function findCustomerMatch(
  client: Client,
  tenantId: string,
  request: MatchRequestFields,
): Promise<{ exact: CustomerMatchRow | null; candidates: CustomerMatchRow[] }> {
  const exact = await client.customer.findFirst({
    where: {
      tenant_id: tenantId,
      email: { equals: request.email_normalized, mode: 'insensitive' },
    },
    select: CUSTOMER_SELECT,
  });
  if (exact) {
    return { exact, candidates: [] };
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
  return { exact: null, candidates };
}

/** The oldest vehicle with this plate in the tenant, with its owner and a make/model label. */
export async function findVehicleByPlate(
  client: Client,
  tenantId: string,
  plateNormalized: string,
) {
  return client.vehicle.findFirst({
    where: { tenant_id: tenantId, plate_normalized: plateNormalized },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      plate: true,
      make: true,
      model: true,
      customer_id: true,
    },
  });
}

function toCustomerDto(c: CustomerMatchRow) {
  return {
    id: c.id,
    firstName: c.first_name,
    lastName: c.last_name,
    email: c.email,
    phone: c.phone,
    blockLevel: c.block_level,
  };
}

type VehicleMatchRow = NonNullable<
  Awaited<ReturnType<typeof findVehicleByPlate>>
>;

function toVehicleStatus(
  vehicle: VehicleMatchRow | null,
  exact: CustomerMatchRow | null,
): BookingRequestMatchResponseDto['vehicleStatus'] {
  if (!vehicle) return 'NEW';
  const foreignOwner =
    exact !== null &&
    vehicle.customer_id !== null &&
    vehicle.customer_id !== exact.id;
  return foreignOwner ? 'OTHER_OWNER' : 'KNOWN';
}

function toCustomerStatus(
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
    vehicleStatus: toVehicleStatus(vehicle, exact),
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
