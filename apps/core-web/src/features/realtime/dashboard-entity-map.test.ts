// @vitest-environment node
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { bookingRequestKeys } from "@/api/online-booking";
import { consentKeys } from "@/api/customer-consent";
import { customerKeys } from "@/api/customers";
import { hrKeys } from "@/api/hr";
import { employeeKeys } from "@/api/employees";
import { loanerKeys } from "@/api/loaner-vehicles";
import { bayKeys } from "@/api/bays";
import { siteKeys } from "@/api/sites";
import { bankReconciliationKeys } from "@/api/useBankReconciliation";
import { receivablesKeys } from "@/api/receivables";
import { financeKeys } from "@/api/useFinance";
import { locationKeys } from "@/api/locations";
import { inventoryCountKeys } from "@/api/inventory-counts";
import { inventoryKeys } from "@/api/inventory";
import { mechanicQueueKeys } from "@/api/mechanic";
import { purchaseInvoiceKeys } from "@/api/usePurchaseInvoices";
import { purchaseOrderKeys } from "@/api/purchase-orders";
import { salesOrderKeys } from "@/api/sales-orders";
import { stockTransferKeys } from "@/api/stock-transfers";
import { vehicleKeys } from "@/api/vehicles";
import {
  vehicleGewaehrleistungKeys,
  vehicleStockKeys,
} from "@/api/vehicle-stock";
import { vendorKeys } from "@/api/vendor-keys";
import { tyrePrepareKeys } from "@/api/tyre-prepare";
import { workshopKeys } from "@/api/workshop";
import { workshopEstimateKeys } from "@/api/workshop-estimates";
import { workshopCommunicationKeys } from "@/api/workshop-communications";
import { followUpKeys } from "@/api/follow-up";
import { invoiceKeys } from "@/api/sales";
import {
  getDashboardSourceKeysForEntityType,
  getDomainQueryKeysForEntityType,
  getMappedDashboardSourceKeys,
  getQueryKeysToInvalidateForEntity,
  getQueryKeysToInvalidateForEntityType,
  isEntityUpdatedPayload,
} from "@/features/realtime/dashboard-entity-map";
import { dashboardWidgetKeys } from "@/features/dashboard-widgets/dashboard-widget-keys";
import { dashboardWidgetSourcesByKey } from "@/features/dashboard-widgets/sources";
import type { RealtimeEntityType } from "@/features/realtime/types";

