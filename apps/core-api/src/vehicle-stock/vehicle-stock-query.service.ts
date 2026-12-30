import {
  actorLabel,
  resolveAuditActors,
} from '../audit/audit-actor.resolver.js';
import { withStockPickerl } from './vehicle-stock-pickerl.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  VehicleAcquisitionKind,
  VehicleInventoryRole,
  VehicleNoticeStatus,
  VehicleNoticeType,
  VehicleSaleStatus,
  VehicleStockStatus,
} from '@prisma/client';
import { omitIntakeSnapshot } from '../common/omit-intake-snapshot.js';
import { ScopeContextSnapshotService } from '../auth/scope-context/scope-context-snapshot.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { lockSitesAndAssertActive } from '../site/document-retarget.helpers.js';
import { QueryBuilder } from '../common/utils/query-builder.js';
import {
  cappedVehicleListCount,
  fetchKeysetListPage,
  GLOBAL_LIST_LIMIT_MAX,
  listCursorStockFilterRequiredException,
  LIST_DEFAULT_LIMIT,
  resolveListLimit,
  VEHICLE_STOCK_LIST_LIMIT_MAX,
} from '../common/list-cursor/index.js';
import {
  resolveVehicleStockCursorSort,
  reverseSortDirection,
  VEHICLE_STOCK_CURSOR_ENDPOINT,
} from './vehicle-stock-list-cursor.js';
import { stripVehicleIdentityResolutionState } from '../vehicle/vehicle-identity.util.js';
import { omitKaufvertragArchiveInternals } from './kaufvertrag/kaufvertrag-sale-response.js';
import {
  assertVehicleRegulatoryFields,
  normalizeVehicleRegulatoryFields,
} from '../vehicle/vehicle-regulatory.validation.js';
import { costBasisOfCurrentCycle } from './vehicle-cost.js';
import { assertTenantCustomerExists } from './vehicle-stock-ref.validator.js';
import { AuditService } from '../audit/audit.service.js';
import { findAuditActorId } from './vehicle-sale.audit.js';
import {
  RESERVATION_AUDIT_ENTITY,
  RESERVATION_EXPIRED_FILTER,
  customerDisplayName,
  expectedReservationWhere,
  expiredReservationWhere,
  mapReservationHistory,
  assertReservationUntilNotPast,
  reservationHistoryCustomerIds,
  reservationAuditParams,
  reservationChangedError,
  reservationColumns,
  reservationEvent,
  reservationMatches,
  reservationSnapshot,
  type ExpectedReservation,
} from './vehicle-reservation.js';
import { findSoldSale } from './vehicle-sold-sale.js';
import {
  openSaleDraftsSelect,
  SALE_DRAFT_FILTER,
} from './vehicle-sale-open-drafts.js';
import {
  loadStockDraftSearchValues,
  loadStockSearchValues,
  stockDraftSearchWhere,
  stockDraftWhere,
  stockVehicleSearchWhere,
  type StockSearchValues,
} from './vehicle-stock-search.js';
import {
  findHeldDeposit,
  heldDepositFields,
  lockForDeposit,
  siteUsesAcpRegister,
  syncPatchDeposit,
  type DepositResolution,
} from './vehicle-deposit.js';
import type { PatchVehicleStockDto } from './dto/patch-vehicle-stock.dto.js';
import { syncVehicleListingContentHashWhenStockCycleExists } from '../vehicle/listing/vehicle-listing-hash-sync.js';
import { viennaIsoDay } from './gewaehrleistung/gewaehrleistung-status.js';
import { toGewaehrleistungReadFields } from './vehicle-sale.warranty.js';
import { ACTIVE_LOANER_BOOKING_STATUSES } from '../loaner-vehicles/loaner.constants.js';
import { withIdTieBreak } from '../common/utils/stable-order-by.js';
import {
  applyDraftListFilters,
  applyVehicleListFilters,
  LISTING_PRICE_SORT,
  listFilterContext,
  priceSortedIds,
  type VehicleReader,
  type VehicleStockListFilterParams,
} from './vehicle-stock-list-filters.js';

const STOCK_SORT_WHITELIST = [
  'make',
  'model',
  'year',
  'vin',
  'plate',
  'color',
  'stock_status',
  'mileage',
  'stock_received_at',
  'updatedAt',
];
const DRAFT_SORT_WHITELIST = STOCK_SORT_WHITELIST.filter(
  (field) => field !== 'stock_status' && field !== 'stock_received_at',
);
const STOCK_STATUS_VALUES = new Set<string>(Object.values(VehicleStockStatus));
/** List-only filter value: unfinished purchase drafts (no vehicle yet); never a stored vehicle status. */
export const PURCHASE_DRAFT_FILTER = 'PURCHASE_DRAFT';
export const DEALER_INVENTORY_ROLES: readonly VehicleInventoryRole[] = [
  VehicleInventoryRole.USED,
  VehicleInventoryRole.NEW,
  VehicleInventoryRole.DEMO,
];
const DEFAULT_ORDER_BY = { updatedAt: 'desc' } as const;

