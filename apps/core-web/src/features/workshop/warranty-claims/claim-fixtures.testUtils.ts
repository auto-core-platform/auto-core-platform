import type { WarrantyClaim } from "@/api/types";

export function claimFixture(overrides: Partial<WarrantyClaim> = {}): WarrantyClaim {
  return {
    id: "claim-1",
    workshopOrderId: "order-1",
    type: "GARANTIE",
    status: "DRAFT",
    complaint: "Kupplung rutscht",
    causeCorrection: null,
    claimedAmountNet: "250.00",
    linesNetAmount: "250.00",
    data: {},
    causingPartLineItemId: null,
    mainLabourLineItemId: null,
    approvedAmountNet: null,
    differenceBearer: null,
    externalReference: null,
    decisionDate: null,
    decisionNote: null,
    submitByDate: null,
    followUpDate: null,
    decisionOutcome: null,
    submittedAt: null,
    closedAt: null,
    createdAt: "2026-10-10T08:00:00.000Z",
    updatedAt: "2026-10-10T08:00:00.000Z",
    pdfGenerationError: null,
    refiledFromClaimId: null,
    lines: [
      {
        id: "wcl-1",
        workshopTaskLineItemId: "item-labor",
        lineType: "LABOR",
        itemNo: "LAB-1",
        description: "Kupplung entlüften",
        quantity: "2.500",
        unitPrice: "100.00",
        netAmount: "250.00",
      },
    ],
    ...overrides,
  };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function bodyOf(call: unknown[] | undefined): Record<string, unknown> {
  const init = (call?.[1] ?? {}) as { body?: unknown };
  return init.body ? JSON.parse(String(init.body)) : {};
}

/** What a save changes. The values it started from (AUT-4236) are read with `baseOf`. */
export function payloadOf(call: unknown[] | undefined): Record<string, unknown> {
  const payload = bodyOf(call);
  delete payload.base;
  return payload;
}

export function baseOf(call: unknown[] | undefined): unknown {
  return bodyOf(call).base;
}
