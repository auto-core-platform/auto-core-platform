import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  worstTyreStatus,
  type TyreEvaluation,
} from '../tyre-measurement/tyre-evaluation.js';
import {
  addIsoDays,
  parseLocalDate,
  zonedWallClockToUtc,
} from '../workshop/workshop-planner.time.js';
import type {
  TyrePrepareItemDto,
  TyrePrepareSetSource,
} from './dto/tyre-prepare.dto.js';
import {
  loadLatestTyreMeasurements,
  type TyreMeasurementWithWheels,
} from './tyre-set-latest-measurement.js';
import { tyreSetSizes } from './tyre-set-wheel-summary.js';
import { hasOtherHolder } from './tyre-set-owner.js';
import { customerNameWithContact } from '../common/format/customer-name.js';
import { loadCheckOutOrders } from './tyre-set-check-out.read.js';
import { occasionOf } from './tyre-prepare-occasion.js';
import { shelfReturnReason } from './tyre-set-staging.read.js';
import type { TyreSwapSettingsSlice } from './tyre-storage-season.helpers.js';

/** Rows above this cap are not listed; the client shows TYRE_PREPARE_TOO_MANY. */
export const TYRE_PREPARE_MAX_ROWS = 300;

/** Orders of the target day that can still be prepared: booked, not started. */
const PREPARABLE_ORDER_STATUSES = ['SCHEDULED', 'INTAKE'] as const;

type PrepareReader = Pick<
  PrismaService,
  | 'workshopOrder'
  | 'tyreSet'
  | 'tyreSetEvent'
  | 'tyreSetPreparation'
  | 'tyreSetOutboundAssignment'
  | 'tyreMeasurement'
  | 'customer'
  | 'workshopAppointmentType'
>;

type Scope = { tenantId: string; siteId: string };

export function localMidnightUtc(timeZone: string, isoDate: string): Date {
  const { year, month, day } = parseLocalDate(isoDate);
  return zonedWallClockToUtc(timeZone, year, month, day, 0, 0);
}

/** Season whose tyres are mounted on `isoDate` according to the swap calendar. */
export function mountedSeasonOn(
  isoDate: string,
  swap: TyreSwapSettingsSlice,
): 'SUMMER' | 'WINTER' {
  const { month, day } = parseLocalDate(isoDate);
  const ordinal = month * 100 + day;
  const summerFrom = swap.summer_swap_month * 100 + swap.summer_swap_day;
  const winterFrom = swap.winter_swap_month * 100 + swap.winter_swap_day;
  if (summerFrom <= winterFrom) {
    return ordinal >= summerFrom && ordinal < winterFrom ? 'SUMMER' : 'WINTER';
  }
  return ordinal >= winterFrom && ordinal < summerFrom ? 'WINTER' : 'SUMMER';
}

type PrepareOrder = Prisma.WorkshopOrderGetPayload<{
  select: typeof ORDER_SELECT;
}>;

const ORDER_SELECT = {
  id: true,
  order_number: true,
  vehicle_id: true,
  purpose: true,
  scheduled_start_at: true,
  bay: { select: { name: true } },
  customer_id: true,
  customer: {
    select: {
      type: true,
      first_name: true,
      last_name: true,
      company_name: true,
    },
  },
  vehicle: { select: { plate: true, customer_id: true } },
  reported_issue: true,
  tasks: {
    select: { title: true, customer_declined_at: true },
    orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }],
  },
} satisfies Prisma.WorkshopOrderSelect;

type PrepareSet = Prisma.TyreSetGetPayload<{ select: typeof SET_SELECT }>;

const SET_SELECT = {
  id: true,
  number: true,
  dimension: true,
  vehicle_id: true,
  label: true,
  season: true,
  bin_label: true,
  location: { select: { code: true } },
  customer_id: true,
} satisfies Prisma.TyreSetSelect;

function customerName(order: PrepareOrder): string {
  return order.customer ? customerNameWithContact(order.customer) : '';
}

/** Booked orders of the target day, one more than the cap to detect overflow. */
async function loadOrders(
  prisma: PrepareReader,
  scope: Scope,
  window: { from: Date; to: Date },
): Promise<PrepareOrder[]> {
  return prisma.workshopOrder.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      status: { in: [...PREPARABLE_ORDER_STATUSES] },
      scheduled_start_at: { gte: window.from, lt: window.to },
    },
    select: ORDER_SELECT,
    orderBy: [{ scheduled_start_at: 'asc' }, { id: 'asc' }],
    take: TYRE_PREPARE_MAX_ROWS + 1,
  });
}

