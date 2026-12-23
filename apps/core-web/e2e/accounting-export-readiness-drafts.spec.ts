import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';
import { mockCursorList } from './utils/cursor-list-mock';
import { createMockFinanceSettings, createMockLegalEntity, createMockListResponse } from './utils/mock-factories';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';

const DRAFTS = { purchaseInvoices: 1, creditNotes: 1 };
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

function collectErrors(page: Page) {
  const errors = { console: [] as string[], failed: [] as string[] };
  page.on('console', (message) => {
    if (message.type() === 'error') errors.console.push(message.text());
  });
  page.on('pageerror', (error) => errors.console.push(error.message));
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) {
      errors.failed.push(`${response.status()} ${response.url()}`);
    }
  });
  return errors;
}

for (const { locale, width, title, bills, credits } of [
  { locale: 'de', width: 1280, title: '2 Entwürfe im Zeitraum sind noch nicht gebucht', bills: 'Eingangsrechnungen: 1', credits: 'Gutschriften: 1' },
  { locale: 'de', width: 375, title: '2 Entwürfe im Zeitraum sind noch nicht gebucht', bills: 'Eingangsrechnungen: 1', credits: 'Gutschriften: 1' },
  { locale: 'en', width: 375, title: '2 drafts in this period are not booked yet', bills: 'Incoming invoices: 1', credits: 'Credit notes: 1' },
]) {
  test(`AUT-2894: readiness names the drafts of the period with links (${locale}, ${width})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const errors = collectErrors(page);
    await mockAccountingReadinessPage(page, undefined, { drafts: DRAFTS, session: { role: 'ACCOUNTING', locale } });

    await page.goto('/finance/accounting-export-readiness');

    const notice = page.getByTestId('accounting-export-draft-notice');
    await expect(notice.getByText(title)).toBeVisible();
    await expect(notice.getByRole('link', { name: bills })).toHaveAttribute('href', '/purchase-bills?filter_status=DRAFT');
    const creditLink = notice.getByRole('link', { name: credits });
    await expect(creditLink).toHaveAttribute('href', '/finance/credit-notes?filter_status=DRAFT');
    await expect.poll(async () => (await creditLink.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await notice.scrollIntoViewIfNeeded();
    await testInfo.attach(`readiness-drafts-hint-${locale}-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors.failed, 'failed API responses').toEqual([]);
    expect(errors.console, 'console errors').toEqual([]);
  });
}

test('AUT-2894: the credit note link opens the list filtered to drafts', async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await mockAccountingReadinessPage(page, undefined, { drafts: DRAFTS });
  await mockCursorList(page, { path: '/api/credit-notes', rows: [] });

  await page.goto('/finance/accounting-export-readiness');
  await page.getByTestId('accounting-export-draft-notice').getByRole('link', { name: 'Gutschriften: 1' }).click();

  await expect(page).toHaveURL(/\/finance\/credit-notes\?filter_status=DRAFT/);
  await expect(page.getByRole('heading', { level: 1, name: 'Gutschriften' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Entwurf/ })).toHaveAttribute('aria-pressed', 'true');
  await testInfo.attach('readiness-drafts-link-credit-notes-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  expect(errors.failed, 'failed API responses').toEqual([]);
  expect(errors.console, 'console errors').toEqual([]);
});

test('AUT-2894: without drafts the readiness page shows no hint', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 900 });
  const errors = collectErrors(page);
  await mockAccountingReadinessPage(page);

  const counted = page.waitForResponse(/accounting-export-readiness\/drafts/);
  await page.goto('/finance/accounting-export-readiness');
  await counted;
  await expect(page.getByText('RE-2026-0001').first()).toBeVisible();

  await expect(page.getByTestId('accounting-export-draft-notice')).toHaveCount(0);
  await testInfo.attach('readiness-drafts-none-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  expect(errors.failed, 'failed API responses').toEqual([]);
  expect(errors.console, 'console errors').toEqual([]);
});

async function mockFinanceSettingsPage(page: Page, drafts: typeof DRAFTS, onDraftsRequest: (params: URLSearchParams) => void) {
  const entity = createMockLegalEntity({ id: 'le-1', name: 'Werkstatt GmbH', country_iso: 'AT' });
  await ensureDefaultScopeContextHandshake(page);
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/revenue-groups']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])));
  }
  for (const path of ['/api/brands', '/api/tenant-members', '/api/finance/accounting-exports']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(createMockListResponse([]))));
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) => route.fulfill(json([entity])));
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/finance\/settings.*/), (route) =>
    route.fulfill(
      json({
        ...createMockFinanceSettings({ legal_entity_id: entity.id, lock_date: null }),
        legal_entities: [{ id: entity.id, name: entity.name }],
      }),
    ),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-export-readiness/drafts'), (route) => {
    onDraftsRequest(new URL(route.request().url()).searchParams);
    return route.fulfill(json(drafts));
  });
}

for (const { name, width, drafts } of [
  { name: 'hint', width: 1280, drafts: DRAFTS },
  { name: 'hint', width: 375, drafts: DRAFTS },
  { name: 'none', width: 375, drafts: { purchaseInvoices: 0, creditNotes: 0 } },
]) {
  test(`AUT-2894: the lock date confirmation (${name}, ${width}) reports drafts and does not block`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 });
    const errors = collectErrors(page);
    let requested: URLSearchParams | undefined;
    await mockFinanceSettingsPage(page, drafts, (params) => (requested = params));

    await page.goto('/settings/finance');
    await page.getByRole('button', { name: 'Ende Vormonat' }).click();
    const counted = page.waitForResponse(/accounting-export-readiness\/drafts/);
    await page.getByRole('button', { name: 'Änderungen speichern' }).click();
    await counted;

    const dialog = page.getByRole('alertdialog');
    const notice = dialog.getByTestId('accounting-export-draft-notice');
    if (name === 'hint') {
      await expect(notice.getByText('2 Entwürfe im Zeitraum sind noch nicht gebucht')).toBeVisible();
      await expect(notice.getByRole('link', { name: 'Eingangsrechnungen: 1' })).toBeVisible();
    } else {
      await expect(dialog).toBeVisible();
      await expect(notice).toHaveCount(0);
    }
    await expect(dialog.getByRole('button', { name: 'Sperre bestätigen' })).toBeEnabled();
    // Without a stored lock date every draft up to the new one counts.
    await expect.poll(() => requested?.get('legalEntityId')).toBe('le-1');
    await expect.poll(() => requested?.has('dateFrom')).toBe(false);
    await testInfo.attach(`lock-date-dialog-drafts-${name}-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors.failed, 'failed API responses').toEqual([]);
    expect(errors.console, 'console errors').toEqual([]);
  });
}
