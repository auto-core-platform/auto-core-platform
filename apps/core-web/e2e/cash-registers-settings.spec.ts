import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import { expect, test } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCommonSettingsApi } from './utils/settings-api-mocks'

const t = deSettings.cashRegisters

const SITE = {
  id: 'site-1',
  code: 'MUC',
  name: 'München',
  is_active: true,
  legal_entity_id: 'legal-entity-1',
  legal_entity: { id: 'legal-entity-1', name: 'Beispiel GmbH', country_iso: 'DE' },
}

test.describe('Cash registers setup (AUT-4488)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN an admin creates a register for a German site THEN it is listed as test register awaiting setup', async ({
    page,
  }, testInfo) => {
    const registers: unknown[] = []
    await mockCommonSettingsApi(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill({ json: [SITE] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites/site-1/cash-registers'), (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: { registers, blocker: null, limits: { smallExpense: 100, countDifference: 10 } } })
      const { name } = route.request().postDataJSON() as { name: string }
      const register = {
        id: 'register-1',
        siteId: SITE.id,
        name,
        country: 'DE',
        env: 'TEST',
        state: 'PENDING_SETUP',
        serialNumber: 'ACP-0f8b1c2d3e4f5a6b7c8d9e0f1a2b3c4d',
        createdAt: new Date().toISOString(),
      }
      registers.push(register)
      return route.fulfill({ status: 201, json: register })
    })

    await new AutoCorePage(page, '').navigate('/settings/cash-registers')
    await expect(page.getByText(t.empty)).toBeVisible()

    await page.getByRole('button', { name: t.createButton }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(t.name).fill('Kassa Werkstatt')
    await testInfo.attach('cash-register-create-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await dialog.getByRole('button', { name: t.create, exact: true }).click()

    await expect(page.getByRole('heading', { name: 'Kassa Werkstatt' })).toBeVisible()
    await expect(page.getByText(t.state.PENDING_SETUP)).toBeVisible()
    await expect(page.getByText(t.env.TEST)).toBeVisible()
    await expect(dialog).toBeHidden()

    await testInfo.attach('cash-register-created-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN an admin opens users and limits of a register THEN both dialogs fit a phone', async ({ page }, testInfo) => {
    const register = {
      id: 'register-1',
      name: 'Kassa Werkstatt',
      env: 'TEST',
      state: 'PENDING_SETUP',
      serialNumber: 'ACP-0f8b1c2d3e4f5a6b7c8d9e0f1a2b3c4d',
    }
    await mockCommonSettingsApi(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill({ json: [SITE] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites/site-1/cash-registers'), (route) =>
      route.fulfill({
        json: { registers: [register], blocker: null, limits: { smallExpense: 100, countDifference: 10 } },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites/site-1/cash-registers/register-1/users'), (route) =>
      route.fulfill({
        json: {
          userIds: ['user-1'],
          candidates: [
            { id: 'user-1', name: 'Anna Berger' },
            { id: 'user-2', name: 'Maximilian Obermaier-Hinterseer' },
          ],
          ineligible: [],
        },
      }),
    )

    await new AutoCorePage(page, '').navigate('/settings/cash-registers')
    await page.getByRole('button', { name: `${t.users.button}: ${register.name}` }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('checkbox', { name: 'Anna Berger' })).toBeChecked()
    await testInfo.attach('cash-register-users-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()

    await page.getByRole('button', { name: t.limits.edit }).click()
    await expect(dialog.getByLabel(t.limits.smallExpense)).toHaveValue('100,00')
    await testInfo.attach('cash-limits-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
