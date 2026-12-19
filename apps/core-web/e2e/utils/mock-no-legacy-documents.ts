import type { Page } from '@playwright/test';
import { AutoCorePage } from '../pom/AutoCorePage';

/** The customer detail asks for prior-system documents to decide on its history tab (AUT-2676): none here. */
export async function mockNoLegacyDocuments(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/legacy-documents'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], next_cursor: null }) }),
  );
}
