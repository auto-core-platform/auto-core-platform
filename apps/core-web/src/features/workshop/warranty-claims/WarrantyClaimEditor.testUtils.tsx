import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, vi } from "vitest";
import { accessForRole } from "@/access/test-access";
import { fetchWithAuth } from "@/api/client";
import type { WarrantyClaim, WorkshopOrder, WorkshopTask } from "@/api/types";
import { toast } from "sonner";
import { deWorkshop } from "@/test/de-workshop";
import { WarrantyClaimEditor } from "./WarrantyClaimEditor";
import { claimFixture, jsonResponse } from "./claim-fixtures.testUtils";
import { releaseClaimEdit } from "./claim-stale-store";

export { baseOf, claimFixture, jsonResponse, payloadOf } from "./claim-fixtures.testUtils";

// The files of AUT-4232 have their own tests (ClaimDocuments.test.tsx).
vi.mock("./ClaimDocuments", () => ({ ClaimDocuments: () => null }));
const brandQuery = vi.hoisted(() => ({ current: { data: undefined as unknown } }));

/** Makes the claim's brand ask for these values, until the test ends. */
export function serveBrandFields(data: unknown) {
  brandQuery.current = { data };
}

// The brand fields of AUT-4583 have their own tests; these editor tests count the claim's own requests.
vi.mock("@/api/warranty-brands", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/warranty-brands")>()),
  useWarrantyClaimFields: () => brandQuery.current,
}));

export const we = deWorkshop.warranty.editor;
export const wd = deWorkshop.warranty.decisionDialog;
export const wt = deWorkshop.warranty.type;
export const wdiff = deWorkshop.warranty.difference;
/** Production builds line-claim labels as `${typeLabel} claim`. */
export const kulanzLineClaimLabel = `${wt.KULANZ} claim`;

export const fetchMock = vi.mocked(fetchWithAuth);
export const toastMock = vi.mocked(toast);

export const tasks = [
  {
    id: "task-1",
    title: "Kupplung",
    status: "IN_PROGRESS",
    done: false,
    lineItemsVersion: 1,
    lineItems: [
      {
        id: "item-labor",
        type: "LABOR",
        itemNo: "LAB-1",
        description: "Kupplung entlüften",
        qty: 2.5,
        unitPrice: 100,
      },
      {
        id: "item-part",
        type: "PART",
        itemNo: "A1234567",
        description: "Geberzylinder",
        qty: 1,
        unitPrice: 1000,
        partExecutionStatus: "PENDING_PICK",
      },
    ],
    createdAt: "2026-10-10T08:00:00.000Z",
    updatedAt: "2026-10-10T08:00:00.000Z",
  },
] as unknown as WorkshopTask[];

function queryClientWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/workshop/orders/order-1/garantie-kulanz"]}>{children}</MemoryRouter>
      </QueryClientProvider>
    );
  };
}

type EditorOptions = {
  lineClaimedElsewhere?: Map<string, string>;
  orderTasks?: WorkshopTask[];
  invoices?: WorkshopOrder["invoices"];
  billing?: Pick<WorkshopOrder, "billing_round" | "billedLineItemIds">;
  claims?: WarrantyClaim[];
};

/** The editor itself, to rerender it with a newer claim. */
export function editorElement(claim: WarrantyClaim, options: EditorOptions = {}) {
  return (
    <WarrantyClaimEditor
      orderId="order-1"
      orderNumber="WO-2026-0007"
      claim={claim}
      tasks={options.orderTasks ?? tasks}
      order={{ invoices: options.invoices, ...options.billing }}
      lineClaimedElsewhere={options.lineClaimedElsewhere ?? new Map()}
      access={accessForRole("SALES")}
      claims={options.claims}
    />
  );
}

export function renderEditor(claim: WarrantyClaim, options: EditorOptions = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(editorElement(claim, options), { wrapper: queryClientWrapper(queryClient) });
}

/** Fails every save that carries the field, with the message; other saves answer with the claim as sent. */
export function failSavesWith(field: string, message: string) {
  fetchMock.mockImplementation(async (_input, init) => {
    const payload = init?.body ? JSON.parse(String(init.body)) : {};
    if (field in payload) return jsonResponse({ message }, 500);
    return jsonResponse(claimFixture(payload));
  });
}

/** Lets pending state updates and the save that follows them run before the assertions. */
export function settle() {
  return new Promise((resolve) => setTimeout(resolve, 50));
}

/** Resets the mocks around every test, and mocks the save and toast boundaries the editor uses. */
export function useEditorMocks() {
  beforeEach(() => {
    toastMock.error.mockClear();
    toastMock.message.mockClear();
    brandQuery.current = { data: undefined };
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (_input, init) => {
      const payload = init?.body ? JSON.parse(String(init.body)) : {};
      return jsonResponse(claimFixture(payload));
    });
  });

  afterEach(() => {
    cleanup();
    // A refused draft is kept across editors, so it must not reach the next test.
    releaseClaimEdit("claim-1");
    vi.restoreAllMocks();
  });

}
