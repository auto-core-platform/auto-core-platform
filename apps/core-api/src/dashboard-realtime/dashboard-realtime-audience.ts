import type {
  DashboardEntityType,
  DashboardEntityUpdatedPayload,
} from './dashboard-events.types.js';
import {
  SITE_ROOM_PREFIX,
  type SocketRoomReassignable,
} from './dashboard-redis.adapter.js';

export const TENANT_ROOM_PREFIX = 'tenant_';
export const USER_ROOM_PREFIX = 'user_';
/** Every TECH socket of a tenant: the base room emit excludes it. */
export const TECH_ROOM_PREFIX = 'tech_';
/**
 * The TECH sockets of one user: the only way a TECH socket gets an event (own task, own attendance).
 * `techuser_<uid>` takes events without a site; `techuser_<siteId>:<uid>` takes the events of one site and is joined
 * for the sites the user has an active membership in only (AUT-2508 R30: no TECH event of another site).
 */
export const TECH_USER_ROOM_PREFIX = 'techuser_';

export function techUserRoom(userId: string, siteId?: string): string {
  return siteId
    ? `${TECH_USER_ROOM_PREFIX}${siteId}:${userId}`
    : `${TECH_USER_ROOM_PREFIX}${userId}`;
}
/** Office and HR roles (permission hr.attendance.read): the audience of HR events. */
export const HR_ROOM_PREFIX = 'hr_';
/** ACCOUNTING sockets of a tenant: left out of the events of entity types ACCOUNTING may not read (AUT-2752). */
export const ACCOUNTING_ROOM_PREFIX = 'accounting_';

/** Entity types for which ACCOUNTING holds no read permission (ids only, but still outside its rights). */
const ACCOUNTING_EXCLUDED_TYPES: ReadonlySet<DashboardEntityType> = new Set([
  'PURCHASE_ORDER',
  'CATALOG_ITEM',
  'INVENTORY_STOCK',
  'STORAGE_LOCATION',
  'VEHICLE',
  'VEHICLE_PURCHASE',
  'BAY',
  'PARTS_RESERVATION',
  'PARTS_REQUISITION',
  'WORKSHOP_CAPACITY',
  'WORKSHOP_TASK',
  'WORKSHOP_TASK_LINE_ITEM',
  'LABOR_ENTRY',
]);

/**
 * Who may receive an event type (AUT-2508, Security Watch: allowlist for TECH, default-deny, checked on every emit).
 * - `techVisible`: a TECH socket may receive it, but only through `techRecipients` (the assigned mechanic or the
 *   employee concerned). Never through the tenant or site room.
 * - `hr`: attendance-like data. It goes to the HR room and the `techRecipients`, never to the tenant or site room.
 * The record is exhaustive: a new DashboardEntityType does not compile until it has an entry here.
 */
type AudienceRule = { techVisible: boolean; hr: boolean };

const OFFICE: AudienceRule = { techVisible: false, hr: false };
const OFFICE_AND_ASSIGNED_TECH: AudienceRule = { techVisible: true, hr: false };
const HR_AND_SELF: AudienceRule = { techVisible: true, hr: true };
const HR_ONLY: AudienceRule = { techVisible: false, hr: true };

export const ENTITY_AUDIENCE: Record<DashboardEntityType, AudienceRule> = {
  PURCHASE_ORDER: OFFICE,
  PURCHASE_INVOICE: OFFICE,
  WORKSHOP_ORDER: OFFICE_AND_ASSIGNED_TECH,
  WORKSHOP_TASK: OFFICE_AND_ASSIGNED_TECH,
  WORKSHOP_TASK_LINE_ITEM: OFFICE_AND_ASSIGNED_TECH,
  WORKSHOP_MEDIA: OFFICE_AND_ASSIGNED_TECH,
  LABOR_ENTRY: OFFICE_AND_ASSIGNED_TECH,
  SALES_ORDER: OFFICE,
  CATALOG_ITEM: OFFICE,
  CUSTOMER: OFFICE,
  VENDOR: OFFICE,
  VEHICLE: OFFICE,
  VEHICLE_PURCHASE: OFFICE,
  VEHICLE_SALE: OFFICE,
  ATTENDANCE_EVENT: HR_AND_SELF,
  LEAVE_REQUEST: HR_AND_SELF,
  EMPLOYEE_WORK_SCHEDULE: HR_ONLY,
  PARTS_RESERVATION: OFFICE_AND_ASSIGNED_TECH,
  PARTS_REQUISITION: OFFICE_AND_ASSIGNED_TECH,
  INVOICE: OFFICE,
  CREDIT_NOTE: OFFICE,
  PAYMENT: OFFICE,
  FISCAL_RECEIPT: OFFICE,
  SAVED_VIEW: OFFICE,
  TYRE_SET: OFFICE,
  WORKSHOP_BOOKING_REQUEST: OFFICE,
  LOANER_VEHICLE: OFFICE,
  LOANER_BOOKING: OFFICE,
  EMPLOYEE: HR_ONLY,
  BANK_TRANSACTION: OFFICE,
  REVENUE_GROUP: OFFICE,
  INVENTORY_STOCK: OFFICE,
  STORAGE_LOCATION: OFFICE,
  INVENTORY_COUNT: OFFICE,
  BAY: OFFICE,
  SITE: OFFICE,
  // Customer notes are office data; the event carries the customer id only, never the note text (AUT-2675).
  CUSTOMER_NOTE: OFFICE,
  // A signature request event names the request id and site only; no signee, link or document data (AUT-2735).
  SIGNATURE_REQUEST: OFFICE,
  // Delivered per socket by permission (workshop.estimate.read) in the gateway, site room only; TECH never (AUT-2530).
  ESTIMATE: OFFICE,
  // The roles with workshop.capacity.read; it names no row, so HR changes stay private (AUT-3829).
  WORKSHOP_CAPACITY: OFFICE,
  // Delivered per socket by permission (legacy_open_item.read) in the gateway, tenant room; TECH never (AUT-2985).
  LEGACY_OPEN_ITEM_SNAPSHOT: OFFICE,
};

