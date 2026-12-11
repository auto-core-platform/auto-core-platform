import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  useCreateWorkshopOrder,
  useReplaceWorkshopTaskLineItems,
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

  it("loads all backend pages before applying pick eligibility filters", async () => {
    vi.mocked(fetchWithAuth)
      .mockResolvedValueOnce(
        createJsonResponse({
          data: [
            createWorkshopOrder({
              id: "scheduled-order",
              status: "SCHEDULED",
              tasks: [],
            }),
          ],
          meta: {
            total: 101,
            page: 1,
            pageSize: 100,
            pageCount: 2,
          },
        }),
      )
      .mockResolvedValueOnce(
        createJsonResponse({
          data: [
            createWorkshopOrder({
              id: "eligible-order",
              order_number: "WO-2026-0101",
            }),
          ],
          meta: {
            total: 101,
            page: 2,
            pageSize: 100,
            pageCount: 2,
          },
        }),
      );

    const queryClient = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(
      () => useWorkshopPickList({ page: 1, pageSize: 25, filters: [] }),
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(fetchWithAuth).toHaveBeenCalledTimes(2);
    expect(result.current.data?.data.map((order) => order.id)).toEqual([
      "eligible-order",
    ]);
    expect(result.current.data?.meta.total).toBe(1);
  });

  // AUT-988: the pick-list sort counted free-text PART lines, so rows sorted by numbers they did not show.
  it.each(["partLines", "pickProgress"])(
    "sorts by %s using only catalog-backed PART lines",
    async (sortField) => {
      const partLine = (id: string, catalogItemId: string | null, qty: number) => ({
        id,
        type: "PART" as const,
        catalogItemId,
        itemNo: id,
        description: id,
        qty,
        unitPrice: 10,
      });
      const withLines = (id: string, lineItems: ReturnType<typeof partLine>[]) =>
        createWorkshopOrder({
          id,
          tasks: [
            {
              id: `${id}-task`,
              title: "Service",
              lineItemsVersion: 0,
              status: "IN_PROGRESS",
              done: false,
              lineItems,
            },
          ],
        });
      vi.mocked(fetchWithAuth).mockResolvedValueOnce(
        createJsonResponse({
          data: [
            withLines("mixed-order", [
              partLine("catalog-a", "catalog-1", 1),
              partLine("free-1", null, 5),
              partLine("free-2", null, 5),
              partLine("free-3", null, 5),
            ]),
            withLines("catalog-order", [
              partLine("catalog-b", "catalog-2", 2),
              partLine("catalog-c", "catalog-3", 2),
            ]),
          ],
          meta: { total: 2, page: 1, pageSize: 100, pageCount: 1 },
        }),
      );

      const queryClient = createQueryClient();
      const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      );

      const { result } = renderHook(
        () =>
          useWorkshopPickList({
            page: 1,
            pageSize: 25,
            filters: [],
            sortField,
            sortDirection: "desc",
          }),
        { wrapper },
      );

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(result.current.data?.data.map((order) => order.id)).toEqual([
        "catalog-order",
        "mixed-order",
      ]);
    },
  );

  // AUT-2049: default order is urgency, not newest first.
  it("sorts the pick list by urgency by default: running first, then earliest start, no start last", async () => {
    const withPart = (id: string, overrides: Partial<WorkshopOrder>) =>
      createWorkshopOrder({
        id,
        tasks: [
          {
            id: `${id}-task`,
            title: "Service",
            lineItemsVersion: 0,
            status: "IN_PROGRESS",
            done: false,
            lineItems: [
              { id: `${id}-l`, type: "PART" as const, catalogItemId: "c", itemNo: "P", description: "P", qty: 1, unitPrice: 1 },
            ],
          },
        ],
        ...overrides,
      });
    vi.mocked(fetchWithAuth).mockResolvedValueOnce(
      createJsonResponse({
        data: [
          withPart("no-start-new", { createdAt: "2026-04-20T00:00:00.000Z" }),
          withPart("later", { scheduled_start_at: "2026-05-02T08:00:00.000Z", createdAt: "2026-04-19T00:00:00.000Z" }),
          withPart("sooner", { scheduled_start_at: "2026-05-01T08:00:00.000Z", createdAt: "2026-04-21T00:00:00.000Z" }),
          withPart("running", { status: "IN_PROGRESS", scheduled_start_at: "2026-05-09T08:00:00.000Z" }),
        ],
        meta: { total: 4, page: 1, pageSize: 100, pageCount: 1 },
      }),
    );
    const queryClient = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () => useWorkshopPickList({ page: 1, pageSize: 25, filters: [] }),
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data?.data.map((order) => order.id)).toEqual([
      "running",
      "sooner",
      "later",
      "no-start-new",
    ]);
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
