import { test, expect, type Page } from './fixtures/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { mockAccountingExportReadiness } from './utils/accounting-export-readiness-mocks';
import { trackErrors } from './utils/track-errors';
import { expectNoPageScroll, pageOverflow } from './utils/phone-layout';
import {
  createMockAccountingExportPreview,
  createMockAccountingExportRun,
  createMockAccountingProfile,
  createMockFinanceSettings,
  createMockLegalEntity,
  createMockListResponse,
} from './utils/mock-factories';

const ENTITY = createMockLegalEntity({ id: 'legal-entity-de', name: 'Werkstatt GmbH' });
const PERIOD = { dateFrom: '2026-11-01', dateTo: '2026-11-30' };
const SETTINGS_URL = `/settings/finance?subtab=accounting-export&legalEntityId=${ENTITY.id}&dateFrom=${PERIOD.dateFrom}&dateTo=${PERIOD.dateTo}&preview=1`;
const UNCHANGED = { added: [], changed: [], cancelled: [] };
const CANCELLED = {
  ...UNCHANGED,
  cancelled: [{ id: 'bill-7', kind: 'PURCHASE_INVOICE', number: 'ER-2026-007', date: '2026-11-12' }],
};
const SUMMARY_DE = 'Seitdem geändert: 1 storniert, 0 geändert, 0 neu';

async function json(page: Page, path: string, body: () => unknown, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body()) }),
  );
}

/** One run exists once generated; `cancel()` then cancels one of its documents. */
async function installExportMocks(page: Page) {
  const state = { exported: false, cancelled: false };
  const changes = () => (state.cancelled ? CANCELLED : UNCHANGED);
  const run = () => ({
    ...createMockAccountingExportRun({ legalEntityId: ENTITY.id, ...PERIOD, documentCount: 40 }),
    changesSinceRun: changes(),
  });
  await ensureDefaultScopeContextHandshake(page);
  await json(page, '/api/me/sites', () => []);
  await json(page, '/api/saved-views', () => []);
  await json(page, '/api/finance/settings', () => createMockFinanceSettings({ lock_date: '2026-11-30T00:00:00.000Z' }));
  await json(page, '/api/finance/revenue-groups', () => []);
  await json(page, '/api/brands', () => createMockListResponse([]));
  await json(page, '/api/tenant-members', () => createMockListResponse([]));
  await json(page, '/api/legal-entities', () => [ENTITY]);
  await json(page, '/api/finance/accounting-export-readiness/drafts', () => ({ purchaseInvoices: 0, creditNotes: 0 }));
  await json(page, `/api/legal-entities/${ENTITY.id}/accounting-profile`, () =>
    createMockAccountingProfile({ legal_entity_id: ENTITY.id, is_enabled: true }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-exports'), (route) => {
    const created = route.request().method() === 'POST';
    if (created) state.exported = true;
    return route.fulfill({
      status: created ? 201 : 200,
      contentType: 'application/json',
      body: JSON.stringify(created ? run() : createMockListResponse(state.exported ? [run()] : [])),
    });
  });
  await json(page, '/api/finance/accounting-exports/preview', () =>
    createMockAccountingExportPreview({
      legalEntityId: ENTITY.id,
      ...PERIOD,
      overlaps: state.exported
        ? [{ ...run(), fileSha256: run().sha256, changesSinceRun: changes() }]
        : [],
    }),
  );
  await json(page, '/api/finance/accounting-exports/export-run-1', () => ({
    ...run(),
    profileSnapshot: {},
    documentManifest: [],
    documents: [],
    grossTotal: null,
    leftOutDocuments: [],
    siteIds: [],
  }));
  return {
    cancel: () => {
      state.cancelled = true;
    },
  };
}

async function exportOnce(page: Page) {
  await page.goto(SETTINGS_URL);
  await page.getByRole('button', { name: 'Erstellen', exact: true }).click();
  await expect(page.getByText('Unverändert', { exact: true }).filter({ visible: true })).toBeVisible();
}

