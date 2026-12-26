import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockCommonSettingsApi } from "./utils/settings-api-mocks";
import deSettings from "../../../locales/de/settings.json" with { type: "json" };

const json = (body: unknown) => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify(body),
});
const copy = deSettings.marginRules.preview;

/** Collects console errors, page errors and failed requests of the flow; expected 5xx are passed in. */
function watchForErrors(page: Page, ignoreStatus: number[] = []) {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      !ignoreStatus.some((s) => message.text().includes(String(s)))
    ) {
      problems.push(`console: ${message.text()}`);
    }
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("response", (response) => {
    if (response.status() >= 400 && !ignoreStatus.includes(response.status())) {
      problems.push(`${response.status()}: ${response.url()}`);
    }
  });
  return problems;
}

const MATCH = {
  matched: true,
  cost: 12.35,
  rule_id: "r1",
  rule_name: "Kleinteile",
  basis: "COST",
  markup_percent: 60,
  raw_price: 19.76,
  raw_price_gross: 23.71,
  tax_rate: 20,
  rounding: "ROUND_90",
  retail_price: 19.92,
  retail_price_gross: 23.9,
};
const NO_MATCH = {
  matched: false,
  cost: 99,
  rule_id: null,
  rule_name: null,
  basis: null,
  markup_percent: null,
  raw_price: null,
  raw_price_gross: null,
  tax_rate: 20,
  rounding: null,
  retail_price: null,
  retail_price_gross: null,
};

async function openPage(
  page: Page,
  previewResponse: { status: number; body: unknown },
  posts: unknown[],
) {
  await mockCommonSettingsApi(page);
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) =>
    route.fulfill(json([])),
  );
  await page.route(/\/api\/margin-rules\/preview(\?.*)?$/, (route) => {
    posts.push(route.request().postDataJSON());
    return route.fulfill({
      status: previewResponse.status,
      contentType: "application/json",
      body: JSON.stringify(previewResponse.body),
    });
  });
  await page.route(/\/api\/margin-rules(\/threshold)?(\?.*)?$/, (route) =>
    route.fulfill(
      json(
        route.request().url().includes("threshold")
          ? { thresholdPercent: 10 }
          : [],
      ),
    ),
  );
  await new AutoCorePage(page, "").navigate("/settings/margin-rules");
}

for (const { width, height } of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Margin rule preview (AUT-2178) at ${width}px`, () => {
    test.use({ viewport: { width, height } });

    test("sample cost shows matching rule, calculation and rounded price", async ({
      page,
    }, testInfo) => {
      const posts: Array<{ cost: number }> = [];
      const problems = watchForErrors(page);
      await openPage(page, { status: 200, body: MATCH }, posts);
      await page.getByLabel(copy.cost).fill("12,35");
      await page.getByRole("button", { name: copy.submit }).click();
      const result = page.getByRole("status", { name: copy.resultLabel });
      await expect(result).toContainText("Kleinteile");
      await expect(result).toContainText("19,76");
      await expect(result).toContainText("23,90 brutto");
      await expect(result).toContainText("19,92 netto");
      expect(posts).toEqual([{ cost: 12.35 }]);
      expect(problems).toEqual([]);
      await result.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await testInfo.attach(`margin-rule-preview-result-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });

    test("no matching rule: empty state, no invalid input sent", async ({
      page,
    }, testInfo) => {
      const posts: unknown[] = [];
      const problems = watchForErrors(page);
      await openPage(page, { status: 200, body: NO_MATCH }, posts);
      await page.getByRole("button", { name: copy.submit }).click();
      await expect(page.getByText(copy.costInvalid)).toBeVisible();
      expect(posts).toHaveLength(0);
      await page.getByLabel(copy.cost).fill("99");
      await page.getByRole("button", { name: copy.submit }).click();
      const result = page.getByRole("status", { name: copy.resultLabel });
      await expect(result).toHaveText(copy.resultNoRule);
      expect(problems).toEqual([]);
      await result.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await testInfo.attach(`margin-rule-preview-no-rule-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });

    test("server error: failure toast, no result", async ({
      page,
    }, testInfo) => {
      const posts: unknown[] = [];
      const problems = watchForErrors(page, [400]);
      await openPage(
        page,
        { status: 400, body: { message: "Ungültige Probe" } },
        posts,
      );
      await page.getByLabel(copy.cost).fill("12,35");
      await page.getByRole("button", { name: copy.submit }).click();
      const toast = page.locator("[data-sonner-toast]");
      await expect(toast).toBeVisible();
      await expect(toast).toHaveCSS("opacity", "1");
      await toast.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await expect(
        page.getByRole("status", { name: copy.resultLabel }),
      ).toHaveCount(0);
      expect(problems).toEqual([]);
      await testInfo.attach(`margin-rule-preview-error-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  });
}
