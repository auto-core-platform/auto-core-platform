import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchWithAuth } from "./client";
import {
  useCreateDraftInvoice,
  useDiscardDraftInvoice,
  useIssueInvoice,
  useRegenerateDraftInvoice,
} from "./invoices";
import { invoiceKeys } from "./sales";
import {
  WARRANTY_CLAIM_PDF_TIMEOUT_MS,
  WARRANTY_CLAIM_SAVE_TIMEOUT_MS,
  createWarrantyClaim,
  deleteWarrantyClaim,
  downloadWarrantyClaimPdf,
  fetchWarrantyClaims,
  updateWarrantyClaim,
  useCreateWarrantyClaim,
  useUpdateWarrantyClaim,
  useWarrantyClaim,
  useWarrantyClaims,
  warrantyClaimKeys,
} from "./warranty-claims";
import type { WarrantyClaim } from "./types";

vi.mock("./client", () => ({
  fetchWithAuth: vi.fn(),
}));

const fetchMock = vi.mocked(fetchWithAuth);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function claimFixture(overrides: Partial<WarrantyClaim> = {}): WarrantyClaim {
  return {
    id: "claim-1",
    workshopOrderId: "order-1",
    type: "GARANTIE",
    status: "DRAFT",
    complaint: null,
    causeCorrection: null,
    claimedAmountNet: null,
    linesNetAmount: "0.00",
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
    pdfGenerationError: null,
    refiledFromClaimId: null,
    createdAt: "2026-10-10T08:00:00.000Z",
    updatedAt: "2026-10-10T08:00:00.000Z",
    lines: [],
    ...overrides,
  };
}

function createWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

function createQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

afterEach(() => {
  fetchMock.mockReset();
});

