import { test, expect } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockLegalEntity } from './utils/mock-factories';
import { mockAccountingExportReadiness } from './utils/accounting-export-readiness-mocks';

const DECEMBER_DOCUMENTS = [
  { id: 'inv-1', number: 'RE-2026-0001', date: '2026-12-02' },
  { id: 'inv-2', number: 'RE-2026-0002', date: '2026-12-03' },
];

test.describe('Accounting export readiness as ACCOUNTING (AUT-1289)', () => {
  test('ACCOUNTING opens the page, sees the legal entity and documents, with no console or network errors', async ({ page }, testInfo) => {
    const consoleErrors: string[] = [];
    const failedResponses: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('response', (response) => {
      if (response.url().includes('/api/') && response.status() >= 400) {
        failedResponses.push(`${response.status()} ${response.url()}`);
      }
    });

    await mockAccountingExportReadiness(page, {
      documents: DECEMBER_DOCUMENTS,
      session: { role: 'ACCOUNTING' },
    });

    await page.goto('/finance/accounting-export-readiness');
    await page.waitForLoadState('networkidle');

    await expect(
      page.getByRole('heading', {
        level: 1,
        name: 'Buchhaltungsexport-Bereitschaft',
      }),
    ).toBeVisible();
    await expect(page.getByText('Werkstatt GmbH').first()).toBeVisible();
    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    await expect(page.getByText('RE-2026-0002')).toBeVisible();

    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);

    await testInfo.attach('accounting-export-readiness-accounting-role-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  for (const scenario of [
    {
      status: 403,
      body: '{}',
      name: 'no-access',
      heading: 'Kein Zugriff',
      retry: false,
      link: false,
    },
    {
      status: 500,
      body: '{}',
      name: 'load-error',
      heading: 'Rechtsträger konnten nicht geladen werden.',
      retry: true,
      link: false,
    },
    {
      status: 200,
      body: '[]',
      name: 'no-legal-entities',
      heading: 'Keine Rechtsträger vorhanden. Legen Sie einen Rechtsträger an.',
      retry: false,
      link: true,
    },
  ]) {
    test(`legal entities answer ${scenario.status}${scenario.link ? ' with an empty list' : ''}: the page shows ${scenario.name} instead of a locked picker (AUT-1290)`, async ({
      page,
    }, testInfo) => {
      await mockAccountingExportReadiness(page, {
        documents: [],
        session: { role: 'ACCOUNTING' },
      });
      // Registered last, so it wins over the helper's legal-entities mock.
      await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
        route.fulfill({
          status: scenario.status,
          contentType: 'application/json',
          body: scenario.body,
        }),
      );

      await page.goto('/finance/accounting-export-readiness');

      await expect(page.getByText(scenario.heading, { exact: true })).toBeVisible();
      await expect(page.getByText('Wählen Sie einen Rechtsträger')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toHaveCount(scenario.retry ? 1 : 0);

      if (scenario.link) {
        await expect(page.getByRole('link', { name: 'Rechtsträger-Einstellungen öffnen' })).toHaveAttribute(
          'href',
          '/settings/legal-entities',
        );
      }

      await testInfo.attach(`accounting-export-readiness-legal-entities-${scenario.link ? 'empty' : scenario.status}-de`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }
});

const AT_ENTITY = createMockLegalEntity({
  id: 'legal-entity-at',
  name: 'Werkstatt Wien GmbH',
  country_iso: 'AT',
});

const PROFILE_MISMATCH_READINESS = {
  exportProfile: { configured: true, canGenerate: false },
  summary: {
    documentCount: 1,
    exportableCount: 0,
    blockedCount: 1,
    documentKinds: [],
    reasons: [{ code: 'EXPORT_PROFILE_COUNTRY_MISMATCH', documentCount: 1 }],
  },
  tenantWideBlockers: [
    {
      code: 'EXPORT_PROFILE_COUNTRY_MISMATCH',
      message: 'Export profile DATEV (Germany) does not match the legal entity in Austria. Choose RZL or BMD.',
    },
  ],
  data: [
    {
      id: 'inv-at-1',
      kind: 'INVOICE',
      number: 'RE-2026-0101',
      date: '2026-12-02',
      site: null,
      status: 'BLOCKED',
      blockers: [{ code: 'EXPORT_PROFILE_COUNTRY_MISMATCH', message: 'mismatch' }],
      href: '/sales/invoices/inv-at-1',
    },
  ],
  meta: { total: 1, page: 1, limit: 25, pageCount: 1 },
};

test.describe('Accounting export readiness profile country mismatch (AUT-1294)', () => {
  for (const [locale, notice, link, chip] of [
    ['de', 'Exportprofil passt nicht zum Land des Rechtsträgers.', 'Exportprofil öffnen', 'Exportprofil ≠ Land'],
    ['en', "Export profile does not match the legal entity's country.", 'Open export profile', 'Profile ≠ country'],
  ] as const) {
    test(`AT legal entity with a DATEV profile shows one configuration notice (${locale})`, async ({ page }, testInfo) => {
      const consoleErrors: string[] = [];
      const failedResponses: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });
      page.on('response', (response) => {
        if (response.url().includes('/api/') && response.status() >= 400) {
          failedResponses.push(`${response.status()} ${response.url()}`);
        }
      });

      await mockAccountingExportReadiness(page, {
        documents: [],
        session: { role: 'ACCOUNTING', locale },
        entity: AT_ENTITY,
        response: PROFILE_MISMATCH_READINESS,
      });

      await page.setViewportSize({ width: 375, height: 800 });
      await page.goto('/finance/accounting-export-readiness');
      await page.waitForLoadState('networkidle');

      await expect(page.getByText(notice)).toHaveCount(1);
      const settingsLink = page.getByRole('link', { name: link });
      await expect(settingsLink).toHaveAttribute('href', '/settings/finance?subtab=accounting-export');
      expect((await settingsLink.boundingBox())?.height).toBeGreaterThanOrEqual(44);

      await testInfo.attach(`accounting-export-readiness-profile-mismatch-${locale}-375`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });

      // The reason column is hidden at 375px, so the row chip is checked on desktop.
      await page.setViewportSize({ width: 1280, height: 900 });
      const row = page.getByRole('row', { name: /RE-2026-0101/ });
      await expect(row.getByText(chip)).toBeVisible();
      await expect(page.getByText(notice)).toHaveCount(1);
      await testInfo.attach(`accounting-export-readiness-profile-mismatch-${locale}-desktop`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });

      expect(failedResponses, 'failed API responses').toEqual([]);
      expect(consoleErrors, 'console errors').toEqual([]);
    });
  }
});
