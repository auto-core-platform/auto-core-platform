import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authSessionKeys } from "@/api/auth-session";
import { subscribeTenantContextMismatch } from "@/api/tenant-write-context";
import { clearLocalSiteSwitch, markLocalSiteSwitch } from "@/api/local-site-switch";
import { bookingRequestKeys } from "@/api/online-booking";
import { customerKeys } from "@/api/customers";
import { inventoryKeys } from "@/api/inventory";
import { hrKeys } from "@/api/hr";
import { mechanicQueueKeys } from "@/api/mechanic";
import { purchaseInvoiceKeys } from "@/api/usePurchaseInvoices";
import { invoiceKeys } from "@/api/sales";
import { mePermissionKeys } from "@/api/me-permissions";
import { siteKeys } from "@/api/sites";
import { receivablesKeys } from "@/api/receivables";
import { bankReconciliationKeys } from "@/api/useBankReconciliation";
import { stockTransferKeys } from "@/api/stock-transfers";
import { dashboardWidgetKeys } from "@/features/dashboard-widgets/dashboard-widget-keys";
import { vehicleStockKeys } from "@/api/vehicle-stock";
import { workshopKeys } from "@/api/workshop";
import { workshopEstimateKeys } from "@/api/workshop-estimates";
import {
  RealtimeDashboardSyncProvider,
  resolveRealtimeConnection,
} from "./RealtimeDashboardSyncProvider";
import {
  AUTH_CLAIMS_UPDATED_EVENT,
  ENTITY_UPDATED_EVENT,
  SITE_ACCESS_SCOPE_UPDATED_EVENT,
  SITE_CONTEXT_UPDATED_EVENT,
  STOCK_TRANSFER_UPDATED_EVENT,
} from "./types";

const mocks = vi.hoisted(() => {
  const socket = {
    on: vi.fn(),
    off: vi.fn(),
    disconnect: vi.fn(),
    connect: vi.fn(),
    active: false,
  };

  return {
    io: vi.fn(() => socket),
    socket,
    useAuth: vi.fn(),
    currentUser: {
      getIdToken: vi.fn(),
    },
  };
});

vi.mock("socket.io-client", () => ({
  io: mocks.io,
}));

vi.mock("@/api/client", () => ({
  API_BASE_URL: "http://127.0.0.1:3000",
}));

vi.mock("@/auth/AuthProvider", () => ({
  useAuth: mocks.useAuth,
}));

vi.mock("@/lib/firebase", () => ({
  firebaseAuth: {
    currentUser: mocks.currentUser,
  },
  firebaseConfigMissing: false,
}));

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

function createWrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <RealtimeDashboardSyncProvider>{children}</RealtimeDashboardSyncProvider>
    </QueryClientProvider>
  );
}

describe("RealtimeDashboardSyncProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    const user = {
      uid: "user-1",
      email: "admin@autocore.com",
      displayName: "Admin",
      getIdToken: vi.fn().mockResolvedValue("initial-token"),
      getIdTokenResult: vi.fn(),
    };

    mocks.currentUser.getIdToken.mockResolvedValue("refreshed-token");
    mocks.useAuth.mockReturnValue({
      user,
      signOutUser: vi.fn().mockResolvedValue(undefined),
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("does not open a socket connection when e2e auth bypass mode is enabled", async () => {
    vi.stubEnv("VITE_E2E_SKIP_AUTH", "true");

    const queryClient = createQueryClient();

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.io).not.toHaveBeenCalled();
    });
  });

  it("uses the dedicated dev socket proxy path when only the browser origin is available", () => {
    expect(
      resolveRealtimeConnection({
        apiBaseUrl: "",
        currentOrigin: "http://localhost:5173",
      }),
    ).toEqual({
      url: "http://localhost:5173/dashboard-realtime",
      path: "/socket.io",
    });
  });

  it("uses the Hosting socket path for an empty API base in production", () => {
    expect(
      resolveRealtimeConnection({
        apiBaseUrl: "",
        currentOrigin: "https://auto-core-platform-vande.web.app",
        isDev: false,
      }),
    ).toEqual({
      url: "https://auto-core-platform-vande.web.app/dashboard-realtime",
      path: "/api/socket.io",
    });
  });

  it("uses the backend socket path when an API base URL is configured", () => {
    expect(
      resolveRealtimeConnection({
        apiBaseUrl: "http://127.0.0.1:3000",
        currentOrigin: "http://localhost:5173",
      }),
    ).toEqual({
      url: "http://127.0.0.1:3000/dashboard-realtime",
      path: "/api/socket.io",
    });
  });

  it("uses socketBaseUrl for websocket connection when apiBaseUrl is empty", () => {
    expect(
      resolveRealtimeConnection({
        apiBaseUrl: "",
        socketBaseUrl: "https://core-api-895976476759.europe-west3.run.app",
        currentOrigin: "https://auto-core-platform-vande.web.app",
      }),
    ).toEqual({
      url: "https://core-api-895976476759.europe-west3.run.app/dashboard-realtime",
      path: "/api/socket.io",
      direct: true,
    });
  });

  it("connects WebSocket first with polling fallback when VITE_SOCKET_BASE_URL points at core-api", async () => {
    vi.stubEnv("VITE_SOCKET_BASE_URL", "https://core-api-123.europe-west3.run.app/");
    const queryClient = createQueryClient();

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.io).toHaveBeenCalledWith(
        "https://core-api-123.europe-west3.run.app/dashboard-realtime",
        expect.objectContaining({
          path: "/api/socket.io",
          transports: ["websocket", "polling"],
        }),
      );
    });
  });

  it("catches up with targeted invalidations on a reconnect, not on the first connect", async () => {
    const queryClient = createQueryClient();
    const invalidateQueries = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.socket.on).toHaveBeenCalledWith("connect", expect.any(Function));
    });
    const connectHandlers = mocks.socket.on.mock.calls
      .filter(([eventName]) => eventName === "connect")
      .map(([, handler]) => handler as () => void);

    await act(async () => {
      connectHandlers.forEach((handler) => handler());
    });
    expect(invalidateQueries).not.toHaveBeenCalled();

    await act(async () => {
      connectHandlers.forEach((handler) => handler());
    });

    expect(invalidateQueries.mock.calls.length).toBeGreaterThan(0);
    for (const [filters] of invalidateQueries.mock.calls) {
      expect(filters).toEqual({ queryKey: expect.any(Array), refetchType: "active" });
      expect((filters as { queryKey: unknown[] }).queryKey.length).toBeGreaterThan(0);
    }
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: workshopKeys.all, refetchType: "active" });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["dashboard-widget-data"], refetchType: "active" });
  });

  it("connects long-polling only and presents the current Firebase ID token on each connect", async () => {
    const queryClient = createQueryClient();

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.io).toHaveBeenCalled();
    });

    const ioCalls = mocks.io.mock.calls as unknown as Array<[string, unknown]>;
    const options = ioCalls[0]?.[1] as {
      transports: string[];
      upgrade: boolean;
      auth: (callback: (data: object) => void) => void;
    };

    expect(options.transports).toEqual(["polling"]);
    expect(options.upgrade).toBe(false);

    const payload = await new Promise<object>((resolve) => options.auth(resolve));

    expect(mocks.currentUser.getIdToken).toHaveBeenCalled();
    expect(payload).toEqual({ token: "refreshed-token" });
  });

  it("reconnects the socket after a rejected handshake", async () => {
    const queryClient = createQueryClient();

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.io).toHaveBeenCalled();
    });

    const connectErrorHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === "connect_error",
    )?.[1] as ((error: Error) => void) | undefined;

    expect(connectErrorHandler).toBeDefined();

    await act(async () => {
      connectErrorHandler?.(new Error("Unauthorized"));
    });

    // The first retry is due within 1.5 s (a 1 s base plus up to 50% jitter).
    await waitFor(
      () => {
        expect(mocks.socket.connect).toHaveBeenCalled();
      },
      { timeout: 3_000 },
    );
  });

  it.each([
    [AUTH_CLAIMS_UPDATED_EVENT, { reason: "membership-updated", activeTenantId: "tenant-a", timestamp: "t" }],
    [SITE_CONTEXT_UPDATED_EVENT, { siteId: "site-1", switchedTenantId: "tenant-a", timestamp: "t" }],
  ])("hands a tenant switch from %s to the shell and resets nothing itself (AUT-3221)", async (eventName, payload) => {
    const queryClient = createQueryClient();
    const clear = vi.spyOn(queryClient, "clear");
    const listener = vi.fn();
    const unsubscribe = subscribeTenantContextMismatch(listener);

    render(<div />, { wrapper: createWrapper(queryClient) });
    await waitFor(() => expect(mocks.io).toHaveBeenCalled());
    await act(async () => {
      mocks.socket.on.mock.calls.find(([name]) => name === eventName)?.[1](payload);
    });

    expect(listener).toHaveBeenCalledWith({ kind: "moved", activeTenantId: "tenant-a" });
    expect(clear).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("refreshes claims and resets every cached query when auth claims change", async () => {
    const queryClient = createQueryClient();
    queryClient.setQueryData(authSessionKeys.user("user-1"), { activeTenant: "tenant-a" });
    queryClient.setQueryData(["customers", "list"], [{ id: "customer-1" }]);
    const cancelQueries = vi.spyOn(queryClient, "cancelQueries");
    const clear = vi.spyOn(queryClient, "clear");

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.io).toHaveBeenCalledWith(
        "http://127.0.0.1:3000/dashboard-realtime",
        expect.objectContaining({
          path: "/api/socket.io",
          transports: ["polling"],
          upgrade: false,
        }),
      );
    });

    const claimsUpdatedHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === AUTH_CLAIMS_UPDATED_EVENT,
    )?.[1] as ((payload: unknown) => void) | undefined;

    expect(claimsUpdatedHandler).toBeDefined();

    await act(async () => {
      claimsUpdatedHandler?.({
        reason: "membership-updated",
        timestamp: "2026-04-23T15:00:00.000Z",
      });
    });

    await waitFor(() => {
      expect(mocks.currentUser.getIdToken).toHaveBeenCalledWith(true);
      expect(clear).toHaveBeenCalledTimes(1);
    });

    expect(cancelQueries).toHaveBeenCalled();
    expect(cancelQueries.mock.invocationCallOrder[0]).toBeLessThan(
      clear.mock.invocationCallOrder[0],
    );
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  it("invalidates transfer queries when a stock transfer event arrives", async () => {
    const queryClient = createQueryClient();
    const invalidateQueries = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.io).toHaveBeenCalled();
    });

    const transferHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === STOCK_TRANSFER_UPDATED_EVENT,
    )?.[1];

    expect(transferHandler).toEqual(expect.any(Function));

    await act(async () => {
      transferHandler({
        action: "UPDATED",
        transfer: { id: "transfer-1" },
        timestamp: "2026-09-17T10:00:00.000Z",
      });
    });

    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: stockTransferKeys.all,
      refetchType: "active",
    });
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: inventoryKeys.all,
      refetchType: "active",
    });
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: dashboardWidgetKeys.source("stock-transfers"),
    });
    expect(invalidateQueries).not.toHaveBeenCalledWith({
      queryKey: customerKeys.all,
      refetchType: "active",
    });
  });

  // ─── entity_updated → cache invalidation (Service Advisor / task-detail) ──

  it("invalidates WORKSHOP_TASK dashboard source keys when a valid entity_updated event is received", async () => {
    const queryClient = createQueryClient();
    const invalidateQueries = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.socket.on).toHaveBeenCalledWith(
        ENTITY_UPDATED_EVENT,
        expect.any(Function),
      );
    });

    const entityUpdatedHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === ENTITY_UPDATED_EVENT,
    )?.[1] as ((payload: unknown) => void) | undefined;

    expect(entityUpdatedHandler).toBeDefined();

    await act(async () => {
      entityUpdatedHandler?.({
        type: "WORKSHOP_TASK",
        action: "UPDATED",
        entityId: "task-123",
        timestamp: "2026-05-01T10:00:00.000Z",
      });
    });

    await waitFor(() => {
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: ["dashboard-widget-data", "workshop-tasks"],
        refetchType: "active",
      });
    });
  });

  it("refetches the dashboard widgets and the customer list at most once per window while an import emits one event per row", async () => {
    const queryClient = createQueryClient();
    const invalidateQueries = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.socket.on).toHaveBeenCalledWith(
        ENTITY_UPDATED_EVENT,
        expect.any(Function),
      );
    });
    const entityUpdatedHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === ENTITY_UPDATED_EVENT,
    )?.[1] as (payload: unknown) => void;

    const widgetCalls = () =>
      invalidateQueries.mock.calls.filter(
        ([filters]) => filters?.queryKey?.[0] === "dashboard-widget-data",
      ).length;
    const customerCalls = () =>
      invalidateQueries.mock.calls.filter(
        ([filters]) => filters?.queryKey?.[0] === customerKeys.all[0],
      ).length;

    await act(async () => {
      for (let row = 0; row < 300; row += 1) {
        entityUpdatedHandler({
          type: "CUSTOMER",
          action: "CREATED",
          entityId: `customer-${row}`,
          timestamp: "2026-10-28T10:00:00.000Z",
        });
      }
    });

    expect(widgetCalls()).toBe(1);
    expect(customerCalls()).toBe(1);
    expect(widgetCalls() + customerCalls()).toBeLessThan(300);
  });

  it("invalidates HR queries when an ATTENDANCE_EVENT is received", async () => {
    const queryClient = createQueryClient();
    const invalidateQueries = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.socket.on).toHaveBeenCalledWith(
        ENTITY_UPDATED_EVENT,
        expect.any(Function),
      );
    });

    const entityUpdatedHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === ENTITY_UPDATED_EVENT,
    )?.[1] as ((payload: unknown) => void) | undefined;

    await act(async () => {
      entityUpdatedHandler?.({
        type: "ATTENDANCE_EVENT",
        action: "CREATED",
        entityId: "attendance-123",
        timestamp: "2026-08-23T08:00:00.000Z",
      });
    });

    await waitFor(() => {
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: hrKeys.all,
        refetchType: "active",
      });
    });
  });

  it("invalidates HR and planner queries when a LEAVE_REQUEST is received", async () => {
    const queryClient = createQueryClient();
    const invalidateQueries = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.socket.on).toHaveBeenCalledWith(
        ENTITY_UPDATED_EVENT,
        expect.any(Function),
      );
    });

    const entityUpdatedHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === ENTITY_UPDATED_EVENT,
    )?.[1] as ((payload: unknown) => void) | undefined;

    await act(async () => {
      entityUpdatedHandler?.({
        type: "LEAVE_REQUEST",
        action: "UPDATED",
        entityId: "leave-123",
        timestamp: "2026-08-23T08:00:00.000Z",
      });
    });

    await waitFor(() => {
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: hrKeys.all,
        refetchType: "active",
      });
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: workshopKeys.planner(),
        refetchType: "active",
      });
    });
  });

  it("invalidates HR queries when an EMPLOYEE_WORK_SCHEDULE is received", async () => {
    const queryClient = createQueryClient();
    const invalidateQueries = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.socket.on).toHaveBeenCalledWith(
        ENTITY_UPDATED_EVENT,
        expect.any(Function),
      );
    });

    const entityUpdatedHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === ENTITY_UPDATED_EVENT,
    )?.[1] as ((payload: unknown) => void) | undefined;

    await act(async () => {
      entityUpdatedHandler?.({
        type: "EMPLOYEE_WORK_SCHEDULE",
        action: "UPDATED",
        entityId: "schedule-123",
        timestamp: "2026-08-23T08:00:00.000Z",
      });
    });

    await waitFor(() => {
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: hrKeys.all,
        refetchType: "active",
      });
    });
  });

  it("invalidates the expected dashboard source keys for each known entity type", async () => {
    const queryClient = createQueryClient();
    const invalidateQueries = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.socket.on).toHaveBeenCalledWith(
        ENTITY_UPDATED_EVENT,
        expect.any(Function),
      );
    });

    const entityUpdatedHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === ENTITY_UPDATED_EVENT,
    )?.[1] as ((payload: unknown) => void) | undefined;

    expect(entityUpdatedHandler).toBeDefined();

    const entityTypeToExpectedKey: Array<[string, string]> = [
      ["WORKSHOP_TASK", "workshop-tasks"],
      ["WORKSHOP_ORDER", "workshop-orders"],
      ["WORKSHOP_TASK_LINE_ITEM", "workshop-task-line-items"],
    ];

    for (const [entityType, expectedSourceKey] of entityTypeToExpectedKey) {
      invalidateQueries.mockClear();

      await act(async () => {
        entityUpdatedHandler?.({
          type: entityType,
          action: "UPDATED",
          entityId: `entity-${entityType.toLowerCase()}`,
          timestamp: "2026-05-01T10:00:00.000Z",
        });
      });

      await waitFor(() => {
        expect(invalidateQueries).toHaveBeenCalledWith({
          queryKey: ["dashboard-widget-data", expectedSourceKey],
          refetchType: "active",
        });
      });
    }
  });

  it("does not call invalidateQueries when an entity_updated event has an invalid payload", async () => {
    const queryClient = createQueryClient();
    const invalidateQueries = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.socket.on).toHaveBeenCalledWith(
        ENTITY_UPDATED_EVENT,
        expect.any(Function),
      );
    });

    const entityUpdatedHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === ENTITY_UPDATED_EVENT,
    )?.[1] as ((payload: unknown) => void) | undefined;

    expect(entityUpdatedHandler).toBeDefined();

    await act(async () => {
      // Malformed — missing timestamp
      entityUpdatedHandler?.({ type: "WORKSHOP_TASK", action: "UPDATED" });
      // Malformed — unknown type
      entityUpdatedHandler?.({
        type: "UNKNOWN_ENTITY",
        action: "CREATED",
        timestamp: "2026-05-01T10:00:00.000Z",
      });
      // Null payload
      entityUpdatedHandler?.(null);
    });

    // The handler should early-return for malformed payloads without triggering any invalidation
    expect(invalidateQueries).not.toHaveBeenCalled();
  });

  it("invalidates workshop domain keys when a WORKSHOP_ORDER event is received", async () => {
    const queryClient = createQueryClient();
    const invalidateQueries = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.socket.on).toHaveBeenCalledWith(
        ENTITY_UPDATED_EVENT,
        expect.any(Function),
      );
    });

    const entityUpdatedHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === ENTITY_UPDATED_EVENT,
    )?.[1] as ((payload: unknown) => void) | undefined;

    expect(entityUpdatedHandler).toBeDefined();

    await act(async () => {
      entityUpdatedHandler?.({
        type: "WORKSHOP_ORDER",
        action: "UPDATED",
        entityId: "order-123",
        timestamp: "2026-05-01T10:00:00.000Z",
      });
    });

    await waitFor(() => {
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: ["dashboard-widget-data", "workshop-orders"],
        refetchType: "active",
      });
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: workshopKeys.all,
        refetchType: "active",
      });
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: mechanicQueueKeys.all,
        refetchType: "active",
      });
    });
  });

  it("invalidates purchase-invoice domain keys when a PURCHASE_INVOICE event is received", async () => {
    const queryClient = createQueryClient();
    const invalidateQueries = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.socket.on).toHaveBeenCalledWith(
        ENTITY_UPDATED_EVENT,
        expect.any(Function),
      );
    });

    const entityUpdatedHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === ENTITY_UPDATED_EVENT,
    )?.[1] as ((payload: unknown) => void) | undefined;

    expect(entityUpdatedHandler).toBeDefined();

    await act(async () => {
      entityUpdatedHandler?.({
        type: "PURCHASE_INVOICE",
        action: "CREATED",
        entityId: "invoice-123",
        timestamp: "2026-05-01T10:00:00.000Z",
      });
    });

    await waitFor(() => {
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: ["dashboard-widget-data", "purchase-bills"],
        refetchType: "active",
      });
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: ["dashboard-widget-data", "purchase-invoices"],
        refetchType: "active",
      });
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: purchaseInvoiceKeys.all,
        refetchType: "active",
      });
    });
  });

  it("reloads exactly the invoice of an INVOICE event and leaves other open invoice details alone (AUT-2508)", async () => {
    const queryClient = createQueryClient();
    const invalidateQueries = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.socket.on).toHaveBeenCalledWith(
        ENTITY_UPDATED_EVENT,
        expect.any(Function),
      );
    });
    const entityUpdatedHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === ENTITY_UPDATED_EVENT,
    )?.[1] as ((payload: unknown) => void) | undefined;

    await act(async () => {
      entityUpdatedHandler?.({
        type: "INVOICE",
        action: "UPDATED",
        entityId: "inv-1",
        timestamp: "2026-05-01T10:00:00.000Z",
      });
    });

    await waitFor(() => {
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: invoiceKeys.detail("inv-1"),
        refetchType: "active",
      });
    });
    const invalidated = invalidateQueries.mock.calls.map(
      ([filters]) => filters?.queryKey,
    );
    expect(invalidated).not.toContainEqual(invoiceKeys.all);
    expect(invalidated).not.toContainEqual(invoiceKeys.detail("inv-2"));
  });

  it("refetches the open booking-request list and the counter summary when a WORKSHOP_BOOKING_REQUEST event arrives", async () => {
    const queryClient = createQueryClient();
    const listFn = vi.fn(async () => ({ items: [] }));
    const summaryFn = vi.fn(async () => ({ count: 0, nextExpiresAt: null }));
    const unsubscribe = [
      new QueryObserver(queryClient, { queryKey: bookingRequestKeys.all, queryFn: listFn }),
      new QueryObserver(queryClient, { queryKey: bookingRequestKeys.summary(), queryFn: summaryFn }),
    ].map((observer) => observer.subscribe(() => undefined));

    render(<div />, { wrapper: createWrapper(queryClient) });
    await waitFor(() => {
      expect(mocks.socket.on).toHaveBeenCalledWith(ENTITY_UPDATED_EVENT, expect.any(Function));
    });
    await waitFor(() => {
      expect(listFn).toHaveBeenCalledTimes(1);
      expect(summaryFn).toHaveBeenCalledTimes(1);
    });
    const entityUpdatedHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === ENTITY_UPDATED_EVENT,
    )?.[1] as ((payload: unknown) => void) | undefined;

    await act(async () => {
      entityUpdatedHandler?.({
        type: "WORKSHOP_BOOKING_REQUEST",
        action: "UPDATED",
        entityId: "request-1",
        siteId: "site-1",
        status: "ACCEPTED",
        timestamp: "2026-12-10T10:00:00.000Z",
      });
    });

    await waitFor(() => {
      expect(listFn).toHaveBeenCalledTimes(2);
      expect(summaryFn).toHaveBeenCalledTimes(2);
    });
    unsubscribe.forEach((stop) => stop());
  });

  it("refetches the open estimate version and the estimate list when an ESTIMATE event of another user arrives, and leaves other views alone (AUT-2530)", async () => {
    const queryClient = createQueryClient();
    const versionFn = vi.fn(async () => ({ status: "SENT" }));
    const listFn = vi.fn(async () => ({ data: [] }));
    const otherFn = vi.fn(async () => ({ items: [] }));
    const unsubscribe = [
      new QueryObserver(queryClient, { queryKey: workshopEstimateKeys.version("version-1"), queryFn: versionFn }),
      new QueryObserver(queryClient, { queryKey: workshopEstimateKeys.lists(), queryFn: listFn }),
      new QueryObserver(queryClient, { queryKey: bookingRequestKeys.all, queryFn: otherFn }),
    ].map((observer) => observer.subscribe(() => undefined));

    render(<div />, { wrapper: createWrapper(queryClient) });
    await waitFor(() => {
      expect(mocks.socket.on).toHaveBeenCalledWith(ENTITY_UPDATED_EVENT, expect.any(Function));
    });
    await waitFor(() => {
      expect(versionFn).toHaveBeenCalledTimes(1);
      expect(listFn).toHaveBeenCalledTimes(1);
    });
    const entityUpdatedHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === ENTITY_UPDATED_EVENT,
    )?.[1] as ((payload: unknown) => void) | undefined;

    await act(async () => {
      entityUpdatedHandler?.({
        type: "ESTIMATE",
        action: "UPDATED",
        entityId: "version-1",
        siteId: "site-1",
        status: "APPROVED",
        timestamp: "2026-12-16T10:00:00.000Z",
      });
    });

    await waitFor(() => {
      expect(versionFn).toHaveBeenCalledTimes(2);
      expect(listFn).toHaveBeenCalledTimes(2);
    });
    expect(otherFn).toHaveBeenCalledTimes(1);
    unsubscribe.forEach((stop) => stop());
  });

  it.each([
    ["CREDIT_NOTE", "cn-1"],
    ["PAYMENT", "pay-1"],
    ["INVOICE", "inv-1"],
  ] as const)(
    "refetches the open receivables list and the bank reconciliation view when a %s event arrives (AUT-2663)",
    async (type, entityId) => {
      const queryClient = createQueryClient();
      const receivablesFn = vi.fn(async () => ({ pages: [] }));
      const bankFn = vi.fn(async () => ({ items: [] }));
      const unsubscribe = [
        new QueryObserver(queryClient, {
          queryKey: receivablesKeys.all,
          queryFn: receivablesFn,
        }),
        new QueryObserver(queryClient, {
          queryKey: bankReconciliationKeys.transactionsPrefix(undefined),
          queryFn: bankFn,
        }),
      ].map((observer) => observer.subscribe(() => undefined));

      render(<div />, { wrapper: createWrapper(queryClient) });
      await waitFor(() => {
        expect(mocks.socket.on).toHaveBeenCalledWith(ENTITY_UPDATED_EVENT, expect.any(Function));
      });
      await waitFor(() => {
        expect(receivablesFn).toHaveBeenCalledTimes(1);
        expect(bankFn).toHaveBeenCalledTimes(1);
      });
      const entityUpdatedHandler = mocks.socket.on.mock.calls.find(
        ([eventName]) => eventName === ENTITY_UPDATED_EVENT,
      )?.[1] as ((payload: unknown) => void) | undefined;

      await act(async () => {
        entityUpdatedHandler?.({
          type,
          action: "UPDATED",
          entityId,
          siteId: "site-1",
          timestamp: "2026-12-14T20:10:00.000Z",
        });
      });

      await waitFor(() => {
        expect(receivablesFn).toHaveBeenCalledTimes(2);
        expect(bankFn).toHaveBeenCalledTimes(2);
      });
      unsubscribe.forEach((stop) => stop());
    },
  );

  it("preserves vehicle-stock domain invalidation for vehicle stock events", async () => {
    const queryClient = createQueryClient();
    const invalidateQueries = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.socket.on).toHaveBeenCalledWith(
        ENTITY_UPDATED_EVENT,
        expect.any(Function),
      );
    });

    const entityUpdatedHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === ENTITY_UPDATED_EVENT,
    )?.[1] as ((payload: unknown) => void) | undefined;

    expect(entityUpdatedHandler).toBeDefined();

    await act(async () => {
      entityUpdatedHandler?.({
        type: "VEHICLE_PURCHASE",
        action: "UPDATED",
        entityId: "purchase-123",
        timestamp: "2026-05-01T10:00:00.000Z",
      });
    });

    await waitFor(() => {
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: ["dashboard-widget-data", "vehicle-stock"],
        refetchType: "active",
      });
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: vehicleStockKeys.all,
        refetchType: "active",
      });
    });
  });

  // ─── site:context_updated / site:access_scope_updated ──────────────────────

  it("resets every cached query, not only the old site-scoped families, on site context update", async () => {
    const queryClient = createQueryClient();
    queryClient.setQueryData(authSessionKeys.user("user-1"), { activeSiteId: "site-1" });
    queryClient.setQueryData(["customers", "list"], [{ id: "customer-1" }]);
    const cancelQueries = vi.spyOn(queryClient, "cancelQueries");
    const clear = vi.spyOn(queryClient, "clear");

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.socket.on).toHaveBeenCalledWith(
        SITE_CONTEXT_UPDATED_EVENT,
        expect.any(Function),
      );
    });

    const siteContextHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === SITE_CONTEXT_UPDATED_EVENT,
    )?.[1] as ((payload: unknown) => void) | undefined;

    expect(siteContextHandler).toBeDefined();

    await act(async () => {
      siteContextHandler?.({
        siteId: "site-1",
        timestamp: "2026-09-01T10:00:00.000Z",
      });
    });

    await waitFor(() => {
      expect(clear).toHaveBeenCalledTimes(1);
    });

    expect(cancelQueries).toHaveBeenCalled();
    expect(cancelQueries.mock.invocationCallOrder[0]).toBeLessThan(
      clear.mock.invocationCallOrder[0],
    );
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  describe("site context update and the tab that caused it", () => {
    async function mountAndGetHandler(queryClient: QueryClient) {
      render(<div />, { wrapper: createWrapper(queryClient) });
      await waitFor(() => {
        expect(mocks.socket.on).toHaveBeenCalledWith(
          SITE_CONTEXT_UPDATED_EVENT,
          expect.any(Function),
        );
      });
      return mocks.socket.on.mock.calls.find(
        ([eventName]) => eventName === SITE_CONTEXT_UPDATED_EVENT,
      )?.[1] as (payload: unknown) => void;
    }

    afterEach(() => {
      clearLocalSiteSwitch();
    });

    it("resets the cache in another tab even when its cached session already shows the new site", async () => {
      const queryClient = createQueryClient();
      queryClient.setQueryData(authSessionKeys.user("user-1"), { activeSiteId: "site-2" });
      queryClient.setQueryData(workshopKeys.all, [{ id: "order-1" }]);
      const clear = vi.spyOn(queryClient, "clear");
      const siteContextHandler = await mountAndGetHandler(queryClient);

      await act(async () => {
        siteContextHandler({ siteId: "site-2", timestamp: "2026-10-28T10:00:00.000Z" });
      });

      await waitFor(() => {
        expect(clear).toHaveBeenCalledTimes(1);
      });
      expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    });

    it("resets the cache in another tab when the site is cleared and the session already shows no site", async () => {
      const queryClient = createQueryClient();
      queryClient.setQueryData(authSessionKeys.user("user-1"), { activeSiteId: null });
      queryClient.setQueryData(inventoryKeys.all, [{ id: "part-1" }]);
      const clear = vi.spyOn(queryClient, "clear");
      const siteContextHandler = await mountAndGetHandler(queryClient);

      await act(async () => {
        siteContextHandler({ siteId: null, timestamp: "2026-10-28T10:00:00.000Z" });
      });

      await waitFor(() => {
        expect(clear).toHaveBeenCalledTimes(1);
      });
      expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    });

    it("skips only the event that answers this tab's own switch", async () => {
      const queryClient = createQueryClient();
      const clear = vi.spyOn(queryClient, "clear");
      const siteContextHandler = await mountAndGetHandler(queryClient);

      markLocalSiteSwitch("site-1");
      await act(async () => {
        siteContextHandler({ siteId: "site-1", timestamp: "2026-10-28T10:00:00.000Z" });
      });
      expect(clear).not.toHaveBeenCalled();

      // The same event again (another window switched to the same site) is not this tab's own switch.
      await act(async () => {
        siteContextHandler({ siteId: "site-1", timestamp: "2026-10-28T10:00:01.000Z" });
      });
      await waitFor(() => {
        expect(clear).toHaveBeenCalledTimes(1);
      });
    });
  });

  it("drops site-directory and /me/sites caches on site access scope update", async () => {
    const queryClient = createQueryClient();
    const invalidateQueries = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.socket.on).toHaveBeenCalledWith(
        SITE_ACCESS_SCOPE_UPDATED_EVENT,
        expect.any(Function),
      );
    });

    const accessScopeHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === SITE_ACCESS_SCOPE_UPDATED_EVENT,
    )?.[1] as ((payload: unknown) => void) | undefined;

    expect(accessScopeHandler).toBeDefined();

    await act(async () => {
      accessScopeHandler?.({
        timestamp: "2026-09-01T10:00:00.000Z",
      });
    });

    await waitFor(() => {
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: siteKeys.all,
        refetchType: "active",
      });
    });
    // AUT-4917: a role bound to a site depends on the membership there.
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: mePermissionKeys.all,
    });
  });

  it("ignores malformed site context payloads", async () => {
    const queryClient = createQueryClient();
    const clear = vi.spyOn(queryClient, "clear");

    render(<div />, { wrapper: createWrapper(queryClient) });

    await waitFor(() => {
      expect(mocks.socket.on).toHaveBeenCalledWith(
        SITE_CONTEXT_UPDATED_EVENT,
        expect.any(Function),
      );
    });

    const siteContextHandler = mocks.socket.on.mock.calls.find(
      ([eventName]) => eventName === SITE_CONTEXT_UPDATED_EVENT,
    )?.[1] as ((payload: unknown) => void) | undefined;

    await act(async () => {
      siteContextHandler?.({ siteId: 42, timestamp: "2026-09-01T10:00:00.000Z" });
      siteContextHandler?.({});
    });

    expect(clear).not.toHaveBeenCalled();
  });
});