describe("warranty claim API", () => {
  it("lists the claims of one order, with the status filter when one is given", async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ data: [], meta: { total: 0 } }));

    await fetchWarrantyClaims("order-1", "SUBMITTED_EXTERNALLY");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/workshop/orders/order-1/warranty-claims?status=SUBMITTED_EXTERNALLY",
    );

    await fetchWarrantyClaims("order-1");
    expect(fetchMock).toHaveBeenLastCalledWith("/api/workshop/orders/order-1/warranty-claims");
  });

  it("sends the create with its idempotency key and deletes with DELETE", async () => {
    fetchMock.mockImplementationOnce(async () => jsonResponse(claimFixture(), 201));
    await createWarrantyClaim("order-1", { type: "GARANTIE" }, "key-1");
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ "Idempotency-Key": "key-1" });

    fetchMock.mockImplementationOnce(async () => new Response(null, { status: 204 }));
    await deleteWarrantyClaim("order-1", "claim-1");
    expect(fetchMock.mock.calls[1]).toEqual([
      "/api/workshop/orders/order-1/warranty-claims/claim-1",
      expect.objectContaining({ method: "DELETE" }),
    ]);
  });

  it("translates 403 refusal without leaking raw backend message", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ message: "Garantie/Kulanz claims are restricted to owners, admins and workshop advisors." }, 403),
    );

    await expect(fetchWarrantyClaims("order-1")).rejects.toThrow(
      "Sie haben keine Berechtigung für diese Aktion.",
    );
  });

  it("translates 400 validation errors without leaking raw backend message", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ message: ["type must be a valid enum value", "complaint is too long"] }, 400),
    );

    await expect(fetchWarrantyClaims("order-1")).rejects.toThrow(
      "Die Anfrage konnte nicht verarbeitet werden.",
    );
  });

  it("creates a claim and seeds its detail cache", async () => {
    const created = claimFixture({ id: "claim-new" });
    fetchMock.mockResolvedValue(jsonResponse(created, 201));
    const queryClient = createQueryClient();

    const { result } = renderHook(() => useCreateWarrantyClaim(), {
      wrapper: createWrapper(queryClient),
    });
    await result.current.mutateAsync({ orderId: "order-1", payload: { type: "GARANTIE" } });

    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/workshop/orders/order-1/warranty-claims",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ type: "GARANTIE" }) }),
    );
    expect(queryClient.getQueryData(warrantyClaimKeys.detail("order-1", "claim-new"))).toEqual(created);
  });

  it("gives up on a create that does not answer, and says it may have been created", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementation(() => new Promise<Response>(() => undefined));

      const outcome = createWarrantyClaim("order-1", { type: "GARANTIE" }).catch(
        (error: unknown) => error,
      );
      await vi.advanceTimersByTimeAsync(WARRANTY_CLAIM_SAVE_TIMEOUT_MS);

      const error = await outcome;
      expect((error as DOMException).name).toBe("TimeoutError");
      expect((error as DOMException).message).toMatch(/may still have been created/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads the list again after a create fails, because the server may have applied it", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: "Refused" }, 500));
    const queryClient = createQueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHook(() => useCreateWarrantyClaim(), {
      wrapper: createWrapper(queryClient),
    });
    await expect(
      result.current.mutateAsync({ orderId: "order-1", payload: { type: "GARANTIE" } }),
    ).rejects.toThrow();

    expect(invalidate).toHaveBeenCalledWith({ queryKey: warrantyClaimKeys.lists("order-1") });
  });

  it("shows the new draft in the cached list at once, so it can be selected", async () => {
    const created = claimFixture({ id: "claim-new", status: "DRAFT" });
    fetchMock.mockResolvedValue(jsonResponse(created, 201));
    const queryClient = createQueryClient();
    queryClient.setQueryData(warrantyClaimKeys.list("order-1"), { data: [], meta: { total: 0 } });

    const { result } = renderHook(() => useCreateWarrantyClaim(), {
      wrapper: createWrapper(queryClient),
    });
    await result.current.mutateAsync({ orderId: "order-1", payload: { type: "GARANTIE" } });

    expect(queryClient.getQueryData(warrantyClaimKeys.list("order-1"))).toEqual({
      data: [created],
      meta: { total: 1 },
    });
  });

  it("adds the new draft at the end of the lists it belongs to, and leaves other lists alone", async () => {
    const existing = claimFixture({ id: "claim-old", status: "APPROVED" });
    const created = claimFixture({ id: "claim-new", status: "DRAFT" });
    fetchMock.mockResolvedValue(jsonResponse(created, 201));
    const queryClient = createQueryClient();
    queryClient.setQueryData(warrantyClaimKeys.list("order-1"), { data: [existing], meta: { total: 1 } });
    queryClient.setQueryData(warrantyClaimKeys.list("order-1", "APPROVED"), {
      data: [existing],
      meta: { total: 1 },
    });
    queryClient.setQueryData(warrantyClaimKeys.list("order-2"), { data: [], meta: { total: 0 } });

    const { result } = renderHook(() => useCreateWarrantyClaim(), {
      wrapper: createWrapper(queryClient),
    });
    await result.current.mutateAsync({ orderId: "order-1", payload: { type: "GARANTIE" } });

    expect(queryClient.getQueryData(warrantyClaimKeys.list("order-1"))).toEqual({
      data: [existing, created],
      meta: { total: 2 },
    });
    expect(queryClient.getQueryData(warrantyClaimKeys.list("order-1", "APPROVED"))).toEqual({
      data: [existing],
      meta: { total: 1 },
    });
    expect(queryClient.getQueryData(warrantyClaimKeys.list("order-2"))).toEqual({
      data: [],
      meta: { total: 0 },
    });
  });

  it("does not add a claim that a cached list already holds", async () => {
    const created = claimFixture({ id: "claim-new", status: "DRAFT" });
    fetchMock.mockResolvedValue(jsonResponse(created, 201));
    const queryClient = createQueryClient();
    queryClient.setQueryData(warrantyClaimKeys.list("order-1"), { data: [created], meta: { total: 1 } });

    const { result } = renderHook(() => useCreateWarrantyClaim(), {
      wrapper: createWrapper(queryClient),
    });
    await result.current.mutateAsync({ orderId: "order-1", payload: { type: "GARANTIE" } });

    expect(queryClient.getQueryData(warrantyClaimKeys.list("order-1"))).toEqual({
      data: [created],
      meta: { total: 1 },
    });
  });

  it("resolves the create without waiting for a list read that never answers", async () => {
    const created = claimFixture({ id: "claim-new" });
    fetchMock.mockImplementation(async (_input, init) => {
      if (init?.method === "POST") return jsonResponse(created, 201);
      return new Promise<Response>(() => undefined);
    });
    const queryClient = createQueryClient();

    const { result } = renderHook(
      () => ({ create: useCreateWarrantyClaim(), lists: useWarrantyClaims("order-1") }),
      { wrapper: createWrapper(queryClient) },
    );
    await expect(
      result.current.create.mutateAsync({ orderId: "order-1", payload: { type: "GARANTIE" } }),
    ).resolves.toEqual(created);
  });

  it("sends only the patch it is given and stores the saved claim", async () => {
    const saved = claimFixture({ complaint: "Geräusch", claimedAmountNet: "120.00" });
    fetchMock.mockResolvedValue(jsonResponse(saved));
    const queryClient = createQueryClient();

    const { result } = renderHook(() => useUpdateWarrantyClaim(), {
      wrapper: createWrapper(queryClient),
    });
    await result.current.mutateAsync({
      orderId: "order-1",
      claimId: "claim-1",
      payload: { complaint: "Geräusch", claimedAmountNet: 120 },
    });

    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/workshop/orders/order-1/warranty-claims/claim-1",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ complaint: "Geräusch", claimedAmountNet: 120 }),
      }),
    );
    expect(queryClient.getQueryData(warrantyClaimKeys.detail("order-1", "claim-1"))).toEqual(saved);
  });

  it("loads the list and a single claim through their query keys", async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/warranty-claims")) return jsonResponse({ data: [claimFixture()], meta: { total: 1 } });
      return jsonResponse(claimFixture());
    });
    const queryClient = createQueryClient();
    const wrapper = createWrapper(queryClient);

    const list = renderHook(() => useWarrantyClaims("order-1"), { wrapper });
    await waitFor(() => expect(list.result.current.isSuccess).toBe(true));
    expect(list.result.current.data?.meta.total).toBe(1);

    const detail = renderHook(() => useWarrantyClaim("order-1", "claim-1"), { wrapper });
    await waitFor(() => expect(detail.result.current.isSuccess).toBe(true));
    expect(detail.result.current.data?.id).toBe("claim-1");
  });

  it("does not query a claim until one is selected", () => {
    const { result } = renderHook(() => useWarrantyClaim("order-1", null), {
      wrapper: createWrapper(createQueryClient()),
    });
    expect(result.current.fetchStatus).toBe("idle");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("gives up on a save that does not answer, so the editor is never left waiting", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementation(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            const signal = init?.signal;
            signal?.addEventListener("abort", () => reject(signal.reason));
          }),
      );

      const outcome = updateWarrantyClaim("order-1", "claim-1", { complaint: "Kupplung" }).catch(
        (error: unknown) => error,
      );
      await vi.advanceTimersByTimeAsync(WARRANTY_CLAIM_SAVE_TIMEOUT_MS);

      const error = await outcome;
      expect(error).toBeInstanceOf(DOMException);
      expect((error as DOMException).name).toBe("TimeoutError");
      expect((error as DOMException).message).toMatch(/may still have been saved/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives up on a save that stalls before the request is sent, such as a token lookup", async () => {
    vi.useFakeTimers();
    try {
      // Ignores the abort signal, as a token lookup does: only the race can end this call.
      fetchMock.mockImplementation(() => new Promise<Response>(() => undefined));

      const outcome = updateWarrantyClaim("order-1", "claim-1", { complaint: "Kupplung" }).catch(
        (error: unknown) => error,
      );
      await vi.advanceTimersByTimeAsync(WARRANTY_CLAIM_SAVE_TIMEOUT_MS);

      const error = await outcome;
      expect((error as DOMException).name).toBe("TimeoutError");
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears its timer once a save is answered", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify({ id: "claim-1" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

      await updateWarrantyClaim("order-1", "claim-1", { complaint: "Kupplung" });

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops printing when the claim reports a PDF generation error", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementation(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url.endsWith("/pdf") && method === "POST") {
          return jsonResponse({ message: "PDF generation enqueued", enqueued: true }, 201);
        }
        if (url.includes("/warranty-claims/claim-1") && !url.endsWith("/pdf")) {
          return jsonResponse(
            claimFixture({
              pdfGenerationError:
                "The workshop order has no legal entity for the document header.",
            }),
          );
        }
        return new Promise<Response>(() => undefined);
      });

      const outcome = downloadWarrantyClaimPdf("order-1", "claim-1").catch(
        (error: unknown) => error,
      );
      await vi.advanceTimersByTimeAsync(100);

      const error = await outcome;
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(
        "The workshop order has no legal entity for the document header.",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives up on a PDF that does not come back, so Print cannot stay busy", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementation(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            const signal = init?.signal;
            signal?.addEventListener("abort", () => reject(signal.reason));
          }),
      );

      const outcome = downloadWarrantyClaimPdf("order-1", "claim-1").catch(
        (error: unknown) => error,
      );
      await vi.advanceTimersByTimeAsync(WARRANTY_CLAIM_PDF_TIMEOUT_MS);

      const error = await outcome;
      expect((error as DOMException).name).toBe("TimeoutError");
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads the claim and the list again after a save fails, because the server may have applied it", async () => {
    const queryClient = createQueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: "The claim changed." }, 409));

    const { result } = renderHook(() => useUpdateWarrantyClaim(), {
      wrapper: createWrapper(queryClient),
    });
    await expect(
      result.current.mutateAsync({
        orderId: "order-1",
        claimId: "claim-1",
        payload: { status: "APPROVED" },
      }),
    ).rejects.toThrow("Die Anfrage steht im Konflikt mit dem aktuellen Stand.");

    expect(invalidate).toHaveBeenCalledWith({
      queryKey: warrantyClaimKeys.detail("order-1", "claim-1"),
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: warrantyClaimKeys.lists("order-1") });
  });
});

