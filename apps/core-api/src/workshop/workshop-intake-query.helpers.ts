import {
  attachSearchPickerlDue,
  searchInspectionRecords,
} from './workshop-search-pickerl.helpers.js';
import {
  OPEN_SAFETY_DEFECTS_INCLUDE,
  type OpenSafetyDefectRow,
  toOpenSafetyDefects,
} from './workshop-safety-defect.js';
import {
  LoanerBookingStatus,
  PartsReservationStatus,
  Prisma,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  normalizeWorkshopOrder,
  ORDER_INVOICE_SUMMARY_SELECT,
  type WorkshopOrderWithRelations,
} from './workshop-order.helpers.js';
import {
  applyStagedReturnBins,
  type DefaultLocationsLookup,
} from './workshop-parts-return-location.helpers.js';
import { normalizePlate } from '../vehicle/vehicle-plate.util.js';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { foldSearchText } from '../search/phonetic.js';
import { parseSearchQuery } from '../search/search-query.parser.js';
import { documentNumberFilters } from '../search/search-ranking.js';
import type { SimilarHitIds } from './workshop-search-suggestions.js';
import { normalizeIdentifier } from '../common/utils/identifier-search.util.js';
import { stripVehicleIdentityResolutionState } from '../vehicle/vehicle-identity.util.js';
import { omitCustomFields } from '../custom-fields/custom-fields.validation.js';
import { phoneWhere } from '../customer/customer-search-where.js';
import {
  customerNameTermWhere,
  splitSearchTerms,
} from './workshop-customer-name-search.helpers.js';
import {
  buildEstimateStatesWhere,
  parseEstimateStates,
  ORDER_ESTIMATE_STATE_INCLUDE,
  orderEstimateState,
} from './workshop-order-estimate-state.js';
import {
  deriveWorkshopOrderBlocker,
  type WorkshopOrderBlockerInput,
} from './workshop-order-blocker.js';
import {
  BLOCKER_SORT_FIELD,
  WORKSHOP_ORDER_BLOCKER_SELECT,
  findBlockerSortedOrderIds,
} from './workshop-order-blocker-sort.js';
import {
  assertWorkshopOrderSortField,
  buildMechanicWhere,
  emptyLastSort,
  findEmptyLastPage,
} from './workshop-order-list-sort.js';
import { withMissingPartLineIds } from './workshop-missing-parts.js';
import {
  resolveWorkshopDayWindow,
  workshopDayWhere,
  type WorkshopDayWindow,
} from './workshop-order-day-filter.js';
import { boardPickupWhere } from './workshop-board-pickup.helpers.js';
import { WORKSHOP_LINE_ITEM_ORDER } from './workshop-line-item-order.js';
import { workshopOrderNotFound } from './workshop-order-other-site.helpers.js';
import { withIdTieBreak } from '../common/utils/stable-order-by.js';
import { toViennaDayString } from '../vehicle/pickerl/pickerl-date.util.js';
import { hasExpiredApproval } from '../warranty-claim/warranty-approval.rules.js';

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;
export const SEARCH_LIMIT = 100;

export const LIVE_ORDER_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.SCHEDULED,
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];

export const ORDER_WITH_RELATIONS = {
  customer: true,
  vehicle: true,
  tasks: {
    include: {
      line_items: { orderBy: WORKSHOP_LINE_ITEM_ORDER },
    },
  },
} as const;

/** List rows also carry the KVA-Stand of the newest estimate version (AUT-1927). */
export const ORDER_LIST_INCLUDE = {
  ...ORDER_WITH_RELATIONS,
  mechanic: { select: { name: true } },
  safety_defects: OPEN_SAFETY_DEFECTS_INCLUDE,
  // AUT-4022: check-in and estimate dates carry the reason an order hangs on.
  check_in: WORKSHOP_ORDER_BLOCKER_SELECT.check_in,
  estimates: WORKSHOP_ORDER_BLOCKER_SELECT.estimates,
  // AUT-4582: an expired manufacturer approval shows in the list.
  warranty_approval_requests: {
    select: {
      id: true,
      status: true,
      previous_request_id: true,
      valid_until: true,
      claims: { select: { id: true } },
    },
  },
} as const;