type SetOwner = {
  id: string;
  type: string;
  first_name: string;
  last_name: string;
  company_name: string | null;
};

/** Names of the owners that differ from their order's customer; empty without `customer.read`. */
async function loadOtherOwners(
  prisma: Pick<PrismaService, 'customer'>,
  tenantId: string,
  ownerIds: string[],
): Promise<Map<string, SetOwner>> {
  if (ownerIds.length === 0) return new Map();
  const owners = await prisma.customer.findMany({
    where: { tenant_id: tenantId, id: { in: ownerIds } },
    select: {
      id: true,
      type: true,
      first_name: true,
      last_name: true,
      company_name: true,
    },
  });
  return new Map(owners.map((owner) => [owner.id, owner]));
}

function otherOwnerOf(
  order: PrepareOrder,
  set: PrepareSet,
  names: Map<string, SetOwner>,
): TyrePrepareItemDto['otherOwner'] {
  if (set.customer_id === order.customer_id) return undefined;
  const owner = names.get(set.customer_id);
  return {
    previousOwner: hasOtherHolder(set.customer_id, order.vehicle?.customer_id),
    ...(owner ? { name: customerNameWithContact(owner) } : {}),
  };
}

/** Adds the warning of a set that belongs to another customer than its order (AUT-4161). */
async function markOtherOwners(
  prisma: Pick<PrismaService, 'customer'>,
  input: { tenantId: string; canReadCustomer: boolean },
  rows: Array<{
    order: PrepareOrder;
    set: PrepareSet;
    item: TyrePrepareItemDto;
  }>,
): Promise<TyrePrepareItemDto[]> {
  const foreign = rows.filter(
    (row) => row.set.customer_id !== row.order.customer_id,
  );
  const names = await loadOtherOwners(
    prisma,
    input.tenantId,
    input.canReadCustomer
      ? [...new Set(foreign.map((row) => row.set.customer_id))]
      : [],
  );
  return rows.map(({ order, set, item }) => {
    const otherOwner = otherOwnerOf(order, set, names);
    return otherOwner ? { ...item, otherOwner } : item;
  });
}

/** Only IN_STORAGE sets count as occupants of a Regal/Fach (no phantom occupants). */
async function loadStoredSets(
  prisma: PrepareReader,
  scope: Scope,
  vehicleIds: string[],
): Promise<Map<string, PrepareSet[]>> {
  const byVehicle = new Map<string, PrepareSet[]>();
  if (vehicleIds.length === 0) return byVehicle;
  const sets = await prisma.tyreSet.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      status: 'IN_STORAGE',
      vehicle_id: { in: vehicleIds },
    },
    select: SET_SELECT,
    orderBy: [{ label: 'asc' }, { id: 'asc' }],
  });
  for (const set of sets) {
    if (!set.vehicle_id) continue;
    byVehicle.set(set.vehicle_id, [
      ...(byVehicle.get(set.vehicle_id) ?? []),
      set,
    ]);
  }
  return byVehicle;
}

async function loadLinkedSetIds(
  prisma: PrepareReader,
  scope: Scope,
  orderIds: string[],
  setIds: string[],
): Promise<Map<string, Set<string>>> {
  const byOrder = new Map<string, Set<string>>();
  if (orderIds.length === 0 || setIds.length === 0) return byOrder;
  const events = await prisma.tyreSetEvent.findMany({
    where: {
      tenant_id: scope.tenantId,
      workshop_order_id: { in: orderIds },
      tyre_set_id: { in: setIds },
    },
    select: { workshop_order_id: true, tyre_set_id: true },
  });
  for (const event of events) {
    if (!event.workshop_order_id) continue;
    const linked = byOrder.get(event.workshop_order_id) ?? new Set<string>();
    linked.add(event.tyre_set_id);
    byOrder.set(event.workshop_order_id, linked);
  }
  return byOrder;
}

function chooseSets(
  stored: PrepareSet[],
  linked: Set<string> | undefined,
  season: 'SUMMER' | 'WINTER',
): { sets: PrepareSet[]; source: TyrePrepareSetSource } {
  const byLink = stored.filter((set) => linked?.has(set.id));
  if (byLink.length > 0) return { sets: byLink, source: 'ORDER_LINK' };
  const bySeason = stored.filter(
    (set) => set.season === season || set.season === 'ALL_SEASON',
  );
  if (bySeason.length > 0) return { sets: bySeason, source: 'SEASON' };
  return { sets: stored, source: 'ALL_STORED' };
}

