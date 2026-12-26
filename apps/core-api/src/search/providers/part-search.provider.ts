import {
  listReadRoles,
  SEARCH_READ_OPERATIONS,
} from '../provider-read-roles.js';
import { LocationType, type Prisma } from '@prisma/client';
import {
  catalogCodeWhere,
  describeCodeMatch,
} from '../../inventory/catalog-code-match.js';
import { foldedNameWhere } from '../../inventory/inventory-search-where.js';
import { normalizeIdentifier } from '../../common/utils/identifier-search.util.js';
import {
  pickPrimaryStockLocation,
  type PrimaryLocationStock,
} from '../../inventory/primary-stock-location.js';
import { loadOnOrder } from '../../inventory/inventory-on-order.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  collectMatches,
  tierFilter,
  type MatchTier,
  type ScoredRow,
} from '../search-ranking.js';
import {
  anchorConditions,
  appendFuzzyMatches,
  fuzzyFlag,
  nameFuzzy,
} from '../fuzzy-match.js';
import type {
  ParsedSearchQuery,
  SearchContext,
  SearchProvider,
  SearchResult,
} from '../search.types.js';
import { onlyVisibleCatalogItems } from '../../inventory/catalog-item-lifecycle.js';

const NAME_OR_SKU_KINDS = new Set(['number', 'plate', 'name', 'phone']);
const SELECT = {
  id: true,
  sku: true,
  name: true,
  ean: true,
  oem_normalized: true,
  deactivated_at: true,
} as const;
const ORDER_BY: Prisma.CatalogItemOrderByWithRelationInput[] = [
  { name: 'asc' },
  { id: 'asc' },
];

type PartRow = {
  id: string;
  sku: string;
  name: string;
  ean: string | null;
  oem_normalized: string[];
  deactivated_at: Date | null;
};

/** Folded-name hits rank behind every literal hit (contains 0.5) and above similarity hits (at most 0.4). */
const FOLDED_SCORE = 0.45;

/** Every word in the folded name ("groesser" finds "größer"); null when the input is no name or too short. */
function foldedWhere(
  query: ParsedSearchQuery,
): Prisma.CatalogItemWhereInput | null {
  if (query.kind !== 'name') return null;
  const terms = query.terms.map(foldedNameWhere);
  return terms.length > 0 && terms.every((match) => match !== null)
    ? { AND: terms }
    : null;
}

/** Contains-tier names match word by word ("brake pad" finds "Pad, brake"); exact and prefix match the phrase. */
function nameWhere(
  query: ParsedSearchQuery,
  tier: MatchTier,
): Prisma.CatalogItemWhereInput {
  return tier === 'contains'
    ? { AND: query.terms.map((term) => ({ name: tierFilter(tier, term) })) }
    : { name: tierFilter(tier, query.text) };
}

function matchWhere(
  query: ParsedSearchQuery,
  tier: MatchTier,
): Prisma.CatalogItemWhereInput | null {
  if (query.kind === 'uuid') return { id: query.text.toLowerCase() };
  if (query.kind === 'email') return null;
  // Exact tier only; digits-only or VIN-like scanner input is not a name/SKU kind but may be an EAN/OEM number.
  const byCode = tier === 'exact' ? catalogCodeWhere(query.text) : [];
  if (!NAME_OR_SKU_KINDS.has(query.kind)) {
    return byCode.length > 0 ? { OR: byCode } : null;
  }
  const normalized = normalizeIdentifier(query.text);
  return {
    OR: [
      { sku: tierFilter(tier, query.text) },
      ...(normalized ? [{ sku_search: tierFilter(tier, normalized) }] : []),
      nameWhere(query, tier),
      ...byCode,
    ],
  };
}

type PartStock = {
  availableQuantity: number;
  binLocation: string | null;
  binLocationMore?: number;
  onOrderQuantity?: number;
};

type StockRow = PrimaryLocationStock & {
  catalog_item_id: string;
  quantity_on_hand: Prisma.Decimal;
  quantity_reserved: Prisma.Decimal;
};

/** Same eligibility as `filterAtpStocks`: active site only, no staging totes and no transit. */
const EXCLUDED_LOCATION_TYPES = [
  LocationType.staging_tote,
  LocationType.in_transit,
  LocationType.blocked,
];

/** Available quantity at the site and the primary bin (same rule as the parts list); stocks must already be eligible. */
function summarizeStocks(rows: readonly StockRow[]): Map<string, PartStock> {
  const byItem = new Map<string, StockRow[]>();
  for (const row of rows) {
    byItem.set(row.catalog_item_id, [
      ...(byItem.get(row.catalog_item_id) ?? []),
      row,
    ]);
  }
  return new Map(
    [...byItem].map(([id, stocks]) => {
      const total = stocks.reduce(
        (sum, row) =>
          sum + row.quantity_on_hand.sub(row.quantity_reserved).toNumber(),
        0,
      );
      const primary = pickPrimaryStockLocation(stocks);
      return [
        id,
        {
          availableQuantity: Math.max(total, 0),
          binLocation: primary?.label ?? null,
          binLocationMore: primary?.more ?? 0,
        },
      ];
    }),
  );
}

