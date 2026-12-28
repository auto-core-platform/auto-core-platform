import type { Page } from '@playwright/test';

const PROVIDER_CHECKS = /\/api\/(vehicles\/identity-lookup(\?.*)?|workshop\/registration-intakes\/availability)$/;

/** AUT-3644: the vehicle dialog and file ask for data providers; specs not about them have none. */
export async function mockNoDataProviders(page: Page) {
  await page.context().route(PROVIDER_CHECKS, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"available":false,"suggestion":null}' }),
  );
}
