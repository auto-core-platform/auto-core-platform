import {
  test,
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import {
  createMockCustomer,
  createMockCustomerDetailResponse,
  createMockListResponse,
} from "./utils/mock-factories";
import { DE_CUSTOMERS } from "./helpers/de-customers";
import { DE_SETTINGS } from "./helpers/de-settings";
import { emailLayout } from "./utils/email-layout";
import { pageOverflow, PHONE_WIDTHS } from "./utils/phone-layout";

/**
 * AUT-1107: QA closed AUT-1093 as partial. The customer list truncates e-mails, but customer detail, the customer
 * peek and Settings → Standorte members still break `werkstattannahme-` onto its own line, which makes the address
 * unreadable and impossible to copy.
 */
const qaEmail = "grok-bot+qa@auto.core.at";
const longEmail = "werkstattannahme-gross+qa@auto.core.at";

const json = (body: unknown) => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify(body),
});

const site = {
  id: "site-1107",
  code: "WIE",
  name: "Wien",
  is_active: true,
  legal_entity: { name: "Example GmbH" },
  _count: { memberships: 2 },
};

const membership = (userId: string, email: string) => ({
  id: `membership-${userId}`,
  tenant_id: "test-tenant",
  user_id: userId,
  site_id: site.id,
  is_active: true,
  user: { id: userId, email, firstName: "QA", lastName: userId },
  tenantMember: { role: "TECH", is_active: true },
});