export function mapWorkshopOrderListRow(
  order: WorkshopOrderWithRelations & {
    estimates?: Parameters<typeof orderEstimateState>[0]['estimates'];
    mechanic?: { name: string } | null;
    safety_defects?: OpenSafetyDefectRow[];
    check_in?: WorkshopOrderBlockerInput['check_in'];
    warranty_approval_requests?: Parameters<typeof hasExpiredApproval>[1];
    missingPartLineIds?: ReadonlySet<string>;
  },
) {
  const {
    estimates,
    mechanic,
    safety_defects: safetyDefects,
    check_in: _checkIn,
    warranty_approval_requests: approvals,
    missingPartLineIds,
    ...rest
  } = order;
  return {
    ...normalizeWorkshopOrder(rest),
    warrantyApprovalExpired: hasExpiredApproval(
      order.status,
      approvals ?? [],
      toViennaDayString(new Date()),
    ),
    mechanic_name: mechanic?.name ?? null,
    openSafetyDefects: toOpenSafetyDefects(safetyDefects ?? []),
    estimateState: orderEstimateState({ estimates }),
    // List rows only: the detail read does not load the check-in.
    blocker:
      _checkIn === undefined
        ? undefined
        : deriveWorkshopOrderBlocker({
            ...(order as unknown as WorkshopOrderBlockerInput),
            missingPartLineIds,
          }),
  };
}

export const BILL_TO_CUSTOMER_SUMMARY_SELECT = {
  id: true,
  type: true,
  company_name: true,
  first_name: true,
  last_name: true,
  email: true,
  phone: true,
  block_level: true,
  block_reason: true,
  contact_email_ok: true,
  requires_order_number: true,
  requires_approval: true,
  vat_flat_rate_farmer: true,
  // AUT-4623: the order says when a company payer lacks address or UID.
  address_street: true,
  address_zip: true,
  address_city: true,
  vat_id: true,
} as const;

export const ORDER_WITH_INVOICE_RELATIONS = {
  customer: true,
  site: {
    select: {
      legal_entity: {
        select: { country_iso: true, at_core_value_taxation: true },
      },
    },
  },
  bill_to_customer: { select: BILL_TO_CUSTOMER_SUMMARY_SELECT },
  approver_customer: { select: BILL_TO_CUSTOMER_SUMMARY_SELECT },
  vehicle: true,
  online_booking_request: {
    select: {
      createdAt: true,
      message: true,
      vehicle_label: true,
      customer_name: true,
      phone: true,
      email_normalized: true,
      appointment_type: { select: { name: true } },
    },
  },
  invoices: { select: ORDER_INVOICE_SUMMARY_SELECT },
  loaner_bookings: {
    where: {
      status: {
        in: [LoanerBookingStatus.RESERVED, LoanerBookingStatus.HANDED_OVER],
      },
    },
    orderBy: [{ handed_over_at: 'desc' }, { planned_from: 'desc' }],
    take: 1,
    include: {
      loaner_vehicle: {
        include: {
          vehicle: { select: { make: true, model: true, plate: true } },
        },
      },
    },
  },
  tasks: {
    orderBy: { createdAt: 'asc' },
    include: {
      line_items: { orderBy: WORKSHOP_LINE_ITEM_ORDER },
    },
  },
} satisfies Prisma.WorkshopOrderInclude;

/** Non-cancelled reservations of a part line; they yield `pickedQty`, `stagedQty` and `blocksCompletion`. */
export function buildLineReservationsInclude(tenantId: string) {
  return {
    where: {
      tenant_id: tenantId,
      status: { not: PartsReservationStatus.CANCELLED },
    },
    select: {
      workshop_task_line_item_id: true,
      status: true,
      quantity: true,
      quantity_staged: true,
      quantity_consumed: true,
      quantity_returned: true,
      quantity_received: true,
      purchase_order_item_id: true,
      detached_at: true,
      location_id: true,
      location: { select: { id: true, name: true, code: true } },
    },
  } satisfies Prisma.WorkshopTaskLineItem$parts_reservationsArgs;
}

/** AUT-2041: order detail include with the tenant-scoped staged/consumed reservations of each line. */
export function buildOrderDetailInclude(tenantId: string) {
  return {
    ...ORDER_WITH_INVOICE_RELATIONS,
    tasks: {
      orderBy: { createdAt: 'asc' },
      include: {
        line_items: {
          orderBy: WORKSHOP_LINE_ITEM_ORDER,
          include: {
            catalog_item: {
              select: {
                unit: true,
                ean: true,
                cost_price: true,
                is_starter_battery: true,
              },
            },
            parts_reservations: buildLineReservationsInclude(tenantId),
          },
        },
      },
    },
  } satisfies Prisma.WorkshopOrderInclude;
}

export interface FindAllPagination {
  page: number;
  pageSize: number;
  skip: number;
}

