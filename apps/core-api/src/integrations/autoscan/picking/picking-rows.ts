import type { Prisma } from '@prisma/client';
import { OUTBOUND_PICKABLE_ORDER_STATUSES } from '../../../tyre-storage/tyre-outbound-assignment.rules.js';
import { formatLocalDate } from '../../../workshop/workshop-planner.time.js';
import type { PickingRow } from './picking-lists.js';

export const assignmentSelect = {
  id: true,
  assigned_at: true,
  tyre_set_id: true,
  workshop_order_id: true,
  tyre_set: {
    select: {
      number: true,
      label: true,
      status: true,
      bin_label: true,
      location_id: true,
    },
  },
  workshop_order: {
    select: {
      order_number: true,
      status: true,
      scheduled_start_at: true,
      vehicle: { select: { plate: true } },
    },
  },
} satisfies Prisma.TyreSetOutboundAssignmentSelect;

export type PickingAssignment = Prisma.TyreSetOutboundAssignmentGetPayload<{
  select: typeof assignmentSelect;
}>;

/** The order-linked checkout of an assignment's set: where it left from and when. */
export type PickingCheckout = {
  occurred_at: Date;
  bin_label: string | null;
  from_location_id: string | null;
};

export type PickingLocation = {
  id: string;
  parent_id: string | null;
  type: string;
  code: string;
  name: string;
};

type Place = {
  rackCode: string;
  rackName: string;
  warehouse: { code: string; name: string };
};

/** The tyre warehouse of a location: its nearest warehouse ancestor, else the top of its branch. */
function placeOf(
  locationId: string | null,
  byId: ReadonlyMap<string, PickingLocation>,
): Place | null {
  const rack = locationId ? byId.get(locationId) : undefined;
  if (!rack) {
    return null;
  }
  let top = rack;
  for (
    let step = 0, node: PickingLocation | undefined = rack;
    node && step < 64;
    step += 1
  ) {
    top = node;
    if (node.type === 'warehouse') {
      break;
    }
    node = node.parent_id ? byId.get(node.parent_id) : undefined;
  }
  return {
    rackCode: rack.code,
    rackName: rack.name,
    warehouse: { code: top.code, name: top.name },
  };
}

export const isPickable = (
  assignment: PickingAssignment,
  competingOrders: number,
): boolean =>
  (OUTBOUND_PICKABLE_ORDER_STATUSES as readonly string[]).includes(
    assignment.workshop_order.status,
  ) &&
  assignment.tyre_set.status === 'IN_STORAGE' &&
  competingOrders <= 1;

type RowContext = {
  byId: ReadonlyMap<string, PickingLocation>;
  scope: ReadonlySet<string>;
  timeZone: string;
  time: Intl.DateTimeFormat;
};

/** The source rack of a line: open ones sit in the set's current rack, picked ones where the checkout left. */
const sourceOf = (
  assignment: PickingAssignment,
  checkout: PickingCheckout | undefined,
): string | null =>
  checkout
    ? (checkout.from_location_id ?? assignment.tyre_set.location_id)
    : assignment.tyre_set.location_id;

function toRow(
  assignment: PickingAssignment,
  checkout: PickingCheckout | undefined,
  context: RowContext,
): PickingRow | null {
  const locationId = sourceOf(assignment, checkout);
  const place = placeOf(locationId, context.byId);
  if (!place || !locationId || !context.scope.has(locationId)) {
    return null;
  }
  const set = assignment.tyre_set;
  const order = assignment.workshop_order;
  const startsAt = order.scheduled_start_at as Date;
  return {
    id: assignment.id,
    setNumber: set.number,
    setLabel: set.label,
    rackCode: place.rackCode,
    rackName: place.rackName,
    binLabel: checkout ? (checkout.bin_label ?? set.bin_label) : set.bin_label,
    plate: order.vehicle.plate ?? null,
    orderNumber: order.order_number,
    startsAt: startsAt.toISOString(),
    time: context.time.format(startsAt),
    pickedAt: checkout ? checkout.occurred_at.toISOString() : null,
    date: formatLocalDate(startsAt, context.timeZone),
    warehouseCode: place.warehouse.code,
    warehouseName: place.warehouse.name,
  };
}

/**
 * The picking rows of the open assignments in scope. A checkout of the assigned set for the assignment's own
 * order makes the line picked; otherwise it is open only for a stored set on a booked order that no other live
 * order claims.
 */
export function buildPickingRows(input: {
  assignments: readonly PickingAssignment[];
  checkouts: ReadonlyMap<string, PickingCheckout>;
  /** Live orders holding an open assignment of the set, by set id (the assignment's own order included). */
  competitors: ReadonlyMap<string, readonly unknown[]>;
  locations: readonly PickingLocation[];
  scope: ReadonlySet<string>;
  timeZone: string;
}): PickingRow[] {
  const context: RowContext = {
    byId: new Map(input.locations.map((l) => [l.id, l])),
    scope: input.scope,
    timeZone: input.timeZone,
    time: new Intl.DateTimeFormat('en-GB', {
      timeZone: input.timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }),
  };
  return input.assignments.flatMap((assignment) => {
    const checkout = input.checkouts.get(assignment.id);
    const competing = (input.competitors.get(assignment.tyre_set_id) ?? [])
      .length;
    if (!checkout && !isPickable(assignment, competing)) {
      return [];
    }
    const row = toRow(assignment, checkout, context);
    return row ? [row] : [];
  });
}
