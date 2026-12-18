import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { trackErrors } from "./utils/track-errors";

/** AUT-1645: removing a site assignment asks first and names the person. */
const json = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

const site = {
  id: "site-1",
  tenant_id: "tenant-1",
  legal_entity_id: "le-1",
  code: "WIE",
  name: "Wien",
  address_street: null,
  address_city: null,
  address_zip: null,
  timezone: "Europe/Vienna",
  holiday_country_iso: "AT",
  holiday_subdivision_code: null,
  is_active: true,
  legal_entity: { id: "le-1", name: "Example GmbH", country_iso: "AT" },
  _count: { memberships: 1, bays: 0, storageLocations: 0 },
};
const tenantMember = {
  userId: "user-1",
  email: "testauto@auto.core.at",
  firstName: "Selma",
  lastName: "Test",
  role: "ADMIN",
  isActive: true,
};
const membership = {
  id: "ms-1",
  user_id: "user-1",
  user: {
    email: "testauto@auto.core.at",
    firstName: "Selma",
    lastName: "Test",
  },
  tenantMember: { role: "ADMIN" },
};

async function openSites(
  page: Page,
  deleteStatus = 204,
  opts: {
    width?: number;
    tenantMembers?: unknown[];
    siteOverrides?: Partial<typeof site>;
  } = {},
) {
  const deletes: string[] = [];
  await page.setViewportSize({
    width: opts.width ?? 375,
    height: opts.width ? 1024 : 812,
  });
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/legal-entities"),
    (route) => route.fulfill(json([])),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/tenant-members"),
    (route) =>
      route.fulfill(
        json({
          data: opts.tenantMembers ?? [],
          meta: {
            total: opts.tenantMembers?.length ?? 0,
            page: 1,
            limit: 100,
            pageCount: 1,
          },
        }),
      ),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) =>
    route.fulfill(json({ data: [] })),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) =>
    route.fulfill(json([])),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/sites"), (route) =>
    route.fulfill(json([{ ...site, ...opts.siteOverrides }])),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(/\/api\/sites\/[^/]+\/memberships(\/.*)?$/),
    (route) => {
      if (route.request().method() === "DELETE") {
        deletes.push(route.request().url());
        return route.fulfill(
          deleteStatus === 204
            ? { status: 204 }
            : json(
                { statusCode: deleteStatus, message: "Removal failed" },
                deleteStatus,
              ),
        );
      }
      return route.fulfill(json([membership]));
    },
  );
  await new AutoCorePage(page, "").navigate("/settings/sites");
  return deletes;
}