export interface FindAllWorkshopOrdersParams {
  search?: string;
  page?: number;
  pageSize?: number;
  sortField?: string;
  sortDirection?: 'asc' | 'desc';
  customerId?: string;
  vehicleId?: string;
  /** Comma-separated workshop order statuses; unknown values are ignored. */
  statuses?: string;
  /** Orders scheduled at or after this instant (ISO 8601). */
  scheduledFrom?: string;
  /** Orders scheduled before this instant (ISO 8601). */
  scheduledBefore?: string;
  /** AUT-2872: site day (`YYYY-MM-DD`): its appointments plus orders taken in without one. */
  workshopDay?: string;
  /** AUT-2860: promised pickup at or after this instant (ISO 8601), car not handed over. */
  pickupFrom?: string;
  /** AUT-2860: promised pickup before this instant (ISO 8601), car not handed over. */
  pickupBefore?: string;
  /** KVA-Stand filter (AUT-1927). */
  estimateStates?: string;
  /** AUT-4025: comma-separated mechanic ids; `none` keeps orders without a mechanic. */
  mechanicIds?: string;
  /** AUT-2034, AUT-4022: `true` keeps orders with a waiting task or a sent, unanswered estimate. */
  waitingTasks?: string;
  /** AUT-4022: `true` adds to `workshopDay` earlier appointments and pickups promised up to that day. */
  includeDue?: string;
  /** AUT-2849: `true` keeps finished orders whose car was not handed over (same rule as the board). */
  readyForPickup?: string;
  /** AUT-4021: `true` lets an exact order number in `search` pass the status, schedule, KVA and waiting filters. */
  matchExactNumber?: string;
}

const WAITING_TASK_STATUSES: WorkshopTaskStatus[] = [
  WorkshopTaskStatus.WAITING_PARTS,
  WorkshopTaskStatus.WAITING_CUSTOMER,
];

const WORKSHOP_ORDER_STATUS_VALUES = new Set<string>(
  Object.values(WorkshopOrderStatus),
);

function parseStatuses(statuses?: string): WorkshopOrderStatus[] {
  if (!statuses) return [];
  return statuses
    .split(',')
    .map((value) => value.trim())
    .filter((value): value is WorkshopOrderStatus =>
      WORKSHOP_ORDER_STATUS_VALUES.has(value),
    );
}

function buildScheduledStartFilter(
  params: Pick<
    FindAllWorkshopOrdersParams,
    'scheduledFrom' | 'scheduledBefore'
  >,
): Prisma.WorkshopOrderWhereInput {
  const gte = params.scheduledFrom ? new Date(params.scheduledFrom) : undefined;
  const lt = params.scheduledBefore
    ? new Date(params.scheduledBefore)
    : undefined;
  if (!gte && !lt) return {};
  return {
    scheduled_start_at: { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) },
  };
}

/** "Waiting": a task waits for parts or the customer, or the sent estimate is unanswered (AUT-4022). */
function buildWaitingWhere(scope: {
  tenantId: string;
  siteId: string;
}): Prisma.WorkshopOrderWhereInput {
  return {
    OR: [
      {
        tasks: {
          some: {
            tenant_id: scope.tenantId,
            status: { in: WAITING_TASK_STATUSES },
          },
        },
      },
      buildEstimateStatesWhere(scope, ['PENDING']),
      // AUT-4621: the customer has the car and no next visit is planned.
      { car_with_customer_since: { not: null }, scheduled_start_at: null },
    ],
  };
}

/**
 * AUT-4022: "due today" is the workshop day plus everything still owed from before it: an earlier appointment, or a
 * pickup promised up to the end of that day.
 */
function buildDueDayWhere(
  window: WorkshopDayWindow,
): Prisma.WorkshopOrderWhereInput {
  const upToDayEnd = { lt: window.lt };
  return {
    OR: [
      workshopDayWhere(window),
      { scheduled_start_at: upToDayEnd },
      { pickup_promised_at: upToDayEnd },
    ],
  };
}

/** Filters with their own `OR`, combined so they never replace the `OR` of the search. */
function buildCombinedWhere(
  scope: { tenantId: string; siteId: string },
  params: Pick<
    FindAllWorkshopOrdersParams,
    'waitingTasks' | 'includeDue' | 'readyForPickup' | 'mechanicIds'
  >,
  dayWindow: WorkshopDayWindow | undefined,
): Prisma.WorkshopOrderWhereInput {
  const dayWhere =
    params.includeDue === 'true' ? buildDueDayWhere : workshopDayWhere;
  const conditions = [
    ...(dayWindow ? [dayWhere(dayWindow)] : []),
    ...(params.readyForPickup === 'true' ? [boardPickupWhere()] : []),
    ...(params.waitingTasks === 'true' ? [buildWaitingWhere(scope)] : []),
    ...(params.mechanicIds ? [buildMechanicWhere(params.mechanicIds)] : []),
  ];
  return conditions.length > 0 ? { AND: conditions } : {};
}

