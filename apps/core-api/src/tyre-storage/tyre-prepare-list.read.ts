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
import { hasOtherHolder, tyreOwnerName } from './tyre-set-owner.js';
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
  | 'tyreMeasurement'
  | 'customer'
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
  scheduled_start_at: true,
  bay: { select: { name: true } },
  customer_id: true,
  customer: {
    select: { first_name: true, last_name: true, company_name: true },
  },
  vehicle: { select: { plate: true, customer_id: true } },
} satisfies Prisma.WorkshopOrderSelect;

type PrepareSet = Prisma.TyreSetGetPayload<{ select: typeof SET_SELECT }>;

const SET_SELECT = {
  id: true,
  vehicle_id: true,
  label: true,
  season: true,
  bin_label: true,
  location: { select: { code: true } },
  customer_id: true,
} satisfies Prisma.TyreSetSelect;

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
    ...(owner ? { name: tyreOwnerName(owner) } : {}),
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
  const [linkedByOrder, preparations, latest] = await Promise.all([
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
      select: { tyre_set_id: true, workshop_order_id: true, prepared_at: true },
    }),
    loadLatestTyreMeasurements(
      prisma,
      scope,
      allSets.map((set) => set.id),
    ),
  ]);
  const prepared = new Map(
    preparations.map((p) => [`${p.workshop_order_id}:${p.tyre_set_id}`, p]),
  );
  const season = mountedSeasonOn(input.targetDate, input.swap);

  const rows: Parameters<typeof markOtherOwners>[2] = [];
  for (const order of orders) {
    const stored = storedByVehicle.get(order.vehicle_id) ?? [];
    const { sets, source } = chooseSets(
      stored,
      linkedByOrder.get(order.id),
      season,
    );
    for (const set of sets) {
      const mark = prepared.get(`${order.id}:${set.id}`);
      const item = toItem(
        order,
        set,
        source,
        latest.get(set.id),
        mark,
        input.canReadCustomer,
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
  source: TyrePrepareSetSource,
  measurement: TyreMeasurementWithWheels | undefined,
  mark: { prepared_at: Date } | undefined,
  canReadCustomer: boolean,
): TyrePrepareItemDto {
  return {
    workshopOrderId: order.id,
    orderNumber: order.order_number,
    scheduledStartAt: (order.scheduled_start_at as Date).toISOString(),
    bayName: order.bay?.name ?? null,
    plate: order.vehicle?.plate ?? null,
    ...(canReadCustomer ? { customerName: tyreOwnerName(order.customer) } : {}),
    tyreSetId: set.id,
    setLabel: set.label,
    season: set.season,
    locationCode: set.location?.code ?? null,
    binLabel: set.bin_label,
    ...conditionOf(measurement),
    setSource: source,
    prepared: mark !== undefined,
    preparedAt: mark ? mark.prepared_at.toISOString() : null,
  };
}
