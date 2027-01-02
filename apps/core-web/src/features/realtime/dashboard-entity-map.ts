import {
  BANK_RECONCILIATION_ROOT,
  BAY_ROOT,
  SITE_ROOT,
  EMPLOYEE_ROOT,
  INVENTORY_COUNT_ROOT,
  LEGACY_OPEN_ITEMS_ROOT,
  LOANER_ROOT,
  LOCATION_ROOT,
  RECEIVABLES_ROOT,
  REVENUE_GROUPS_ROOT,
} from "@/features/realtime/realtime-query-roots";
import { hashKey, type QueryKey } from "@tanstack/react-query";
import { creditNoteKeys } from "@/api/useCreditNotes";
import { consentKeys } from "@/api/customer-consent";
import { customerKeys } from "@/api/customers";
import { hrKeys } from "@/api/hr";
import { inventoryKeys } from "@/api/inventory";
import { mechanicQueueKeys } from "@/api/mechanic";
import { purchaseInvoiceKeys } from "@/api/usePurchaseInvoices";
import { purchaseOrderKeys } from "@/api/purchase-orders";
import { invoiceKeys } from "@/api/sales";
import { salesOrderKeys } from "@/api/sales-orders";
import { stockTransferKeys } from "@/api/stock-transfers";
import { vehicleKeys } from "@/api/vehicles";
import {
  vehicleGewaehrleistungKeys,
  vehicleStockKeys,
} from "@/api/vehicle-stock";
import { vendorKeys } from "@/api/vendor-keys";
import { bookingRequestKeys } from "@/api/online-booking";
import { workshopKeys } from "@/api/workshop";
import { estimateQueryRoots } from "@/api/estimate-query-keys";
import { authSessionKeys } from "@/api/auth-session";
import { tyrePrepareKeys } from "@/api/tyre-prepare";
import { TYRE_STORAGE_QUERY_ROOT } from "@/api/tyre-storage-query-root";
import { siteKeys } from "@/api/sites";
import { mePermissionKeys } from "@/api/me-permissions";
import { savedViewKeys } from "@/api/saved-views";
import { dashboardWidgetKeys } from "@/features/dashboard-widgets/dashboard-widget-keys";
import type {
  EntityUpdatedPayload,
  RealtimeEntityType,
} from "@/features/realtime/types";

type EntityInvalidationTarget = {
  dashboardSourceKeys: readonly string[];
  domainQueryKeys: readonly QueryKey[];
};

const workshopAndMechanicQueueKeys: readonly QueryKey[] = [
  workshopKeys.all,
  mechanicQueueKeys.all,
];

const entityInvalidationMap: Record<
  RealtimeEntityType,
  EntityInvalidationTarget
