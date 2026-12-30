import { type Page } from "@playwright/test";
import { AutoCorePage } from "../pom/AutoCorePage";
import { mockPlatformTenantHistory } from "./platform-tenant-history-mock";
import { ensureDefaultScopeContextHandshake } from "./scope-context-handshake";
import { mockOnboarding } from "../helpers/platform-onboarding";
import dePlatform from "../../../../locales/de/platform.json" with { type: "json" };

/** Shared mocks for the platform tenants page (`/platform/tenants`) e2e specs. */

export type PlatformMockTenant = {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  memberCount: number;
  hasOwner: boolean;
  customFieldsEnabled: boolean;
  publicApiWriteEnabled: boolean;
  counterCollectiveBillingEnabled: boolean;
  onboarding: ReturnType<typeof mockOnboarding>;
};

export function createPlatformMockTenant(overrides: Partial<PlatformMockTenant> = {}): PlatformMockTenant {
  return {
    id: "t1",
    name: "Default Workshop",
    slug: "default-workshop",
    isActive: true,
    memberCount: 5,
    hasOwner: true,
    customFieldsEnabled: false,
    publicApiWriteEnabled: false,
    counterCollectiveBillingEnabled: false,
    onboarding: mockOnboarding(),
    ...overrides,
  };
}

/** Collects console errors, page errors and failed or 4xx/5xx responses of the flow. */
export function watchForErrors(page: Page) {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("requestfailed", (request) => problems.push(`requestfailed: ${request.url()}`));
  page.on("response", (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
  });
  return problems;
}

export type RecordedTenantRequest = { method: string; path: string; body: Record<string, unknown> };

/** Mocks the tenant list, members and PATCH-by-id endpoints; PATCHes update only the addressed tenant. */
export async function mockPlatformTenants(page: Page, tenants: PlatformMockTenant[]) {
  const requests: RecordedTenantRequest[] = [];
  /** Request bodies only, in order. */
  const patches: Record<string, unknown>[] = [];

  await ensureDefaultScopeContextHandshake(page);
  await mockPlatformTenantHistory(page);
  await page.addInitScript(() => window.localStorage.setItem("e2e-platform-role", "SUPER_ADMIN"));
  await page.route(/\/api\/platform\/tenants\/[^/?]+$/, async (route) => {
    const request = route.request();
    const body = request.postDataJSON() as Record<string, unknown>;
    const path = new URL(request.url()).pathname;
    requests.push({ method: request.method(), path, body });
    patches.push(body);
    const target = tenants.find((tenant) => path.endsWith(`/${tenant.id}`));
    if (!target) {
      await route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
      return;
    }
    Object.assign(target, body);
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(target) });
  });
  await page.route(/\/api\/platform\/tenants\/[^/?]+\/members$/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
  );
  for (const path of ["/api/me/sites", "/api/saved-views"]) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
    );
  }
  await page.route(AutoCorePage.apiRouteMatcher("/api/platform/tenants"), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: tenants,
        meta: { total: tenants.length, page: 1, limit: 100, totalPages: 1 },
      }),
    });
  });

  return { requests, patches };
}

export async function openTenantDetail(page: Page, name: string) {
  await page.goto("/platform/tenants");
  await page.locator('[data-table-row="true"]').filter({ hasText: name }).first().click();
  return page.getByRole("dialog", { name: dePlatform.tenants.editSheet.title });
}
