import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WarrantyClaim } from "@/api/types";
import { WarrantyClaimList } from "./WarrantyClaimList";
import {
  claimFixture,
  editorElement,
  fetchMock,
  payloadOf,
  renderEditor,
  serveBrandFields,
  settle,
  useEditorMocks,
  wd,
  wdiff,
  we,
} from "./WarrantyClaimEditor.testUtils";

vi.mock("@/api/client", () => ({ fetchWithAuth: vi.fn() }));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), message: vi.fn(), success: vi.fn(), loading: vi.fn(), dismiss: vi.fn() },
}));

const submitted: Partial<WarrantyClaim> = {
  status: "SUBMITTED_EXTERNALLY",
  submittedAt: "2026-10-10T09:00:00.000Z",
  claimedAmountNet: "1200.00",
  // Keeps the payer panel out: it has its own tests.
  lines: [],
};
const partly: Partial<WarrantyClaim> = {
  ...submitted,
  status: "APPROVED",
  decisionOutcome: "APPROVED",
  decisionDate: "2026-10-08",
  approvedAmountNet: "840.00",
};
const bearer = wdiff.bearer;

async function openApproval(overrides: Partial<WarrantyClaim> = {}) {
  renderEditor(claimFixture({ ...submitted, ...overrides }));
  fireEvent.click(screen.getByRole("button", { name: we.recordApproval }));
  const dialog = within(await screen.findByRole("dialog"));
  return {
    dialog,
    amount: dialog.getByLabelText(wdiff.promisedLabel),
    confirm: dialog.getByRole("button", { name: wd.approve }),
  };
}

/** An approved claim also reads the finance settings, so the saves are picked out. */
const saves = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");

const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });

describe("approval dialog: promised amount (AUT-4229)", () => {
  useEditorMocks();

  it("starts with the claimed amount and asks nothing more", async () => {
    const { dialog, amount, confirm } = await openApproval();

    expect(amount).toHaveValue("1.200,00");
    expect(dialog.queryByRole("group", { name: wdiff.bearerLabel })).not.toBeInTheDocument();
    expect(confirm).toBeEnabled();
  });

  it("shows the difference and records who bears it", async () => {
    const { dialog, amount, confirm } = await openApproval();

    type(amount, "840");
    expect(dialog.getByRole("status")).toHaveTextContent(/Differenz\s.*360,00/);
    expect(confirm).toBeDisabled();
    expect(confirm).toHaveAccessibleDescription(wdiff.bearerMissing);
    fireEvent.click(dialog.getByRole("radio", { name: bearer.INTERNAL }));
    fireEvent.click(confirm);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(payloadOf(fetchMock.mock.calls.at(-1))).toMatchObject({
      status: "APPROVED",
      approvedAmountNet: 840,
      differenceBearer: "INTERNAL",
    });
  });

  it.each([
    ["1.200,01", wdiff.issue.above.split("{{")[0].trim()],
    ["0", wdiff.issue.zero],
    ["", wdiff.issue.missing],
    ["abc", wdiff.issue.unreadable],
  ])("refuses the amount '%s' with a reason", async (text, reason) => {
    const { amount, confirm } = await openApproval();

    type(amount, text);

    expect(confirm).toBeDisabled();
    expect(confirm.getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByTestId("disabled-reason")).toHaveTextContent(reason);
  });

  it("keeps an amount that was already recorded", async () => {
    const { amount } = await openApproval({ approvedAmountNet: "840.00" });

    expect(amount).toHaveValue("840,00");
  });

  it("does not offer goodwill for the difference of a goodwill claim", async () => {
    const { dialog, amount } = await openApproval({ type: "KULANZ" });

    type(amount, "840");

    expect(dialog.getByRole("radio", { name: bearer.CUSTOMER })).toBeInTheDocument();
    expect(dialog.getByRole("radio", { name: bearer.INTERNAL })).toBeInTheDocument();
    expect(dialog.queryByRole("radio", { name: bearer.GOODWILL })).not.toBeInTheDocument();
  });

  it("is not held up by an amount left wrong in the editor's field", async () => {
    // A brand with claim fields has the amount in the editor before the decision, too.
    serveBrandFields({ fields: [{ key: "vin", required: false }], values: [], missing: [], warnings: [], brandId: 7 });
    renderEditor(claimFixture(submitted));
    type(screen.getByLabelText(wdiff.promisedLabel), "1300");
    fireEvent.click(screen.getByRole("button", { name: we.recordApproval }));
    const dialog = within(await screen.findByRole("dialog"));

    type(dialog.getByLabelText(wdiff.promisedLabel), "840");
    fireEvent.click(dialog.getByRole("radio", { name: bearer.CUSTOMER }));
    fireEvent.click(dialog.getByRole("button", { name: wd.approve }));

    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(payloadOf(saves()[0])).toMatchObject({ status: "APPROVED", approvedAmountNet: 840 });
  });

  it("asks for no amount on a rejection", async () => {
    renderEditor(claimFixture(submitted));
    fireEvent.click(screen.getByRole("button", { name: we.recordRejection }));

    const dialog = within(await screen.findByRole("dialog"));

    expect(dialog.queryByLabelText(wdiff.promisedLabel)).not.toBeInTheDocument();
  });
});

