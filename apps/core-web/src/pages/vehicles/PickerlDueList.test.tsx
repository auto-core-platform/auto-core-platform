import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import PickerlDueList from "./PickerlDueList";
import { deVehicles } from "@/test/de-vehicles";
import deCommon from "../../../../../locales/de/common.json";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as vehiclesApi from "@/api/vehicles";
import { accessForRole } from "@/access/test-access";
import { fetchWithAuth } from "@/api/client";
import { SavedViewsProvider } from "@/features/saved-views/SavedViewsProvider";

const mockSetActiveSite = vi.hoisted(() => vi.fn());
vi.mock('@/features/dashboard-widgets/AddToDashboardButton', () => ({ AddToDashboardButton: () => null }))
vi.mock("@/api/sites", () => ({
  useSetActiveSite: () => ({ mutateAsync: mockSetActiveSite, isPending: false }),
}));
vi.mock("@/api/vehicles");
// AUT-2866: the site scope note is covered by SiteScopeNote.test.tsx.
vi.mock("@/features/site-scope/SiteScopeNote", () => ({ SiteScopeNote: () => null, ListSiteScopeNote: () => null }))
vi.mock("@/access/use-access", () => ({ useAccess: () => accessForRole("SALES") }));
vi.mock("@/lib/download", () => ({ triggerBlobDownload: vi.fn() }));
vi.mock("@/api/client", () => ({ fetchWithAuth: vi.fn() }));
vi.mock("@/components/workshop/WorkshopOrderIntakeDialog", () => ({
  WorkshopOrderIntakeDialog: ({
    open,
    initialVehicleId,
  }: {
    open: boolean;
    initialVehicleId?: string;
  }) =>
    open ? (
      <div data-testid="pickerl-intake">vehicle:{initialVehicleId}</div>
    ) : null,
}));

const mockQueryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

