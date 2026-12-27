import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import deFinance from "../../../../../locales/de/finance.json";
import { registerGermanUiForTests } from "@/test/german-ui";
import * as replenishmentApi from "@/api/replenishment";
import * as vendorApi from "@/api/vendors";
import { getSelectionPaletteSection } from "@/features/actions/selection-palette-store";
import { RefillQueue } from "./RefillQueue";

registerGermanUiForTests();

const createOrder = vi.hoisted(() => vi.fn());
vi.mock("@/api/replenishment");
vi.mock("@/api/vendors");
vi.mock("@/access/use-access", async () => {
  const { accessForRole } = await import("@/access/test-access");
  return { useAccess: () => accessForRole("ADMIN") };
});
vi.mock("@/api/purchase-orders", async () => ({
  ...(await vi.importActual<typeof import("@/api/purchase-orders")>(
    "@/api/purchase-orders",
  )),
  useCreatePO: () => ({ mutate: createOrder, isPending: false }),
}));

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>;
const text = deFinance.shortages;

const oilFilter: replenishmentApi.ReplenishmentLine = {
  catalogItemId: "cat-oil",
  sku: "OF-1",
  name: "Ölfilter",
  unit: "pcs",
  brandId: null,
  brandName: null,
  available: 1,
  onOrder: 0,
  minStock: 5,
  refillTo: 10,
  quantity: 9,
  suggestedUnitCost: "4.50",
  vendorCosts: [{ vendorId: "v-nord", unitCost: "4.20" }],
  vendorHistory: [],
  brandHasVendor: true,
};
const brakeDisc: replenishmentApi.ReplenishmentLine = {
  ...oilFilter,
  catalogItemId: "cat-disc",
  sku: "BD-1",
  name: "Bremsscheibe",
  quantity: 2,
  vendorCosts: [{ vendorId: "v-sued", unitCost: "31.00" }],
};
const vendors = [
  { id: "v-nord", name: "Teile Nord", supportedBrands: [] },
  { id: "v-sued", name: "Teile Süd", supportedBrands: [] },
];

const setProposals = (value: {
  data?: replenishmentApi.ReplenishmentLine[];
  isLoading?: boolean;
  isLoadingError?: boolean;
}) =>
  asMock(replenishmentApi.useReplenishment).mockReturnValue({
    isLoading: false,
    isLoadingError: false,
    ...value,
  });

const renderQueue = () =>
  render(
    <MemoryRouter>
      <RefillQueue />
    </MemoryRouter>,
  );

const card = (vendor: string) =>
  screen
    .getAllByTestId("refill-group")
    .find((group) => group.textContent?.startsWith(vendor))!;