describe("dashboard realtime entity mapping", () => {
  it("maps backend entity types to dashboard source keys", () => {
    expect(getDashboardSourceKeysForEntityType("PURCHASE_ORDER")).toEqual([
      "purchase-orders",
      "parts-shortages",
    ]);
    expect(getDashboardSourceKeysForEntityType("WORKSHOP_ORDER")).toEqual([
      "workshop-orders",
      "parts-shortages",
      "workshop-pick-list",
    ]);
    expect(getDashboardSourceKeysForEntityType("CATALOG_ITEM")).toEqual([
      "inventory",
    ]);
    expect(getDashboardSourceKeysForEntityType("VEHICLE")).toEqual([
      "vehicles",
      "vehicle-stock",
      "pickerl-due",
      "gewaehrleistung-due",
    ]);
    expect(getDashboardSourceKeysForEntityType("VEHICLE_PURCHASE")).toEqual([
      "vehicle-stock",
    ]);
    expect(getDashboardSourceKeysForEntityType("VEHICLE_SALE")).toEqual([
      "vehicle-stock",
      "gewaehrleistung-due",
    ]);
  });

  it("aliases PURCHASE_INVOICE dashboard source keys to purchase-bills and purchase-invoices", () => {
    expect(getDashboardSourceKeysForEntityType("PURCHASE_INVOICE")).toEqual([
      "purchase-bills",
      "purchase-invoices",
    ]);
  });

  it("AUT-3829: a capacity signal reloads every shown capacity week, the free-slot search and the planner", () => {
    const keys = getQueryKeysToInvalidateForEntity({ type: "WORKSHOP_CAPACITY" });

    expect(keys).toEqual([
      [...workshopKeys.all, "capacity"],
      [...workshopKeys.all, "free-slots"],
      workshopKeys.planner(),
      workshopKeys.holidaysAll(),
    ]);
    const client = new QueryClient();
    const week = workshopKeys.capacity("2027-01-04", "site-a");
    const slots = workshopKeys.freeSlots({ hours: 3 });
    client.setQueryData(week, {});
    client.setQueryData(slots, {});
    const planner = workshopKeys.planner("2027-01-10T23:00:00.000Z", "2027-01-11T23:00:00.000Z");
    client.setQueryData(planner, {});
    const holidays = workshopKeys.holidays("2027-01-01", "2027-12-31");
    client.setQueryData(holidays, {});
    client.setQueryData(workshopKeys.settings(), {});
    for (const queryKey of keys) void client.invalidateQueries({ queryKey });
    expect(client.getQueryState(week)?.isInvalidated).toBe(true);
    expect(client.getQueryState(slots)?.isInvalidated).toBe(true);
    expect(client.getQueryState(holidays)?.isInvalidated).toBe(true);
    expect(client.getQueryState(planner)?.isInvalidated).toBe(true);
    expect(client.getQueryState(workshopKeys.settings())?.isInvalidated).toBe(false);
    expect(
      isEntityUpdatedPayload({
        type: "WORKSHOP_CAPACITY",
        action: "UPDATED",
        bulk: true,
        timestamp: new Date().toISOString(),
      }),
    ).toBe(true);
  });

  it("maps WORKSHOP_ORDER to workshop domain query keys", () => {
    expect(getDomainQueryKeysForEntityType("WORKSHOP_ORDER")).toEqual([
      workshopKeys.all,
      mechanicQueueKeys.all,
      tyrePrepareKeys.all,
    ]);
  });

  it("maps workshop task events to workshop and mechanic queue domain query keys", () => {
    expect(getDomainQueryKeysForEntityType("WORKSHOP_TASK")).toEqual([
      workshopKeys.all,
      mechanicQueueKeys.all,
    ]);
    expect(getDomainQueryKeysForEntityType("WORKSHOP_TASK_LINE_ITEM")).toEqual([
      workshopKeys.all,
      mechanicQueueKeys.all,
    ]);
    expect(getDomainQueryKeysForEntityType("WORKSHOP_MEDIA")).toEqual([
      workshopKeys.all,
      mechanicQueueKeys.all,
    ]);
    expect(getDomainQueryKeysForEntityType("LABOR_ENTRY")).toEqual([
      workshopKeys.all,
      mechanicQueueKeys.all,
    ]);
  });

  it("maps PURCHASE_INVOICE to purchase-invoice domain query keys", () => {
    expect(getDomainQueryKeysForEntityType("PURCHASE_INVOICE")).toEqual([
      purchaseInvoiceKeys.all,
    ]);
  });

  it("maps remaining entity types to their domain query-key factories", () => {
    expect(getDomainQueryKeysForEntityType("PURCHASE_ORDER")).toEqual([
      purchaseOrderKeys.all,
    ]);
    expect(getDomainQueryKeysForEntityType("SALES_ORDER")).toEqual([
      salesOrderKeys.all,
    ]);
    expect(getDomainQueryKeysForEntityType("CATALOG_ITEM")).toEqual([
      inventoryKeys.all,
    ]);
    expect(getDomainQueryKeysForEntityType("CUSTOMER")).toEqual([
      customerKeys.all,
    ]);
    expect(getDomainQueryKeysForEntityType("VENDOR")).toEqual([vendorKeys.all]);
    expect(getDomainQueryKeysForEntityType("WORKSHOP_BOOKING_REQUEST")).toEqual(
      [bookingRequestKeys.all, workshopKeys.all],
    );
  });

  it("maps ESTIMATE events to the estimate, communication and follow-up queries and the estimates widget (AUT-2530, AUT-2865)", () => {
    expect(getDashboardSourceKeysForEntityType("ESTIMATE")).toEqual(["estimates"]);
    expect(getDomainQueryKeysForEntityType("ESTIMATE")).toEqual([
      workshopEstimateKeys.all,
      workshopCommunicationKeys.all,
      followUpKeys.all,
    ]);
    expect(
      isEntityUpdatedPayload({
        type: "ESTIMATE",
        action: "UPDATED",
        entityId: "version-1",
        timestamp: "2026-12-15T10:00:00.000Z",
      }),
    ).toBe(true);
  });

  it("maps stock transfer events to transfer and inventory query keys", () => {
    expect(getDashboardSourceKeysForEntityType("STOCK_TRANSFER")).toEqual([
      "stock-transfers",
      "parts-shortages",
    ]);
    expect(getDomainQueryKeysForEntityType("STOCK_TRANSFER")).toEqual([
      stockTransferKeys.all,
      inventoryKeys.all,
    ]);
  });

  it("preserves vehicle stock domain invalidation for vehicle events", () => {
    expect(getDomainQueryKeysForEntityType("VEHICLE")).toEqual([
      vehicleKeys.all,
      vehicleStockKeys.all,
    ]);
    expect(getDomainQueryKeysForEntityType("VEHICLE_PURCHASE")).toEqual([
      vehicleStockKeys.all,
    ]);
    expect(getDomainQueryKeysForEntityType("VEHICLE_SALE")).toEqual([
      vehicleStockKeys.all,
      vehicleGewaehrleistungKeys.all,
    ]);
  });

  it("maps HR attendance and leave requests to HR domain query keys", () => {
    expect(getDomainQueryKeysForEntityType("ATTENDANCE_EVENT")).toEqual([
      hrKeys.all,
    ]);
    expect(getDomainQueryKeysForEntityType("LEAVE_REQUEST")).toEqual([
      hrKeys.all,
      workshopKeys.planner(),
    ]);
    expect(getDomainQueryKeysForEntityType("EMPLOYEE_WORK_SCHEDULE")).toEqual([
      hrKeys.all,
    ]);
  });

  it("validates entity_updated payload shape", () => {
    expect(
      isEntityUpdatedPayload({
        type: "PURCHASE_INVOICE",
        action: "UPDATED",
        entityId: "abc",
        timestamp: "2026-03-09T17:00:00.000Z",
      }),
    ).toBe(true);

    expect(
      isEntityUpdatedPayload({
        type: "EMPLOYEE_WORK_SCHEDULE",
        action: "UPDATED",
        entityId: "schedule-1",
        timestamp: "2026-08-25T10:00:00.000Z",
      }),
    ).toBe(true);

    expect(
      isEntityUpdatedPayload({
        type: "NOT_REAL",
        action: "UPDATED",
      }),
    ).toBe(false);

    expect(
      isEntityUpdatedPayload({
        type: "PURCHASE_ORDER",
        action: "INVALID",
      }),
    ).toBe(false);

    expect(
      isEntityUpdatedPayload({
        type: "PURCHASE_INVOICE",
        action: "UPDATED",
        entityId: "abc",
        // missing timestamp
      }),
    ).toBe(false);

    expect(isEntityUpdatedPayload(null)).toBe(false);
    expect(isEntityUpdatedPayload(undefined)).toBe(false);
  });
});

