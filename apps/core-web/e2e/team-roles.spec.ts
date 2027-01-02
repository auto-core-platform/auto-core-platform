import { expect, test, type Page } from "./fixtures/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockCursorList } from "./utils/cursor-list-mock";
import { expectNoPageScroll } from "./utils/phone-layout";
import { mockScopeContextHandshake } from "./utils/scope-context-handshake";
import { mockRole, mockTenantRoleReads } from "./utils/tenant-role-mocks";

/** AUT-871: an admin creates a receipt-only role, assigns it, and the member sees only stock receipt actions. */
const json = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

const RECEIPT = ["purchase.order.read", "purchase.order.receive", "stock.read"];

const member = {
  id: "m-rosa",
  tenantId: "tenant-1",
  userId: "user-rosa",
  email: "rosa@werkstatt.example",
  firstName: "Rosa",
  lastName: "Lager",
  role: "TECH",
  isActive: true,
  canCollectPayment: false,
  canApproveDunning: false,
  invitationStatus: "ACCEPTED",
  assignedRoles: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

async function openTeam(page: Page) {
  const roles = [mockRole("role-sales", "Verkauf", "SALES", ["customer.read"])];
  const writes: { path: string; body: unknown }[] = [];
  let assigned: { roleId: string; siteId: string | null }[] = [];
  await mockScopeContextHandshake(page);
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/tenant-members"),
    (route) =>
      route.fulfill(
        json({
          data: [member],
          meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
        }),
      ),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) =>
    route.fulfill(json([])),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/sites"), (route) =>
    route.fulfill(json([])),
  );
  await page.route(/\/api\/tenant-members\/[^/]+\/sites$/, (route) =>
    route.fulfill(json({ siteIds: [] })),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) =>
    route.fulfill(json({ data: [] })),
  );
  await mockTenantRoleReads(page, roles);
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/tenant-roles"),
    (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const body = route.request().postDataJSON() as {
        name: string;
        permissionIds: string[];
      };
      writes.push({ path: "create", body });
      const created = mockRole(
        "role-receipt",
        body.name,
        null,
        body.permissionIds,
      );
      roles.push(created);
      return route.fulfill(json(created, 201));
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/tenant-roles/role-receipt/members"),
    (route) =>
      route.fulfill(
        json({
          data: [
            {
              memberId: member.id,
              email: member.email,
              firstName: "Rosa",
              lastName: "Lager",
              isActive: true,
            },
          ],
        }),
      ),
  );
  await page.route(/\/api\/tenant-members\/[^/]+\/roles$/, (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON() as {
        assignments: typeof assigned;
      };
      writes.push({ path: "assign", body });
      assigned = body.assignments;
      roles[roles.length - 1].memberCount = 1;
    }
    return route.fulfill(
      json({
        memberId: member.id,
        authorizationVersion: assigned.length + 1,
        assignments: assigned.map((entry) => ({
          ...entry,
          name: "Wareneingang",
          systemKey: null,
          roleVersion: 1,
        })),
      }),
    );
  });
  await page.route(/\/api\/tenant-members\/[^/]+\/roles\/preview$/, (route) => {
    const { assignments } = route.request().postDataJSON() as {
      assignments: unknown[];
    };
    return route.fulfill(
      json({
        before: { permissionIds: [], sites: [] },
        after: { permissionIds: assignments.length ? RECEIPT : [], sites: [] },
      }),
    );
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/settings/team");
  return writes;
}

test(
  "WHEN an admin assigns a new receipt-only role THEN the member sees only the stock receipt actions",
  { tag: ["@golden-auth"] },
  async ({ page }, testInfo) => {
    const attach = async (name: string) =>
      testInfo.attach(name, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    const writes = await openTeam(page);

    await page.getByRole("tab", { name: "Rollen" }).click();
    await expect(page.getByRole("button", { name: /Verkauf/ })).toBeVisible();
    await expectNoPageScroll(page);
    await attach("roles-list-de-375");

    await page.getByRole("button", { name: "Neue Rolle" }).click();
    const editor = page.getByRole("dialog");
    await editor.getByLabel("Name").fill("Wareneingang");
    await editor.getByRole("button", { name: /Einkauf/ }).click();
    await editor
      .getByRole("checkbox", { name: "Bestellungen ansehen" })
      .click();
    await editor
      .getByRole("checkbox", { name: "Wareneingang zur Bestellung buchen" })
      .click();
    await editor.getByRole("button", { name: /Lager & Teile/ }).click();
    await editor
      .getByRole("checkbox", { name: "Lagerbestand ansehen" })
      .click();
    // Closed again, so the picture shows the areas and their counts.
    await editor.getByRole("button", { name: /Lager & Teile/ }).click();
    await editor.getByRole("button", { name: /Einkauf/ }).click();
    await expectNoPageScroll(page);
    await attach("roles-editor-receipt-role-de-375");
    await editor.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Rolle gespeichert.")).toBeVisible();
    await expect(editor).toHaveCount(0);

    await page.getByRole("button", { name: /Wareneingang/ }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Archivieren" })
      .click();
    await expect(page.getByRole("alertdialog")).toContainText(
      "Rolle „Wareneingang“ archivieren?",
    );
    await attach("roles-archive-confirm-de-375");
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Abbrechen" })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Abbrechen" })
      .click();

    await page.getByRole("tab", { name: "Mitglieder" }).click();
    await page
      .locator('[data-table-row="true"]')
      .filter({ hasText: "Rosa Lager" })
      .click();
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("checkbox", { name: "Wareneingang" }).click();
    await expect(sheet.getByText("Rechte: 0 → 3")).toBeVisible();
    await sheet
      .getByRole("button", { name: "Rollen speichern" })
      .scrollIntoViewIfNeeded();
    await expectNoPageScroll(page);
    await attach("roles-member-assignment-de-375");
    await sheet.getByRole("button", { name: "Rollen speichern" }).click();
    await expect(page.getByText("Rollen gespeichert.")).toBeVisible();
    await sheet.getByRole("button", { name: "Schließen" }).click();

    await page.getByRole("tab", { name: "Rollen" }).click();
    await page.getByRole("button", { name: /Wareneingang/ }).click();
    const edit = page.getByRole("dialog");
    await edit.getByRole("button", { name: /Lager & Teile/ }).click();
    await edit.getByRole("checkbox", { name: "Lagerbestand ansehen" }).click();
    await edit.getByRole("button", { name: "Speichern" }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("Änderung für 1 Mitglied");
    await expect(confirm).toContainText("rosa@werkstatt.example");
    await attach("roles-affected-members-confirm-de-375");
    await confirm.getByRole("button", { name: "Abbrechen" }).click();

    await expect
      .poll(() => writes.map((write) => write.path))
      .toEqual(["create", "assign"]);
    expect(writes[0].body).toEqual({
      name: "Wareneingang",
      permissionIds: RECEIPT,
    });
    expect(writes[1].body).toMatchObject({
      assignments: [{ roleId: "role-receipt", siteId: null }],
    });

    // The member's own session, with the permissions the role carries (the API derives them: tenant-roles e2e).
    await page.evaluate((permissions) => {
      window.localStorage.setItem(
        "e2e-permissions-override",
        JSON.stringify(permissions),
      );
    }, RECEIPT);
    await mockCursorList(page, { path: "/api/purchase-orders", rows: [] });
    await page.goto("/purchase-orders");
    await expect(
      page.getByRole("link", { name: "Lieferung einbuchen" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Bestellung", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Ware ohne Bestellung" }),
    ).toHaveCount(0);
    await attach("roles-receipt-member-actions-de-375");
  },
);
