import { test, expect } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { createMockCustomerDetailResponse } from "./utils/mock-factories";
import deCustomers from "../../../locales/de/customers.json" with { type: "json" };

/** AUT-2479: a legacy customer without address and with one name stays editable: a note can still be saved. */

const CUSTOMER_ID = "cust-legacy-2479";
const NOTE = "Rückruf vereinbart";
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
];

for (const viewport of VIEWPORTS) {
  test.describe(`Legacy customer notes at ${viewport.width}px (AUT-2479)`, () => {
    test.use({ viewport });

    test("WHEN a note is saved for a customer without address and with only a Vorname THEN it is listed", async ({
      page,
    }, testInfo) => {
      const notes: Array<Record<string, unknown>> = [];
      const posted: Array<Record<string, unknown>> = [];
      await page.route(
        AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/),
        (route) =>
          route.fulfill({
            status: 200,
            contentType: "application/json",
            body: "[]",
          }),
      );
      await page.route(
        AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`),
        (route) =>
          route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(
              createMockCustomerDetailResponse({
                id: CUSTOMER_ID,
                first_name: "Anna",
                last_name: "",
              }),
            ),
          }),
      );
      await page.route(
        AutoCorePage.apiRouteMatcher(
          new RegExp(`/api/customers/${CUSTOMER_ID}/activity`),
        ),
        (route) =>
          route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              data: [],
              meta: { nextCursor: null, hasNextPage: false, limit: 25 },
            }),
          }),
      );
      await page.route(
        AutoCorePage.apiRouteMatcher(
          new RegExp(`/api/customers/${CUSTOMER_ID}/notes`),
        ),
        async (route) => {
          if (route.request().method() === "POST") {
            const body = route.request().postDataJSON() as Record<
              string,
              unknown
            >;
            posted.push(body);
            const note = {
              id: "note-legacy-1",
              customer_id: CUSTOMER_ID,
              body: body.body,
              pinned: false,
              author_member_id: "mem-1",
              author_role: "SALES",
              retention_class: "OPERATIONAL",
              retain_until: "2029-11-25T10:00:00.000Z",
              legal_hold: false,
              created_at: "2026-11-25T10:00:00.000Z",
              updated_at: "2026-11-25T10:00:00.000Z",
            };
            notes.push(note);
            await route.fulfill({
              status: 201,
              contentType: "application/json",
              body: JSON.stringify(note),
            });
            return;
          }
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ data: notes }),
          });
        },
      );

      await page.goto(`/customers/${CUSTOMER_ID}`);
      const card = page.getByTestId("customer-notes-card");
      await expect(card).toBeVisible();
      await card.getByLabel(deCustomers.notes.placeholder).fill(NOTE);
      await card
        .getByRole("button", { name: deCustomers.notes.addAction })
        .click();

      await expect.poll(() => posted.length).toBe(1);
      expect(posted[0]).toMatchObject({ body: NOTE });
      const item = page.getByTestId("customer-notes-list").getByText(NOTE);
      await expect(item).toBeVisible();
      await item.scrollIntoViewIfNeeded();
      await expect(item).toBeInViewport();
      await testInfo.attach(`customer-legacy-note-saved-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  });
}
