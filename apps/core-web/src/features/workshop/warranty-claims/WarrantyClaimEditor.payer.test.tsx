import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WorkshopOrder, WorkshopTask } from "@/api/types";
import deEnums from "../../../../../../locales/de/enums.json";
import { deWorkshop } from "@/test/de-workshop";
import {
  claimFixture,
  fetchMock,
  jsonResponse,
  payloadOf,
  renderEditor,
  tasks,
  toastMock,
  useEditorMocks,
} from "./WarrantyClaimEditor.testUtils";

vi.mock("@/api/client", () => ({
  fetchWithAuth: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), message: vi.fn(), success: vi.fn(), loading: vi.fn(), dismiss: vi.fn() },
}));

const billing = deWorkshop.warranty.billing;
const bearer = deEnums.costBearer;
const switchTo = (name: string) => billing.switchTo.replace("{{payer}}", name);

function mockApi(options: { split?: boolean; taskFails?: boolean } = {}) {
  fetchMock.mockImplementation(async (input) => {
    if (String(input).includes("/api/finance/settings")) {
      return jsonResponse({ split_invoicing_enabled: options.split ?? true });
    }
    // No price would change, so the payer is changed without a question (AUT-4749).
    if (String(input).includes("/price-change/preview")) {
      return jsonResponse({ state: "state-1", lines: [], unresolved: [] });
    }
    if (options.taskFails) return jsonResponse({ message: "Task is locked" }, 409);
    return jsonResponse({ id: "order-1", tasks: [] });
  });
}

const taskPatches = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");

const approved = () => claimFixture({ status: "APPROVED", decisionOutcome: "APPROVED" });

describe("WarrantyClaimEditor: who pays after the decision (AUT-4204)", () => {
  useEditorMocks();

  it("switches the claimed task to warranty with one click and links the claim", async () => {
    mockApi();
    renderEditor(approved());

    fireEvent.click(await screen.findByRole("button", { name: switchTo(bearer.WARRANTY) }));

    await waitFor(() => expect(taskPatches()).toHaveLength(1));
    expect(String(taskPatches()[0][0])).toContain("/orders/order-1/tasks/task-1");
    expect(payloadOf(taskPatches()[0])).toMatchObject({ costBearer: "WARRANTY", warrantyClaimId: "claim-1" });
    expect(toastMock.success).toHaveBeenCalled();
  });

  it("asks who pays after a rejection and keeps the customer without a write", async () => {
    mockApi();
    renderEditor(claimFixture({ status: "REJECTED", decisionOutcome: "REJECTED" }));

    expect(await screen.findByRole("heading", { name: billing.rejectedTitle })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: bearer.CUSTOMER })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: bearer.CUSTOMER }));
    expect(taskPatches()).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: bearer.INTERNAL }));
    await waitFor(() => expect(taskPatches()).toHaveLength(1));
    expect(payloadOf(taskPatches()[0])).toMatchObject({ costBearer: "INTERNAL" });
  });

  it("offers no switch once the lines are on an issued invoice", async () => {
    mockApi();
    renderEditor(approved(), {
      invoices: [{ id: "inv-1", status: "ISSUED", cost_bearer: "CUSTOMER" }] as WorkshopOrder["invoices"],
    });

    expect(await screen.findByText(billing.billed)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: switchTo(bearer.WARRANTY) })).not.toBeInTheDocument();
  });

  const customerIssued = [
    { id: "inv-c", status: "ISSUED", cost_bearer: "CUSTOMER" },
    { id: "inv-g", status: "DRAFT", cost_bearer: "GOODWILL" },
  ] as WorkshopOrder["invoices"];
  const invoicedReason = (name: string) => billing.payerInvoiced.replace("{{payer}}", name);
  const tasksWith = (taskBearer: string, lineBearer?: string) =>
    tasks.map((task) => ({
      ...task,
      cost_bearer: taskBearer,
      lineItems: task.lineItems?.map((line) =>
        line.id === "item-labor" && lineBearer ? { ...line, costBearer: lineBearer } : line,
      ),
    })) as WorkshopTask[];

  it("does not offer an already invoiced customer after a rejection", async () => {
    mockApi();
    renderEditor(claimFixture({ type: "KULANZ", status: "REJECTED", decisionOutcome: "REJECTED" }), {
      orderTasks: tasksWith("GOODWILL"),
      invoices: customerIssued,
    });

    expect(await screen.findByText(invoicedReason(bearer.CUSTOMER))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: bearer.CUSTOMER })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: bearer.INTERNAL })).toBeInTheDocument();
  });

  const firstRound = [
    { id: "inv-c", status: "ISSUED", cost_bearer: "CUSTOMER", billing_round: 0 },
  ] as WorkshopOrder["invoices"];

  it("offers the switch for a new line after a supplementary billing", async () => {
    mockApi();
    renderEditor(approved(), { invoices: firstRound, billing: { billing_round: 1, billedLineItemIds: [] } });

    expect(await screen.findByRole("button", { name: switchTo(bearer.WARRANTY) })).toBeInTheDocument();
    expect(screen.queryByText(billing.billed)).not.toBeInTheDocument();
  });

  it("offers no switch for a line that an earlier round billed", async () => {
    mockApi();
    renderEditor(approved(), {
      invoices: firstRound,
      billing: { billing_round: 1, billedLineItemIds: ["item-labor"] },
    });

    expect(await screen.findByText(billing.billed)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: switchTo(bearer.WARRANTY) })).not.toBeInTheDocument();
  });

  it("does not offer an already invoiced warranty payer on approval", async () => {
    mockApi();
    renderEditor(approved(), {
      invoices: [{ id: "inv-w", status: "ISSUED", cost_bearer: "WARRANTY" }] as WorkshopOrder["invoices"],
    });

    expect(await screen.findByText(invoicedReason(bearer.WARRANTY))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: switchTo(bearer.WARRANTY) })).not.toBeInTheDocument();
  });

  it("shows a reason instead of the button for a claimed line with its own payer", async () => {
    mockApi();
    renderEditor(approved(), { orderTasks: tasksWith("CUSTOMER", "CUSTOMER") });

    expect(await screen.findByText(billing.ownBearer)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: switchTo(bearer.WARRANTY) })).not.toBeInTheDocument();
  });

  it("marks only the real payer of a line with its own payer after a rejection", async () => {
    mockApi();
    renderEditor(claimFixture({ status: "REJECTED", decisionOutcome: "REJECTED" }), {
      orderTasks: tasksWith("CUSTOMER", "CUSTOMER"),
    });

    expect(await screen.findByRole("button", { name: bearer.CUSTOMER })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: bearer.INTERNAL })).not.toBeInTheDocument();
    expect(screen.getByText(billing.ownBearer)).toBeInTheDocument();
  });

  it("says that the customer pays while split invoicing is off", async () => {
    mockApi({ split: false });
    renderEditor(approved());

    expect(await screen.findByText(billing.splitOff)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: switchTo(bearer.WARRANTY) })).not.toBeInTheDocument();
  });

  it("shows the server's reason when the task cannot be changed", async () => {
    mockApi({ taskFails: true });
    renderEditor(approved());

    fireEvent.click(await screen.findByRole("button", { name: switchTo(bearer.WARRANTY) }));

    await waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    expect(toastMock.success).not.toHaveBeenCalled();
  });
});
