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
 * `OR` list of the sales order list search (AUT-3365). The caller limits tenant and site; `numberIds` come from
 * {@link findSalesOrderIdsByCompactNumber}.
 */
export function salesOrderSearchConditions(
  tenantId: string,
  search: string,
  numberIds: readonly string[] = [],
): Prisma.SalesOrderWhereInput[] {
  return [
    { order_number: containsText(search) },
    { customer: { last_name: containsText(search) } },
    { customer: { company_name: containsText(search) } },
    ...referenceMatches(tenantId, search.trim()),
    ...(numberIds.length > 0 ? [{ id: { in: [...numberIds] } }] : []),
  ];
}

/** Ids of orders whose number contains the search once spaces, hyphens and case are ignored (`so20260001`). */
export async function findSalesOrderIdsByCompactNumber(
  tx: { salesOrder: Pick<Prisma.TransactionClient['salesOrder'], 'findMany'> },
  scope: { tenantId: string; siteIds: readonly string[] },
  search: string | undefined,
  /** Newest candidates to read; the list reads all of them. */
  take?: number,
): Promise<string[]> {
  const pattern = compactNumberPattern(search?.trim() ?? '');
  if (!pattern) return [];
  const candidates = await tx.salesOrder.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: { in: [...scope.siteIds] },
      // Not escaped: the `%` between the characters are the wildcards, and the pattern holds no other ones.
      OR: [{ order_number: { contains: pattern, mode: 'insensitive' } }],
    },
    select: { id: true, order_number: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    ...(take ? { take } : {}),
  });
  const needle = compactDocumentNumber(search as string);
  return candidates
    .filter((order) =>
      compactDocumentNumber(order.order_number).includes(needle),
    )
    .map((order) => order.id);
}

/** The offset list query with the search added to its filters. */
export async function withSalesOrderSearch(
  prisma: Parameters<typeof findSalesOrderIdsByCompactNumber>[0],
  scope: { tenantId: string; siteId: string },
  args: Prisma.SalesOrderFindManyArgs,
  search: string | undefined,
): Promise<Prisma.SalesOrderFindManyArgs> {
  if (!search) return args;
  const numberIds = await findSalesOrderIdsByCompactNumber(
    prisma,
    { tenantId: scope.tenantId, siteIds: [scope.siteId] },
    search,
  );
  const OR = salesOrderSearchConditions(scope.tenantId, search, numberIds);
  return { ...args, where: { AND: [args.where ?? {}, { OR }] } };
}
