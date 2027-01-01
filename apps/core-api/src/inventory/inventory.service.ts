import {
  assertInventorySearchLength,
  inventoryTermWhere,
} from './inventory-search-where.js';
import { assertInventoryUnit } from './inventory-unit.js';
import { hasUnitLockingActivity } from './catalog-item-unit-lock.js';
import { catalogCodeWhere } from './catalog-code-match.js';
import { splitSearchTerms } from '../workshop/workshop-customer-name-search.helpers.js';
import {
  Injectable,
  ConflictException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { LocationType, Prisma } from '@prisma/client';
import { ScopeContextSnapshotService } from '../auth/scope-context/scope-context-snapshot.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { resolveRevenueGroupId } from './default-revenue-group.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  findSkuConflict,
  findSkuHolder,
  isUniqueViolation,
} from './catalog-item-sku.js';
import {
  deactivationMarks,
  onlyVisibleCatalogItems,
} from './catalog-item-lifecycle.js';
import {
  findChainEndIds,
  MAX_SUPERSESSION_HOPS,
} from './inventory-chain-ends.js';
import { findSimilarSkuItems } from './catalog-item-similar-sku.js';
import { AtpService } from './atp.service.js';
import { buildInventoryOrderBy } from './inventory-list-query.js';
import {
  cappedCatalogItemListCount,
  fetchKeysetListPage,
  LIST_DEFAULT_LIMIT,
  parsePositiveListInt,
  resolveListLimit,
} from '../common/list-cursor/index.js';
import {
  INVENTORY_CURSOR_ENDPOINT,
  resolveInventoryCursorSort,
} from './inventory-list-cursor.js';
import {
  filterAtpStocks,
  toAtpStockInput,
  transformInventoryDetailItem,
  transformInventoryListItem,
  type CatalogItemWithStocksAndBrand,
} from './inventory-item.transform.js';
import { loadOnOrder, withOnOrder } from './inventory-on-order.js';
import { findStockAtOtherCompanySites } from './inventory-other-sites.js';
import { findTransferHolds } from './inventory-transfer-holds.js';
import { findStockAtSite } from './inventory-site-stock.js';
import { withSalesHolds } from './inventory-sales-holds.js';
import {
  findBelowMinimumItemIds,
  hasStockLevelInput,
  writeStockLevel,
  type StockLevelInput,
} from './catalog-item-stock-level.js';
import { toCatalogItemResponseDto } from './catalog-item-response.mapper.js';
import { withIdTieBreak } from '../common/utils/stable-order-by.js';
import {
  assertItemNumbersAllowed,
  itemNumbersData,
  needsItemNumberChecks,
  normalizeItemNumbers,
  type ItemNumbersInput,
} from './catalog-item-numbers.js';

function buildCatalogItemInclude(
  tenantId: string,
  siteId: string,
  withBrandVendors = false,
) {
  return {
    // Decides "Auslaufteil": stock of the whole tenant, unlike the site's `stocks` below.
    _count: {
      select: {
        stocks: {
          where: { tenant_id: tenantId, quantity_on_hand: { gt: 0 } },
        },
      },
    },
    // Other-brand search hits name the vendors that supply the brand.
    brand: withBrandVendors
      ? {
          include: {
            vendors: {
              where: { tenant_id: tenantId },
              select: { id: true, name: true },
              take: 10,
              orderBy: { name: 'asc' as const },
            },
          },
        }
      : true,
    stocks: {
      where: {
        tenant_id: tenantId,
        location: {
          tenant_id: tenantId,
          site_id: siteId,
          type: {
            notIn: [
              LocationType.staging_tote,
              LocationType.in_transit,
              LocationType.blocked,
            ],
          },
        },
      },
      include: {
        location: true,
      },
    },
    stockLevels: {
      where: { tenant_id: tenantId, site_id: siteId },
      select: { min_quantity: true, refill_to: true },
    },
    defaultLocations: {
      where: { tenant_id: tenantId, site_id: siteId },
      select: {
        warehouse_root_id: true,
        location_id: true,
        location: { select: { name: true } },
      },
      orderBy: [
        { warehouse_root_id: 'asc' },
        { createdAt: 'asc' },
        { id: 'asc' },
      ],
    },
    superseded_by: {
      select: { id: true, sku: true },
    },
    vendorArticles: {
      where: { tenant_id: tenantId, last_cost: { not: null } },
      select: { vendor_id: true, last_cost: true, updatedAt: true },
    },
  } satisfies Prisma.CatalogItemInclude;
}