> = {
  PURCHASE_ORDER: {
    dashboardSourceKeys: ["purchase-orders", "parts-shortages"],
    domainQueryKeys: [purchaseOrderKeys.all],
  },
  PURCHASE_INVOICE: {
    dashboardSourceKeys: ["purchase-bills", "purchase-invoices"],
    domainQueryKeys: [purchaseInvoiceKeys.all],
  },
  WORKSHOP_ORDER: {
    dashboardSourceKeys: ["workshop-orders", "parts-shortages", "workshop-pick-list"],
    // A cancelled, ended or moved order changes "Zurück ins Regal" (AUT-4198).
    domainQueryKeys: [...workshopAndMechanicQueueKeys, tyrePrepareKeys.all],
  },
  WORKSHOP_TASK: {
    dashboardSourceKeys: ["workshop-tasks"],
    domainQueryKeys: workshopAndMechanicQueueKeys,
  },
  WORKSHOP_TASK_LINE_ITEM: {
    dashboardSourceKeys: ["workshop-task-line-items", "parts-shortages", "workshop-pick-list"],
    domainQueryKeys: workshopAndMechanicQueueKeys,
  },
  WORKSHOP_MEDIA: {
    dashboardSourceKeys: ["workshop-media"],
    domainQueryKeys: workshopAndMechanicQueueKeys,
  },
  LABOR_ENTRY: {
    dashboardSourceKeys: ["labor-entries"],
    domainQueryKeys: workshopAndMechanicQueueKeys,
  },
  SALES_ORDER: {
    dashboardSourceKeys: ["sales-orders"],
    domainQueryKeys: [salesOrderKeys.all],
  },
  STOCK_TRANSFER: {
    dashboardSourceKeys: ["stock-transfers", "parts-shortages"],
    domainQueryKeys: [stockTransferKeys.all, inventoryKeys.all],
  },
  CATALOG_ITEM: {
    dashboardSourceKeys: ["inventory"],
    domainQueryKeys: [inventoryKeys.all],
  },
  CUSTOMER: {
    dashboardSourceKeys: ["customers"],
    domainQueryKeys: [customerKeys.all],
  },
  CUSTOMER_NOTE: {
    dashboardSourceKeys: [],
    domainQueryKeys: [customerKeys.all],
  },
  // The open KVA card and the customer's privacy declaration card reload on a signature status change (AUT-2735, AUT-2736).
  SIGNATURE_REQUEST: {
    dashboardSourceKeys: [],
    domainQueryKeys: [workshopKeys.all, consentKeys.all],
  },
  VENDOR: {
    dashboardSourceKeys: ["vendors"],
    domainQueryKeys: [vendorKeys.all],
  },
  VEHICLE: {
    dashboardSourceKeys: [
      "vehicles",
      "vehicle-stock",
      "pickerl-due",
      "gewaehrleistung-due",
    ],
    domainQueryKeys: [vehicleKeys.all, vehicleStockKeys.all],
  },
  VEHICLE_PURCHASE: {
    dashboardSourceKeys: ["vehicle-stock"],
    domainQueryKeys: [vehicleStockKeys.all],
  },
  VEHICLE_SALE: {
    dashboardSourceKeys: ["vehicle-stock", "gewaehrleistung-due"],
    domainQueryKeys: [vehicleStockKeys.all, vehicleGewaehrleistungKeys.all],
  },
  ATTENDANCE_EVENT: {
    dashboardSourceKeys: [],
    domainQueryKeys: [hrKeys.all],
  },
  LEAVE_REQUEST: {
    dashboardSourceKeys: [],
    domainQueryKeys: [hrKeys.all, workshopKeys.planner()],
  },
  EMPLOYEE_WORK_SCHEDULE: {
    dashboardSourceKeys: [],
    domainQueryKeys: [hrKeys.all],
  },
  PARTS_RESERVATION: {
    dashboardSourceKeys: ["workshop-task-line-items", "parts-shortages", "workshop-pick-list"],
    domainQueryKeys: workshopAndMechanicQueueKeys,
  },
  PARTS_REQUISITION: {
    dashboardSourceKeys: ["workshop-orders", "parts-shortages", "workshop-pick-list"],
    domainQueryKeys: workshopAndMechanicQueueKeys,
  },
  INVOICE: {
    dashboardSourceKeys: ["invoices"],
    domainQueryKeys: [invoiceKeys.all, RECEIVABLES_ROOT, BANK_RECONCILIATION_ROOT],
  },
  CREDIT_NOTE: {
    // A credit note changes the open and overdue state of its invoice.
    dashboardSourceKeys: ["credit-notes", "invoices"],
    domainQueryKeys: [
      creditNoteKeys.all,
      invoiceKeys.all,
      RECEIVABLES_ROOT,
      BANK_RECONCILIATION_ROOT,
    ],
  },
  PAYMENT: {
    dashboardSourceKeys: ["invoices"],
    domainQueryKeys: [invoiceKeys.all, RECEIVABLES_ROOT, BANK_RECONCILIATION_ROOT],
  },
  WORKSHOP_BOOKING_REQUEST: {
    dashboardSourceKeys: [],
    domainQueryKeys: [bookingRequestKeys.all, workshopKeys.all],
  },
  ESTIMATE: {
    dashboardSourceKeys: ["estimates"],
    domainQueryKeys: [
      estimateQueryRoots.estimates,
      estimateQueryRoots.communications,
      estimateQueryRoots.followUps,
    ],
  },
  // A new snapshot replaces the list and every customer's sum and overdue hint (AUT-2985).
  LEGACY_OPEN_ITEM_SNAPSHOT: {
    dashboardSourceKeys: [],
    domainQueryKeys: [LEGACY_OPEN_ITEMS_ROOT],
  },
  FISCAL_RECEIPT: {
    dashboardSourceKeys: ["invoices"],
    domainQueryKeys: [invoiceKeys.all],
  },
  SAVED_VIEW: {
    dashboardSourceKeys: [],
    domainQueryKeys: [savedViewKeys.all],
  },
  TYRE_SET: {
    dashboardSourceKeys: [],
    domainQueryKeys: [tyrePrepareKeys.all, TYRE_STORAGE_QUERY_ROOT],
  },
  LOANER_VEHICLE: {
    dashboardSourceKeys: [],
    domainQueryKeys: [LOANER_ROOT, workshopKeys.all],
  },
  LOANER_BOOKING: {
    dashboardSourceKeys: [],
    domainQueryKeys: [LOANER_ROOT, workshopKeys.all],
  },
  EMPLOYEE: {
    dashboardSourceKeys: [],
    domainQueryKeys: [EMPLOYEE_ROOT, hrKeys.all],
  },
  BANK_TRANSACTION: {
    dashboardSourceKeys: [],
    domainQueryKeys: [BANK_RECONCILIATION_ROOT],
  },
  REVENUE_GROUP: {
    dashboardSourceKeys: [],
    domainQueryKeys: [REVENUE_GROUPS_ROOT],
  },
  INVENTORY_STOCK: {
    dashboardSourceKeys: [],
    domainQueryKeys: [inventoryKeys.all],
  },
  STORAGE_LOCATION: {
    dashboardSourceKeys: [],
    domainQueryKeys: [LOCATION_ROOT, inventoryKeys.all],
  },
  INVENTORY_COUNT: {
    dashboardSourceKeys: [],
    domainQueryKeys: [INVENTORY_COUNT_ROOT],
  },
  // Bays and site settings (opening hours, slot length) feed the bay list, the planner and the settings form.
  BAY: {
    dashboardSourceKeys: [],
    domainQueryKeys: [BAY_ROOT, workshopKeys.all],
  },
  SITE: {
    dashboardSourceKeys: [],
    domainQueryKeys: [SITE_ROOT, workshopKeys.all],
  },
  // Sent for every change of available hours (absence, schedule, employee, holiday, opening hours, bay; AUT-3829).
  WORKSHOP_CAPACITY: {
    dashboardSourceKeys: [],
    domainQueryKeys: [
      [...workshopKeys.all, "capacity"],
      [...workshopKeys.all, "free-slots"],
      // The planner card menu shows the capacity grid's free hours (AUT-4144).
      workshopKeys.planner(),
      // The "no holidays for this year" hint on the capacity page reads the holiday list.
      workshopKeys.holidaysAll(),
    ],
  },
};