/** Open outgoing set assignment per order (AUT-2440). */
async function loadAssignedSetIds(
  prisma: PrepareReader,
  scope: Scope,
  orderIds: string[],
): Promise<Map<string, string>> {
  if (orderIds.length === 0) return new Map();
  const rows = await prisma.tyreSetOutboundAssignment.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      workshop_order_id: { in: orderIds },
      released_at: null,
    },
    select: { workshop_order_id: true, tyre_set_id: true },
  });
  return new Map(rows.map((row) => [row.workshop_order_id, row.tyre_set_id]));
}

/**
 * Orders a set is currently out for, whether it was the assigned one or a confirmed other one: their wheels left
 * the store, so they have nothing to prepare.
 */
async function loadServedOrderIds(
  prisma: PrepareReader,
  scope: Scope,
  orderIds: string[],
): Promise<Set<string>> {
  if (orderIds.length === 0) return new Set();
  const outFor = await loadCheckOutOrders(prisma, scope.tenantId, {
    tyre_set: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      status: { not: 'IN_STORAGE' },
      events: {
        some: {
          tenant_id: scope.tenantId,
          event_type: 'CHECK_OUT',
          workshop_order_id: { in: orderIds },
        },
      },
    },
  });
  const wanted = new Set(orderIds);
  return new Set([...outFor.values()].filter((id) => wanted.has(id)));
}

async function loadTyreChangeTypeName(
  prisma: PrepareReader,
  tenantId: string,
): Promise<string | undefined> {
  const type = await prisma.workshopAppointmentType.findFirst({
    where: { tenant_id: tenantId, seed_key: 'tyre_change' },
    select: { name: true },
  });
  return type?.name;
}

/**
 * The assigned set wins and stands alone. Without one, several candidates have to be clarified, as does any
 * fallback for an assigned set that left storage without going to this order.
 */
function setsForOrder(input: {
  stored: PrepareSet[];
  linked: Set<string> | undefined;
  season: 'SUMMER' | 'WINTER';
  assignedSetId: string | undefined;
  served: boolean;
}): {
  sets: PrepareSet[];
  source: TyrePrepareSetSource;
  needsSetChoice: boolean;
} {
  const { stored, assignedSetId } = input;
  const assigned = stored.find((set) => set.id === assignedSetId);
  if (assigned) {
    return { sets: [assigned], source: 'ASSIGNED', needsSetChoice: false };
  }
  if (input.served) {
    return { sets: [], source: 'ASSIGNED', needsSetChoice: false };
  }
  const chosen = chooseSets(stored, input.linked, input.season);
  return {
    ...chosen,
    needsSetChoice: assignedSetId !== undefined || chosen.sets.length > 1,
  };
}

function conditionOf(measurement: TyreMeasurementWithWheels | undefined) {
  const evaluations = (measurement?.wheels ?? []).map(
    (wheel) => wheel.evaluation as unknown as TyreEvaluation,
  );
  return {
    worstStatus: worstTyreStatus(evaluations.map((e) => e.status)),
    dotWarning: evaluations.some((e) =>
      (e.reasonCodes ?? []).some((code) => code.startsWith('DOT_')),
    ),
  };
}

/** What the warehouse compares with the tyres in the rack (AUT-4202). */
function identityOf(
  set: PrepareSet,
  measurement: TyreMeasurementWithWheels | undefined,
): Pick<TyrePrepareItemDto, 'setNumber' | 'sizes'> {
  return {
    setNumber: set.number,
    sizes: tyreSetSizes(set.dimension, measurement?.wheels ?? []),
  };
}

export type PrepareRows =
  | { tooMany: true; items: [] }
  | { tooMany: false; items: TyrePrepareItemDto[] };