async function mockCustomerApi(page: Page, email: string) {
  await page.route(
    AutoCorePage.apiRouteMatcher(/\/api\/customers\/[^/?]+$/),
    async (route) => {
      if (route.request().method() !== "GET") {
        await route.continue();
        return;
      }
      await route.fulfill(
        json(
          createMockCustomerDetailResponse({
            id: "cust-1107",
            first_name: "QA",
            last_name: "Kontakt",
            email,
            phone: "+43 660 7654321",
          }),
        ),
      );
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(/\/api\/customers\/[^/?]+\/(activity|notes)$/),
    async (route) => {
      await route.fulfill(
        json({
          data: [],
          meta: {
            nextCursor: null,
            hasNextPage: false,
            limit: 25,
            total: 0,
            page: 1,
            pageCount: 1,
          },
        }),
      );
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/),
    async (route) => {
      await route.fulfill(json([]));
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/customers"),
    async (route) => {
      await route.fulfill(json(createMockListResponse([])));
    },
  );
}

/** One line, no token split, and the full address reachable whenever the box cuts the text off. */
async function expectEmailUnbroken(shown: Locator, label: string) {
  const layout = await emailLayout(shown);
  expect(
    layout.broken,
    `${label} splits a token inside ${layout.text}`,
  ).toEqual([]);
  expect(
    layout.lineCount,
    `${label} wraps ${layout.text} onto a second line`,
  ).toBe(1);
  if (layout.clipped) {
    expect(
      layout.titles,
      `${label} truncates the address without offering the full value`,
    ).toContain(layout.text);
  }
}

/**
 * A native `title` is not page content and never shows up in a screenshot, so the full address is only proven readable
 * when the DOM tooltip opens with it. Same tooltip the accepted customer-list cell uses, therefore attached the same
 * way there: unconditionally, so the escape hatch is on screen even where the box happens to fit the address.
 */
async function expectFullValueTooltip(
  page: Page,
  testInfo: TestInfo,
  shown: Locator,
  value: string,
  label: string,
  shot: string,
) {
  await shown.hover();
  const tip = page.getByRole("tooltip");
  await expect(
    tip,
    `${label} has no tooltip offering the full address`,
  ).toBeVisible();
  await expect(
    tip,
    `${label} tooltip does not carry the full address ${value}`,
  ).toContainText(value);
  // Evidence only once the tooltip is opaque, and only while it is inside the screen the shot captures.
  await expect(async () => {
    expect(
      await tip.evaluate((node) => Number(getComputedStyle(node).opacity)),
      `${label} tooltip stays transparent`,
    ).toBe(1);
  }).toPass();
  const width = page.viewportSize()!.width;
  const box = (await tip.boundingBox())!;
  expect(
    box.x,
    `${label} tooltip runs off the left edge`,
  ).toBeGreaterThanOrEqual(-1);
  expect(
    box.x + box.width,
    `${label} tooltip runs past the right edge`,
  ).toBeLessThanOrEqual(width + 1);
  await testInfo.attach(shot, {
    body: await page.screenshot(),
    contentType: "image/png",
  });
}

/**
 * AUT-1093 truncates on purpose, so `elementsPastTheScreen` would flag the clipped box by its scrollWidth. What must
 * hold is the document staying inside the screen and the address box itself being on it.
 */
async function expectNothingRunsOffScreen(
  page: Page,
  shown: Locator,
  width: number,
) {
  expect(
    await pageOverflow(page),
    "page is wider than the screen",
  ).toBeLessThanOrEqual(0);
  const box = (await shown.boundingBox())!;
  expect(box.x, "address starts off screen").toBeGreaterThanOrEqual(-1);
  expect(
    box.x + box.width,
    "address box runs past the right edge",
  ).toBeLessThanOrEqual(width + 1);
}

test.describe("E-mail stays whole on customer surfaces at phone widths (AUT-1107)", () => {
  test("WHEN customer detail is viewed at 375 and 390 with a long e-mail THEN the address does not split inside grok-bot or similar tokens", async ({
    page,
  }, testInfo) => {
    for (const width of PHONE_WIDTHS) {
      for (const email of [qaEmail, longEmail]) {
        await page.setViewportSize({ width, height: 844 });
        await mockCustomerApi(page, email);
        await new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer).navigate(
          "/customers/cust-1107",
        );

        // AUT-1766: the address is a mailto: link; the span inside holds the address itself.
        const field = page.locator('a[href^="mailto:"]');
        const shown = field.locator("span");
        await expect(shown).toBeVisible();
        expect(
          (await field.boundingBox())!.height,
          `${width}px e-mail field is below the 44px touch target`,
        ).toBeGreaterThanOrEqual(44);
        await expectEmailUnbroken(shown, `detail ${width}px`);
        expect(
          (await emailLayout(shown)).text,
          "the saved address is rendered unchanged",
        ).toBe(email);
        await expectNothingRunsOffScreen(page, shown, width);

        await testInfo.attach(`aut-1107-customer-detail-email-de-${width}`, {
          body: await page.screenshot(),
          contentType: "image/png",
        });
        if (email === longEmail) {
          // Only the long address is cut off in this field, so that is the one the tooltip has to hand back.
          await expectFullValueTooltip(
            page,
            testInfo,
            shown,
            email,
            `detail ${width}px`,
            `aut-1107-customer-detail-email-tooltip-de-${width}`,
          );
        }
      }
    }
  });

  test("WHEN the customer peek is opened at 375 THEN the header e-mail does not wrap mid-token and is not repeated in the body", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 844 });
    await page.route(
      AutoCorePage.apiRouteMatcher(/\/api\/customers\/[^/?]+$/),
      async (route) => {
        await route.fulfill(
          json(
            createMockCustomerDetailResponse({
              id: "cust-1107",
              first_name: "QA",
              last_name: "Kontakt",
              email: longEmail,
            }),
          ),
        );
      },
    );
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/customers"),
      async (route) => {
        await route.fulfill(
          json(
            createMockListResponse([
              createMockCustomer({
                id: "cust-1107",
                first_name: "QA",
                last_name: "Kontakt",
                email: longEmail,
              }),
            ]),
          ),
        );
      },
    );
    await new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer).navigate(
      "/customers",
    );

    const row = page
      .locator('[data-table-row="true"]')
      .filter({ hasText: "QA Kontakt" })
      .first();
    await expect(row).toBeVisible();
    await row.getByText("QA Kontakt").click();

    const sheet = page.getByTestId("entity-peek-sheet");
    await expect(sheet).toBeVisible();
    const header = sheet.getByText(longEmail, { exact: true });
    await expect(
      header,
      "the peek shows the address in exactly one place",
    ).toHaveCount(1);
    await expectEmailUnbroken(header, "peek header 375px");
    await expectNothingRunsOffScreen(page, header, 375);

    await testInfo.attach("aut-1107-customer-peek-email-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    await expectFullValueTooltip(
      page,
      testInfo,
      header,
      longEmail,
      "peek header 375px",
      "aut-1107-customer-peek-email-tooltip-de-375",
    );
  });

  test("WHEN Settings → Standorte members is viewed at 375 and 390 THEN member e-mails do not wrap mid-token", async ({
    page,
  }, testInfo) => {
    for (const width of PHONE_WIDTHS) {
      await page.setViewportSize({ width, height: 844 });
      await page.route(
        AutoCorePage.apiRouteMatcher(/\/api\/sites\/[^/?]+\/memberships/),
        async (route) => {
          await route.fulfill(
            json([membership("short", qaEmail), membership("long", longEmail)]),
          );
        },
      );
      await page.route(
        AutoCorePage.apiRouteMatcher("/api/sites"),
        async (route) => {
          await route.fulfill(json([site]));
        },
      );
      await page.route(
        AutoCorePage.apiRouteMatcher("/api/tenant-members"),
        async (route) => {
          await route.fulfill(
            json({
              data: [],
              meta: { total: 0, page: 1, limit: 100, pageCount: 1 },
            }),
          );
        },
      );
      await new AutoCorePage(
        page,
        DE_SETTINGS.sites.memberships.addButton,
      ).navigate("/settings/sites");

      await expect(
        page.getByRole("heading", { level: 1, name: DE_SETTINGS.tabs.sites }),
      ).toBeVisible();
      for (const email of [qaEmail, longEmail]) {
        // AUT-2657: phone shows cards with the full address (wraps), no truncation and no tooltip needed.
        const cards = page
          .getByTestId("site-member-card")
          .filter({ hasText: email });
        await expect(cards, "the member is listed once").toHaveCount(1);
        const address = cards.first().getByText(email, { exact: true });
        await expect(address).toBeVisible();
        await expectNothingRunsOffScreen(page, address, width);
      }

      await testInfo.attach(`aut-1107-site-members-email-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    }
  });
});