export type EntityDelivery = {
  rooms: string | string[];
  /** Rooms whose members are left out of this delivery. */
  except?: string | string[];
};

/** The deliveries of one `entity_updated` event; the gateway sends each as one Socket.IO emit. */
export function planEntityDelivery(
  tenantId: string,
  payload: Pick<DashboardEntityUpdatedPayload, 'type' | 'siteId'>,
  techRecipients: readonly string[] = [],
): EntityDelivery[] {
  const rule = ENTITY_AUDIENCE[payload.type];
  const techRooms = rule.techVisible
    ? techRecipients.map((uid) => techUserRoom(uid, payload.siteId))
    : [];
  if (rule.hr) {
    return [{ rooms: [`${HR_ROOM_PREFIX}${tenantId}`, ...techRooms] }];
  }
  const base = payload.siteId
    ? `${SITE_ROOM_PREFIX}${payload.siteId}`
    : `${TENANT_ROOM_PREFIX}${tenantId}`;
  const techRoom = `${TECH_ROOM_PREFIX}${tenantId}`;
  const deliveries: EntityDelivery[] = [
    {
      rooms: base,
      except: ACCOUNTING_EXCLUDED_TYPES.has(payload.type)
        ? [techRoom, `${ACCOUNTING_ROOM_PREFIX}${tenantId}`]
        : techRoom,
    },
  ];
  if (techRooms.length > 0) {
    deliveries.push({ rooms: techRooms });
  }
  return deliveries;
}

export type SocketRoomInput = {
  tenantId: string;
  userId: string;
  /** TECH, or a member without a valid role (fails closed). */
  restricted: boolean;
  canReadHr: boolean;
  accounting?: boolean;
  siteIds: readonly string[];
};

export function desiredSocketRooms(input: SocketRoomInput): Set<string> {
  const rooms = new Set<string>([
    `${TENANT_ROOM_PREFIX}${input.tenantId}`,
    `${USER_ROOM_PREFIX}${input.userId}`,
  ]);
  for (const siteId of input.siteIds) {
    rooms.add(`${SITE_ROOM_PREFIX}${siteId}`);
  }
  if (input.restricted) {
    rooms.add(`${TECH_ROOM_PREFIX}${input.tenantId}`);
    rooms.add(techUserRoom(input.userId));
    for (const siteId of input.siteIds) {
      rooms.add(techUserRoom(input.userId, siteId));
    }
  }
  if (input.accounting) {
    rooms.add(`${ACCOUNTING_ROOM_PREFIX}${input.tenantId}`);
  }
  if (input.canReadHr) {
    rooms.add(`${HR_ROOM_PREFIX}${input.tenantId}`);
  }
  return rooms;
}

const MANAGED_PREFIXES = [
  SITE_ROOM_PREFIX,
  TECH_ROOM_PREFIX,
  TECH_USER_ROOM_PREFIX,
  HR_ROOM_PREFIX,
  ACCOUNTING_ROOM_PREFIX,
];

/** Joins the missing rooms and leaves the managed rooms (site, tech, hr) the socket no longer qualifies for. */
export async function applySocketRooms(
  socket: SocketRoomReassignable,
  desired: ReadonlySet<string>,
): Promise<void> {
  const current = new Set(socket.rooms);
  for (const room of current) {
    if (
      MANAGED_PREFIXES.some((prefix) => room.startsWith(prefix)) &&
      !desired.has(room)
    ) {
      await socket.leave(room);
    }
  }
  for (const room of desired) {
    if (!current.has(room)) {
      await socket.join(room);
    }
  }
}
