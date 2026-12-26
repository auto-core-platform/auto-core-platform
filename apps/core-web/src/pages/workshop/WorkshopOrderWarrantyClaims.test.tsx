import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accessForRole } from "@/access/test-access";
import { useCreateWarrantyClaim, useWarrantyClaim, useWarrantyClaims } from "@/api/warranty-claims";
import { useWorkshopOrder } from "@/api/workshop";
import { WorkshopOrderWarrantyClaims } from "./WorkshopOrderWarrantyClaims";
import { deWorkshop } from "@/test/de-workshop";

const createClaimLabel = deWorkshop.warrantyClaimsPage.create;

vi.mock("@/api/workshop", () => ({ useWorkshopOrder: vi.fn() }));
vi.mock("@/access/use-access", () => ({ useAccess: () => accessForRole("SALES") }));
vi.mock("@/api/warranty-claims", () => ({
  useWarrantyClaims: vi.fn(),
  useWarrantyClaim: vi.fn(),
  useCreateWarrantyClaim: vi.fn(),
}));
// The approval requests above the claims have their own tests (ApprovalsSection.test.tsx).
vi.mock("@/features/workshop/warranty-approvals/ApprovalsSection", () => ({ ApprovalsSection: () => null }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() },
}));

const setSearchParams = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useSearchParams: () => [new URLSearchParams(), setSearchParams],
}));

function pageTree() {
  return (
    <MemoryRouter initialEntries={["/workshop/orders/order-1/garantie-kulanz"]}>
      <Routes>
        <Route path="/workshop/orders/:id/garantie-kulanz" element={<WorkshopOrderWarrantyClaims />} />
      </Routes>
    </MemoryRouter>
  );
}

function givenOrder(loading: boolean) {
  const query = loading
    ? { data: undefined, isLoading: true }
    : {
        data: { id: "order-1", order_number: "WO-001", vehicle: null, tasks: [] },
        isLoading: false,
      };
  vi.mocked(useWorkshopOrder).mockReturnValue(query as unknown as ReturnType<typeof useWorkshopOrder>);
}

function givenCreate(mutateAsync: (input: unknown) => Promise<{ id: string }>) {
  vi.mocked(useCreateWarrantyClaim).mockReturnValue({
    mutateAsync,
    isPending: false,
  } as unknown as ReturnType<typeof useCreateWarrantyClaim>);
}

beforeEach(() => {
  setSearchParams.mockClear();
  givenOrder(false);
  vi.mocked(useWarrantyClaims).mockReturnValue({
    data: { data: [], meta: { total: 0 } },
    isLoading: false,
    isError: false,
    error: null,
  } as unknown as ReturnType<typeof useWarrantyClaims>);
  vi.mocked(useWarrantyClaim).mockReturnValue({
    data: undefined,
    isError: false,
    error: null,
  } as unknown as ReturnType<typeof useWarrantyClaim>);
});

afterEach(() => {
  cleanup();
});

const D = deWorkshop.warrantyClaimsPage.dialog;

