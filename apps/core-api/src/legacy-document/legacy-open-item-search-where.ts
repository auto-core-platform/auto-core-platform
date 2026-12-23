import { LegacyDocumentType, MigrationRunStatus, Prisma } from '@prisma/client';
import { parseSearchAmount } from '../bank-reconciliation/bank-transaction-search.js';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { nameWhere } from '../customer/customer-search-where.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  anchorConditions,
  appendFuzzyMatches,
  nameFuzzy,
} from '../search/fuzzy-match.js';
import { foldSearchText } from '../search/phonetic.js';
import { parseSearchQuery } from '../search/search-query.parser.js';

/** Largest amount the Decimal(10, 2) columns hold; longer digit strings are numbers, not amounts. */
const MAX_AMOUNT = new Prisma.Decimal('99999999.99');
const SIMILAR_LIMIT = 20;

/** The current snapshot is the applied one that no newer run superseded. */
export function currentSnapshotWhere(tenantId: string) {
  return {
    tenant_id: tenantId,
    doc_type: LegacyDocumentType.OPEN_ITEM,
    superseded_by_run_id: null,
    migration_run: { status: MigrationRunStatus.APPLIED },
  } satisfies Prisma.LegacyDocumentWhereInput;
}

/** "100", "100,00", "€ 1.234,56" or "-12,00"; anything else is no amount. */
function searchAmount(search: string): Prisma.Decimal | null {
  const negative = search.startsWith('-');
  const parsed = parseSearchAmount(negative ? search.slice(1) : search);
  if (parsed === null) return null;
  const amount = new Prisma.Decimal(parsed);
  if (amount.gt(MAX_AMOUNT)) return null;
  return negative ? amount.neg() : amount;
}

/**
 * Doc-no prefix (never fuzzy), the customer name as the customer list matches it, or for amount-like input the
 * remaining or original amount. `similarCustomerIds` adds the typo hits.
 */
export function legacyOpenItemSearchWhere(
  tenantId: string,
  search: string | undefined,
  similarCustomerIds: string[] = [],
): Prisma.LegacyDocumentWhereInput {
  const text = (search ?? '').trim().replace(/\s+/g, ' ');
  if (!text) {
    return {};
  }
  const or: Prisma.LegacyDocumentWhereInput[] = [
    { doc_no: { startsWith: escapeLike(text), mode: 'insensitive' } },
    // Escaped so that % and _ stay literal: nameWhere passes its terms to ILIKE as they are.
    { customer: { tenant_id: tenantId, ...nameWhere(escapeLike(text)) } },
  ];
  const amount = searchAmount(text);
  if (amount) {
    // The open item import stores the original amount as gross_total.
    or.push({ remaining_amount: amount }, { gross_total: amount });
  }
  if (similarCustomerIds.length > 0) {
    or.push({ customer_id: { in: similarCustomerIds } });
  }
  return { OR: or };
}

/**
 * Customers with open items whose name is close to a mistyped search, with the matching of the global search
 * (trigram similarity and Kölner Phonetik). Only asked for when nothing matches as typed.
 */
export async function findSimilarCustomerIds(
  prisma: PrismaService,
  tenantId: string,
  search: string | undefined,
): Promise<string[]> {
  const text = search?.trim();
  // Legacy document numbers are free text ("AR2024-00123", "AR/2024/00123"), so any digit rules out a name.
  // That covers amounts such as "100,00" as well.
  if (!text || /\d/.test(text)) return [];
  const exact = await prisma.legacyDocument.findFirst({
    where: {
      ...currentSnapshotWhere(tenantId),
      ...legacyOpenItemSearchWhere(tenantId, search),
    },
    select: { id: true },
  });
  if (exact) return [];
  const withOpenItems: Prisma.CustomerWhereInput = {
    tenant_id: tenantId,
    legacyDocumentsAsCustomer: { some: currentSnapshotWhere(tenantId) },
  };
  const select = {
    id: true,
    first_name: true,
    last_name: true,
    company_name: true,
  } as const;
  type Row = Prisma.CustomerGetPayload<{ select: typeof select }>;
  // Folded like the stored `search_key`, so umlaut spellings count as equal.
  const matches = await appendFuzzyMatches<Row>({
    limit: SIMILAR_LIMIT,
    exact: [],
    ...nameFuzzy(parseSearchQuery(foldSearchText(text)), (row: Row) =>
      [row.first_name, row.last_name, row.company_name].map((name) =>
        foldSearchText(name ?? ''),
      ),
    ),
    fetchCandidates: (anchors, take) =>
      prisma.customer.findMany({
        where: {
          ...withOpenItems,
          OR: anchorConditions<Prisma.CustomerWhereInput>(
            ['search_key'],
            anchors,
          ),
        },
        select,
        orderBy: { id: 'asc' },
        take,
      }),
    fetchPhonetic: (codes, take) =>
      prisma.customer.findMany({
        where: {
          ...withOpenItems,
          AND: codes.map((code) => ({ phonetic_codes: { has: code } })),
        },
        select,
        orderBy: { id: 'asc' },
        take,
      }),
  });
  return matches.map(({ row }) => row.id);
}