const emptyInvalidationTarget: EntityInvalidationTarget = {
  dashboardSourceKeys: [],
  domainQueryKeys: [],
};

function getEntityInvalidationTarget(
  type: RealtimeEntityType,
): EntityInvalidationTarget {
  return entityInvalidationMap[type] ?? emptyInvalidationTarget;
}

export function getDashboardSourceKeysForEntityType(
  type: RealtimeEntityType,
): readonly string[] {
  return getEntityInvalidationTarget(type).dashboardSourceKeys;
}

/** Every widget source that some event reloads. */
export function getMappedDashboardSourceKeys(): ReadonlySet<string> {
  return new Set(
    Object.values(entityInvalidationMap).flatMap(
      (target) => target.dashboardSourceKeys,
    ),
  );
}

export function getDomainQueryKeysForEntityType(
  type: RealtimeEntityType,
): readonly QueryKey[] {
  return getEntityInvalidationTarget(type).domainQueryKeys;
}

export function getQueryKeysToInvalidateForEntityType(
  type: RealtimeEntityType,
): QueryKey[] {
  const target = getEntityInvalidationTarget(type);
  const dashboardQueryKeys = target.dashboardSourceKeys.map((sourceKey) =>
    dashboardWidgetKeys.source(sourceKey),
  );
  return [...dashboardQueryKeys, ...target.domainQueryKeys];
}