export interface AvailabilityCheckResult {
  sku: string;
  name: string;
  brand: string;
  original_sku?: string;
  suggested_sku?: string;
  quantity_on_hand: number;
  quantity_reserved: number;
  quantity_available: number;
  is_superseded: boolean;
}

export interface InventoryQueryParams {
  where?: Prisma.CatalogItemWhereInput;
  orderBy?: Prisma.CatalogItemOrderByWithRelationInput[];
  skip?: number;
  take?: number;
  page?: number | string;
  pageSize?: number | string;
  limit?: number | string;
  search?: string;
  location?: string;
  brand?: string;
  brandId?: number;
  /** Only parts whose brand the vendor supports. */
  vendorId?: string;
  /** Only parts whose brand the vendor does not support. */
  notVendorId?: string;
  /** Also deactivated parts without stock (AUT-3143). */
  includeInactive?: boolean;
  /** Only parts below their minimum stock at the active site. */
  belowMin?: boolean;
  /** Adds the end of the supersession chain to superseded parts (AUT-3369). */
  withSuccessors?: boolean;
  /** Resolved from `belowMin` before the filter is built. */
  belowMinIds?: string[];
  sortField?: string;
  sortDirection?: 'asc' | 'desc';
  cursor?: string;
  pagination?: 'cursor' | 'offset';
}

interface InventoryContext {
  tenantId: string;
  siteId: string;
}

const LOCATION_SUBTREE_MAX_DEPTH = 5;

/**
 * Matches a storage location by id or any ancestor within the depth cap
 * (warehouse -> zone -> bin). A single relational filter: no per-level queries.
 */
function buildLocationSubtreeFilter(
  locationId: string,
): Prisma.StorageLocationWhereInput[] {
  const filters: Prisma.StorageLocationWhereInput[] = [{ id: locationId }];
  let parentChain: Prisma.StorageLocationWhereInput = { id: locationId };
  for (let depth = 1; depth < LOCATION_SUBTREE_MAX_DEPTH; depth += 1) {
    parentChain = { parent: parentChain };
    filters.push(parentChain);
  }
  return filters;
}

/** Bins of the filtered warehouse subtree: one query per request, no per-row lookups. */
async function loadLocationScopeIds(
  client: {
    storageLocation: Pick<PrismaService['storageLocation'], 'findMany'>;
  },
  tenantId: string,
  siteId: string,
  location: string | undefined,
): Promise<ReadonlySet<string> | undefined> {
  if (!location) return undefined;
  const rows = await client.storageLocation.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      OR: buildLocationSubtreeFilter(location),
    },
    select: { id: true },
  });
  return new Set(rows.map((row) => row.id));
}

