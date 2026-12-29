import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import deCommon from "../../../../../locales/de/common.json";
import deFinance from "../../../../../locales/de/finance.json";
import { registerGermanUiForTests } from "@/test/german-ui";
import type { PurchaseOrderHistoryEvent } from "@/api/purchase-order-history";
import * as historyApi from "@/api/purchase-order-history";
import { CardPlaceContext } from "@/lib/utils";
import { PurchaseOrderHistoryCard } from "./PurchaseOrderHistoryCard";

registerGermanUiForTests();
vi.mock("@/api/purchase-order-history");

const history = deFinance.purchaseOrders.detail.history;

function event(
  over: Partial<PurchaseOrderHistoryEvent>,
): PurchaseOrderHistoryEvent {
  return {
    id: "e1:0",
    type: "ORDER_CREATED",
    occurredAt: "2026-12-06T08:00:00.000Z",
    actor: { userId: "u1", name: "Anna Huber", isSystem: false },
    itemId: null,
    itemLabel: null,
    from: null,
    to: null,
    reason: null,
    afterSent: false,
    ...over,
  };
}

function pages(...lists: PurchaseOrderHistoryEvent[][]) {
  return { pages: lists.map((data) => ({ data, nextCursor: null })) };
}

function mockHistory(value: Record<string, unknown>) {
  vi.mocked(historyApi.usePurchaseOrderHistory).mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
    ...value,
  } as never);
}

describe("PurchaseOrderHistoryCard", () => {
  afterEach(() => cleanup());

  it("shows a cancellation with its reason and a line change after sending marked", () => {
    mockHistory({
      data: pages([
        event({ id: "c1:0", type: "ORDER_CANCELLED", reason: "Lieferant liefert nicht mehr" }),
        event({ id: "q1:0", type: "QUANTITY_CHANGED", from: "8", to: "9", afterSent: true }),
        event({ id: "q2:0", type: "QUANTITY_CHANGED", from: "5", to: "8", afterSent: false }),
      ]),
    });
    render(<PurchaseOrderHistoryCard orderId="po-1" />);

    const entries = screen.getAllByTestId("purchase-order-history-entry");
    expect(entries[0]).toHaveTextContent(history.event.ORDER_CANCELLED);
    expect(entries[0]).toHaveTextContent("Grund: Lieferant liefert nicht mehr");
    expect(entries[1]).toHaveTextContent(history.afterSent);
    expect(entries[2]).not.toHaveTextContent(history.afterSent);
  });

  it("lists every later message to the supplier with its date (AUT-3294)", () => {
    const types = ["ORDER_RESENT", "CHANGE_SENT", "CANCELLATION_SENT", "SUPPLIER_INFORMED_BY_PHONE"] as const;
    mockHistory({ data: pages(types.map((type) => event({ id: type, type }))) });
    render(<PurchaseOrderHistoryCard orderId="po-1" />);

    const entries = screen.getAllByTestId("purchase-order-history-entry");
    types.forEach((type, index) => expect(entries[index]).toHaveTextContent(history.event[type]));
    expect(entries[0]).toHaveTextContent(/\d{4}/);
  });

  it("lists events with actor, old and new values", () => {
    mockHistory({
      data: pages([
        event({}),
        event({
          id: "e2:0",
          type: "QUANTITY_CHANGED",
          itemLabel: "OF-1 · Ölfilter",
          from: "8",
          to: "53",
        }),
        event({ id: "e3:0", type: "PRICE_CHANGED", from: "4.5", to: "4.8" }),
        event({ id: "e3:1", type: "DELIVERY_PRICE_CHANGED", from: "4.8", to: "5.2" }),
        event({
          id: "e4:0",
          type: "GOODS_RECEIVED",
          to: "5",
          actor: { userId: null, name: null, isSystem: true },
        }),
      ]),
    });
    render(<PurchaseOrderHistoryCard orderId="po-1" />);

    const entries = screen.getAllByTestId("purchase-order-history-entry");
    // Goods receipts are listed in the "Wareneingänge" card, not twice here.
    expect(entries).toHaveLength(4);
    expect(screen.queryByText(history.event.GOODS_RECEIVED)).not.toBeInTheDocument();
    expect(entries[0]).toHaveTextContent(history.event.ORDER_CREATED);
    expect(entries[0]).toHaveTextContent("Anna Huber");
    expect(entries[1]).toHaveTextContent("8 → 53");
    expect(entries[1]).toHaveTextContent("OF-1 · Ölfilter");
    expect(entries[2]).toHaveTextContent(/€\s4,50 → €\s4,80/);
    expect(entries[3]).toHaveTextContent(history.event.DELIVERY_PRICE_CHANGED);
    expect(entries[3]).toHaveTextContent(/€\s4,80 → €\s5,20/);
  });

  it("shows a neutral text, never an address, for a user without a name (AUT-2558)", () => {
    mockHistory({
      data: pages([
        event({ actor: { userId: "gone", name: null, isSystem: false } }),
      ]),
    });
    render(<PurchaseOrderHistoryCard orderId="po-1" />);
    const entry = screen.getByTestId("purchase-order-history-entry");
    expect(entry).toHaveTextContent(history.unknownActor);
    expect(entry.textContent).not.toContain("@");
  });

  it("offers the next page while older entries remain", () => {
    const fetchNextPage = vi.fn();
    mockHistory({
      data: pages([event({})]),
      hasNextPage: true,
      fetchNextPage,
    });
    render(<PurchaseOrderHistoryCard orderId="po-1" />);
    fireEvent.click(
      screen.getByRole("button", {
        name: deCommon.dataTable.infinite.loadMore,
      }),
    );
    expect(fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it("shows no card in the side panel without entries", () => {
    mockHistory({ data: pages([]) });
    const { container } = render(<CardPlaceContext value="side"><PurchaseOrderHistoryCard orderId="po-1" /></CardPlaceContext>);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows an error with a retry that refetches", () => {
    const refetch = vi.fn();
    mockHistory({ isError: true, refetch });
    render(<PurchaseOrderHistoryCard orderId="po-1" />);
    expect(screen.getByText(history.loadError)).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: deCommon.dataTable.loading.retry }),
    );
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
