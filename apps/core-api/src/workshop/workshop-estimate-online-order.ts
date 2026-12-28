import {
  WorkshopCheckInStatus,
  WorkshopIntakeChannel,
  WorkshopOrderStatus,
} from '@prisma/client';

/** What the order says about whether the customer's car is, or was, in the shop (AUT-3885). */
export const ONLINE_ORDER_FACTS_SELECT = {
  status: true,
  vehicle_handed_over_at: true,
  intake_channel: true,
  check_in: { select: { status: true } },
} as const;

export type OnlineOrderFacts = {
  status?: WorkshopOrderStatus | null;
  vehicle_handed_over_at?: Date | null;
  intake_channel?: WorkshopIntakeChannel | null;
  check_in?: { status: WorkshopCheckInStatus } | null;
};

const WORK_STARTED_STATUSES: ReadonlySet<WorkshopOrderStatus> = new Set([
  WorkshopOrderStatus.IN_PROGRESS,
  WorkshopOrderStatus.COMPLETED,
  WorkshopOrderStatus.INVOICED,
]);

/**
 * Completed vehicle intake, started work or a handed-over car. `INTAKE` alone does not count: it is the default of a
 * new order, also of one taken on the phone.
 */
export function isVehicleInShop(order: OnlineOrderFacts): boolean {
  return (
    order.check_in?.status === WorkshopCheckInStatus.COMPLETED ||
    (!!order.status && WORK_STARTED_STATUSES.has(order.status)) ||
    !!order.vehicle_handed_over_at
  );
}

/**
 * Whether a private customer may order through the link (FAGG: a distance contract would need the withdrawal
 * information of AUT-4239). Companies always may. Only an explicit "not in the shop" blocks, until the car arrives.
 */
export function isOnlineOrderAllowed(
  customerType: string,
  order: OnlineOrderFacts,
): boolean {
  return (
    customerType !== 'PRIVATE' ||
    order.intake_channel !== WorkshopIntakeChannel.REMOTE_ONLY ||
    isVehicleInShop(order)
  );
}

/** The send dialog asks once per order, only for a private customer whose car was not in the shop. */
export function needsIntakeQuestion(
  customerType: string | null | undefined,
  order: OnlineOrderFacts,
): boolean {
  return (
    customerType === 'PRIVATE' &&
    !order.intake_channel &&
    !isVehicleInShop(order)
  );
}