export async function loadPrepareRows(
  prisma: PrepareReader,
  scope: Scope,
  input: {
    targetDate: string;
    timeZone: string;
    swap: TyreSwapSettingsSlice;
    /** `customer.read`: without it the customer name is omitted from the rows. */
    canReadCustomer: boolean;
  },
): Promise<PrepareRows> {
  const window = {
    from: localMidnightUtc(input.timeZone, input.targetDate),
    to: localMidnightUtc(input.timeZone, addIsoDays(input.targetDate, 1)),
  };
  const orders = await loadOrders(prisma, scope, window);
  if (orders.length > TYRE_PREPARE_MAX_ROWS)
    return { tooMany: true, items: [] };

  const vehicleIds = [...new Set(orders.map((order) => order.vehicle_id))];
  const storedByVehicle = await loadStoredSets(prisma, scope, vehicleIds);
  const allSets = [...storedByVehicle.values()].flat();
  const assigned = await loadAssignedSetIds(
    prisma,
    scope,
    orders.map((order) => order.id),
  );
  const [served, linkedByOrder, preparations, latest, tyreChangeType] =
    await Promise.all([
      loadServedOrderIds(
        prisma,
        scope,
        orders.map((order) => order.id),
      ),
      loadLinkedSetIds(
        prisma,
        scope,
        orders.map((order) => order.id),
        allSets.map((set) => set.id),
      ),
      prisma.tyreSetPreparation.findMany({
        where: {
          tenant_id: scope.tenantId,
          site_id: scope.siteId,
          workshop_order_id: { in: orders.map((order) => order.id) },
          unprepared_at: null,
        },
        select: {
          tyre_set_id: true,
          workshop_order_id: true,
          prepared_at: true,
          prepared_for_start_at: true,
        },
      }),
      loadLatestTyreMeasurements(
        prisma,
        scope,
        allSets.map((set) => set.id),
      ),
      loadTyreChangeTypeName(prisma, scope.tenantId),
    ]);
  const prepared = new Map(
    preparations.map((p) => [`${p.workshop_order_id}:${p.tyre_set_id}`, p]),
  );
  const season = mountedSeasonOn(input.targetDate, input.swap);

  const rows: Parameters<typeof markOtherOwners>[2] = [];
  for (const order of orders) {
    const stored = storedByVehicle.get(order.vehicle_id) ?? [];
    const { sets, source, needsSetChoice } = setsForOrder({
      stored,
      linked: linkedByOrder.get(order.id),
      season,
      assignedSetId: assigned.get(order.id),
      served: served.has(order.id),
    });
    const { occasion, tyreChange } = occasionOf(order, tyreChangeType);
    // An assignment, a set linked to the order or a tyre change make the wheels needed (AUT-4163).
    const needed =
      tyreChange || assigned.has(order.id) || source === 'ORDER_LINK';
    for (const set of sets) {
      // AUT-4198: a tick from before the order moved to a later day is open again.
      const tick = prepared.get(`${order.id}:${set.id}`);
      const mark =
        tick &&
        !shelfReturnReason(
          tick.prepared_for_start_at,
          { ...order, status: 'SCHEDULED' },
          input.timeZone,
        )
          ? tick
          : undefined;
      const item = toItem(
        order,
        set,
        { source, needsSetChoice },
        latest.get(set.id),
        mark,
        input.canReadCustomer,
        // Wheels somebody already fetched stay in the main list.
        { occasion, maybe: !needed && !mark },
      );
      rows.push({ order, set, item });
    }
  }
  if (rows.length > TYRE_PREPARE_MAX_ROWS) return { tooMany: true, items: [] };
  const items = await markOtherOwners(
    prisma,
    { tenantId: scope.tenantId, canReadCustomer: input.canReadCustomer },
    rows,
  );
  return { tooMany: false, items };
}

function toItem(
  order: PrepareOrder,
  set: PrepareSet,
  choice: { source: TyrePrepareSetSource; needsSetChoice: boolean },
  measurement: TyreMeasurementWithWheels | undefined,
  mark: { prepared_at: Date } | undefined,
  canReadCustomer: boolean,
  visit: Pick<TyrePrepareItemDto, 'occasion' | 'maybe'>,
): TyrePrepareItemDto {
  return {
    workshopOrderId: order.id,
    orderNumber: order.order_number,
    scheduledStartAt: (order.scheduled_start_at as Date).toISOString(),
    bayName: order.bay?.name ?? null,
    plate: order.vehicle?.plate ?? null,
    ...(canReadCustomer
      ? {
          customerName: customerName(order),
        }
      : {}),
    tyreSetId: set.id,
    setLabel: set.label,
    ...identityOf(set, measurement),
    season: set.season,
    locationCode: set.location?.code ?? null,
    binLabel: set.bin_label,
    ...conditionOf(measurement),
    setSource: choice.source,
    needsSetChoice: choice.needsSetChoice,
    setAssignable: order.purpose === 'CUSTOMER_REPAIR',
    prepared: mark !== undefined,
    preparedAt: mark ? mark.prepared_at.toISOString() : null,
    ...visit,
  };
}