/** AUT-2860: pickups still owed, so a car already handed over never counts. */
function buildPromisedPickupFilter(
  params: Pick<FindAllWorkshopOrdersParams, 'pickupFrom' | 'pickupBefore'>,
): Prisma.WorkshopOrderWhereInput {
  const gte = params.pickupFrom ? new Date(params.pickupFrom) : undefined;
  const lt = params.pickupBefore ? new Date(params.pickupBefore) : undefined;
  if (!gte && !lt) return {};
  return {
    pickup_promised_at: { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) },
    vehicle_handed_over_at: null,
  };
}

export function resolveFindAllPagination(
  page?: number,
  pageSize?: number,
): FindAllPagination {
  const resolvedPage = page && page > 0 ? page : 1;
  const rawSize = pageSize && pageSize > 0 ? pageSize : DEFAULT_PAGE_SIZE;
  const resolvedPageSize = Math.min(rawSize, MAX_PAGE_SIZE);
  const skip = (resolvedPage - 1) * resolvedPageSize;

  return {
    page: resolvedPage,
    pageSize: resolvedPageSize,
    skip,
  };
}

export function buildWorkshopOrderFindAllWhere(
  tenantId: string,
  siteId: string,
  search?: string,
): Prisma.WorkshopOrderWhereInput {
  const query = search?.trim();
  if (!query) {
    return { tenant_id: tenantId, site_id: siteId };
  }

  const plateNormalized = normalizePlate(query);
  const terms = splitSearchTerms(query);
  const digitsPhone = phoneWhere(query);

  return {
    tenant_id: tenantId,
    site_id: siteId,
    OR: [
      { order_number: { contains: query, mode: 'insensitive' } },
      {
        customer: {
          OR: [
            { first_name: { contains: query, mode: 'insensitive' } },
            { last_name: { contains: query, mode: 'insensitive' } },
            { company_name: { contains: query, mode: 'insensitive' } },
            { email: { contains: query, mode: 'insensitive' } },
            { phone: { contains: query, mode: 'insensitive' } },
            // `0660 …`, `06601234567` and `+43 660 …` share the `phone_digits` key.
            ...(digitsPhone ? [digitsPhone] : []),
            // Multi-word queries: every word must match a name column, in any order.
            ...(terms.length > 1
              ? [{ AND: terms.map(customerNameTermWhere) }]
              : []),
          ],
        },
      },
      {
        vehicle: {
          OR: [
            { make: { contains: query, mode: 'insensitive' } },
            { model: { contains: query, mode: 'insensitive' } },
            { plate: { contains: query, mode: 'insensitive' } },
            // "W3301UA", "w 3301 ua", "W-3301-UA" all hit the stored "W-3301UA".
            ...(plateNormalized
              ? [{ plate_normalized: { contains: plateNormalized } }]
              : []),
            { vin: { contains: query, mode: 'insensitive' } },
          ],
        },
      },
      partLineSearchWhere(query),
    ],
  };
}

/** AUT-2050: part number (separators ignored) or description of an open part line of the order. */
function partLineSearchWhere(query: string): Prisma.WorkshopOrderWhereInput {
  const normalized = normalizeIdentifier(query);
  return {
    tasks: {
      some: {
        line_items: {
          some: {
            type: 'PART',
            OR: [
              { part_execution_status: null },
              { part_execution_status: { in: ['REQUESTED', 'PENDING_PICK'] } },
            ],
            AND: [
              {
                OR: [
                  { description: { contains: query, mode: 'insensitive' } },
                  { item_no: { contains: query, mode: 'insensitive' } },
                  ...(normalized
                    ? [
                        {
                          item_no_search: {
                            contains: normalized,
                            mode: 'insensitive' as const,
                          },
                        },
                      ]
                    : []),
                ],
              },
            ],
          },
        },
      },
    },
  };
}

/**
 * The one visibility resolver of the workshop order list: tenant, active site, search and the
 * `customerId`/`vehicleId` + live-status restriction. Offset list, cursor list and capped count all use it.
 */
