import type { Prisma } from '@prisma/client';
import {
  compactDocumentNumber,
  compactNumberPattern,
} from '../../common/utils/document-search.util.js';
import { normalizeIdentifier } from '../../common/utils/identifier-search.util.js';
import { escapeLike } from '../../common/utils/like-escape.util.js';
import {
  phoneWhere,
  vehicleSearchConditions,
} from '../../customer/customer-search-where.js';
import { customerNameWhere } from '../../search/providers/customer-match.js';
import { splitSearchTerms } from '../../workshop/workshop-customer-name-search.helpers.js';

/** Shortest search that is looked up in the order lines; shorter input would hit nearly every order. */
const MIN_LINE_SEARCH_LENGTH = 3;

/** `contains` that treats `%` and `_` as normal characters. */
function containsText(value: string) {
  return { contains: escapeLike(value), mode: 'insensitive' as const };
}

/** Line text, part number (with or without separators), EAN and the replaced part number. */
function lineWhere(
  tenantId: string,
  search: string,
): Prisma.SalesOrderWhereInput {
  const identifier = normalizeIdentifier(search);
  const part: Prisma.CatalogItemWhereInput[] = [
    { sku: containsText(search) },
    { ean: { equals: search } },
  ];
  if (identifier.length >= MIN_LINE_SEARCH_LENGTH) {
    part.push({ sku_search: containsText(identifier) });
  }
  return {
    items: {
      some: {
        tenant_id: tenantId,
        OR: [
          { description: containsText(search) },
          { replaces_item_no: containsText(search) },
          { catalog_item: { is: { tenant_id: tenantId, OR: part } } },
        ],
      },
    },
  };
}

/** Full name, phone, plate/VIN and order lines of an order; empty for a blank search. */
function referenceMatches(
  tenantId: string,
  search: string,
): Prisma.SalesOrderWhereInput[] {
  if (!search) return [];
  const matches: Prisma.SalesOrderWhereInput[] = [
    {
      customer: {
        ...customerNameWhere('contains', splitSearchTerms(search)),
        tenant_id: tenantId,
      },
    },
  ];
  const phone = phoneWhere(search);
  if (phone) matches.push({ customer: { ...phone, tenant_id: tenantId } });
  const vehicle = vehicleSearchConditions(search);
  if (vehicle.length > 0) {
    matches.push({ vehicle: { is: { tenant_id: tenantId, OR: vehicle } } });
  }
  if (search.length >= MIN_LINE_SEARCH_LENGTH) {
    matches.push(lineWhere(tenantId, search));
  }
  return matches;
}

/**
 * The number without spaces and hyphens (`so 2026 0001` -> `so20260001`) for `order_number_search`; null for input
 * that is no number.
 */
export function compactOrderNumber(search: string): string | null {
  const trimmed = search.trim();
  return compactNumberPattern(trimmed) ? compactDocumentNumber(trimmed) : null;
}

/** `OR` list of the sales order list search (AUT-3365). The caller limits tenant and site. */
export function salesOrderSearchConditions(
  tenantId: string,
  search: string,
): Prisma.SalesOrderWhereInput[] {
  const compact = compactOrderNumber(search);
  return [
    { order_number: containsText(search) },
    // AUT-4910: the customer's own order number; blank input would match every order with one.
    ...(search.trim()
      ? [{ payer_order_number: containsText(search.trim()) }]
      : []),
    { customer: { last_name: containsText(search) } },
    { customer: { company_name: containsText(search) } },
    ...referenceMatches(tenantId, search.trim()),
    ...(compact ? [{ order_number_search: containsText(compact) }] : []),
  ];
}

/** The offset list query with the search added to its filters. */
export function withSalesOrderSearch(
  tenantId: string,
  args: Prisma.SalesOrderFindManyArgs,
  search: string | undefined,
): Prisma.SalesOrderFindManyArgs {
  if (!search) return args;
  const OR = salesOrderSearchConditions(tenantId, search);
  return { ...args, where: { AND: [args.where ?? {}, { OR }] } };
}