test.describe("Site membership removal confirmation (AUT-1645)", () => {
  test("Entfernen asks with the name; cancel sends nothing, confirm removes", async ({
    page,
  }, testInfo) => {
    const errors = trackErrors(page);
    const deletes = await openSites(page);

    await page.getByRole("button", { name: "Entfernen" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText(
      "Selma Test (testauto@auto.core.at) entfernen?",
    );
    await expect(dialog).toContainText("Verliert den Zugriff auf Wien");
    await expect(dialog).toContainText("Rolle: Admin");
    await testInfo.attach("site-membership-remove-confirm-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    await expect(dialog).toHaveCount(0);
    expect(deletes).toEqual([]);

    await page.getByRole("button", { name: "Entfernen" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Entfernen" })
      .click();
    await expect.poll(() => deletes.length).toBe(1);
    expect(deletes[0]).toContain("/api/sites/site-1/memberships/user-1");
    expect(errors).toEqual([]);
  });

  test("a failing removal shows the error toast", async ({
    page,
  }, testInfo) => {
    const deletes = await openSites(page, 500);
    await page.getByRole("button", { name: "Entfernen" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Entfernen" })
      .click();
    await expect.poll(() => deletes.length).toBe(1);
    await expect(page.locator("[data-sonner-toast]")).toBeVisible();
    await testInfo.attach("site-membership-remove-failed-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("AUT-1663: all members assigned explains the empty picker and links to the invite", async ({
    page,
  }, testInfo) => {
    const errors = trackErrors(page);
    await openSites(page, 204, { width: 1440, tenantMembers: [tenantMember] });
    const hint = page.getByTestId("site-members-all-assigned");
    await expect(hint).toContainText(
      "Alle Teammitglieder sind diesem Standort bereits zugeordnet",
    );
    await expect(
      hint.getByRole("link", { name: "+ Mitglied einladen" }),
    ).toHaveAttribute("href", "/settings/team");
    await expect(page.locator("#site-member-add")).toBeDisabled();
    await testInfo.attach("site-members-all-assigned-de-1440", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    expect(errors).toEqual([]);
  });

  test("AUT-1663: no hint while members are still available", async ({
    page,
  }) => {
    await openSites(page, 204, {
      width: 1440,
      tenantMembers: [
        tenantMember,
        { ...tenantMember, userId: "user-2", email: "max@example.com" },
      ],
    });
    await expect(page.locator("#site-member-add")).toBeEnabled();
    await expect(page.getByTestId("site-members-all-assigned")).toHaveCount(0);
  });

  test("AUT-1663: all-assigned hint is usable at 375px", async ({
    page,
  }, testInfo) => {
    await openSites(page, 204, { tenantMembers: [tenantMember] });
    const link = page.getByRole("link", { name: "+ Mitglied einladen" });
    await expect(link).toBeVisible();
    expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await testInfo.attach("site-members-all-assigned-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("AUT-1663: site table at 768px wraps long name and legal entity in full", async ({
    page,
  }, testInfo) => {
    const name = "Autohaus Graz Zentrum Süd Werkstatt und Service";
    const entity = "Beispiel Fahrzeughandel und Service GmbH";
    await openSites(page, 204, {
      width: 768,
      tenantMembers: [tenantMember],
      siteOverrides: {
        name,
        legal_entity: { id: "le-1", name: entity, country_iso: "AT" },
      },
    });
    for (const text of [name, entity]) {
      const cell = page.getByRole("cell", { name: text, exact: true });
      await expect(cell).toBeVisible();
      expect((await cell.boundingBox())?.width).toBeGreaterThanOrEqual(128);
      const lines = await cell.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return new Set(
          Array.from(range.getClientRects()).map((r) => Math.round(r.top)),
        ).size;
      });
      expect(lines).toBeGreaterThan(1);
      expect(
        await cell.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
    }
    await testInfo.attach("sites-table-names-de-768", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  const twins = [
    {
      id: "ms-a",
      user_id: "user-a",
      user: {
        email: "testautomation-alpha@auto.core.at",
        firstName: null,
        lastName: null,
      },
      tenantMember: { role: "ADMIN" },
    },
    {
      id: "ms-b",
      user_id: "user-b",
      user: {
        email: "testautomation-beta@auto.core.at",
        firstName: null,
        lastName: null,
      },
      tenantMember: { role: "TECH" },
    },
  ];

  for (const width of [375, 390]) {
    test(`AUT-2657: ${width}px shows member cards with full distinguishable e-mails and a named Entfernen`, async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page);
      await page.setViewportSize({ width, height: 812 });
      await page.route(
        AutoCorePage.apiRouteMatcher("/api/legal-entities"),
        (route) => route.fulfill(json([])),
      );
      await page.route(
        AutoCorePage.apiRouteMatcher("/api/tenant-members"),
        (route) =>
          route.fulfill(
            json({
              data: [],
              meta: { total: 0, page: 1, limit: 100, pageCount: 1 },
            }),
          ),
      );
      await page.route(
        AutoCorePage.apiRouteMatcher("/api/saved-views"),
        (route) => route.fulfill(json({ data: [] })),
      );
      await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) =>
        route.fulfill(json([])),
      );
      await page.route(AutoCorePage.apiRouteMatcher("/api/sites"), (route) =>
        route.fulfill(json([site])),
      );
      await page.route(
        AutoCorePage.apiRouteMatcher(
          /\/api\/sites\/[^/]+\/memberships(\/.*)?$/,
        ),
        (route) => route.fulfill(json(twins)),
      );
      await new AutoCorePage(page, "").navigate("/settings/sites");

      await expect(page.getByTestId("site-member-card")).toHaveCount(2);
      await expect(
        page.getByRole("table").filter({ hasText: "Mandantenrolle" }),
      ).toHaveCount(0);
      for (const member of twins) {
        const email = page
          .getByTestId("site-member-card")
          .getByText(member.user.email, { exact: true });
        await expect(email).toBeVisible();
        // negative: the address is never cut off (no clipped overflow, fully inside the viewport)
        expect(
          await email.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
        const box = await email.boundingBox();
        expect(box!.x + box!.width).toBeLessThanOrEqual(width);
        const remove = page.getByRole("button", {
          name: `Entfernen: ${member.user.email}`,
        });
        await expect(remove).toBeVisible();
        expect((await remove.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      }
      await testInfo.attach(`site-member-cards-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await page
        .getByRole("button", {
          name: "Entfernen: testautomation-beta@auto.core.at",
        })
        .click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toContainText("testautomation-beta@auto.core.at");
      await expect(dialog).toContainText("Rolle: ");
      await testInfo.attach(`site-member-remove-role-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });
  }

  test("AUT-2657: 1280px keeps the table with named Entfernen buttons", async ({
    page,
  }, testInfo) => {
    await openSites(page, 204, { width: 1280 });
    await expect(
      page.getByRole("columnheader", { name: "Mandantenrolle" }),
    ).toBeVisible();
    await expect(page.getByTestId("site-member-cards")).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Entfernen: Selma Test" }),
    ).toBeVisible();
    await testInfo.attach("site-members-table-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
});