function buildLegacyInventoryWhere(
  tenantId: string,
  siteId: string,
  params: InventoryQueryParams,
  folded = false,
): Prisma.CatalogItemWhereInput {
  const where: Prisma.CatalogItemWhereInput = { tenant_id: tenantId };
  assertInventorySearchLength(params.search);
  const terms = splitSearchTerms(params.search ?? '');
  if (terms.length) {
    // Every word must match SKU, name or brand ("Mahle Oil" / "Oil Filter Mahle").
    // The SKU also matches on its separator-free form ("of1007" finds "OF-1007-MAH", AUT-1447).
    const termMatch = terms.map((term) => inventoryTermWhere(term, folded));
    // A scanned EAN or an OEM number matches the whole input instead of word by word.
    const codeMatch = catalogCodeWhere(params.search);
    if (codeMatch.length) where.OR = [{ AND: termMatch }, ...codeMatch];
    else where.AND = termMatch;
  }
  if (params.brand) {
    where.brand = { name: { equals: params.brand, mode: 'insensitive' } };
  }
  if (params.brandId) {
    where.brand_id = params.brandId;
  }
  if (params.vendorId || params.notVendorId) {
    where.brand = {
      ...(where.brand as object),
      vendors: {
        ...(params.vendorId
          ? { some: { id: params.vendorId, tenant_id: tenantId } }
          : {}),
        ...(params.notVendorId
          ? { none: { id: params.notVendorId, tenant_id: tenantId } }
          : {}),
      },
    };
  }
  if (params.location) {
    where.stocks = {
      some: {
        tenant_id: tenantId,
        location: {
          tenant_id: tenantId,
          site_id: siteId,
          type: {
            notIn: [
              LocationType.staging_tote,
              LocationType.in_transit,
              LocationType.blocked,
            ],
          },
          OR: buildLocationSubtreeFilter(params.location),
        },
      },
    };
  }
  return narrowInventoryWhere(tenantId, where, params);
}

/** The switches of the list: below minimum (AUT-3142) and deactivated parts (AUT-3143). */
function narrowInventoryWhere(
  tenantId: string,
  where: Prisma.CatalogItemWhereInput,
  params: InventoryQueryParams,
): Prisma.CatalogItemWhereInput {
  const narrowed = params.belowMinIds
    ? { ...where, id: { in: params.belowMinIds } }
    : where;
  return params.includeInactive
    ? narrowed
    : onlyVisibleCatalogItems(tenantId, narrowed);
}

/**
 * The list filter. Folded spellings ("groesser" for "größer") only count when the typed spelling finds nothing, so
 * literal hits are never mixed with or pushed down by them (AUT-3131).
 */
async function resolveInventoryWhere(
  client: {
    catalogItem: Pick<Prisma.TransactionClient['catalogItem'], 'findMany'>;
  },
  tenantId: string,
  siteId: string,
  params: InventoryQueryParams,
): Promise<Prisma.CatalogItemWhereInput> {
  const literal = buildLegacyInventoryWhere(tenantId, siteId, params);
  if (!params.search?.trim()) return literal;
  // `findMany`, because the cursor path's snapshot transaction offers no other read.
  const hits = await client.catalogItem.findMany({
    where: literal,
    select: { id: true },
    take: 1,
  });
  return hits.length
    ? literal
    : buildLegacyInventoryWhere(tenantId, siteId, params, true);
}

function inventoryListFilterContext(
  params: InventoryQueryParams,
): Record<string, unknown> {
  return {
    search: params.search?.trim() ?? '',
    location: params.location ?? '',
    brand: params.brand ?? '',
    brandId: params.brandId ?? null,
    vendorId: params.vendorId ?? '',
    notVendorId: params.notVendorId ?? '',
    includeInactive: params.includeInactive ?? false,
    belowMin: Boolean(params.belowMin),
  };
}

function parseInventoryCursorLimit(params: InventoryQueryParams): number {
  return resolveListLimit(params.pageSize ?? params.limit);
}

function resolveInventoryPagination(params: InventoryQueryParams): {
  skip: number;
  pageSize: number;
} {
  const page = parsePositiveListInt(params.page, 'page') ?? 1;
  const effectivePageSize = resolveListLimit(
    params.pageSize,
    LIST_DEFAULT_LIMIT,
  );
  const skip = (page - 1) * effectivePageSize;
  return { skip, pageSize: effectivePageSize };
}

@Injectable()
export class InventoryService {
  constructor(
    private prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly atpService: AtpService,
    private readonly scopeContext: ScopeContextSnapshotService,
  ) {}

  /**
   * Checks the availability of a part by SKU.
   * If the part is superseded, it recursively checks the stock for the superseding part.
   * @param sku The Manufacturer Part Number (MPN).
   */
  async checkAvailability(sku: string): Promise<AvailabilityCheckResult> {
    const context = await this.getInventoryContext();
    return await this.checkAvailabilityForSku(sku, context);
  }