describe("targeted invalidation of one invoice (AUT-2508)", () => {
  it("reloads exactly the invoice of an INVOICE event plus the lists, not every invoice detail", () => {
    const keys = getQueryKeysToInvalidateForEntity({
      type: "INVOICE",
      entityId: "inv-1",
    });

    expect(keys).toContainEqual(invoiceKeys.detail("inv-1"));
    expect(keys).toContainEqual([...invoiceKeys.all, "cursor-list"]);
    expect(keys).toContainEqual([...invoiceKeys.all, "capped-count"]);
    expect(keys).not.toContainEqual(invoiceKeys.all);
    expect(keys).not.toContainEqual(invoiceKeys.detail("inv-2"));
  });

  it("stays type-wide for a bulk summary without an id and for other entity types", () => {
    expect(
      getQueryKeysToInvalidateForEntity({ type: "INVOICE" }),
    ).toContainEqual(invoiceKeys.all);
    expect(
      getQueryKeysToInvalidateForEntity({ type: "VENDOR", entityId: "v-1" }),
    ).toEqual(getQueryKeysToInvalidateForEntityType("VENDOR"));
  });
});

describe("targeted invalidation of one customer's notes (AUT-2675)", () => {
  it("reloads the detail family (notes and Verlauf timeline) of the customer an event names, type-wide without an id", () => {
    expect(
      getQueryKeysToInvalidateForEntity({
        type: "CUSTOMER_NOTE",
        entityId: "cust-1",
      }),
    ).toEqual([customerKeys.detail("cust-1")]);
    expect(customerKeys.notes("cust-1").slice(0, 3)).toEqual(
      customerKeys.detail("cust-1"),
    );
    expect(customerKeys.activity("cust-1", ["NOTE"]).slice(0, 3)).toEqual(
      customerKeys.detail("cust-1"),
    );
    expect(
      getQueryKeysToInvalidateForEntity({ type: "CUSTOMER_NOTE" }),
    ).toEqual([customerKeys.all]);
  });
});