function toResult(
  { row, score, fuzzy }: ScoredRow<PartRow>,
  stock: PartStock | undefined,
  text: string,
): SearchResult {
  const via = describeCodeMatch(row, text);
  return {
    ...(stock ?? {}),
    ...(row.deactivated_at ? { discontinued: true } : {}),
    type: 'part',
    id: row.id,
    title: row.name,
    subtitle: via ? `${row.sku} · ${via.toUpperCase()} ${text}` : row.sku,
    href: `/inventory/${row.id}/ledger?sku=${encodeURIComponent(row.sku)}`,
    score,
    ...fuzzyFlag({ fuzzy }),
  };
}

/** The catalog is tenant-wide (ADR-0022), so parts carry no site and are not site-ordered. */
export class PartSearchProvider implements SearchProvider {
  readonly type = 'part';
  readonly allowedRoles = listReadRoles(SEARCH_READ_OPERATIONS.part);

  constructor(private readonly prisma: PrismaService) {}

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    const literal = await collectMatches<PartRow, Prisma.CatalogItemWhereInput>(
      ctx,
      (tier) => matchWhere(ctx.query, tier),
      (match) =>
        this.prisma.catalogItem.findMany({
          where: onlyVisibleCatalogItems(ctx.tenantId, {
            ...match,
            tenant_id: ctx.tenantId,
          }),
          select: SELECT,
          orderBy: ORDER_BY,
          take: ctx.limit,
        }),
    );
    const exact = await this.appendFolded(ctx, literal);
    const rows = await appendFuzzyMatches<PartRow>({
      limit: ctx.limit,
      exact,
      ...nameFuzzy(ctx.query, (row: PartRow) => [row.name]),
      fetchCandidates: (anchors, take) =>
        this.prisma.catalogItem.findMany({
          where: onlyVisibleCatalogItems(ctx.tenantId, {
            tenant_id: ctx.tenantId,
            OR: anchorConditions<Prisma.CatalogItemWhereInput>(
              ['name'],
              anchors,
            ),
          }),
          select: SELECT,
          orderBy: ORDER_BY,
          take,
        }),
    });
    const stocks = await this.loadStocks(ctx, rows);
    return rows.map((scored) =>
      toResult(scored, stocks.get(scored.row.id), ctx.query.text),
    );
  }

  /** Fills the places the literal tiers left free with folded-name hits (AUT-3131). */
  private async appendFolded(
    ctx: SearchContext,
    literal: ScoredRow<PartRow>[],
  ): Promise<ScoredRow<PartRow>[]> {
    const where = foldedWhere(ctx.query);
    if (!where || literal.length >= ctx.limit) return literal;
    const seen = new Set(literal.map(({ row }) => row.id));
    const rows = await this.prisma.catalogItem.findMany({
      where: onlyVisibleCatalogItems(ctx.tenantId, {
        ...where,
        tenant_id: ctx.tenantId,
      }),
      select: SELECT,
      orderBy: ORDER_BY,
      take: ctx.limit,
    });
    const folded = rows
      .filter((row) => !seen.has(row.id))
      .map((row) => ({ row, score: FOLDED_SCORE }));
    return [...literal, ...folded].slice(0, ctx.limit);
  }

  /** Stock is site-scoped; without an active site the hit carries no quantity at all. */
  private async loadStocks(
    ctx: SearchContext,
    rows: readonly ScoredRow<PartRow>[],
  ): Promise<Map<string, PartStock>> {
    const { activeSiteId } = await ctx.getSiteScope();
    if (!activeSiteId || rows.length === 0) return new Map();
    const stocks = await this.prisma.inventoryStock.findMany({
      where: {
        tenant_id: ctx.tenantId,
        site_id: activeSiteId,
        catalog_item_id: { in: rows.map(({ row }) => row.id) },
        location: { type: { notIn: EXCLUDED_LOCATION_TYPES } },
      },
      select: {
        catalog_item_id: true,
        quantity_on_hand: true,
        quantity_reserved: true,
        location_id: true,
        location: { select: { code: true, name: true } },
      },
    });
    const summary = summarizeStocks(stocks);
    const onOrder = await loadOnOrder(
      this.prisma,
      ctx.tenantId,
      activeSiteId,
      rows.map(({ row }) => row.id),
    );
    // Parts that have no stock row at the site show "0", not nothing.
    for (const { row } of rows) {
      if (!summary.has(row.id)) {
        summary.set(row.id, { availableQuantity: 0, binLocation: null });
      }
    }
    for (const [id, stock] of summary) {
      summary.set(id, {
        ...stock,
        onOrderQuantity: onOrder.get(id)?.quantity_on_order ?? 0,
      });
    }
    return summary;
  }
}
