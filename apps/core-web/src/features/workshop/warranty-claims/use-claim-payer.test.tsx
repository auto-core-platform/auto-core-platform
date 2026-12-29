import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchWithAuth } from "@/api/client";
import type { WorkshopOrder, WorkshopTask } from "@/api/types";
import { deWorkshop } from "@/test/de-workshop";
import deEnums from "../../../../../../locales/de/enums.json";
import { useClaimPayer } from "./use-claim-payer";
import { claimFixture, jsonResponse, tasks } from "./WarrantyClaimEditor.testUtils";

vi.mock("@/api/client", () => ({ fetchWithAuth: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const fetchMock = vi.mocked(fetchWithAuth);
const APPROVED = { status: "APPROVED", decisionOutcome: "APPROVED" } as const;

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

describe("useClaimPayer: Cmd+K path (AUT-4204)", () => {
  afterEach(cleanup);

  it("refuses an already invoiced target payer without a write", async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ split_invoicing_enabled: true }));
    const goodwillTasks = tasks.map((task) => ({ ...task, cost_bearer: "GOODWILL" })) as WorkshopTask[];
    const { result } = renderHook(
      () =>
        useClaimPayer({
          orderId: "order-1",
          claim: claimFixture({ type: "KULANZ", status: "REJECTED", decisionOutcome: "REJECTED" }),
          tasks: goodwillTasks,
          order: { invoices: [{ id: "inv-c", status: "ISSUED", cost_bearer: "CUSTOMER" }] as WorkshopOrder["invoices"] },
        }),
      { wrapper },
    );

    await act(async () => result.current.handlers.payCustomer());

    await vi.waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        deWorkshop.warranty.billing.payerInvoiced.replace("{{payer}}", deEnums.costBearer.CUSTOMER),
      ),
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.filter(([input]) => String(input).includes("/tasks/"))).toEqual([]);
  });

  it("asks about the prices before a claim button changes the payer (AUT-4749)", async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/price-change/preview")) {
        return jsonResponse({
          state: "state-1",
          lines: [
            {
              lineId: "l1",
              itemNo: "P",
              description: "Bremsbelag",
              manual: false,
              oldUnitPrice: "100.00",
              newUnitPrice: "92.00",
              oldDiscountPercent: null,
              newDiscountPercent: null,
            },
          ],
          unresolved: [],
          oldTotal: "100.00",
          newTotal: "92.00",
          newTotalWithManual: "92.00",
        });
      }
      return jsonResponse({ split_invoicing_enabled: true });
    });
    const { result } = renderHook(
      () => useClaimPayer({ orderId: "order-1", claim: claimFixture(APPROVED), tasks, order: { invoices: [] } }),
      { wrapper },
    );

    await act(async () => result.current.handlers.payWarranty());

    await vi.waitFor(() => expect(result.current.dialog).not.toBeNull());
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH")).toEqual([]);
    expect(toast.success).not.toHaveBeenCalled();
  });
});