describe("entity types added by AUT-2508", () => {
  it.each([
    ["LOANER_VEHICLE", [loanerKeys.all, workshopKeys.all]],
    ["LOANER_BOOKING", [loanerKeys.all, workshopKeys.all]],
    ["EMPLOYEE", [employeeKeys.all, hrKeys.all]],
    ["BANK_TRANSACTION", [bankReconciliationKeys.all]],
    ["REVENUE_GROUP", [financeKeys.revenueGroups()]],
    ["INVENTORY_STOCK", [inventoryKeys.all]],
    ["STORAGE_LOCATION", [locationKeys.all, inventoryKeys.all]],
    ["INVENTORY_COUNT", [inventoryCountKeys.all]],
    ["BAY", [bayKeys.all, workshopKeys.all]],
    ["SITE", [siteKeys.all, workshopKeys.all]],
    ["CUSTOMER_NOTE", [customerKeys.all]],
    ["SIGNATURE_REQUEST", [workshopKeys.all, consentKeys.all]],
  ] as const)("maps %s to its list query keys", (type, keys) => {
    expect(getDomainQueryKeysForEntityType(type)).toEqual(keys);
  });
});

describe("open items and bank reconciliation follow finance events (AUT-2663)", () => {
  it.each(["INVOICE", "CREDIT_NOTE", "PAYMENT"] as const)(
    "%s reloads receivables and bank reconciliation",
    (type) => {
      const keys = getDomainQueryKeysForEntityType(type);
      expect(keys).toContainEqual(receivablesKeys.all);
      expect(keys).toContainEqual(bankReconciliationKeys.all);
    },
  );
});

describe("dashboard widget sources follow realtime events (AUT-2870)", () => {
  function reloadsRows(type: RealtimeEntityType, sourceKey: string) {
    const client = new QueryClient();
    const rows = dashboardWidgetKeys.rows(sourceKey, `/api/${sourceKey}`);
    client.setQueryData(rows, []);
    for (const queryKey of getQueryKeysToInvalidateForEntity({ type })) {
      void client.invalidateQueries({ queryKey });
    }
    return client.getQueryState(rows)?.isInvalidated;
  }

  it.each([
    ["VEHICLE_SALE", "gewaehrleistung-due"],
    ["VEHICLE", "gewaehrleistung-due"],
    ["CREDIT_NOTE", "invoices"],
  ] as const)("%s reloads the loaded %s widget rows", (type, sourceKey) => {
    expect(reloadsRows(type, sourceKey)).toBe(true);
  });

  it("leaves the invoice widget rows alone for an unrelated event", () => {
    expect(reloadsRows("VENDOR", "invoices")).toBe(false);
  });

  it("has at least one event for every source in sources.ts", () => {
    const mapped = getMappedDashboardSourceKeys();
    expect(
      Object.keys(dashboardWidgetSourcesByKey).filter((key) => !mapped.has(key)),
    ).toEqual([]);
  });
});