const RESERVED_CUSTOMER_SELECT = {
  id: true,
  first_name: true,
  last_name: true,
  company_name: true,
  type: true,
} as const;

const RESERVED_BY_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
} as const;

const VEHICLE_LIST_INCLUDE = {
  reserved_for_customer: {
    select: RESERVED_CUSTOMER_SELECT,
  },
  reserved_by: { select: RESERVED_BY_SELECT },
  location: true,
  // Newest listing of the vehicle: its gross price is the asking price shown in the list.
  listings: {
    select: { price_gross_eur: true },
    orderBy: { createdAt: 'desc' },
    take: 1,
  },
  // Cover photo: the list shows it as a small thumbnail.
  media: { where: { is_cover: true }, select: { id: true }, take: 1 },
  // AUT-4603: an open finding of the arrival check: the car is not deliverable.
  arrivalChecks: {
    where: { has_findings: true, cleared_at: null },
    select: { id: true },
    take: 1,
  },
  // Open campaigns and recalls: the list flags vehicles that must not be handed over yet.
  _count: {
    select: {
      notices: {
        where: {
          status: VehicleNoticeStatus.OPEN,
          type: {
            in: [
              VehicleNoticeType.CAMPAIGN,
              VehicleNoticeType.RECALL,
            ] as VehicleNoticeType[],
          },
        },
      },
    },
  },
} as const;

/** The list row also names the car's newest open sale draft (AUT-3581). */
function stockListInclude(tenantId: string, siteId: string) {
  return {
    ...VEHICLE_LIST_INCLUDE,
    sales: { ...openSaleDraftsSelect(tenantId, siteId), take: 1 },
  } as const;
}

function isVehicleStockStatus(value: string): value is VehicleStockStatus {
  return STOCK_STATUS_VALUES.has(value);
}

function parseStockStatus(value?: string): VehicleStockStatus | undefined {
  if (!value || value === PURCHASE_DRAFT_FILTER) return undefined;
  if (value === RESERVATION_EXPIRED_FILTER) return VehicleStockStatus.RESERVED;
  if (value === SALE_DRAFT_FILTER) return undefined;
  if (!isVehicleStockStatus(value)) {
    throw new BadRequestException({
      code: 'VEHICLE_STOCK_STATUS_INVALID',
      message: 'Invalid stock_status',
    });
  }
  return value;
}

/** Drafts are not stock: only the explicit draft filter lists them (AUT-1694). */
function isDraftFilter(value?: string): boolean {
  return value === PURCHASE_DRAFT_FILTER;
}

function concatPageWindow(
  firstCount: number,
  page: number,
  limit: number,
): {
  first: { skip: number; take: number };
  second: { skip: number; take: number };
} {
  const start = (page - 1) * limit;
  const end = start + limit;
  const firstStart = Math.min(start, firstCount);
  const firstEnd = Math.min(end, firstCount);
  return {
    first: { skip: firstStart, take: Math.max(0, firstEnd - firstStart) },
    second: {
      skip: Math.max(0, start - firstCount),
      take: Math.max(0, end - Math.max(start, firstCount)),
    },
  };
}

function parsePagination(params: { page?: number; limit?: number }) {
  const page = params.page && params.page > 0 ? params.page : 1;
  const limit = Math.min(
    params.limit && params.limit > 0 ? params.limit : LIST_DEFAULT_LIMIT,
    GLOBAL_LIST_LIMIT_MAX,
  );
  return { page, limit };
}

function parseVehicleStockCursorLimit(limit?: number): number {
  return resolveListLimit(
    limit,
    LIST_DEFAULT_LIMIT,
    VEHICLE_STOCK_LIST_LIMIT_MAX,
  );
}

type VehicleStockFilterQuery = VehicleStockListFilterParams & {
  search?: string;
  stock_status?: string;
};

function vehicleStockListFilterContext(
  params: VehicleStockFilterQuery,
): Record<string, unknown> {
  return {
    search: params.search?.trim() ?? '',
    stock_status: params.stock_status ?? '',
    ...listFilterContext(params),
  };
}

function readVehicleSortValue(
  vehicle: Record<string, unknown>,
  prismaField: string,
): unknown {
  return vehicle[prismaField];
}

