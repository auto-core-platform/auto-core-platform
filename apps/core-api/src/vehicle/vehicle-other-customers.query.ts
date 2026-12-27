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

/**
 * AUT-3638: customers other than the holder who appear on documents of this vehicle, so the record can name them
 * and mark previous owners. Covers the whole history, not only the loaded page.
 */
export async function loadVehicleOtherCustomers(
  prisma: PrismaService,
  scope: VehicleOtherCustomerScope,
) {
  const byVehicle = {
    tenant_id: scope.tenantId,
    vehicle_id: scope.vehicleId,
  };
  const atSites = { ...byVehicle, site_id: { in: scope.authorizedSiteIds } };
  const customers = await prisma.customer.findMany({
    where: {
      tenant_id: scope.tenantId,
      ...(scope.holderId ? { id: { not: scope.holderId } } : {}),
      OR: [
        { workshop_orders: { some: atSites } },
        { sales_orders: { some: atSites } },
        { invoices: { some: { ...byVehicle, ...scope.invoiceSiteWhere } } },
        { legacyDocumentsAsCustomer: { some: byVehicle } },
      ],
    },
    select: {
      id: true,
      first_name: true,
      last_name: true,
      company_name: true,
      vehicle_parties: {
        where: byVehicle,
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
