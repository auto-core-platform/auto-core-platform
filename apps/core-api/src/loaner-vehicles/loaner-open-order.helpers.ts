import { WorkshopOrderStatus, type Prisma } from '@prisma/client';
import { loanerVehicleOpenOrderException } from './loaner.errors.js';

const OPEN_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.SCHEDULED,
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];

type OpenOrder = {
  vehicle_id: string;
  order_number: string;
  status: WorkshopOrderStatus;
  scheduled_start_at: Date | null;
  scheduled_end_at: Date | null;
  createdAt: Date;
};

type Window = { from: Date; to: Date; asOf: Date };

export type LoanerOpenOrderPeriod = {
  orderNumber: string;
  from: Date;
  /** Missing: the order has no known end. */
  to?: Date;
};

/**
 * AUT-3996: the time an open order keeps the car. An appointment blocks its planned time; a car
 * already in the workshop is busy from now, and without end once it is overdue.
 */
function orderBlockedPeriod(
  order: OpenOrder,
  asOf: Date,
): LoanerOpenOrderPeriod {
  const planned = order.scheduled_start_at ?? order.createdAt;
  const inWorkshop = order.status !== WorkshopOrderStatus.SCHEDULED;
  const overdue =
    inWorkshop &&
    order.scheduled_end_at !== null &&
    order.scheduled_end_at <= asOf;
  return {
    orderNumber: order.order_number,
    from: inWorkshop && asOf < planned ? asOf : planned,
    to: overdue ? undefined : (order.scheduled_end_at ?? undefined),
  };
}

function periodOverlaps(
  period: LoanerOpenOrderPeriod,
  window: Pick<Window, 'from' | 'to'>,
): boolean {
  return (
    period.from < window.to &&
    (period.to === undefined || period.to > window.from)
  );
}

/** Does the order keep the car away from a loan in the window? */
export function orderBlocksWindow(order: OpenOrder, window: Window): boolean {
  return periodOverlaps(orderBlockedPeriod(order, window.asOf), window);
}

type OrderDb = Pick<Prisma.TransactionClient, 'workshopOrder'>;

/** Blocked periods per vehicle from its open workshop orders, oldest order first (tenant-scoped). */
export async function findLoanerOpenOrderPeriods(
  db: OrderDb,
  tenantId: string,
  vehicleIds: string[],
  asOf: Date,
): Promise<Map<string, LoanerOpenOrderPeriod[]>> {
  const periods = new Map<string, LoanerOpenOrderPeriod[]>();
  if (vehicleIds.length === 0) return periods;
  // site-scope-exempt: an open order at any site keeps the physical car away (AUT-3996).
  const orders = await db.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      vehicle_id: { in: vehicleIds },
      status: { in: OPEN_STATUSES },
    },
    select: {
      vehicle_id: true,
      order_number: true,
      status: true,
      scheduled_start_at: true,
      scheduled_end_at: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'asc' },
  });
  for (const order of orders) {
    const list = periods.get(order.vehicle_id) ?? [];
    list.push(orderBlockedPeriod(order, asOf));
    periods.set(order.vehicle_id, list);
  }
  return periods;
}

/** The order number that blocks the window, from the periods of one vehicle. */
export function openOrderNumberIn(
  periods: LoanerOpenOrderPeriod[] | undefined,
  window: Pick<Window, 'from' | 'to'>,
): string | undefined {
  return periods?.findLast((period) => periodOverlaps(period, window))
    ?.orderNumber;
}

/** Order number per vehicle that is blocked in the window by an open workshop order. */
export async function findLoanerOpenOrders(
  db: OrderDb,
  tenantId: string,
  vehicleIds: string[],
  window: Window,
): Promise<Map<string, string>> {
  const periods = await findLoanerOpenOrderPeriods(
    db,
    tenantId,
    vehicleIds,
    window.asOf,
  );
  const blocked = new Map<string, string>();
  for (const [vehicleId, list] of periods) {
    const orderNumber = openOrderNumberIn(list, window);
    if (orderNumber) blocked.set(vehicleId, orderNumber);
  }
  return blocked;
}

/** Rejects a loan of a car that an open workshop order occupies in the window. */
export async function assertNoOpenOrder(
  db: OrderDb,
  tenantId: string,
  vehicleId: string,
  window: Window,
): Promise<void> {
  const orders = await findLoanerOpenOrders(db, tenantId, [vehicleId], window);
  const orderNumber = orders.get(vehicleId);
  if (orderNumber) throw loanerVehicleOpenOrderException(orderNumber);
}
