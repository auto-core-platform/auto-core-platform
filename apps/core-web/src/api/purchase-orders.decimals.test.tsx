import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { usePurchaseOrder } from "./purchase-orders";

vi.mock("./client", () => ({
  fetchWithAuth: vi.fn(async () => ({
    ok: true,
    json: async () => ({
      id: "po-1",
      items: [{ id: "i1", catalog_item_id: "c1", quantity: "5", quantity_received: "0", unit_cost: "17" }],
    }),
  })),
}));

describe("usePurchaseOrder decimals", () => {
  it("returns numeric quantities so a merge of 5 + 3 gives 8 and unreceived lines are deletable", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => usePurchaseOrder("po-1"), { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    const item = result.current.data!.items[0];
    expect(item.quantity + 3).toBe(8);
    expect(item.quantity_received === 0).toBe(true);
  });
});
