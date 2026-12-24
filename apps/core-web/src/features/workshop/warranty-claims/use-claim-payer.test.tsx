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
});
