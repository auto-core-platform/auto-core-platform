import { test, expect, type Page } from '@playwright/test';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';
import { AutoCorePage } from './pom/AutoCorePage';
import { collectFlowErrors } from './helpers/flow-errors';
import {
  createMockAccountingProfile,
  createMockFinanceSettings,
  createMockLegalEntity,
  createMockListResponse,
} from './utils/mock-factories';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import deSettings from '../../../locales/de/settings.json' with { type: 'json' };
import deFinance from '../../../locales/de/finance.json' with { type: 'json' };

const MARGIN_TEXT =
  'Mit diesem Profil nicht buchbar (z. B. Differenzbesteuerung, 0 %). Fehlt in der Datei, bitte manuell buchen.';
const HINT_NAME = /^Was tun\? Hinweis zum Grund Nicht unterstützter Steuermodus/;
const READINESS_URL = '/finance/accounting-export-readiness';
const SETTINGS_HREF = '/settings/finance?subtab=accounting-export&legalEntityId=le-1';

const BLOCKED_DOCUMENTS = [
  { id: 'inv-margin', number: 'RE-2026-0001', status: 'BLOCKED' as const, blockerCode: 'UNSUPPORTED_EXPORT_TAX_MODE' },
  { id: 'inv-cancelled', number: 'RE-2026-0002', status: 'BLOCKED' as const, blockerCode: 'CANCELLED_DOCUMENT' },
  { id: 'inv-owner', number: 'RE-2026-0003', status: 'BLOCKED' as const, blockerCode: 'MISSING_OWNERSHIP_EVIDENCE' },
];

/** Opens the readiness page with the blocked documents and one chip per reason. */
function openBlocked(page: Page) {
  return mockAccountingReadinessPage(page, BLOCKED_DOCUMENTS, {
    summary: {
      reasons: BLOCKED_DOCUMENTS.map((doc) => ({ code: doc.blockerCode, documentCount: 1 })),
    },
    // The profile link is offered to roles that may open the profile (AUT-2297).
    session: { role: 'ADMIN' },
  });
}

