import type { Page } from '@playwright/test';
import { AutoCorePage } from '../pom/AutoCorePage';

/** The sale form and the margin report list employees for the seller picker (AUT-1737); specs that do not care mock an empty roster. */
export async function mockNoEmployees(page: Page): Promise<void> {
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [], meta: { total: 0, page: 1, limit: 100, pageSize: 100, totalPages: 0, pageCount: 0 } }),
    }),
  );
}
