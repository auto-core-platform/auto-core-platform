import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  approvalRecorded,
  dismissEstimateApproval,
  interceptEstimate,
  proceedWithoutApproval,
  requestEstimate,
} from "./estimate-approval-logic";
import { getEstimateApprovalState } from "./estimate-approval-store";

const fetchEstimate = vi.hoisted(() => vi.fn());
vi.mock("@/api/workshop-estimates", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workshop-estimates")>()),
  fetchWorkshopOrderEstimate: fetchEstimate,
}));

const fetchOrder = vi.hoisted(() => vi.fn());
vi.mock("@/api/workshop/orders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workshop/orders")>()),
  fetchLatestWorkshopOrder: fetchOrder,
}));

const estimateWith = (...statuses: string[]) => ({
  estimate_number: "KV-2026-0004",
  versions: statuses.map((status) => ({
    id: `v-${status}`,
    version: 1,
    status,
  })),
});

describe("estimate approval logic", () => {
  beforeEach(() => {
    fetchEstimate.mockReset();
    fetchOrder.mockReset().mockResolvedValue({ approvalLimitCheck: null });
    dismissEstimateApproval();
  });

  it("asks before sending for a draft estimate and offers no recordable version", async () => {
    fetchEstimate.mockResolvedValue(estimateWith("DRAFT"));
    const resume = vi.fn();

    const shown = await interceptEstimate("order-draft", resume);

    expect(shown).toBe(true);
    expect(getEstimateApprovalState().prompt).toMatchObject({
      orderId: "order-draft",
      estimateNumber: "KV-2026-0004",
      status: "DRAFT",
      recordableVersion: null,
    });
    expect(resume).not.toHaveBeenCalled();
  });

  it("does not ask for an approved version or an order without an estimate", async () => {
    fetchEstimate.mockResolvedValueOnce(estimateWith("DRAFT", "APPROVED"));
    fetchEstimate.mockResolvedValueOnce(null);

    expect(await interceptEstimate("order-approved", vi.fn())).toBe(false);
    expect(await interceptEstimate("order-without", vi.fn())).toBe(false);
    expect(getEstimateApprovalState().prompt).toBeNull();
  });

  it("does not ask when the intake approval limit covers the order (AUT-3894)", async () => {
    fetchEstimate.mockResolvedValue(estimateWith("DRAFT"));
    fetchOrder.mockResolvedValue({ approvalLimitCheck: { covers_approval: true } });

    expect(await interceptEstimate("order-within-limit", vi.fn())).toBe(false);
    expect(fetchOrder).toHaveBeenCalledWith("order-within-limit");
    expect(getEstimateApprovalState().prompt).toBeNull();
  });

  it("lets a sent estimate be recorded, then repeats the step without a reason", async () => {
    fetchEstimate.mockResolvedValue(estimateWith("SENT"));
    const resume = vi.fn().mockResolvedValue(undefined);

    await interceptEstimate("order-sent", resume);
    expect(getEstimateApprovalState().prompt?.recordableVersion?.id).toBe(
      "v-SENT",
    );
    await approvalRecorded();

    expect(resume).toHaveBeenCalledWith();
    expect(getEstimateApprovalState().prompt).toBeNull();
  });

  it.each([
    ["an approved version", estimateWith("SENT", "APPROVED")],
    ["no estimate", null],
  ])("does not ask for %s", async (_label, estimate) => {
    fetchEstimate.mockResolvedValue(estimate);

    const shown = await interceptEstimate("order-ok", vi.fn());

    expect(shown).toBe(false);
    expect(getEstimateApprovalState().prompt).toBeNull();
  });

  it("repeats with the reason and does not ask again for that order", async () => {
    fetchEstimate.mockResolvedValue(estimateWith("DRAFT"));
    const resume = vi.fn().mockResolvedValue(undefined);

    await interceptEstimate("order-reason", resume);
    await proceedWithoutApproval("Kunde mündlich einverstanden");
    expect(resume).toHaveBeenCalledWith("Kunde mündlich einverstanden");
    expect(getEstimateApprovalState()).toMatchObject({
      prompt: null,
      busy: false,
    });

    expect(await interceptEstimate("order-reason", resume)).toBe(false);
  });

  it("cancelling drops the blocked step without repeating it", async () => {
    fetchEstimate.mockResolvedValue(estimateWith("DRAFT"));
    const resume = vi.fn();

    await interceptEstimate("order-cancel", resume);
    dismissEstimateApproval();

    expect(getEstimateApprovalState().prompt).toBeNull();
    expect(resume).not.toHaveBeenCalled();
  });

  it("shows the question for a server refusal with the number of the refusal when the estimate is not available", async () => {
    fetchEstimate.mockResolvedValue(null);

    await requestEstimate({
      orderId: "order-409",
      estimateNumber: "KV-2026-0004",
      resume: vi.fn(),
    });

    expect(getEstimateApprovalState().prompt).toMatchObject({
      estimateNumber: "KV-2026-0004",
      status: null,
    });
  });
});
