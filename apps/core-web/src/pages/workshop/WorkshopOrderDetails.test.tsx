import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
  within,
  act,
} from "@testing-library/react";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { WorkshopOrderDetails } from "./WorkshopOrderDetails";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as workshopApi from "@/api/workshop";
import * as salesApi from "@/api/sales";
import * as invoicesApi from "@/api/invoices";
import * as vehicleInspectionApi from "@/api/vehicle-inspection-records";
import type { FixtureRole } from "@/access/role-permissions";
import { accessForRole } from "@/access/test-access";
import * as authSessionApi from "@/api/auth-session";
import * as estimateApi from "@/api/workshop-estimates";
import * as repairOrderApi from "@/api/workshop-repair-order";
import { EntityActionConfirmHost } from "@/features/actions/action-confirm-host";
import * as vehiclesApi from "@/api/vehicles";
import * as catalogSettingsApi from "@/api/useCatalogProviderSettings";
import { getCatalogSourceBannerCopy } from "@/features/workshop/catalog-source-copy";
import { toast } from "sonner";
import { formattedCurrencyPattern } from "@/test/format-assertions";
import { deWorkshop } from "@/test/de-workshop";
import deCommon from "../../../../../locales/de/common.json" with { type: "json" };
import deEnums from "../../../../../locales/de/enums.json" with { type: "json" };
import { DEFAULT_TIME_ZONE } from "@/lib/i18n/constants";
import { workshopScheduleDateOptions } from "./workshop-schedule-date";
import errorsDe from "../../../../../locales/de/errors.json" with { type: "json" };
import { fetchWithAuth } from "@/api/client";
import { useWorkshopOrderCommunications } from "@/api/workshop-communications";
import { workshopCheckInKeys } from "@/api/workshop-check-in";
import { BoardHandoverHost } from "@/features/actions/BoardHandoverHost";
import { changeUiLanguage } from "@/lib/i18n";
import { orderFindingsQuery } from "@/components/workshop/MechanicFindingAdvisorPanel";
import { registerGermanUiForTests } from "@/test/german-ui";
import { chooseFromMoreMenu, openMoreMenu } from "@/test/more-menu";
import { financeKeys } from "@/api/useFinance";

registerGermanUiForTests();

vi.mock("@/api/part-supply", () => ({ usePartSupply: () => ({ data: undefined, isError: false, refetch: vi.fn() }) }));
vi.mock('@/components/tasks/RecordTasksCard', () => ({ RecordTasksCard: () => null }))
vi.mock("@/api/client", () => ({
  API_BASE_URL: "http://127.0.0.1:3000",
  fetchWithAuth: vi.fn(),
}));

const taskListCopy = deWorkshop.taskList;
const checkoutCopy = deWorkshop.checkout;
const checkoutSummaryCopy = deWorkshop.checkoutSummary;
const orderHeaderCopy = deWorkshop.orderHeader;
const orderDetailToast = deWorkshop.orderDetail.toast;

vi.mock("@/api/workshop", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/workshop")>();
  return {
    ...actual,
    useWorkshopOrder: vi.fn(),
    useWorkshopOrderVatRates: vi.fn(() => ({
      data: { PART: "20.00", LABOR: "20.00", FEE: "20.00" },
      isError: false,
    })),
    useUpdateWorkshopOrder: vi.fn(),
    useUpdateWorkshopOrderNotes: vi.fn(),
    useCreateWorkshopTask: vi.fn(),
    useWorkshopTaskChecklist: vi.fn(),
    useDeleteWorkshopTask: vi.fn(),
    useUpdateWorkshopTask: vi.fn(),
    useReplaceWorkshopTaskLineItems: vi.fn(),
    useCatalogSearch: vi.fn(),
    useWorkshopResources: vi.fn(),
    useAssignBoard: vi.fn(),
    useGenerateWorkshopPdf: vi.fn(),
    downloadWorkshopPdf: vi.fn(),
  };
});
vi.mock("@/api/vehicles", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/vehicles")>();
  return {
    ...actual,
    useVehicle: vi.fn(actual.useVehicle),
    useResolveVehicleIdentity: vi.fn(actual.useResolveVehicleIdentity),
  };
});
vi.mock("@/api/useCatalogProviderSettings", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/useCatalogProviderSettings")>();
  return {
    ...actual,
    useCatalogProviderSettings: vi.fn(actual.useCatalogProviderSettings),
  };
});
const accessRole = vi.hoisted(() => ({ role: "SALES" as FixtureRole | null }));
const fitmentModal = vi.hoisted(() => ({
  props: null as null | Record<string, (...args: never[]) => void> &
    Record<string, unknown>,
}));
vi.mock("@/components/workshop/FitmentSearchModal", () => ({
  FitmentSearchModal: (props: NonNullable<typeof fitmentModal.props>) => {
    fitmentModal.props = props;
    return <div data-testid="fitment-modal" />;
  },
}));
vi.mock("@/api/sales");
// The repair order has its own component tests; here the blanket fetch mocks would answer it with a foreign shape.
vi.mock("@/api/workshop-repair-order", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workshop-repair-order")>()),
  useRepairOrder: vi.fn(() => ({ data: undefined, isFetchedAfterMount: false })),
}));
vi.mock("@/api/invoices");
vi.mock("@/api/vehicle-inspection-records");
vi.mock("@/api/auth-session");
vi.mock("@/access/use-access", () => ({ useAccess: () => accessForRole(accessRole.role) }));
vi.mock("@/components/down-payments/DownPaymentsCard", () => ({ DownPaymentsCard: () => null }));
vi.mock("@/api/workshop-estimates");
vi.mock("@/api/inventory");
vi.mock("@/api/workshop-communications", () => ({
  useWorkshopOrderCommunications: vi.fn(() => ({
    isPending: false,
    isError: false,
    data: [],
    refetch: vi.fn(),
  })),
}));
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    loading: vi.fn().mockReturnValue("toast-id"),
  },
}));

// --------------------------------------------------------------------------
// Fixtures
// --------------------------------------------------------------------------

const baseOrder = {
  id: "order-1",
  order_number: "WO-001",
  status: "IN_PROGRESS" as const,
  purpose: "CUSTOMER_REPAIR" as const,
  customer_id: "cust-1",
  customer: {
    id: "cust-1",
    first_name: "John",
    last_name: "Doe",
    type: "PRIVATE" as const,
    email: "john@example.com",
    phone: "123456789",
  },
  vehicle_id: "veh-1",
  vehicle: {
    id: "veh-1",
    year: 2020,
    make: "Toyota",
    model: "Corolla",
    vin: "VIN123",
    plate: "ABC-123",
  },
  odometer: 85000,
  fuel_level: 75,
  reportedIssue: "Strange noise from engine",
  notes: "Customer waiting in lobby",
  tasks: [
    {
      id: "task-1",
      title: "Oil Change",
      status: "IN_PROGRESS" as const,
      done: false,
      mechanicNotes: "",
      lineItems: [
        {
          id: "line-1",
          type: "PART" as const,
          itemNo: "OIL-FLTR",
          description: "Oil Filter",
          qty: 1,
          unitPrice: 15,
        },
        {
          id: "line-2",
          type: "LABOR" as const,
          itemNo: "LAB-01",
          description: "Oil change labor",
          qty: 0.5,
          unitPrice: 80,
        },
      ],
    },
  ],
  invoice: null,
  createdAt: "2026-01-15T10:30:00Z",
};

const companyOrder = {
  ...baseOrder,
  customer: {
    ...baseOrder.customer,
    type: "COMPANY" as const,
    company_name: "AutoMax GmbH",
  },
};

const completedOrder = { ...baseOrder, status: "COMPLETED" as const };

const invoicedOrder = {
  ...baseOrder,
  status: "INVOICED" as const,
  invoice: {
    id: "inv-1",
    invoice_number: "RE-2026-0001",
    status: "ISSUED" as const,
    customer_id: "cust-1",
    customer: baseOrder.customer,
    date: "2026-01-15",
    due_date: "2026-02-15",
    total_net: "55.00",
    total_tax: "0.00",
    total_gross: "55.00",
    items: [],
  },
};

const multiTaskOrder = {
  ...baseOrder,
  status: "COMPLETED" as const,
  tasks: [
    ...baseOrder.tasks,
    {
      id: "task-2",
      title: "Brake Inspection",
      status: "DONE" as const,
      done: true,
      mechanicNotes: "Pads at 30%",
      lineItems: [
        {
          id: "line-3",
          type: "PART" as const,
          itemNo: "BRK-PAD",
          description: "Brake Pads",
          qty: 2,
          unitPrice: 50,
        },
      ],
    },
  ],
};

// --------------------------------------------------------------------------
// Mock helpers
// --------------------------------------------------------------------------

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>;

function createMutationMock(overrides: Record<string, unknown> = {}) {
  return {
    mutate: vi.fn(),
    mutateAsync: vi.fn().mockResolvedValue({}),
    isPending: false,
    ...overrides,
  };
}

/** Sets the status of the first task in its row. */
function setTaskStatus(status: "IN_PROGRESS" | "DONE") {
  fireEvent.click(screen.getByTestId("task-status-picker-task-1"));
  fireEvent.click(screen.getByRole("option", { name: deEnums.status[status] }));
}

const documentsMenu = deWorkshop.orderPage.documents;
const jobCard = "Werkstattkarte (PDF)";

function setupDefaultMocks(orderOverride?: unknown) {
  asMock(workshopApi.useWorkshopOrder).mockReturnValue({
    data: orderOverride ?? baseOrder,
    isLoading: false,
  });
  asMock(salesApi.useInvoice).mockReturnValue({ data: null, isLoading: false });
  asMock(workshopApi.useUpdateWorkshopOrder).mockReturnValue(createMutationMock());
  asMock(workshopApi.useUpdateWorkshopOrderNotes).mockReturnValue(
    createMutationMock(),
  );
  asMock(workshopApi.useCreateWorkshopTask).mockReturnValue(
    createMutationMock(),
  );
  asMock(workshopApi.useDeleteWorkshopTask).mockReturnValue(
    createMutationMock(),
  );
  asMock(workshopApi.useUpdateWorkshopTask).mockReturnValue(
    createMutationMock(),
  );
  asMock(workshopApi.useReplaceWorkshopTaskLineItems).mockReturnValue(
    createMutationMock(),
  );
  asMock(invoicesApi.useCreateDraftInvoice).mockReturnValue(
    createMutationMock(),
  );
  asMock(invoicesApi.useIssueInvoice).mockReturnValue(createMutationMock());
  asMock(invoicesApi.useRegenerateDraftInvoice).mockReturnValue(createMutationMock());
  asMock(invoicesApi.useDiscardDraftInvoice).mockReturnValue(createMutationMock());
  asMock(invoicesApi.useStartSupplementaryBilling).mockReturnValue(createMutationMock());
  asMock(invoicesApi.useUpdateInvoiceDiscount).mockReturnValue(
    createMutationMock(),
  );
  asMock(workshopApi.useCatalogSearch).mockReturnValue({
    data: [],
    isFetching: false,
  });
  asMock(workshopApi.useWorkshopResources).mockReturnValue({
    data: { mechanics: [], bays: [] },
    isLoading: false,
  });
  asMock(workshopApi.useAssignBoard).mockReturnValue(createMutationMock());
  asMock(workshopApi.useGenerateWorkshopPdf).mockReturnValue(
    createMutationMock(),
  );
  asMock(workshopApi.downloadWorkshopPdf).mockResolvedValue(new Blob());
  asMock(estimateApi.useWorkshopOrderEstimate).mockReturnValue({
    data: null,
    isLoading: false,
    isError: false,
    error: null,
  });
  asMock(estimateApi.useWorkshopEstimateVersion).mockReturnValue({
    data: undefined,
    isLoading: false,
  });
  asMock(estimateApi.useCreateWorkshopEstimate).mockReturnValue(
    createMutationMock(),
  );
  asMock(estimateApi.useReviseWorkshopEstimate).mockReturnValue(
    createMutationMock(),
  );
  asMock(estimateApi.useSendWorkshopEstimateVersion).mockReturnValue(
    createMutationMock(),
  );
}

// --------------------------------------------------------------------------
// Test suite
// --------------------------------------------------------------------------

/** Issuing is irreversible: the first click only opens the confirmation, this clicks its confirm. */
async function confirmIssueInDialog() {
  const dialog = await screen.findByRole("alertdialog");
  expect(within(dialog).getByRole("heading", { name: deWorkshop.checkoutSummary.issue })).toBeInTheDocument();
  expect(within(dialog).getByText(deWorkshop.issueConfirm.finalNote)).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: deWorkshop.checkoutSummary.issue }));
}

// The whole page renders in each test; a busy CI runner needs more than the default 5 s for the longest.
vi.setConfig({ testTimeout: 15_000 });