export function buildWorkshopOrderListWhere(
  tenantId: string,
  siteId: string,
  params: Pick<
    FindAllWorkshopOrdersParams,
    | 'search'
    | 'customerId'
    | 'vehicleId'
    | 'statuses'
    | 'scheduledFrom'
    | 'scheduledBefore'
    | 'pickupFrom'
    | 'pickupBefore'
    | 'estimateStates'
    | 'waitingTasks'
    | 'includeDue'
    | 'readyForPickup'
    | 'matchExactNumber'
  >,
  dayWindow?: WorkshopDayWindow,
): Prisma.WorkshopOrderWhereInput {
  const estimateStates = parseEstimateStates(params.estimateStates);
  const estimateFilter = estimateStates
    ? buildEstimateStatesWhere({ tenantId, siteId }, estimateStates)
    : {};
  const hasLiveFilter = Boolean(params.customerId || params.vehicleId);
  const requested = parseStatuses(params.statuses);
  const statuses = requested.length > 0 ? requested : LIVE_ORDER_STATUSES;
  const owner = {
    ...(params.customerId ? { customer_id: params.customerId } : {}),
    ...(params.vehicleId ? { vehicle_id: params.vehicleId } : {}),
  };
  const filtered: Prisma.WorkshopOrderWhereInput = {
    ...buildWorkshopOrderFindAllWhere(tenantId, siteId, params.search),
    site_id: siteId,
    ...owner,
    ...(hasLiveFilter || requested.length > 0
      ? { status: { in: statuses } }
      : {}),
    ...buildScheduledStartFilter(params),
    ...buildPromisedPickupFilter(params),
    ...estimateFilter,
    // `AND`: the day, the pickup rule, the waiting filter and the search each bring their own `OR`.
    ...buildCombinedWhere({ tenantId, siteId }, params, dayWindow),
  };
  const exactNumber =
    params.matchExactNumber === 'true' ? params.search?.trim() : undefined;
  if (!exactNumber) return filtered;
  return {
    tenant_id: tenantId,
    site_id: siteId,
    ...owner,
    OR: [
      filtered,
      // `in` rather than `equals`: an insensitive `equals` reads `%` and `_` as wildcards.
      { order_number: { in: [exactNumber], mode: 'insensitive' } },
    ],
  };
}

function workshopOrderSortKey(
  sortField: string | undefined,
  sortDirection: 'asc' | 'desc',
): Prisma.WorkshopOrderOrderByWithRelationInput {
  switch (sortField) {
    case 'status':
      return { status: sortDirection };
    case 'orderNo':
    case 'order_number':
      return { order_number: sortDirection };
    case 'id':
      return { id: sortDirection };
    case 'customer':
      return { customer: { last_name: sortDirection } };
    case 'vehicle':
      return { vehicle: { make: sortDirection } };
    case 'scheduledStartAt':
      return { scheduled_start_at: { sort: sortDirection, nulls: 'last' } };
    default:
      return { createdAt: sortDirection };
  }
}

export function buildWorkshopOrderOrderBy(
  sortField?: string,
  sortDirection: 'asc' | 'desc' = 'desc',
): Prisma.WorkshopOrderOrderByWithRelationInput[] {
  return withIdTieBreak(workshopOrderSortKey(sortField, sortDirection));
}

/**
 * Make and model together ("Skoda Octavia", with or without accents): every word must be in the folded key. One-letter
 * words would match nearly every car, so they switch this branch off.
 */
function makeModelWordFilters(query: string): Prisma.VehicleWhereInput[] {
  const words = splitSearchTerms(query).map(foldSearchText);
  if (words.length === 0 || words.some((word) => word.length < 2)) return [];
  return [
    {
      AND: words.map((word) => ({
        search_key: { contains: escapeLike(word) },
      })),
    },
  ];
}

export function buildVehicleSearchWhere(
  tenantId: string,
  query: string,
  extraVehicleIds: string[] = [],
): Prisma.VehicleWhereInput {
  const plateNormalized = normalizePlate(query);
  return {
    tenant_id: tenantId,
    decommissioned_at: null,
    OR: [
      { vin: { contains: query, mode: 'insensitive' } },
      { plate: { contains: query, mode: 'insensitive' } },
      // "W 12345 AB", "W12345AB", "w12345ab" all hit the stored "W-12345AB".
      ...(plateNormalized
        ? [{ plate_normalized: { contains: plateNormalized } }]
        : []),
      { make: { contains: query, mode: 'insensitive' } },
      { model: { contains: query, mode: 'insensitive' } },
      ...makeModelWordFilters(query),
      ...(extraVehicleIds.length > 0 ? [{ id: { in: extraVehicleIds } }] : []),
    ],
  };
}

export function buildWorkshopCustomerSearchWhere(
  tenantId: string,
  rawQuery?: string,
): Prisma.CustomerWhereInput {
  const query = typeof rawQuery === 'string' ? rawQuery : '';
  const isUuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      query,
    );
  const terms = splitSearchTerms(query);
  const digitsPhone = phoneWhere(query.trim());

  return {
    tenant_id: tenantId,
    // AUT-3368: the system customer of counter sales is nobody to pick.
    is_walk_in: false,
    OR: [
      ...(isUuid ? [{ id: { equals: query } }] : []),
      { first_name: { contains: query, mode: 'insensitive' } },
      { last_name: { contains: query, mode: 'insensitive' } },
      { company_name: { contains: query, mode: 'insensitive' } },
      { phone: { contains: query, mode: 'insensitive' } },
      { email: { contains: query, mode: 'insensitive' } },
      // AUT-1958: `0664 …`, `06641234567` and `+43 664 …` share the `phone_digits` key.
      ...(digitsPhone ? [digitsPhone] : []),
      // Multi-word queries: every word must match a name column, in any order.
      ...(terms.length > 1 ? [{ AND: terms.map(customerNameTermWhere) }] : []),
    ],
  };
}