function buildPaginationMeta(total: number, page: number, limit: number) {
  const totalPages = Math.ceil(total / limit);
  return {
    total,
    page,
    limit,
    pageSize: limit,
    totalPages,
    pageCount: totalPages,
  };
}

function buildListOrderBy(sortField?: string, sortDirection?: 'asc' | 'desc') {
  const direction = sortDirection ?? 'asc';
  const sorting = sortField ? [{ field: sortField, direction }] : [];
  // "Standtage" sorts by the receipt date, reversed: most days first is the oldest date first.
  const standingOrderBy: Prisma.VehicleOrderByWithRelationInput[] = [
    {
      stock_received_at: {
        sort: reverseSortDirection(direction),
        nulls: 'last',
      },
    },
  ];
  return {
    vehicleOrderBy: withIdTieBreak(
      sortField === 'stock_days'
        ? standingOrderBy
        : ((QueryBuilder.buildOrderBy(sorting, STOCK_SORT_WHITELIST) ?? [
            DEFAULT_ORDER_BY,
          ]) as Prisma.VehicleOrderByWithRelationInput[]),
    ),
    draftOrderBy: withIdTieBreak(
      (QueryBuilder.buildOrderBy(sorting, DRAFT_SORT_WHITELIST) ?? [
        DEFAULT_ORDER_BY,
      ]) as Prisma.VehiclePurchaseOrderByWithRelationInput[],
    ),
  };
}

export function buildVehicleListWhere(
  tenantId: string,
  siteId: string,
  stockStatus?: VehicleStockStatus,
  search?: string,
  listFilter?: string,
  searchValues: StockSearchValues = [],
): {
  vehicleWhere: Prisma.VehicleWhereInput;
  draftWhere: Prisma.VehiclePurchaseWhereInput;
} {
  const vehicleWhere: Prisma.VehicleWhereInput = {
    tenant_id: tenantId,
    site_id: siteId,
    location: { site_id: siteId },
    inventory_role: { in: [...DEALER_INVENTORY_ROLES] },
    ...(stockStatus ? { stock_status: stockStatus } : {}),
    ...(listFilter === RESERVATION_EXPIRED_FILTER
      ? expiredReservationWhere()
      : {}),
    ...(listFilter === SALE_DRAFT_FILTER
      ? {
          sales: {
            some: {
              tenant_id: tenantId,
              site_id: siteId,
              status: VehicleSaleStatus.DRAFT,
            },
          },
        }
      : {}),
    ...stockVehicleSearchWhere(search, searchValues),
  };
  const draftWhere: Prisma.VehiclePurchaseWhereInput = {
    ...stockDraftWhere(tenantId, siteId),
    ...stockDraftSearchWhere(search, searchValues),
  };
  return { vehicleWhere, draftWhere };
}

function vehicleStockCursorWhere(
  db: VehicleReader,
  params: VehicleStockFilterQuery,
  tenantId: string,
  siteId: string,
  searchValues: StockSearchValues,
) {
  const stockStatus = parseStockStatus(params.stock_status);
  if (isDraftFilter(params.stock_status)) {
    throw listCursorStockFilterRequiredException();
  }
  const { vehicleWhere } = buildVehicleListWhere(
    tenantId,
    siteId,
    stockStatus,
    params.search,
    params.stock_status,
    searchValues,
  );
  return applyVehicleListFilters(db, vehicleWhere, params);
}

export function mapDraftVehiclePurchase(
  purchase: Prisma.VehiclePurchaseGetPayload<object>,
) {
  return {
    id: purchase.id,
    draft_purchase_id: purchase.id,
    purchase_number: purchase.purchase_number,
    created_at: purchase.createdAt,
    make: purchase.make,
    model: purchase.model,
    year: purchase.year,
    vin: purchase.vin,
    plate: purchase.plate,
    color: purchase.color,
    stock_status: PURCHASE_DRAFT_FILTER,
    inventory_role: purchase.inventory_role,
    mileage: purchase.mileage,
    location: null,
    reserved_for_customer: null,
    stock_received_at: null,
    listing_price_gross_eur: null,
    open_notice_count: 0,
    updatedAt: purchase.updatedAt,
    ...tradeInPendingFlag(purchase.acquisition_kind),
  };
}

/** Only true is sent: the list names these rows "trade-in to book in" and offers no delete (AUT-3586). */
function tradeInPendingFlag(kind: VehicleAcquisitionKind) {
  return kind === VehicleAcquisitionKind.TRADE_IN
    ? { trade_in_pending: true }
    : {};
}

/** Only true is sent: a car without open findings carries no flag. */
function notDeliverableFlag(openChecks: readonly unknown[] | undefined) {
  return openChecks?.length ? { not_deliverable: true } : {};
}

