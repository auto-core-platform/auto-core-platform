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

/**
 * AUT-3996: does the order keep the car away from a loan in the window? An appointment blocks its
 * planned time; a car already in the workshop is busy from now, and without end once it is overdue.
 */
export function orderBlocksWindow(order: OpenOrder, window: Window): boolean {
  const planned = order.scheduled_start_at ?? order.createdAt;
  const inWorkshop = order.status !== WorkshopOrderStatus.SCHEDULED;
  const start = inWorkshop && window.asOf < planned ? window.asOf : planned;
  const overdue =
    inWorkshop &&
    order.scheduled_end_at !== null &&
    order.scheduled_end_at <= window.asOf;
  const end = overdue ? null : order.scheduled_end_at;
  return start < window.to && (end === null || end > window.from);
}

type OrderDb = Pick<Prisma.TransactionClient, 'workshopOrder'>;

/** Order number per vehicle that is blocked in the window by an open workshop order (tenant-scoped). */
export async function findLoanerOpenOrders(
  db: OrderDb,
  tenantId: string,
  vehicleIds: string[],
  window: Window,
): Promise<Map<string, string>> {
  if (vehicleIds.length === 0) return new Map();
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
  return new Map(
    orders
      .filter((order) => orderBlocksWindow(order, window))
      .map((order) => [order.vehicle_id, order.order_number]),
  );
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
