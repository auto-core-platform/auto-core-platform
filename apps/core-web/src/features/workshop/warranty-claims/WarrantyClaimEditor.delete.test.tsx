import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  claimFixture,
  fetchMock,
  jsonResponse,
  renderEditor,
  settle,
  toastMock,
  useEditorMocks,
  we,
} from "./WarrantyClaimEditor.testUtils";

vi.mock("@/api/client", () => ({ fetchWithAuth: vi.fn() }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), message: vi.fn(), loading: vi.fn(), dismiss: vi.fn() },
}));

const methods = () => fetchMock.mock.calls.map(([, init]) => init?.method);

async function openConfirmation() {
  fireEvent.click(screen.getByRole("button", { name: we.deleteDraft }));
  return screen.findByRole("alertdialog", { name: we.deleteTitle });
}

/** The confirm button carries the same label as the header button that opened the dialog. */
function confirmButton(dialog: HTMLElement) {
  return [...dialog.querySelectorAll("button")].find((button) => button.textContent === we.deleteDraft)!;
}

describe("WarrantyClaimEditor: delete a draft", () => {
  useEditorMocks();

  it("deletes only after the confirmation, once, and saves nothing into the deleted draft", async () => {
    fetchMock.mockImplementation(async () => new Response(null, { status: 204 }));
    const view = renderEditor(claimFixture());
    fireEvent.change(screen.getByLabelText(we.complaint), { target: { value: "Noch nicht gespeichert" } });

    const dialog = await openConfirmation();
    expect(fetchMock).not.toHaveBeenCalled();
    const confirm = confirmButton(dialog);
    await act(async () => {
      fireEvent.click(confirm);
      fireEvent.click(confirm);
    });
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith(we.draftDeleted));
    view.unmount();
    await settle();

    expect(methods()).toEqual(["DELETE"]);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/orders/order-1/warranty-claims/claim-1");
  });

  it("deletes nothing when the confirmation is cancelled", async () => {
    renderEditor(claimFixture());

    await openConfirmation();
    fireEvent.click(screen.getByRole("button", { name: we.cancel }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a refused delete and keeps the pending edits", async () => {
    fetchMock.mockImplementation(async (_input, init) =>
      init?.method === "DELETE"
        ? jsonResponse({ message: "In use" }, 409)
        : jsonResponse(claimFixture({ complaint: "Neu" })),
    );
    renderEditor(claimFixture());
    fireEvent.change(screen.getByLabelText(we.complaint), { target: { value: "Neu" } });

    const dialog = await openConfirmation();
    fireEvent.click(confirmButton(dialog));

    await waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    await waitFor(() => expect(methods()).toEqual(["DELETE", "PATCH"]), { timeout: 3000 });
  });

  it("offers no delete once the claim was submitted", () => {
    renderEditor(claimFixture({ status: "SUBMITTED_EXTERNALLY", submittedAt: "2026-10-11T08:00:00.000Z" }));

    expect(screen.queryByRole("button", { name: we.deleteDraft })).not.toBeInTheDocument();
  });
});