export function pickClosestScheduledOrder<
  T extends { id: string; scheduled_start_at: Date | null },
>(orders: T[]): T {
  const now = Date.now();
  return [...orders].sort((left, right) => {
    const leftStart = left.scheduled_start_at?.getTime();
    const rightStart = right.scheduled_start_at?.getTime();
    if (leftStart == null && rightStart == null) return 0;
    if (leftStart == null) return 1;
    if (rightStart == null) return -1;
    return (
      Math.abs(leftStart - now) - Math.abs(rightStart - now) ||
      leftStart - rightStart
    );
  })[0];
}

/** AUT-4395: an open order the user was warned about and confirmed no longer blocks a second one. */
export function unconfirmedOrders(
  confirmedOrderIds: readonly string[],
): Prisma.WorkshopOrderWhereInput {
  return confirmedOrderIds.length > 0
    ? { id: { notIn: [...confirmedOrderIds] } }
    : {};
}

export async function findLiveOrderForVehicle(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  vehicleId: string,
  ignoreScheduled = false,
  confirmedOrderIds: readonly string[] = [],
) {
  return tx.workshopOrder.findFirst({
    where: {
      ...unconfirmedOrders(confirmedOrderIds),
      tenant_id: tenantId,
      site_id: siteId,
      vehicle_id: vehicleId,
      status: {
        in: ignoreScheduled
          ? LIVE_ORDER_STATUSES.filter(
              (status) => status !== WorkshopOrderStatus.SCHEDULED,
            )
          : LIVE_ORDER_STATUSES,
      },
    },
    select: { id: true, order_number: true },
  });
}

export async function executeFindAllWorkshopOrders(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  params: FindAllWorkshopOrdersParams,
) {
  assertWorkshopOrderSortField(params.sortField);
  const { page, pageSize, skip } = resolveFindAllPagination(
    params.page,
    params.pageSize,
  );
  const dayWindow = await resolveWorkshopDayWindow(
    prisma,
    tenantId,
    siteId,
    params.workshopDay,
  );
  const where = buildWorkshopOrderListWhere(
    tenantId,
    siteId,
    params,
    dayWindow,
  );
  const [data, total] = await Promise.all([
    findWorkshopOrderListPage(prisma, { tenantId, siteId }, where, params, {
      skip,
      pageSize,
    }),
    prisma.workshopOrder.count({
      where: { ...where, tenant_id: tenantId, site_id: siteId },
    }),
  ]);

  const rows = await withMissingPartLineIds(
    prisma,
    tenantId,
    siteId,
    data as WorkshopOrderWithRelations[],
  );
  return {
    data: rows.map((order) => mapWorkshopOrderListRow(order)),
    meta: {
      total,
      page,
      pageSize,
      pageCount: Math.ceil(total / pageSize),
    },
  };
}

