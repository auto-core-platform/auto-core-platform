import { VehiclePartyRole, type Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { customerLabel } from '../search/providers/search-format.js';
import { dateToDay } from './vehicle-party-date.util.js';
import { isActiveOn } from './vehicle-party.rules.js';

export interface VehicleOtherCustomerScope {
  tenantId: string;
  vehicleId: string;
  holderId: string | null;
  authorizedSiteIds: string[];
  /** ADR-0022 invoice read scope, as for the invoice history. */
  invoiceSiteWhere: Prisma.InvoiceWhereInput;
  /** `YYYY-MM-DD` day in the workshop's time zone. */
  today: string;
}

type PartyRow = {
  role: VehiclePartyRole;
  valid_from: Date | null;
  valid_to: Date | null;
};

function isPreviousOwner(party: PartyRow, today: string): boolean {
  if (party.role === VehiclePartyRole.PREVIOUS_OWNER) return true;
  const end = dateToDay(party.valid_to);
  return party.role === VehiclePartyRole.OWNER && end !== null && end <= today;
}

function isCurrentParty(party: PartyRow, today: string): boolean {
  return (
    party.role !== VehiclePartyRole.PREVIOUS_OWNER &&
    isActiveOn(
      {
        valid_from: dateToDay(party.valid_from),
        valid_to: dateToDay(party.valid_to),
      },
      today,
    )
  );
}

/** Customer ids on the documents of the vehicle, with the site scope of the history lists. */
async function documentCustomerIds(
  prisma: PrismaService,
  scope: VehicleOtherCustomerScope,
): Promise<string[]> {
  const byVehicle = {
    tenant_id: scope.tenantId,
    vehicle_id: scope.vehicleId,
  };
  const customerOnly = {
    select: { customer_id: true },
    distinct: ['customer_id' as const],
  };
  const documents = await Promise.all([
    prisma.workshopOrder.findMany({
      where: { ...byVehicle, site_id: { in: scope.authorizedSiteIds } },
      ...customerOnly,
    }),
    prisma.salesOrder.findMany({
      where: { ...byVehicle, site_id: { in: scope.authorizedSiteIds } },
      ...customerOnly,
    }),
    prisma.invoice.findMany({
      where: { ...byVehicle, ...scope.invoiceSiteWhere },
      ...customerOnly,
    }),
    prisma.legacyDocument.findMany({ where: byVehicle, ...customerOnly }),
  ]);
  const ids = new Set(documents.flat().map((row) => row.customer_id));
  return [...ids].filter(
    (id): id is string => id !== null && id !== scope.holderId,
  );
}

/**
 * AUT-3638: customers other than the holder who appear on documents of this vehicle, so the record can name them
 * and mark previous owners. Covers the whole history, not only the loaded page.
 */
export async function loadVehicleOtherCustomers(
  prisma: PrismaService,
  scope: VehicleOtherCustomerScope,
) {
  const ids = await documentCustomerIds(prisma, scope);
  if (ids.length === 0) return [];
  const customers = await prisma.customer.findMany({
    where: { tenant_id: scope.tenantId, id: { in: ids } },
    select: {
      id: true,
      first_name: true,
      last_name: true,
      company_name: true,
      vehicle_parties: {
        where: { tenant_id: scope.tenantId, vehicle_id: scope.vehicleId },
        select: { role: true, valid_from: true, valid_to: true },
      },
    },
    orderBy: { id: 'asc' },
  });
  return customers.map((customer) => ({
    id: customer.id,
    name: customerLabel(customer),
    previous_owner: customer.vehicle_parties.some((party) =>
      isPreviousOwner(party, scope.today),
    ),
    current_party: customer.vehicle_parties.some((party) =>
      isCurrentParty(party, scope.today),
    ),
  }));
}
