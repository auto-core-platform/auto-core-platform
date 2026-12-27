import {
  listReadRoles,
  SEARCH_READ_OPERATIONS,
} from '../provider-read-roles.js';
import { CustomFieldEntity, type Prisma } from '@prisma/client';
import {
  buildCustomFieldSearchClauses,
  customFieldHit,
} from '../../custom-fields/custom-field-search.js';
import { mayReadCustomFields } from '../../custom-fields/custom-field-read-access.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  collectMatches,
  type MatchTier,
  type ScoredRow,
} from '../search-ranking.js';
import type {
  SearchContext,
  SearchProvider,
  SearchResult,
} from '../search.types.js';
import {
  anchorConditions,
  appendFuzzyMatches,
  fuzzyFlag,
  nameFuzzy,
} from '../fuzzy-match.js';
import { findSearchableCustomFields } from './custom-field-definitions.js';
import { customerMatchWhere } from './customer-match.js';
import { findMatchingExternalEntityIds } from './external-id-match.js';
import { customerLabel, joinParts } from './search-format.js';

const BASE_SELECT = {
  id: true,
  first_name: true,
  last_name: true,
  company_name: true,
} as const;
const FULL_SELECT = { ...BASE_SELECT, email: true, phone: true } as const;
const ORDER_BY: Prisma.CustomerOrderByWithRelationInput[] = [
  { last_name: 'asc' },
  { first_name: 'asc' },
  { id: 'asc' },
];

type CustomerRow = {
  id: string;
  first_name: string;
  last_name: string;
  company_name: string | null;
  email?: string | null;
  phone?: string | null;
  custom_fields?: Prisma.JsonValue;
};

function toResult(
  { row, score, fuzzy }: ScoredRow<CustomerRow>,
  fieldHit: string | null,
): SearchResult {
  return {
    type: 'customer',
    id: row.id,
    title: customerLabel(row),
    // TECH rows never select email/phone, and only custom field readers get a field hit.
    subtitle: joinParts([fieldHit, row.email, row.phone]),
    href: `/customers/${row.id}`,
    score,
    ...fuzzyFlag({ fuzzy }),
  };
}

export class CustomerSearchProvider implements SearchProvider {
  readonly type = 'customer';
  readonly allowedRoles = listReadRoles(SEARCH_READ_OPERATIONS.customer);

  constructor(private readonly prisma: PrismaService) {}

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    const restricted = ctx.role === 'TECH';
    const customFields = mayReadCustomFields(ctx.role)
      ? await findSearchableCustomFields(
          this.prisma,
          ctx,
          CustomFieldEntity.CUSTOMER,
        )
      : [];
    const customFieldClauses = buildCustomFieldSearchClauses(
      customFields,
      ctx.query.text,
    );
    const select = {
      ...(restricted ? BASE_SELECT : FULL_SELECT),
      ...(customFields.length ? { custom_fields: true } : {}),
    };
    const exact = await collectMatches<
      CustomerRow,
      { tier: MatchTier; match: Prisma.CustomerWhereInput | null }
    >(
      ctx,
      (tier) => ({
        tier,
        match: customerMatchWhere(ctx.query, tier, restricted),
      }),
      async ({ tier, match }) => {
        const externalIds = await findMatchingExternalEntityIds(
          this.prisma,
          ctx,
          'CUSTOMER',
          tier,
        );
        const clauses: Prisma.CustomerWhereInput[] = [];
        if (match) clauses.push(match);
        if (externalIds.length > 0) clauses.push({ id: { in: externalIds } });
        if (tier === 'contains') clauses.push(...customFieldClauses);
        if (clauses.length === 0) return [];
        return this.prisma.customer.findMany({
          where: {
            ...(clauses.length === 1 ? clauses[0] : { OR: clauses }),
            tenant_id: ctx.tenantId,
            is_walk_in: false,
          },
          select,
          orderBy: ORDER_BY,
          take: ctx.limit,
        });
      },
    );
    const rows = await appendFuzzyMatches<CustomerRow>({
      limit: ctx.limit,
      exact,
      ...nameFuzzy(ctx.query, (row: CustomerRow) => [
        row.first_name,
        row.last_name,
        row.company_name,
      ]),
      fetchCandidates: (anchors, take) =>
        this.prisma.customer.findMany({
          where: {
            tenant_id: ctx.tenantId,
            is_walk_in: false,
            OR: anchorConditions<Prisma.CustomerWhereInput>(
              ['first_name', 'last_name', 'company_name'],
              anchors,
            ),
          },
          select,
          orderBy: ORDER_BY,
          take,
        }),
      fetchPhonetic: (codes, take) =>
        this.prisma.customer.findMany({
          where: {
            tenant_id: ctx.tenantId,
            is_walk_in: false,
            AND: codes.map((code) => ({ phonetic_codes: { has: code } })),
          },
          select,
          orderBy: ORDER_BY,
          take,
        }),
    });
    return rows.map((scored) =>
      toResult(
        scored,
        customFieldHit(customFields, scored.row.custom_fields, ctx.query.text),
      ),
    );
  }
}