function renderList(initialEntry = "/vehicles/pickerl-due") {
  return render(
    <QueryClientProvider client={mockQueryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <SavedViewsProvider userKey="test-user">
          <Routes>
            <Route path="/workshop/orders/:id" element={<div>order-detail-page</div>} />
            <Route path="*" element={<PickerlDueList />} />
          </Routes>
        </SavedViewsProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("PickerlDueList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQueryClient.clear();
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: {
        data: [],
        meta: { total: 0, page: 1, pageSize: 25, pageCount: 0 },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>);
    vi.mocked(vehiclesApi.usePickerlContacts).mockReturnValue({
      data: { data: [], open_follow_up_on: null },
      isLoading: false,
      isError: false,
    } as never)
    vi.mocked(vehiclesApi.useRecordPickerlContact).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof vehiclesApi.useRecordPickerlContact>);
    vi.mocked(vehiclesApi.useUnhidePickerlVehicle).mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof vehiclesApi.useUnhidePickerlVehicle>);
  });

  afterEach(() => cleanup());

  it("shows Retry and calls refetch when the pickerl query failed without data", () => {
    const refetch = vi.fn();
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      isPending: false,
      isError: true,
      refetch,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>);

    renderList();

    expect(screen.getByRole("alert")).toHaveTextContent(deCommon.dataTable.loading.loadFailed);
    fireEvent.click(screen.getByRole("button", { name: deCommon.dataTable.loading.retry }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("renders the page header", () => {
    renderList();
    expect(screen.getByText(deVehicles.pickerlDue.title)).toBeInTheDocument();
    expect(screen.getByText(deVehicles.pickerlDue.exportCsv)).toBeInTheDocument();
  });

  it("renders No results. when data is empty", () => {
    renderList();
    expect(screen.getAllByText(deCommon.dataTable.noResults).length).toBeGreaterThan(0);
  });

  it("renders UNKNOWN row with em dashes for due month and last inspection", async () => {
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: {
        data: [
          {
            id: "v-unknown",
            make: "VW",
            model: "Unknown",
            plate: "W-UNKNOWN",
            customer: { first_name: "Jane", last_name: "Doe", type: "PRIVATE" },
            pickerl_due: {
              status: "UNKNOWN",
              due_month: null,
              last_inspected_on: null,
              rule_id: "m1-legacy-pre-2027",
              warnings: [],
            },
          },
        ],
        meta: { total: 1, page: 1, pageSize: 25, pageCount: 1 },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>);

    renderList();

    await waitFor(() => {
      expect(screen.getByText("W-UNKNOWN")).toBeInTheDocument();
    });
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Unbekannt")).toBeInTheDocument();
  });

  it("calls usePickerlDueList with window 30 when filter_window is in the URL", async () => {
    renderList("/vehicles/pickerl-due?filter_window=30");

    await waitFor(() => {
      expect(vehiclesApi.usePickerlDueList).toHaveBeenCalledWith(
        expect.objectContaining({ window: 30 }),
      );
    });
  });

  it("defaults to the 30-day window without URL parameters", async () => {
    renderList();
    await waitFor(() => {
      expect(vehiclesApi.usePickerlDueList).toHaveBeenCalledWith(
        expect.objectContaining({ window: 30, exclude_unknown: "true" }),
      );
    });
  });

  it.each([
    ["/vehicles/pickerl-due?filter_window=60", { window: 60, exclude_unknown: "true" }, ["status"]],
    ["/vehicles/pickerl-due?filter_window=30&filter_status=UNKNOWN", { window: 30, status: "UNKNOWN" }, ["exclude_unknown"]],
  ])("keeps vehicles without Pickerl data out of windowed %s only without a status", async (url, expected, absentKeys) => {
    renderList(url);
    await waitFor(() => {
      expect(vehiclesApi.usePickerlDueList).toHaveBeenCalledWith(expect.objectContaining(expected));
    });
    for (const [params] of vi.mocked(vehiclesApi.usePickerlDueList).mock.calls) {
      if (params.status === "UNKNOWN" && params.pageSize === 1) continue;
      for (const key of absentKeys) expect(params).not.toHaveProperty(key);
    }
  });

  it.each([
    ["/vehicles/pickerl-due?filter_window=ALL", { exclude_unknown: "true" }, ["window", "status"]],
    ["/vehicles/pickerl-due?filter_status=UNKNOWN", { status: "UNKNOWN" }, ["window", "exclude_unknown"]],
    ["/vehicles/pickerl-due?filter_contacted=no", { contacted: "no", exclude_unknown: "true" }, ["window", "status"]],
    ["/vehicles/pickerl-due?filter_status=OK", { status: "OK" }, ["window", "exclude_unknown"]],
  ])("sends the legacy meaning of %s", async (url, expected, absentKeys) => {
    renderList(url);
    await waitFor(() => {
      expect(vehiclesApi.usePickerlDueList).toHaveBeenCalledWith(expect.objectContaining(expected));
    });
    for (const [params] of vi.mocked(vehiclesApi.usePickerlDueList).mock.calls) {
      if (params.status === "UNKNOWN" && params.pageSize === 1) continue;
      for (const key of absentKeys) expect(params).not.toHaveProperty(key);
    }
  });

  it("shows the unknown hint with count and switches to the UNKNOWN status filter", async () => {
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: { data: [], meta: { total: 17, page: 1, pageSize: 25, pageCount: 1 } },
      isLoading: false,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>);
    renderList();
    expect(await screen.findByTestId("pickerl-unknown-hint")).toHaveTextContent("17 Fahrzeuge ohne Pickerl-Daten");
    fireEvent.click(screen.getByRole("button", { name: "Daten ergänzen" }));
    await waitFor(() => {
      expect(vehiclesApi.usePickerlDueList).toHaveBeenCalledWith(expect.objectContaining({ status: "UNKNOWN" }));
      expect(screen.queryByTestId("pickerl-unknown-hint")).not.toBeInTheDocument();
    });
  });

  it("uses the singular hint text for one vehicle", async () => {
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: { data: [], meta: { total: 1, page: 1, pageSize: 25, pageCount: 1 } },
      isLoading: false,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>);
    renderList();
    expect(await screen.findByTestId("pickerl-unknown-hint")).toHaveTextContent("1 Fahrzeug ohne Pickerl-Daten");
  });

  it("requests CSV export from the API", async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue({
      ok: true,
      text: async () => "plate,vehicle\n",
    } as Response);

    renderList();

    fireEvent.click(
      screen.getAllByRole("button", { name: deVehicles.pickerlDue.exportCsv })[0]!,
    );

    await waitFor(() => {
      expect(fetchWithAuth).toHaveBeenCalledWith(
        "/api/vehicles/pickerl-due/export?window=30&exclude_unknown=true",
      );
    });
  });

  it("sends the search term to the API instead of filtering loaded rows (AUT-1804)", async () => {
    renderList("/vehicles/pickerl-due?search=W-PK20");

    await waitFor(() => {
      expect(vehiclesApi.usePickerlDueList).toHaveBeenCalledWith(
        expect.objectContaining({ search: "W-PK20" }),
      );
    });
    expect(
      screen.getByPlaceholderText(deVehicles.pickerlDue.searchPlaceholder),
    ).toHaveValue("W-PK20");
  });

  it("shows server rows even when the search text is not in the row text (AUT-1804)", async () => {
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: {
        data: [
          {
            id: "v-pk20",
            make: "VW",
            model: "Golf",
            plate: "W-PK20",
            customer: { first_name: "Max", last_name: "Mustermann", type: "PRIVATE" },
            pickerl_due: { status: "OVERDUE", due_month: "2025-01", warnings: [] },
          },
        ],
        meta: { total: 1, page: 1, pageSize: 25, pageCount: 1 },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>);

    renderList("/vehicles/pickerl-due?search=w%20pk%2020");

    await waitFor(() => {
      expect(screen.getAllByText("W-PK20").length).toBeGreaterThan(0);
    });
  });

  it("passes the search term to the CSV export (AUT-1804)", async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue({
      ok: true,
      text: async () => "plate,vehicle\n",
    } as Response);

    renderList("/vehicles/pickerl-due?search=W-PK20");

    fireEvent.click(
      screen.getAllByRole("button", { name: deVehicles.pickerlDue.exportCsv })[0]!,
    );

    await waitFor(() => {
      expect(fetchWithAuth).toHaveBeenCalledWith(
        "/api/vehicles/pickerl-due/export?window=30&exclude_unknown=true&search=W-PK20",
      );
    });
  });

  it("renders an overdue vehicle row", async () => {
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: {
        data: [
          {
            id: "v1",
            make: "VW",
            model: "Golf",
            plate: "W-12345",
            customer: {
              first_name: "John",
              last_name: "Doe",
              email: "j@d.com",
              type: "PRIVATE",
            },
            pickerl_due: {
              status: "OVERDUE",
              due_month: "2023-01",
              last_inspected_on: "2020-01-01",
              rule_id: "m1-legacy-pre-2027",
              warnings: [],
            },
          },
        ],
        meta: { total: 1, page: 1, pageSize: 25, pageCount: 1 },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>);

    renderList();

    await waitFor(() => {
      expect(screen.getAllByText("W-12345").length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText("VW Golf").length).toBeGreaterThan(0);
    expect(screen.getAllByText("John Doe").length).toBeGreaterThan(0);
  });

  it("opens the existing intake prefilled for the selected due-list vehicle", async () => {
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: {
        data: [
          {
            id: "vehicle-due",
            make: "VW",
            model: "Golf",
            plate: "W-12345",
            customer: { first_name: "Jane", last_name: "Doe", type: "PRIVATE" },
            pickerl_due: {
              status: "OVERDUE",
              due_month: "2026-01",
              warnings: [],
            },
          },
        ],
        meta: { total: 1, page: 1, pageSize: 25, pageCount: 1 },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>);

    renderList();
    fireEvent.click(
      (
        await screen.findAllByRole("button", { name: "§57a-Auftrag anlegen" })
      )[0]!,
    );

    expect(await screen.findByTestId("pickerl-intake")).toHaveTextContent(
      "vehicle:vehicle-due",
    );
  });

  it("renders a direct link action for an existing open §57a order", async () => {
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: {
        data: [
          {
            id: "vehicle-due",
            make: "VW",
            model: "Golf",
            plate: "W-12345",
            customer: { first_name: "Jane", last_name: "Doe", type: "PRIVATE" },
            pickerl_due: {
              status: "OVERDUE",
              due_month: "2026-01",
              warnings: [],
            },
            open_pickerl_order: {
              id: "order-existing",
              order_number: "WO-57A-1",
              site_id: "site-vienna",
              site_name: "Wien",
              is_active_site: false,
            },
          },
        ],
        meta: { total: 1, page: 1, pageSize: 25, pageCount: 1 },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>);

    renderList();

    expect(
      await screen.findByRole("button", { name: "§57a-Auftrag öffnen" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "§57a-Auftrag anlegen" }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("pickerl-open-order-site")).toHaveTextContent(
      "WO-57A-1 · Wien",
    );
  });

  function mockOpenOrderRow(isActiveSite: boolean, scheduledStartAt: string | null = null) {
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: {
        data: [
          {
            id: "vehicle-due",
            make: "VW",
            model: "Golf",
            plate: "W-PK04",
            customer: { first_name: "Jane", last_name: "Doe", type: "PRIVATE" },
            pickerl_due: { status: "OVERDUE", due_month: "2026-01", warnings: [] },
            open_pickerl_order: {
              id: "order-existing",
              order_number: "WO-57A-1",
              site_id: "site-vienna",
              site_name: "Wien",
              is_active_site: isActiveSite,
              scheduled_start_at: scheduledStartAt,
            },
          },
        ],
        meta: { total: 1, page: 1, pageSize: 25, pageCount: 1 },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>);
  }

  it("switches to the order's site after confirmation before opening an order at another site", async () => {
    mockOpenOrderRow(false);
    mockSetActiveSite.mockResolvedValue({});
    renderList();

    fireEvent.click(await screen.findByRole("button", { name: "§57a-Auftrag öffnen" }));
    expect(await screen.findByText("Standort wechseln?")).toBeInTheDocument();
    expect(mockSetActiveSite).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Wechseln und öffnen" }));

    expect(await screen.findByText("order-detail-page")).toBeInTheDocument();
    expect(mockSetActiveSite).toHaveBeenCalledWith("site-vienna");
  });

  it("opens an order at the active site directly without switching sites", async () => {
    mockOpenOrderRow(true);
    renderList();

    fireEvent.click(await screen.findByRole("button", { name: "§57a-Auftrag öffnen" }));

    expect(await screen.findByText("order-detail-page")).toBeInTheDocument();
    expect(mockSetActiveSite).not.toHaveBeenCalled();
    expect(screen.queryByTestId("pickerl-open-order-site")).not.toBeInTheDocument();
  });

  it("offers Termin planen for an open order without appointment, and only then", async () => {
    mockOpenOrderRow(true);
    renderList();

    const plan = await screen.findByRole("link", { name: "Termin planen" });
    expect(plan.getAttribute("href")).toContain("orderId=order-existing");
    expect(screen.getByRole("button", { name: "§57a-Auftrag öffnen" })).toBeInTheDocument();
    cleanup();

    mockOpenOrderRow(true, "2027-01-08T08:00:00.000Z");
    renderList();

    expect(await screen.findByRole("button", { name: "§57a-Auftrag öffnen" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Termin planen" })).not.toBeInTheDocument();
  });

  it("renders last contact date, channel, and actor name and enables tel: link when phone consent is active", async () => {
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: {
        data: [
          {
            id: "v-contacted",
            make: "Audi",
            model: "A4",
            plate: "W-CALL-1",
            customer: {
              first_name: "Anna",
              last_name: "Test",
              phone: "+43660111222",
              type: "PRIVATE",
            },
            pickerl_due: { status: "OVERDUE", due_month: "2026-01", warnings: [] },
            last_contacted_at: "2026-11-20T10:00:00.000Z",
            last_contact_channel: "PHONE",
            last_contact_by: "Max Berater",
            phone_consent_allowed: true,
          },
        ],
        meta: { total: 1, page: 1, pageSize: 25, pageCount: 1 },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>);

    renderList();

    expect(await screen.findByText(/Telefon · Max Berater/)).toBeInTheDocument();
    const telLink = screen.getByRole("link", { name: "+43660111222" });
    expect(telLink).toHaveAttribute("href", "tel:+43660111222");
  });

  it("shows a compact no-consent badge and no tel: link when phone consent is missing", async () => {
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: {
        data: [
          {
            id: "v-noconsent",
            make: "VW",
            model: "Golf",
            plate: "W-NOCONSENT",
            customer: {
              first_name: "Bernd",
              last_name: "Test",
              phone: "+43660333444",
              type: "PRIVATE",
            },
            pickerl_due: { status: "OVERDUE", due_month: "2026-01", warnings: [] },
            phone_consent_allowed: false,
          },
        ],
        meta: { total: 1, page: 1, pageSize: 25, pageCount: 1 },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>);

    renderList();

    expect(
      await screen.findByText(deVehicles.pickerlDue.noConsentBadge),
    ).toBeInTheDocument();
    expect(screen.getByText("+43660333444")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "+43660333444" })).not.toBeInTheDocument();
  });

  it("passes contacted filter params from URL to usePickerlDueList", async () => {
    renderList("/vehicles/pickerl-due?filter_contacted=older_than&filter_contactedDays=7");

    await waitFor(() => {
      expect(vehiclesApi.usePickerlDueList).toHaveBeenCalledWith(
        expect.objectContaining({ contacted: "older_than", contactedDays: 7 }),
      );
    });
  });

  it("opens contact dialog and requires reason when phone consent is missing", async () => {
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: {
        data: [
          {
            id: "v-dialog",
            make: "VW",
            model: "Golf",
            plate: "W-DLG-1",
            customer: { first_name: "Clara", last_name: "Test", type: "PRIVATE" },
            pickerl_due: { status: "OVERDUE", due_month: "2026-01", warnings: [] },
            phone_consent_allowed: false,
          },
        ],
        meta: { total: 1, page: 1, pageSize: 25, pageCount: 1 },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>);

    renderList();

    fireEvent.click(
      (await screen.findAllByRole("button", { name: deVehicles.pickerlDue.recordContact }))[0]!,
    );

    expect(
      await screen.findByText(deVehicles.pickerlDue.contactDialog.noConsentReason),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: deCommon.actions.save }));
    expect(
      screen.getByText(deVehicles.pickerlDue.contactDialog.noConsentReasonRequired),
    ).toBeInTheDocument();
  });

  it("shows a blocked customer in the desktop list and hands the block to the contact dialog (AUT-3681)", async () => {
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: {
        data: [
          {
            id: "v-blocked",
            make: "VW",
            model: "Golf",
            plate: "W-BLOCK-1",
            customer: { first_name: "Berta", last_name: "Test", phone: "+43660999000", type: "PRIVATE" },
            pickerl_due: { status: "OVERDUE", due_month: "2026-01", warnings: [] },
            phone_consent_allowed: true,
            customer_hint: { block_level: "ALL", block_reason: "Zahlungsausfall", do_not_contact: true },
          },
        ],
        meta: { total: 1, page: 1, pageSize: 25, pageCount: 1 },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>);

    renderList();

    expect(await screen.findByText("Vollsperre")).toBeInTheDocument();
    expect(screen.getByText("Zahlungsausfall")).toBeInTheDocument();
    expect(screen.getByText(deVehicles.customerContact.doNotContact)).toBeInTheDocument();
    expect(screen.getByText("+43660999000")).toBeInTheDocument();
    expect(document.querySelector('a[href^="tel:"]')).toBeNull();
    expect(screen.queryByTestId("pickerl-no-consent-badge")).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: deVehicles.pickerlDue.recordContact })[0]!);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Zahlungsausfall")).toBeInTheDocument();
    expect(within(dialog).getByText("+43660999000")).toBeInTheDocument();
    expect(document.querySelector('a[href^="tel:"]')).toBeNull();
    expect(within(dialog).getByTestId("disabled-reason")).toHaveTextContent(
      deVehicles.pickerlDue.contactDialog.contactBanned,
    );
    expect(within(dialog).getByRole("button", { name: deCommon.actions.save })).toBeDisabled();
  });

  // Regression guard (AUT-1111): explanatory subtitle under the page title violates Kompakte Texte.
  it("omits the explanatory subtitle while keeping the page title", () => {
    renderList();

    expect(screen.getByRole("heading", { level: 1, name: deVehicles.pickerlDue.title })).toBeInTheDocument();
    expect(screen.queryByText(deVehicles.pickerlDue.description)).not.toBeInTheDocument();
  });

  it("names customer, number, plate and deadline in the contact dialog (AUT-3693)", async () => {
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: {
        data: [
          {
            id: "v1",
            plate: "W-CALL",
            make: "Example",
            model: "Car",
            customer: { type: "PRIVATE", first_name: "Anna", last_name: "Alpin", phone: "+43 1 234" },
            phone_consent_allowed: false,
            pickerl_due: { status: "OVERDUE", due_month: "2026-01", latest_valid_until: "2026-05-31", warnings: [] },
          },
        ],
        meta: { total: 1, page: 1, pageSize: 25, pageCount: 1 },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>);
    renderList();
    fireEvent.click((await screen.findAllByRole("button", { name: deVehicles.pickerlDue.recordContact }))[0]);
    const summary = within(await screen.findByTestId("due-case-summary"));
    expect(summary.getByText("Anna Alpin")).toBeInTheDocument();
    expect(summary.getByText("+43 1 234")).toBeInTheDocument();
    expect(summary.queryByRole("link")).not.toBeInTheDocument();
    expect(summary.getByText(deVehicles.pickerlDue.noConsentBadge)).toBeInTheDocument();
    expect(summary.getByText("W-CALL · Example Car")).toBeInTheDocument();
    expect(summary.getByText("31.05.2026")).toBeInTheDocument();
    expect(summary.queryByText(deVehicles.dueCase.contactPerson)).not.toBeInTheDocument();
  });
});