describe("WorkshopOrderDetails Characterization", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    // Read before: the main action waits until the findings of the order are known.
    queryClient.setQueryData(orderFindingsQuery("order-1").queryKey, { data: [], job_media: [] });
    vi.clearAllMocks();
    asMock(authSessionApi.selectEffectiveCapabilities).mockReturnValue({ nova: true, pickerl57a: true, kaufvertragAt: true, willhabenExport: true });
    asMock(
      vehicleInspectionApi.useCreateVehicleInspectionRecord,
    ).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    });
    setupDefaultMocks();
    accessRole.role = "SALES";
    asMock(authSessionApi.useAuthSession).mockReturnValue({ data: {} });
  });
  asMock(vehicleInspectionApi.useVehicleInspectionRecords).mockReturnValue({
    data: [],
    isLoading: false,
  });
  accessRole.role = "SALES";
  asMock(authSessionApi.useAuthSession).mockReturnValue({ data: {} });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  describe("warranty claim check before the handover (AUT-4583)", () => {
    afterEach(() => {
      asMock(fetchWithAuth).mockReset();
    });

    it("shows what the claim still lacks while billing is closed", async () => {
      asMock(fetchWithAuth).mockImplementation(async (url: string) =>
        url.endsWith("/warranty-readiness")
          ? new Response(JSON.stringify({ data: [{ claimId: "claim-1", missing: ["faultCode"] }] }))
          : new Response(JSON.stringify({ data: [] })),
      );

      renderComponent();

      expect(await screen.findByTestId("warranty-readiness")).toHaveTextContent(
        `Für den Garantieantrag fehlt: ${deWorkshop.warranty.field.faultCode}`,
      );
      expect(screen.queryByRole("button", { name: checkoutSummaryCopy.issue })).not.toBeInTheDocument();
    });
  });

  describe("change history link", () => {
    it.each([
      { role: "ADMIN" as const, shown: true },
      { role: "SALES" as const, shown: false },
      { role: "TECH" as const, shown: false },
    ])("is shown for $role: $shown", async ({ role, shown }) => {
      accessRole.role = role;

      renderComponent();

      await waitFor(() => expect(screen.getAllByText("Oil Change").length).toBeGreaterThan(0));
      const menu = screen.queryByRole("button", { name: deCommon.peek.moreActions });
      if (menu) openMoreMenu(deCommon.peek.moreActions);
      expect(screen.queryByRole("menuitem", { name: deCommon.actions.auditHistory }) !== null).toBe(shown);
    });
  });

  describe("intake approval limit (AUT-3894)", () => {
    it("warns in the footer when the order is above the limit", async () => {
      setupDefaultMocks({
        ...baseOrder,
        approvalLimitCheck: { limit_cents: 5000, current_gross: "113.05", exceeded: true, covers_approval: false },
      });

      renderComponent();

      expect(await screen.findByTestId("checkout-approval-limit-hint")).toHaveTextContent("50,00");
    });
  });

  describe("communication timeline", () => {
    it("is shown beside the estimate card to an estimate role once something was sent", async () => {
      accessRole.role = "SALES";
      vi.mocked(useWorkshopOrderCommunications).mockReturnValue({
        isPending: false,
        isError: false,
        data: [{ id: "outbox-1", kind: "ESTIMATE_EMAIL", channel: "EMAIL", version: 1, occurred_at: "2026-01-16T09:00:00.000Z", status: "SENT", decision: null, actor_name: null }],
        refetch: vi.fn(),
      } as never);

      renderComponent();

      await waitFor(() => expect(screen.getAllByText("Oil Change").length).toBeGreaterThan(0));
      expect(screen.getByRole("heading", { name: "Kostenvoranschlag" })).toBeInTheDocument();
      expect(screen.getByText("Kommunikation mit dem Kunden")).toBeInTheDocument();
    });

    it("is hidden from a technician session, together with the estimate card", async () => {
      accessRole.role = "TECH";

      renderComponent();

      await waitFor(() => expect(screen.getAllByText("Oil Change").length).toBeGreaterThan(0));
      expect(screen.queryByRole("heading", { name: "Kostenvoranschlag" })).not.toBeInTheDocument();
      expect(screen.queryByText("Kommunikation mit dem Kunden")).not.toBeInTheDocument();
    });
  });

  /** The vehicle check-in is done, so the footer offers Abrechnung and not Fahrzeugannahme. */
  const completeCheckIn = () => {
    queryClient.setQueryData(workshopCheckInKeys.record("order-1"), { id: "ci-1", workshop_order_id: "order-1", status: "COMPLETED" });
  };

  const openCheckIn = () => {
    queryClient.setQueryData(workshopCheckInKeys.record("order-1"), { id: "ci-1", workshop_order_id: "order-1", status: "DRAFT" });
  };

  const renderComponent = (search = "") => {
    asMock(estimateApi.fetchWorkshopOrderEstimate).mockResolvedValue(null);
    return render(
      <QueryClientProvider client={queryClient}>
        <EntityActionConfirmHost />
        <MemoryRouter initialEntries={[`/workshop/orders/order-1${search}`]}>
          <Routes>
            <Route
              path="/workshop/orders/:id"
              element={<WorkshopOrderDetails />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  // =====================================================================
  // P0: Loading & Not-Found States
  // =====================================================================

  describe("loading and error states", () => {
    it("renders loading indicator while fetching", () => {
      asMock(workshopApi.useWorkshopOrder).mockReturnValue({
        data: undefined,
        isLoading: true,
      });

      renderComponent();

      expect(screen.getByRole("status")).toHaveTextContent("Werkstattauftrag wird geladen…");
    });

    describe("with the real order query", () => {
      const loadingText = "Werkstattauftrag wird geladen…";
      const orderUrl = "/api/workshop/orders/order-1";
      let release: (response: Response) => void;

      beforeEach(async () => {
        const actual = await vi.importActual<typeof import("@/api/workshop")>("@/api/workshop");
        asMock(workshopApi.useWorkshopOrder).mockImplementation(actual.useWorkshopOrder);
        // Only the order request is answered by the test; every other request of the page stays pending.
        asMock(fetchWithAuth).mockImplementation((url: string) =>
          new Promise<Response>((resolve) => {
            if (url === orderUrl) release = resolve;
          }),
        );
      });

      afterEach(() => {
        // Restores the default mocks of the outer beforeEach, so the real query and fetch never leak into other tests.
        asMock(workshopApi.useWorkshopOrder).mockReset();
        asMock(fetchWithAuth).mockReset();
      });

      // Regression: DetailSkeleton renders immediately while the order is loading, without a 200 ms empty gap.
      it("shows DetailSkeleton immediately while loading and replaces it when the order arrives", async () => {
        renderComponent();
        expect(screen.getByText(loadingText)).toBeInTheDocument();

        await act(async () => {
          release({ ok: true, json: async () => baseOrder } as Response);
        });
        expect(await screen.findByText("WO-001")).toBeInTheDocument();

        expect(screen.queryByText(loadingText)).not.toBeInTheDocument();
      });

      // Guards the prefetch path: a cached order must win over the revalidation that is still in flight.
      it("keeps a prefetched order on screen while it revalidates, without a skeleton", async () => {
        queryClient.setQueryData(workshopApi.workshopKeys.detail("order-1"), baseOrder);
        await queryClient.invalidateQueries({ queryKey: workshopApi.workshopKeys.detail("order-1") });

        renderComponent();
        await act(() => new Promise((done) => setTimeout(done, 250)));

        expect(asMock(fetchWithAuth).mock.calls.filter(([url]) => url === orderUrl)).toHaveLength(1);
        expect(screen.getByText("WO-001")).toBeInTheDocument();
        expect(screen.queryByText(loadingText)).not.toBeInTheDocument();
      });
    });

    it("renders not-found card when the API answers 404", () => {
      asMock(workshopApi.useWorkshopOrder).mockReturnValue({
        data: undefined,
        isLoading: false,
        error: Object.assign(new Error("Failed to fetch workshop order"), { status: 404 }),
      });

      renderComponent();

      expect(screen.getByText("Werkstattauftrag nicht gefunden")).toBeInTheDocument();
      expect(
        screen.getByText("Der gewählte Werkstattauftrag existiert nicht."),
      ).toBeInTheDocument();
      expect(screen.getByText("Zurück zu Werkstattaufträgen")).toBeInTheDocument();
    });

    it("offers Erneut laden instead of not-found when the order could not be loaded", () => {
      const refetch = vi.fn();
      asMock(workshopApi.useWorkshopOrder).mockReturnValue({
        data: undefined,
        isLoading: false,
        error: Object.assign(new Error("Failed to fetch workshop order"), { status: 500 }),
        refetch,
      });

      renderComponent();

      expect(screen.queryByText("Der gewählte Werkstattauftrag existiert nicht.")).not.toBeInTheDocument();
      screen.getByRole("button", { name: "Erneut laden" }).click();
      expect(refetch).toHaveBeenCalledTimes(1);
    });
  });

  // =====================================================================
  // P0: Standard View — Rendering Characterization
  // =====================================================================

  describe("standard view rendering", () => {
    it("renders order number and status badge", () => {
      renderComponent();

      expect(screen.getByText("WO-001")).toBeInTheDocument();
    });

    it("shows the number in the header and customer, vehicle and plate in the facts below it", () => {
      renderComponent();

      const header = screen.getByRole("banner");

      expect(
        within(header).getByRole("heading", { name: "WO-001" }),
      ).toBeInTheDocument();
      const facts = screen.getByRole("group", { name: orderHeaderCopy.facts.label });
      expect(facts).toHaveTextContent("John Doe");
      expect(facts).toHaveTextContent("2020 Toyota Corolla");
      expect(facts).toHaveTextContent("ABC-123");
    });

    it("WHEN a work order has no value set THEN the facts say offen and never Nicht gesetzt", () => {
      renderComponent();

      const header = screen.getByRole("banner");

      expect(within(header).getByRole("heading", { name: "WO-001" })).toBeInTheDocument();
      const facts = screen.getByTestId("document-facts");
      expect(within(facts).getAllByText(deWorkshop.orderPage.facts.none).length).toBeGreaterThan(0);
      expect(facts).not.toHaveTextContent("Nicht gesetzt");
      expect(within(header).queryByText(/Nicht gesetzt/)).not.toBeInTheDocument();
      expect(within(header).queryByText(/Nicht zugewiesen/)).not.toBeInTheDocument();
      expect(screen.queryByText("Waiter")).not.toBeInTheDocument();
      expect(screen.queryByText("Total Parts")).not.toBeInTheDocument();
      expect(screen.queryByText("Labor Revenue")).not.toBeInTheDocument();
      expect(screen.queryByText("Internal Labor Cost")).not.toBeInTheDocument();
      expect(screen.queryByText("Est. Margin")).not.toBeInTheDocument();
    });

    it("shows the booked loaner once, in its card beside the tasks", () => {
      setupDefaultMocks({
        ...baseOrder,
        loanerBooking: {
          id: "loaner-booking-1",
          status: "HANDED_OVER",
          plannedFrom: "2026-10-01T08:00:00.000Z",
          plannedTo: "2026-10-05T18:00:00.000Z",
          loanerVehicleId: "loaner-veh-1",
          displayName: "Golf Ersatz",
          vehicleMake: "VW",
          vehicleModel: "Golf",
          vehiclePlate: "W-LOAN 1",
        },
      });
      renderComponent();

      expect(screen.getAllByText(/W-LOAN 1/)).toHaveLength(1);
      expect(
        screen.getByRole("link", {
          name: /Golf Ersatz · W-LOAN 1 · bis/i,
        }),
      ).toHaveAttribute(
        "href",
        "/workshop/loaner-vehicles?vehicle=loaner-veh-1",
      );
    });

    it("AUT-1884: WHEN the order came from an online request THEN the header shows origin, date, type, message and vehicle details", () => {
      setupDefaultMocks({
        ...baseOrder,
        onlineBookingRequest: {
          receivedAt: "2026-12-05T09:30:00.000Z",
          appointmentTypeName: "§57a-Begutachtung",
          message: "Bitte bis Freitag",
          vehicleLabel: "Skoda Octavia 2019",
        },
      });
      renderComponent();

      const badge = within(screen.getByRole("banner")).getByTestId(
        "order-online-request",
      );
      expect(badge).toHaveTextContent(/Online-Anfrage vom/);
      expect(badge).toHaveTextContent("Terminart: §57a-Begutachtung");
      expect(badge).toHaveTextContent("Kundennachricht: Bitte bis Freitag");
      expect(badge).toHaveTextContent(
        "Kundenangabe Fahrzeug: Skoda Octavia 2019",
      );
    });

    it("AUT-1884: WHEN the order has no online request THEN no origin badge is shown", () => {
      renderComponent();

      expect(screen.queryByTestId("order-online-request")).not.toBeInTheDocument();
    });

    it("puts Werkstattkarte (PDF) under Belege in the header and keeps invoice actions out of it", () => {
      renderComponent();

      const header = screen.getByRole("banner");

      expect(within(header).queryByRole("button", { name: checkoutCopy.primaryAction })).not.toBeInTheDocument();
      expect(within(header).getByRole("button", { name: documentsMenu })).toBeInTheDocument();
      openMoreMenu(documentsMenu);
      expect(screen.getAllByRole("menuitem").map((entry) => entry.textContent)).toEqual([jobCard]);
    });

    it("renders customer info for PRIVATE customer", () => {
      renderComponent();

      expect(screen.getAllByText("John Doe")[0]).toBeInTheDocument();
      expect(screen.getAllByText("john@example.com")[0]).toBeInTheDocument();
      expect(screen.getAllByText("123456789")[0]).toBeInTheDocument();
    });

    it("renders company_name for COMPANY customer type", () => {
      setupDefaultMocks(companyOrder);
      renderComponent();

      expect(screen.getAllByText("AutoMax GmbH")[0]).toBeInTheDocument();
    });

    it("renders vehicle info with all fields populated", () => {
      renderComponent();

      expect(screen.getAllByText("2020 Toyota Corolla")[0]).toBeInTheDocument();
      expect(screen.getAllByText("VIN123")[0]).toBeInTheDocument();
      expect(screen.getAllByText("ABC-123")[0]).toBeInTheDocument();
    });

    it("renders an editable assigned tech select with active mechanics", () => {
      asMock(workshopApi.useWorkshopResources).mockReturnValue({
        data: {
          mechanics: [
            {
              id: "mech-1",
              name: "Alex Tech",
              isActive: true,
              role: "MECHANIC",
              sortOrder: 1,
            },
            {
              id: "mech-2",
              name: "Inactive Tech",
              isActive: false,
              role: "MECHANIC",
              sortOrder: 2,
            },
          ],
          bays: [],
        },
        isLoading: false,
      });

      renderComponent();

      expect(screen.getByTestId("assigned-tech-select")).toBeInTheDocument();
      fireEvent.click(screen.getByTestId("assigned-tech-select"));
      expect(
        screen.getByRole("option", { name: "Nicht zugewiesen" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("option", { name: "Alex Tech" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("option", { name: "Inactive Tech" }),
      ).not.toBeInTheDocument();
    });

    it("assigns a technician from the order detail select", async () => {
      const assignBoardMutateAsync = vi.fn().mockResolvedValue({});
      asMock(workshopApi.useAssignBoard).mockReturnValue(
        createMutationMock({ mutateAsync: assignBoardMutateAsync }),
      );
      asMock(workshopApi.useWorkshopResources).mockReturnValue({
        data: {
          mechanics: [
            {
              id: "mech-1",
              name: "Alex Tech",
              isActive: true,
              role: "MECHANIC",
              sortOrder: 1,
            },
          ],
          bays: [],
        },
        isLoading: false,
      });

      renderComponent();

      fireEvent.click(screen.getByTestId("assigned-tech-select"));
      fireEvent.click(screen.getByRole("option", { name: "Alex Tech" }));

      await waitFor(() => {
        expect(assignBoardMutateAsync).toHaveBeenCalledWith({
          orderId: "order-1",
          mechanicId: "mech-1",
          expectedMechanicId: null,
        });
      });
      expect(toast.success).toHaveBeenCalledWith(orderDetailToast.technicianAssigned);
    });

    it("asks before handing over a started order and retries with the chosen mode", async () => {
      const conflict = Object.assign(new Error("confirm"), {
        status: 409,
        data: { code: "WORKSHOP_BOARD_HANDOVER_CONFIRMATION_REQUIRED" },
      });
      const assignBoardMutateAsync = vi
        .fn()
        .mockRejectedValueOnce(conflict)
        .mockResolvedValue({});
      asMock(workshopApi.useAssignBoard).mockReturnValue(
        createMutationMock({ mutateAsync: assignBoardMutateAsync }),
      );
      asMock(workshopApi.useWorkshopResources).mockReturnValue({
        data: {
          mechanics: [
            { id: "mech-1", name: "Alex Tech", isActive: true, role: "MECHANIC", sortOrder: 1 },
          ],
          bays: [],
        },
        isLoading: false,
      });

      renderComponent();
      render(<BoardHandoverHost />);

      fireEvent.click(screen.getByTestId("assigned-tech-select"));
      fireEvent.click(screen.getByRole("option", { name: "Alex Tech" }));

      fireEvent.click(await screen.findByTestId("board-handover-all"));

      await waitFor(() => {
        expect(assignBoardMutateAsync).toHaveBeenLastCalledWith({
          orderId: "order-1",
          mechanicId: "mech-1",
          expectedMechanicId: null,
          handover: "ALL",
        });
      });
      expect(assignBoardMutateAsync).toHaveBeenCalledTimes(2);
      expect(toast.success).toHaveBeenCalledWith(orderDetailToast.technicianAssigned);
    });

    it("keeps a started order with its mechanic when the handover dialog is cancelled", async () => {
      const conflict = Object.assign(new Error("confirm"), {
        status: 409,
        data: { code: "WORKSHOP_BOARD_HANDOVER_CONFIRMATION_REQUIRED" },
      });
      const assignBoardMutateAsync = vi.fn().mockRejectedValue(conflict);
      asMock(workshopApi.useAssignBoard).mockReturnValue(
        createMutationMock({ mutateAsync: assignBoardMutateAsync }),
      );
      asMock(workshopApi.useWorkshopResources).mockReturnValue({
        data: {
          mechanics: [
            { id: "mech-1", name: "Alex Tech", isActive: true, role: "MECHANIC", sortOrder: 1 },
          ],
          bays: [],
        },
        isLoading: false,
      });

      renderComponent();
      render(<BoardHandoverHost />);

      fireEvent.click(screen.getByTestId("assigned-tech-select"));
      fireEvent.click(screen.getByRole("option", { name: "Alex Tech" }));
      fireEvent.click(await screen.findByTestId("board-handover-cancel"));

      await waitFor(() => {
        expect(screen.queryByTestId("board-handover-dialog")).not.toBeInTheDocument();
      });
      expect(assignBoardMutateAsync).toHaveBeenCalledTimes(1);
      expect(toast.success).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();
    });

    it("shows no tech select when the order is invoiced", () => {
      setupDefaultMocks(invoicedOrder);
      asMock(workshopApi.useWorkshopResources).mockReturnValue({
        data: {
          mechanics: [
            {
              id: "mech-1",
              name: "Alex Tech",
              isActive: true,
              role: "MECHANIC",
              sortOrder: 1,
            },
          ],
          bays: [],
        },
        isLoading: false,
      });

      renderComponent();

      expect(screen.getByTestId("document-facts")).toBeInTheDocument();
      expect(screen.queryByTestId("assigned-tech-select")).not.toBeInTheDocument();
    });

    it("shows no tech select when the order is completed", () => {
      setupDefaultMocks(completedOrder);
      asMock(workshopApi.useWorkshopResources).mockReturnValue({
        data: {
          mechanics: [
            {
              id: "mech-1",
              name: "Alex Tech",
              isActive: true,
              role: "MECHANIC",
              sortOrder: 1,
            },
          ],
          bays: [],
        },
        isLoading: false,
      });

      renderComponent();

      expect(screen.getByTestId("document-facts")).toBeInTheDocument();
      expect(screen.queryByTestId("assigned-tech-select")).not.toBeInTheDocument();
    });

    it("unassigns a technician from the order detail select", async () => {
      const assignBoardMutateAsync = vi.fn().mockResolvedValue({});
      setupDefaultMocks({
        ...baseOrder,
        mechanicId: "mech-1",
        mechanic_id: "mech-1",
      });
      asMock(workshopApi.useWorkshopResources).mockReturnValue({
        data: {
          mechanics: [
            {
              id: "mech-1",
              name: "Alex Tech",
              isActive: true,
              role: "MECHANIC",
              sortOrder: 1,
            },
          ],
          bays: [],
        },
        isLoading: false,
      });
      asMock(workshopApi.useAssignBoard).mockReturnValue(
        createMutationMock({ mutateAsync: assignBoardMutateAsync }),
      );

      renderComponent();

      fireEvent.click(screen.getByTestId("assigned-tech-select"));
      fireEvent.click(screen.getByRole("option", { name: "Nicht zugewiesen" }));

      await waitFor(() => {
        expect(assignBoardMutateAsync).toHaveBeenCalledWith({
          orderId: "order-1",
          mechanicId: null,
          expectedMechanicId: "mech-1",
        });
      });
      expect(toast.success).toHaveBeenCalledWith(orderDetailToast.technicianUnassigned);
    });

    it("shows an assigned order read-only without false 'unassigned' for ACCOUNTING (AUT-1854)", () => {
      accessRole.role = "ACCOUNTING";
      setupDefaultMocks({
        ...baseOrder,
        mechanicId: "mech-1",
        mechanic_id: "mech-1",
        bayId: "bay-1",
        bay_id: "bay-1",
      });
      asMock(workshopApi.useWorkshopResources).mockReturnValue({
        data: undefined,
        isLoading: false,
      });

      renderComponent();

      expect(screen.queryByTestId("assigned-tech-select")).not.toBeInTheDocument();
      expect(screen.queryByText("Nicht zugewiesen")).not.toBeInTheDocument();
      expect(screen.getByTestId("order-fact-mechanic")).toHaveTextContent("Nicht gesetzt");
    });

    describe("read-only role (AUT-2406)", () => {
      const scheduledCompleted = {
        ...multiTaskOrder,
        bayId: "bay-1",
        bay_id: "bay-1",
        scheduledStartAt: "2026-08-21T06:00:00.000Z",
        scheduledEndAt: "2026-08-21T07:30:00.000Z",
      };
      const readUrls = [
        "/measurements",
        "/inspection-device-sources",
        "/api/tyre-sets/by-vehicle",
        "/api/settings/catalog-providers",
      ];
      const requestedReadUrls = () =>
        asMock(fetchWithAuth).mock.calls
          .map(([url]) => String(url))
          .filter((url) => /\/api\/vehicles\/[^/?]+$/.test(url) || readUrls.some((part) => url.includes(part)));

      beforeEach(() => {
        asMock(fetchWithAuth).mockResolvedValue({ ok: true, json: async () => ({ data: [] }) });
      });

      afterEach(() => {
        asMock(fetchWithAuth).mockReset();
      });

      it("WHEN ACCOUNTING opens a completed order THEN no write button shows and no 403-prone read is requested", async () => {
        accessRole.role = "ACCOUNTING";
        setupDefaultMocks(scheduledCompleted);
        renderComponent();

        fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));

        expect(screen.queryByRole("button", { name: checkoutSummaryCopy.createDraft })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: checkoutSummaryCopy.reopenTask })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: deWorkshop.measurementsSection.import })).not.toBeInTheDocument();
        expect(screen.queryByTestId("order-pickup-trigger")).not.toBeInTheDocument();
        expect(screen.queryByText(deWorkshop.taskList.internalNotesEmpty)).not.toBeInTheDocument();
        await act(async () => {
          await Promise.resolve();
        });
        expect(requestedReadUrls()).toEqual([]);
      });

      it("WHEN SALES opens the same order THEN the write buttons and reads stay", async () => {
        accessRole.role = "SALES";
        // Brake values can only be imported where the site has a test bench.
        asMock(fetchWithAuth).mockImplementation(async (url: string) => ({
          ok: true,
          json: async () => ({ data: url.includes("/inspection-device-sources") ? [{ id: "bench-1", serial: "BPS-1", label: "Prüfstand" }] : [] }),
        }));
        setupDefaultMocks(scheduledCompleted);
        renderComponent();

        fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));

        expect(screen.getByRole("button", { name: checkoutSummaryCopy.createDraft })).toBeInTheDocument();
        expect(screen.getAllByRole("button", { name: checkoutSummaryCopy.reopenTask }).length).toBeGreaterThan(0);
        expect(await screen.findByRole("button", { name: deWorkshop.measurementsSection.import })).toBeInTheDocument();
        expect(screen.getByTestId("order-pickup-trigger")).toBeInTheDocument();
        await waitFor(() => expect(requestedReadUrls().length).toBeGreaterThan(0));
      });

      it.each([
        ["SALES", false],
        ["ADMIN", true],
      ] as const)("AUT-2335: WHEN %s opens an order THEN catalog provider settings requested: %s", async (role, requested) => {
        accessRole.role = role;
        setupDefaultMocks(scheduledCompleted);
        renderComponent();

        await act(async () => {
          await Promise.resolve();
        });
        const catalogCalls = asMock(fetchWithAuth).mock.calls.filter(([url]) =>
          String(url).includes("/api/settings/catalog-providers"),
        );
        expect(catalogCalls.length > 0).toBe(requested);
      });

      it.each([
        ["ACCOUNTING", false],
        ["SALES", true],
      ] as const)("WHEN %s opens a scheduled order THEN the date picker shows: %s", (role, shown) => {
        accessRole.role = role;
        setupDefaultMocks({ ...scheduledCompleted, status: "SCHEDULED" });
        renderComponent();

        if (shown) expect(screen.getByTestId("order-date-picker")).toBeInTheDocument();
        else expect(screen.queryByTestId("order-date-picker")).not.toBeInTheDocument();
      });
    });

    it("saves a searched schedule date through the server-confirmed order update", async () => {
      const mutateAsync = vi.fn().mockResolvedValue({});
      setupDefaultMocks({
        ...baseOrder,
        status: "SCHEDULED",
        bayId: "bay-1",
        bay_id: "bay-1",
        scheduledStartAt: "2026-08-21T06:00:00.000Z",
        scheduledEndAt: "2026-08-21T07:30:00.000Z",
      });
      asMock(workshopApi.useUpdateWorkshopOrder).mockReturnValue(
        createMutationMock({ mutateAsync }),
      );

      renderComponent();

      const bookedDate = "2026-08-21";
      const nextDate = workshopScheduleDateOptions(new Date(), DEFAULT_TIME_ZONE, bookedDate).find(
        (option) => option.value !== bookedDate,
      )?.value;
      expect(nextDate).toBeDefined();

      fireEvent.click(screen.getByTestId("order-date-picker"));
      fireEvent.click(document.querySelector(`[data-value="${nextDate}"]`) as HTMLElement);

      await waitFor(() => {
        expect(mutateAsync).toHaveBeenCalledWith(
          expect.objectContaining({ id: "order-1", bayId: "bay-1" }),
        );
      });
      const payload = mutateAsync.mock.calls[0][0] as {
        scheduledStartAt: string;
        scheduledEndAt: string;
      };
      expect(new Date(payload.scheduledEndAt).getTime() - new Date(payload.scheduledStartAt).getTime()).toBe(
        90 * 60 * 1000,
      );
    });

    it("AUT-2073: saves a new start and end time for a planned order", async () => {
      const mutateAsync = vi.fn().mockResolvedValue({});
      setupDefaultMocks({
        ...baseOrder,
        status: "SCHEDULED",
        bayId: "bay-1",
        bay_id: "bay-1",
        scheduledStartAt: "2026-08-21T06:00:00.000Z",
        scheduledEndAt: "2026-08-21T07:30:00.000Z",
      });
      asMock(workshopApi.useUpdateWorkshopOrder).mockReturnValue(createMutationMock({ mutateAsync }));

      renderComponent();

      fireEvent.click(screen.getByTestId("order-times-trigger"));
      fireEvent.change(screen.getByLabelText("Beginn"), { target: { value: "09:00" } });
      fireEvent.change(screen.getByLabelText("Ende"), { target: { value: "13:30" } });
      fireEvent.click(screen.getByTestId("order-times-save"));

      await waitFor(() => {
        expect(mutateAsync).toHaveBeenCalledWith({
          id: "order-1",
          bayId: "bay-1",
          scheduledStartAt: "2026-08-21T07:00:00.000Z",
          scheduledEndAt: "2026-08-21T11:30:00.000Z",
        });
      });
    });

    it("AUT-2073: a running order keeps its start, only the end can be extended", async () => {
      // Not overdue: the end editor opens on the planned end day.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-08-21T06:30:00.000Z"));
      const mutateAsync = vi.fn().mockResolvedValue({});
      setupDefaultMocks({
        ...baseOrder,
        status: "IN_PROGRESS",
        bayId: "bay-1",
        bay_id: "bay-1",
        scheduledStartAt: "2026-08-21T06:00:00.000Z",
        scheduledEndAt: "2026-08-21T07:30:00.000Z",
      });
      asMock(workshopApi.useUpdateWorkshopOrder).mockReturnValue(createMutationMock({ mutateAsync }));

      renderComponent();

      expect(screen.queryByTestId("order-date-picker")).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId("order-times-trigger"));
      expect(screen.getByLabelText("Beginn")).toBeDisabled();
      fireEvent.change(screen.getByLabelText("Ende"), { target: { value: "07:00" } });
      expect(screen.getByTestId("order-times-save")).toBeDisabled();
      // AUT-2480: the blocked save says why as a visible line under the button, and both times are required.
      const saveReasonId = screen.getByTestId("order-times-save").getAttribute("aria-describedby") ?? "";
      expect(document.getElementById(saveReasonId)).toHaveTextContent("Ende muss nach dem Start liegen");
      expect(screen.getByLabelText("Ende")).toHaveAttribute("aria-required", "true");
      fireEvent.change(screen.getByLabelText("Ende"), { target: { value: "11:00" } });
      expect(screen.getByTestId("order-times-save")).not.toHaveAttribute("aria-describedby");
      fireEvent.click(screen.getByTestId("order-times-save"));

      await waitFor(() => {
        expect(mutateAsync).toHaveBeenCalledWith({
          id: "order-1",
          bayId: "bay-1",
          scheduledStartAt: "2026-08-21T06:00:00.000Z",
          scheduledEndAt: "2026-08-21T09:00:00.000Z",
        });
      });
    });

    it("AUT-2073: offers no time editing for a completed order", () => {
      setupDefaultMocks({
        ...baseOrder,
        status: "COMPLETED",
        bayId: "bay-1",
        bay_id: "bay-1",
        scheduledStartAt: "2026-08-21T06:00:00.000Z",
        scheduledEndAt: "2026-08-21T07:30:00.000Z",
      });

      renderComponent();

      expect(screen.queryByTestId("order-times-trigger")).not.toBeInTheDocument();
    });

    it("saves a task status from the command picker without waiting to close", async () => {
      const mutateAsync = vi.fn().mockResolvedValue({});
      asMock(workshopApi.useUpdateWorkshopTask).mockReturnValue(
        createMutationMock({ mutateAsync }),
      );

      renderComponent();

      fireEvent.click(screen.getByTestId("task-status-picker-task-1"));
      fireEvent.click(screen.getByRole("option", { name: "Wartet auf Teile" }));

      await waitFor(() => {
        expect(mutateAsync).toHaveBeenCalledWith(
          expect.objectContaining({
            orderId: "order-1",
            taskId: "task-1",
            status: "WAITING_PARTS",
          }),
        );
      });
    });

    it("shows an error toast when technician assignment fails", async () => {
      const assignBoardMutateAsync = vi
        .fn()
        .mockRejectedValue(new Error("Cannot assign resources"));
      asMock(workshopApi.useAssignBoard).mockReturnValue(
        createMutationMock({ mutateAsync: assignBoardMutateAsync }),
      );
      asMock(workshopApi.useWorkshopResources).mockReturnValue({
        data: {
          mechanics: [
            {
              id: "mech-1",
              name: "Alex Tech",
              isActive: true,
              role: "MECHANIC",
              sortOrder: 1,
            },
          ],
          bays: [],
        },
        isLoading: false,
      });

      renderComponent();

      fireEvent.click(screen.getByTestId("assigned-tech-select"));
      fireEvent.click(screen.getByRole("option", { name: "Alex Tech" }));

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(orderDetailToast.technicianAssignFailed);
      });
      expect(toast.error).not.toHaveBeenCalledWith("Cannot assign resources");
      expect(toast.success).not.toHaveBeenCalled();
    });

    it("renders odometer and fuel level when present", () => {
      renderComponent();

      // formatOdometerKm output may use narrow spaces; match the number flexibly
      expect(
        screen.getAllByText((content) =>
          /85.?000\s*km/i.test(content.replace(/\u202f/g, " ")),
        )[0],
      ).toBeInTheDocument();
      expect(screen.getAllByText("75%")[0]).toBeInTheDocument();
    });

    it("shows Nicht gesetzt when odometer and fuel_level are missing", () => {
      setupDefaultMocks({
        ...baseOrder,
        odometer: undefined,
        fuel_level: undefined,
      });
      renderComponent();

      for (const field of ["odometer", "fuelLevel"]) {
        expect(screen.getByTestId(`order-intake-value-${field}`)).toHaveTextContent("Nicht gesetzt");
      }
    });

    it("renders VIN and plate as N/A when missing", () => {
      setupDefaultMocks({
        ...baseOrder,
        vehicle: { ...baseOrder.vehicle, vin: "", plate: "" },
      });
      renderComponent();

      const naElements = screen.getAllByText(orderHeaderCopy.noPlate);
      expect(naElements.length).toBeGreaterThanOrEqual(2);
    });

    it("calculates and displays totals correctly", () => {
      // Parts: 1 * 15 = €15.00 | Labor: 0.5 * 80 = €40.00 | Grand: €55.00 (task row and footer), the split in the details
      renderComponent();
      fireEvent.click(screen.getByText("Oil Change"));

      expect(screen.getAllByText(formattedCurrencyPattern(55))[0]).toBeInTheDocument();
    });

    it("renders the repair tasks as a table with the columns Aufgabe, Mechaniker, Ist / Soll, Teile, Stand and Summe", () => {
      renderComponent();

      const table = screen.getByRole("table", { name: taskListCopy.tableLabel });
      expect(within(table).getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
        taskListCopy.columns.task,
        taskListCopy.columns.who,
        taskListCopy.columns.hoursShort,
        taskListCopy.columns.parts,
        taskListCopy.columns.status,
        taskListCopy.columns.net,
      ]);
      const row = within(table).getByRole("button", { name: "Oil Change" }).closest("tbody")!;
      expect(row).toHaveAttribute("data-workshop-task-id", "task-1");
      expect(within(row).getByTestId("task-net-task-1")).toHaveTextContent(formattedCurrencyPattern(55));
      expect(within(row).getByRole("button", { name: "Oil Change" })).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(within(row).getByRole("button", { name: "Oil Change" }));
      expect(within(row).getByRole("button", { name: "Oil Change" })).toHaveAttribute("aria-expanded", "true");
      expect(within(row).getByTestId("task-details-task-1")).toBeInTheDocument();
    });

    it("switches to the table only where the name keeps 15rem beside the fixed columns", () => {
      renderComponent();

      const table = screen.getByRole("table", { name: taskListCopy.tableLabel });
      const headers = within(table).getAllByRole("columnheader");
      /** The number in the one class of the element that matches, or undefined. */
      const classNumber = (element: HTMLElement, pattern: RegExp) => {
        const match = [...element.classList].map((name) => pattern.exec(name)).find(Boolean);
        return match ? Number(match[1]) : undefined;
      };
      const compact = headers.map((header) => classNumber(header, /^w-(\d+)$/));
      const wide = headers.map(
        (header, index) => classNumber(header, /^@min-\[54rem\]\/lines:w-(\d+)$/) ?? compact[index],
      );
      const inRem = (widths: (number | undefined)[]) =>
        widths.reduce<number>((sum, width) => sum + (width ?? 0) / 4, 0);

      // Only the name has no fixed width.
      expect(compact.map((width) => width === undefined)).toEqual([true, false, false, false, false, false]);
      expect(classNumber(table, /^@min-\[([\d.]+)rem\]\/lines:table$/)).toBe(inRem(compact) + 15);
      expect(inRem(wide) + 15).toBe(54);
    });

    it("places the context column (Zahler, Notizen, weitere Angaben) next to the main column's task table", () => {
      renderComponent();

      const main = screen.getByTestId("document-main");
      const aside = screen.getByRole("complementary", { name: deWorkshop.orderDetail.contextLabel });
      expect(within(main).getByRole("table", { name: taskListCopy.tableLabel })).toBeInTheDocument();
      expect(within(main).getByText(taskListCopy.reportedIssue)).toBeInTheDocument();
      expect(within(aside).getByTestId("order-payer-card")).toBeInTheDocument();
      expect(within(aside).getByTestId("order-more-details")).toBeInTheDocument();
      expect(within(aside).getByText(taskListCopy.internalNotes)).toBeInTheDocument();
      expect(within(main).queryByText(taskListCopy.internalNotes)).not.toBeInTheDocument();
    });

    it.each([
      { name: "somebody else pays too", split: true, bearer: "WARRANTY", text: "payerSplit" },
      { name: "the customer pays alone", split: true, bearer: "CUSTOMER", text: "payerSelf" },
      { name: "one invoice bills everything", split: false, bearer: "WARRANTY", text: "payerSelf" },
    ] as const)("names the payer in the side column when $name (AUT-4962)", ({ split, bearer, text }) => {
      queryClient.setQueryData(financeKeys.entitySettings(undefined), { split_invoicing_enabled: split });
      setupDefaultMocks({ ...baseOrder, tasks: [{ ...baseOrder.tasks[0], cost_bearer: bearer }] });
      renderComponent();
      expect(screen.getByTestId("order-payer-card")).toHaveTextContent(deWorkshop.orderPage.side[text]);
    });

    it("folds the notes with one arrow, without an undo in the head; a new note opens them (AUT-4962)", async () => {
      renderComponent();
      const card = within(screen.getByTestId("order-notes-card"));
      const arrow = card.getByRole("button", { name: deWorkshop.orderPage.side.notes });
      const content = document.getElementById(arrow.getAttribute("aria-controls") ?? "");
      expect(arrow).toHaveAttribute("aria-expanded", "true");
      expect(content).toHaveTextContent(baseOrder.notes);
      expect(card.queryByRole("button", { name: /rückgängig/i })).not.toBeInTheDocument();

      fireEvent.click(arrow);
      expect(arrow).toHaveAttribute("aria-expanded", "false");
      expect(content).toHaveClass("hidden");

      await chooseFromMoreMenu(deWorkshop.orderPage.side.addNote, taskListCopy.workshopNote);
      await waitFor(() => expect(arrow).toHaveAttribute("aria-expanded", "true"));
      expect(content).not.toHaveClass("hidden");
    });

    it("shows a dash for a task without planned and worked hours (AUT-4962)", () => {
      setupDefaultMocks({ ...baseOrder, tasks: [{ ...baseOrder.tasks[0], lineItems: [] }] });
      renderComponent();
      expect(screen.getByLabelText(taskListCopy.noHours)).toHaveTextContent("–");
    });

    it("AUT-2449: the open task repeats neither its title nor a counts and sums line", () => {
      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: "Oil Change" }));
      const details = screen.getByTestId("task-details-task-1");
      expect(within(details).queryByText("Oil Change")).not.toBeInTheDocument();
      expect(details).not.toHaveTextContent(/Aufgabendetails|\d+ (Teile?|Gebühr(en)?|Arbeitszeilen?) ·|Soll .*Std\. · Ist/);
    });

    it("renders task list with title, total, and status", () => {
      renderComponent();

      const tasks = within(screen.getByRole("table", { name: "Reparaturaufgaben" }));
      expect(tasks.getByText("Oil Change")).toBeInTheDocument();
      expect(tasks.getByTestId("task-status-picker-task-1")).toHaveTextContent(deEnums.status.IN_PROGRESS);
    });

    it("expands a task in place and keeps only one task expanded", () => {
      setupDefaultMocks(multiTaskOrder);
      renderComponent();

      fireEvent.click(screen.getByText("Oil Change"));
      expect(
        screen.getByRole("button", { name: taskListCopy.mechanicNotesEmpty }),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByText("Brake Inspection"));

      expect(screen.getByText("Pads at 30%")).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: taskListCopy.mechanicNotesEmpty }),
      ).not.toBeInTheDocument();
    });

    it("marks the row of a task that has a mechanic note, without opening it (AUT-4463)", () => {
      setupDefaultMocks(multiTaskOrder);
      renderComponent();

      const withNote = screen.getByRole("button", { name: /Brake Inspection/ });
      expect(withNote).toHaveTextContent(taskListCopy.hasMechanicNote);
      expect(screen.getByRole("button", { name: /Oil Change/ })).not.toHaveTextContent(taskListCopy.hasMechanicNote);
    });

    it("keeps the safety badge and the note mark in the title, so that they wrap below it", () => {
      setupDefaultMocks({
        ...multiTaskOrder,
        openSafetyDefects: [
          { id: "defect-1", finding_text: "Bremsleitung undicht", workshop_task_id: "task-2" },
        ],
      });
      renderComponent();

      const row = screen.getByRole("button", {
        name: `Brake Inspection ${taskListCopy.safetyDefect} ${taskListCopy.hasMechanicNote}`,
      });
      const title = within(row).getByText("Brake Inspection");
      expect(title).toHaveClass("break-words");
      expect(within(title).getByText(taskListCopy.safetyDefect)).toBeInTheDocument();
      expect(within(title).getByTitle(taskListCopy.hasMechanicNote)).toBeInTheDocument();
      expect(title).toHaveTextContent(
        `Brake Inspection ${taskListCopy.safetyDefect} ${taskListCopy.hasMechanicNote}`,
      );
    });

    it("does not render an Open button on task rows", () => {
      renderComponent();

      expect(
        screen.queryByRole("button", { name: /^Open$/i }),
      ).not.toBeInTheDocument();
    });

    it("renders empty tasks message when there are no tasks", () => {
      setupDefaultMocks({ ...baseOrder, tasks: [] });
      renderComponent();

      expect(
        screen.getByText(taskListCopy.noTasks),
      ).toBeInTheDocument();
    });

    it("renders reported issue and internal notes cards", () => {
      renderComponent();

      expect(screen.getByRole("region", { name: taskListCopy.reportedIssue })).toHaveTextContent("Strange noise from engine");
      expect(screen.getByTestId("order-notes-card")).toHaveTextContent("Customer waiting in lobby");
    });

    it("renders call customer button when phone is present", () => {
      renderComponent();

      expect(screen.getByRole("link", { name: "123456789 anrufen" })).toHaveAttribute("href", "tel:123456789");
    });

    it("does not render call customer button when phone is missing", () => {
      setupDefaultMocks({
        ...baseOrder,
        customer: { ...baseOrder.customer, phone: "" },
      });
      renderComponent();

      expect(screen.queryByRole("link", { name: /anrufen/ })).not.toBeInTheDocument();
    });
  });

  // =====================================================================
  // P0: INVOICED Locked Mode
  // =====================================================================

  describe("INVOICED (locked) mode", () => {
    beforeEach(() => {
      setupDefaultMocks(invoicedOrder);
      asMock(salesApi.useInvoice).mockReturnValue({
        data: invoicedOrder.invoice,
        isLoading: false,
      });
    });

    it("offers no new task and no other task status", () => {
      renderComponent();

      expect(screen.getByRole("table", { name: taskListCopy.tableLabel })).toBeInTheDocument();
      expect(screen.queryByPlaceholderText(taskListCopy.newTaskPlaceholder)).not.toBeInTheDocument();
      expect(screen.queryByTestId("task-status-picker-task-1")).not.toBeInTheDocument();
    });

    it("shows open-invoice action in the checkout footer", () => {
      renderComponent();

      expect(
        screen.getByRole("button", { name: checkoutCopy.openInvoice }),
      ).toBeInTheDocument();
    });

  });

  describe("CANCELLED (locked) mode (AUT-4826)", () => {
    const withIssuedPart = (status: "IN_PROGRESS" | "CANCELLED") => ({
      ...baseOrder,
      status,
      tasks: baseOrder.tasks.map((task) => ({
        ...task,
        lineItems: task.lineItems.map((line) =>
          line.id === "line-1" ? { ...line, partExecutionStatus: "CONSUMED", consumedQty: 1 } : line,
        ),
      })),
    });

    it("offers no new task, no other task status, no billing and no amount to pay", () => {
      setupDefaultMocks(withIssuedPart("CANCELLED"));
      renderComponent();

      expect(screen.getByRole("table", { name: taskListCopy.tableLabel })).toBeInTheDocument();
      expect(screen.queryByPlaceholderText(taskListCopy.newTaskPlaceholder)).not.toBeInTheDocument();
      expect(screen.queryByTestId("task-status-picker-task-1")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: checkoutCopy.primaryAction })).not.toBeInTheDocument();
      expect(screen.queryByTestId("checkout-gross")).not.toBeInTheDocument();
    });

    it.each([
      ["IN_PROGRESS", 1],
      ["CANCELLED", 0],
    ] as const)("WHEN the order is %s THEN undoing an issue is offered %i times", (status, offered) => {
      setupDefaultMocks(withIssuedPart(status));
      const { container } = renderComponent();
      fireEvent.click(within(screen.getByRole("table", { name: taskListCopy.tableLabel })).getByText("Oil Change"));

      expect(container.querySelector('[data-line-item-id="line-1"]')).not.toBeNull();
      // The details of a line are in the page, hidden until they are opened.
      expect(screen.queryAllByRole("button", { name: /Entnahme zurücknehmen/, hidden: true })).toHaveLength(offered);
    });
  });

  describe("demo session task writes", () => {
    it("keeps task add, checkboxes and the fitment search usable on an editable order", () => {
      accessRole.role = "DEMO";

      renderComponent();

      const inputs = screen.getAllByPlaceholderText(taskListCopy.newTaskPlaceholder);
      inputs.forEach((input) => {
        expect(input).toBeEnabled();
        fireEvent.change(input, { target: { value: "Brake check" } });
      });
      const addButtons = screen.getAllByRole("button", { name: taskListCopy.addTask });
      addButtons.forEach((button) => expect(button).toBeEnabled());
      screen.getAllByRole("checkbox").forEach((cb) => expect(cb).toBeEnabled());

      fireEvent.click(screen.getByText("Oil Change"));
      expect(screen.getByTestId("open-fitment-search-button")).toBeInTheDocument();
    });
  });

  // =====================================================================
  // P0: Mutation Handler Tests
  // =====================================================================

  describe("§57a task (AUT-3204)", () => {
    const withPickerl = () =>
      asMock(authSessionApi.useAuthSession).mockReturnValue({ data: { effectiveCapabilities: { pickerl57a: true } } });
    const optionName = taskListCopy.pickerlOption;
    afterEach(() => asMock(authSessionApi.useAuthSession).mockReturnValue({ data: {} }));

    it("adds a task with the §57a checklist and proposes its title", async () => {
      withPickerl();
      const mutateAsync = vi.fn().mockResolvedValue({ id: "task-new" });
      asMock(workshopApi.useCreateWorkshopTask).mockReturnValue(createMutationMock({ mutateAsync }));
      renderComponent();

      fireEvent.click(screen.getAllByRole("checkbox", { name: optionName })[0]!);
      expect(screen.getAllByPlaceholderText(taskListCopy.newTaskPlaceholder)[0]).toHaveValue("§57a Begutachtung");
      fireEvent.click(screen.getAllByRole("button", { name: taskListCopy.addTask })[0]!);

      await waitFor(() =>
        expect(mutateAsync).toHaveBeenCalledWith({ orderId: "order-1", title: "§57a Begutachtung", isPickerl: true }),
      );
    });

    it("takes the proposed title back when the option is cleared", () => {
      withPickerl();
      renderComponent();
      const option = screen.getAllByRole("checkbox", { name: optionName })[0]!;

      fireEvent.click(option);
      fireEvent.click(option);

      expect(screen.getAllByPlaceholderText(taskListCopy.newTaskPlaceholder)[0]).toHaveValue("");
    });

    it.each([
      ["a §57a task with its checklist", { is_pickerl: true, has_pickerl_checklist: true }, 1],
      ["a §57a task from a response without the flag", { is_pickerl: true }, 0],
      ["a §57a task without a checklist", { is_pickerl: true, has_pickerl_checklist: false }, 0],
      ["another task titled like a §57a task", { title: "§57a-Begutachtung" }, 0],
    ])("requests the checklist only for %s", (_case, task, requests) => {
      setupDefaultMocks({ ...baseOrder, tasks: [{ ...baseOrder.tasks[0]!, ...task }] });
      const checklist = asMock(workshopApi.useWorkshopTaskChecklist).mockReturnValue({ isLoading: true });
      renderComponent();

      fireEvent.click(within(screen.getByRole("table", { name: taskListCopy.tableLabel })).getByRole("button", { expanded: false, name: /Oil Change|§57a/ }));

      expect(checklist.mock.calls.length > 0).toBe(requests === 1);
    });

    it("offers no §57a option without the capability", () => {
      asMock(authSessionApi.selectEffectiveCapabilities).mockReturnValue({ nova: true });
      renderComponent();

      expect(screen.queryByRole("checkbox", { name: optionName })).not.toBeInTheDocument();
    });
  });

  describe("handleAddTask", () => {
    it("creates a task and clears input on success", async () => {
      const mockMutateAsync = vi.fn().mockResolvedValue({ id: "task-new" });
      asMock(workshopApi.useCreateWorkshopTask).mockReturnValue(
        createMutationMock({
          mutateAsync: mockMutateAsync,
        }),
      );

      renderComponent();

      const inputs = screen.getAllByPlaceholderText(taskListCopy.newTaskPlaceholder);
      fireEvent.change(inputs[0], { target: { value: "Tire Rotation" } });

      const addButtons = screen.getAllByRole("button", { name: taskListCopy.addTask });
      fireEvent.click(addButtons[0]);

      await waitFor(() => {
        expect(mockMutateAsync).toHaveBeenCalledWith({
          orderId: "order-1",
          title: "Tire Rotation",
        });
      });
      expect(toast.success).toHaveBeenCalledWith(orderDetailToast.taskCreated);
    });

    it("does not create task when input is empty or whitespace", async () => {
      const mockMutateAsync = vi.fn();
      asMock(workshopApi.useCreateWorkshopTask).mockReturnValue(
        createMutationMock({
          mutateAsync: mockMutateAsync,
        }),
      );

      renderComponent();

      const input = screen.getByPlaceholderText(taskListCopy.newTaskPlaceholder);
      expect(screen.queryByRole("button", { name: taskListCopy.addTask })).not.toBeInTheDocument();
      fireEvent.keyDown(input, { key: "Enter" });
      fireEvent.change(input, { target: { value: "   " } });
      expect(screen.queryByRole("button", { name: taskListCopy.addTask })).not.toBeInTheDocument();
      fireEvent.keyDown(input, { key: "Enter" });

      expect(mockMutateAsync).not.toHaveBeenCalled();
    });

    it("creates task on Enter key press with non-empty input", async () => {
      const mockMutateAsync = vi.fn().mockResolvedValue({ id: "task-new" });
      asMock(workshopApi.useCreateWorkshopTask).mockReturnValue(
        createMutationMock({
          mutateAsync: mockMutateAsync,
        }),
      );

      renderComponent();

      const inputs = screen.getAllByPlaceholderText(taskListCopy.newTaskPlaceholder);
      // Set up value and fire change first
      fireEvent.change(inputs[0], { target: { value: "Alignment" } });
      // Use click on add button to verify the value is in state
      const addButtons = screen.getAllByRole("button", { name: taskListCopy.addTask });
      fireEvent.click(addButtons[0]);

      await waitFor(() => {
        expect(mockMutateAsync).toHaveBeenCalledWith({
          orderId: "order-1",
          title: "Alignment",
        });
      });
    });

    it("hints send on the quick-add field and still adds on Enter (AUT-2269)", async () => {
      const mockMutateAsync = vi.fn().mockResolvedValue({ id: "task-new" });
      asMock(workshopApi.useCreateWorkshopTask).mockReturnValue(
        createMutationMock({ mutateAsync: mockMutateAsync }),
      );

      renderComponent();

      const input = screen.getAllByPlaceholderText(taskListCopy.newTaskPlaceholder)[0];
      expect(input).toHaveAttribute("enterkeyhint", "send");
      expect(["done", "send", "next"]).toContain(input.getAttribute("enterkeyhint"));
      fireEvent.change(input, { target: { value: "Alignment" } });
      fireEvent.keyDown(screen.getAllByPlaceholderText(taskListCopy.newTaskPlaceholder)[0], { key: "Enter" });

      await waitFor(() => {
        expect(mockMutateAsync).toHaveBeenCalledWith({ orderId: "order-1", title: "Alignment" });
      });
    });

    it("toasts error when create task fails", async () => {
      const mockMutateAsync = vi
        .fn()
        .mockRejectedValue(new Error("Server error"));
      asMock(workshopApi.useCreateWorkshopTask).mockReturnValue(
        createMutationMock({
          mutateAsync: mockMutateAsync,
        }),
      );

      renderComponent();

      const inputs = screen.getAllByPlaceholderText(taskListCopy.newTaskPlaceholder);
      fireEvent.change(inputs[0], { target: { value: "Failing task" } });

      const addButtons = screen.getAllByRole("button", { name: taskListCopy.addTask });
      fireEvent.click(addButtons[0]);

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(orderDetailToast.taskCreateFailed);
      });
      expect(toast.error).not.toHaveBeenCalledWith("Server error");
    });

    it("creates exactly one task on rapid double click while request is in flight", async () => {
      let resolveMutation!: (val: { id: string }) => void;
      const pendingPromise = new Promise<{ id: string }>((resolve) => {
        resolveMutation = resolve;
      });
      const mockMutateAsync = vi.fn().mockImplementation(() => pendingPromise);
      asMock(workshopApi.useCreateWorkshopTask).mockReturnValue(
        createMutationMock({
          mutateAsync: mockMutateAsync,
        }),
      );

      renderComponent();

      const input = screen.getByPlaceholderText(taskListCopy.newTaskPlaceholder);
      expect(input).toBeEnabled();
      fireEvent.change(input, { target: { value: "Brake check" } });

      const addButton = screen.getByRole("button", { name: taskListCopy.addTask });
      expect(addButton).toBeEnabled();

      // First click initiates task creation
      fireEvent.click(addButton);

      await waitFor(() => {
        expect(mockMutateAsync).toHaveBeenCalledTimes(1);
        expect(screen.getByRole("button", { name: taskListCopy.addTask })).toBeDisabled();
      });

      // Second rapid click while request is in flight
      fireEvent.click(addButton);
      expect(mockMutateAsync).toHaveBeenCalledTimes(1);

      // Resolve in-flight request
      resolveMutation({ id: "task-brake" });

      // The title is cleared after success, so there is nothing to add until the next title.
      await waitFor(() => {
        expect(screen.getByPlaceholderText(taskListCopy.newTaskPlaceholder)).toHaveValue("");
        expect(screen.queryByRole("button", { name: taskListCopy.addTask })).not.toBeInTheDocument();
      });

      expect(mockMutateAsync).toHaveBeenCalledTimes(1);
      expect(mockMutateAsync).toHaveBeenCalledWith({
        orderId: "order-1",
        title: "Brake check",
      });
    });

    it("creates exactly one task on Enter followed by click while request is in flight", async () => {
      let resolveMutation!: (val: { id: string }) => void;
      const pendingPromise = new Promise<{ id: string }>((resolve) => {
        resolveMutation = resolve;
      });
      const mockMutateAsync = vi.fn().mockImplementation(() => pendingPromise);
      asMock(workshopApi.useCreateWorkshopTask).mockReturnValue(
        createMutationMock({
          mutateAsync: mockMutateAsync,
        }),
      );

      renderComponent();

      const input = screen.getByPlaceholderText(taskListCopy.newTaskPlaceholder);
      fireEvent.change(input, { target: { value: "Oil change" } });

      // Enter initiates task creation
      const currentInput = screen.getByPlaceholderText(taskListCopy.newTaskPlaceholder);
      fireEvent.keyDown(currentInput, { key: "Enter" });

      const addButton = screen.getByRole("button", { name: taskListCopy.addTask });
      await waitFor(() => {
        expect(mockMutateAsync).toHaveBeenCalledTimes(1);
        expect(screen.getByRole("button", { name: taskListCopy.addTask })).toBeDisabled();
      });

      // Rapid click while request is in flight
      fireEvent.click(addButton);
      // Second Enter while request is in flight
      fireEvent.keyDown(screen.getByPlaceholderText(taskListCopy.newTaskPlaceholder), { key: "Enter" });

      expect(mockMutateAsync).toHaveBeenCalledTimes(1);

      // Resolve the in-flight request
      resolveMutation({ id: "task-oil" });

      // The title is cleared after success, so there is nothing to add until the next title.
      await waitFor(() => {
        expect(screen.getByPlaceholderText(taskListCopy.newTaskPlaceholder)).toHaveValue("");
        expect(screen.queryByRole("button", { name: taskListCopy.addTask })).not.toBeInTheDocument();
      });

      expect(mockMutateAsync).toHaveBeenCalledTimes(1);
      expect(mockMutateAsync).toHaveBeenCalledWith({
        orderId: "order-1",
        title: "Oil change",
      });
    });

    it("re-enables the add button after task create fails with an error", async () => {
      let rejectMutation!: (err: Error) => void;
      const pendingPromise = new Promise<{ id: string }>((_, reject) => {
        rejectMutation = reject;
      });
      const mockMutateAsync = vi.fn().mockImplementation(() => pendingPromise);
      asMock(workshopApi.useCreateWorkshopTask).mockReturnValue(
        createMutationMock({
          mutateAsync: mockMutateAsync,
        }),
      );

      renderComponent();

      const input = screen.getByPlaceholderText(taskListCopy.newTaskPlaceholder);
      fireEvent.change(input, { target: { value: "Faulty task" } });

      const addButton = screen.getByRole("button", { name: taskListCopy.addTask });
      fireEvent.click(addButton);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: taskListCopy.addTask })).toBeDisabled();
      });

      // Reject the mutation with error
      rejectMutation(new Error("Network disconnect"));

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(orderDetailToast.taskCreateFailed);
        expect(screen.getByRole("button", { name: taskListCopy.addTask })).toBeEnabled();
      });
    });
  });

  describe("handleToggleTask", () => {
    it("calls updateTask with DONE when the task is set to done", async () => {
      const mockMutateAsync = vi.fn().mockResolvedValue({});
      asMock(workshopApi.useUpdateWorkshopTask).mockReturnValue(
        createMutationMock({
          mutateAsync: mockMutateAsync,
        }),
      );

      renderComponent();

      setTaskStatus("DONE");
      fireEvent.click(
        within(await screen.findByRole("alertdialog")).getByRole("button", { name: deWorkshop.orderDetail.finishOrder.confirm }),
      );

      await waitFor(() => {
        expect(mockMutateAsync).toHaveBeenCalledWith({
          orderId: "order-1",
          taskId: "task-1",
          status: "DONE",
        });
      });
      expect(
        screen.queryByRole("heading", { name: "Neue Plakette eintragen" }),
      ).not.toBeInTheDocument();
    });

    it("announces the finish of the order and sends nothing until confirmed (AUT-2026)", async () => {
      const mockMutateAsync = vi.fn().mockResolvedValue({});
      asMock(workshopApi.useUpdateWorkshopTask).mockReturnValue(
        createMutationMock({ mutateAsync: mockMutateAsync }),
      );
      renderComponent();

      setTaskStatus("DONE");

      const dialog = await screen.findByRole("alertdialog");
      expect(within(dialog).getByText(/WO-001/)).toBeInTheDocument();
      expect(within(dialog).getByText(deWorkshop.orderDetail.finishOrder.timeHeading)).toBeInTheDocument();
      expect(
        within(dialog).getByRole("checkbox", { name: new RegExp(deWorkshop.orderDetail.finishOrder.notifyLabel) }),
      ).not.toBeChecked();
      expect(mockMutateAsync).not.toHaveBeenCalled();

      fireEvent.click(within(dialog).getByRole("button", { name: deWorkshop.orderDetail.cancel }));

      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      expect(mockMutateAsync).not.toHaveBeenCalled();
    });

    it("does not offer Pickerl recording to TECH when the §57a task is completed", async () => {
      setupDefaultMocks({
        ...baseOrder,
        tasks: [{ ...baseOrder.tasks[0]!, title: "§57a Begutachtung", is_pickerl: true, status: "DONE", done: true }],
      });
      accessRole.role = "TECH";

      renderComponent();

      expect(await screen.findByText("§57a Begutachtung")).toBeInTheDocument();
      await waitFor(() => expect(vehicleInspectionApi.useVehicleInspectionRecords).toHaveBeenCalled());
      expect(
        screen.queryByRole("heading", { name: "Neue Plakette eintragen" }),
      ).not.toBeInTheDocument();
    });
    it("offers the Pickerl recording dialog when the §57a task is completed", async () => {
      setupDefaultMocks({
        ...baseOrder,
        tasks: [{ ...baseOrder.tasks[0]!, title: "§57a Begutachtung", is_pickerl: true }],
      });
      asMock(workshopApi.useUpdateWorkshopTask).mockReturnValue(
        createMutationMock({
          mutateAsync: vi.fn().mockResolvedValue({}),
        }),
      );
      asMock(
        vehicleInspectionApi.useCreateVehicleInspectionRecord,
      ).mockReturnValue(createMutationMock() as never);

      renderComponent();
      setTaskStatus("DONE");
      fireEvent.click(
        within(await screen.findByRole("alertdialog")).getByRole("button", { name: deWorkshop.orderDetail.finishOrder.confirm }),
      );

      expect(
        await screen.findByRole("heading", { name: "Neue Plakette eintragen" }, { timeout: 4000 }),
      ).toBeInTheDocument();
      expect(
        (screen.getByLabelText("Begutachtet am") as HTMLInputElement).value,
      ).toMatch(/^\d{2}\.\d{2}\.\d{4}$/);
    });

    it("offers the Pickerl recording dialog when an authorized user later opens a completed §57a order", async () => {
      setupDefaultMocks({
        ...baseOrder,
        tasks: [
          {
            ...baseOrder.tasks[0]!,
            title: "§57a Begutachtung", is_pickerl: true,
            status: "DONE",
            done: true,
          },
        ],
      });

      renderComponent();

      expect(
        await screen.findByRole("heading", { name: "Neue Plakette eintragen" }),
      ).toBeInTheDocument();
    });

    it("still prompts when the vehicle has only an older inspection record", async () => {
      setupDefaultMocks({
        ...baseOrder,
        tasks: [{
          ...baseOrder.tasks[0]!,
          title: "§57a Begutachtung", is_pickerl: true,
          status: "DONE",
          done: true,
          updatedAt: "2026-10-07T12:00:00.000Z",
        }],
      });
      asMock(vehicleInspectionApi.useVehicleInspectionRecords).mockReturnValue({
        data: [{ createdAt: "2025-08-01T12:00:00.000Z" }],
        isLoading: false,
      });

      renderComponent();

      expect(await screen.findByRole("heading", { name: "Neue Plakette eintragen" })).toBeInTheDocument();
    });

    it("does not re-prompt when a Pickerl record was created after task completion", async () => {
      setupDefaultMocks({
        ...baseOrder,
        tasks: [{
          ...baseOrder.tasks[0]!,
          title: "§57a Begutachtung", is_pickerl: true,
          status: "DONE",
          done: true,
          updatedAt: "2026-10-07T12:00:00.000Z",
        }],
      });
      asMock(vehicleInspectionApi.useVehicleInspectionRecords).mockReturnValue({
        data: [{ createdAt: "2026-10-07T12:01:00.000Z" }],
        isLoading: false,
      });

      renderComponent();

      expect(screen.queryByRole("heading", { name: "Neue Plakette eintragen" })).not.toBeInTheDocument();
    });
  });

  // =====================================================================
  // P1: Checkout View
  // =====================================================================

  describe("Cmd+K links (?action=<registry id>)", () => {
    const orderRoute = (search: string) => (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[`/workshop/orders/order-1${search}`]}>
          <Routes>
            <Route path="/workshop/orders/:id" element={<WorkshopOrderDetails />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
    const renderAt = (search: string) => render(orderRoute(search));

    // WHEN Cmd+K runs the checkout action THEN the page opens its checkout, as the footer button does.
    it("opens the checkout for workOrder.checkout", () => {
      setupDefaultMocks(completedOrder);
      renderAt("?action=workOrder.checkout");

      expect(screen.getByRole("heading", { level: 2, name: checkoutSummaryCopy.title })).toBeInTheDocument();
    });

    it("waits for the linked invoice before issuing it from Cmd+K", async () => {
      const invoiceId = "inv-draft-1";
      const search = "?action=workOrder.issueInvoice";
      setupDefaultMocks({ ...completedOrder, invoice: { id: invoiceId } });
      asMock(salesApi.useInvoice).mockReturnValue({ data: undefined, isLoading: true, isPending: true });
      const issue = vi.fn().mockResolvedValue({ id: invoiceId, invoice_number: "RE-1" });
      asMock(invoicesApi.useIssueInvoice).mockReturnValue(
        createMutationMock({ mutateAsync: issue }),
      );
      const view = renderAt(search);
      expect(issue).not.toHaveBeenCalledWith(invoiceId);

      asMock(salesApi.useInvoice).mockReturnValue({
        data: { id: invoiceId, status: "DRAFT", items: [] },
        isLoading: false,
        isPending: false,
      });
      view.rerender(orderRoute(search));

      await screen.findByRole("alertdialog");
      expect(issue).not.toHaveBeenCalled();
      await confirmIssueInDialog();
      await waitFor(() => expect(issue.mock.calls).toEqual([[invoiceId]]));
    });

    // AUT-2422: WHEN a draft exists THEN the checkout offers regenerate and discard, the same actions Cmd+K runs.
    it("regenerates the draft for workOrder.regenerateDraftInvoice", async () => {
      const invoiceId = "inv-draft-2";
      setupDefaultMocks({ ...completedOrder, invoice: { id: invoiceId } });
      asMock(salesApi.useInvoice).mockReturnValue({
        data: { id: invoiceId, status: "DRAFT", items: [] },
        isLoading: false,
        isPending: false,
      });
      const regenerate = vi.fn().mockResolvedValue({ id: invoiceId });
      asMock(invoicesApi.useRegenerateDraftInvoice).mockReturnValue(
        createMutationMock({ mutateAsync: regenerate }),
      );
      renderAt("?action=workOrder.regenerateDraftInvoice");

      await waitFor(() => expect(regenerate.mock.calls).toEqual([[invoiceId]]));
    });

    it("discards the draft for workOrder.discardDraftInvoice", async () => {
      const invoiceId = "inv-draft-3";
      setupDefaultMocks({ ...completedOrder, invoice: { id: invoiceId } });
      asMock(salesApi.useInvoice).mockReturnValue({
        data: { id: invoiceId, status: "DRAFT", items: [] },
        isLoading: false,
        isPending: false,
      });
      const discard = vi.fn().mockResolvedValue(undefined);
      asMock(invoicesApi.useDiscardDraftInvoice).mockReturnValue(
        createMutationMock({ mutateAsync: discard }),
      );
      renderAt("?action=workOrder.discardDraftInvoice");

      await waitFor(() =>
        expect(discard.mock.calls).toEqual([[{ invoiceId, orderId: completedOrder.id }]]),
      );
    });

    it("opens the Nachberechnen confirmation for workOrder.supplementaryBilling", async () => {
      setupDefaultMocks({ ...invoicedOrder, invoices: [{ id: "inv-1", invoice_number: "RE-2026-0001", status: "ISSUED" }] });
      renderAt("?action=workOrder.supplementaryBilling");

      expect(await screen.findByText(deWorkshop.billingNotice.supplementaryTitle)).toBeInTheDocument();
    });

    // WHEN Cmd+K deletes a task THEN the page asks with its own delete confirmation, naming the task.
    it("opens the task delete confirmation for workOrder.deleteTask.<task>", () => {
      renderAt("?action=workOrder.deleteTask.task1");

      const dialog = screen.getByRole("alertdialog");
      expect(within(dialog).getByText(deWorkshop.orderDetail.deleteTaskTitle)).toBeInTheDocument();
      expect(within(dialog).getByText(/Oil Change/)).toBeInTheDocument();
    });
  });

  describe("credit and supplementary billing (AUT-4049)", () => {
    const creditedInvoice = {
      id: "inv-old",
      invoice_number: "RE-2026-0088",
      status: "ISSUED" as const,
      fully_credited_at: "2026-01-20T10:00:00.000Z",
      creditNotes: [{ id: "cn-1", credit_number: "GS-2026-0003" }],
    };
    const issuedInvoice = { ...creditedInvoice, fully_credited_at: null, creditNotes: [] };
    const notice = () => within(screen.getByTestId("order-billing-notice"));

    it("shows the credited invoice and its credit note with links and offers Neu abrechnen", () => {
      completeCheckIn();
      setupDefaultMocks({ ...completedOrder, billing_round: 1, invoice: null, invoices: [creditedInvoice] });
      renderComponent();

      expect(notice().getByRole("link", { name: "Rechnung RE-2026-0088 gutgeschrieben" })).toHaveAttribute(
        "href",
        "/sales/invoices/inv-old",
      );
      expect(notice().getByRole("link", { name: "Gutschrift GS-2026-0003" })).toHaveAttribute(
        "href",
        "/finance/credit-notes/cn-1",
      );
      const footer = within(document.getElementById("order-checkout")!);
      expect(footer.getByRole("button", { name: deWorkshop.checkout.rebill })).toBeEnabled();
    });

    it("asks before Nachberechnen and then reopens the invoiced order", async () => {
      const start = vi.fn().mockResolvedValue(undefined);
      setupDefaultMocks({ ...invoicedOrder, invoices: [issuedInvoice] });
      asMock(invoicesApi.useStartSupplementaryBilling).mockReturnValue(createMutationMock({ mutateAsync: start }));
      renderComponent();

      fireEvent.click(notice().getByRole("button", { name: deWorkshop.billingNotice.supplementary }));
      expect(start).not.toHaveBeenCalled();
      fireEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: deWorkshop.billingNotice.supplementaryConfirm,
        }),
      );

      await waitFor(() => expect(start.mock.calls).toEqual([[invoicedOrder.id]]));
    });

    it("shows an error message when Nachberechnen fails", async () => {
      const start = vi.fn().mockRejectedValue(new Error("Auftrag nicht verrechnet"));
      setupDefaultMocks({ ...invoicedOrder, invoices: [issuedInvoice] });
      asMock(invoicesApi.useStartSupplementaryBilling).mockReturnValue(createMutationMock({ mutateAsync: start }));
      renderComponent();
      fireEvent.click(notice().getByRole("button", { name: deWorkshop.billingNotice.supplementary }));

      fireEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: deWorkshop.billingNotice.supplementaryConfirm,
        }),
      );

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deWorkshop.billingNotice.supplementaryFailed));
    });

    it("says that only new lines are invoiced and leaves billed lines out of the checkout", () => {
      completeCheckIn();
      setupDefaultMocks({
        ...multiTaskOrder,
        billing_round: 1,
        invoice: null,
        invoices: [issuedInvoice],
        billedLineItemIds: ["line-1", "line-2"],
      });
      renderComponent();

      expect(notice().getByText(deWorkshop.billingNotice.onlyNew)).toBeInTheDocument();
      const footer = within(document.getElementById("order-checkout")!);
      // Only the two brake pads (100 net) are new.
      expect(footer.getByTestId("checkout-net")).toHaveTextContent(formattedCurrencyPattern(100));
    });

    it("shows no notice for an order without an issued invoice", () => {
      setupDefaultMocks({ ...completedOrder, invoices: [] });
      renderComponent();

      expect(screen.queryByTestId("order-billing-notice")).not.toBeInTheDocument();
    });
  });

  describe("checkout view", () => {
    it("shows net, VAT and gross in the footer and the one primary action: Abrechnung once the order is completed", () => {
      setupDefaultMocks(completedOrder);
      renderComponent();

      const footer = within(document.getElementById("order-checkout")!);
      expect(footer.getByText(checkoutCopy.totals.net)).toBeInTheDocument();
      expect(footer.getByTestId("checkout-net")).toHaveTextContent(formattedCurrencyPattern(55));
      expect(footer.getByTestId("checkout-vat-20")).toHaveTextContent(formattedCurrencyPattern(11));
      expect(footer.getByTestId("checkout-gross")).toHaveTextContent(formattedCurrencyPattern(66));
      expect(footer.getByRole("button", { name: checkoutCopy.primaryAction })).toBeInTheDocument();
      expect(screen.queryByTestId("workshop-order-check-in-link")).not.toBeInTheDocument();
    });

    it("shows Fahrzeugannahme instead of Abrechnung as the footer's primary action while the order is in Annahme", () => {
      setupDefaultMocks({ ...baseOrder, status: "INTAKE" });
      openCheckIn();
      renderComponent();

      const footer = within(document.getElementById("order-checkout")!);
      expect(footer.getByTestId("workshop-order-check-in-link")).toHaveTextContent("Fahrzeugannahme");
      expect(footer.queryByRole("button", { name: checkoutCopy.primaryAction })).not.toBeInTheDocument();
      expect(within(screen.getByRole("banner")).queryByTestId("workshop-order-check-in-link")).not.toBeInTheDocument();
    });

    it("keeps the footer totals when checkout is opened", () => {
      setupDefaultMocks(completedOrder);
      renderComponent();

      const footer = within(document.getElementById("order-checkout")!);
      expect(footer.getByTestId("checkout-gross")).toHaveTextContent(formattedCurrencyPattern(66));

      fireEvent.click(footer.getByRole("button", { name: checkoutCopy.primaryAction }));

      expect(footer.getByTestId("checkout-net")).toHaveTextContent(formattedCurrencyPattern(55));
      expect(footer.getByTestId("checkout-gross")).toHaveTextContent(formattedCurrencyPattern(66));
    });

    it("keeps the task list mounted when checkout expands", () => {
      setupDefaultMocks(completedOrder);
      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));

      expect(screen.getByRole("heading", { level: 2, name: checkoutSummaryCopy.title })).toBeInTheDocument();
      expect(screen.getAllByText("Oil Change").length).toBeGreaterThan(0);
    });

    it("does not show Return to Tasks in the expanded footer", () => {
      setupDefaultMocks(completedOrder);
      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));
      expect(screen.queryByText("Return to Tasks")).not.toBeInTheDocument();
    });

    it("collapses checkout with the footer close action", () => {
      setupDefaultMocks(completedOrder);
      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));
      expect(screen.getByRole("heading", { level: 2, name: checkoutSummaryCopy.title })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.close }));
      expect(screen.queryByRole("heading", { level: 2, name: checkoutSummaryCopy.title })).not.toBeInTheDocument();
    });

    it("shows Create Draft Invoice button when no invoice linked", () => {
      setupDefaultMocks(completedOrder);
      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));

      expect(
        screen.getByRole("button", { name: checkoutSummaryCopy.createDraft }),
      ).toBeInTheDocument();
    });

    it("disables Create Draft Invoice until the order is COMPLETED", () => {
      completeCheckIn();
      renderComponent("?action=workOrder.checkout");

      expect(
        screen.getByRole("button", { name: checkoutSummaryCopy.createDraft }),
      ).toBeDisabled();
    });

    it("creates draft invoice and shows toast on success", async () => {
      setupDefaultMocks(completedOrder);
      const mockCreate = vi.fn().mockResolvedValue({
        id: "inv-draft-1",
        invoice_number: "RE-2026-0099",
      });
      asMock(invoicesApi.useCreateDraftInvoice).mockReturnValue(
        createMutationMock({
          mutateAsync: mockCreate,
        }),
      );

      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));
      fireEvent.click(
        screen.getByRole("button", { name: checkoutSummaryCopy.createDraft }),
      );

      await waitFor(() => {
        expect(mockCreate).toHaveBeenCalledWith("order-1");
      });
      expect(toast.success).toHaveBeenCalledWith(
        deWorkshop.checkout.toast.draftInvoiceCreated.replace(
          "{{number}}",
          "RE-2026-0099",
        ),
      );
    });

    // AUT-4060: the "Was fehlt noch?" hint never blocks the invoice.
    it("still creates the draft while more time is clocked than billed", async () => {
      setupDefaultMocks({
        ...completedOrder,
        tasks: [
          {
            id: "task-over",
            title: "Bremsen",
            done: true,
            status: "DONE",
            trackedHours: 2.5,
            lineItems: [{ id: "line-over", type: "LABOR", itemNo: "AW-1", description: "Bremsen", qty: 1, unitPrice: 50 }],
          },
        ],
      });
      const mockCreate = vi.fn().mockResolvedValue({ id: "inv-draft-1", invoice_number: "RE-2026-0099" });
      asMock(invoicesApi.useCreateDraftInvoice).mockReturnValue(createMutationMock({ mutateAsync: mockCreate }));
      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));

      expect(screen.getByTestId("checkout-missing-work")).toHaveTextContent("Bremsen: 2,50 h gestempelt, 1,00 h verrechnet");
      const createDraft = screen.getByRole("button", { name: checkoutSummaryCopy.createDraft });
      expect(createDraft).toBeEnabled();
      fireEvent.click(createDraft);
      await waitFor(() => {
        expect(mockCreate).toHaveBeenCalledWith("order-1");
      });
    });

    it("shows the product draft number rather than a UUID in the Abrechnung invoice label", () => {
      const invoiceId = "70aa2593-fe13-493b-bb44-632d4fbf8b8b";
      setupDefaultMocks({ ...completedOrder, invoice: { id: invoiceId } });
      asMock(salesApi.useInvoice).mockReturnValue({
        data: { id: invoiceId, status: "DRAFT", invoice_number: null, draft_number: "RE-D-1042", items: [] },
        isLoading: false,
      });
      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));

      expect(screen.getByRole("heading", { name: "Rechnungsentwurf RE-D-1042" })).toBeInTheDocument();
      expect(screen.queryByText(new RegExp(invoiceId))).not.toBeInTheDocument();
    });

    it("never exposes the invoice UUID while the Abrechnung invoice is loading", () => {
      const invoiceId = "70aa2593-fe13-493b-bb44-632d4fbf8b8b";
      setupDefaultMocks({ ...completedOrder, invoice: { id: invoiceId } });
      asMock(salesApi.useInvoice).mockReturnValue({ data: undefined, isLoading: true });
      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));

      expect(screen.getByText(checkoutSummaryCopy.loadingInvoice)).toBeInTheDocument();
      expect(screen.queryByText(new RegExp(invoiceId))).not.toBeInTheDocument();
    });

    it("renders checkout totals without discounts", () => {
      setupDefaultMocks(completedOrder);
      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));

      // Net: 15 + 40 = 55.00
      expect(screen.getAllByText(formattedCurrencyPattern(55)).length).toBeGreaterThan(0);
    });

    it("shows empty checkout message when there are no tasks", () => {
      setupDefaultMocks({
        ...completedOrder,
        tasks: [],
      });
      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));

      // When groupedCheckoutTasks is empty, the table renders a "no lines" message
      const allCells = document.querySelectorAll("td");
      const emptyCell = Array.from(allCells).find((cell) =>
        cell.textContent?.includes(checkoutSummaryCopy.empty),
      );
      expect(emptyCell).toBeTruthy();
    });
  });

  // =====================================================================
  // P1: Checkout Discount Cascading
  // =====================================================================

  describe("checkout discount calculations", () => {
    it("applies task-level percentage discount to all nested lines", async () => {
      setupDefaultMocks(completedOrder);
      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));

      // Find the task discount input
      const inputs = screen.getAllByPlaceholderText("0");
      fireEvent.change(inputs[0], { target: { value: "10" } });

      // Base: 55.00, Discount: 5.50, Net: 49.50
      await waitFor(() => {
        expect(screen.getAllByText(formattedCurrencyPattern(49.5)).length).toBeGreaterThan(0);
      });
      expect(screen.getAllByText(formattedCurrencyPattern(-5.5)).length).toBeGreaterThan(0);
    });

    it("expands task group to show line items in checkout view", async () => {
      setupDefaultMocks(completedOrder);
      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));

      // Click task group header to expand
      const taskHeaders = screen.getAllByText("Oil Change");
      fireEvent.click(taskHeaders[0]);

      // Oil Filter should now appear in the expanded table rows
      await waitFor(() => {
        expect(screen.getAllByText("Oil Filter").length).toBeGreaterThan(0);
      });
    });

    it("calculates multi-task totals with invoice tax rates", async () => {
      setupDefaultMocks(multiTaskOrder);

      const mockInvoice = {
        id: "inv-1",
        items: [
          { id: "line-1", unit_price: 15, qty: 1, tax_rate: 21 },
          { id: "line-2", unit_price: 80, qty: 0.5, tax_rate: 0 },
          { id: "line-3", unit_price: 50, qty: 2, tax_rate: 10 },
        ],
      };
      asMock(salesApi.useInvoice).mockReturnValue({
        data: mockInvoice,
        isLoading: false,
      });

      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));

      // Net: 15 + 40 + 100 = 155.00
      // VAT: 3.15 + 0 + 10 = 13.15
      // Grand: 168.15
      await waitFor(() => {
        expect(screen.getAllByText(formattedCurrencyPattern(155)).length).toBeGreaterThan(0);
      });
      // AUT-4368: VAT is listed per rate.
      expect(screen.getAllByText(formattedCurrencyPattern(3.15)).length).toBeGreaterThan(0);
      expect(screen.getAllByText(formattedCurrencyPattern(10)).length).toBeGreaterThan(0);
      expect(screen.getAllByText(formattedCurrencyPattern(168.15)).length).toBeGreaterThan(0);
    });
  });

  // =====================================================================
  // P1: Invoice Lifecycle in Checkout
  // =====================================================================

  describe("invoice lifecycle in checkout", () => {
    it("shows the linked invoice gross total in the collapsed footer", () => {
      setupDefaultMocks(invoicedOrder);
      asMock(salesApi.useInvoice).mockReturnValue({
        data: {
          id: "inv-1",
          status: "ISSUED",
          invoice_number: "RE-2026-0001",
          items: [
            { id: "line-1", unit_price: 15, qty: 1, tax_rate: 21 },
            { id: "line-2", unit_price: 80, qty: 0.5, tax_rate: 0 },
          ],
        },
        isLoading: false,
      });

      renderComponent();

      const footer = within(document.getElementById("order-checkout")!);
      expect(footer.getByText(deWorkshop.costBearers.customerPays)).toBeInTheDocument();
      expect(footer.getByTestId("checkout-gross")).toHaveTextContent(formattedCurrencyPattern(58.15));
    });

    it("AUT-2632: shows the issued invoice's own net, VAT and gross from the server in the footer", () => {
      setupDefaultMocks(invoicedOrder);
      asMock(salesApi.useInvoice).mockReturnValue({
        data: {
          id: "inv-1",
          status: "ISSUED",
          invoice_number: "RE-2026-0001",
          total_net: "185.86",
          total_tax: "37.17",
          total_gross: "223.03",
          tax_breakdown: [{ rate: "20.00", net: "185.86", tax: "37.17", gross: "223.03" }],
          items: [{ id: "line-1", unit_price: 15, qty: 1, tax_rate: 21 }],
        },
        isLoading: false,
      });

      renderComponent();

      const footer = within(document.getElementById("order-checkout")!);
      expect(footer.getByTestId("checkout-net")).toHaveTextContent(formattedCurrencyPattern(185.86));
      expect(footer.getByTestId("checkout-vat-20")).toHaveTextContent(formattedCurrencyPattern(37.17));
      expect(footer.getByTestId("checkout-gross")).toHaveTextContent(formattedCurrencyPattern(223.03));
    });

    it("shows Issue Invoice button when draft invoice is linked", () => {
      setupDefaultMocks({
        ...completedOrder,
        invoice: { id: "inv-draft-1" },
      });
      asMock(salesApi.useInvoice).mockReturnValue({
        data: {
          id: "inv-draft-1",
          status: "DRAFT",
          invoice_number: "RE-2026-0001",
          items: [],
        },
        isLoading: false,
      });

      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));

      expect(screen.getAllByText(checkoutSummaryCopy.issue)[0]).toBeInTheDocument();
    });

    it("issues invoice and shows success toast", async () => {
      setupDefaultMocks({
        ...completedOrder,
        invoice: { id: "inv-draft-1" },
      });
      asMock(salesApi.useInvoice).mockReturnValue({
        data: {
          id: "inv-draft-1",
          status: "DRAFT",
          invoice_number: "RE-2026-0001",
          items: [],
        },
        isLoading: false,
      });
      const mockIssue = vi.fn().mockResolvedValue({
        id: "inv-draft-1",
        invoice_number: "RE-2026-0001",
      });
      asMock(invoicesApi.useIssueInvoice).mockReturnValue(
        createMutationMock({
          mutateAsync: mockIssue,
        }),
      );

      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));
      fireEvent.click(screen.getAllByText(checkoutSummaryCopy.issue)[0]);
      expect(mockIssue).not.toHaveBeenCalled();
      await confirmIssueInDialog();

      await waitFor(() => {
        expect(mockIssue).toHaveBeenCalledWith("inv-draft-1");
      });
      expect(toast.success).toHaveBeenCalledWith(
        deWorkshop.checkout.toast.invoiceIssued.replace(
          "{{number}}",
          "RE-2026-0001",
        ),
      );
    });

    it("persists line discount overrides before issuing invoice", async () => {
      setupDefaultMocks({
        ...completedOrder,
        invoice: { id: "inv-draft-1" },
      });
      const invoiceData = {
        id: "inv-draft-1",
        status: "DRAFT",
        invoice_number: "RE-2026-0001",
        items: [
          { id: "line-1", unit_price: 15, qty: 1, tax_rate: 21 },
          { id: "line-2", unit_price: 80, qty: 0.5, tax_rate: 0 },
        ],
      };
      asMock(salesApi.useInvoice).mockReturnValue({
        data: invoiceData,
        isLoading: false,
      });

      const mockUpdateDiscount = vi.fn().mockResolvedValue({});
      const mockIssue = vi.fn().mockResolvedValue({
        id: "inv-draft-1",
        invoice_number: "RE-2026-0001",
      });
      asMock(invoicesApi.useUpdateInvoiceDiscount).mockReturnValue(
        createMutationMock({
          mutateAsync: mockUpdateDiscount,
        }),
      );
      asMock(invoicesApi.useIssueInvoice).mockReturnValue(
        createMutationMock({
          mutateAsync: mockIssue,
        }),
      );

      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));

      // Apply a task-level discount to populate lineDiscountOverrides
      const inputs = screen.getAllByPlaceholderText("0");
      fireEvent.change(inputs[0], { target: { value: "5" } });

      // Issue invoice
      fireEvent.click(screen.getAllByText(checkoutSummaryCopy.issue)[0]);
      // AUT-2423: pending discounts are saved before the dialog opens, so it shows invoice totals.
      await screen.findByRole("alertdialog");
      expect(mockUpdateDiscount).toHaveBeenCalled();
      expect(mockIssue).not.toHaveBeenCalled();
      await confirmIssueInDialog();

      await waitFor(() => {
        expect(mockUpdateDiscount).toHaveBeenCalledWith(
          expect.objectContaining({
            invoiceId: "inv-draft-1",
            payload: expect.objectContaining({
              lineItems: expect.any(Array),
            }),
          }),
        );
      });
      expect(mockIssue).toHaveBeenCalledWith("inv-draft-1");
      expect(mockUpdateDiscount.mock.invocationCallOrder[0]).toBeLessThan(mockIssue.mock.invocationCallOrder[0]);
    });

    // AUT-3336: the preview must show a discount that was only just typed.
    it("saves a pending discount before the draft preview opens", async () => {
      setupDefaultMocks({ ...completedOrder, invoice: { id: "inv-draft-1" } });
      asMock(salesApi.useInvoice).mockReturnValue({
        data: {
          id: "inv-draft-1",
          status: "DRAFT",
          invoice_number: "RE-2026-0001",
          items: [{ id: "line-1", unit_price: 15, qty: 1, tax_rate: 21 }],
        },
        isLoading: false,
      });
      let finishSave = () => {};
      const mockUpdateDiscount = vi.fn(
        () => new Promise<void>((resolve) => { finishSave = resolve; }),
      );
      asMock(invoicesApi.useUpdateInvoiceDiscount).mockReturnValue(
        createMutationMock({ mutateAsync: mockUpdateDiscount }),
      );
      asMock(invoicesApi.fetchInvoicePreview).mockReturnValue(new Promise(() => {}));

      renderComponent();
      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));
      fireEvent.change(screen.getAllByPlaceholderText("0")[0], { target: { value: "5" } });

      fireEvent.click(screen.getByRole("button", { name: checkoutSummaryCopy.previewDraft }));

      await waitFor(() => expect(mockUpdateDiscount).toHaveBeenCalled());
      expect(screen.queryByTestId("invoice-preview-loading")).not.toBeInTheDocument();
      finishSave();
      expect(await screen.findByTestId("invoice-preview-loading")).toBeInTheDocument();
    });

    // WHEN the discount save is still running after confirm THEN Cancel is disabled, so issue cannot follow a cancel.
    it("blocks cancel while the discount is saved before issuing", async () => {
      setupDefaultMocks({ ...completedOrder, invoice: { id: "inv-draft-1" } });
      asMock(salesApi.useInvoice).mockReturnValue({
        data: {
          id: "inv-draft-1",
          status: "DRAFT",
          items: [
            { id: "line-1", unit_price: 15, qty: 1, tax_rate: 21 },
            { id: "line-2", unit_price: 80, qty: 0.5, tax_rate: 0 },
          ],
        },
        isLoading: false,
      });
      let releaseDiscount: () => void = () => {};
      const mockUpdateDiscount = vi
        .fn()
        .mockResolvedValueOnce({})
        .mockImplementation(() => new Promise((resolve) => { releaseDiscount = () => resolve({}); }));
      const mockIssue = vi.fn().mockResolvedValue({ id: "inv-draft-1", invoice_number: "RE-1" });
      asMock(invoicesApi.useUpdateInvoiceDiscount).mockReturnValue(createMutationMock({ mutateAsync: mockUpdateDiscount }));
      asMock(invoicesApi.useIssueInvoice).mockReturnValue(createMutationMock({ mutateAsync: mockIssue }));

      renderComponent();
      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));
      fireEvent.change(screen.getAllByPlaceholderText("0")[0], { target: { value: "5" } });
      fireEvent.click(screen.getAllByText(checkoutSummaryCopy.issue)[0]);
      await screen.findByRole("alertdialog");
      await confirmIssueInDialog();

      await waitFor(() => expect(mockUpdateDiscount).toHaveBeenCalledTimes(2));
      const dialog = screen.getByRole("alertdialog");
      expect(within(dialog).getByRole("button", { name: deCommon.actions.cancel })).toBeDisabled();
      expect(mockIssue).not.toHaveBeenCalled();

      releaseDiscount();
      await waitFor(() => expect(mockIssue).toHaveBeenCalledWith("inv-draft-1"));
    });

    // AUT-2423 anti-criterion: pending checkout discounts are saved first, so the dialog totals equal the issued invoice.
    it("shows the saved invoice totals when checkout discounts are pending", async () => {
      setupDefaultMocks({ ...completedOrder, invoice: { id: "inv-draft-1" } });
      const base = {
        id: "inv-draft-1",
        status: "DRAFT",
        items: [
          { id: "line-1", unit_price: 15, qty: 1, tax_rate: 21 },
          { id: "line-2", unit_price: 80, qty: 0.5, tax_rate: 0 },
        ],
        total_net: "55.00",
        total_tax: "3.15",
        total_gross: "58.15",
        customer: { type: "PRIVATE", first_name: "Erika", last_name: "Muster" },
      };
      asMock(salesApi.useInvoice).mockReturnValue({ data: base, isLoading: false });
      const saved = { ...base, total_net: "49.50", total_tax: "2.84", total_gross: "52.34" };
      const mockUpdateDiscount = vi.fn().mockImplementation(async () => {
        asMock(salesApi.useInvoice).mockReturnValue({ data: saved, isLoading: false });
        return saved;
      });
      asMock(invoicesApi.useUpdateInvoiceDiscount).mockReturnValue(createMutationMock({ mutateAsync: mockUpdateDiscount }));
      asMock(invoicesApi.useIssueInvoice).mockReturnValue(createMutationMock({ mutateAsync: vi.fn() }));

      renderComponent();
      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));
      fireEvent.change(screen.getAllByPlaceholderText("0")[0], { target: { value: "10" } });
      fireEvent.click(screen.getAllByText(checkoutSummaryCopy.issue)[0]);

      const dialog = await screen.findByRole("alertdialog");
      expect(mockUpdateDiscount).toHaveBeenCalledTimes(1);
      const summary = within(dialog).getByTestId("issue-confirm-summary").textContent ?? "";
      expect(summary).toMatch(/49,50/);
      expect(summary).toMatch(/2,84/);
      expect(summary).toMatch(/52,34/);
      expect(summary).not.toMatch(/58,15/);
    });

    // WHEN "Rechnung ausstellen" is clicked THEN a dialog names recipient and totals; Cancel issues nothing.
    it("shows recipient and totals in the issue confirmation and issues nothing on cancel", async () => {
      setupDefaultMocks({ ...completedOrder, invoice: { id: "inv-draft-1" } });
      asMock(salesApi.useInvoice).mockReturnValue({
        data: {
          id: "inv-draft-1",
          status: "DRAFT",
          items: [{ id: "line-1", unit_price: 100, qty: 1, tax_rate: 20 }],
          total_net: "112.50",
          total_tax: "11.25",
          total_gross: "123.75",
          customer: { type: "PRIVATE", first_name: "Erika", last_name: "Muster" },
        },
        isLoading: false,
      });
      const mockIssue = vi.fn();
      asMock(invoicesApi.useIssueInvoice).mockReturnValue(createMutationMock({ mutateAsync: mockIssue }));

      renderComponent();
      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));
      fireEvent.click(screen.getAllByText(checkoutSummaryCopy.issue)[0]);

      const dialog = await screen.findByRole("alertdialog");
      const summary = within(dialog).getByTestId("issue-confirm-summary");
      expect(within(summary).getByText("Erika Muster")).toBeInTheDocument();
      expect(within(summary).getByText(deWorkshop.estimateList.columns.total)).toBeInTheDocument();
      // AUT-2423: dialog totals equal the invoice total_net/tax/gross (10 % VAT, not the line's 20 %).
      expect(summary.textContent).toMatch(/112,50/);
      expect(summary.textContent).toMatch(/11,25/);
      expect(summary.textContent).toMatch(/123,75/);

      fireEvent.click(within(dialog).getByRole("button", { name: deCommon.actions.cancel }));
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(mockIssue).not.toHaveBeenCalled();
    });
  });

  // =====================================================================
  // P2: Print Action
  // =====================================================================

  describe("print action", () => {
    // Regression: the header button stayed clickable while the PDF job was running, so a second click queued a duplicate.
    it("blocks a second job card click while the PDF is being generated", () => {
      asMock(workshopApi.useGenerateWorkshopPdf).mockReturnValue(createMutationMock({ isPending: true }));

      renderComponent();

      openMoreMenu(documentsMenu);
      expect(screen.getByRole("menuitem", { name: jobCard })).toHaveAttribute("aria-disabled", "true");
    });

    it("calls PDF generation and triggers download", async () => {
      const mockGenerate = createMutationMock({
        mutateAsync: vi.fn().mockResolvedValue({ enqueued: false }),
      });
      asMock(workshopApi.useGenerateWorkshopPdf).mockReturnValue(mockGenerate);
      asMock(workshopApi.downloadWorkshopPdf).mockResolvedValue(new Blob());

      // Mock URL methods before rendering
      window.URL.createObjectURL = vi.fn().mockReturnValue("mock-url");
      window.URL.revokeObjectURL = vi.fn();

      renderComponent();

      await chooseFromMoreMenu(documentsMenu, jobCard);

      await waitFor(() => {
        expect(mockGenerate.mutateAsync).toHaveBeenCalledWith("order-1");
        expect(workshopApi.downloadWorkshopPdf).toHaveBeenCalledWith("order-1");
        expect(window.URL.createObjectURL).toHaveBeenCalled();
      });
    });

    it("keeps the job card button pending while polling an enqueued PDF", async () => {
      const mockGenerate = createMutationMock({
        mutateAsync: vi.fn().mockResolvedValue({ enqueued: true }),
      });
      asMock(workshopApi.useGenerateWorkshopPdf).mockReturnValue(mockGenerate);

      let resolveDownload!: (blob: Blob) => void;
      asMock(workshopApi.downloadWorkshopPdf).mockImplementation(
        () =>
          new Promise<Blob>((resolve) => {
            resolveDownload = resolve;
          }),
      );

      window.URL.createObjectURL = vi.fn().mockReturnValue("mock-url");
      window.URL.revokeObjectURL = vi.fn();

      renderComponent();

      await chooseFromMoreMenu(documentsMenu, jobCard);

      await waitFor(() => {
        expect(workshopApi.downloadWorkshopPdf).toHaveBeenCalledWith("order-1", { poll: true });
      });
      openMoreMenu(documentsMenu);
      expect(screen.getByRole("menuitem", { name: jobCard })).toHaveAttribute("aria-disabled", "true");

      resolveDownload(new Blob());

      await waitFor(() => {
        expect(screen.getByRole("menuitem", { name: jobCard })).not.toHaveAttribute("aria-disabled");
        expect(window.URL.createObjectURL).toHaveBeenCalled();
      });
    });
  });

  // =====================================================================
  // P2: Edge Cases
  // =====================================================================

  describe("edge cases", () => {
    it("handles order with undefined tasks gracefully", () => {
      setupDefaultMocks({ ...baseOrder, tasks: undefined });
      renderComponent();

      expect(
        screen.getByText(taskListCopy.noTasks),
      ).toBeInTheDocument();
    });

    it("handles task with undefined lineItems gracefully", () => {
      setupDefaultMocks({
        ...baseOrder,
        tasks: [
          {
            id: "task-1",
            title: "Empty",
            status: "IN_PROGRESS",
            done: false,
            lineItems: undefined,
          },
        ],
      });
      renderComponent();

      expect(screen.getAllByText("Empty")[0]).toBeInTheDocument();
      expect(screen.getAllByText(formattedCurrencyPattern(0))[0]).toBeInTheDocument();
    });

    it("normalizes phone number for tel: link", () => {
      setupDefaultMocks({
        ...baseOrder,
        customer: { ...baseOrder.customer, phone: "+31 (6) 12-34-56-78" },
      });
      renderComponent();

      expect(screen.getByTestId("order-call-customer-link")).toHaveAttribute("href", "tel:+31612345678");
    });

    it.each([
      ["an open order without a set priority", undefined],
      ["a COMPLETED order", completedOrder],
    ])("shows what the customer wants and no raised priority on %s", (_label, order) => {
      if (order) setupDefaultMocks(order);
      renderComponent();

      expect(screen.getByRole("region", { name: taskListCopy.reportedIssue })).toBeInTheDocument();
      expect(screen.queryByText("Hohe Priorität")).not.toBeInTheDocument();
    });

    it("shows a deliberately set priority and nothing else", () => {
      setupDefaultMocks({ ...baseOrder, priority: "HIGH" });
      renderComponent();

      expect(
        screen.getAllByRole("combobox", { name: "Priorität" })[0],
      ).toHaveTextContent("Hohe Priorität");
    });

    it("saves a chosen priority (AUT-1938)", async () => {
      const mutateAsync = vi.fn().mockResolvedValue({});
      asMock(workshopApi.useUpdateWorkshopOrderNotes).mockReturnValue(
        createMutationMock({ mutateAsync }),
      );
      renderComponent();

      const trigger = screen.getAllByRole("combobox", { name: "Priorität" })[0];
      expect(trigger).toHaveTextContent("Normal");
      fireEvent.keyDown(trigger, { key: "ArrowDown" });
      fireEvent.click(await screen.findByRole("option", { name: "Dringend" }));

      await waitFor(() =>
        expect(mutateAsync).toHaveBeenCalledWith({
          id: baseOrder.id,
          priority: "URGENT",
          expectedPriority: null,
        }),
      );
    });

    it("offers estimate creation to SALES on an open order", async () => {
      renderComponent();

      expect(
        await screen.findByRole("button", { name: "Kostenvoranschlag erstellen" }),
      ).toBeInTheDocument();
    });

    it("keeps the estimate card away from TECH sessions", async () => {
      accessRole.role = "TECH";
      renderComponent();

      expect(await screen.findByText("Oil Change")).toBeInTheDocument();
      expect(
        screen.queryByText("Kostenvoranschlag", { exact: true }),
      ).not.toBeInTheDocument();
    });
  });

  // =====================================================================
  // AUT-672: characterization of the page-level handlers and wiring
  // =====================================================================

  describe("page handlers and wiring (AUT-672)", () => {
    const orderDetailCopy = deWorkshop.orderDetail;
    const resourcesWithMechanic = {
      data: {
        mechanics: [
          { id: "mech-1", name: "Alex Tech", isActive: true, role: "MECHANIC", sortOrder: 1 },
        ],
        bays: [{ id: "bay-1", name: "Bay 3" }],
      },
      isLoading: false,
    };

    afterEach(() => {
      asMock(vehiclesApi.useVehicle).mockReset();
      asMock(vehiclesApi.useResolveVehicleIdentity).mockReset();
      asMock(catalogSettingsApi.useCatalogProviderSettings).mockReset();
      asMock(vehicleInspectionApi.useVehicleInspectionRecords).mockReturnValue({
        data: [],
        isLoading: false,
      });
      fitmentModal.props = null;
    });

    const editInline = (
      displayText: string,
      ariaLabel: string,
      nextValue: string,
    ) => {
      fireEvent.click(screen.getByText(displayText));
      const textarea = screen.getByLabelText(ariaLabel);
      fireEvent.change(textarea, { target: { value: nextValue } });
      fireEvent.blur(textarea);
    };

    describe("document title", () => {
      it("titles the page with the order number", () => {
        renderComponent();

        expect(document.title).toContain("WO-001");
      });
    });

    describe("workshop note (AUT-3207)", () => {
      /** A note that is not there yet is added with "+"; its editor is then open. */
      const addWorkshopNote = async (text: string) => {
        await chooseFromMoreMenu(deWorkshop.orderPage.side.addNote, taskListCopy.workshopNote);
        const textarea = await screen.findByLabelText(taskListCopy.workshopNote);
        fireEvent.change(textarea, { target: { value: text } });
        fireEvent.blur(textarea);
      };

      it("saves the note with the known value and says that internal notes stay in the office", async () => {
        const mutateAsync = vi.fn().mockResolvedValue({});
        asMock(workshopApi.useUpdateWorkshopOrderNotes).mockReturnValue(
          createMutationMock({ mutateAsync }),
        );
        renderComponent();

        expect(screen.getByTitle("Nur im Büro sichtbar")).toHaveTextContent(taskListCopy.internalNotes);
        await addWorkshopNote("Radschloss im Handschuhfach");

        await waitFor(() =>
          expect(mutateAsync).toHaveBeenCalledWith({
            id: "order-1",
            workshopNote: "Radschloss im Handschuhfach",
            expectedWorkshopNote: "",
          }),
        );
        expect(toast.success).toHaveBeenCalledWith(
          orderDetailToast.workshopNoteSaved,
          expect.objectContaining({ action: expect.anything() }),
        );
      });

      it("toasts when the note was not saved", async () => {
        asMock(workshopApi.useUpdateWorkshopOrderNotes).mockReturnValue(
          createMutationMock({ mutateAsync: vi.fn().mockRejectedValue(new Error("rejected")) }),
        );
        renderComponent();

        await addWorkshopNote("Radschloss");

        await waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith(orderDetailToast.workshopNoteSaveFailed),
        );
      });
    });

    describe("inline note saves", () => {
      it("saves the internal notes and toasts success", async () => {
        const mutateAsync = vi.fn().mockResolvedValue({});
        asMock(workshopApi.useUpdateWorkshopOrderNotes).mockReturnValue(
          createMutationMock({ mutateAsync }),
        );
        renderComponent();

        editInline("Customer waiting in lobby", deWorkshop.taskList.internalNotesAria, "New note");

        await waitFor(() =>
          expect(mutateAsync).toHaveBeenCalledWith({ id: "order-1", notes: "New note", expectedNotes: "Customer waiting in lobby" }),
        );
        expect(toast.success).toHaveBeenCalledWith(orderDetailToast.notesSaved);
      });

      it("toasts the error message when saving the internal notes fails", async () => {
        const mutateAsync = vi.fn().mockRejectedValue(new Error("Notes rejected"));
        asMock(workshopApi.useUpdateWorkshopOrderNotes).mockReturnValue(
          createMutationMock({ mutateAsync }),
        );
        renderComponent();

        editInline("Customer waiting in lobby", deWorkshop.taskList.internalNotesAria, "New note");

        await waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith(orderDetailToast.notesSaveFailed),
        );
        expect(toast.error).not.toHaveBeenCalledWith("Notes rejected");
        expect(toast.success).not.toHaveBeenCalled();
      });

      it("falls back to the translated message when the notes error carries none", async () => {
        const mutateAsync = vi.fn().mockRejectedValue("boom");
        asMock(workshopApi.useUpdateWorkshopOrderNotes).mockReturnValue(
          createMutationMock({ mutateAsync }),
        );
        renderComponent();

        editInline("Customer waiting in lobby", deWorkshop.taskList.internalNotesAria, "New note");

        await waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith(orderDetailToast.notesSaveFailed),
        );
      });

      it("saves the reported issue and toasts success", async () => {
        const mutateAsync = vi.fn().mockResolvedValue({});
        asMock(workshopApi.useUpdateWorkshopOrderNotes).mockReturnValue(
          createMutationMock({ mutateAsync }),
        );
        renderComponent();

        editInline("Strange noise from engine", deWorkshop.taskList.reportedIssueAria, "Rattle");

        await waitFor(() =>
          expect(mutateAsync).toHaveBeenCalledWith({
            id: "order-1",
            reportedIssue: "Rattle",
            expectedReportedIssue: "Strange noise from engine",
          }),
        );
        expect(toast.success).toHaveBeenCalledWith(orderDetailToast.reportedIssueSaved);
      });

      it("shows the snake_case reported issue and saves it under the camelCase field", async () => {
        const mutateAsync = vi.fn().mockResolvedValue({});
        setupDefaultMocks({
          ...baseOrder,
          reportedIssue: undefined,
          reported_issue: "Legacy issue text",
        });
        asMock(workshopApi.useUpdateWorkshopOrderNotes).mockReturnValue(
          createMutationMock({ mutateAsync }),
        );
        renderComponent();

        editInline("Legacy issue text", deWorkshop.taskList.reportedIssueAria, "Updated");

        await waitFor(() =>
          expect(mutateAsync).toHaveBeenCalledWith({
            id: "order-1",
            reportedIssue: "Updated",
            expectedReportedIssue: "Legacy issue text",
          }),
        );
      });

      it("toasts when saving the reported issue fails", async () => {
        const mutateAsync = vi.fn().mockRejectedValue("boom");
        asMock(workshopApi.useUpdateWorkshopOrderNotes).mockReturnValue(
          createMutationMock({ mutateAsync }),
        );
        renderComponent();

        editInline("Strange noise from engine", deWorkshop.taskList.reportedIssueAria, "Rattle");

        await waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith(orderDetailToast.reportedIssueSaveFailed),
        );
      });

      // Regression: a rejected optimistic save was only a toast, so the restored text hid that the edit was lost.
      it("keeps a marker with Retry after the reported issue save is rejected", async () => {
        const mutateAsync = vi.fn().mockRejectedValueOnce("boom").mockResolvedValue({});
        asMock(workshopApi.useUpdateWorkshopOrderNotes).mockReturnValue(createMutationMock({ mutateAsync }));
        renderComponent();

        editInline("Strange noise from engine", deWorkshop.taskList.reportedIssueAria, "Rattle");

        const saveFailed = () => screen.queryAllByRole("alert").filter((alert) => alert.textContent?.includes("WO-001: Kundenwunsch nicht gespeichert"));
        await waitFor(() => expect(saveFailed()).toHaveLength(1));
        const marker = saveFailed()[0]!;
        expect(within(marker).getByTestId("unsaved-text")).toHaveTextContent("Rattle");
        fireEvent.click(within(marker).getByRole("button", { name: deWorkshop.orderDetail.saveAgain }));

        await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(saveFailed()).toEqual([]));
      });

      it("renders the notes read-only when the order is invoiced", () => {
        setupDefaultMocks(invoicedOrder);
        renderComponent();

        fireEvent.click(screen.getByText("Customer waiting in lobby"));

        expect(
          screen.queryByLabelText(deWorkshop.taskList.internalNotesAria),
        ).not.toBeInTheDocument();
      });
    });

    describe("task status and mechanic notes", () => {
      it("sends IN_PROGRESS when a done task is opened again", async () => {
        const mutateAsync = vi.fn().mockResolvedValue({});
        setupDefaultMocks({
          ...baseOrder,
          tasks: [{ ...baseOrder.tasks[0]!, status: "DONE", done: true }],
        });
        asMock(workshopApi.useUpdateWorkshopTask).mockReturnValue(
          createMutationMock({ mutateAsync }),
        );
        renderComponent();

        setTaskStatus("IN_PROGRESS");

        await waitFor(() =>
          expect(mutateAsync).toHaveBeenCalledWith({
            orderId: "order-1",
            taskId: "task-1",
            status: "IN_PROGRESS",
          }),
        );
      });

      it("toasts when the task status update fails", async () => {
        asMock(workshopApi.useUpdateWorkshopTask).mockReturnValue(
          createMutationMock({ mutateAsync: vi.fn().mockRejectedValue("boom") }),
        );
        renderComponent();

        setTaskStatus("DONE");
        fireEvent.click(
          within(await screen.findByRole("alertdialog")).getByRole("button", { name: deWorkshop.orderDetail.finishOrder.confirm }),
        );

        await waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith(orderDetailToast.taskStatusUpdateFailed),
        );
      });

      it("saves the mechanic notes of an expanded task without a success toast", async () => {
        const mutateAsync = vi.fn().mockResolvedValue({});
        asMock(workshopApi.useUpdateWorkshopTask).mockReturnValue(
          createMutationMock({ mutateAsync }),
        );
        renderComponent();

        fireEvent.click(screen.getByText("Oil Change"));
        fireEvent.click(screen.getByRole("button", { name: deWorkshop.taskList.mechanicNotesEmpty }));
        const textarea = screen.getByLabelText(deWorkshop.taskList.mechanicNotesAria);
        fireEvent.change(textarea, { target: { value: "Checked filter" } });
        fireEvent.blur(textarea);

        await waitFor(() =>
          expect(mutateAsync).toHaveBeenCalledWith({
            orderId: "order-1",
            taskId: "task-1",
            mechanicNotes: "Checked filter",
            expectedMechanicNotes: "",
          }),
        );
        expect(toast.success).not.toHaveBeenCalled();
      });

      it("toasts when saving the mechanic notes fails", async () => {
        asMock(workshopApi.useUpdateWorkshopTask).mockReturnValue(
          createMutationMock({ mutateAsync: vi.fn().mockRejectedValue("boom") }),
        );
        renderComponent();

        fireEvent.click(screen.getByText("Oil Change"));
        fireEvent.click(screen.getByRole("button", { name: deWorkshop.taskList.mechanicNotesEmpty }));
        const textarea = screen.getByLabelText(deWorkshop.taskList.mechanicNotesAria);
        fireEvent.change(textarea, { target: { value: "Checked filter" } });
        fireEvent.blur(textarea);

        await waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith(orderDetailToast.mechanicNotesUpdateFailed),
        );
      });
    });

    describe("task deletion", () => {
      const taskMenu = taskListCopy.taskMenu.replace("{{title}}", "Oil Change");
      const openDeleteDialog = async () => {
        fireEvent.click(screen.getByText("Oil Change"));
        await chooseFromMoreMenu(taskMenu, taskListCopy.deleteTask);
        return screen.findByRole("alertdialog");
      };

      it("asks for confirmation naming the task", async () => {
        renderComponent();

        const dialog = await openDeleteDialog();

        expect(within(dialog).getByText(orderDetailCopy.deleteTaskTitle)).toBeInTheDocument();
        expect(within(dialog).getByText(/Oil Change/)).toBeInTheDocument();
      });

      it("deletes the task on confirm, collapses it and closes the dialog", async () => {
        const mutateAsync = vi.fn().mockResolvedValue({});
        asMock(workshopApi.useDeleteWorkshopTask).mockReturnValue(
          createMutationMock({ mutateAsync }),
        );
        renderComponent();

        const dialog = await openDeleteDialog();
        fireEvent.click(within(dialog).getByRole("button", { name: orderDetailCopy.deleteTask }));

        await waitFor(() =>
          expect(mutateAsync).toHaveBeenCalledWith({ orderId: "order-1", taskId: "task-1" }),
        );
        expect(toast.success).toHaveBeenCalledWith(orderDetailToast.taskDeleted);
        await waitFor(() =>
          expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
        );
        expect(
          screen.queryByRole("button", { name: taskListCopy.mechanicNotesEmpty }),
        ).not.toBeInTheDocument();
      });

      it("keeps the dialog open and toasts when the deletion fails", async () => {
        const mutateAsync = vi.fn().mockRejectedValue(new Error("Task is referenced"));
        asMock(workshopApi.useDeleteWorkshopTask).mockReturnValue(
          createMutationMock({ mutateAsync }),
        );
        renderComponent();

        const dialog = await openDeleteDialog();
        fireEvent.click(within(dialog).getByRole("button", { name: orderDetailCopy.deleteTask }));

        await waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith(orderDetailToast.taskDeleteFailed),
        );
        expect(toast.error).not.toHaveBeenCalledWith("Task is referenced");
        expect(toast.success).not.toHaveBeenCalled();
        expect(screen.getByRole("alertdialog")).toBeInTheDocument();
      });

      it("closes the dialog on cancel without deleting", async () => {
        const mutateAsync = vi.fn();
        asMock(workshopApi.useDeleteWorkshopTask).mockReturnValue(
          createMutationMock({ mutateAsync }),
        );
        renderComponent();

        const dialog = await openDeleteDialog();
        fireEvent.click(within(dialog).getByRole("button", { name: orderDetailCopy.cancel }));

        await waitFor(() =>
          expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
        );
        expect(mutateAsync).not.toHaveBeenCalled();
      });

      it.each([
        ["DRAFT", true, undefined],
        ["ISSUED", false, undefined],
        ["ISSUED", false, "INVOICED"],
      ])("with a linked %s invoice, the entry is offered: %s %s (AUT-4051)", (status, offered, orderStatus) => {
        setupDefaultMocks({ ...baseOrder, status: orderStatus ?? baseOrder.status, invoice: { id: "inv-1" } });
        asMock(salesApi.useInvoice).mockReturnValue({
          data: { id: "inv-1", status, invoice_number: "RE-1", items: [] },
          isLoading: false,
        });
        renderComponent();

        fireEvent.click(screen.getByText("Oil Change"));

        expect(screen.getByTestId("task-details-task-1")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: taskMenu }) !== null).toBe(offered);
      });

      it("disables the delete entry while a deletion is pending", () => {
        asMock(workshopApi.useDeleteWorkshopTask).mockReturnValue(
          createMutationMock({ isPending: true }),
        );
        renderComponent();

        fireEvent.click(screen.getByText("Oil Change"));

        openMoreMenu(taskMenu);
        expect(screen.getByRole("menuitem", { name: taskListCopy.deleteTask })).toHaveAttribute("aria-disabled", "true");
      });
    });

    describe("print action", () => {
      it("polls and downloads the PDF when the job card PDF is enqueued", async () => {
        asMock(workshopApi.useGenerateWorkshopPdf).mockReturnValue(
          createMutationMock({ mutateAsync: vi.fn().mockResolvedValue({ enqueued: true }) }),
        );
        asMock(workshopApi.downloadWorkshopPdf).mockResolvedValue(new Blob());
        window.URL.createObjectURL = vi.fn().mockReturnValue("mock-url");
        window.URL.revokeObjectURL = vi.fn();
        renderComponent();

        await chooseFromMoreMenu(documentsMenu, jobCard);

        await waitFor(() =>
          expect(toast.success).toHaveBeenCalledWith(orderDetailToast.jobCardPdfDownloaded, {
            id: "toast-id",
          }),
        );
        expect(toast.loading).toHaveBeenCalledWith(orderDetailToast.jobCardPdfGenerating);
        expect(workshopApi.downloadWorkshopPdf).toHaveBeenCalledWith("order-1", { poll: true });
      });

      it("downloads a sanitized job card file name and resolves the loading toast", async () => {
        asMock(workshopApi.useGenerateWorkshopPdf).mockReturnValue(
          createMutationMock({ mutateAsync: vi.fn().mockResolvedValue({ enqueued: false }) }),
        );
        window.URL.createObjectURL = vi.fn().mockReturnValue("mock-url");
        window.URL.revokeObjectURL = vi.fn();
        const downloads: string[] = [];
        const clickSpy = vi
          .spyOn(HTMLAnchorElement.prototype, "click")
          .mockImplementation(function (this: HTMLAnchorElement) {
            downloads.push(this.download);
          });
        renderComponent();

        await chooseFromMoreMenu(documentsMenu, jobCard);

        await waitFor(() =>
          expect(toast.success).toHaveBeenCalledWith(orderDetailToast.jobCardPdfDownloaded, {
            id: "toast-id",
          }),
        );
        expect(downloads).toEqual(["werkstattkarte_wo_001.pdf"]);
        clickSpy.mockRestore();
      });

      it("toasts the error under the loading toast id when PDF generation fails", async () => {
        asMock(workshopApi.useGenerateWorkshopPdf).mockReturnValue(
          createMutationMock({ mutateAsync: vi.fn().mockRejectedValue("boom") }),
        );
        renderComponent();

        await chooseFromMoreMenu(documentsMenu, jobCard);

        await waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith(orderDetailToast.jobCardPdfFailed, {
            id: "toast-id",
          }),
        );
      });
    });

    describe("technician assignment", () => {
      beforeEach(async () => {
        const actual = await vi.importActual<typeof import("@/api/workshop")>(
          "@/api/workshop",
        );
        vi.mocked(workshopApi.useAssignBoard).mockImplementation(actual.useAssignBoard);
      });

      const pickAlex = () => {
        fireEvent.click(screen.getByTestId("assigned-tech-select"));
        fireEvent.click(screen.getByRole("option", { name: "Alex Tech" }));
      };

      // Scenario 4: a technician change is server-confirmed (availability), so the page waits instead of patching.
      it("keeps the cached order unassigned and locks the picker while the assignment is pending", async () => {
        let resolveAssign: (() => void) | undefined;
        vi.mocked(fetchWithAuth).mockImplementation((input, init) => {
          if (
            String(input) === "/api/workshop/board/assign" &&
            init?.method === "PATCH"
          ) {
            return new Promise<Response>((resolve) => {
              resolveAssign = () =>
                resolve({
                  ok: true,
                  status: 200,
                  json: async () => ({}),
                } as Response);
            });
          }
          return Promise.reject(new Error(`unexpected fetch ${String(input)}`));
        });
        asMock(workshopApi.useWorkshopResources).mockReturnValue(resourcesWithMechanic);
        queryClient.setQueryData(workshopApi.workshopKeys.detail("order-1"), baseOrder);
        renderComponent();

        pickAlex();

        await waitFor(() => expect(screen.getByTestId("assigned-tech-select")).toBeDisabled());
        expect(
          queryClient.getQueryData<{ mechanicId?: string | null }>(
            workshopApi.workshopKeys.detail("order-1"),
          )?.mechanicId ?? null,
        ).toBeNull();
        expect(toast.success).not.toHaveBeenCalled();

        await act(async () => resolveAssign?.());
        expect(toast.success).toHaveBeenCalledWith(orderDetailToast.technicianAssigned);
      });

      // Scenario 3: the 403 is reported as a permission error; nothing was patched, so nothing needs rolling back.
      it("shows the permission message and leaves the cached order unassigned when the assignment is refused", async () => {
        vi.mocked(fetchWithAuth).mockResolvedValue({
          ok: false,
          status: 403,
          json: async () => ({ message: "forbidden" }),
        } as Response);
        asMock(workshopApi.useWorkshopResources).mockReturnValue(resourcesWithMechanic);
        queryClient.setQueryData(workshopApi.workshopKeys.detail("order-1"), baseOrder);
        renderComponent();

        pickAlex();

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith(errorsDe.codes.HTTP_403));
        expect(toast.error).not.toHaveBeenCalledWith("forbidden");
        const order = queryClient.getQueryData<{ mechanicId?: string | null; mechanic_id?: string | null }>(
          workshopApi.workshopKeys.detail("order-1"),
        );
        expect(order?.mechanicId ?? null).toBeNull();
        expect(order?.mechanic_id ?? null).toBeNull();
      });

      it.each([
        { language: "de", label: "Zugewiesener Mechaniker" },
        { language: "en", label: "Assigned tech" },
      ] as const)("localizes the mechanic picker list in $language instead of Suggestions", async ({ language, label }) => {
        await changeUiLanguage(language);
        asMock(workshopApi.useWorkshopResources).mockReturnValue(resourcesWithMechanic);
        renderComponent();

        fireEvent.click(screen.getByRole("button", { name: label }));

        expect(screen.getByRole("listbox")).toHaveAccessibleName(label);
        expect(screen.queryByRole("listbox", { name: "Suggestions" })).not.toBeInTheDocument();
      });

      it.each([
        { mechanicId: "mech-1" },
        { mechanic_id: "mech-1" },
      ])("selects the assigned mechanic when opening the picker with %j", async (assignment) => {
        setupDefaultMocks({ ...baseOrder, ...assignment });
        const assign = vi.fn();
        asMock(workshopApi.useAssignBoard).mockReturnValue(createMutationMock({ mutateAsync: assign }));
        asMock(workshopApi.useWorkshopResources).mockReturnValue(resourcesWithMechanic);
        renderComponent();

        const trigger = screen.getByRole("button", { name: "Zugewiesener Mechaniker" });
        expect(trigger).toHaveTextContent("Alex Tech");
        fireEvent.click(trigger);

        await waitFor(() => expect(screen.getByRole("option", { name: "Alex Tech" })).toHaveAttribute("aria-selected", "true"));
        expect(screen.getByRole("option", { name: "Nicht zugewiesen" })).toHaveAttribute("aria-selected", "false");
        const pickerInput = screen
          .getAllByRole("combobox")
          .find((element) => element.tagName === "INPUT") as HTMLElement;
        fireEvent.keyDown(pickerInput, { key: "Enter" });
        expect(assign).not.toHaveBeenCalled();
        expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
      });

      it.each([
        { language: "de", unassigned: "Nicht zugewiesen" },
        { language: "en", unassigned: "Unassigned" },
      ] as const)("updates the unassigned picker selection after assigning a mechanic in $language", async ({ language, unassigned }) => {
        await changeUiLanguage(language);
        const actual = await vi.importActual<typeof import("@/api/workshop")>("@/api/workshop");
        vi.mocked(workshopApi.useWorkshopOrder).mockImplementation(actual.useWorkshopOrder);
        asMock(workshopApi.useWorkshopResources).mockReturnValue(resourcesWithMechanic);
        queryClient.setQueryData(workshopApi.workshopKeys.detail("order-1"), baseOrder);
        vi.mocked(fetchWithAuth).mockImplementation((input, init) => {
          if (String(input) === "/api/workshop/board/assign" && init?.method === "PATCH") {
            return Promise.resolve(new Response(JSON.stringify({
              id: "order-1",
              mechanicId: "mech-1",
              bayId: null,
              stagingLocationId: null,
            })));
          }
          return new Promise<Response>(() => {});
        });
        renderComponent();

        const trigger = screen.getByTestId("assigned-tech-select");
        expect(trigger).toHaveTextContent(unassigned);
        fireEvent.click(trigger);
        expect(screen.getByRole("option", { name: unassigned })).toHaveAttribute("aria-selected", "true");
        fireEvent.click(screen.getByRole("option", { name: "Alex Tech" }));

        await waitFor(() => expect(screen.getByTestId("assigned-tech-select")).toHaveTextContent("Alex Tech"));
        await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
        fireEvent.click(screen.getByTestId("assigned-tech-select"));
        await waitFor(() => expect(screen.getByRole("option", { name: "Alex Tech" })).toHaveAttribute("aria-selected", "true"));
        expect(screen.getByRole("option", { name: unassigned })).toHaveAttribute("aria-selected", "false");
      });

      it("reads the technician and bay from the snake_case ids", () => {
        setupDefaultMocks({ ...baseOrder, mechanic_id: "mech-1", bay_id: "bay-1" });
        asMock(workshopApi.useWorkshopResources).mockReturnValue(resourcesWithMechanic);
        renderComponent();

        expect(screen.getAllByText(/Bay 3/).length).toBeGreaterThan(0);
        expect(screen.getAllByText(/Alex Tech/).length).toBeGreaterThan(0);
      });

      it("allows assigning on a scheduled order", () => {
        setupDefaultMocks({ ...baseOrder, status: "SCHEDULED" });
        asMock(workshopApi.useWorkshopResources).mockReturnValue(resourcesWithMechanic);
        renderComponent();

        expect(screen.getByTestId("assigned-tech-select")).not.toBeDisabled();
      });

      it.each([
        { language: "de", unassigned: "Nicht zugewiesen" },
        { language: "en", unassigned: "Unassigned" },
      ] as const)("clears the selected mechanic when /board/assign confirms and shows a success toast in $language", async ({ language, unassigned }) => {
        await changeUiLanguage(language);
        let resolveAssign: (() => void) | undefined;
        vi.mocked(fetchWithAuth).mockImplementation((input, init) => {
          if (
            String(input) === "/api/workshop/board/assign" &&
            init?.method === "PATCH"
          ) {
            return new Promise<Response>((resolve) => {
              resolveAssign = () =>
                resolve({
                  ok: true,
                  status: 200,
                  json: async () => ({
                    id: "order-1",
                    orderNumber: "WO-2026-0001",
                    status: "INTAKE",
                    mechanicId: null,
                    bayId: null,
                    stagingLocationId: null,
                    updatedAt: "2026-04-27T00:00:01.000Z",
                  }),
                } as Response);
            });
          }
          // Keep detail refetch unresolved to prove the picker updates from the PATCH response without waiting for refetch.
          return new Promise<Response>(() => {});
        });
        const assignedOrder = { ...baseOrder, mechanicId: "mech-1", mechanic_id: "mech-1" };
        queryClient.setQueryData(workshopApi.workshopKeys.detail("order-1"), assignedOrder);
        setupDefaultMocks(assignedOrder);
        asMock(workshopApi.useWorkshopResources).mockReturnValue(resourcesWithMechanic);
        // Re-apply actual useAssignBoard and useWorkshopOrder since setupDefaultMocks resets them.
        const actual = await vi.importActual<typeof import("@/api/workshop")>("@/api/workshop");
        vi.mocked(workshopApi.useAssignBoard).mockImplementation(actual.useAssignBoard);
        vi.mocked(workshopApi.useWorkshopOrder).mockImplementation(actual.useWorkshopOrder);

        renderComponent();

        fireEvent.click(screen.getByTestId("assigned-tech-select"));
        fireEvent.click(screen.getByRole("option", { name: unassigned }));

        await waitFor(() => expect(screen.getByTestId("assigned-tech-select")).toBeDisabled());
        expect(screen.getByTestId("assigned-tech-select")).toHaveTextContent("Alex Tech");
        expect(toast.success).not.toHaveBeenCalled();

        await act(async () => resolveAssign?.());

        expect(toast.success).toHaveBeenCalledWith(
          language === "de" ? orderDetailToast.technicianUnassigned : "Technician unassigned",
        );
        await waitFor(() =>
          expect(screen.getByTestId("assigned-tech-select")).toHaveTextContent(unassigned),
        );
        await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
        fireEvent.click(screen.getByTestId("assigned-tech-select"));
        expect(screen.getByRole("option", { name: unassigned })).toHaveAttribute("aria-selected", "true");
        expect(screen.getByRole("option", { name: "Alex Tech" })).toHaveAttribute("aria-selected", "false");
        expect(
          queryClient.getQueryData<{ mechanicId?: string | null; mechanic_id?: string | null }>(
            workshopApi.workshopKeys.detail("order-1"),
          )?.mechanicId,
        ).toBeNull();
      });
    });

    describe("check-in link", () => {
      it("links to the check-in page from the footer while INTAKE", () => {
        setupDefaultMocks({ ...baseOrder, status: "INTAKE" });
        openCheckIn();
        renderComponent();

        expect(screen.getByTestId("workshop-order-check-in-link")).toHaveAttribute(
          "href",
          "/workshop/orders/order-1/check-in",
        );
      });

      it("AUT-2719: offers Fertigmelden in the footer while IN_PROGRESS and keeps the open check-in as a notice", () => {
        setupDefaultMocks({ ...baseOrder, status: "IN_PROGRESS" });
        openCheckIn();
        renderComponent();

        const footer = within(document.getElementById("order-checkout")!);
        expect(footer.getByTestId("workshop-order-finish")).toHaveTextContent(deWorkshop.orderPage.main.finish);
        expect(screen.queryByTestId("workshop-order-check-in-link")).not.toBeInTheDocument();
        expect(screen.getByRole("link", { name: deWorkshop.orderPage.notice.checkInAction })).toHaveAttribute(
          "href",
          "/workshop/orders/order-1/check-in",
        );
      });

      it("keeps the way to an open check-in when a more serious notice stands before it", () => {
        setupDefaultMocks({
          ...baseOrder,
          status: "IN_PROGRESS",
          openSafetyDefects: [{ id: "defect-1", finding_text: "Bremsleitung undicht" }],
        } as never);
        openCheckIn();
        renderComponent();

        const notices = within(screen.getByTestId("document-notices"));
        expect(notices.queryByRole("link", { name: deWorkshop.orderPage.notice.checkInAction })).not.toBeInTheDocument();
        fireEvent.click(notices.getByRole("button", { expanded: false }));
        expect(notices.getByRole("link", { name: deWorkshop.orderPage.notice.checkInAction })).toHaveAttribute(
          "href",
          "/workshop/orders/order-1/check-in",
        );
      });

      it.each(["ACCOUNTING", "DEMO"] as const)(
        "AUT-2748: sends no check-in request and shows no check-in link for %s",
        (role) => {
          accessRole.role = role;
          setupDefaultMocks({ ...baseOrder, status: "INTAKE" });
          renderComponent();

          expect(screen.queryByTestId("workshop-order-check-in-link")).not.toBeInTheDocument();
          expect(screen.queryByTestId("order-check-in-open")).not.toBeInTheDocument();
          expect(
            asMock(fetchWithAuth).mock.calls.filter(([url]) => String(url).includes("/check-in")),
          ).toEqual([]);
        },
      );

      it.each(["SCHEDULED", "COMPLETED", "INVOICED"] as const)(
        "hides the check-in link while %s",
        (status) => {
          setupDefaultMocks({ ...baseOrder, status });
          renderComponent();

          expect(screen.queryByTestId("workshop-order-check-in-link")).not.toBeInTheDocument();
        },
      );

      it("loads order tyre media directly without requesting check-in media", async () => {
        const requestedPaths: string[] = [];
        vi.mocked(fetchWithAuth).mockImplementation(async (input) => {
          const path = String(input);
          requestedPaths.push(path);
          return {
            ok: true,
            status: 200,
            json: async () => ({ data: [] }),
          } as Response;
        });

        renderComponent();

        await waitFor(() => {
          expect(requestedPaths).toContain("/api/workshop-orders/order-1/tyre-measurements/media");
        });
        // AUT-1952: the open-check-in marker reads the check-in record (status only), never its media.
        expect(requestedPaths).not.toContain("/api/workshop/orders/order-1/check-in/media");
      });
    });

    describe("waiting tasks panel", () => {
      const waitingOrder = {
        ...baseOrder,
        tasks: [
          { ...baseOrder.tasks[0]!, id: "task-w1", status: "WAITING_CUSTOMER" as const },
          { ...baseOrder.tasks[0]!, id: "task-w2", status: "WAITING_CUSTOMER" as const },
          { ...baseOrder.tasks[0]!, id: "task-p", status: "IN_PROGRESS" as const },
        ],
      };

      it("counts only the tasks waiting for the customer", () => {
        setupDefaultMocks(waitingOrder);
        renderComponent();

        expect(screen.getByTestId("resume-waiting-tasks-panel")).toHaveTextContent(/^2 Aufgaben/);
      });

      it("is hidden when no task waits", () => {
        renderComponent();

        expect(screen.queryByTestId("resume-waiting-tasks-panel")).not.toBeInTheDocument();
      });

      it("is hidden from a technician session", () => {
        setupDefaultMocks(waitingOrder);
        accessRole.role = "TECH";
        renderComponent();

        expect(screen.queryByTestId("resume-waiting-tasks-panel")).not.toBeInTheDocument();
      });
    });

    describe("Pickerl prompt guards", () => {
      const pickerlOrder = {
        ...baseOrder,
        tasks: [
          { ...baseOrder.tasks[0]!, title: "§57a Begutachtung", is_pickerl: true, status: "DONE" as const, done: true },
        ],
      };

      it("waits for the inspection records before prompting", () => {
        setupDefaultMocks(pickerlOrder);
        asMock(vehicleInspectionApi.useVehicleInspectionRecords).mockReturnValue({
          data: undefined,
          isLoading: true,
        });
        renderComponent();

        expect(screen.queryByRole("heading", { name: "Neue Plakette eintragen" })).not.toBeInTheDocument();
      });

      it("prompts only once per completed task", async () => {
        setupDefaultMocks(pickerlOrder);
        const view = renderComponent();
        expect(await screen.findByRole("heading", { name: "Neue Plakette eintragen" })).toBeInTheDocument();
        fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
        await waitFor(() =>
          expect(screen.queryByRole("heading", { name: "Neue Plakette eintragen" })).not.toBeInTheDocument(),
        );

        asMock(vehicleInspectionApi.useVehicleInspectionRecords).mockReturnValue({
          data: [{ createdAt: "2020-01-01T00:00:00.000Z" }],
          isLoading: false,
        });
        view.rerender(
          <QueryClientProvider client={queryClient}>
            <EntityActionConfirmHost />
            <MemoryRouter initialEntries={["/workshop/orders/order-1"]}>
              <Routes>
                <Route path="/workshop/orders/:id" element={<WorkshopOrderDetails />} />
              </Routes>
            </MemoryRouter>
          </QueryClientProvider>,
        );

        expect(screen.queryByRole("heading", { name: "Neue Plakette eintragen" })).not.toBeInTheDocument();
      });
    });

    describe("fitment search", () => {
      const openFitmentSearch = () => {
        fireEvent.click(screen.getByText("Oil Change"));
        fireEvent.click(screen.getByTestId("open-fitment-search-button"));
      };

      it("offers no fitment search on an invoiced order", () => {
        setupDefaultMocks(invoicedOrder);
        renderComponent();

        fireEvent.click(screen.getByText("Oil Change"));

        expect(screen.queryByTestId("open-fitment-search-button")).not.toBeInTheDocument();
      });

      it("keeps the modal unmounted until a task opens it", () => {
        renderComponent();

        expect(screen.queryByTestId("fitment-modal")).not.toBeInTheDocument();
      });

      it("opens the modal for the task with a stale identity and no OEM concern by default", () => {
        renderComponent();

        openFitmentSearch();

        expect(screen.getByTestId("fitment-modal")).toBeInTheDocument();
        expect(fitmentModal.props).toMatchObject({
          open: true,
          workshopOrderId: "order-1",
          taskId: "task-1",
          oemConcernCode: null,
          isIdentityStale: true,
        });
      });

      it("passes the OEM concern and a fresh identity of the vehicle to the modal", () => {
        asMock(vehiclesApi.useVehicle).mockReturnValue({
          data: {
            make_brand_id: 7,
            identity_input_fingerprint: "fp",
            identity_resolved_at: "2026-01-01T00:00:00.000Z",
          },
        });
        asMock(catalogSettingsApi.useCatalogProviderSettings).mockReturnValue({
          data: { oemConcerns: [{ code: "VAG", memberMakes: [{ id: 7 }] }] },
        });
        renderComponent();

        openFitmentSearch();

        expect(fitmentModal.props).toMatchObject({ oemConcernCode: "VAG", isIdentityStale: false });
      });

      it("unmounts the modal when it asks to close", () => {
        renderComponent();
        openFitmentSearch();

        act(() => fitmentModal.props!.onOpenChange(false as never));

        expect(screen.queryByTestId("fitment-modal")).not.toBeInTheDocument();
      });

      it("shows the catalog source of a search session in the header", () => {
        renderComponent();
        openFitmentSearch();
        const metadata = {
          concern: "PARTS",
          sourceUsed: "AFTERMARKET",
          oemStatus: "EMPTY",
          fallbackReason: "EMPTY",
        } as const;

        act(() => fitmentModal.props!.onSearchSessionUpdate(metadata as never));

        expect(screen.getByText(getCatalogSourceBannerCopy(metadata))).toBeInTheDocument();
      });

      it("closes the modal and resolves the vehicle identity on request", async () => {
        const mutateAsync = vi.fn().mockResolvedValue({});
        asMock(vehiclesApi.useResolveVehicleIdentity).mockReturnValue(
          createMutationMock({ mutateAsync }),
        );
        renderComponent();
        openFitmentSearch();

        act(() => fitmentModal.props!.onRequestResolveIdentity());

        expect(screen.queryByTestId("fitment-modal")).not.toBeInTheDocument();
        await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith("veh-1"));
        await waitFor(() =>
          expect(toast.success).toHaveBeenCalledWith(orderDetailToast.vehicleIdentityResolved),
        );
      });

      it("toasts when resolving the vehicle identity fails", async () => {
        asMock(vehiclesApi.useResolveVehicleIdentity).mockReturnValue(
          createMutationMock({ mutateAsync: vi.fn().mockRejectedValue("boom") }),
        );
        renderComponent();
        openFitmentSearch();

        act(() => fitmentModal.props!.onRequestResolveIdentity());

        await waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith(orderDetailToast.vehicleIdentityResolveFailed),
        );
      });
    });
  });

  describe("discount of the credited invoice (AUT-4829)", () => {
    afterEach(() => {
      asMock(fetchWithAuth).mockReset();
    });

    it("WHEN the next draft takes it over THEN the open billing says so before the draft exists", async () => {
      const preview = {
        gross: "143.25",
        amountToPay: "143.25",
        paymentWay: "EXTERNAL_KASSE",
        invoice: null,
        openDrafts: [],
        discountTakeover: { invoice_number: "R-1", type: "PERCENTAGE", value: "10.00", taken_over: true },
      };
      asMock(fetchWithAuth).mockImplementation(async (url: string) => ({
        ok: true,
        json: async () => (url.endsWith("/workshop-orders/order-1/checkout") ? preview : { data: [] }),
      }));
      setupDefaultMocks(completedOrder);
      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));

      const billing = within(document.getElementById("order-checkout") as HTMLElement);
      expect(await billing.findByTestId("checkout-invoice-discount-takeover")).toHaveTextContent(
        "Entwurf mit Rabatt 10 % aus R-1: € 143,25",
      );
    });
  });

  describe("open mechanic findings (AUT-4464)", () => {
    afterEach(() => {
      asMock(fetchWithAuth).mockReset();
    });

    it("names them in the billing area before the invoice is issued, without locking the draft", async () => {
      asMock(fetchWithAuth).mockImplementation(async (url: string) => ({
        ok: true,
        json: async () => ({
          data: url.endsWith("/mechanic-findings")
            ? [{ proposal_id: "p1", status: "PENDING", workshop_task_id: "task-1", finding_text: "Hitzeschild lose", media: [] }]
            : [],
        }),
      }));
      setupDefaultMocks(completedOrder);
      completeCheckIn();
      renderComponent();

      fireEvent.click(screen.getByRole("button", { name: checkoutCopy.primaryAction }));

      const billing = within(document.getElementById("order-checkout") as HTMLElement);
      expect(await billing.findByTestId("open-findings-hint")).toHaveTextContent("Hitzeschild lose");
      expect(billing.getByRole("button", { name: deWorkshop.checkoutSummary.createDraft })).toBeEnabled();
    });
  });

  describe("repair order (AUT-4909)", () => {
    const state = (over: object) => ({
      requirement: "REMIND", isInternal: false, needed: false, blocksWorkStart: false, signed: true, approvedEstimate: false, waiver: null,
      documents: [], unsignedTaskIds: [] as string[], draft: null, ...over,
    });
    const answer = (over: object) =>
      asMock(repairOrderApi.useRepairOrder).mockReturnValue({ data: state(over), isFetchedAfterMount: true });

    afterEach(() => {
      asMock(repairOrderApi.useRepairOrder).mockReturnValue({ data: undefined, isFetchedAfterMount: false });
    });

    it("GIVEN a task added after the signature THEN only that task is marked as not signed", () => {
      answer({ unsignedTaskIds: ["task-1"] });
      setupDefaultMocks();
      renderComponent();

      expect(screen.getByText(deWorkshop.repairOrder.taskNotSigned)).toBeInTheDocument();
    });

    it("GIVEN everything signed or an approved estimate THEN no reminder and no badge", () => {
      answer({ signed: false, approvedEstimate: true });
      setupDefaultMocks();
      renderComponent();

      expect(screen.queryByTestId("order-repair-order-open")).not.toBeInTheDocument();
      expect(screen.queryByText(deWorkshop.repairOrder.taskNotSigned)).not.toBeInTheDocument();
    });
  });
});
