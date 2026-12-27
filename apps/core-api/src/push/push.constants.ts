import { EmployeeRole, NotificationEventType } from '@prisma/client';

/** A push older than this at send time is suppressed (STALE); it is also the FCM time to live (ADR-0033 §2). */
export const PUSH_STALE_MS = 60 * 60 * 1000;
export const PUSH_TTL_SECONDS = PUSH_STALE_MS / 1000;

/** A user may send this many test pushes per hour (`POST /v1/me/push/test`). */
export const PUSH_TEST_LIMIT_PER_HOUR = 5;
export const PUSH_TEST_WINDOW_MS = 60 * 60 * 1000;

/** The active devices one user keeps; the oldest are revoked beyond this when a new one registers. */
export const PUSH_MAX_ACTIVE_DEVICES_PER_USER = 10;

/** Cleanup (ADR-0033 §4): a device not seen for this long is revoked, and a revoked row is deleted after the second. */
export const PUSH_DEVICE_IDLE_MS = 60 * 24 * 60 * 60 * 1000;
export const PUSH_REVOKED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** The events a user can switch on in the notification settings (v1 list, ADR-0033 §3). */
export const PUSH_USER_EVENT_TYPES = [
  NotificationEventType.CUSTOMER_ESTIMATE_DECIDED,
  NotificationEventType.WORKSHOP_TASK_WAITING_CUSTOMER,
  NotificationEventType.WORKSHOP_ORDER_READY,
  NotificationEventType.WORKSHOP_PART_REQUESTED,
  NotificationEventType.WORKSHOP_PARTS_READY,
  NotificationEventType.WORKSHOP_FINDING_DECIDED,
  NotificationEventType.STOCK_TRANSFER_CANCELLED,
  NotificationEventType.STOCK_TRANSFER_DISCREPANCY,
  NotificationEventType.STOCK_TRANSFER_RECEIVED,
] as const;

/** The kill switch. Anything but the exact string `true` means off, so a typo fails closed. */
export function isPushEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PUSH_ENABLED?.trim() === 'true';
}

/** Events a mechanic gets on from the first device registration, so the estimate approval reaches them (AUT-2212). */
export const PUSH_MECHANIC_DEFAULT_EVENTS = [
  NotificationEventType.CUSTOMER_ESTIMATE_DECIDED,
  NotificationEventType.WORKSHOP_PARTS_READY,
  NotificationEventType.WORKSHOP_FINDING_DECIDED,
] as const;

/** Tenant role of mechanic-mode sessions. */
export const PUSH_MECHANIC_ROLE = 'TECH';

/** Roles an admin can set tenant defaults for: those that can be push recipients of an order event (AUT-2214). */
export const PUSH_DEFAULT_ROLES = [
  EmployeeRole.SERVICE_ADVISOR,
  EmployeeRole.PARTS_CLERK,
  EmployeeRole.MECHANIC,
] as const;

/**
 * Operational alerts for OWNER and ADMIN (ADR-0049 §5.5). They are not a personal choice: no setting turns them on or
 * off, so the sender skips the event choice and quiet hours for them. Membership is still checked at send time.
 */
export const PUSH_OPERATIONAL_EVENT_TYPES: readonly NotificationEventType[] = [
  NotificationEventType.AUTOSIGN_CONNECTION_PAUSED,
  NotificationEventType.AUTOSIGN_CONNECTION_RESUMED,
  // AUT-4603: the salesperson of a damaged car is told; this is no personal choice either.
  NotificationEventType.VEHICLE_ARRIVAL_FINDING,
];