function openSaleDraft(
  sales: Prisma.VehicleGetPayload<{
    include: ReturnType<typeof stockListInclude>;
  }>['sales'],
) {
  const draft = sales?.[0];
  if (!draft) return {};
  return {
    open_sale: {
      id: draft.id,
      sale_number: draft.sale_number,
      customer_name: customerDisplayName(draft.customer),
    },
  };
}

export function mapStockVehicle(
  vehicle: Prisma.VehicleGetPayload<{
    include: ReturnType<typeof stockListInclude>;
  }>,
) {
  const { _count, listings, media, arrivalChecks, sales, ...row } = vehicle;
  return {
    ...openSaleDraft(sales),
    ...stripVehicleIdentityResolutionState(row),
    listing_price_gross_eur: listings[0]?.price_gross_eur ?? null,
    draft_purchase_id: null,
    purchase_number: null,
    created_at: null,
    open_notice_count: _count.notices,
    cover_photo_id: media[0]?.id ?? null,
    ...notDeliverableFlag(arrivalChecks),
  };
}

export function validatePatchTransitions(
  vehicle: {
    inventory_role: VehicleInventoryRole;
    stock_status: VehicleStockStatus | null;
  } | null,
  vehicleId: string,
): asserts vehicle is {
  inventory_role: VehicleInventoryRole;
  stock_status: VehicleStockStatus | null;
} {
  if (!vehicle) {
    throw new NotFoundException({
      code: 'VEHICLE_NOT_FOUND',
      message: `Vehicle ${vehicleId} not found`,
    });
  }
  if (!DEALER_INVENTORY_ROLES.includes(vehicle.inventory_role)) {
    throw new ConflictException({
      code: 'VEHICLE_NOT_DEALER_STOCK',
      message: 'Only dealer stock vehicles can be patched here',
    });
  }
}

function validateLotInput(dto: PatchVehicleStockDto): void {
  if (dto.location_id === null) {
    throw new UnprocessableEntityException({
      code: 'VEHICLE_PARKING_LOT_MISSING',
      message: 'A parked dealer vehicle must have a vehicle lot',
    });
  }
}

function applyReservationUpdate(
  where: Prisma.VehicleWhereInput,
  data: Prisma.VehicleUncheckedUpdateManyInput,
  currentStatus: VehicleStockStatus | null,
  reservedCustomerId?: string | null,
  expected: ExpectedReservation = {},
): void {
  if (reservedCustomerId !== undefined) {
    Object.assign(where, expectedReservationWhere(expected));
  }
  if (reservedCustomerId === null) {
    data.reserved_for_customer_id = null;
    if (currentStatus === VehicleStockStatus.RESERVED) {
      data.stock_status = VehicleStockStatus.IN_STOCK;
      where.stock_status = VehicleStockStatus.RESERVED;
    }
  } else if (reservedCustomerId) {
    data.reserved_for_customer_id = reservedCustomerId;
    data.stock_status = VehicleStockStatus.RESERVED;
    where.stock_status = {
      in: [VehicleStockStatus.IN_STOCK, VehicleStockStatus.RESERVED],
    };
  }
}

export function buildPatchUpdateData(
  vehicleId: string,
  tenantId: string,
  vehicle: { stock_status: VehicleStockStatus | null },
  dto: PatchVehicleStockDto,
  isLocationChange = false,
  siteId?: string,
  destinationLocationId?: string,
): {
  where: Prisma.VehicleWhereInput;
  data: Prisma.VehicleUncheckedUpdateManyInput;
} {
  const data: Prisma.VehicleUncheckedUpdateManyInput = {
    site_id: isLocationChange ? siteId : undefined,
    location_id: destinationLocationId,
    mileage: dto.mileage,
    color: dto.color,
    key_number: dto.key_number,
    registration_certificate_no: dto.registration_certificate_no,
    ...(dto.first_registration_date !== undefined
      ? { first_registration_date: dto.first_registration_date }
      : {}),
    ...(dto.co2_wltp_g_km !== undefined
      ? { co2_wltp_g_km: dto.co2_wltp_g_km }
      : {}),
    ...(dto.co2_nedc_g_km !== undefined
      ? { co2_nedc_g_km: dto.co2_nedc_g_km }
      : {}),
    ...(dto.typenschein_no !== undefined
      ? { typenschein_no: dto.typenschein_no }
      : {}),
    ...(dto.nova_class !== undefined ? { nova_class: dto.nova_class } : {}),
    ...(dto.emission_class !== undefined
      ? { emission_class: dto.emission_class }
      : {}),
  };

  const where: Prisma.VehicleWhereInput = {
    id: vehicleId,
    tenant_id: tenantId,
    inventory_role: { in: [...DEALER_INVENTORY_ROLES] },
  };

  applyReservationUpdate(
    where,
    data,
    vehicle.stock_status,
    dto.reserved_for_customer_id,
    dto,
  );

  return { where, data };
}

