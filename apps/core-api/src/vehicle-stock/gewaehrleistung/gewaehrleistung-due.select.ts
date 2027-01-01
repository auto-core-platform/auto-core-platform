import type { Prisma } from '@prisma/client';

/**
 * The one select of the Gewährleistung-due list (REST and MCP): sale, vehicle and the customer fields the list shows.
 * The MCP mapper whitelists its output, so phone and email never leave through MCP.
 */
export const gewaehrleistungDueRowSelect = {
  id: true,
  sale_number: true,
  vehicle_id: true,
  customer_id: true,
  handed_over_at: true,
  gewaehrleistung_ends_on: true,
  presumption_ends_on: true,
  gewaehrleistung_rule_version: true,
  site: { select: { id: true, name: true } },
  garantie_months: true,
  vehicle: {
    select: {
      id: true,
      make: true,
      model: true,
      year: true,
      vin: true,
      plate: true,
    },
  },
  customer: {
    select: {
      id: true,
      type: true,
      first_name: true,
      last_name: true,
      company_name: true,
      email: true,
      phone: true,
      further_phones: true,
    },
  },
} satisfies Prisma.VehicleSaleSelect;

/**
 * Visibility of the Gewährleistung-due list: consumer sales of the chosen site(s) whose base period ends inside the
 * window (no window for `null`, the due resubmissions: their day may lie after the period). The site is the one of the sale only (AUT-1781): a vehicle that moved to another site stays on the list
 * of the selling site. Shared by the unpaged list, the cursor list and its capped count.
 */
export function gewaehrleistungDueWhere(
  tenantId: string,
  siteIds: readonly string[],
  window: { windowStart: Date; windowEnd: Date } | null,
  standWhere?: Prisma.VehicleSaleWhereInput,
): Prisma.VehicleSaleWhereInput {
  return {
    ...(standWhere ? { AND: [standWhere] } : {}),
    tenant_id: tenantId,
    site_id: { in: [...siteIds] },
    vehicle: { is: { tenant_id: tenantId, decommissioned_at: null } },
    customer: { is: { tenant_id: tenantId } },
    status: 'INVOICED',
    buyer_is_consumer: true,
    ...(window
      ? {
          gewaehrleistung_ends_on: {
            gte: window.windowStart,
            lte: window.windowEnd,
          },
        }
      : {}),
  };
}

/** Soonest end first, id as tiebreaker: the order of the unpaged list and of the cursor chain. */
export const GEWAEHRLEISTUNG_DUE_ORDER_BY: Prisma.VehicleSaleOrderByWithRelationInput[] =
  [{ gewaehrleistung_ends_on: 'asc' }, { id: 'asc' }];

/** Paging meta of the unpaged list: everything on one page. */
export function gewaehrleistungDueUnpagedMeta(total: number) {
  return {
    total,
    page: 1,
    pageSize: total,
    pageCount: total === 0 ? 0 : 1,
  };
}