async function findWorkshopOrderListPage(
  prisma: PrismaService,
  { tenantId, siteId }: { tenantId: string; siteId: string },
  where: Prisma.WorkshopOrderWhereInput,
  params: FindAllWorkshopOrdersParams,
  { skip, pageSize }: { skip: number; pageSize: number },
) {
  const segmented = emptyLastSort(
    params.sortField,
    params.sortDirection ?? 'desc',
  );
  if (segmented) {
    return findEmptyLastPage(
      prisma,
      { tenant_id: tenantId, site_id: siteId },
      where,
      segmented,
      { skip, pageSize, include: ORDER_LIST_INCLUDE },
    );
  }
  if (params.sortField !== BLOCKER_SORT_FIELD) {
    return prisma.workshopOrder.findMany({
      where: { AND: [where], tenant_id: tenantId, site_id: siteId },
      include: ORDER_LIST_INCLUDE,
      skip,
      take: pageSize,
      orderBy: buildWorkshopOrderOrderBy(
        params.sortField,
        params.sortDirection,
      ),
    });
  }
  const scope = { tenant_id: tenantId, site_id: siteId };
  const ids = await findBlockerSortedOrderIds(prisma, scope, where, {
    skip,
    pageSize,
    direction: params.sortDirection ?? 'asc',
  });
  const orders = await prisma.workshopOrder.findMany({
    where: {
      AND: [where, { id: { in: ids } }],
      tenant_id: tenantId,
      site_id: siteId,
    },
    include: ORDER_LIST_INCLUDE,
  });
  const byId = new Map(orders.map((order) => [order.id, order]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export async function executeFindOneWorkshopOrder(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  id: string,
  defaultLocations?: DefaultLocationsLookup,
  listAuthorizedSiteIds: () => Promise<string[]> = () => Promise.resolve([]),
) {
  const order = await prisma.workshopOrder.findFirst({
    where: { id, tenant_id: tenantId, site_id: siteId },
    include: {
      ...buildOrderDetailInclude(tenantId),
      mechanic: { select: { name: true } },
      safety_defects: OPEN_SAFETY_DEFECTS_INCLUDE,
      ...ORDER_ESTIMATE_STATE_INCLUDE,
    },
  });

  if (!order) {
    throw await workshopOrderNotFound(
      prisma,
      { tenantId, siteId, id },
      listAuthorizedSiteIds,
    );
  }

  await applyStagedReturnBins({
    db: prisma,
    tenantId,
    siteId,
    defaultLocations,
    tasks: order.tasks,
  });

  // AUT-2035: the peek answers the phone question from this one read (mechanic, KVA-Stand).
  return mapWorkshopOrderListRow(order);
}

const ACTIVE_ORDER_RANK: Record<string, number> = {
  [WorkshopOrderStatus.IN_PROGRESS]: 0,
  [WorkshopOrderStatus.INTAKE]: 1,
  [WorkshopOrderStatus.SCHEDULED]: 2,
};

export interface SearchActiveOrder {
  id: string;
  order_number: string;
  status: WorkshopOrderStatus;
  scheduled_start_at: Date | null;
  updatedAt: Date;
}

/**
 * AUT-1954, AUT-4395: all live orders per vehicle (tenant + site scoped), the leading one first. A started order
 * comes before a scheduled one; among scheduled orders the closest appointment, as `tryPromoteScheduledOrder` does.
 */
export async function findActiveOrdersByVehicle(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  vehicleIds: string[],
): Promise<Map<string, SearchActiveOrder[]>> {
  const result = new Map<string, SearchActiveOrder[]>();
  if (vehicleIds.length === 0) return result;
  const orders = await prisma.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      vehicle_id: { in: vehicleIds },
      status: { in: LIVE_ORDER_STATUSES },
    },
    select: {
      id: true,
      order_number: true,
      status: true,
      vehicle_id: true,
      scheduled_start_at: true,
      updatedAt: true,
    },
  });
  const now = Date.now();
  const distance = (order: SearchActiveOrder) =>
    order.scheduled_start_at
      ? Math.abs(order.scheduled_start_at.getTime() - now)
      : Number.MAX_SAFE_INTEGER;
  const compare = (left: SearchActiveOrder, right: SearchActiveOrder) =>
    ACTIVE_ORDER_RANK[left.status] - ACTIVE_ORDER_RANK[right.status] ||
    distance(left) - distance(right) ||
    left.order_number.localeCompare(right.order_number);
  for (const { vehicle_id, ...order } of orders) {
    result.set(vehicle_id, [...(result.get(vehicle_id) ?? []), order]);
  }
  result.forEach((list) => list.sort(compare));
  return result;
}

/** Newest finished order per vehicle (date and odometer), so the counter sees at once whether it is a regular. */
export async function findLastVisitsByVehicle(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  vehicleIds: string[],
): Promise<Map<string, { at: Date; odometer: number | null }>> {
  const result = new Map<string, { at: Date; odometer: number | null }>();
  if (vehicleIds.length === 0) return result;
  const orders = await prisma.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      vehicle_id: { in: vehicleIds },
      status: {
        in: [WorkshopOrderStatus.COMPLETED, WorkshopOrderStatus.INVOICED],
      },
    },
    orderBy: { updatedAt: 'desc' },
    select: { vehicle_id: true, updatedAt: true, odometer: true },
  });
  for (const order of orders) {
    if (!result.has(order.vehicle_id)) {
      result.set(order.vehicle_id, {
        at: order.updatedAt,
        odometer: order.odometer,
      });
    }
  }
  return result;
}

function toLastVisitPayload(
  visit: { at: Date; odometer: number | null } | undefined,
) {
  return visit ? { date: visit.at, odometer: visit.odometer } : null;
}

function toActiveOrderPayload(order: SearchActiveOrder) {
  return {
    id: order.id,
    order_number: order.order_number,
    status: order.status,
    scheduled_start_at: order.scheduled_start_at,
    updated_at: order.updatedAt,
  };
}

/** `active_order` is the leading one, which the main action of a hit acts on. */
function toActiveOrdersPayload(orders: SearchActiveOrder[] = []) {
  const all = orders.map(toActiveOrderPayload);
  return { active_order: all[0] ?? null, active_orders: all };
}

/** Vehicles of the orders whose number matches ("WO-2026-0062", "0062", "WO 62"), of the active site. */
async function findVehicleIdsByOrderNumber(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  query: string,
): Promise<string[]> {
  const filters = documentNumberFilters('contains', parseSearchQuery(query));
  if (filters.length === 0) return [];
  const orders = await prisma.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      OR: filters.map((filter) => ({ order_number: filter })),
    },
    select: { vehicle_id: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: SEARCH_LIMIT,
  });
  return [...new Set(orders.map((order) => order.vehicle_id))];
}