describe("claim and invoice caches (AUT-4228)", () => {
  const claimQueries = [
    warrantyClaimKeys.list("order-1"),
    warrantyClaimKeys.detail("order-1", "claim-1"),
  ];

  function cachedClient(keys: ReadonlyArray<readonly unknown[]>) {
    const queryClient = createQueryClient();
    keys.forEach((key) => queryClient.setQueryData(key, {}));
    return queryClient;
  }
  const staleOf = (queryClient: QueryClient, keys: ReadonlyArray<readonly unknown[]>) =>
    keys.map((key) => queryClient.getQueryState(key)?.isInvalidated);

  it.each([
    ["creating", useCreateDraftInvoice, "order-1"],
    ["issuing", useIssueInvoice, "inv-1"],
    ["regenerating", useRegenerateDraftInvoice, "inv-1"],
    ["discarding", useDiscardDraftInvoice, { invoiceId: "inv-1", orderId: "order-1" }],
  ])("reads the claims of the order again after %s its invoice", async (_case, useHook, input) => {
    fetchMock.mockImplementation(async () => jsonResponse({ id: "inv-1", workshop_order_id: "order-1" }));
    const other = warrantyClaimKeys.list("order-2");
    const queryClient = cachedClient([...claimQueries, other]);
    const { result } = renderHook(() => (useHook as () => { mutateAsync: (value: unknown) => Promise<unknown> })(), {
      wrapper: createWrapper(queryClient),
    });

    await result.current.mutateAsync(input);

    await waitFor(() => expect(staleOf(queryClient, claimQueries)).toEqual([true, true]));
    expect(staleOf(queryClient, [other])).toEqual([false]);
  });

  it.each([
    ["saved", 200],
    ["answered with an error", 500],
  ])("reads the invoices again after a claim was %s", async (_case, status) => {
    fetchMock.mockImplementation(async () => jsonResponse(claimFixture({ externalReference: "HER-1" }), status));
    const queryClient = cachedClient([invoiceKeys.detail("inv-1")]);
    const { result } = renderHook(() => useUpdateWarrantyClaim(), { wrapper: createWrapper(queryClient) });

    await result.current
      .mutateAsync({ orderId: "order-1", claimId: "claim-1", payload: { externalReference: "HER-1" } })
      .catch(() => undefined);

    await waitFor(() => expect(staleOf(queryClient, [invoiceKeys.detail("inv-1")])).toEqual([true]));
  });
});
