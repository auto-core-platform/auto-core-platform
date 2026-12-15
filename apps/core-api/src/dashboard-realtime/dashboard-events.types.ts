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
  | 'ESTIMATE';

export type DashboardEntityAction = 'CREATED' | 'UPDATED' | 'DELETED';

export interface DashboardEntityUpdatedPayload {
  type: DashboardEntityType;
  action: DashboardEntityAction;
  entityId?: string;
  /** Present on SAVED_VIEW events (slim payload: id and list_path only, no name or href). */
  listPath?: string;
  /** Payment or fiscal receipt status when applicable. */
  status?: string;
  /** Present when the event was emitted to a site room (ADR-0022). */
  siteId?: string;
  timestamp: string;
}

export interface AuthClaimsUpdatedPayload {
  reason: 'membership-updated';
  timestamp: string;
}

export interface SiteContextUpdatedPayload {
  siteId: string | null;
  timestamp: string;
}

export interface SiteAccessScopeUpdatedPayload {
  timestamp: string;
}

/**
 * AUT-2530: entity types whose events reach only the sockets of the site room whose member holds the permission
 * (resolved per socket, so TECH never receives them) and that must always carry `entityId` and `siteId`.
 */
export const PERMISSION_GATED_ENTITY_TYPES: Partial<
  Record<DashboardEntityType, PermissionId>
> = {
  ESTIMATE: 'workshop.estimate.read',
};

export type EmitDashboardEntityUpdatedInput = Omit<
  DashboardEntityUpdatedPayload,
  'timestamp'
>;

/**
 * Ruling 36/43: same-GmbH transfer mutations reach permitted members of both
 * endpoint sites. Source-bin fields are redacted per recipient before delivery.
 */
export interface StockTransferRecipient {
  firebaseUid: string;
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
