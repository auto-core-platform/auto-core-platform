import type { Prisma } from '@prisma/client';
import {
  followUpStandWhere,
  type FollowUpStandFilter,
} from '../../follow-up/follow-up.status.js';

/** Prisma select for gewaehrleistung-due rows (REST + MCP). */
export const gewaehrleistungDueSaleSelect = {
  id: true,
  sale_number: true,
  vehicle_id: true,
  customer_id: true,
  handed_over_at: true,
  gewaehrleistung_ends_on: true,
  presumption_ends_on: true,
  gewaehrleistung_rule_version: true,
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
    },
  },
} satisfies Prisma.VehicleSaleSelect;

/**
 * REST row of both lists: the shared select without the MCP-only `customer.type`, plus the contact fields the list
 * shows (AUT-1765). The MCP select stays free of phone and email.
 */
export const gewaehrleistungDueRowSelect = {
  ...gewaehrleistungDueSaleSelect,
  site: { select: { id: true, name: true } },
  customer: {
    select: {
      id: true,
      first_name: true,
      last_name: true,
      company_name: true,
      email: true,
      phone: true,
    },
  },
} satisfies Prisma.VehicleSaleSelect;

/**
 * Visibility of the Gewährleistung-due list: consumer sales of the chosen site(s) whose base period ends inside the
 * window. The site is the one of the sale only (AUT-1781): a vehicle that moved to another site stays on the list
 * of the selling site. Shared by the unpaged list, the cursor list and its capped count.
 */
export function gewaehrleistungDueWhere(
  tenantId: string,
  siteIds: readonly string[],
  window: { windowStart: Date; windowEnd: Date },
  followUpStand?: FollowUpStandFilter,
): Prisma.VehicleSaleWhereInput {
  return {
    ...followUpStandWhere(followUpStand),
    tenant_id: tenantId,
    site_id: { in: [...siteIds] },
    vehicle: { is: { tenant_id: tenantId } },
    customer: { is: { tenant_id: tenantId } },
    status: 'INVOICED',
    buyer_is_consumer: true,
    gewaehrleistung_ends_on: {
      gte: window.windowStart,
      lte: window.windowEnd,
    },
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