test.describe('Changes after an accounting export (AUT-2888)', () => {
  test('export, cancel a document: history, detail and the second-export dialog say so', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const mocks = await installExportMocks(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await exportOnce(page);
    await page.getByRole('cell', { name: 'Unverändert' }).evaluate((node) => node.scrollIntoView({ block: 'center' }));
    await testInfo.attach('export-history-unchanged-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    mocks.cancel();
    await page.reload();
    await page.getByRole('button', { name: 'Vorschau', exact: true }).click();
    const hint = page.getByRole('cell', { name: SUMMARY_DE });
    await expect(hint).toBeVisible();
    await hint.evaluate((node) => node.scrollIntoView({ block: 'center' }));
    await testInfo.attach('export-history-changed-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    await hint.click();
    const detail = page.getByRole('dialog').getByTestId('accounting-export-changes');
    await expect(detail).toContainText('ER-2026-007');
    await testInfo.attach('export-run-detail-cancelled-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Erstellen', exact: true }).click();
    const overlap = page.getByRole('alertdialog');
    await expect(overlap).toContainText(SUMMARY_DE);
    await expect(overlap).toContainText('ER-2026-007');
    await expect(page.getByText(/accountingExport\./)).toHaveCount(0);
    await testInfo.attach('export-overlap-dialog-changes-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors, 'console and network errors').toEqual([]);
  });

  test('phone: the second-export dialog stays usable at 375px', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const mocks = await installExportMocks(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await exportOnce(page);
    mocks.cancel();
    await page.reload();
    await page.getByRole('button', { name: 'Vorschau', exact: true }).click();
    const hint = page.getByText(SUMMARY_DE).filter({ visible: true });
    await expect(hint).toBeVisible();
    await hint.evaluate((node) => node.scrollIntoView({ block: 'center' }));
    await testInfo.attach('export-history-changed-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    await page.getByRole('button', { name: 'Erstellen', exact: true }).click();
    const overlap = page.getByRole('alertdialog');
    await expect(overlap).toContainText(SUMMARY_DE);
    await expect(overlap.getByRole('button', { name: /Abbrechen/ })).toBeInViewport();
    // Not expectNoPageScroll: the toast list slides in from past the right edge.
    expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0);
    await testInfo.attach('export-overlap-dialog-changes-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors, 'console and network errors').toEqual([]);
  });
});

const DOCUMENTS = [
  { id: 'inv-1', number: 'RE-2026-0001', date: '2026-11-03' },
  { id: 'inv-2', number: 'RE-2026-0002', date: '2026-11-20' },
];

/** The mock rows carry no export state; `inv-1` was exported, `inv-2` not. */
async function installReadinessMocks(page: Page, locale: 'de' | 'en', allExported = false) {
  const requested: (string | null)[] = [];
  await mockAccountingExportReadiness(page, { documents: DOCUMENTS, session: { role: 'ACCOUNTING', locale } });
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-export-readiness'), async (route) => {
    const status = new URL(route.request().url()).searchParams.get('exportStatus');
    requested.push(status);
    const rows = DOCUMENTS.map((document, index) => ({
      ...document,
      kind: 'INVOICE',
      site: null,
      partyName: null,
      grossTotal: '119.00',
      status: 'EXPORTABLE',
      blockers: [],
      href: `/sales/invoices/${document.id}`,
      exportedAt: index === 0 || allExported ? '2026-12-05T09:00:00.000Z' : null,
      changedSinceExport: false,
    })).filter((row) => !status || (status === 'EXPORTED') === (row.exportedAt !== null));
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        legalEntityId: 'le-1',
        ...PERIOD,
        periodClosed: true,
        lockDate: PERIOD.dateTo,
        exportProfile: { configured: true, canGenerate: true, gaps: [] },
        summary: { documentCount: 2, exportableCount: 2, blockedCount: 0, exportableGross: '238.00', blockedGross: '0.00', documentKinds: [], reasons: [] },
        tenantWideBlockers: [],
        data: rows,
        meta: { total: rows.length, page: 1, limit: 25, pageCount: 1 },
      }),
    });
  });
  return requested;
}

const READINESS_URL = `/finance/accounting-export-readiness?legalEntityId=le-1&dateFrom=${PERIOD.dateFrom}&dateTo=${PERIOD.dateTo}`;

test.describe('Export status on readiness (AUT-2888)', () => {
  for (const { locale, width, filter, option, exported } of [
    { locale: 'de', width: 1280, filter: 'Exportstatus', option: 'Noch nicht exportiert', exported: /Exportiert am/ },
    { locale: 'de', width: 375, filter: 'Exportstatus', option: 'Noch nicht exportiert', exported: /Exportiert am/ },
    { locale: 'en', width: 1280, filter: 'Export status', option: 'Not exported yet', exported: /Exported on/ },
  ] as const) {
    test(`shows and filters the export status (${locale}, ${width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const requested = await installReadinessMocks(page, locale);
      await page.setViewportSize({ width, height: 900 });
      await page.goto(READINESS_URL);

      await expect(page.getByText(exported).filter({ visible: true })).toHaveCount(1);
      await testInfo.attach(`readiness-export-status-${locale}-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

      await page.getByRole('combobox', { name: filter }).click();
      await page.getByRole('option', { name: option }).click();
      await expect(page.getByText('RE-2026-0001').filter({ visible: true })).toHaveCount(0);
      await expect(page.getByText('RE-2026-0002').filter({ visible: true })).toBeVisible();
      expect(requested.at(-1)).toBe('NOT_EXPORTED');
      await expect(page).toHaveURL(/exportStatus=NOT_EXPORTED/);
      await expectNoPageScroll(page);
      await testInfo.attach(`readiness-not-exported-filter-${locale}-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
      expect(errors, 'console and network errors').toEqual([]);
    });
  }

  test('nothing left to export: the filtered list is empty and resets', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await installReadinessMocks(page, 'de', true);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${READINESS_URL}&exportStatus=NOT_EXPORTED`);

    const reset = page.getByRole('button', { name: 'Filter zurücksetzen' });
    await expect(reset).toBeVisible();
    await testInfo.attach('readiness-not-exported-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    await reset.click();
    await expect(page).not.toHaveURL(/exportStatus/);
    await expect(page.getByText('RE-2026-0001').filter({ visible: true })).toBeVisible();
    expect(errors, 'console and network errors').toEqual([]);
  });
});
