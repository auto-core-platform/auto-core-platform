import { expect, test, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { expectNoCriticalA11yViolations, settleA11yPage } from './utils/a11y';
import { A11Y_SMOKE_ROUTES, type A11ySmokeRoute } from './utils/a11y-smoke-routes';

/**
 * AUT-482: one smoke pass over the detail pages, the workshop board, the settings tabs, an open
 * dialog and the main list pages.
 *
 * - axe serious, critical and color-contrast fail the build on every route (WCAG 2.2 AA tags).
 * - 200% zoom (a 640 CSS px layout viewport) fails the build on the three key pages.
 * - 320px reflow is measured on every route with the sidebar closed (the mobile sheet), and attached as
 *   `reflow-320-overflow`. Only the routes in REFLOW_320_GATED_ROUTES fail on horizontal scroll: the
 *   three that fit at this width today. The rest stay report-only until the header and table follow-up lands
 *   (docs/a11y-backlog.md).
 */

/**
 * Routes that fit at 320px, so they fail on horizontal scroll. Add a route once its overflow is
 * fixed.
 */
const REFLOW_320_GATED_ROUTES = new Set<string>([
  'settings: storage locations tab',
]);

async function openRoute(page: Page, route: A11ySmokeRoute) {
  await route.mock(page);
  await new AutoCorePage(page, route.name).navigate(route.path);
  await route.open?.(page);
  await route.ready(page);
  await settleA11yPage(page);
}

async function measureOverflow(page: Page) {
  return page.evaluate(() => {
    const overflowing = [...document.querySelectorAll('body *')]
      .map((el) => ({ el, right: el.getBoundingClientRect().right }))
      .filter((item) => item.right > window.innerWidth + 1)
      .slice(0, 8)
      .map(({ el, right }) => ({
        tag: el.tagName.toLowerCase(),
        className: (el.getAttribute('class') ?? '').slice(0, 120),
        text: (el.textContent ?? '').trim().slice(0, 60),
        right: Math.round(right),
      }));
    return {
      viewportWidth: window.innerWidth,
      bodyScrollWidth: document.body.scrollWidth,
      bodyClientWidth: document.body.clientWidth,
      overflowing,
    };
  });
}

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await measureOverflow(page);
  expect(
    overflow.bodyScrollWidth,
    `document.body scrolls horizontally:\n${JSON.stringify(overflow, null, 2)}`,
  ).toBeLessThanOrEqual(overflow.bodyClientWidth);
}

test.describe('A11y smoke: axe serious, critical and color-contrast (AUT-482)', () => {

  for (const route of A11Y_SMOKE_ROUTES) {
    test(`${route.name} has no serious, critical or contrast violations`, { tag: ['@smoke'] }, async ({ page }) => {
      await openRoute(page, route);
      await expectNoCriticalA11yViolations(page);
    });
  }
});

/** AUT-659: pages that carry the most colours (status badges, tables, dialogs, forms), scanned in the dark theme. */
const DARK_THEME_ROUTES = [
  'sales order detail',
  'customer detail',
  'workshop order detail',
  'workshop board',
  'settings: finance',
  'customers list with add customer dialog open',
  'inventory list',
  'vehicle stock list',
];

/** Fails loudly when a route is renamed, instead of silently dropping it from the dark-theme scan. */
function darkThemeRoute(name: string): A11ySmokeRoute {
  const route = A11Y_SMOKE_ROUTES.find((candidate) => candidate.name === name);
  if (!route) throw new Error(`No a11y smoke route named "${name}"`);
  return route;
}

test.describe('A11y smoke: dark theme contrast (AUT-659)', () => {
  // The theme is "system" by default, so the emulated colour scheme switches it.
  test.use({ colorScheme: 'dark' });

  for (const route of DARK_THEME_ROUTES.map(darkThemeRoute)) {
    test(`${route.name} has no serious, critical or contrast violations in dark`, async ({ page }) => {
      await openRoute(page, route);
      await expect(page.locator('html')).toHaveClass(/\bdark\b/);
      await expectNoCriticalA11yViolations(page);
    });
  }
});

test.describe('A11y smoke: reflow at 320px (WCAG 1.4.10)', () => {
  for (const route of A11Y_SMOKE_ROUTES) {
    test(`${route.name} reflow at 320px`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 800 });
      // Below md the sidebar is a closed sheet, so 320px measures the page content on its own.
      await route.mock(page);
      // The dialog is not opened here: this check measures the page layout, not the dialog.
      await new AutoCorePage(page, route.name).navigate(route.path);
      // Dialog routes are measured without `open` at 320px (see comment above).
      if (!route.open) {
        await route.ready(page);
      }
      await settleA11yPage(page);

      const overflow = await measureOverflow(page);
      await test.info().attach('reflow-320-overflow', {
        body: JSON.stringify(overflow, null, 2),
        contentType: 'application/json',
      });
      if (REFLOW_320_GATED_ROUTES.has(route.name)) {
        await expectNoHorizontalScroll(page);
      }
    });
  }
});

test.describe('A11y smoke: 200% zoom on the key pages (WCAG 1.4.4)', () => {
  // 200% zoom on a 1280 CSS px desktop leaves a 640 CSS px layout viewport.
  for (const route of A11Y_SMOKE_ROUTES.filter((candidate) => candidate.keyPage)) {
    test(`${route.name} does not scroll horizontally at 200% zoom`, async ({ page }) => {
      await page.setViewportSize({ width: 640, height: 800 });
      await openRoute(page, route);
      await expectNoHorizontalScroll(page);
    });
  }
});
