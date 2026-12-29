import {
  CustomerType,
  Prisma,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import type { WorkshopPickListRowDto } from './dto/pick-list-response.dto.js';
import type { PickApproval } from './workshop-pick-approval.js';
import { pickStageOfRow, type PickWindow } from './workshop-pick-window.js';
import { buildLineReservationsInclude } from './workshop-intake-query.helpers.js';

const Decimal = Prisma.Decimal;

/** Only what a queue row shows or is computed from (AUT-4116): no customer record, prices or costs. */
export function buildPickListSelect(tenantId: string) {
  return {
    id: true,
    order_number: true,
    status: true,
    priority: true,
    scheduled_start_at: true,
    aborted_at: true,
    staging_location_id: true,
    customer: {
      select: {
        type: true,
        company_name: true,
        first_name: true,
        last_name: true,
      },
    },
    vehicle: { select: { make: true, model: true, year: true, plate: true } },
    mechanic: { select: { name: true } },
    tasks: {
      where: { tenant_id: tenantId },
      select: {
        line_items: {
          where: { tenant_id: tenantId, type: 'PART' },
          select: {
            type: true,
            catalog_item_id: true,
            quantity: true,
            part_execution_status: true,
            pick_excluded: true,
            standard_fee_id: true,
            // AUT-4076: the queue shows "2 von 3"; one batched query per page.
            parts_reservations: buildLineReservationsInclude(tenantId),
          },
        },
      },
    },
  } satisfies Prisma.WorkshopOrderSelect;
}

export type PickListOrder = Prisma.WorkshopOrderGetPayload<{
  select: ReturnType<typeof buildPickListSelect>;
}>;

type Line = PickListOrder['tasks'][number]['line_items'][number];

const DONE_STATUSES = new Set<string>(['STAGED', 'CONSUMED']);

/** A catalog PART line; free-text lines cannot be picked (AUT-988). */
const isPickable = (line: Line) =>
  line.type === 'PART' && !!line.catalog_item_id && line.quantity.gt(0);

/** AUT-4089: a part without an article that still waits for the parts desk (see `OPEN_FREE_PART_LINE_WHERE`). */
const isOpenFreePart = (line: Line) =>
  line.type === 'PART' &&
  !line.catalog_item_id &&
  !line.pick_excluded &&
  !line.standard_fee_id &&
  line.quantity.gt(0) &&
  (!line.part_execution_status ||
    line.part_execution_status === WorkshopPartLineExecutionStatus.REQUESTED);

/** Quantity in the box or already issued. */
const pickedOf = (line: Line) =>
  line.parts_reservations.reduce(
    (sum, reservation) =>
      sum.add(reservation.quantity_staged).add(reservation.quantity_consumed),
    new Decimal(0),
  );

const isDone = (line: Line) =>
  DONE_STATUSES.has(line.part_execution_status ?? '');

function stagingState(done: number, started: number, total: number) {
  if (done === 0 && started === 0) return 'open' as const;
  return done < total ? ('partial' as const) : ('ready' as const);
}

/** Quantities of different parts are never summed, so only a lone line shows them. */
function loneLineQuantity(lines: Line[], done: number) {
  if (lines.length !== 1 || done > 0) return {};
  const picked = pickedOf(lines[0]);
  if (picked.lte(0) || picked.gte(lines[0].quantity)) return {};
  return {
    quantity: {
      picked: picked.toNumber(),
      required: lines[0].quantity.toNumber(),
    },
  };
}

/** "Bereitgestellt" and "offene Positionen" of one order. */
export function pickRowProgress(
  lines: Line[],
): Pick<WorkshopPickListRowDto, 'staging' | 'progress'> {
  const pickable = lines.filter(isPickable);
  const free = lines.filter(isOpenFreePart).length;
  const live = pickable.filter(
    (line) => line.part_execution_status !== 'CANCELLED',
  );
  const done = live.filter(isDone).length;
  const started = live.filter(
    (line) => !isDone(line) && pickedOf(line).gt(0),
  ).length;
  // Open free-text parts count as not staged, so the order never reads as complete (AUT-4089).
  const total = live.length + free;
  return {
    staging: {
      done,
      total,
      started,
      state: stagingState(done, started, total),
      ...(free === 0 ? loneLineQuantity(live, done) : {}),
    },
    progress: {
      open: live.length - done + free,
      total: pickable.length + free,
    },
  };
}

function customerName(customer: PickListOrder['customer']): string | null {
  if (!customer) return null;
  if (customer.type === CustomerType.COMPANY && customer.company_name) {
    return customer.company_name;
  }
  return `${customer.first_name ?? ''} ${customer.last_name ?? ''}`.trim();
}

export function toPickListRow(
  order: PickListOrder,
  window: PickWindow,
  approval: PickApproval | undefined,
): WorkshopPickListRowDto {
  return {
    id: order.id,
    order_number: order.order_number,
    status: order.status,
    priority: order.priority,
    customer_name: customerName(order.customer),
    vehicle: order.vehicle,
    mechanic_name: order.mechanic?.name ?? null,
    scheduled_start_at: order.scheduled_start_at,
    staging_location_id: order.staging_location_id,
    box_to_return:
      order.status === WorkshopOrderStatus.CANCELLED || !!order.aborted_at,
    pick_stage: pickStageOfRow(order, window, approval),
    pick_approval: approval ?? null,
    ...pickRowProgress(order.tasks.flatMap((task) => task.line_items)),
  };
}