/** Invoice query families that are not one invoice's detail: lists, counts and the billable-orders backlog. */
const INVOICE_LIST_QUERY_SEGMENTS = [
  "cursor-list",
  "capped-count",
  "unpaged",
  "billable-orders",
] as const;

/**
 * Keys to invalidate for one event. An INVOICE event with an entityId reloads exactly that invoice's detail and the
 * invoice lists, not every other open invoice detail (AUT-2508). A CUSTOMER_NOTE event with an entityId reloads that
 * customer's detail family (notes and Verlauf timeline), not every customer (AUT-2675); every other event stays type-wide.
 */
export function getQueryKeysToInvalidateForEntity(
  payload: Pick<EntityUpdatedPayload, "type" | "entityId">,
): QueryKey[] {
  if (payload.type === "CUSTOMER_NOTE" && payload.entityId) {
    return [customerKeys.detail(payload.entityId)];
  }
  const keys = getQueryKeysToInvalidateForEntityType(payload.type);
  if (payload.type !== "INVOICE" || !payload.entityId) {
    return keys;
  }
  const targeted: QueryKey[] = [
    invoiceKeys.detail(payload.entityId),
    ...INVOICE_LIST_QUERY_SEGMENTS.map(
      (segment) => [...invoiceKeys.all, segment] as QueryKey,
    ),
  ];
  return [
    ...keys.filter(
      (queryKey) => hashKey(queryKey) !== hashKey(invoiceKeys.all),
    ),
    ...targeted,
  ];
}

/**
 * Every query that a realtime event can invalidate, as targeted prefixes: the domain keys of the entity map, the
 * dashboard widget data, and the session and site directory that claims and site events refresh. A reconnect
 * invalidates exactly these (never the whole cache) to catch up on events missed while the socket was away.
 */
export function getRealtimeResyncQueryKeys(): QueryKey[] {
  const unique = new Map<string, QueryKey>();
  const add = (queryKey: QueryKey) => unique.set(hashKey(queryKey), queryKey);

  for (const target of Object.values(entityInvalidationMap)) {
    target.domainQueryKeys.forEach(add);
  }
  // AUT-871: a role revoked while the socket was away closes its views after the reconnect.
  [
    dashboardWidgetKeys.all,
    authSessionKeys.all,
    siteKeys.all,
    mePermissionKeys.all,
  ].forEach(add);

  // A key under a shorter prefix in the list is covered by it: invalidating both would restart the same refetch.
  const keys = [...unique.values()];
  return keys.filter(
    (queryKey) =>
      !keys.some(
        (other) =>
          other !== queryKey &&
          other.length < queryKey.length &&
          other.every(
            (part, index) => hashKey([part]) === hashKey([queryKey[index]]),
          ),
      ),
  );
}

export function isEntityUpdatedPayload(
  value: unknown,
): value is EntityUpdatedPayload {
  if (!value || typeof value !== "object") return false;

  const candidate = value as Partial<EntityUpdatedPayload>;
  if (typeof candidate.type !== "string") return false;
  if (!Object.hasOwn(entityInvalidationMap, candidate.type)) return false;
  if (typeof candidate.timestamp !== "string") return false;

  return (
    candidate.action === "CREATED" ||
    candidate.action === "UPDATED" ||
    candidate.action === "DELETED"
  );
}

/** Dashboard widgets refetch whole row lists, so a burst of events (an import) refetches them less often than the domain queries. */
const DASHBOARD_WIDGET_WINDOW_MS = 10_000;
const DOMAIN_QUERY_WINDOW_MS = 2_000;

/** How long realtime events for this query key are coalesced into one refetch. */
export function getRealtimeInvalidationWindowMs(queryKey: QueryKey): number {
  return queryKey[0] === dashboardWidgetKeys.all[0]
    ? DASHBOARD_WIDGET_WINDOW_MS
    : DOMAIN_QUERY_WINDOW_MS;
}
