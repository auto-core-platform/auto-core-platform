import type { Prisma } from '@prisma/client';
import { escapeLike } from '../common/utils/like-escape.util.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  anchorConditions,
  appendFuzzyMatches,
  nameFuzzy,
} from '../search/fuzzy-match.js';
import { parseSearchQuery } from '../search/search-query.parser.js';
import { splitSearchTerms } from '../workshop/workshop-customer-name-search.helpers.js';

/** Plates shown per hit in the customer picker. */
const PICKER_PLATE_LIMIT = 3;
const NAME_FIELDS = ['first_name', 'last_name', 'company_name'] as const;

export interface PickerSearchInput {
  tenantId: string;
  search: string;
  /** The list's own predicate (tenant, restriction, search and filters). */
  where: Prisma.CustomerWhereInput;
  /** Same predicate without the search, for the typo suggestions. */
  filters: Prisma.CustomerWhereInput;
  orderBy: Prisma.CustomerOrderByWithRelationInput[];
  skip: number;
  take: number;
}

function equalsText(value: string): Prisma.StringFilter {
  return { equals: escapeLike(value), mode: 'insensitive' };
}

/** The customer is named exactly like the input: company, last name, or every word a first or last name. */
export function exactNameWhere(search: string): Prisma.CustomerWhereInput {
  const text = search.trim();
  return {
    OR: [
      { company_name: equalsText(text) },
      { last_name: equalsText(text) },
      {
        AND: splitSearchTerms(text).map((term) => ({
          OR: [
            { first_name: equalsText(term) },
            { last_name: equalsText(term) },
          ],
        })),
      },
    ],
  };
}

function withPlates(tenantId: string) {
  return {
    vehicles: {
      where: { tenant_id: tenantId, plate: { not: null } },
      select: { plate: true },
      orderBy: { plate: 'asc' },
      take: PICKER_PLATE_LIMIT,
    },
  } satisfies Prisma.CustomerInclude;
}

type PickerRow = Prisma.CustomerGetPayload<{
  include: ReturnType<typeof withPlates>;
}>;

function toPickerCustomer({ vehicles, ...customer }: PickerRow) {
  return {
    ...customer,
    vehicle_plates: vehicles.flatMap(({ plate }) => (plate ? [plate] : [])),
  };
}

/** Exact name matches come first, then every other hit, both in the list's order. */
async function rankedPage(prisma: PrismaService, input: PickerSearchInput) {
  const { tenantId, where, orderBy, skip, take } = input;
  const include = withPlates(tenantId);
  const exactIds = (
    await prisma.customer.findMany({
      where: {
        tenant_id: tenantId,
        AND: [where, exactNameWhere(input.search)],
      },
      select: { id: true },
      orderBy,
    })
  ).map(({ id }) => id);
  const pageIds = exactIds.slice(skip, skip + take);
  const exact = pageIds.length
    ? await prisma.customer.findMany({
        where: { tenant_id: tenantId, id: { in: pageIds } },
        include,
        orderBy,
      })
    : [];
  const rest =
    take > exact.length
      ? await prisma.customer.findMany({
          where: {
            tenant_id: tenantId,
            AND: [where, { id: { notIn: exactIds } }],
          },
          include,
          orderBy,
          skip: Math.max(0, skip - exactIds.length),
          take: take - exact.length,
        })
      : [];
  return [...exact, ...rest];
}

/** Similar names for an input that matches nobody ("Hubber" → "Huber"). */
async function similarCustomers(
  prisma: PrismaService,
  input: PickerSearchInput,
): Promise<PickerRow[]> {
  const { tenantId, filters, orderBy } = input;
  const include = withPlates(tenantId);
  const find = (match: Prisma.CustomerWhereInput, take: number) =>
    prisma.customer.findMany({
      where: { tenant_id: tenantId, AND: [filters, match] },
      include,
      orderBy,
      take,
    });
  const hits = await appendFuzzyMatches<PickerRow>({
    limit: input.take,
    exact: [],
    ...nameFuzzy(parseSearchQuery(input.search), (row: PickerRow) =>
      NAME_FIELDS.map((field) => row[field]),
    ),
    fetchCandidates: (anchors, take) =>
      find(
        {
          OR: anchorConditions<Prisma.CustomerWhereInput>(NAME_FIELDS, anchors),
        },
        take,
      ),
    fetchPhonetic: (codes, take) =>
      find(
        { AND: codes.map((code) => ({ phonetic_codes: { has: code } })) },
        take,
      ),
  });
  return hits.slice(0, input.take).map(({ row }) => row);
}

/** Offset page of the customer picker: ranked hits with plates, or typo suggestions when nothing matches. */
export async function queryPickerCustomers(
  prisma: PrismaService,
  input: PickerSearchInput,
) {
  const total = await prisma.customer.count({
    where: { ...input.where, tenant_id: input.tenantId },
  });
  if (total > 0) {
    const rows = await rankedPage(prisma, input);
    return { data: rows.map(toPickerCustomer), total, similar: false };
  }
  const rows = await similarCustomers(prisma, input);
  return {
    data: rows.map(toPickerCustomer),
    total: rows.length,
    similar: rows.length > 0,
  };
}