function findHitVehicles(
  prisma: PrismaService,
  tenantId: string,
  where: Prisma.VehicleWhereInput,
) {
  return prisma.vehicle.findMany({
    where,
    include: {
      customer: true,
      inspection_records: searchInspectionRecords(tenantId),
    },
    take: SEARCH_LIMIT,
  });
}

function findHitCustomers(
  prisma: PrismaService,
  where: Prisma.CustomerWhereInput,
) {
  return prisma.customer.findMany({
    where,
    include: { vehicles: { where: { decommissioned_at: null } } },
    take: SEARCH_LIMIT,
  });
}

/** Adds the live orders and the last visit of every vehicle shown. */
async function toSearchData(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  vehicles: Awaited<ReturnType<typeof findHitVehicles>>,
  customers: Awaited<ReturnType<typeof findHitCustomers>>,
) {
  const vehicleIds = [
    ...new Set([
      ...vehicles.map((vehicle) => vehicle.id),
      ...customers.flatMap((customer) =>
        (customer.vehicles ?? []).map((vehicle) => vehicle.id),
      ),
    ]),
  ];
  const [activeOrders, lastVisits, hits] = await Promise.all([
    findActiveOrdersByVehicle(prisma, tenantId, siteId, vehicleIds),
    findLastVisitsByVehicle(prisma, tenantId, siteId, vehicleIds),
    attachSearchPickerlDue(prisma, tenantId, vehicles, new Date()),
  ]);

  return {
    vehicles: hits.map((vehicle) => ({
      ...omitCustomFields(stripVehicleIdentityResolutionState(vehicle)),
      customer: vehicle.customer
        ? omitCustomFields(vehicle.customer)
        : vehicle.customer,
      ...toActiveOrdersPayload(activeOrders.get(vehicle.id)),
      last_visit: toLastVisitPayload(lastVisits.get(vehicle.id)),
    })),
    customers: customers.map((customer) => ({
      ...omitCustomFields(customer),
      vehicles: customer.vehicles?.map((vehicle) => ({
        ...omitCustomFields(stripVehicleIdentityResolutionState(vehicle)),
        ...toActiveOrdersPayload(activeOrders.get(vehicle.id)),
        last_visit: toLastVisitPayload(lastVisits.get(vehicle.id)),
      })),
    })),
  };
}

/** Records for the suggested ids, in the order of the ids (best first). */
async function loadSuggestions(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  { vehicleIds, customerIds }: SimilarHitIds,
) {
  if (vehicleIds.length === 0 && customerIds.length === 0) return undefined;
  const [vehicles, customers] = await Promise.all([
    findHitVehicles(prisma, tenantId, {
      tenant_id: tenantId,
      decommissioned_at: null,
      id: { in: vehicleIds },
    }),
    findHitCustomers(prisma, {
      tenant_id: tenantId,
      is_walk_in: false,
      id: { in: customerIds },
    }),
  ]);
  const ranked = <T extends { id: string }>(rows: T[], ids: string[]) =>
    [...rows].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  return toSearchData(
    prisma,
    tenantId,
    siteId,
    ranked(vehicles, vehicleIds),
    ranked(customers, customerIds),
  );
}

export async function executeSearchWorkshop(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  query: string,
  findSimilar?: () => Promise<SimilarHitIds>,
) {
  const page = 1;
  const limit = SEARCH_LIMIT;

  const orderVehicleIds = await findVehicleIdsByOrderNumber(
    prisma,
    tenantId,
    siteId,
    query,
  );
  const vehicleWhere = buildVehicleSearchWhere(
    tenantId,
    query,
    orderVehicleIds,
  );
  const customerWhere = buildWorkshopCustomerSearchWhere(tenantId, query);

  const [vehicles, customers, vehicleTotal, customerTotal] = await Promise.all([
    findHitVehicles(prisma, tenantId, vehicleWhere),
    findHitCustomers(prisma, customerWhere),
    prisma.vehicle.count({ where: vehicleWhere }),
    prisma.customer.count({ where: customerWhere }),
  ]);

  const total = vehicleTotal + customerTotal;
  const data = await toSearchData(
    prisma,
    tenantId,
    siteId,
    vehicles,
    customers,
  );
  const suggestions =
    findSimilar && vehicles.length === 0 && customers.length === 0
      ? await loadSuggestions(prisma, tenantId, siteId, await findSimilar())
      : undefined;

  return {
    data: { ...data, ...(suggestions ? { suggestions } : {}) },
    meta: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  };
}
