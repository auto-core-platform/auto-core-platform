import { Prisma } from '@prisma/client';
import { OPEN_WORKSHOP_ORDER_STATUSES } from '../parts-requisition/parts-requisition-lifecycle.types.js';
import { normalizePlate } from '../vehicle/vehicle-plate.util.js';
import { toPartyInterval } from '../vehicle/vehicle-party.writer.js';
import { selectActiveOwner } from '../vehicle/vehicle-party.rules.js';
import { viennaIsoDay } from './gewaehrleistung/gewaehrleistung-status.js';
import { customerDisplayName } from './vehicle-reservation.js';

export type OverwriteWarningClient = Pick<
  Prisma.TransactionClient,
  'vehicleParty' | 'customer' | 'vendor' | 'workshopOrder'
>;

export interface OverwriteWarningInput {
  client: OverwriteWarningClient;
  tenantId: string;
  vehicle: {
    id: string;
    customer_id?: string | null;
    plate: string | null;
    mileage?: number | null;
  };
  incoming: {
    plate?: string | null;
    mileage?: number | null;
    customer_id?: string | null;
    vendor_id?: string | null;
  };
}

/** Public error params (strings only) for what taking over a known vehicle changes besides its data. */
export async function collectOverwriteWarnings(
  input: OverwriteWarningInput,
): Promise<Record<string, string>> {
  const [owner, openOrders] = await Promise.all([
    foreignOwnerParams(input),
    openOrderParams(input),
  ]);
  return {
    ...owner,
    ...plateParams(input, Boolean(owner.currentOwner)),
    ...mileageParams(input),
    ...openOrders,
  };
}

/** The owner on file (active OWNER party, else the vehicle's customer) when they are not the seller. */
async function foreignOwnerParams({
  client,
  tenantId,
  vehicle,
  incoming,
}: OverwriteWarningInput): Promise<Record<string, string>> {
  const parties = await client.vehicleParty.findMany({
    where: { tenant_id: tenantId, vehicle_id: vehicle.id },
  });
  const ownerId =
    selectActiveOwner(parties.map(toPartyInterval), viennaIsoDay(new Date()))
      ?.customer_id ?? vehicle.customer_id;
  if (!ownerId || ownerId === incoming.customer_id) return {};

  const owner = await findCustomerName(client, tenantId, ownerId);
  if (!owner) return {};
  const sellerName = incoming.customer_id
    ? await findCustomerName(client, tenantId, incoming.customer_id)
    : await findVendorName(client, tenantId, incoming.vendor_id);
  return { currentOwner: owner, sellerName: sellerName ?? '' };
}

async function findCustomerName(
  client: OverwriteWarningClient,
  tenantId: string,
  id: string,
): Promise<string | null> {
  const customer = await client.customer.findFirst({
    where: { id, tenant_id: tenantId },
    select: { first_name: true, last_name: true, company_name: true },
  });
  return customerDisplayName(customer);
}

async function findVendorName(
  client: OverwriteWarningClient,
  tenantId: string,
  id: string | null | undefined,
): Promise<string | null> {
  if (!id) return null;
  const vendor = await client.vendor.findFirst({
    where: { id, tenant_id: tenantId },
    select: { name: true },
  });
  return vendor?.name ?? null;
}

/**
 * A new plate replaces the stored one. An empty one keeps it, so it is only listed when the
 * confirmation is about another owner anyway.
 */
function plateParams(
  { vehicle, incoming }: OverwriteWarningInput,
  foreignOwner: boolean,
): Record<string, string> {
  const current = normalizePlate(vehicle.plate);
  if (!current) return {};
  const next = normalizePlate(incoming.plate);
  const replaced = next !== null && next !== current;
  if (!replaced && !foreignOwner) return {};
  return {
    currentPlate: vehicle.plate as string,
    ...(replaced ? { newPlate: incoming.plate as string } : {}),
  };
}

function mileageParams({
  vehicle,
  incoming,
}: OverwriteWarningInput): Record<string, string> {
  if (vehicle.mileage == null || incoming.mileage == null) return {};
  if (incoming.mileage >= vehicle.mileage) return {};
  return {
    currentMileage: String(vehicle.mileage),
    newMileage: String(incoming.mileage),
  };
}

async function openOrderParams({
  client,
  tenantId,
  vehicle,
}: OverwriteWarningInput): Promise<Record<string, string>> {
  const orders = await client.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      vehicle_id: vehicle.id,
      status: { in: [...OPEN_WORKSHOP_ORDER_STATUSES] },
    },
    select: { id: true, order_number: true },
    orderBy: { order_number: 'asc' },
  });
  if (orders.length === 0) return {};
  return {
    openOrders: JSON.stringify(
      orders.map((order) => ({ id: order.id, number: order.order_number })),
    ),
  };
}