  private async checkAvailabilityForSku(
    sku: string,
    context: InventoryContext,
  ): Promise<AvailabilityCheckResult> {
    // Same normalisation as REST sku-lookup (trim, case-insensitive via skuKey)
    const match = sku.trim()
      ? await findSkuHolder(this.prisma, context.tenantId, sku.trim())
      : null;
    const item = match
      ? await this.prisma.catalogItem.findFirst({
          where: { tenant_id: context.tenantId, id: match.id },
          include: buildCatalogItemInclude(context.tenantId, context.siteId),
        })
      : null;

    if (!item) {
      throw new NotFoundException(`Catalog item with SKU ${sku} not found`);
    }

    // If there is a superseding part, recursively check its availability
    if (item.superseded_by) {
      const suggestion = await this.checkAvailabilityForSku(
        item.superseded_by.sku,
        context,
      );
      return {
        ...suggestion,
        original_sku: sku,
        suggested_sku: item.superseded_by.sku,
        is_superseded: true,
      };
    }

    const totals = this.atpService.sumAtp(
      filterAtpStocks(item.stocks, context.siteId).map(toAtpStockInput),
      {
        operation: 'inventory_availability',
        tenantId: context.tenantId,
        siteId: context.siteId,
      },
    );

    return {
      sku: item.sku,
      name: item.name,
      brand: item.brand?.name || '',
      quantity_on_hand: totals.quantityOnHand.toNumber(),
      quantity_reserved: totals.quantityReserved.toNumber(),
      quantity_available: totals.quantityAvailable.toNumber(),
      is_superseded: false,
    };
  }

  /**
   * Finds items in the inventory with pagination, search, and filtering.
   * @param params Pagination, search, and filter options.
   */
  async findAll(params: InventoryQueryParams) {
    const context = await this.getInventoryContext();
    const [items, total] = await this.fetchInventoryWithParams(
      context.tenantId,
      context.siteId,
      params,
    );

    const resolvedPageSize = Number(
      params.take || params.pageSize || params.limit || 10,
    );
    const pageCount = Math.ceil(total / resolvedPageSize);
    const successors = params.withSuccessors
      ? await this.loadChainEnds(items, context)
      : new Map<string, CatalogItemWithStocksAndBrand>();
    const onOrder = await loadOnOrder(
      this.prisma,
      context.tenantId,
      context.siteId,
      [...items, ...successors.values()].map((item) => item.id),
    );
    const scopeIds = await loadLocationScopeIds(
      this.prisma,
      context.tenantId,
      context.siteId,
      params.location,
    );
    const toListItem = (item: CatalogItemWithStocksAndBrand) =>
      withOnOrder(
        transformInventoryListItem(
          item,
          this.atpService,
          context.siteId,
          scopeIds,
        ),
        onOrder,
      );
    const transformedItems = items.map((item) => {
      const end = successors.get(item.id);
      return end
        ? { ...toListItem(item), successor_item: toListItem(end) }
        : toListItem(item);
    });

    return {
      data: transformedItems,
      meta: {
        total,
        page:
          Number(params.page) ||
          Number(params.skip ?? 0) / (Number(params.take) || resolvedPageSize) +
            1,
        pageSize: resolvedPageSize,
        pageCount,
      },
    };
  }

