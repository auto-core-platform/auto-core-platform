import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accessForRole } from "@/access/test-access";
import { fetchWithAuth } from "@/api/client";
import type { WorkshopOrder } from "@/api/types";
import { useActionAccess } from "@/features/actions/use-action-access";
import { deWorkshop } from "@/test/de-workshop";
import { ClaimBillingWarning } from "./ClaimBillingWarning";
import { claimFixture, jsonResponse, tasks } from "./WarrantyClaimEditor.testUtils";

vi.mock("@/api/client", () => ({ fetchWithAuth: vi.fn() }));
vi.mock("@/features/actions/use-action-access", () => ({ useActionAccess: vi.fn() }));

const billing = deWorkshop.warranty.billing;
const fetchMock = vi.mocked(fetchWithAuth);
const order = { id: "order-1", tasks, invoices: [] } as unknown as WorkshopOrder;

function mockApi(claims: unknown[], options: { claimsFail?: boolean } = {}) {
  fetchMock.mockImplementation(async (input) => {
    if (String(input).includes("/api/finance/settings")) return jsonResponse({ split_invoicing_enabled: true });
    if (options.claimsFail) return jsonResponse({ message: "boom" }, 500);
    return jsonResponse({ data: claims, meta: { total: claims.length } });
  });
}

function renderWarning(billed: Partial<WorkshopOrder> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ClaimBillingWarning order={{ ...order, ...billed }} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ClaimBillingWarning (AUT-4204)", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.mocked(useActionAccess).mockReturnValue(accessForRole("SALES"));
  });
  afterEach(cleanup);

  it("names task and amount of an approved claim that the customer would still pay", async () => {
    mockApi([claimFixture({ status: "APPROVED", decisionOutcome: "APPROVED" })]);
    renderWarning();

    const warning = await screen.findByTestId("claim-billing-warning");
    expect(warning).toHaveTextContent("Kupplung");
    expect(warning).toHaveTextContent("250,00");
    expect(screen.getByRole("link", { name: billing.review })).toHaveAttribute(
      "href",
      "/workshop/orders/order-1/garantie-kulanz?claim=claim-1",
    );
  });

  it("shows nothing and reads no settings for an order without claims", async () => {
    mockApi([]);
    const { container } = renderWarning();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(container).toBeEmptyDOMElement();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("says that the claims were not checked when they cannot be read", async () => {
    mockApi([], { claimsFail: true });
    renderWarning();

    expect(await screen.findByText(billing.checkFailed)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: billing.retry })).toBeInTheDocument();
  });

  it("requests nothing for a role that may not read claims", async () => {
    vi.mocked(useActionAccess).mockReturnValue(accessForRole("ACCOUNTING"));
    mockApi([]);
    renderWarning();

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  const partly = claimFixture({
    status: "APPROVED",
    decisionOutcome: "APPROVED",
    approvedAmountNet: "100.00",
    differenceBearer: "CUSTOMER",
  });

  it("shows the difference of a partial approval before billing (AUT-4229)", async () => {
    mockApi([partly]);
    renderWarning();

    const difference = await screen.findByTestId("claim-difference");
    expect(difference).toHaveTextContent(/100,00.*von.*250,00/);
    expect(difference).toHaveTextContent(/150,00.*Kunde/);
    expect(difference).toHaveTextContent(deWorkshop.warranty.difference.notSplit);
  });

  it("drops the difference once an invoice took the claimed lines (AUT-4229)", async () => {
    mockApi([partly]);
    const { container } = renderWarning({ billedLineItemIds: ["item-labor"] });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(container).toBeEmptyDOMElement();
  });

  it("drops the difference once this round's invoice is issued (AUT-4229)", async () => {
    mockApi([partly]);
    const { container } = renderWarning({
      invoices: [{ status: "ISSUED", cost_bearer: "CUSTOMER" }] as WorkshopOrder["invoices"],
    });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(container).toBeEmptyDOMElement();
  });
});
