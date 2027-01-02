import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  claimFixture,
  fetchMock,
  jsonResponse,
  payloadOf,
  renderEditor,
  settle,
  toastMock,
  useEditorMocks,
  we,
  wt,
} from "./WarrantyClaimEditor.testUtils";

vi.mock("@/api/client", () => ({
  fetchWithAuth: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    message: vi.fn(),
    success: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));

const decided = {
  submittedAt: "2026-10-10T09:00:00.000Z",
  decisionDate: "2026-10-12",
};
const rejected = claimFixture({ ...decided, status: "REJECTED", decisionOutcome: "REJECTED" });
const approved = claimFixture({ ...decided, status: "APPROVED", decisionOutcome: "APPROVED" });

/** The calls on the claim itself; the payer panel reads the finance settings on the side. */
function claimCalls() {
  return fetchMock.mock.calls.filter((call) => String(call[0]).includes("/warranty-claims/"));
}

function requests() {
  return claimCalls().map((call) => ({
    url: String(call[0]),
    method: (call[1] as RequestInit | undefined)?.method,
  }));
}

describe("WarrantyClaimEditor: after the decision", () => {
  useEditorMocks();

  it("files a rejected warranty claim again as goodwill in two clicks", async () => {
    renderEditor(rejected);

    fireEvent.click(screen.getByRole("button", { name: we.refile }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByRole("combobox", { name: we.claimTypeAria })).toHaveTextContent(wt.KULANZ);
    fireEvent.click(within(dialog).getByRole("button", { name: we.refileConfirm }));

    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith(we.refiled));
    expect(requests()).toEqual([
      { url: "/api/workshop/orders/order-1/warranty-claims/claim-1/refile", method: "POST" },
    ]);
    expect(payloadOf(claimCalls()[0])).toEqual({ type: "KULANZ" });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("keeps the dialog open and says why when filing again is refused", async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ message: "Nur abgelehnte Anträge" }, 409));
    renderEditor(rejected);

    fireEvent.click(screen.getByRole("button", { name: we.refile }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: we.refileConfirm }));

    await waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("takes a decision back after the confirmation", async () => {
    renderEditor(approved);

    fireEvent.click(screen.getByRole("button", { name: we.revertDecision }));
    const dialog = await screen.findByRole("alertdialog");
    expect(requests()).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: we.revertDecision }));

    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith(we.reverted));
    expect(requests()).toEqual([
      { url: "/api/workshop/orders/order-1/warranty-claims/claim-1/revert-decision", method: "POST" },
    ]);
  });

  it("saves a pending note before it takes the decision back, and stops when that save fails", async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ message: "boom" }, 500));
    renderEditor(rejected);

    fireEvent.change(screen.getByLabelText(we.decisionNote), { target: { value: "Frist" } });
    fireEvent.click(screen.getByRole("button", { name: we.revertDecision }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: we.revertDecision }));

    await waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    await settle();
    expect(requests().map((request) => request.method)).toEqual(["PATCH"]);
  });

  it.each(["DRAFT", "SUBMITTED_EXTERNALLY", "CLOSED"] as const)(
    "offers neither step for a claim in status %s",
    (status) => {
      renderEditor(claimFixture({ status }));

      expect(screen.queryByRole("button", { name: we.refile })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: we.revertDecision })).not.toBeInTheDocument();
    },
  );

  it("offers to take an approval back, but not to file an approved claim again", () => {
    renderEditor(approved);

    expect(screen.getByRole("button", { name: we.revertDecision })).toBeEnabled();
    expect(screen.queryByRole("button", { name: we.refile })).not.toBeInTheDocument();
  });

  it("says that deleting a re-filed draft reopens the rejected claim", async () => {
    renderEditor(claimFixture({ refiledFromClaimId: "claim-0" }));

    fireEvent.click(screen.getByRole("button", { name: we.deleteDraft }));

    const dialog = await screen.findByRole("alertdialog", { name: we.deleteTitle });
    expect(dialog).toHaveTextContent(we.deleteRefiledDescription);
    expect(dialog).not.toHaveTextContent(we.deleteDescription);
  });

  it("links a claim and the claim filed again from it", () => {
    const old = claimFixture({ id: "claim-0", status: "CLOSED" });
    const copy = claimFixture({ id: "claim-1", type: "KULANZ", refiledFromClaimId: "claim-0" });
    renderEditor(copy, { claims: [old, copy] });

    expect(screen.getByRole("link", { name: /Neu eingereicht aus/ })).toHaveAttribute(
      "href",
      "/workshop/orders/order-1/garantie-kulanz?claim=claim-0",
    );
  });

  it("links a claim to the one filed again from it", () => {
    const old = claimFixture({ id: "claim-1", status: "CLOSED" });
    const copy = claimFixture({ id: "claim-2", type: "KULANZ", refiledFromClaimId: "claim-1" });
    renderEditor(old, { claims: [old, copy] });

    expect(screen.getByRole("link", { name: /Neu eingereicht als/ })).toHaveAttribute(
      "href",
      "/workshop/orders/order-1/garantie-kulanz?claim=claim-2",
    );
  });
});
