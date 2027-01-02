import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchWithAuth } from "@/api/client";
import type { WarrantyClaimOverviewRow } from "@/api/warranty-claim-overview";
import { jsonResponse } from "@/features/workshop/warranty-claims/claim-fixtures.testUtils";
import { deWorkshop } from "@/test/de-workshop";
import WarrantyClaimOverview from "./WarrantyClaimOverview";

const switchSite = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/api/client", () => ({ fetchWithAuth: vi.fn() }));
vi.mock("@/api/sites", () => ({
  useMySites: () => ({ data: [{ id: "site-1" }, { id: "site-2" }] }),
  useSetActiveSite: () => ({ mutateAsync: switchSite, isPending: false }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const fetchMock = vi.mocked(fetchWithAuth);
const copy = deWorkshop.warrantyOverview;
const OPEN = "DRAFT%2CSUBMITTED_EXTERNALLY%2CAPPROVED%2CREJECTED";

function row(
  patch: Partial<WarrantyClaimOverviewRow> = {},
): WarrantyClaimOverviewRow {
  return {
    id: "claim-1",
    workshopOrderId: "order-1",
    orderNumber: "WO-0001",
    siteId: "site-1",
    siteName: "Wien",
    isActiveSite: true,
    vehicleName: "VW Golf",
    vehiclePlate: "W-123AB",
    type: "GARANTIE",
    status: "DRAFT",
    claimedAmountNet: "360.00",
    submitByDate: "2000-01-01",
    followUpDate: null,
    createdAt: "2000-01-01T08:00:00.000Z",
    ...patch,
  };
}

const page = (
  data: WarrantyClaimOverviewRow[],
  total = data.length,
  number = 1,
) => jsonResponse({ data, meta: { total, page: number, pageSize: 50 } });

function Location() {
  const location = useLocation();
  return <p data-testid="location">{location.pathname + location.search}</p>;
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/workshop/warranty-claims"]}>
        <Routes>
          <Route
            path="/workshop/warranty-claims"
            element={<WarrantyClaimOverview />}
          />
          <Route path="*" element={null} />
        </Routes>
        <Location />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const requested = () => fetchMock.mock.calls.map(([url]) => String(url));

beforeEach(() => {
  fetchMock.mockReset();
  switchSite.mockClear();
});
afterEach(cleanup);

describe("WarrantyClaimOverview (AUT-4231)", () => {
  it("asks for the open claims and shows order, amount and the overdue day", async () => {
    fetchMock.mockResolvedValue(page([row()]));
    renderPage();

    expect((await screen.findAllByText("WO-0001")).length).toBeGreaterThan(0);
    expect(requested()[0]).toBe(
      `/api/workshop/warranty-claims?page=1&status=${OPEN}`,
    );
    expect(screen.getAllByText(/360,00/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(copy.overdue).length).toBeGreaterThan(0);
  });

  it("filters by one status", async () => {
    fetchMock.mockImplementation(async () => page([]));
    renderPage();

    fireEvent.click(
      screen.getByRole("button", {
        name: deWorkshop.warranty.statusFilter.CLOSED,
      }),
    );

    await waitFor(() =>
      expect(requested()).toContain(
        "/api/workshop/warranty-claims?page=1&status=CLOSED",
      ),
    );
    expect(screen.getByTestId("location")).toHaveTextContent("?status=CLOSED");
    expect(await screen.findByText(copy.empty)).toBeInTheDocument();
  });

  it("says that loading failed and reads again on retry", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ message: "kaputt" }, 500))
      .mockImplementation(async () => page([]));
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: copy.retry }));

    expect(await screen.findByText(copy.empty)).toBeInTheDocument();
    expect(requested()).toHaveLength(2);
  });

  it("loads the next block on request", async () => {
    fetchMock.mockImplementation(async (url) =>
      String(url).includes("page=2")
        ? page([row({ id: "claim-2", orderNumber: "WO-0002" })], 51, 2)
        : page([row()], 51),
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: copy.loadMore }));

    expect((await screen.findAllByText("WO-0002")).length).toBeGreaterThan(0);
    expect(
      screen.queryByRole("button", { name: copy.loadMore }),
    ).not.toBeInTheDocument();
  });

  it("reads the loaded block again before the next one and lists a repeated claim once", async () => {
    fetchMock.mockImplementation(async (url) =>
      String(url).includes("page=2")
        ? page([row(), row({ id: "claim-2", orderNumber: "WO-0002" })], 51, 2)
        : page([row()], 51),
    );
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: copy.loadMore }));
    const once = (await screen.findAllByText("WO-0002")).length;

    expect(screen.getAllByText("WO-0001")).toHaveLength(once);
    expect(
      requested().map((url) =>
        new URL(url, "http://x").searchParams.get("page"),
      ),
    ).toEqual(["1", "1", "2"]);
  });

  it("asks before switching to the site of the order, then opens the claim", async () => {
    fetchMock.mockResolvedValue(
      page([row({ isActiveSite: false, siteId: "site-2", siteName: "Graz" })]),
    );
    renderPage();

    fireEvent.click((await screen.findAllByText("WO-0001"))[0]!);
    expect(switchSite).not.toHaveBeenCalled();
    fireEvent.click(
      await screen.findByRole("button", { name: copy.switchSite.confirm }),
    );

    await waitFor(() => expect(switchSite).toHaveBeenCalledWith("site-2"));
    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent(
        "/workshop/orders/order-1/garantie-kulanz?claim=claim-1",
      ),
    );
  });
});