test.describe('Accounting export readiness: what to do per blocker (AUT-1296)', () => {
  test('WHEN a margin-scheme invoice is blocked THEN chip hint and row say what to do and link to the export profile', { tag: ['@golden-vehicle'] }, async ({ page }, testInfo) => {
    const { consoleErrors, failedResponses } = await openBlocked(page);
    await test.step('chip hint and row say what to do, the link opens the export profile', async () => {
      await page.goto(READINESS_URL);
      await page.waitForLoadState('networkidle');

      const row = page.getByRole('row', { name: /RE-2026-0001/ });
      await expect(row.getByText('Nicht unterstützter Steuermodus')).toBeVisible();
      await row.getByText('Was tun?').click();
      await expect(row.getByText(MARGIN_TEXT)).toBeVisible();
      await expect(row.getByRole('link', { name: 'Exportprofil öffnen' })).toHaveAttribute('href', SETTINGS_HREF);
      // A reason that needs no action has a note but no link.
      const cancelledRow = page.getByRole('row', { name: /RE-2026-0002/ });
      await cancelledRow.getByText('Was tun?').click();
      await expect(cancelledRow.getByText('Stornierte Rechnung: fehlt in der Datei. Nur bei Bedarf manuell buchen.')).toBeVisible();
      await expect(cancelledRow.getByRole('link')).toHaveCount(0);

      await page.getByRole('button', { name: HINT_NAME }).focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog', { name: /Nicht unterstützter Steuermodus/ }).getByText(MARGIN_TEXT)).toBeVisible();
      await testInfo.attach('what-to-do-margin-hint-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await page.keyboard.press('Escape');
      await row.getByRole('link', { name: 'Exportprofil öffnen' }).click();
      await expect(page).toHaveURL(/\/settings\/finance\?subtab=accounting-export&legalEntityId=le-1/);
      expect(failedResponses, 'failed API responses').toEqual([]);
      expect(consoleErrors, 'console errors').toEqual([]);
    });

    await test.step("Enter on 'Was tun?' in a row opens the text and the page stays", async () => {
      await page.goto(READINESS_URL);
      await page.waitForLoadState('networkidle');

      const row = page.getByRole('row', { name: /RE-2026-0001/ });
      await row.getByText('Was tun?').focus();
      await page.keyboard.press('Enter');
      await expect(row.getByText(MARGIN_TEXT)).toBeVisible();
      await expect(page).toHaveURL(/\/finance\/accounting-export-readiness/);
      await testInfo.attach('what-to-do-row-keyboard-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });

  test.describe('phone', () => {
    test.use({ viewport: { width: 375, height: 900 }, hasTouch: true });

    test('WHEN opened at 375px THEN hint, row text and links are reachable with 44px targets', async ({ page }, testInfo) => {
      await openBlocked(page);
      await page.goto(READINESS_URL);
      await page.waitForLoadState('networkidle');

      const hint = page.getByRole('button', { name: HINT_NAME });
      const hintBox = await hint.boundingBox();
      expect(hintBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(hintBox?.width ?? 0).toBeGreaterThanOrEqual(44);
      await hint.click();
      await expect(page.getByRole('dialog', { name: /Nicht unterstützter Steuermodus/ }).getByText(MARGIN_TEXT)).toBeVisible();
      await testInfo.attach('what-to-do-margin-hint-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await page.keyboard.press('Escape');

      const card = page.getByText('RE-2026-0001').locator('xpath=ancestor::*[.//a[normalize-space()="Exportprofil öffnen"]][1]');
      const settingsLink = card.getByRole('link', { name: 'Exportprofil öffnen' });
      await expect(settingsLink).toBeVisible();
      await expect(settingsLink).toHaveAttribute('href', SETTINGS_HREF);
      const linkBox = await settingsLink.boundingBox();
      expect(linkBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      await card.getByText('Was tun?').tap();
      await expect(card.getByText(MARGIN_TEXT)).toBeVisible();
      await settingsLink.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await expect(settingsLink).toBeInViewport({ ratio: 1 });
      await testInfo.attach('what-to-do-margin-row-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });

  test.describe('tablet touch and desktop mouse targets (AUT-2299)', () => {
    const CASES = [
      { name: 'tablet-768', width: 768, height: 1024, hasTouch: true },
      { name: 'desktop-1440', width: 1440, height: 900, hasTouch: false },
    ];
    for (const { name, width, height, hasTouch } of CASES) {
      test.describe(name, () => {
        test.use({ viewport: { width, height }, hasTouch });

        test(`WHEN opened at ${width}px ${hasTouch ? 'with touch' : 'with a mouse'} THEN what-to-do, link, chips and hint are ${hasTouch ? 'at least 44px with an 8px gap' : 'compact'}`, async ({ page }, testInfo) => {
          const { consoleErrors, failedResponses } = await openBlocked(page);
          await page.goto(`${READINESS_URL}?dateFrom=2026-12-01&dateTo=2026-12-31`);
          await page.waitForLoadState('networkidle');

          const row = page.getByRole('row', { name: /RE-2026-0001/ });
          const summary = row.locator('summary').first();
          const link = row.getByRole('link', { name: 'Exportprofil öffnen' });
          const ownerLink = page.getByRole('row', { name: /RE-2026-0003/ }).getByRole('link', { name: 'Beleg öffnen' });
          const chip = page.getByRole('button', { name: /^Nicht unterstützter Steuermodus/ }).first();
          const hint = page.getByRole('button', { name: HINT_NAME }).first();
          const lockLink = page.getByRole('link', { name: deFinance.accountingExportReadiness.lockSettingsLink });
          await row.scrollIntoViewIfNeeded();
          const [summaryBox, linkBox] = [(await summary.boundingBox())!, (await link.boundingBox())!];
          if (hasTouch) {
            for (const target of [summary, link, ownerLink, chip, hint]) {
              expect((await target.boundingBox())!.height, 'target height').toBeGreaterThanOrEqual(44);
            }
            if (await lockLink.count()) expect((await lockLink.first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
            expect(linkBox.y - (summaryBox.y + summaryBox.height), 'gap').toBeGreaterThanOrEqual(8);
          } else {
            expect(summaryBox.height).toBeLessThan(32);
            expect(linkBox.height).toBeLessThan(32);
            expect((await chip.boundingBox())!.height).toBeLessThan(44);
          }
          await testInfo.attach(`readiness-touch-targets-de-${width}`, {
            body: await row.screenshot(),
            contentType: 'image/png',
          });
          expect(failedResponses, 'failed API responses').toEqual([]);
          expect(consoleErrors, 'console errors').toEqual([]);
        });
      });
    }
  });

  test.describe('country reason (AUT-1297)', () => {
    const COUNTRY_LABEL = deFinance.accountingExportReadiness.blockers.UNSUPPORTED_EXPORT_COUNTRY;
    const COUNTRY_TEXT = deFinance.accountingExportReadiness.whatToDo.UNSUPPORTED_EXPORT_COUNTRY;
    const COUNTRY_DOCUMENTS = [
      { id: 'inv-country', number: 'RE-2026-0001', status: 'BLOCKED' as const, blockerCode: 'UNSUPPORTED_EXPORT_COUNTRY' },
    ];

    async function openCountry(page: Page) {
      return mockAccountingReadinessPage(page, COUNTRY_DOCUMENTS, {
        summary: { reasons: [{ code: 'UNSUPPORTED_EXPORT_COUNTRY', documentCount: 1 }] },
        session: { role: 'ADMIN' },
      });
    }

    async function expectCountryReason(page: Page) {
      expect(COUNTRY_LABEL).not.toMatch(/außerhalb|Deutschland/);
      expect(COUNTRY_TEXT).toContain('DATEV: DE, RZL/BMD: AT');
      await expect(page.getByRole('button', { name: new RegExp(`^${COUNTRY_LABEL} 1`) })).toBeVisible();
      const row = page.getByRole('row', { name: /RE-2026-0001/ });
      await expect(row.getByText(COUNTRY_LABEL)).toBeVisible();
      await row.getByText('Was tun?').click();
      await expect(row.getByText(COUNTRY_TEXT)).toBeVisible();
      await page.getByRole('combobox', { name: deFinance.accountingExportReadiness.reasonFilter }).click();
      await expect(page.getByRole('option', { name: COUNTRY_LABEL })).toBeVisible();
    }

    test('WHEN a document is blocked by the country reason THEN chip, filter option and row show the neutral text', async ({ page }, testInfo) => {
      const { consoleErrors, failedResponses } = await openCountry(page);
      await page.goto(READINESS_URL);
      await page.waitForLoadState('networkidle');

      await expectCountryReason(page);
      expect(failedResponses, 'failed API responses').toEqual([]);
      expect(consoleErrors, 'console errors').toEqual([]);
      await testInfo.attach('country-reason-neutral-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test.describe('phone', () => {
      test.use({ viewport: { width: 375, height: 900 }, hasTouch: true });

      test('WHEN opened at 375px THEN the country reason shows in chip, row text and filter option', async ({ page }, testInfo) => {
        const { consoleErrors, failedResponses } = await openCountry(page);
        await page.goto(READINESS_URL);
        await page.waitForLoadState('networkidle');

        await expect(page.getByRole('button', { name: new RegExp(`^${COUNTRY_LABEL} 1`) })).toBeVisible();
        const card = page.getByText('RE-2026-0001').locator('xpath=ancestor::*[.//*[normalize-space()="Was tun?"]][1]');
        await expect(card.getByText(COUNTRY_LABEL)).toBeVisible();
        await card.getByText('Was tun?').tap();
        await expect(card.getByText(COUNTRY_TEXT)).toBeVisible();
        await page.getByRole('combobox', { name: deFinance.accountingExportReadiness.reasonFilter }).click();
        await expect(page.getByRole('option', { name: COUNTRY_LABEL })).toBeVisible();
        expect(failedResponses, 'failed API responses').toEqual([]);
        expect(consoleErrors, 'console errors').toEqual([]);
        await testInfo.attach('country-reason-neutral-de-375', {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      });
    });
  });

  test('WHEN nothing is blocked THEN no hint or link is shown', async ({ page }, testInfo) => {
    await mockAccountingReadinessPage(page, [{ id: 'inv-ok', number: 'RE-2026-0001' }]);
    await page.goto(READINESS_URL);
    await page.waitForLoadState('networkidle');

    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    await expect(page.getByRole('button', { name: /Was tun\?/ })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Exportprofil öffnen' })).toHaveCount(0);
    const reasonsCell = page.getByRole('row', { name: /RE-2026-0001/ }).getByRole('cell').last();
    await reasonsCell.scrollIntoViewIfNeeded();
    await expect(reasonsCell).toHaveText('—');
    await testInfo.attach('what-to-do-nothing-blocked-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});

const ROUNDING_ENTITY = createMockLegalEntity({ id: 'le-1', name: 'Autohaus AT GmbH', country_iso: 'AT' });

/** Mocks the export settings page of an Austrian RZL profile; returns the saved serializer params. */
async function mockRzlProfileSettings(page: Page) {
  const saved: Array<Record<string, unknown>> = [];
  let profile = createMockAccountingProfile({
    legal_entity_id: ROUNDING_ENTITY.id,
    is_enabled: true,
    profile_code: 'ACP-RZL-AT-EUR-1',
    format_version: 'RZL-FIBU-IMPORT-ACP-DRAFT-1',
    serializer_params: { rzl: { firmNumber: 'FN-1', steuercodes: { vat20: '20', vat13: '13', vat10: '10' } } },
  });
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  const emptyList = createMockListResponse([]);
  const routes: Array<[string, unknown]> = [
    ['/api/finance/settings', createMockFinanceSettings()],
    ['/api/finance/revenue-groups', []],
    ['/api/brands', emptyList],
    ['/api/tenant-members', emptyList],
    ['/api/legal-entities', [ROUNDING_ENTITY]],
    ['/api/finance/accounting-exports', emptyList],
    ['/api/saved-views', []],
    ['/api/me/sites', []],
  ];
  await ensureDefaultScopeContextHandshake(page);
  for (const [path, body] of routes) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)));
  }
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/legal-entities/${ROUNDING_ENTITY.id}/accounting-profile`),
    (route) => {
      if (route.request().method() !== 'GET') {
        const body = route.request().postDataJSON() as { serializerParams: typeof profile.serializer_params };
        saved.push(body.serializerParams);
        profile = { ...profile, version: profile.version + 1, serializer_params: body.serializerParams };
      }
      return route.fulfill(json(profile));
    },
  );
  return saved;
}

test('AUT-2898: WHEN a document is blocked for the missing rounding account THEN the link leads to the field and it is saved', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mockAccountingReadinessPage(
    page,
    [{ id: 'inv-rounded', number: 'RE-2026-0001', status: 'BLOCKED', blockerCode: 'ROUNDING_ACCOUNT_MISSING' }],
    { summary: { reasons: [{ code: 'ROUNDING_ACCOUNT_MISSING', documentCount: 1 }] }, session: { role: 'ADMIN' } },
  );
  const saved = await mockRzlProfileSettings(page);
  const errors = collectFlowErrors(page);
  const readiness = deFinance.accountingExportReadiness;
  const rounding = deSettings.legalEntities.profile.rounding;

  await page.goto(READINESS_URL);
  await expect(
    page.getByText(readiness.blockers.ROUNDING_ACCOUNT_MISSING).filter({ visible: true }).first(),
  ).toBeVisible();
  await page.getByRole('link', { name: readiness.actionSettings }).first().click();

  await expect(page).toHaveURL(/#profile-rounding-account$/);
  const account = page.getByRole('textbox', { name: rounding.accountLabel });
  await expect(account).toBeFocused();
  await expect(account).toBeInViewport();
  await testInfo.attach('rounding-blocker-field-focused-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });

  await account.fill('4900');
  await page.getByRole('textbox', { name: rounding.steuercodeLabel }).fill('0');
  await expect.poll(() => saved.at(-1)).toMatchObject({ roundingAccount: '4900', roundingSteuercode: '0' });
  expect(errors).toEqual([]);
});