@Injectable()
export class VehicleStockQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly scopeContext: ScopeContextSnapshotService,
    private readonly auditService: AuditService,
  ) {}

  async list(
    params: VehicleStockListFilterParams & {
      search?: string;
      stock_status?: string;
      page?: number;
      limit?: number;
      sortField?: string;
      sortDirection?: 'asc' | 'desc';
    },
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const { page, limit } = parsePagination(params);
    const stockStatus = parseStockStatus(params.stock_status);
    const includeDrafts = isDraftFilter(params.stock_status);
    const { vehicleOrderBy, draftOrderBy } = buildListOrderBy(
      params.sortField,
      params.sortDirection,
    );
    const base = buildVehicleListWhere(
      tenantId,
      siteId,
      stockStatus,
      params.search,
      params.stock_status,
      // Only one of the two lists is read, so its own stored names are compared.
      includeDrafts
        ? await loadStockDraftSearchValues(
            this.prisma,
            params.search,
            tenantId,
            siteId,
          )
        : await this.searchValues(this.prisma, params.search, tenantId, siteId),
    );
    const vehicleWhere = await applyVehicleListFilters(
      this.prisma,
      base.vehicleWhere,
      params,
    );
    const draftWhere = includeDrafts
      ? await applyDraftListFilters(this.prisma, base.draftWhere, params, {
          tenantId,
          siteId,
        })
      : base.draftWhere;

    const [vehicleTotal, draftTotal] = await Promise.all([
      includeDrafts ? 0 : this.prisma.vehicle.count({ where: vehicleWhere }),
      this.countDrafts(includeDrafts, draftWhere),
    ]);
    const total = vehicleTotal + draftTotal;
    const window = concatPageWindow(draftTotal, page, limit);

    const [drafts, vehicles] = await Promise.all([
      this.fetchDrafts(includeDrafts, window.first, draftWhere, draftOrderBy),
      includeDrafts
        ? []
        : params.sortField === LISTING_PRICE_SORT
          ? this.fetchByPrice(
              window.second,
              vehicleWhere,
              params.sortDirection ?? 'asc',
              stockListInclude(tenantId, siteId),
            )
          : this.fetchStockVehicles(
              window.second,
              vehicleWhere,
              vehicleOrderBy,
              stockListInclude(tenantId, siteId),
            ),
    ]);

    return {
      data: [
        ...drafts.map(mapDraftVehiclePurchase),
        ...vehicles.map(mapStockVehicle),
      ],
      meta: buildPaginationMeta(total, page, limit),
    };
  }

  listWithCursor(
    params: VehicleStockListFilterParams & {
      search?: string;
      stock_status?: string;
      limit?: number;
      sortField?: string;
      sortDirection?: 'asc' | 'desc';
      cursor?: string;
    },
    scopeContextHeader?: string,
  ) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'VehicleStockController.list' },
      async ({ tx, tenantId, siteId, scopeContextDigest }) => {
        const baseWhere = await vehicleStockCursorWhere(
          tx,
          params,
          tenantId,
          siteId,
          await this.searchValues(tx, params.search, tenantId, siteId),
        );
        const { field, direction, config } = resolveVehicleStockCursorSort(
          params.sortField,
          params.sortDirection,
        );
        const limit = parseVehicleStockCursorLimit(params.limit);
        return fetchKeysetListPage(
          {
            endpoint: VEHICLE_STOCK_CURSOR_ENDPOINT,
            tenantId,
            siteId,
            scopeContextDigest,
            filterHashInput: vehicleStockListFilterContext(params),
            sortField: field,
            sortDirection: direction,
            sortConfig: config,
            cursor: params.cursor,
            limit,
            baseWhere,
          },
          {
            findMany: (where, orderBy, take) =>
              tx.vehicle.findMany({
                where,
                include: stockListInclude(tenantId, siteId),
                orderBy,
                take,
              }),
            mapRow: mapStockVehicle,
            readSortValue: readVehicleSortValue,
          },
        );
      },
    );
  }

  cappedListCount(
    params: VehicleStockFilterQuery,
    scopeContextHeader?: string,
  ) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'VehicleStockController.cappedCount' },
      async ({ tx, tenantId, siteId }) =>
        cappedVehicleListCount(
          tx,
          await vehicleStockCursorWhere(
            tx,
            params,
            tenantId,
            siteId,
            await this.searchValues(tx, params.search, tenantId, siteId),
          ),
        ),
    );
  }

  private searchValues(
    db: { vehicle: Pick<Prisma.TransactionClient['vehicle'], 'findMany'> },
    search: string | undefined,
    tenantId: string,
    siteId: string,
  ) {
    return loadStockSearchValues(db, search, {
      tenant_id: tenantId,
      site_id: siteId,
      inventory_role: { in: [...DEALER_INVENTORY_ROLES] },
    });
  }

  private async countDrafts(
    includeDrafts: boolean,
    siteScopedWhere: Prisma.VehiclePurchaseWhereInput,
  ): Promise<number> {
    if (!includeDrafts) return 0;
    return this.prisma.vehiclePurchase.count({ where: siteScopedWhere });
  }

  private async fetchDrafts(
    includeDrafts: boolean,
    window: { skip: number; take: number },
    siteScopedWhere: Prisma.VehiclePurchaseWhereInput,
    orderBy: Prisma.VehiclePurchaseOrderByWithRelationInput[],
  ) {
    if (!includeDrafts || window.take <= 0) return [];
    return this.prisma.vehiclePurchase.findMany({
      where: siteScopedWhere,
      orderBy,
      skip: window.skip,
      take: window.take,
    });
  }

  private async fetchByPrice(
    window: { skip: number; take: number },
    where: Prisma.VehicleWhereInput,
    direction: 'asc' | 'desc',
    include: ReturnType<typeof stockListInclude>,
  ) {
    if (window.take <= 0) return [];
    const ids = await priceSortedIds(this.prisma, where, direction, window);
    const vehicles = await this.prisma.vehicle.findMany({
      where: { AND: [where, { id: { in: ids } }] },
      include,
    });
    const byId = new Map(vehicles.map((vehicle) => [vehicle.id, vehicle]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  private async fetchStockVehicles(
    window: { skip: number; take: number },
    where: Prisma.VehicleWhereInput,
    orderBy: Prisma.VehicleOrderByWithRelationInput[],
    include: ReturnType<typeof stockListInclude>,
  ) {
    if (window.take <= 0) return [];
    return this.prisma.vehicle.findMany({
      where,
      include,
      orderBy,
      skip: window.skip,
      take: window.take,
    });
  }

  async detail(vehicleId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const vehicle = await this.prisma.vehicle.findFirst({
      where: {
        id: vehicleId,
        tenant_id: tenantId,
        location: { site_id: siteId },
      },
      include: {
        reserved_for_customer: {
          select: RESERVED_CUSTOMER_SELECT,
        },
        reserved_by: { select: RESERVED_BY_SELECT },
        location: true,
        purchases: {
          orderBy: { createdAt: 'desc' },
          include: {
            vendor: { select: { id: true, name: true } },
            customer: { select: RESERVED_CUSTOMER_SELECT },
          },
        },
        sales: {
          where: { tenant_id: tenantId, site_id: siteId },
          orderBy: { createdAt: 'desc' },
          include: {
            customer: {
              select: {
                first_name: true,
                last_name: true,
                company_name: true,
              },
            },
          },
        },
        ledger_entries: { orderBy: { createdAt: 'asc' } },
        workshop_orders: {
          where: { site_id: siteId, purpose: 'STOCK_PREP' },
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
        arrivalChecks: VEHICLE_LIST_INCLUDE.arrivalChecks,
        inspection_records: { where: { tenant_id: tenantId } },
      },
    });
    if (!vehicle) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        message: `Vehicle ${vehicleId} not found`,
      });
    }
    // Open loans of the car (out now or reserved), so the sale can name them first (AUT-3982).
    const loanerBookings = await this.prisma.loanerBooking.findMany({
      where: {
        tenant_id: tenantId,
        loaner_vehicle: { vehicle_id: vehicleId },
        status: { in: [...ACTIVE_LOANER_BOOKING_STATUSES] },
      },
      orderBy: { planned_from: 'asc' },
      select: {
        id: true,
        status: true,
        planned_from: true,
        planned_to: true,
        customer: { select: RESERVED_CUSTOMER_SELECT },
      },
    });
    const reservationHistory = await this.prisma.auditLog.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: RESERVATION_AUDIT_ENTITY,
        entity_id: vehicleId,
      },
      orderBy: { occurred_at: 'desc' },
      take: 20,
      select: {
        id: true,
        occurred_at: true,
        actor_user_id: true,
        before: true,
        after: true,
        diff: true,
      },
    });
    const heldDeposit = await findHeldDeposit(this.prisma, tenantId, vehicleId);
    const customerIds = reservationHistoryCustomerIds(reservationHistory);
    const customers = customerIds.length
      ? await this.prisma.customer.findMany({
          where: { tenant_id: tenantId, id: { in: customerIds } },
          select: {
            id: true,
            first_name: true,
            last_name: true,
            company_name: true,
          },
        })
      : [];
    const customerNames = new Map<string, string>();
    for (const customer of customers) {
      const name = customerDisplayName(customer);
      if (name) customerNames.set(customer.id, name);
    }
    const { arrivalChecks, ...row } = withStockPickerl(vehicle, new Date());
    return {
      ...stripVehicleIdentityResolutionState(row),
      ...notDeliverableFlag(arrivalChecks),
      ...heldDepositFields(heldDeposit),
      reservation_deposit_acp_register: await siteUsesAcpRegister(
        this.prisma,
        tenantId,
        siteId,
      ),
      loaner_bookings: loanerBookings,
      reservation_history: mapReservationHistory(
        reservationHistory,
        customerNames,
        await this.resolveActorLabels(tenantId, reservationHistory),
      ),
      sales: vehicle.sales.map((sale) => ({
        ...omitKaufvertragArchiveInternals(sale),
        ...toGewaehrleistungReadFields(sale, viennaIsoDay(new Date())),
      })),
      // Only the current stock cycle counts, as at sale finalize (AUT-2946).
      cost_basis: costBasisOfCurrentCycle(vehicle.ledger_entries),
      workshop_orders: vehicle.workshop_orders?.map(omitIntakeSnapshot),
      sold_sale: await findSoldSale(this.prisma, { tenantId, siteId, vehicle }),
    };
  }

  async patch(vehicleId: string, dto: PatchVehicleStockDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const vehicle = await this.prisma.vehicle.findFirst({
      where: {
        id: vehicleId,
        tenant_id: tenantId,
        location: { site_id: siteId },
        inventory_role: { in: [...DEALER_INVENTORY_ROLES] },
      },
      include: { location: true, reserved_for_customer: true },
    });

    validatePatchTransitions(vehicle, vehicleId);
    validateLotInput(dto);

    const normalizedDto = normalizeVehicleRegulatoryFields(dto);
    assertVehicleRegulatoryFields(normalizedDto);

    const isLocationChange =
      dto.location_id !== undefined && dto.location_id !== vehicle.location_id;
    const destinationLocationId = isLocationChange
      ? await this.resolveDestinationLot(tenantId, siteId, vehicle, dto)
      : undefined;

    assertReservationUntilNotPast(
      dto.reserved_for_customer_id,
      dto.reserved_until,
    );
    const event = reservationEvent(
      vehicle.reserved_for_customer_id,
      dto.reserved_for_customer_id,
    );
    if (dto.reserved_for_customer_id) {
      await assertTenantCustomerExists(
        this.prisma,
        tenantId,
        dto.reserved_for_customer_id,
      );
    }
    const { where, data } = buildPatchUpdateData(
      vehicleId,
      tenantId,
      vehicle,
      normalizedDto,
      isLocationChange,
      siteId,
      destinationLocationId,
    );

    const applyReservation = async (tx: Prisma.TransactionClient) => {
      if (dto.reserved_for_customer_id === undefined) return undefined;
      const actorUserId = await findAuditActorId(
        tx,
        this.tenantContext,
        tenantId,
      );
      Object.assign(
        data,
        reservationColumns(
          dto.reserved_for_customer_id,
          dto,
          actorUserId,
          new Date(),
        ),
      );
      return actorUserId;
    };
    const syncDeposit = (
      tx: Prisma.TransactionClient,
      actorUserId: string | undefined,
    ) =>
      syncPatchDeposit(tx, { tenantId, siteId, vehicleId, actorUserId }, dto);
    const auditReservation = async (
      tx: Prisma.TransactionClient,
      actorUserId: string | undefined,
      depositResolution: DepositResolution | null,
    ) => {
      if (!event && !depositResolution) return;
      const newNote = (data.reservation_note as string | null) ?? null;
      const after = reservationSnapshot({
        reserved_for_customer_id: dto.reserved_for_customer_id ?? null,
        reserved_until: (data.reserved_until as Date | null) ?? null,
        reservation_note: newNote,
        reservation_deposit:
          (data.reservation_deposit as number | null) ?? null,
      });
      await this.auditService.recordTenantMutation(
        reservationAuditParams(
          vehicleId,
          event ?? 'RESERVATION_CHANGED',
          reservationSnapshot(vehicle),
          after,
          actorUserId,
          newNote !== (vehicle.reservation_note ?? null),
          depositResolution,
        ),
        tx,
      );
    };

    /** After the guarded write won: deposit record, journal and listing hash. */
    const afterReservation = async (
      tx: Prisma.TransactionClient,
      actorUserId: string | undefined,
    ) => {
      await auditReservation(
        tx,
        actorUserId,
        await syncDeposit(tx, actorUserId),
      );
      await syncVehicleListingContentHashWhenStockCycleExists(tx, {
        tenantId,
        siteId,
        vehicleId,
      });
    };

    const updated = isLocationChange
      ? await this.prisma.$transaction(async (tx) => {
          // ADR-0023 order, as at invoice issue: site, then finance settings.
          await lockSitesAndAssertActive(
            tx,
            tenantId,
            [siteId],
            'FOR NO KEY UPDATE',
          );
          await lockForDeposit(tx, tenantId, dto);
          const actorUserId = await applyReservation(tx);
          const result = await tx.vehicle.updateMany({
            where: {
              ...where,
              location_id: dto.expectedLocationId,
              stock_status: {
                in: [
                  VehicleStockStatus.IN_STOCK,
                  VehicleStockStatus.RESERVED,
                  VehicleStockStatus.IN_PREP,
                ],
              },
            },
            data: {
              ...data,
              location_id: destinationLocationId,
              site_id: siteId,
            },
          });
          if (result.count === 1) await afterReservation(tx, actorUserId);
          return result;
        })
      : await this.prisma.$transaction(async (tx) => {
          await lockForDeposit(tx, tenantId, dto);
          const actorUserId = await applyReservation(tx);
          const result = await tx.vehicle.updateMany({ where, data });
          if (result.count === 1) await afterReservation(tx, actorUserId);
          return result;
        });

    if (updated.count === 0) {
      await this.assertReservationUnchanged(tenantId, vehicleId, dto);
      throw new ConflictException({
        code: 'VEHICLE_LOCATION_CHANGED',
        message: 'Vehicle status changed concurrently and cannot be patched',
      });
    }

    return this.detail(vehicleId);
  }

  /** A refused reservation write names the reservation that got there first. */
  private async assertReservationUnchanged(
    tenantId: string,
    vehicleId: string,
    dto: PatchVehicleStockDto,
  ): Promise<void> {
    if (dto.reserved_for_customer_id === undefined) return;
    const current = await this.prisma.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: tenantId },
      select: {
        reserved_for_customer_id: true,
        reserved_at: true,
        reserved_for_customer: { select: RESERVED_CUSTOMER_SELECT },
        reserved_by: { select: RESERVED_BY_SELECT },
      },
    });
    if (current && !reservationMatches(current, dto)) {
      throw reservationChangedError(current);
    }
  }

  /** Names of the reservation history actors, read per tenant at read time (the audit row stores only the user id). */
  private async resolveActorLabels(
    tenantId: string,
    rows: { actor_user_id: string | null }[],
  ): Promise<Map<string, string>> {
    const actors = await resolveAuditActors(
      this.prisma,
      tenantId,
      rows.map((row) => row.actor_user_id),
    );
    const labels = new Map<string, string>();
    for (const [id, actor] of actors) {
      const label = actorLabel(actor);
      if (label) labels.set(id, label);
    }
    return labels;
  }

  private async resolveDestinationLot(
    tenantId: string,
    siteId: string,
    vehicle: {
      stock_status: VehicleStockStatus | null;
      location: { site_id: string } | null;
      location_id: string | null;
    },
    dto: PatchVehicleStockDto,
  ): Promise<string> {
    if (vehicle.stock_status === VehicleStockStatus.SOLD) {
      throw new ConflictException({
        code: 'VEHICLE_SOLD_NOT_MOVABLE',
        message: 'SOLD vehicles cannot be moved',
      });
    }
    if (!vehicle.location || vehicle.location.site_id !== siteId) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_MOVE_LOT_INVALID',
        message: 'Vehicle lot does not belong to the active site',
      });
    }
    if (!dto.expectedLocationId) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_EXPECTED_LOCATION_REQUIRED',
        message: 'expectedLocationId is required when changing a vehicle lot',
      });
    }
    if (dto.expectedLocationId !== vehicle.location_id) {
      throw new ConflictException({
        code: 'VEHICLE_LOCATION_CHANGED',
        message: 'Vehicle location changed concurrently. Please refresh.',
      });
    }
    const destination = await this.prisma.storageLocation.findFirst({
      where: {
        id: dto.location_id ?? undefined,
        tenant_id: tenantId,
        site_id: siteId,
        type: 'vehicle_lot',
        is_system: false,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (!destination) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_MOVE_LOT_INVALID',
        message: 'Destination must be an active vehicle lot on the active site',
      });
    }
    return destination.id;
  }
}