describe("RefillQueue (AUT-3142)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    asMock(vendorApi.useVendors).mockReturnValue({
      data: { data: vendors, meta: { total: 2 } },
      isLoading: false,
      isError: false,
    });
  });
  afterEach(cleanup);

  it("WHEN two vendors are proposed THEN each has its own order with its part, quantity and price", () => {
    setProposals({ data: [oilFilter, brakeDisc] });
    renderQueue();
    expect(screen.getAllByTestId("refill-group")).toHaveLength(2);
    expect(
      within(card("Teile Nord")).getByRole("textbox", { name: /OF-1/ }),
    ).toHaveValue("9");

    fireEvent.click(
      within(card("Teile Nord")).getByRole("button", { name: text.order }),
    );

    expect(createOrder).toHaveBeenCalledTimes(1);
    expect(createOrder.mock.calls[0]?.[0]).toEqual({
      vendorId: "v-nord",
      items: [{ catalogItemId: "cat-oil", quantity: 9, unitCost: 4.2 }],
    });
  });

  it.each([
    ["0.034", /0,034/, 0.034],
    ["12.345", /12,345/, 12.345],
  ])(
    "WHEN the vendor cost is %s THEN it is shown unrounded and ordered (AUT-3264)",
    (stored, shown, unitCost) => {
      setProposals({
        data: [
          {
            ...oilFilter,
            vendorCosts: [{ vendorId: "v-nord", unitCost: stored }],
          },
        ],
      });
      renderQueue();
      expect(screen.getByTestId("refill-row")).toHaveTextContent(shown);
      fireEvent.click(screen.getByRole("button", { name: text.order }));
      expect(createOrder.mock.calls[0]?.[0]).toMatchObject({
        items: [{ catalogItemId: "cat-oil", unitCost }],
      });
    },
  );

  it("WHEN the quantity is changed THEN it is ordered, and an empty one blocks with the reason", () => {
    setProposals({ data: [oilFilter] });
    renderQueue();
    const quantity = screen.getByRole("textbox", { name: /OF-1/ });

    fireEvent.change(quantity, { target: { value: "" } });
    expect(screen.getByRole("button", { name: text.order })).toBeDisabled();
    expect(screen.getByTestId("disabled-reason")).toHaveTextContent(
      text.refill.quantityReason,
    );

    fireEvent.change(quantity, { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: text.order }));
    expect(createOrder.mock.calls[0]?.[0]).toMatchObject({
      items: [{ catalogItemId: "cat-oil", quantity: 12 }],
    });
  });

  it.each([
    ["pcs", "1.000", 1000],
    ["l", "1,125", 1.125],
  ])(
    'WHEN a %s quantity "%s" is typed THEN %d is ordered',
    (unit, typed, quantity) => {
      setProposals({ data: [{ ...oilFilter, unit }] });
      renderQueue();
      fireEvent.change(screen.getByRole("textbox", { name: /OF-1/ }), {
        target: { value: typed },
      });
      fireEvent.click(screen.getByRole("button", { name: text.order }));
      expect(createOrder.mock.calls[0]?.[0]).toMatchObject({
        items: [{ quantity }],
      });
    },
  );

  it.each([
    ["l", "1,2345"],
    ["Stk", "2,5"],
  ])(
    'WHEN a %s quantity "%s" is typed THEN ordering is blocked',
    (unit, typed) => {
      setProposals({ data: [{ ...oilFilter, unit }] });
      renderQueue();
      fireEvent.change(screen.getByRole("textbox", { name: /OF-1/ }), {
        target: { value: typed },
      });
      expect(screen.getByRole("button", { name: text.order })).toBeDisabled();
    },
  );

  it("WHEN 1.125 l are proposed THEN the field shows a comma and orders that amount", () => {
    setProposals({ data: [{ ...oilFilter, unit: "l", quantity: 1.125 }] });
    renderQueue();
    expect(screen.getByRole("textbox", { name: /OF-1/ })).toHaveValue("1,125");
    fireEvent.click(screen.getByRole("button", { name: text.order }));
    expect(createOrder.mock.calls[0]?.[0]).toMatchObject({
      items: [{ quantity: 1.125 }],
    });
  });

  it("WHEN no line is ticked THEN ordering is blocked with the reason", () => {
    setProposals({ data: [oilFilter] });
    renderQueue();
    fireEvent.click(screen.getByRole("checkbox", { name: /OF-1/ }));
    expect(screen.getByRole("button", { name: text.order })).toBeDisabled();
    expect(screen.getByTestId("disabled-reason")).toHaveTextContent(
      text.reason.lines,
    );
  });

  it("offers each ready order in Cmd+K", () => {
    setProposals({ data: [oilFilter, brakeDisc] });
    renderQueue();
    const entries =
      getSelectionPaletteSection()?.items.find(
        (item) => item.id === "partsShortage.order",
      )?.children ?? [];
    expect(entries.map((entry) => entry.label).sort()).toEqual([
      `${text.order}: Teile Nord`,
      `${text.order}: Teile Süd`,
    ]);
  });

  it.each([
    [{ data: [] }, text.refill.empty],
    [{ isLoadingError: true }, text.refill.loadFailed],
  ])(
    "WHEN the proposals are %o THEN a short line says so",
    (value, message) => {
      setProposals(value);
      renderQueue();
      expect(screen.getByText(message)).toBeInTheDocument();
      expect(screen.queryByTestId("refill-group")).not.toBeInTheDocument();
    },
  );
});
