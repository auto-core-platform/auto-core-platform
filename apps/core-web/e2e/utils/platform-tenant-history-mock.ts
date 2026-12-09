import type { Page } from "@playwright/test";

export type MockHistoryEntry = {
  id: string;
  action: "CREATE" | "UPDATE";
  actorUserId: string | null;
  actorEmail: string | null;
  occurredAt: string;
  changes: { field: string; before: string | null; after: string | null }[];
};

/** Serves GET /api/platform/tenants/:id/history (AUT-1511); empty unless `entries` is given. */
export async function mockPlatformTenantHistory(
  page: Page,
  entries: () => MockHistoryEntry[] = () => [],
  options: { status?: number } = {},
) {
  await page.route(/\/api\/platform\/tenants\/[^/?]+\/history$/, async (route) => {
    await route.fulfill({
      status: options.status ?? 200,
      contentType: "application/json",
      body: JSON.stringify(options.status ? { message: "failed" } : { data: entries() }),
    });
  });
}
