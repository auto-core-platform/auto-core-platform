import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WarrantyClaim } from "@/api/types";
import { i18n } from "@/lib/i18n";
import { deCommon } from "@/test/de-common";
import { deWorkshop } from "@/test/de-workshop";
import {
  baseOf,
  claimFixture,
  fetchMock,
  jsonResponse,
  payloadOf,
  renderEditor,
  settle,
  toastMock,
  useEditorMocks,
  we,
  wd,
} from "./WarrantyClaimEditor.testUtils";

vi.mock("@/api/client", () => ({ fetchWithAuth: vi.fn() }));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), message: vi.fn(), success: vi.fn(), loading: vi.fn(), dismiss: vi.fn() },
}));

const ws = deWorkshop.warranty.stale;
const conflict = deWorkshop.orderDetail.conflict;
const saveFailed = deCommon.documentSave.error;

const refusal = () => jsonResponse({ code: "WARRANTY_CLAIM_STALE", message: "stale" }, 409);

const patches = () =>
  fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "PATCH");

/** The first save is refused; a reload answers `stored`, later saves answer it with the sent values. */
function refuseFirstSave(stored: Partial<WarrantyClaim>) {
  let refused = false;
  fetchMock.mockImplementation(async (input, init) => {
    if (init?.method !== "PATCH") return jsonResponse(claimFixture(stored));
    if (!refused) {
      refused = true;
      return refusal();
    }
    return jsonResponse(claimFixture({ ...stored, ...payloadOf([input, init]) }));
  });
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

async function typeAndBeRefused(value = "Mein Text") {
  type(we.complaint, value);
  await screen.findByText(ws.title, undefined, { timeout: 2000 });
}

const reload = () => fireEvent.click(screen.getByRole("button", { name: ws.reload }));

describe("WarrantyClaimEditor: saved by someone else (AUT-4236)", () => {
  useEditorMocks();

  it("sends the value each change started from, and the answered one with the next save", async () => {
    renderEditor(claimFixture());

    type(we.complaint, "Neu");
    await waitFor(() => expect(patches()).toHaveLength(1), { timeout: 2000 });
    expect(baseOf(patches()[0])).toEqual({ status: "DRAFT", complaint: "Kupplung rutscht" });

    await settle();
    type(we.complaint, "Noch neuer");
    await waitFor(() => expect(patches()).toHaveLength(2), { timeout: 2000 });
    expect(baseOf(patches()[1])).toEqual({ status: "DRAFT", complaint: "Neu" });
  });

  it("keeps the own text, says so without a toast and sends nothing more", async () => {
    refuseFirstSave({ complaint: "Fremder Text" });
    renderEditor(claimFixture());

    await typeAndBeRefused();
    expect(screen.getByLabelText(we.complaint)).toHaveValue("Mein Text");
    expect(screen.getByRole("alert")).toHaveTextContent(ws.kept);
    type(we.complaint, "Mein Text, weiter");
    await new Promise((resolve) => setTimeout(resolve, 900));

    expect(patches()).toHaveLength(1);
    expect(toastMock.error).not.toHaveBeenCalled();
    expect(screen.getByLabelText(we.complaint)).toHaveValue("Mein Text, weiter");
  });

  it("shows both texts on reload and saves the own one over the reloaded one when chosen", async () => {
    refuseFirstSave({ complaint: "Fremder Text" });
    renderEditor(claimFixture());
    await typeAndBeRefused();

    reload();
    const theirs = await screen.findByTestId("claim-conflict-complaint-theirs");
    expect(theirs).toHaveTextContent("Fremder Text");
    expect(screen.getByTestId("claim-conflict-complaint-mine")).toHaveTextContent("Mein Text");
    fireEvent.click(screen.getByRole("button", { name: conflict.saveMine }));

    await waitFor(() => expect(patches()).toHaveLength(2), { timeout: 2000 });
    expect(payloadOf(patches()[1])).toEqual({ complaint: "Mein Text" });
    expect(baseOf(patches()[1])).toEqual({ status: "DRAFT", complaint: "Fremder Text" });
    expect(screen.queryByText(ws.title)).not.toBeInTheDocument();
    expect(screen.getByLabelText(we.complaint)).toHaveValue("Mein Text");
    await waitFor(() => expect(screen.queryAllByText(saveFailed)).toHaveLength(0));
  });

  it("asks about a follow-up day somebody else set first (AUT-4231)", async () => {
    refuseFirstSave({ followUpDate: "2031-04-01" });
    renderEditor(claimFixture());
    const followUp = deWorkshop.warrantyOverview.columns.followUp;
    type(followUp, "05.03.2031");
    await screen.findByText(ws.title, undefined, { timeout: 2000 });

    reload();
    expect(await screen.findByTestId("claim-conflict-followUpDate-theirs")).toHaveTextContent("01.04.2031");
    expect(screen.getByTestId("claim-conflict-followUpDate-mine")).toHaveTextContent("05.03.2031");
    fireEvent.click(screen.getByRole("button", { name: conflict.saveMine }));

    await waitFor(() => expect(patches()).toHaveLength(2), { timeout: 2000 });
    expect(baseOf(patches()[1])).toEqual({ status: "DRAFT", followUpDate: "2031-04-01" });
  });

  it("takes the reloaded text when the own one is dropped", async () => {
    refuseFirstSave({ complaint: "Fremder Text" });
    renderEditor(claimFixture());
    await typeAndBeRefused();
    expect(screen.getAllByText(saveFailed).length).toBeGreaterThan(0);

    reload();
    await screen.findByTestId("claim-conflict-complaint-theirs");
    fireEvent.click(screen.getByRole("button", { name: conflict.keepTheirs }));
    await waitFor(() => expect(screen.queryAllByText(saveFailed)).toHaveLength(0));

    await waitFor(() => expect(screen.getByLabelText(we.complaint)).toHaveValue("Fremder Text"));
    await settle();
    expect(patches()).toHaveLength(1);
    expect(screen.queryByText(ws.title)).not.toBeInTheDocument();
  });

  it("keeps the choice open after going back to the form", async () => {
    refuseFirstSave({ complaint: "Fremder Text" });
    renderEditor(claimFixture());
    await typeAndBeRefused();

    reload();
    await screen.findByTestId("claim-conflict-complaint-theirs");
    fireEvent.click(screen.getByRole("button", { name: ws.back }));
    await settle();
    reload();

    expect(await screen.findByTestId("claim-conflict-complaint-theirs")).toHaveTextContent("Fremder Text");
    expect(patches()).toHaveLength(1);
  });

  it("saves at once on reload when nobody wrote over the own field", async () => {
    refuseFirstSave({ causeCorrection: "Fremde Ursache" });
    renderEditor(claimFixture());
    await typeAndBeRefused();

    reload();

    await waitFor(() => expect(patches()).toHaveLength(2), { timeout: 2000 });
    expect(payloadOf(patches()[1])).toEqual({ complaint: "Mein Text" });
    expect(screen.getByLabelText(we.cause)).toHaveValue("Fremde Ursache");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("offers only to drop the own text once the claim is submitted, and shows it for copying", async () => {
    refuseFirstSave({ status: "SUBMITTED_EXTERNALLY", complaint: "Fremder Text" });
    renderEditor(claimFixture());
    await typeAndBeRefused();

    reload();

    expect(await screen.findByTestId("claim-conflict-complaint-mine")).toHaveTextContent("Mein Text");
    expect(screen.queryByRole("button", { name: conflict.saveMine })).not.toBeInTheDocument();
  });

  it("keeps the own text when the editor is mounted anew, as after another person's status change", async () => {
    refuseFirstSave({ status: "SUBMITTED_EXTERNALLY" });
    const first = renderEditor(claimFixture());
    await typeAndBeRefused();
    first.unmount();

    renderEditor(claimFixture({ status: "SUBMITTED_EXTERNALLY", submittedAt: "2026-10-10T09:00:00.000Z" }));

    expect(screen.getByLabelText(we.complaint)).toHaveValue("Mein Text");
    expect(screen.getByText(ws.title)).toBeInTheDocument();
    await settle();
    expect(patches()).toHaveLength(1);
  });

  it("does not change the status while the own text is not saved", async () => {
    refuseFirstSave({ complaint: "Fremder Text" });
    renderEditor(claimFixture());
    await typeAndBeRefused();

    fireEvent.click(screen.getByRole("button", { name: we.markSubmitted }));
    await settle();

    expect(patches()).toHaveLength(1);
    expect(toastMock.error).toHaveBeenCalledWith(i18n.t("errors:codes.WARRANTY_CLAIM_STALE"));
  });

  it("keeps what a refused status dialog asked for in the form", async () => {
    refuseFirstSave({ status: "SUBMITTED_EXTERNALLY" });
    renderEditor(claimFixture({ status: "SUBMITTED_EXTERNALLY" }));

    fireEvent.click(screen.getByRole("button", { name: we.recordRejection }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(wd.note), { target: { value: "Abgelehnt: Verschleiß" } });
    fireEvent.click(within(dialog).getByRole("button", { name: wd.reject }));

    await screen.findByText(ws.title);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByLabelText(we.decisionNote)).toHaveValue("Abgelehnt: Verschleiß");
  });

  it("does not write the old value back when reload is pressed while a save is still waiting", async () => {
    refuseFirstSave({ causeCorrection: "Fremde Ursache" });
    renderEditor(claimFixture());
    await typeAndBeRefused();

    type(we.complaint, "Mein Text!");
    reload();
    await new Promise((resolve) => setTimeout(resolve, 1000));

    expect(patches().slice(1).map((call) => payloadOf(call))).toEqual([{ complaint: "Mein Text!" }]);
    expect(screen.getByLabelText(we.cause)).toHaveValue("Fremde Ursache");
  });

  it("does not refuse the own next edit after a save whose answer was lost", async () => {
    let stored = "Kupplung rutscht";
    let lost = true;
    fetchMock.mockImplementation(async (input, init) => {
      if (init?.method !== "PATCH") return jsonResponse(claimFixture({ complaint: stored }));
      stored = String(payloadOf([input, init]).complaint);
      if (lost) {
        lost = false;
        throw new TypeError("Failed to fetch");
      }
      return jsonResponse(claimFixture({ complaint: stored }));
    });
    renderEditor(claimFixture());

    type(we.complaint, "AB");
    await waitFor(() => expect(toastMock.error).toHaveBeenCalled(), { timeout: 2000 });
    type(we.complaint, "ABC");
    await waitFor(() => expect(patches()).toHaveLength(2), { timeout: 2000 });

    expect(baseOf(patches()[1])).toMatchObject({ complaint: "AB" });
  });

  it("keeps what was typed here when an earlier editor's save is refused late", async () => {
    let answer!: (response: Response) => void;
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => (answer = resolve)));
    const first = renderEditor(claimFixture());
    type(we.complaint, "Von vorher");
    first.unmount();
    await waitFor(() => expect(patches()).toHaveLength(1));
    renderEditor(claimFixture());
    type(we.cause, "Neu getippt");

    answer(refusal());

    await screen.findByText(ws.title);
    expect(screen.getByLabelText(we.cause)).toHaveValue("Neu getippt");
    expect(screen.getByLabelText(we.complaint)).toHaveValue("Von vorher");
  });

  it("saves the still editable entries and drops only the locked ones", async () => {
    refuseFirstSave({ status: "SUBMITTED_EXTERNALLY", complaint: "Fremder Text", decisionNote: "Fremde Notiz" });
    renderEditor(claimFixture());
    type(we.decisionNote, "Meine Notiz");
    await typeAndBeRefused();

    reload();
    await screen.findByTestId("claim-conflict-decisionNote-mine");
    expect(screen.getByTestId("claim-conflict-complaint")).toHaveTextContent(ws.locked);
    expect(screen.getByTestId("claim-conflict-decisionNote")).not.toHaveTextContent(ws.locked);
    fireEvent.click(screen.getByRole("button", { name: conflict.saveMine }));

    await waitFor(() => expect(patches()).toHaveLength(2), { timeout: 2000 });
    expect(payloadOf(patches()[1])).toEqual({ decisionNote: "Meine Notiz" });
    expect(screen.getByLabelText(we.complaint)).toHaveValue("Fremder Text");
  });

  it("sends what a status change is decided on, so that an unseen text refuses it", async () => {
    renderEditor(claimFixture());

    fireEvent.click(screen.getByRole("button", { name: we.markSubmitted }));

    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(baseOf(patches()[0])).toMatchObject({
      status: "DRAFT",
      complaint: "Kupplung rutscht",
      claimedAmountNet: 250,
      lineItemIds: ["item-labor"],
    });
  });

  it("does not list the same amount typed in German notation", async () => {
    refuseFirstSave({ complaint: "Fremder Text", claimedAmountNet: "1250.50" });
    renderEditor(claimFixture());
    type(we.amountLabel, "1.250,50");
    await typeAndBeRefused();

    reload();

    await screen.findByTestId("claim-conflict-complaint-theirs");
    expect(screen.queryByTestId("claim-conflict-claimedAmount-theirs")).not.toBeInTheDocument();
  });

  it("stays refused and reports it when the reload fails", async () => {
    refuseFirstSave({});
    renderEditor(claimFixture());
    await typeAndBeRefused();
    fetchMock.mockResolvedValue(jsonResponse({}, 500));

    reload();

    await waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    expect(screen.getByLabelText(we.complaint)).toHaveValue("Mein Text");
    expect(screen.getByText(ws.title)).toBeInTheDocument();
  });

  const decidedOn = "2026-10-12";
  const submitted = { status: "SUBMITTED_EXTERNALLY", decisionDate: decidedOn } as const;

  /** Records a decision that is refused because somebody else decided first, then reloads. */
  async function decideTooLate(button: string, confirm: string, theirs: Partial<WarrantyClaim>, note?: string) {
    refuseFirstSave({ decisionDate: decidedOn, ...theirs });
    renderEditor(claimFixture(submitted));
    fireEvent.click(screen.getByRole("button", { name: button }));
    const dialog = await screen.findByRole("dialog");
    if (note) fireEvent.change(within(dialog).getByLabelText(wd.note), { target: { value: note } });
    fireEvent.click(within(dialog).getByRole("button", { name: confirm }));
    await screen.findByText(ws.title);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    reload();
    return screen.findByRole("alertdialog");
  }

  it("asks before a refused rejection's note goes onto the claim somebody else approved", async () => {
    const choice = await decideTooLate(
      we.recordRejection,
      wd.reject,
      { status: "APPROVED" },
      "Abgelehnt: Verschleiß",
    );

    expect(within(choice).getByTestId("claim-conflict-status")).toHaveTextContent(ws.newStatus);
    expect(within(choice).getByTestId("claim-conflict-decisionNote-mine")).toHaveTextContent("Abgelehnt: Verschleiß");
    await settle();
    expect(patches()).toHaveLength(1);

    fireEvent.click(within(choice).getByRole("button", { name: conflict.keepTheirs }));
    await settle();
    expect(patches()).toHaveLength(1);
    expect(screen.getByLabelText(we.decisionNote)).toHaveValue("");
  });

  it("never sends a refused approval's amount to the claim somebody else rejected", async () => {
    const choice = await decideTooLate(
      we.recordApproval,
      wd.approve,
      { status: "REJECTED" },
      "Genehmigt",
    );

    expect(within(choice).getByTestId("claim-conflict-approvedAmount")).toHaveTextContent(ws.locked);
    await settle();
    expect(patches()).toHaveLength(1);

    fireEvent.click(within(choice).getByRole("button", { name: conflict.saveMine }));
    await waitFor(() => expect(patches()).toHaveLength(2), { timeout: 2000 });
    expect(payloadOf(patches()[1])).toEqual({ decisionNote: "Genehmigt" });
    await waitFor(() => expect(screen.queryAllByText(saveFailed)).toHaveLength(0));
  });

  it("asks about a refused decision's entries although the status stayed", async () => {
    const choice = await decideTooLate(
      we.recordRejection,
      wd.reject,
      { status: "SUBMITTED_EXTERNALLY", externalReference: "OEM-7" },
      "Abgelehnt: Verschleiß",
    );

    expect(within(choice).queryByTestId("claim-conflict-status")).not.toBeInTheDocument();
    expect(within(choice).getByTestId("claim-conflict-decisionNote-mine")).toHaveTextContent("Abgelehnt: Verschleiß");
    await settle();
    expect(patches()).toHaveLength(1);
  });
});
