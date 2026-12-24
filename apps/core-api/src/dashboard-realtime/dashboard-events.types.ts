import type { PermissionId } from '../permissions/permission-catalogue.js';

export const DASHBOARD_ENTITY_UPDATED_EVENT = 'entity_updated';
export const AUTH_CLAIMS_UPDATED_EVENT = 'auth:claims_updated';
export const SITE_CONTEXT_UPDATED_EVENT = 'site:context_updated';
export const SITE_ACCESS_SCOPE_UPDATED_EVENT = 'site:access_scope_updated';
export const STOCK_TRANSFER_UPDATED_EVENT = 'stock_transfer_updated';

export type DashboardEntityType =
  | 'PURCHASE_ORDER'
  | 'PURCHASE_INVOICE'
  | 'WORKSHOP_ORDER'
  | 'WORKSHOP_TASK'
  | 'WORKSHOP_TASK_LINE_ITEM'
  | 'WORKSHOP_MEDIA'
  | 'LABOR_ENTRY'
  | 'SALES_ORDER'
  | 'CATALOG_ITEM'
  | 'CUSTOMER'
  | 'VENDOR'
  | 'VEHICLE'
  | 'VEHICLE_PURCHASE'
  | 'VEHICLE_SALE'
  | 'ATTENDANCE_EVENT'
  | 'LEAVE_REQUEST'
  | 'EMPLOYEE_WORK_SCHEDULE'
  | 'PARTS_RESERVATION'
  | 'PARTS_REQUISITION'
  | 'INVOICE'
  | 'CREDIT_NOTE'
  | 'PAYMENT'
  | 'FISCAL_RECEIPT'
  | 'SAVED_VIEW'
  | 'TYRE_SET'
  | 'WORKSHOP_BOOKING_REQUEST'
  | 'LOANER_VEHICLE'
  | 'LOANER_BOOKING'
  | 'EMPLOYEE'
  | 'BANK_TRANSACTION'
  | 'REVENUE_GROUP'
  | 'INVENTORY_STOCK'
  | 'STORAGE_LOCATION'
  | 'INVENTORY_COUNT'
  | 'BAY'
  | 'SITE'
  | 'CUSTOMER_NOTE'
  | 'SIGNATURE_REQUEST'
  | 'ESTIMATE'
  /** The current legacy open items snapshot changed (publish or restore): one event, `entityId` is the current run (AUT-2985). */
  | 'LEGACY_OPEN_ITEM_SNAPSHOT'
  /** "The open workshop capacity may have changed": no model and no id, only the signal (AUT-3829). */
  | 'WORKSHOP_CAPACITY';

export type DashboardEntityAction = 'CREATED' | 'UPDATED' | 'DELETED';

interface DashboardEntityUpdatedBase {
  type: DashboardEntityType;
  action: DashboardEntityAction;
  /** Present on SAVED_VIEW events (slim payload: id and list_path only, no name or href). */
  listPath?: string;
  /** Balance day of a published legacy open items snapshot (ISO date, AUT-2985). */
  asOf?: string;
  /** Payment or fiscal receipt status when applicable. */
  status?: string;
  /** Present when the event was emitted to a site room (ADR-0022). */
  siteId?: string;
}

/** Every event names the changed row; only the over-cap summary of a bulk write has no single id (AUT-2508). */
export type DashboardEntityUpdatedFields =
  | (DashboardEntityUpdatedBase & { entityId: string; bulk?: undefined })
  | (DashboardEntityUpdatedBase & { entityId?: undefined; bulk: true });

export type DashboardEntityUpdatedPayload = DashboardEntityUpdatedFields & {
  timestamp: string;
};

export interface AuthClaimsUpdatedPayload {
  /** AUT-3221: set when the user switched tenant. */
  activeTenantId?: string;
  reason: 'membership-updated';
  timestamp: string;
}

export interface SiteContextUpdatedPayload {
  /** AUT-3221: set when the event comes from a tenant change, not from a site switch. */
  switchedTenantId?: string;
  siteId: string | null;
  timestamp: string;
}

export interface SiteAccessScopeUpdatedPayload {
  timestamp: string;
}

/**
 * AUT-2530: entity types whose events reach only the sockets of the site room whose member holds the permission
 * (resolved per socket, so TECH never receives them) and that must always carry `entityId` and `siteId`.
 * The tenant-wide types below are the exception: their rows belong to no site.
 */
export const PERMISSION_GATED_ENTITY_TYPES: Partial<
  Record<DashboardEntityType, PermissionId>
> = {
  ESTIMATE: 'workshop.estimate.read',
  LEGACY_OPEN_ITEM_SNAPSHOT: 'legacy_open_item.read',
};

/** Permission-gated types without a site: delivered to the permitted sockets of the tenant room (AUT-2985). */
export const TENANT_WIDE_GATED_ENTITY_TYPES: ReadonlySet<DashboardEntityType> =
  new Set(['LEGACY_OPEN_ITEM_SNAPSHOT']);

export type EmitDashboardEntityUpdatedInput = DashboardEntityUpdatedFields & {
  /**
   * Firebase uids of the TECH users that may receive the event (assigned mechanic, employee concerned). Routing
   * only: the service strips it, it never reaches a client.
   */
  techRecipients?: readonly string[];
};

/**
 * Ruling 36/43: same-GmbH transfer mutations reach permitted members of both
 * endpoint sites. Source-bin fields are redacted per recipient before delivery.
 */
export interface StockTransferRecipient {
  firebaseUid: string;
  /** Database user id: the only id `requestedByMe` is compared with. */
  userId: string;
  includeSourceBin: boolean;
}

export interface StockTransferUpdatedPayload {
  action: 'CREATED' | 'UPDATED';
  transfer: Record<string, unknown>;
  timestamp: string;
}

export interface EmitStockTransferUpdatedInput {
  action: 'CREATED' | 'UPDATED';
  fromSiteId: string;
  toSiteId: string;
  transfer: Record<string, unknown>;
  recipients: StockTransferRecipient[];
}
