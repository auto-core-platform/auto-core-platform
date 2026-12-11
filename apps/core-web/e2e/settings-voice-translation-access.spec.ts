import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_SETTINGS } from './helpers/de-settings';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';

type Role = 'ACCOUNTING' | 'ADMIN' | 'SALES';

async function openVoiceTranslation(page: Page, role: Role, settingsStatus: number) {
  const calls = { settings: 0 };
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role);
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        userId: 'user-1',
        email: 'u@example.com',
        tenantId: 'tenant-1',
        activeRole: role,
        activeSiteId: 'site-1',
        defaultLocale: 'de',
        preferredLocale: null,
        customFieldsEnabled: false,
        memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role }],
      }),
    }),
  );
  await ensureDefaultScopeContextHandshake(page);
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/voice-translation/settings'), (route) => {
    calls.settings += 1;
    if (settingsStatus === 200) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 's1', targetLanguageCode: 'de', googleProjectId: 'p1', googleLocation: 'global', hasGoogleCredential: true, updatedAt: '2026-01-01T00:00:00Z' }),
      });
    }
    return route.fulfill({ status: settingsStatus, contentType: 'application/json', body: JSON.stringify({ message: 'error', code: `HTTP_${settingsStatus}` }) });
  });
  await page.goto('/settings/voice-translation');
  await page.waitForLoadState('networkidle');
  return calls;
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

test.describe('Settings voice translation access (AUT-2189)', () => {
  for (const role of ['SALES', 'ACCOUNTING'] as const) {
    test(`${role} direct link shows the no-access hint, no tab and no API call`, async ({ page }, testInfo) => {
      const calls = await openVoiceTranslation(page, role, 403);
      await expect(page).toHaveURL(/\/settings\/?$/);
      await expect(page.getByText(DE_SETTINGS.page.sectionRestricted).first()).toBeVisible();
      await expect(page.getByRole('link', { name: DE_SETTINGS.tabs.voiceTranslation })).toHaveCount(0);
      expect(calls.settings).toBe(0);
      await attach(page, testInfo, `voice-translation-${role.toLowerCase()}-no-access-de-1280`);
      await page.setViewportSize({ width: 375, height: 812 });
      await expect(page.getByText(DE_SETTINGS.page.sectionRestricted).first()).toBeVisible();
      await attach(page, testInfo, `voice-translation-${role.toLowerCase()}-no-access-de-375`);
    });
  }

  test('ADMIN with a failing load sees the error with retry and no default form', async ({ page }, testInfo) => {
    await openVoiceTranslation(page, 'ADMIN', 500);
    await expect(page.getByText(DE_SETTINGS.voiceTranslation.loadFailed)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
    await expect(page.getByRole('button', { name: DE_SETTINGS.voiceTranslation.save })).toHaveCount(0);
    await attach(page, testInfo, 'voice-translation-load-error-de-1280');
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
    await attach(page, testInfo, 'voice-translation-load-error-de-375');
  });

  test('ADMIN sees the loaded form', async ({ page }, testInfo) => {
    await openVoiceTranslation(page, 'ADMIN', 200);
    await expect(page.getByRole('button', { name: DE_SETTINGS.voiceTranslation.save })).toBeVisible();
    await attach(page, testInfo, 'voice-translation-admin-form-de-1280');
  });
});
