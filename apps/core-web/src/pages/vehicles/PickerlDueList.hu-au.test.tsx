import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accessForRole } from "@/access/test-access";
import * as vehiclesApi from "@/api/vehicles";
import { fetchWithAuth } from "@/api/client";
import { SavedViewsProvider } from "@/features/saved-views/SavedViewsProvider";
import { setSessionInspectionContext } from "@/lib/i18n/inspection-wording";
import { triggerBlobDownload } from "@/lib/download";
import { deVehicles } from "@/test/de-vehicles";
import PickerlDueList from "./PickerlDueList";

const state = vi.hoisted(() => ({ role: "SALES" }));
vi.mock("@/features/dashboard-widgets/AddToDashboardButton", () => ({
  AddToDashboardButton: () => null,
}));
vi.mock("@/api/sites", () => ({
  useSetActiveSite: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/api/vehicles");
vi.mock("@/features/site-scope/SiteScopeNote", () => ({
  SiteScopeNote: () => null,
  ListSiteScopeNote: () => null,
}));
vi.mock("@/access/use-access", () => ({
  useAccess: () => accessForRole(state.role as "SALES"),
}));
vi.mock("@/lib/download", () => ({ triggerBlobDownload: vi.fn() }));
vi.mock("@/api/client", () => ({ fetchWithAuth: vi.fn() }));
vi.mock("@/components/vehicles/HuAuServiceDatesDialog", () => ({
  HuAuServiceDatesDialog: () => <div data-testid="convert-dialog" />,
}));

const huAuVehicle = {
  id: "v1",
  make: "VW",
  model: "Golf",
  plate: "M-AB 1234",
  customer: { first_name: "Jane", last_name: "Doe", type: "PRIVATE" },
  open_pickerl_order: null,
  pickerl_due: {
    status: "UNKNOWN",
    due_month: null,
    latest_valid_until: null,
    rule_id: "de-hu-au",
    warnings: [],
  },
};

function Location() {
  const location = useLocation();
  return (
    <div data-testid="location">{location.pathname + location.search}</div>
  );
}

function renderList() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/vehicles/pickerl-due"]}>
        <SavedViewsProvider userKey="test-user">
          <PickerlDueList />
          <Location />
        </SavedViewsProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("PickerlDueList as HU/AU list (AUT-4309)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.role = "SALES";
    setSessionInspectionContext("huAu");
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: {
        data: [huAuVehicle],
        meta: { total: 1, page: 1, pageSize: 25, pageCount: 1 },
      },
      isLoading: false,
    } as never);
    vi.mocked(vehiclesApi.useUnhidePickerlVehicle).mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
    } as never);
  });

  afterEach(() => {
    cleanup();
    act(() => setSessionInspectionContext(undefined));
  });

  it("WHEN the site is German THEN the list reads HU/AU and offers no §57a columns or actions", () => {
    renderList();

    expect(
      screen.getByText(deVehicles.pickerlDue.title_huAu),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(deVehicles.pickerlDue.title),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(deVehicles.pickerlDue.columns.graceEnd),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(deVehicles.pickerlDue.columns.lastInspection),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: deVehicles.pickerlDue.recordPickerl,
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: deVehicles.pickerlDue.createOrder }),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("button", {
        name: deVehicles.pickerlDue.recordContact,
      }).length,
    ).toBeGreaterThan(0);
    // An unknown HU/AU date is not explained with §57a reasons.
    expect(
      screen.queryByTestId("pickerl-unknown-reason"),
    ).not.toBeInTheDocument();
  });

  it("WHEN the status filter opens THEN there is no grace period to pick", () => {
    renderList();

    fireEvent.keyDown(
      screen.getByRole("combobox", { name: deVehicles.pickerlDue.statusAria }),
      { key: "ArrowDown" },
    );

    expect(
      screen.getByRole("option", { name: deVehicles.pickerlDue.statusOverdue }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("option", {
        name: deVehicles.pickerlDue.statusInGrace,
      }),
    ).not.toBeInTheDocument();
  });

  it("WHEN an appointment is planned THEN it is a normal one without a §57a task", () => {
    renderList();

    const href = screen
      .getAllByRole("link", { name: deVehicles.dueRowActions.plan })[0]
      .getAttribute("href")!;

    expect(href).toContain("vehicleId=v1");
    expect(href).toContain("reason=HU%2FAU");
    expect(href).not.toContain("appointment=pickerl");
  });

  it("WHEN the CSV is exported THEN the file is named for HU/AU", async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response("plate"));
    renderList();

    fireEvent.click(
      screen.getByRole("button", { name: deVehicles.pickerlDue.exportCsv }),
    );

    await waitFor(() =>
      expect(triggerBlobDownload).toHaveBeenCalledWith(
        expect.any(Blob),
        "hu-au-due.csv",
      ),
    );
  });

  it("WHEN the role manages notices THEN the conversion opens from the page", () => {
    renderList();

    fireEvent.click(
      screen.getByRole("button", { name: deVehicles.huAu.convert.open }),
    );

    expect(screen.getByTestId("convert-dialog")).toBeInTheDocument();
  });

  it.each([
    ["the role may not manage notices", "TECH", "huAu"],
    ["the site is Austrian", "SALES", undefined],
  ] as const)(
    "WHEN %s THEN no conversion is offered",
    (_case, role, context) => {
      state.role = role;
      setSessionInspectionContext(context);
      renderList();

      expect(
        screen.queryByRole("button", { name: deVehicles.huAu.convert.open }),
      ).not.toBeInTheDocument();
    },
  );

  it("WHEN the site is Austrian THEN title and §57a columns are unchanged", () => {
    setSessionInspectionContext(undefined);
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: {
        data: [
          {
            ...huAuVehicle,
            pickerl_due: {
              ...huAuVehicle.pickerl_due,
              rule_id: "m1-legacy-pre-2027",
            },
          },
        ],
        meta: { total: 1, page: 1, pageSize: 25, pageCount: 1 },
      },
      isLoading: false,
    } as never);
    renderList();

    expect(screen.getByText(deVehicles.pickerlDue.title)).toBeInTheDocument();
    expect(
      screen.getByText(deVehicles.pickerlDue.columns.graceEnd),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", {
        name: deVehicles.pickerlDue.recordPickerl,
      }).length,
    ).toBeGreaterThan(0);
  });
});
