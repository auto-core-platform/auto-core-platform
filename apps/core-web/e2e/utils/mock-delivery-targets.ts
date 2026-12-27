import type { Page } from "@playwright/test";
import { AutoCorePage } from "../pom/AutoCorePage";

/** The receive dialog asks for the target bins (AUT-3300); no warehouses keeps the lines as before. */
export async function mockDeliveryTargets(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher("/api/purchase-deliveries/targets"), (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ warehouses: [], bins: [] }) }),
  );
}
