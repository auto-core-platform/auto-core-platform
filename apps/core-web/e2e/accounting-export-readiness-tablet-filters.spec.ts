import { test, expect } from '@playwright/test';
import { mockAccountingExportReadiness } from './utils/accounting-export-readiness-mocks';
import { trackErrors } from './utils/track-errors';

const FILTER_IDS = ['readiness-entity', 'readiness-from', 'readiness-to', 'readiness-reason', 'readiness-kind'];

const CASES = [
  { label: '768', width: 768, height: 1024, collapsed: false },
  { label: '1024', width: 1024, height: 1366, collapsed: false },
  { label: '768-collapsed', width: 768, height: 1024, collapsed: true },
  { label: '1024-collapsed', width: 1024, height: 1366, collapsed: true },
  { label: '375', width: 375, height: 812, collapsed: false },
];

test.describe('Accounting export readiness filters on tablet and phone (AUT-1300)', () => {
  test.use({ hasTouch: true });

  for (const { label, width, height, collapsed } of CASES) {
    test(`${label}px: all five filters readable, nothing overlaps or overflows`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await page.setViewportSize({ width, height });
      // The sidebar starts collapsed below 1024 px (AUT-1457), so each case stores its choice explicitly.
      await page.addInitScript((isCollapsed) => window.localStorage.setItem('acp:sidebar-collapsed', String(isCollapsed)), collapsed);
      await mockAccountingExportReadiness(page, {
        documents: [
          { id: 'inv-1', number: 'RE-2026-0001', date: '2026-12-02' },
          { id: 'inv-2', number: 'RE-2026-0002', date: '2026-12-03' },
        ],
        session: { role: 'ACCOUNTING' },
      });
      await page.goto('/finance/accounting-export-readiness');
      await page.waitForLoadState('networkidle');
      await page.locator('#readiness-from').fill('01.12.2026');
      await page.locator('#readiness-to').fill('31.12.2026');

      // Polled so the sidebar transition has settled before the layout is judged.
      const layoutProblems = async () => {
        const boxes = [];
        for (const id of FILTER_IDS) boxes.push((await page.locator(`#${id}`).boundingBox())!);
        const problems: string[] = [];
        boxes.forEach((a, i) => {
          // Wide enough for a date plus its calendar button, or a readable select value.
          if (a.width < 120) problems.push(`${FILTER_IDS[i]} width ${a.width}`);
          boxes.slice(i + 1).forEach((b, j) => {
            if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) {
              problems.push(`${FILTER_IDS[i]} overlaps ${FILTER_IDS[i + 1 + j]}`);
            }
          });
        });
        return problems;
      };
      for (const id of FILTER_IDS) await expect(page.locator(`#${id}`)).toBeVisible();
      if (collapsed) {
        await expect.poll(async () => (await page.locator('#readiness-entity').boundingBox())!.x, { message: 'sidebar collapsed' }).toBeLessThan(200);
      }
      await expect.poll(layoutProblems).toEqual([]);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, 'horizontal overflow').toBeLessThanOrEqual(0);
      expect(errors, 'console, page and network errors').toEqual([]);
      await testInfo.attach(`accounting-export-readiness-filters-de-${label}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }
});