describe("WorkshopOrderWarrantyClaims: create", () => {
  it("opens a dialog and creates nothing until it is saved", async () => {
    const mutateAsync = vi.fn(async () => ({ id: "claim-new" }));
    givenCreate(mutateAsync);
    render(pageTree());

    fireEvent.click(screen.getByRole("button", { name: createClaimLabel }));

    expect(await screen.findByRole("dialog", { name: D.title })).toBeInTheDocument();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("keeps save disabled with a visible reason until the reason field is filled, and cancel creates nothing", async () => {
    const mutateAsync = vi.fn(async () => ({ id: "claim-new" }));
    givenCreate(mutateAsync);
    render(pageTree());
    fireEvent.click(screen.getByRole("button", { name: createClaimLabel }));
    const dialog = await screen.findByRole("dialog", { name: D.title });

    expect(within(dialog).getByRole("button", { name: D.save })).toBeDisabled();
    expect(within(dialog).getByTestId("disabled-reason")).toHaveTextContent(D.missingComplaint);

    fireEvent.click(within(dialog).getByRole("button", { name: D.cancel }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("creates the claim with type and reason, selects it and clears the status filter", async () => {
    const mutateAsync = vi.fn(async () => ({ id: "claim-new" }));
    givenCreate(mutateAsync);
    render(pageTree());
    fireEvent.click(screen.getByRole("button", { name: createClaimLabel }));
    const dialog = await screen.findByRole("dialog", { name: D.title });

    fireEvent.change(within(dialog).getByLabelText(D.complaint), { target: { value: "  Kupplung rutscht " } });
    expect(within(dialog).queryByTestId("disabled-reason")).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: D.save }));

    await waitFor(() => expect(setSearchParams).toHaveBeenCalledTimes(1));
    expect(mutateAsync).toHaveBeenCalledWith({
      orderId: "order-1",
      payload: { type: "GARANTIE", complaint: "Kupplung rutscht" },
      idempotencyKey: expect.any(String),
    });
    const updater = setSearchParams.mock.calls[0][0] as (previous: URLSearchParams) => URLSearchParams;
    const next = updater(new URLSearchParams("status=CLOSED&claim=old"));
    expect(next.get("claim")).toBe("claim-new");
    expect(next.has("status")).toBe(false);
  });

  async function fillDialog(complaint: string) {
    fireEvent.click(screen.getByRole("button", { name: createClaimLabel }));
    const dialog = await screen.findByRole("dialog", { name: D.title });
    fireEvent.change(within(dialog).getByLabelText(D.complaint), { target: { value: complaint } });
    return within(dialog).getByRole("button", { name: D.save });
  }

  it("sends one create for a double click, even before the pending state has rendered", async () => {
    const mutateAsync = vi.fn(() => new Promise<{ id: string }>(() => undefined));
    givenCreate(mutateAsync);
    render(pageTree());
    const save = await fillDialog("Defekt");

    fireEvent.click(save);
    fireEvent.click(save);

    expect(mutateAsync).toHaveBeenCalledTimes(1);
  });

  it("repeats a failed create with the same key, and takes a new key for a changed entry", async () => {
    const mutateAsync = vi.fn<(input: unknown) => Promise<{ id: string }>>(async () => {
      throw new Error("offline");
    });
    givenCreate(mutateAsync);
    render(pageTree());
    const save = await fillDialog("Defekt");
    const keyOfCall = (index: number) => (mutateAsync.mock.calls[index][0] as { idempotencyKey: string }).idempotencyKey;

    await act(async () => void fireEvent.click(save));
    await act(async () => void fireEvent.click(save));
    fireEvent.change(screen.getByLabelText(D.complaint, { exact: false }), { target: { value: "Anderer Defekt" } });
    await act(async () => void fireEvent.click(save));

    expect(mutateAsync).toHaveBeenCalledTimes(3);
    expect(keyOfCall(1)).toBe(keyOfCall(0));
    expect(keyOfCall(2)).not.toBe(keyOfCall(0));
  });

  it("does not move the advisor back to the claims tab when the create finishes after they left it", async () => {
    let finishCreate!: (claim: { id: string }) => void;
    givenCreate(
      () =>
        new Promise<{ id: string }>((resolve) => {
          finishCreate = resolve;
        }),
    );
    const { unmount } = render(pageTree());
    fireEvent.click(screen.getByRole("button", { name: createClaimLabel }));
    const dialog = await screen.findByRole("dialog", { name: D.title });
    fireEvent.change(within(dialog).getByLabelText(D.complaint), { target: { value: "Defekt" } });
    fireEvent.click(within(dialog).getByRole("button", { name: D.save }));
    unmount();
    await act(async () => {
      finishCreate({ id: "claim-new" });
    });

    expect(setSearchParams).not.toHaveBeenCalled();
  });

  it("keeps the same hooks when the order finishes loading", () => {
    givenOrder(true);
    const { rerender } = render(pageTree());

    givenOrder(false);

    expect(() => rerender(pageTree())).not.toThrow();
    expect(screen.getByRole("heading", { level: 1, name: "Garantie/Kulanz" })).toBeInTheDocument();
  });

  it("shows one line and an action when the work order has no claims", async () => {
    givenCreate(vi.fn());
    render(pageTree());

    expect(screen.getByText(deWorkshop.warrantyClaimsPage.emptyText)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: deWorkshop.warrantyClaimsPage.emptyAction }));
    expect(await screen.findByRole("dialog", { name: D.title })).toBeInTheDocument();
    expect(screen.queryByText(deWorkshop.warranty.list.empty)).not.toBeInTheDocument();
    expect(screen.queryByText(deWorkshop.warrantyClaimsPage.selectOrCreate)).not.toBeInTheDocument();
  });

  it("uses no OEM jargon in the German warranty texts", () => {
    const texts = JSON.stringify({ page: deWorkshop.warrantyClaimsPage, warranty: deWorkshop.warranty });
    expect(texts).not.toMatch(/OEM/);
  });
});
