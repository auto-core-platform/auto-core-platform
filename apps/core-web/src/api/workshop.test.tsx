import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  useCreateWorkshopOrder,
  useReplaceWorkshopTaskLineItems,
  useUpdateWorkshopTask,
  useWorkshopPickList,
} from "./workshop";
import { fetchWithAuth } from "./client";
import type { WorkshopOrder } from "./types";
import type { ReactNode } from "react";

vi.mock("./client", () => ({
  fetchWithAuth: vi.fn(),
}));

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

function createWorkshopOrder(
  overrides: Partial<WorkshopOrder> = {},
): WorkshopOrder {
  return {
    id: overrides.id ?? "order-1",
    order_number: overrides.order_number ?? "WO-2026-0001",
    status: overrides.status ?? "INTAKE",
    purpose: overrides.purpose ?? "CUSTOMER_REPAIR",
    customer_id: "customer-1",
    customer: {
      id: "customer-1",
      type: "PRIVATE",
      first_name: "Ada",
      last_name: "Lovelace",
      email: "ada@example.com",
    },
    vehicle_id: "vehicle-1",
    vehicle: {
      id: "vehicle-1",
      make: "Audi",
      model: "A4",
      year: 2024,
    },
    odometer: 1000,
    fuel_level: 0.5,
    createdAt: "2026-04-17T00:00:00.000Z",
    tasks: [
      {
        id: "task-1",
        title: "Inspect",
        lineItemsVersion: 0,
        status: "IN_PROGRESS",
        done: false,
        lineItems: [
          {
            id: "line-1",
            type: "PART",
            catalogItemId: "catalog-1",
            itemNo: "PART-1",
            description: "Part 1",
            qty: 1,
            unitPrice: 10,
          },
        ],
      },
    ],
    ...overrides,
  };
}

function createJsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as Response;
}

describe("useReplaceWorkshopTaskLineItems", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("sends expectedLineItemsVersion and stable line ids in the PATCH body", async () => {
    const updatedOrder = createWorkshopOrder({
      tasks: [
        {
          id: "task-1",
          title: "Inspect",
          lineItemsVersion: 1,
          status: "IN_PROGRESS",
          done: false,
          lineItems: [
            {
              id: "line-1",
              type: "LABOR",
              itemNo: "GEN-001",
              description: "General labor",
              qty: 1,
              unitPrice: 50,
            },
          ],
        },
      ],
    });

    vi.mocked(fetchWithAuth).mockResolvedValue(
      createJsonResponse(updatedOrder),
    );

    const queryClient = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useReplaceWorkshopTaskLineItems(), {
      wrapper,
    });

    await result.current.mutateAsync({
      orderId: "order-1",
      taskId: "task-1",
      expectedLineItemsVersion: 0,
      items: [
        {
          id: "line-1",
          type: "LABOR",
          itemNo: "GEN-001",
          description: "General labor",
          qty: 1,
          unitPrice: 50,
          standardAw: null,
          actualHours: null,
          internalCostRate: null,
        },
      ],
    });

    expect(fetchWithAuth).toHaveBeenCalledWith(
      "/api/workshop/orders/order-1/tasks/task-1/line-items",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({
          expectedLineItemsVersion: 0,
          items: [
            {
              id: "line-1",
              type: "LABOR",
              itemNo: "GEN-001",
              description: "General labor",
              qty: 1,
              unitPrice: 50,
              standardAw: null,
              actualHours: null,
              internalCostRate: null,
            },
          ],
        }),
      }),
    );
  });

  it("surfaces backend validation errors with HTTP status", async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(
      createJsonResponse(
        { message: "expectedLineItemsVersion must be an integer" },
        false,
        400,
      ),
    );

    const queryClient = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useReplaceWorkshopTaskLineItems(), {
      wrapper,
    });

    await expect(
      result.current.mutateAsync({
        orderId: "order-1",
        taskId: "task-1",
        expectedLineItemsVersion: 0,
        items: [],
      }),
    ).rejects.toMatchObject({
      message: "Die Anfrage konnte nicht verarbeitet werden.",
      status: 400,
    });
  });
});

describe("useWorkshopPickList", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("loads one page from the pick-list endpoint with a single request", async () => {
    vi.mocked(fetchWithAuth).mockResolvedValueOnce(
      createJsonResponse({
        data: [createWorkshopOrder({ id: "eligible-order", order_number: "WO-2026-0101" })],
        meta: { total: 250, page: 3, pageSize: 25, pageCount: 10 },
      }),
    );

    const queryClient = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(
      () =>
        useWorkshopPickList({
          page: 3,
          pageSize: 25,
          search: "WO-2026",
          sortField: "partLines",
          sortDirection: "desc",
          filters: [],
        }),
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(fetchWithAuth).toHaveBeenCalledTimes(1);
    const url = String(vi.mocked(fetchWithAuth).mock.calls[0][0]);
    expect(url.startsWith("/api/workshop/pick-list?")).toBe(true);
    const params = new URL(url, "http://localhost").searchParams;
    expect(params.get("page")).toBe("3");
    expect(params.get("pageSize")).toBe("25");
    expect(params.get("search")).toBe("WO-2026");
    expect(params.get("sortField")).toBe("partLines");
    expect(params.get("sortDirection")).toBe("desc");
    expect(result.current.data?.data.map((order) => order.id)).toEqual(["eligible-order"]);
    expect(result.current.data?.meta).toEqual({ total: 250, page: 3, pageSize: 25, pageCount: 10 });
  });

  it("sends the priority facet of the pick queue to the API", async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(createJsonResponse({ data: [], meta: {} }));
    const queryClient = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(
      () => useWorkshopPickList({ page: 1, pageSize: 10, filters: [{ field: "priority", value: "URGENT,HIGH" }] }),
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    const url = String(vi.mocked(fetchWithAuth).mock.calls[0][0]);
    expect(new URL(url, "http://localhost").searchParams.get("priority")).toBe("URGENT,HIGH");
  });

  it("surfaces an error when the pick-list request fails", async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(createJsonResponse({}, false, 500));
    const queryClient = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(
      () => useWorkshopPickList({ page: 1, pageSize: 25, filters: [] }),
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
    expect(fetchWithAuth).toHaveBeenCalledTimes(1);
  });

  it("surfaces backend error messages when creating workshop orders", async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(
      createJsonResponse(
        { message: "Finance settings update failed" },
        false,
        500,
      ),
    );

    const queryClient = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useCreateWorkshopOrder(), { wrapper });

    await expect(
      result.current.mutateAsync({
        customerId: "customer-1",
        vehicleId: "vehicle-1",
        odometer: 0,
        fuelLevel: 50,
      }),
    ).rejects.toMatchObject({
      message: "Ein unerwarteter Fehler ist aufgetreten. Bitte versuchen Sie es erneut.",
      status: 500,
    });
  });
});

describe("useUpdateWorkshopTask", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("reloads the order when the task is gone (AUT-4067)", async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(createJsonResponse({ message: "Task not found" }, false, 404));
    const queryClient = createQueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useUpdateWorkshopTask(), { wrapper });

    await expect(
      result.current.mutateAsync({ orderId: "order-1", taskId: "task-1", mechanicNotes: "x" }),
    ).rejects.toMatchObject({ status: 404 });

    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["workshop", "order", "order-1"] });
  });
});
