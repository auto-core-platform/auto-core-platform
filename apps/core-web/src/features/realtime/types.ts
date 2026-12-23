export const ENTITY_UPDATED_EVENT = "entity_updated";
export const AUTH_CLAIMS_UPDATED_EVENT = "auth:claims_updated";
export const SITE_CONTEXT_UPDATED_EVENT = "site:context_updated";
export const SITE_ACCESS_SCOPE_UPDATED_EVENT = "site:access_scope_updated";
export const STOCK_TRANSFER_UPDATED_EVENT = "stock_transfer_updated";

export type RealtimeEntityType =
  | "PURCHASE_ORDER"
  | "PURCHASE_INVOICE"
  | "WORKSHOP_ORDER"
  | "WORKSHOP_TASK"
  | "WORKSHOP_TASK_LINE_ITEM"
  | "WORKSHOP_MEDIA"
  | "LABOR_ENTRY"
  | "SALES_ORDER"
  | "STOCK_TRANSFER"
  | "CATALOG_ITEM"
  | "CUSTOMER"
  | "VENDOR"
  | "VEHICLE"
  | "VEHICLE_PURCHASE"
  | "VEHICLE_SALE"
  | "ATTENDANCE_EVENT"
  | "LEAVE_REQUEST"
  | "EMPLOYEE_WORK_SCHEDULE"
  | "PARTS_RESERVATION"
  | "PARTS_REQUISITION"
  | "INVOICE"
  | "CREDIT_NOTE"
  | "PAYMENT"
  | "FISCAL_RECEIPT"
  | "SAVED_VIEW"
  | "TYRE_SET"
  | "WORKSHOP_BOOKING_REQUEST"
  | "LOANER_VEHICLE"
  | "LOANER_BOOKING"
  | "EMPLOYEE"
  | "BANK_TRANSACTION"
  | "REVENUE_GROUP"
  | "INVENTORY_STOCK"
  | "STORAGE_LOCATION"
  | "INVENTORY_COUNT"
  | "BAY"
  | "SITE"
  | "CUSTOMER_NOTE"
  | "SIGNATURE_REQUEST"
  | "ESTIMATE"
  | "LEGACY_OPEN_ITEM_SNAPSHOT"
  | "WORKSHOP_CAPACITY";

export type RealtimeEntityAction = "CREATED" | "UPDATED" | "DELETED";

export interface EntityUpdatedPayload {
  type: RealtimeEntityType;
  action: RealtimeEntityAction;
  /** Present on every event except the summary of a bulk write above the server cap (`bulk: true`). */
  entityId?: string;
  bulk?: boolean;
  siteId?: string;
  /** Balance day of a published legacy open items snapshot (AUT-2985). */
  asOf?: string;
  timestamp: string;
}

export interface ClaimsUpdatedPayload {
  reason: "membership-updated";
  /** Set when the user switched tenant (AUT-3221). */
  activeTenantId?: string;
  timestamp: string;
}

export interface SiteContextUpdatedPayload {
  siteId: string | null;
  /** Set when the event comes from a tenant change, not from a site switch (AUT-3221). */
  switchedTenantId?: string;
  timestamp: string;
}

export interface SiteAccessScopeUpdatedPayload {
  timestamp: string;
}

export interface StockTransferUpdatedPayload {
  action: "CREATED" | "UPDATED";
  transfer: Record<string, unknown>;
  timestamp: string;
}

export function isClaimsUpdatedPayload(
  payload: unknown,
): payload is ClaimsUpdatedPayload {
  if (!payload || typeof payload !== "object") return false;

  const value = payload as Partial<ClaimsUpdatedPayload>;

  return (
    value.reason === "membership-updated" && typeof value.timestamp === "string"
  );
}

export function isSiteContextUpdatedPayload(
  payload: unknown,
): payload is SiteContextUpdatedPayload {
  if (!payload || typeof payload !== "object") return false;

  const value = payload as Partial<SiteContextUpdatedPayload>;

  return (
    (value.siteId === null || typeof value.siteId === "string") &&
    typeof value.timestamp === "string"
  );
}

export function isSiteAccessScopeUpdatedPayload(
  payload: unknown,
): payload is SiteAccessScopeUpdatedPayload {
  if (!payload || typeof payload !== "object") return false;

  const value = payload as Partial<SiteAccessScopeUpdatedPayload>;

  return typeof value.timestamp === "string";
}

export function isStockTransferUpdatedPayload(
  payload: unknown,
): payload is StockTransferUpdatedPayload {
  if (!payload || typeof payload !== "object") return false;

  const value = payload as Partial<StockTransferUpdatedPayload>;

  return (
    (value.action === "CREATED" || value.action === "UPDATED") &&
    typeof value.transfer === "object" &&
    value.transfer !== null &&
    typeof value.timestamp === "string"
  );
}