  findAllWithCursor(params: InventoryQueryParams, scopeContextHeader?: string) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'InventoryController.findAll' },
      async ({ tx, tenantId, siteId, scopeContextDigest }) => {
        const { field, direction, config } = resolveInventoryCursorSort(
          params.sortField,
          params.sortDirection,
        );
        const limit = parseInventoryCursorLimit(params);
        const scopeIds = await loadLocationScopeIds(
          tx,
          tenantId,
          siteId,
          params.location,
        );
        const baseWhere = await resolveInventoryWhere(
          tx,
          tenantId,
          siteId,
          await this.withBelowMinimum(tx, tenantId, siteId, params),
        );
        const page = await fetchKeysetListPage(
          {
            endpoint: INVENTORY_CURSOR_ENDPOINT,
            tenantId,
            siteId,
            scopeContextDigest,
            filterHashInput: inventoryListFilterContext(params),
            sortField: field,
            sortDirection: direction,
            sortConfig: config,
            cursor: params.cursor,
            limit,
            baseWhere,
          },
          {
            findMany: (where, orderBy, take) =>
              tx.catalogItem.findMany({
                where,
                include: buildCatalogItemInclude(
                  tenantId,
                  siteId,
                  Boolean(params.notVendorId),
                ),
                orderBy,
                take,
              }),
            mapRow: (item) =>
              transformInventoryListItem(
                item,
                this.atpService,
                siteId,
                scopeIds,
              ),
            readSortValue: (item, prismaField) =>
              item[prismaField as keyof typeof item],
          },
        );
        const onOrder = await loadOnOrder(
          tx,
          tenantId,
          siteId,
          page.data.map((row) => row.id),
        );
        return {
          ...page,
          data: page.data.map((row) => withOnOrder(row, onOrder)),
        };
      },
    );
  }

  cappedListCount(params: InventoryQueryParams, scopeContextHeader?: string) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'InventoryController.cappedCount' },
      async ({ tx, tenantId, siteId }) =>
        cappedCatalogItemListCount(
          tx,
          await resolveInventoryWhere(
            tx,
            tenantId,
            siteId,
            await this.withBelowMinimum(tx, tenantId, siteId, params),
          ),
        ),
    );
  }

  private async fetchInventoryWithParams(
    tenantId: string,
    siteId: string,
    params: InventoryQueryParams,
  ): Promise<[CatalogItemWithStocksAndBrand[], number]> {
    const isQueryBuilder =
      Boolean(params) &&
      Boolean(params.where || params.orderBy || params.skip !== undefined);

    if (isQueryBuilder) {
      return Promise.all([
        this.prisma.catalogItem.findMany({
          where: {
            ...(params.where ?? {}),
            tenant_id: tenantId,
          },
          orderBy: withIdTieBreak(params.orderBy),
          skip: params.skip,
          take: params.take,
          include: buildCatalogItemInclude(tenantId, siteId),
        }),
        this.prisma.catalogItem.count({
          where: {
            ...(params.where ?? {}),
            tenant_id: tenantId,
          },
        }),
      ]);
    }

    const { skip, pageSize } = resolveInventoryPagination(params);
    const where = await resolveInventoryWhere(
      this.prisma,
      tenantId,
      siteId,
      await this.withBelowMinimum(this.prisma, tenantId, siteId, params),
    );

    return Promise.all([
      this.prisma.catalogItem.findMany({
        where,
        include: buildCatalogItemInclude(
          tenantId,
          siteId,
          Boolean(params.notVendorId),
        ),
        orderBy: withIdTieBreak(
          buildInventoryOrderBy(params.sortField, params.sortDirection),
        ),
        skip,
        take: pageSize,
      }),
      this.prisma.catalogItem.count({ where }),
    ]);
  }

  private async withBelowMinimum(
    db: Parameters<typeof findBelowMinimumItemIds>[0],
    tenantId: string,
    siteId: string,
    params: InventoryQueryParams,
  ): Promise<InventoryQueryParams> {
    if (!params.belowMin) return params;
    return {
      ...params,
      belowMinIds: await findBelowMinimumItemIds(db, this.atpService, {
        tenantId,
        siteId,
      }),
    };
  }

  private async getInventoryContext(): Promise<InventoryContext> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    return { tenantId, siteId };
  }

  async findOne(id: string) {
    const context = await this.getInventoryContext();
    const item = await this.prisma.catalogItem.findFirst({
      where: { id, tenant_id: context.tenantId },
      include: buildCatalogItemInclude(context.tenantId, context.siteId),
    });
    if (!item) {
      throw new NotFoundException(`Catalog item ${id} not found`);
    }
    const successor = item.superseded_by
      ? await this.resolveAvailableSuccessor(item, context)
      : null;
    const onOrder = await loadOnOrder(
      this.prisma,
      context.tenantId,
      context.siteId,
      [item.id],
    );
    const unitLocked = await hasUnitLockingActivity(
      this.prisma,
      context.tenantId,
      item.id,
    );
    return {
      ...withOnOrder(
        transformInventoryDetailItem(
          item,
          this.atpService,
          context.siteId,
          successor,
        ),
        onOrder,
      ),
      unit_locked: unitLocked,
    };
  }

  /**
   * Chain end per superseded part of a result page. A part without a usable end is left out, also when the end is
   * deactivated without stock, which search and pickers do not offer (AUT-3143).
   */
  private async loadChainEnds(
    items: CatalogItemWithStocksAndBrand[],
    context: InventoryContext,
  ) {
    const endIds = await findChainEndIds(
      this.prisma,
      context.tenantId,
      items,
      MAX_SUPERSESSION_HOPS,
    );
    if (!endIds.size) return new Map<string, CatalogItemWithStocksAndBrand>();
    const rows: CatalogItemWithStocksAndBrand[] =
      await this.prisma.catalogItem.findMany({
        where: {
          tenant_id: context.tenantId,
          id: { in: [...new Set(endIds.values())] },
        },
        include: buildCatalogItemInclude(context.tenantId, context.siteId),
      });
    const usable = new Map(
      rows
        .filter((row) => {
          const marks = deactivationMarks(row);
          return !marks.inactive || marks.discontinued;
        })
        .map((row) => [row.id, row]),
    );
    return new Map(
      [...endIds].flatMap(([startId, endId]) => {
        const end = usable.get(endId);
        return end ? [[startId, end]] : [];
      }),
    );
  }

  /** Walks the supersession chain (tenant-scoped, one row per hop, cycle-safe) to its end. */
  private async resolveAvailableSuccessor(
    start: CatalogItemWithStocksAndBrand,
    context: InventoryContext,
  ) {
    const seen = new Set<string>([start.id]);
    let current: CatalogItemWithStocksAndBrand = start;
    while (current.superseded_by && seen.size <= MAX_SUPERSESSION_HOPS) {
      const nextId: string = current.superseded_by.id;
      if (seen.has(nextId)) return null;
      seen.add(nextId);
      const next: CatalogItemWithStocksAndBrand | null =
        await this.prisma.catalogItem.findFirst({
          where: { id: nextId, tenant_id: context.tenantId },
          include: buildCatalogItemInclude(context.tenantId, context.siteId),
        });
      if (!next) return null;
      current = next;
    }
    if (current.superseded_by) return null;
    const totals = this.atpService.sumAtp(
      filterAtpStocks(current.stocks, context.siteId).map(toAtpStockInput),
      {
        operation: 'inventory_availability',
        tenantId: context.tenantId,
        siteId: context.siteId,
      },
    );
    return {
      id: current.id,
      sku: current.sku,
      quantity_available: totals.quantityAvailable.toNumber(),
    };
  }

  private async requireCatalogItem(id: string, tenantId: string) {
    const item = await this.prisma.catalogItem.findFirst({
      where: { id, tenant_id: tenantId },
      select: { id: true },
    });
    if (!item) {
      throw new NotFoundException(`Catalog item ${id} not found`);
    }
  }

  /** Stock per bin of the active site (bins with stock only): two queries, tenant- and site-scoped, no N+1. */
  async findStockByLocation(id: string) {
    const { tenantId, siteId } = await this.getInventoryContext();
    await this.requireCatalogItem(id, tenantId);
    const [stocks, lastMovements, holds] = await Promise.all([
      this.prisma.inventoryStock.findMany({
        where: {
          tenant_id: tenantId,
          site_id: siteId,
          catalog_item_id: id,
          quantity_on_hand: { not: 0 },
          location: {
            type: {
              notIn: [
                LocationType.staging_tote,
                LocationType.in_transit,
                LocationType.blocked,
              ],
            },
          },
        },
        include: { location: { select: { code: true, name: true } } },
        orderBy: { location: { code: 'asc' } },
      }),
      this.prisma.inventoryTransaction.groupBy({
        by: ['location_id'],
        where: { tenant_id: tenantId, site_id: siteId, item_id: id },
        _max: { createdAt: true },
      }),
      findTransferHolds(this.prisma, { tenantId, siteId, itemId: id }),
    ]);
    const lastByLocation = new Map(
      lastMovements.map((row) => [row.location_id, row._max.createdAt]),
    );
    return stocks.map((stock) => ({
      location_id: stock.location_id,
      location_code: stock.location.code,
      location_name: stock.location.name,
      quantity_on_hand: stock.quantity_on_hand.toNumber(),
      quantity_reserved: stock.quantity_reserved.toNumber(),
      last_movement_at:
        lastByLocation.get(stock.location_id)?.toISOString() ?? null,
      transfer_reservations: holds.get(stock.location_id) ?? [],
    }));
  }

  /** Stock of one item at the other sites of the same company (display only, tenant-scoped, sums only). */
  async findStockAtOtherSites(id: string) {
    const { tenantId, siteId } = await this.getInventoryContext();
    await this.requireCatalogItem(id, tenantId);
    return findStockAtOtherCompanySites(this.prisma, this.atpService, {
      tenantId,
      activeSiteId: siteId,
      itemId: id,
    });
  }

  /** Available stock of the given items at one active site of the tenant (display only, tenant-scoped). */
  async findStockAtSite(siteId: string, itemIds: string[]) {
    const tenantId = await this.tenantContext.getTenantId();
    const scope = { tenantId, siteId, itemIds };
    const rows = await findStockAtSite(this.prisma, this.atpService, scope);
    return withSalesHolds(this.prisma, scope, rows);
  }

  async createItem(
    data: ItemNumbersInput & {
      sku: string;
      name: string;
      cost_price: number;
      retail_price: number;
      unit?: string;
      brandId?: number;
      revenue_group_id?: number;
      confirm_similar_sku?: boolean;
      is_exchange_part?: boolean;
      core_charge_net?: number | null;
      is_starter_battery?: boolean;
    } & StockLevelInput,
    tx?: Prisma.TransactionClient,
  ): Promise<ReturnType<typeof toCatalogItemResponseDto>> {
    const numbers = normalizeItemNumbers(data);
    // The EAN and successor checks hold a lock until the row is written.
    if (!tx && (needsItemNumberChecks(numbers) || hasStockLevelInput(data))) {
      return await this.prisma.$transaction((client) =>
        this.createItem(data, client),
      );
    }
    const unit = assertInventoryUnit(data.unit ?? 'pcs');
    const db = tx ?? this.prisma;
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertCreateReferences(db, tenantId, data);

    const revenueGroupId = await resolveRevenueGroupId(
      db,
      tenantId,
      data.revenue_group_id,
    );
    const sku = data.sku.trim();
    await this.assertSkuFree(db, tenantId, sku);
    await this.assertNoSimilarSku(db, tenantId, sku, data);
    if (tx) await assertItemNumbersAllowed(tx, tenantId, null, numbers);

    try {
      const catalogItem = await db.catalogItem.create({
        data: {
          tenant_id: tenantId,
          sku,
          name: data.name,
          cost_price: data.cost_price,
          retail_price: data.retail_price,
          unit,
          brand_id: data.brandId,
          revenue_group_id: revenueGroupId,
          is_exchange_part: data.is_exchange_part,
          core_charge_net: data.core_charge_net,
          is_starter_battery: data.is_starter_battery,
          ...itemNumbersData(numbers),
        },
      });
      await this.writeNewStockLevel(db, tenantId, catalogItem.id, data, unit);
      return toCatalogItemResponseDto(catalogItem);
    } catch (error: unknown) {
      // A concurrent create can slip past the pre-check; report it the same way.
      if (isUniqueViolation(error)) {
        throw this.skuExistsError(
          sku,
          (await findSkuConflict(this.prisma, tenantId, sku))?.id ?? null,
        );
      }
      throw error;
    }
  }

  private async writeNewStockLevel(
    db: Pick<Prisma.TransactionClient, 'catalogItemStockLevel'>,
    tenantId: string,
    itemId: string,
    input: StockLevelInput,
    unit: string,
  ): Promise<void> {
    if (!hasStockLevelInput(input)) return;
    const siteId = await this.siteContext.getSiteId();
    await writeStockLevel(db, { tenantId, siteId, itemId }, input, {
      unit,
      deactivated_at: null,
    });
  }

  /** Brand and revenue group of a new item must belong to the tenant; the group must be active. */
  private async assertCreateReferences(
    db: Pick<Prisma.TransactionClient, 'brand' | 'revenueGroup'>,
    tenantId: string,
    data: { brandId?: number; revenue_group_id?: number },
  ): Promise<void> {
    if (data.brandId) {
      const brand = await db.brand.findFirst({
        where: { id: data.brandId, tenant_id: tenantId },
      });
      if (!brand) {
        throw new BadRequestException(
          `Brand with ID ${data.brandId} does not exist`,
        );
      }
    }

    if (data.revenue_group_id) {
      const revenueGroup = await db.revenueGroup.findFirst({
        where: {
          id: data.revenue_group_id,
          tenant_id: tenantId,
          is_active: true,
        },
      });
      if (!revenueGroup) {
        throw new BadRequestException(
          `Revenue group with ID ${data.revenue_group_id} not found or belongs to another tenant`,
        );
      }
    }
  }

  /** The item that already holds this part number in the tenant (trimmed, case-insensitive, as the unique index), or null. */
  async findBySku(
    sku: string,
  ): Promise<{ id: string; inactive: boolean } | null> {
    const tenantId = await this.tenantContext.getTenantId();
    const trimmed = sku.trim();
    const holder = trimmed
      ? await findSkuHolder(this.prisma, tenantId, trimmed)
      : null;
    if (!holder) return null;
    const item = await this.prisma.catalogItem.findFirst({
      where: { id: holder.id, tenant_id: tenantId },
      select: { deactivated_at: true },
    });
    return { id: holder.id, inactive: Boolean(item?.deactivated_at) };
  }

  /**
   * Parts with a number that differs only in separators (AUT-3130), with the stock of the active
   * site, for the create dialog's hint.
   */
  async findSimilarBySku(sku: string) {
    const { tenantId, siteId } = await this.getInventoryContext();
    const items = await findSimilarSkuItems(this.prisma, tenantId, sku);
    if (items.length === 0) return [];
    const stock = await findStockAtSite(this.prisma, this.atpService, {
      tenantId,
      siteId,
      itemIds: items.map((item) => item.id),
    });
    return items.map((item, index) => ({
      itemId: item.id,
      sku: item.sku,
      brandId: item.brand_id,
      unit: item.unit,
      quantityAvailable: stock[index].quantity_available,
    }));
  }

  /** The same brand needs an explicit confirmation; other brands may share a number. */
  private async assertNoSimilarSku(
    db: Pick<Prisma.TransactionClient, 'catalogItem'>,
    tenantId: string,
    sku: string,
    data: { brandId?: number; confirm_similar_sku?: boolean },
  ): Promise<void> {
    if (data.confirm_similar_sku) return;
    const [similar] = await findSimilarSkuItems(
      db,
      tenantId,
      sku,
      data.brandId ?? null,
    );
    if (!similar) return;
    throw new ConflictException({
      code: 'INVENTORY_ITEM_SKU_SIMILAR',
      message: `A similar item exists: ${similar.sku}.`,
      sku: similar.sku,
      itemId: similar.id,
    });
  }

  private async assertSkuFree(
    db: Pick<Prisma.TransactionClient, 'catalogItem'>,
    tenantId: string,
    sku: string,
  ): Promise<void> {
    const existing = await findSkuConflict(db, tenantId, sku);
    if (existing) throw this.skuExistsError(sku, existing.id);
  }

  /** `itemId` is null when the unique index fired but the holder lookup (capped candidates) did not find it. */
  private skuExistsError(sku: string, itemId: string | null) {
    return new ConflictException({
      code: 'INVENTORY_ITEM_SKU_EXISTS',
      message: `An item with SKU ${sku} already exists.`,
      sku,
      itemId,
    });
  }
}