describe("partly approved claim (AUT-4229)", () => {
  useEditorMocks();

  it("names both amounts, the difference and the missing bearer", () => {
    renderEditor(claimFixture(partly));

    expect(screen.getByText("Teilweise genehmigt")).toBeInTheDocument();
    const difference = screen.getByTestId("claim-difference");
    expect(difference).toHaveTextContent(/840,00.*von.*1\.200,00/);
    expect(difference).toHaveTextContent(/360,00.*Träger offen/);
  });

  it("saves the bearer picked later", async () => {
    renderEditor(claimFixture(partly));

    fireEvent.click(screen.getByRole("radio", { name: bearer.CUSTOMER }));

    await waitFor(() => expect(saves()).toHaveLength(1), { timeout: 3000 });
    expect(payloadOf(saves()[0])).toEqual({ differenceBearer: "CUSTOMER" });
  });

  it("does not send an amount above the claimed one", async () => {
    renderEditor(claimFixture(partly));

    type(screen.getByLabelText(wdiff.promisedLabel), "1300");

    expect(screen.getByRole("alert")).toHaveTextContent(/Höchstens.*1\.200,00/);
    await new Promise((resolve) => setTimeout(resolve, 900));
    await settle();
    expect(saves()).toHaveLength(0);
  });

  it("stays approved without a hint when the whole amount was promised", () => {
    renderEditor(claimFixture({ ...partly, approvedAmountNet: "1200.00" }));

    expect(screen.queryByTestId("claim-difference")).not.toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(screen.getByLabelText(wdiff.promisedLabel)).toHaveValue("1200.00");
  });

  it("closes only once somebody bears the difference", async () => {
    renderEditor(claimFixture(partly));
    fireEvent.click(screen.getByRole("button", { name: we.closeClaim }));
    const confirm = within(await screen.findByRole("alertdialog")).getByRole("button", { name: we.closeClaim });

    expect(confirm).toBeDisabled();
    expect(confirm).toHaveAccessibleDescription(we.closeNeedsBearer);
  });

  it("can close once the bearer is known", async () => {
    renderEditor(claimFixture({ ...partly, differenceBearer: "CUSTOMER" }));
    fireEvent.click(screen.getByRole("button", { name: we.closeClaim }));
    const confirm = within(await screen.findByRole("alertdialog")).getByRole("button", { name: we.closeClaim });

    expect(confirm).toBeEnabled();
  });

  it("takes over an amount that an answer file changed while the editor is open", async () => {
    const full = claimFixture({ ...partly, approvedAmountNet: "1200.00" });
    const { rerender } = renderEditor(full);

    rerender(editorElement(claimFixture(partly)));

    await waitFor(() => expect(screen.getByLabelText(wdiff.promisedLabel)).toHaveValue("840.00"));
    expect(screen.getByRole("radio", { name: bearer.CUSTOMER })).toBeInTheDocument();
    await settle();
    expect(saves()).toHaveLength(0);
  });

  it("does not send the old amount with an edit that was waiting when the import arrived", async () => {
    const { rerender } = renderEditor(claimFixture(partly));

    type(screen.getByLabelText(we.decisionNote), "laut Datei");
    rerender(editorElement(claimFixture({ ...partly, approvedAmountNet: "700.00" })));

    await waitFor(() => expect(saves()).toHaveLength(1), { timeout: 3000 });
    expect(payloadOf(saves()[0])).toEqual({ decisionNote: "laut Datei" });
  });

  it("leaves a typed amount alone when its own save comes back", async () => {
    const { rerender } = renderEditor(claimFixture(partly));

    type(screen.getByLabelText(wdiff.promisedLabel), "1.100,5");
    await waitFor(() => expect(saves()).toHaveLength(1), { timeout: 3000 });
    await settle();
    rerender(editorElement(claimFixture({ ...partly, approvedAmountNet: "1100.50" })));
    await settle();

    expect(screen.getByLabelText(wdiff.promisedLabel)).toHaveValue("1.100,5");
  });

  it("shows the list row with both amounts, also after closing", () => {
    render(
      <WarrantyClaimList
        claims={[claimFixture({ ...partly, status: "CLOSED", differenceBearer: "GOODWILL" })]}
        activeClaimId={null}
        onSelect={vi.fn()}
      />,
    );

    const row = screen.getByRole("button");
    expect(row).toHaveTextContent(/840,00.*von.*1\.200,00/);
    expect(row).toHaveTextContent(`360,00`);
    expect(row).toHaveTextContent(bearer.GOODWILL);
    expect(row).toHaveTextContent("Teilweise genehmigt");
  });
});
